/* Dark rendering of scanned or photographed pages (7.49): one picture that is the whole page.
 * Pure; browser: global DPPdfScan, Node: module.exports. The light on the paper (shadows, bends, a tint of
 * the camera) is measured and divided out, then paper, tinted boxes and ink are turned over smoothly.
 * Photos and dark bars with light letters keep their design. */
(function (root) {
  'use strict';

  const DARK = root.DPPdfDark || (typeof require !== 'undefined' ? require('./darken.js') : null);
  const TILES = 100; // across the page
  const STEP = 0.05; // paper changes less than this from tile to tile; the edge of a box more
  const SAME = 0.07; // a separate piece of paper is this close to the paper around it
  const MIN_PAPER = 0.5; // of the tiles: with less it is a photo, not a page
  const BLANK_PAPER = 0.7; // this much paper is a page also without black letters on it
  const NO_INK = 90; // light level: the darkest marks on the paper are paler than this
  const WHITE = 0.92; // of the paper's light: from here on it is plain paper (grain, print of the other side)
  const PALE = 0.8; // light level of paper and pale boxes
  const PALE_BOX = 200; // light level of the palest box with white letters
  const EDGE_INK = 140; // darker than any box with text
  const MAX_INK = 135; // paler letters keep some of their paleness
  const BOX = 150; // tiles: a plain piece this big beside a photo is a box of its own
  const BAR_WIDTH = 0.25; // of the picture
  const BAR_HEIGHT = 5; // px
  const BAR_DARK = 60; // light level
  const PAGE_L = 0.21;
  const INK_L = 0.93;

  /** Mean color of the brightest fifth of each tile. Returns { nx, ny, size, rgb: Float32Array }. */
  function brightTiles(data, w, box) {
    const [x0, y0, x1, y1] = box;
    const size = Math.max(4, Math.round((x1 - x0) / TILES));
    const nx = Math.ceil((x1 - x0) / size);
    const ny = Math.ceil((y1 - y0) / size);
    const rgb = new Float32Array(nx * ny * 3);
    const hist = new Uint16Array(256);
    for (let ty = 0; ty < ny; ty++) {
      for (let tx = 0; tx < nx; tx++) {
        hist.fill(0);
        const ax = x0 + tx * size, bx = Math.min(x1, ax + size), ay = y0 + ty * size, by = Math.min(y1, ay + size);
        for (let y = ay; y < by; y++) for (let x = ax, i = (y * w + ax) * 4; x < bx; x++, i += 4) hist[(data[i] * 77 + data[i + 1] * 151 + data[i + 2] * 28) >> 8]++;
        let left = Math.max(1, Math.round((bx - ax) * (by - ay) * 0.2));
        let from = 255;
        while (from > 0 && (left -= hist[from]) > 0) from--;
        let r = 0, g = 0, b = 0, n = 0;
        for (let y = ay; y < by; y++) {
          for (let x = ax, i = (y * w + ax) * 4; x < bx; x++, i += 4) {
            if ((data[i] * 77 + data[i + 1] * 151 + data[i + 2] * 28) >> 8 < from) continue;
            r += data[i]; g += data[i + 1]; b += data[i + 2]; n++;
          }
        }
        const t = (ty * nx + tx) * 3;
        rgb[t] = r / n; rgb[t + 1] = g / n; rgb[t + 2] = b / n;
      }
    }
    return { nx, ny, size, rgb };
  }

  // Numbers the connected tiles for which `ok(a, b)` holds between neighbours. Returns { id, sizes }.
  function pieces(nx, ny, on, ok) {
    const id = new Int32Array(nx * ny).fill(-1);
    const sizes = [];
    const queue = new Int32Array(nx * ny);
    for (let s = 0; s < id.length; s++) {
      if (id[s] >= 0 || !on(s)) continue;
      const k = sizes.length;
      let head = 0, tail = 0;
      id[s] = k;
      queue[tail++] = s;
      while (head < tail) {
        const p = queue[head++];
        const x = p % nx;
        for (const q of [x ? p - 1 : -1, x < nx - 1 ? p + 1 : -1, p - nx, p + nx]) {
          if (q < 0 || q >= id.length || id[q] >= 0 || !on(q) || !ok(p, q)) continue;
          id[q] = k;
          queue[tail++] = q;
        }
      }
      sizes.push(tail);
    }
    return { id, sizes };
  }

  // Fills the tiles that are not paper from the paper around them (coarse to fine).
  function spread(rgb, known, nx, ny) {
    const levels = [];
    let v = new Float32Array(rgb.length), c = new Float32Array(nx * ny), W = nx, H = ny;
    for (let i = 0; i < c.length; i++) if (known[i]) { c[i] = 1; for (let k = 0; k < 3; k++) v[i * 3 + k] = rgb[i * 3 + k]; }
    while (W > 1 || H > 1) {
      levels.push({ v, c, W, H });
      const w2 = Math.ceil(W / 2), h2 = Math.ceil(H / 2);
      const v2 = new Float32Array(w2 * h2 * 3), c2 = new Float32Array(w2 * h2);
      for (let y = 0; y < H; y++) {
        for (let x = 0; x < W; x++) {
          const p = y * W + x, q = (y >> 1) * w2 + (x >> 1);
          c2[q] += c[p];
          for (let k = 0; k < 3; k++) v2[q * 3 + k] += v[p * 3 + k] * c[p];
        }
      }
      for (let q = 0; q < c2.length; q++) if (c2[q]) { for (let k = 0; k < 3; k++) v2[q * 3 + k] /= c2[q]; c2[q] = 1; }
      v = v2; c = c2; W = w2; H = h2;
    }
    while (levels.length) {
      const f = levels.pop();
      const at = sampler(v, W, H, 2);
      const o = [0, 0, 0];
      for (let y = 0; y < f.H; y++) {
        for (let x = 0; x < f.W; x++) {
          const p = y * f.W + x;
          if (f.c[p]) continue;
          at(x + 0.5, y + 0.5, o);
          for (let k = 0; k < 3; k++) f.v[p * 3 + k] = o[k];
        }
      }
      // Two rounds of smoothing where nothing was measured.
      for (let n = 0; n < 2; n++) {
        for (let y = 0; y < f.H; y++) {
          for (let x = 0; x < f.W; x++) {
            const p = y * f.W + x;
            if (f.c[p]) continue;
            const l = x ? p - 1 : p, r = x < f.W - 1 ? p + 1 : p, u = y ? p - f.W : p, d = y < f.H - 1 ? p + f.W : p;
            for (let k = 0; k < 3; k++) f.v[p * 3 + k] = (f.v[l * 3 + k] + f.v[r * 3 + k] + f.v[u * 3 + k] + f.v[d * 3 + k]) / 4;
          }
        }
      }
      v = f.v; W = f.W; H = f.H;
    }
    return v;
  }
  // Reads a grid of colors between its cells; a cell covers `size` units.
  function sampler(v, W, H, size) {
    return (x, y, out) => {
      const fx = Math.min(W - 1, Math.max(0, x / size - 0.5)), fy = Math.min(H - 1, Math.max(0, y / size - 0.5));
      const ax = Math.floor(fx), ay = Math.floor(fy), bx = Math.min(W - 1, ax + 1), by = Math.min(H - 1, ay + 1);
      const u = fx - ax, t = fy - ay;
      for (let k = 0; k < 3; k++) {
        out[k] = (v[(ay * W + ax) * 3 + k] * (1 - u) + v[(ay * W + bx) * 3 + k] * u) * (1 - t) + (v[(by * W + ax) * 3 + k] * (1 - u) + v[(by * W + bx) * 3 + k] * u) * t;
      }
    };
  }

  /** The color of the paper under each tile, or null when the picture is not a page (too little paper). */
  function paperLight(tiles) {
    const { nx, ny, rgb } = tiles;
    const step = (p, q) => {
      let m = 0;
      for (let k = 0; k < 3; k++) { const a = rgb[p * 3 + k], b = rgb[q * 3 + k]; m = Math.max(m, Math.abs(a - b) / Math.max(a, b, 1)); }
      return m;
    };
    const luma = (p) => rgb[p * 3] * 0.3 + rgb[p * 3 + 1] * 0.59 + rgb[p * 3 + 2] * 0.11;
    const { id, sizes } = pieces(nx, ny, (p) => luma(p) > 70, (p, q) => step(p, q) < STEP);
    if (!sizes.length) return null;
    // The page is the piece with the most light on the most tiles: a dark table under the book is not.
    const light = new Float64Array(sizes.length);
    for (let p = 0; p < id.length; p++) if (id[p] >= 0) light[id[p]] += luma(p);
    const main = light.indexOf(Math.max(...light));
    const paper = new Uint8Array(nx * ny);
    for (let p = 0; p < id.length; p++) if (id[p] === main) paper[p] = 1;
    let field = spread(rgb, paper, nx, ny);
    for (let round = 0; round < 3; round++) {
      // Pieces cut off by lines, columns and letters belong to the paper when they look like it.
      const off = new Float64Array(sizes.length);
      for (let p = 0; p < id.length; p++) {
        if (id[p] < 0 || paper[p]) continue;
        let m = 0;
        for (let k = 0; k < 3; k++) m = Math.max(m, Math.abs(rgb[p * 3 + k] / Math.max(1, field[p * 3 + k]) - 1));
        off[id[p]] += m;
      }
      let more = 0;
      for (let p = 0; p < id.length; p++) if (id[p] >= 0 && !paper[p] && off[id[p]] / sizes[id[p]] < SAME) { paper[p] = 1; more++; }
      if (!more) break;
      field = spread(rgb, paper, nx, ny);
    }
    let n = 0;
    for (const v of paper) n += v;
    return { field, paper, share: n / paper.length, id, rgb, boxes: textBoxes(id, sizes, paper, nx, ny) };
  }

  // Plain rectangles that are not paper: boxes with text, letters included, also when a photo lies beside them.
  function textBoxes(id, sizes, paper, nx, ny) {
    const boxes = new Uint8Array(nx * ny);
    const ends = sizes.map(() => [nx, ny, 0, 0]);
    for (let p = 0; p < id.length; p++) {
      if (id[p] < 0 || paper[p]) continue;
      const e = ends[id[p]], x = p % nx, y = (p - x) / nx;
      e[0] = Math.min(e[0], x); e[1] = Math.min(e[1], y); e[2] = Math.max(e[2], x); e[3] = Math.max(e[3], y);
    }
    ends.forEach(([ax, ay, bx, by], k) => {
      if (sizes[k] < BOX || bx - ax < 8 || by - ay < 8) return;
      // Its four sides are straight: nearly every row and column runs from edge to edge.
      let far = 0;
      for (let y = ay; y <= by; y++) { let l = ax, r = bx; while (l < r && id[y * nx + l] !== k) l++; while (r > l && id[y * nx + r] !== k) r--; far += l - ax + bx - r; }
      for (let x = ax; x <= bx; x++) { let t = ay, b = by; while (t < b && id[t * nx + x] !== k) t++; while (b > t && id[b * nx + x] !== k) b--; far += t - ay + by - b; }
      if (far > 0.12 * 2 * (bx - ax + 1) * (by - ay + 1)) return;
      for (let y = ay; y <= by; y++) for (let x = ax; x <= bx; x++) boxes[y * nx + x] = 1;
    });
    return boxes;
  }

  // Paper, pale boxes and ink turned over: lightness only, the hue stays. Mid tones (colored ink) end up light.
  const curve = (L) => {
    const t = Math.min(1, Math.max(0, 1 - L));
    return PAGE_L + (INK_L - PAGE_L) * (t < 0.25 ? t * 0.8 : 0.2 + 0.8 * Math.pow((t - 0.25) / 0.75, 0.6));
  };
  const cache = new Map();
  function turned(r, g, b) {
    const key = (r >> 2) << 12 | (g >> 2) << 6 | b >> 2;
    let v = cache.get(key);
    if (v === undefined) {
      const c = DARK.withLightness((r & 252) * 255 / 252, (g & 252) * 255 / 252, (b & 252) * 255 / 252, curve);
      v = c[0] << 16 | c[1] << 8 | c[2];
      cache.set(key, v);
    }
    return v;
  }

  /**
   * Darkens a scanned page in place. `box`: the picture on the canvas; what lies outside it gets the page color.
   * Returns null when it is not a page (then nothing is changed), else { paper: share, kept: parts, ink }.
   */
  function darkenScan(data, w, h, box) {
    box = [Math.max(0, Math.ceil(box[0] - 0.01)), Math.max(0, Math.ceil(box[1] - 0.01)), Math.min(w, Math.floor(box[2] + 0.01)), Math.min(h, Math.floor(box[3] + 0.01))];
    const [x0, y0, x1, y1] = box;
    if (x1 - x0 < TILES || y1 - y0 < TILES) return null;
    const bw = x1 - x0, bh = y1 - y0;
    const tiles = brightTiles(data, w, box);
    const { nx, ny, size } = tiles;
    const light = paperLight(tiles);
    if (!light || light.share < MIN_PAPER) return null;
    // Without its light: 255 = paper.
    const flat = new Uint8ClampedArray(bw * bh * 3);
    const level = new Uint8Array(bw * bh);
    const at = sampler(light.field, nx, ny, size);
    const dark = new Uint32Array(256);
    {
      const a = [0, 0, 0], b = [0, 0, 0];
      for (let y = 0; y < bh; y++) {
        // The light is read every 8 pixels and drawn straight between.
        for (let sx = 0; sx < bw; sx += 8) {
          at(sx, y, a); at(sx + 8, y, b);
          for (let x = sx; x < Math.min(bw, sx + 8); x++) {
            const u = (x - sx) / 8, i = ((y + y0) * w + x + x0) * 4, o = (y * bw + x) * 3;
            for (let k = 0; k < 3; k++) flat[o + k] = 255 * data[i + k] / (WHITE * Math.max(8, a[k] + (b[k] - a[k]) * u));
            const l = (flat[o] * 77 + flat[o + 1] * 151 + flat[o + 2] * 28) >> 8;
            level[y * bw + x] = l;
            if (light.paper[Math.min(ny - 1, Math.floor(y / size)) * nx + Math.min(nx - 1, Math.floor(x / size))]) dark[l]++;
          }
        }
      }
    }
    // Pale ink (a dim photo, glare): the darkest letters become black, here and there by themselves.
    const inkAt = inkLevel(level, bw, bh, tiles, light);
    let ink = 0;
    let n = 0;
    let total = 0;
    for (const v of dark) total += v;
    while (ink < NO_INK && (n += dark[ink]) < 0.01 * total) ink++;
    if (ink >= NO_INK && light.share < BLANK_PAPER) return null; // sky, a wall
    const keep = keptParts(flat, level, bw, bh, tiles, light);
    const page = turned(255, 255, 255);
    const here = [0, 0, 0];
    for (let y = 0; y < bh; y++) {
      let local = ink, gain = 1;
      for (let x = 0; x < bw; x++) {
        if (!(x & 7)) inkAt(x, y, here);
        const p = y * bw + x, o = p * 3, i = ((y + y0) * w + x + x0) * 4;
        const m = keep.mask[p];
        if (m === 3) { data[i] = page >> 16; data[i + 1] = page >> 8 & 255; data[i + 2] = page & 255; continue; }
        const t = keep.soft[p] ? Math.max(0, level[p] - 90) / 165 : 0;
        if (t) { for (let k = 0; k < 3; k++) data[i + k] = Math.round((1 - t) * Math.min(flat[o + k], 120) + t * (page >> (16 - 8 * k) & 255)); continue; }
        if (m === 1) continue; // a photo
        local = m === 2 ? ink : Math.max(ink, here[0]);
        gain = 255 / (255 - local);
        const r = Math.max(0, (flat[o] - local) * gain) | 0, g = Math.max(0, (flat[o + 1] - local) * gain) | 0, b = Math.max(0, (flat[o + 2] - local) * gain) | 0;
        if (m === 2) { // a dark bar: never darker than the page
          data[i] = Math.max(r, page >> 16); data[i + 1] = Math.max(g, page >> 8 & 255); data[i + 2] = Math.max(b, page & 255);
          continue;
        }
        const v = turned(r, g, b);
        data[i] = v >> 16; data[i + 1] = v >> 8 & 255; data[i + 2] = v & 255;
      }
    }
    for (let y = 0; y < h; y++) {
      const inside = y >= y0 && y < y1;
      for (let x = 0, i = y * w * 4; x < w; x++, i += 4) {
        if (inside && x === x0) { x = x1 - 1; i = (y * w + x) * 4; continue; }
        data[i] = page >> 16; data[i + 1] = page >> 8 & 255; data[i + 2] = page & 255;
      }
    }
    return { paper: light.share, kept: keep.parts, ink };
  }

  // A box that fades from one tone to another (a chapter tab): its light is a slope, a photo's is not.
  function isGradient(list, rgb, nx) {
    const n = list.length;
    const pts = list.map((p) => [p % nx, Math.floor(p / nx), rgb[p * 3] * 0.3 + rgb[p * 3 + 1] * 0.59 + rgb[p * 3 + 2] * 0.11]);
    const mean = [0, 1, 2].map((k) => pts.reduce((s, q) => s + q[k], 0) / n);
    let xx = 0, yy = 0, xy = 0, xv = 0, yv = 0, vv = 0;
    for (const q of pts) { const x = q[0] - mean[0], y = q[1] - mean[1], v = q[2] - mean[2]; xx += x * x; yy += y * y; xy += x * y; xv += x * v; yv += y * v; vv += v * v; }
    const det = xx * yy - xy * xy;
    if (det < 1e-6 || vv / n < 100) return false;
    const a = (xv * yy - yv * xy) / det, b = (yv * xx - xv * xy) / det;
    return (a * xv + b * yv) / vv > 0.8;
  }

  // The pale ground of a photo: pieces that are not paper and lie within its box.
  function withGround(list, light, nx, ny) {
    let x0 = nx, x1 = 0, y0 = ny, y1 = 0;
    for (const p of list) { const x = p % nx, y = Math.floor(p / nx); x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
    x0 -= 4; y0 -= 4; x1 += 4; y1 += 4;
    const outside = new Set();
    for (let p = 0; p < light.id.length; p++) { const x = p % nx, y = Math.floor(p / nx); if (x < x0 || x > x1 || y < y0 || y > y1) outside.add(light.id[p]); }
    const own = new Set(list);
    const queue = list.slice();
    while (queue.length) {
      const p = queue.pop();
      const x = p % nx, y = Math.floor(p / nx);
      for (const [u, v] of [[x - 1, y], [x + 1, y], [x, y - 1], [x, y + 1]]) {
        const q = v * nx + u;
        if (u < Math.max(0, x0) || v < Math.max(0, y0) || u > Math.min(nx - 1, x1) || v > Math.min(ny - 1, y1) || own.has(q) || light.boxes[q] || light.paper[q] || (light.id[q] >= 0 && outside.has(light.id[q]))) continue;
        own.add(q);
        queue.push(q);
      }
    }
    return [...own];
  }

  // How dark the letters are around each place (0 = black), as a function of the pixel.
  function inkLevel(level, bw, bh, { nx, ny, size }, light) {
    const own = new Float32Array(nx * ny).fill(255);
    const hist = new Uint16Array(256);
    for (let p = 0; p < own.length; p++) {
      if (!light.paper[p]) continue;
      hist.fill(0);
      const tx = p % nx, ty = (p - tx) / nx;
      let n = 0;
      for (let y = ty * size; y < Math.min(bh, (ty + 1) * size); y++) for (let x = tx * size; x < Math.min(bw, (tx + 1) * size); x++) { hist[level[y * bw + x]]++; n++; }
      let v = 0;
      for (let c = hist[0]; c < 0.05 * n; c += hist[v]) v++;
      own[p] = v;
    }
    const rgb = new Float32Array(own.length * 3);
    const known = new Uint8Array(own.length);
    const list = [];
    for (let y = 0; y < ny; y++) {
      for (let x = 0; x < nx; x++) {
        list.length = 0;
        for (let v = Math.max(0, y - 2); v <= Math.min(ny - 1, y + 2); v++) for (let u = Math.max(0, x - 3); u <= Math.min(nx - 1, x + 3); u++) if (own[v * nx + u] < 190) list.push(own[v * nx + u]);
        if (list.length < 6) continue; // a speck, not a line of text
        list.sort((a, b) => a - b);
        known[y * nx + x] = 1;
        rgb[(y * nx + x) * 3] = Math.min(MAX_INK, list[list.length >> 1]);
      }
    }
    return known.includes(1) ? sampler(spread(rgb, known, nx, ny), nx, ny, size) : (x, y, out) => { out[0] = 0; };
  }

  // A photo with a bright spot is still one photo: tiles with the photo on three of their four sides.
  function closed(list, light, nx, ny, most) {
    const own = new Uint8Array(nx * ny);
    for (const p of list) own[p] = 1;
    const sides = new Uint8Array(nx * ny);
    for (let y = 0; y < ny; y++) {
      let seen = 0;
      for (let x = 0; x < nx; x++) { if (own[y * nx + x]) seen = 1; else sides[y * nx + x] += seen; }
      seen = 0;
      for (let x = nx - 1; x >= 0; x--) { if (own[y * nx + x]) seen = 1; else sides[y * nx + x] += seen; }
    }
    for (let x = 0; x < nx; x++) {
      let seen = 0;
      for (let y = 0; y < ny; y++) { if (own[y * nx + x]) seen = 1; else sides[y * nx + x] += seen; }
      seen = 0;
      for (let y = ny - 1; y >= 0; y--) { if (own[y * nx + x]) seen = 1; else sides[y * nx + x] += seen; }
    }
    const { id, sizes } = pieces(nx, ny, (p) => !own[p] && sides[p] >= 3 && !light.boxes[p], () => true);
    const out = list.slice();
    for (let p = 0; p < id.length; p++) if (id[p] >= 0 && sizes[id[p]] < most * list.length) out.push(p);
    return out;
  }

  // Letters on a dark bar and other small gaps: what the paper outside cannot reach belongs to the part.
  function fillHoles(mask, kind, bw, bh, list, nx, size) {
    let x0 = nx, x1 = 0, y0 = Infinity, y1 = 0;
    for (const p of list) { const x = p % nx, y = Math.floor(p / nx); x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
    x0 = Math.max(0, (x0 - 3) * size); y0 = Math.max(0, (y0 - 3) * size); x1 = Math.min(bw, (x1 + 4) * size); y1 = Math.min(bh, (y1 + 4) * size);
    const W = x1 - x0, H = y1 - y0;
    const seen = new Uint8Array(W * H);
    const most = Math.min(0.02 * bw * bh, 0.15 * list.length * size * size);
    const queue = new Int32Array(W * H);
    for (let s = 0; s < seen.length; s++) {
      if (seen[s] || mask[(Math.floor(s / W) + y0) * bw + s % W + x0]) continue;
      let head = 0, tail = 0, out = false;
      seen[s] = 1;
      queue[tail++] = s;
      while (head < tail) {
        const q = queue[head++];
        const x = q % W, y = (q - x) / W;
        if (!x || !y || x === W - 1 || y === H - 1) out = true;
        for (const r of [x ? q - 1 : -1, x < W - 1 ? q + 1 : -1, q - W, q + W]) {
          if (r < 0 || r >= seen.length || seen[r] || mask[(Math.floor(r / W) + y0) * bw + r % W + x0]) continue;
          seen[r] = 1;
          queue[tail++] = r;
        }
      }
      if (!out && tail < most) for (let k = 0; k < tail; k++) mask[(Math.floor(queue[k] / W) + y0) * bw + queue[k] % W + x0] = kind;
    }
  }

  // Long solid bars too low for the tiles (a footer); a thin line is ink.
  function darkBars(mask, level, bw, bh) {
    const run = new Uint8Array(mask.length);
    const long = BAR_WIDTH * bw;
    for (let y = 0; y < bh; y++) {
      for (let x = 0, from = 0; x <= bw; x++) {
        if (x < bw && level[y * bw + x] < BAR_DARK) continue;
        if (x - from >= long) run.fill(1, y * bw + from, y * bw + x);
        from = x + 1;
      }
    }
    for (let x = 0; x < bw; x++) {
      for (let y = 0, from = 0; y <= bh; y++) {
        if (y < bh && run[y * bw + x]) continue;
        if (y - from >= BAR_HEIGHT) for (let v = from; v < y; v++) if (!mask[v * bw + x]) mask[v * bw + x] = 2;
        from = y + 1;
      }
    }
  }

  // Shadows and lines that run in from the edge of the picture are the edge of the book: page color (3).
  function edgeInk(mask, level, bw, bh) {
    let queue = [];
    let below = EDGE_INK;
    const visit = (q) => { if (!mask[q] && level[q] < below) { mask[q] = 3; queue.push(q); all.push(q); } };
    const all = [];
    for (let x = 0; x < bw; x++) { visit(x); visit((bh - 1) * bw + x); }
    for (let y = 0; y < bh; y++) { visit(y * bw); visit(y * bw + bw - 1); }
    while (queue.length) {
      const q = queue.pop();
      const x = q % bw;
      if (x) visit(q - 1);
      if (x < bw - 1) visit(q + 1);
      if (q >= bw) visit(q - bw);
      if (q + bw < mask.length) visit(q + bw);
    }
    // Their soft edge, two pixels wide.
    below = 240;
    for (let n = 0; n < 2; n++) {
      const from = n ? queue : all.slice();
      queue = [];
      for (const q of from) { const x = q % bw; if (x) visit(q - 1); if (x < bw - 1) visit(q + 1); if (q >= bw) visit(q - bw); if (q + bw < mask.length) visit(q + bw); }
    }
  }

  /** Photos (1) and dark bars (2) of a flattened page, as a mask of its pixels. */
  function keptParts(flat, level, bw, bh, { nx, ny, size }, light) {
    const mask = new Uint8Array(bw * bh);
    const pale = new Float32Array(nx * ny); // share of paper or a pale box
    const each = (p, fn) => {
      const tx = p % nx, ty = (p - tx) / nx;
      for (let y = ty * size; y < Math.min(bh, (ty + 1) * size); y++) for (let x = tx * size; x < Math.min(bw, (tx + 1) * size); x++) fn(y * bw + x, x, y);
    };
    for (let p = 0; p < pale.length; p++) { let n = 0, c = 0; each(p, (q) => { n++; if (level[q] >= PALE * 255) c++; }); pale[p] = n ? c / n : 1; }
    // A tile is part of something when there is little paper in it and around it.
    const around = new Uint8Array(nx * ny);
    for (let y = 0; y < ny; y++) {
      for (let x = 0; x < nx; x++) {
        let s = 0, n = 0;
        for (let v = Math.max(0, y - 1); v <= Math.min(ny - 1, y + 1); v++) for (let u = Math.max(0, x - 1); u <= Math.min(nx - 1, x + 1); u++) { s += pale[v * nx + u]; n++; }
        around[y * nx + x] = s / n < 0.35 ? 1 : 0;
      }
    }
    const { id, sizes } = pieces(nx, ny, (p) => around[p] === 1, () => true);
    const members = sizes.map(() => []);
    for (let p = 0; p < id.length; p++) if (id[p] >= 0) members[id[p]].push(p);
    const parts = [];
    members.forEach((list, k) => {
      if (list.length < 6) return;
      const bins = new Map();
      const hist = new Uint32Array(256);
      let n = 0;
      for (const p of list) each(p, (q) => {
        if (q % 3) return;
        n++;
        hist[level[q]]++;
        const key = (flat[q * 3] >> 5) << 6 | (flat[q * 3 + 1] >> 5) << 3 | flat[q * 3 + 2] >> 5;
        bins.set(key, (bins.get(key) || 0) + 1);
      });
      const top = [...bins].sort((a, b) => b[1] - a[1]);
      // One color with its neighbours in the table: a box with one fill.
      const [r, g, b] = [top[0][0] >> 6, top[0][0] >> 3 & 7, top[0][0] & 7];
      const fill = top.filter(([c]) => Math.abs((c >> 6) - r) < 2 && Math.abs((c >> 3 & 7) - g) < 2 && Math.abs((c & 7) - b) < 2).reduce((s, c) => s + c[1], 0) / n;
      let mid = 0;
      for (let s = 0; s < n / 2; mid++) s += hist[mid];
      let kind = 1;
      if (fill >= (list.length > 300 ? 0.75 : 0.6)) {
        // A box with one color: light letters on it stay light, dark ones are turned over with it.
        let light = 0, dark = 0;
        for (let v = 0; v < 256; v++) { if (v > Math.max(mid + 50, 215)) light += hist[v]; else if (v < mid - 50) dark += hist[v]; }
        kind = mid < 100 || (mid < PALE_BOX && light > 0.03 * n && light > dark) ? 2 : 0;
      }
      if (kind === 1 && list.length < 400 && isGradient(list, light.rgb, nx)) kind = 0;
      if (kind === 1) list = list.filter((p) => !light.boxes[p]);
      parts.push({ kind, tiles: list.length, mid, fill: +fill.toFixed(2), at: [list[0] % nx, Math.floor(list[0] / nx)] });
      if (!kind || !list.length) return;
      list = kind === 1 ? closed(withGround(list, light, nx, ny), light, nx, ny, 0.6) : closed(list, light, nx, ny, 0.3);
      // Its tiles, and what of the tiles around them hangs together with it (its edge is not on the grid).
      const own = new Set(list);
      const ring = new Set();
      for (const p of list) for (let v = -4; v <= 4; v++) for (let u = -4; u <= 4; u++) { const x = p % nx + u, y = Math.floor(p / nx) + v; if (x >= 0 && y >= 0 && x < nx && y < ny && !own.has(y * nx + x)) ring.add(y * nx + x); }
      const queue = [];
      for (const p of list) each(p, (q) => { mask[q] = kind; });
      const open = (q) => mask[q] === 9 && level[q] < 0.9 * 255;
      for (const p of ring) if (id[p] < 0 || members[id[p]].length < 6 || id[p] === k) if (kind === 2 || !light.boxes[p]) each(p, (q) => { if (!mask[q]) mask[q] = 9; });
      for (const p of list) each(p, (q, x, y) => { if ((x && open(q - 1)) || (x < bw - 1 && open(q + 1)) || (y && open(q - bw)) || (y < bh - 1 && open(q + bw))) queue.push(q); });
      while (queue.length) {
        const q = queue.pop();
        const x = q % bw;
        for (const s of [x ? q - 1 : -1, x < bw - 1 ? q + 1 : -1, q - bw, q + bw]) if (s >= 0 && s < mask.length && open(s)) { mask[s] = kind; queue.push(s); }
      }
      for (const p of ring) each(p, (q) => { if (mask[q] === 9) mask[q] = 0; });
      // Paper that runs into the border tiles from outside is not a part of it.
      const back = [];
      const white = (q) => mask[q] === kind && level[q] >= 0.9 * 255;
      const rim = list.filter((p) => { const x = p % nx, y = Math.floor(p / nx); return [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, -1], [1, -1], [-1, 1]].some(([u, v]) => x + u >= 0 && y + v >= 0 && x + u < nx && y + v < ny && !own.has((y + v) * nx + x + u)); });
      const near = new Set(rim);
      const tileOf = (q) => Math.floor(Math.floor(q / bw) / size) * nx + Math.floor((q % bw) / size);
      for (const p of rim) each(p, (q, x, y) => { if (white(q) && ((x && !mask[q - 1]) || (x < bw - 1 && !mask[q + 1]) || (y && !mask[q - bw]) || (y < bh - 1 && !mask[q + bw]))) { mask[q] = 0; back.push(q); } });
      while (back.length) {
        const q = back.pop();
        const x = q % bw;
        for (const s of [x ? q - 1 : -1, x < bw - 1 ? q + 1 : -1, q - bw, q + bw]) if (s >= 0 && s < mask.length && white(s) && (near.has(tileOf(s)) || !own.has(tileOf(s)))) { mask[s] = 0; back.push(s); }
      }
      fillHoles(mask, kind, bw, bh, list, nx, size, level);
    });
    darkBars(mask, level, bw, bh);
    // Two pixels along the edge of a part are a mix of it and the paper.
    const soft = new Uint8Array(mask.length);
    const part = (q) => mask[q] === 1 || mask[q] === 2;
    for (let n = 1; n < 3; n++) {
      const out = (q) => (n === 1 ? !mask[q] : soft[q] === 1);
      for (let q = 0; q < mask.length; q++) {
        if (soft[q] || !part(q)) continue;
        const x = q % bw;
        if ((x && out(q - 1)) || (x < bw - 1 && out(q + 1)) || (q >= bw && out(q - bw)) || (q + bw < mask.length && out(q + bw))) soft[q] = n;
      }
    }
    edgeInk(mask, level, bw, bh);
    return { mask, parts, soft };
  }

  const api = { darkenScan, brightTiles, paperLight };
  root.DPPdfScan = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
