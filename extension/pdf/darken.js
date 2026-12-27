/* Dark rendering of PDF page canvases (task 7.2). Pure; browser: global DPPdfDark, Node: module.exports.
 * Colors: OKLab lightness is inverted into [PAGE_L, INK_L] (white paper -> dark page, black ink ->
 * light text), hue and chroma are kept (reduced only when out of the sRGB gamut). Images painted by
 * the PDF (photos, scans) are left untouched: their rectangles come from the page's operator list. */
(function (root) {
  'use strict';

  const PAGE_L = 0.21; // white paper -> ~#1b1b1b, like the owner's page-background choice (Q7)
  const SCAN_AREA = 0.75; // of the page: a picture this big can be a scanned page
  const INK_L = 0.93; // black ink -> ~#e6e6e6: >= 7:1 on the page

  const linear = (c) => {
    const s = c / 255;
    return s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  };
  const LIN = Float64Array.from({ length: 256 }, (_, c) => linear(c));
  const lin = (c) => (Number.isInteger(c) && c >= 0 && c < 256 ? LIN[c] : linear(c));
  const enc = (v) => {
    v = Math.min(1, Math.max(0, v));
    return v <= 0.0031308 ? 12.92 * v : 1.055 * Math.pow(v, 1 / 2.4) - 0.055;
  };

  function rgbToOklab(r, g, b) {
    const R = lin(r), G = lin(g), B = lin(b);
    const l = Math.cbrt(0.4122214708 * R + 0.5363325363 * G + 0.0514459929 * B);
    const m = Math.cbrt(0.2119034982 * R + 0.6806995451 * G + 0.1073969566 * B);
    const s = Math.cbrt(0.0883024619 * R + 0.2817188376 * G + 0.6299787005 * B);
    return [
      0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
      1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
      0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
    ];
  }

  // OKLab -> linear sRGB (may be out of [0,1]).
  function oklabToLinear(L, A, B) {
    const l = Math.pow(L + 0.3963377774 * A + 0.2158037573 * B, 3);
    const m = Math.pow(L - 0.1055613458 * A - 0.0638541728 * B, 3);
    const s = Math.pow(L - 0.0894841775 * A - 1.291485548 * B, 3);
    return [
      4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
      -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
      -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
    ];
  }

  const inGamut = (v) => v[0] >= -1e-4 && v[0] <= 1.0001 && v[1] >= -1e-4 && v[1] <= 1.0001 && v[2] >= -1e-4 && v[2] <= 1.0001;

  /**
   * [r,g,b] -> dark-page [r,g,b]. Neutral colors (paper, ink, gray fills) get inverted lightness;
   * saturated colors (chart bars, colored headings) keep theirs, clamped to [ACCENT_MIN_L,
   * ACCENT_MAX_L] so they stay readable on the dark page: like accents on the web, designers keep
   * them. Hue is always kept; chroma too unless out of gamut.
   */
  const FULL_CHROMA = 0.1; // chroma from which a color counts as fully saturated
  const TINT_CHROMA = 0.04; // up to here it is a tinted neutral (a pale blue slide, navy ink): inverted (7.20)
  const ACCENT_MIN_L = 0.62;
  const ACCENT_MAX_L = 0.85;
  // `paper` (optional OKLab [L, a, b]): what white paper becomes on this page, e.g. the tone of the
  // page's own dark panels (7.10); neutrals then take its tint in proportion to how light they were.
  const accentWeight = (A, B, tint = TINT_CHROMA) => Math.min(1, Math.max(0, (Math.hypot(A, B) - tint) / (FULL_CHROMA - tint)));
  // Next to designed dark panels with white text, gray headings get closer to white (7.20); the
  // lightest grays (fills, hairlines) keep the plain inversion.
  const liftInk = (x) => (x <= 0.12 ? x : 0.12 + 0.88 * Math.pow((x - 0.12) / 0.88, 0.55));
  // `tinted`: the page itself is a pale tint, see tintedPage.
  function mapColor(r, g, b, paper, tinted = !!paper) {
    let [L, A, B] = rgbToOklab(r, g, b);
    const Lc = Math.min(1, Math.max(0, L));
    const pageL = paper ? paper[0] : PAGE_L;
    const inv = pageL + (INK_L - pageL) * (paper ? liftInk(1 - Lc) : 1 - Lc);
    const w = accentWeight(A, B, tinted ? TINT_CHROMA : 0);
    if (paper) {
      A += (1 - w) * Lc * paper[1];
      B += (1 - w) * Lc * paper[2];
    }
    const keep = Math.min(ACCENT_MAX_L, Math.max(ACCENT_MIN_L, Lc));
    const L2 = (1 - w) * inv + w * keep;
    let k = 1;
    let v = oklabToLinear(L2, A, B);
    if (!inGamut(v)) {
      let lo = 0;
      let hi = 1;
      for (let i = 0; i < 12; i++) {
        const mid = (lo + hi) / 2;
        if (inGamut(oklabToLinear(L2, A * mid, B * mid))) lo = mid;
        else hi = mid;
      }
      k = lo;
      v = oklabToLinear(L2, A * k, B * k);
    }
    return [Math.round(enc(v[0]) * 255), Math.round(enc(v[1]) * 255), Math.round(enc(v[2]) * 255)];
  }

  /** The same color with the OKLab lightness `f(L)`: hue kept, less chroma where sRGB ends. */
  function withLightness(r, g, b, f) {
    const [L, A, B] = rgbToOklab(r, g, b);
    const L2 = f(L);
    let lo = 0;
    let hi = 1;
    let v = oklabToLinear(L2, A, B);
    if (!inGamut(v)) {
      for (let i = 0; i < 10; i++) {
        const mid = (lo + hi) / 2;
        if (inGamut(oklabToLinear(L2, A * mid, B * mid))) lo = mid;
        else hi = mid;
      }
      v = oklabToLinear(L2, A * lo, B * lo);
    }
    return v.map((c) => Math.round(enc(c) * 255));
  }

  const mul = (m, n) => [
    m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1],
    m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3],
    m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5],
  ];

  function boxOf(m, x0, y0, x1, y1) {
    const pts = [[x0, y0], [x1, y0], [x0, y1], [x1, y1]].map(([x, y]) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]]);
    const xs = pts.map((p) => p[0]);
    const ys = pts.map((p) => p[1]);
    return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
  }

  /**
   * Rectangles [x0,y0,x1,y1] in PDF user space covered by images, from a PDF.js operator list
   * ({fnArray, argsArray}) and its OPS table. Image masks (stencils painted with the fill color,
   * e.g. icons) are not images: they get the color mapping like text.
   */
  const imageRects = (opList, OPS) => imageDraws(opList, OPS).map((d) => d.box);
  // The same with each picture's matrix (unit square to page) and its object id or inline data.
  function imageDraws(opList, OPS) {
    const rects = [];
    // Pictures inside a soft mask say how see-through something else is: they are not on the page
    // themselves (a sheet's shadow mask covers the whole sheet, 7.34).
    const masks = [];
    // What the page cuts off a picture is not a part of it (7.44).
    let clip = null;
    let clipping = false;
    const cutBox = (b) => (clip ? [Math.max(b[0], clip[0]), Math.max(b[1], clip[1]), Math.min(b[2], clip[2]), Math.min(b[3], clip[3])] : b);
    const add = (m, src) => {
      if (masks.some(Boolean)) return;
      const box = cutBox(boxOf(m, 0, 0, 1, 1));
      if (box[2] > box[0] && box[3] > box[1]) rects.push({ box, m, src, order: at });
    };
    let at = 0;
    let ctm = [1, 0, 0, 1, 0, 0];
    const stack = [];
    const { fnArray, argsArray } = opList;
    for (let i = 0; i < fnArray.length; i++) {
      const fn = fnArray[i];
      const args = argsArray[i];
      at = i;
      if (fn === OPS.save) stack.push([ctm, clip]);
      else if (fn === OPS.restore) [ctm, clip] = stack.pop() || [ctm, clip];
      else if (fn === OPS.transform) ctm = mul(ctm, args);
      else if (fn !== undefined && (fn === OPS.clip || fn === OPS.eoClip)) clipping = true;
      else if (clipping && fn === OPS.constructPath) {
        clipping = false;
        const mm = args && args[2];
        if (mm && mm.length === 4 && Number.isFinite(mm[0])) clip = cutBox(boxOf(ctm, mm[0], mm[1], mm[2], mm[3]));
      } else if (fn === OPS.paintFormXObjectBegin) {
        stack.push([ctm, clip]);
        if (args && Array.isArray(args[0]) && args[0].length === 6) ctm = mul(ctm, args[0]);
        else if (args && args[0] && args[0].length === 6) ctm = mul(ctm, Array.from(args[0]));
      } else if (fn === OPS.paintFormXObjectEnd) [ctm, clip] = stack.pop() || [ctm, clip];
      else if (fn === OPS.beginGroup) masks.push(!!(args && args[0] && args[0].smask));
      else if (fn === OPS.endGroup) masks.pop();
      else if (fn === OPS.paintImageXObject || fn === OPS.paintInlineImageXObject) add(ctm, args && args[0]);
      else if (fn === OPS.paintImageXObjectRepeat && args) {
        const [, sx, sy, pos] = args;
        for (let j = 0; pos && j + 1 < pos.length; j += 2) {
          add(mul(ctm, [sx, 0, 0, sy, pos[j], pos[j + 1]]), args[0]);
        }
      }
    }
    return rects;
  }

  /**
   * Rectangles in PDF user space painted by smooth shadings (`sh`, gradients), from the clip path
   * built just before them (PDF.js constructPath carries the path's [minX,minY,maxX,maxY]).
   * A designer's dark gradient panel (JBL quick start guide) must stay dark like a photo (7.9);
   * the viewer keeps only the ones that are already dark, see meanL.
   */
  function shadingRects(opList, OPS) {
    const rects = [];
    let ctm = [1, 0, 0, 1, 0, 0];
    let clip = null;
    const stack = [];
    const { fnArray, argsArray } = opList;
    for (let i = 0; i < fnArray.length; i++) {
      const fn = fnArray[i];
      const args = argsArray[i];
      if (fn === OPS.save) stack.push([ctm, clip]);
      else if (fn === OPS.restore) [ctm, clip] = stack.pop() || [ctm, clip];
      else if (fn === OPS.transform) ctm = mul(ctm, args);
      else if (fn === OPS.paintFormXObjectBegin) {
        stack.push([ctm, clip]);
        if (args && args[0] && args[0].length === 6) ctm = mul(ctm, Array.from(args[0]));
      } else if (fn === OPS.paintFormXObjectEnd) [ctm, clip] = stack.pop() || [ctm, clip];
      else if (fn === OPS.constructPath && args) {
        const mm = args[2];
        if (mm && mm.length === 4 && Number.isFinite(mm[0])) clip = boxOf(ctm, mm[0], mm[1], mm[2], mm[3]);
      } else if (fn === OPS.shadingFill && clip) rects.push(clip.slice());
    }
    return rects;
  }

  /**
   * Rectangles in PDF user space painted by filled paths (PDF.js 4+ constructPath carries the paint
   * op first and the path's [minX,minY,maxX,maxY] last). A designed slide's full-bleed dark fill
   * (deep blue title slide) must stay dark like a dark gradient panel (7.12); the viewer keeps only
   * big ones that are already, and uniformly, dark (see darkShare).
   */
  function fillRects(opList, OPS) {
    const FILLS = new Set([OPS.fill, OPS.eoFill, OPS.fillStroke, OPS.eoFillStroke, OPS.closeFillStroke, OPS.closeEOFillStroke].filter((v) => v !== undefined));
    const rects = [];
    let ctm = [1, 0, 0, 1, 0, 0];
    const stack = [];
    const { fnArray, argsArray } = opList;
    for (let i = 0; i < fnArray.length; i++) {
      const fn = fnArray[i];
      const args = argsArray[i];
      if (fn === OPS.save) stack.push(ctm);
      else if (fn === OPS.restore) ctm = stack.pop() || ctm;
      else if (fn === OPS.transform) ctm = mul(ctm, args);
      else if (fn === OPS.paintFormXObjectBegin) {
        stack.push(ctm);
        if (args && args[0] && args[0].length === 6) ctm = mul(ctm, Array.from(args[0]));
      } else if (fn === OPS.paintFormXObjectEnd) ctm = stack.pop() || ctm;
      else if (fn === OPS.constructPath && args && FILLS.has(args[0])) {
        const mm = args[2];
        if (mm && mm.length === 4 && Number.isFinite(mm[0])) rects.push(boxOf(ctm, mm[0], mm[1], mm[2], mm[3]));
      }
    }
    return rects;
  }

  /**
   * The picture that is the whole page (a scan), or null: it covers most of `view` and nothing visible is drawn
   * after it. Notes of the reader (annotations), one-color layers of the scanner and invisible recognized
   * text (`ocr`) may lie on it. Returns { box, ocr }.
   */
  function scanPicture(opList, OPS, view) {
    const pageArea = (view[2] - view[0]) * (view[3] - view[1]);
    const draws = imageDraws(opList, OPS);
    const area = (b) => Math.max(0, Math.min(b[2], view[2]) - Math.max(b[0], view[0])) * Math.max(0, Math.min(b[3], view[3]) - Math.max(b[1], view[1]));
    const d = draws.filter((o) => area(o.box) >= SCAN_AREA * pageArea).pop();
    if (!d) return null;
    const { fnArray, argsArray } = opList;
    let mode = 0;
    const stack = [];
    let note = false;
    let ocr = false;
    const isBlank = (args) => !!args && Array.isArray(args[0]) && args[0].every((g) => typeof g === 'number' || !g || g.isSpace || (typeof g.unicode === 'string' && !g.unicode.trim()));
    for (let i = 0; i < fnArray.length; i++) {
      const fn = fnArray[i];
      if (fn === undefined) continue;
      if (fn === OPS.beginAnnotation) note = true;
      else if (fn === OPS.endAnnotation) note = false;
      if (note) continue;
      if (fn === OPS.save) stack.push(mode);
      else if (fn === OPS.restore) mode = stack.length ? stack.pop() : mode;
      else if (fn === OPS.setTextRenderingMode) mode = argsArray[i][0];
      else if (fn === OPS.showText && isBlank(argsArray[i])) continue; // Word writes spaces after a picture
      else if (fn === OPS.showText && mode === 3) ocr = true;
      else if (i > d.order && (fn === OPS.showText || fn === OPS.shadingFill || (fn === OPS.constructPath && argsArray[i] && argsArray[i][0] !== OPS.endPath) || draws.some((o) => o.order === i))) return null;
    }
    return { box: d.box, ocr };
  }

  /**
   * Boxes of the white shapes a page paints, with their place in the drawing order: a white sheet
   * drawn over the corner of a photo is paper, not a part of the photo (7.34).
   */
  function whiteFills(opList, OPS) {
    const FILLS = new Set([OPS.fill, OPS.eoFill, OPS.fillStroke, OPS.eoFillStroke, OPS.closeFillStroke, OPS.closeEOFillStroke].filter((v) => v !== undefined));
    const out = [];
    let ctm = [1, 0, 0, 1, 0, 0];
    let white = false;
    const stack = [];
    const { fnArray, argsArray } = opList;
    for (let i = 0; i < fnArray.length; i++) {
      const fn = fnArray[i];
      const args = argsArray[i];
      if (fn === OPS.save) stack.push([ctm, white]);
      else if (fn === OPS.restore) [ctm, white] = stack.pop() || [ctm, white];
      else if (fn === OPS.transform) ctm = mul(ctm, args);
      else if (fn === OPS.setFillRGBColor) white = /^#f{6}$/i.test(String(args && args[0])) || (!!args && args.length === 3 && args[0] === 255 && args[1] === 255 && args[2] === 255);
      else if (fn === OPS.setFillColorN || fn === OPS.setFillTransparent) white = false;
      else if (fn === OPS.paintFormXObjectBegin) {
        stack.push([ctm, white]);
        if (args && args[0] && args[0].length === 6) ctm = mul(ctm, Array.from(args[0]));
      } else if (fn === OPS.paintFormXObjectEnd) [ctm, white] = stack.pop() || [ctm, white];
      else if (white && fn === OPS.constructPath && args && FILLS.has(args[0])) {
        const mm = args[2];
        if (mm && mm.length === 4 && Number.isFinite(mm[0])) out.push({ box: boxOf(ctm, mm[0], mm[1], mm[2], mm[3]), order: i });
      }
    }
    return out;
  }

  /** The white of `covers` (pixel boxes of white shapes drawn over a kept photo) becomes dark paper,
   *  where it runs on into the paper outside the photo's `box`. */
  // `fill`: the box is a label of this gray level (7.47), so its soft edge is a mix of it and the paper.
  function uncoverPaper(before, data, w, h, box, covers, paper, fill = 0) {
    const from = fill ? fill + 6 : 160;
    const page = mapColor(255, 255, 255, paper, !!paper);
    const low = (i) => Math.min(before[i], before[i + 1], before[i + 2]);
    const seen = new Set();
    for (const c of covers) {
      const x0 = Math.max(0, Math.floor(Math.max(box[0], c[0])));
      const y0 = Math.max(0, Math.floor(Math.max(box[1], c[1])));
      const x1 = Math.min(w, Math.ceil(Math.min(box[2], c[2]))) - 1;
      const y1 = Math.min(h, Math.ceil(Math.min(box[3], c[3]))) - 1;
      const queue = [];
      const visit = (x, y) => {
        const p = y * w + x;
        if (x < x0 || x > x1 || y < y0 || y > y1 || seen.has(p)) return;
        const v = low(p * 4);
        if (v < from) return;
        seen.add(p);
        if (v >= 250) queue.push(p);
        const i = p * 4; // a soft edge: as dark as it was light
        const t = v >= 250 ? 1 : (v - (fill || from)) / (250 - (fill || from));
        for (let k = 0; k < 3; k++) data[i + k] = Math.round(t * page[k] + (1 - t) * (fill || 0.5 * before[i + k]));
      };
      const open = (x, y) => x >= 0 && y >= 0 && x < w && y < h && low((y * w + x) * 4) >= 250;
      const edgeX0 = x0 <= box[0] + 1, edgeX1 = x1 >= box[2] - 2, edgeY0 = y0 <= box[1] + 1, edgeY1 = y1 >= box[3] - 2;
      for (let x = x0; x <= x1; x++) {
        if (edgeY0 && open(x, y0 - 1) && open(x, y0)) visit(x, y0);
        if (edgeY1 && open(x, y1 + 1) && open(x, y1)) visit(x, y1);
      }
      for (let y = y0; y <= y1; y++) {
        if (edgeX0 && open(x0 - 1, y) && open(x0, y)) visit(x0, y);
        if (edgeX1 && open(x1 + 1, y) && open(x1, y)) visit(x1, y);
      }
      while (queue.length) {
        const p = queue.pop();
        const x = p % w;
        const y = (p - x) / w;
        visit(x - 1, y); visit(x + 1, y); visit(x, y - 1); visit(x, y + 1);
      }
    }
  }

  /** Share of a pixel box's samples (~40x40 grid) whose OKLab L is below `maxL`. */
  // `except`: boxes that do not count (photos lying on a dark panel, 7.45).
  const ON_VIVID_SIDE = 0.8; // of a side
  /** Does this box lie on a vivid fill that stays bright: two opposite sides (7.46)? A dark label box there is part of that design. */
  function isOnVividFill(data, w, h, box) {
    const [x0, y0, x1, y1] = [Math.floor(box[0]) - 3, Math.floor(box[1]) - 3, Math.ceil(box[2]) + 2, Math.ceil(box[3]) + 2];
    const side = (ax, ay, bx, by) => {
      const n = Math.max(bx - ax, by - ay);
      let vivid = 0;
      for (let k = 0; k <= n; k += 2) {
        const x = ax === bx ? ax : ax + k;
        const y = ay === by ? ay : ay + k;
        if (x < 0 || y < 0 || x >= w || y >= h) continue;
        const i = (y * w + x) * 4;
        const o = rgbToOklab(data[i], data[i + 1], data[i + 2]);
        if (o[0] >= ACCENT_MIN_L && accentWeight(o[1], o[2]) >= 1) vivid++;
      }
      return vivid >= ON_VIVID_SIDE * (Math.floor(n / 2) + 1);
    };
    return (side(x0, y0, x0, y1) && side(x1, y0, x1, y1)) || (side(x0, y0, x1, y0) && side(x0, y1, x1, y1));
  }

  const GRAY_LABEL = { minL: 0.38, maxL: 0.567, maxC: 0.03, share: 0.55, white: 0.02 }; // up to #767676, white on it is 4.5:1
  /** A gray button or tag with white text (7.47): turned around, its text would lose contrast, so it stays as it is. */
  function isGrayLabel(data, w, h, box) {
    const x0 = Math.max(0, Math.floor(box[0]));
    const y0 = Math.max(0, Math.floor(box[1]));
    const x1 = Math.min(w, Math.ceil(box[2]));
    const y1 = Math.min(h, Math.ceil(box[3]));
    if (x1 - x0 < 12 || y1 - y0 < 12) return false;
    const gray = (x, y) => {
      const i = (y * w + x) * 4;
      const o = rgbToOklab(data[i], data[i + 1], data[i + 2]);
      return o[0] >= GRAY_LABEL.minL && o[0] <= GRAY_LABEL.maxL && Math.hypot(o[1], o[2]) <= GRAY_LABEL.maxC;
    };
    // The box is the label itself: gray in the middle of each side (its corners may be round).
    const mx = (x0 + x1) >> 1;
    const my = (y0 + y1) >> 1;
    if (![[mx, y0 + 2], [mx, y1 - 3], [x0 + 2, my], [x1 - 3, my]].every(([x, y]) => gray(x, y))) return false;
    let fill = 0;
    let white = 0;
    let n = 0;
    const sx = Math.max(1, Math.floor((x1 - x0) / 80));
    const sy = Math.max(1, Math.floor((y1 - y0) / 40));
    const ix = Math.round((x1 - x0) * 0.1); // white text, not the paper at round corners
    for (let y = y0; y < y1; y += sy) {
      for (let x = x0; x < x1; x += sx) {
        n++;
        if (gray(x, y)) fill++;
        else if (x > x0 + ix && x < x1 - ix && Math.min(...data.subarray((y * w + x) * 4, (y * w + x) * 4 + 3)) >= 185) white++; // thin letters at a small zoom are not full white
      }
    }
    return fill >= GRAY_LABEL.share * n && white >= GRAY_LABEL.white * n;
  }

  function darkShare(data, w, h, box, maxL, except = []) {
    const x0 = Math.max(0, Math.floor(box[0]));
    const y0 = Math.max(0, Math.floor(box[1]));
    const x1 = Math.min(w, Math.ceil(box[2]));
    const y1 = Math.min(h, Math.ceil(box[3]));
    if (x1 <= x0 || y1 <= y0) return 0;
    const sx = Math.max(1, Math.floor((x1 - x0) / 40));
    const sy = Math.max(1, Math.floor((y1 - y0) / 40));
    let dark = 0;
    let n = 0;
    for (let y = y0; y < y1; y += sy) {
      for (let x = x0; x < x1; x += sx) {
        if (except.some((r) => x >= r[0] - 1 && x <= r[2] + 1 && y >= r[1] - 1 && y <= r[3] + 1)) continue;
        const i = (y * w + x) * 4;
        if (rgbToOklab(data[i], data[i + 1], data[i + 2])[0] < maxL) dark++;
        n++;
      }
    }
    return n ? dark / n : 0;
  }

  /**
   * A designed colored panel holding light text (a green callout with white text on a slide, 7.13):
   * mostly one saturated mid-tone color (OKLab L 0.4-0.8, chroma >= 0.08) plus some near-white
   * pixels. Darkening would turn its white text dark on the lightened color; it stays as designed.
   */
  function isLightTextPanel(data, w, h, box) {
    const x0 = Math.max(0, Math.floor(box[0]));
    const y0 = Math.max(0, Math.floor(box[1]));
    const x1 = Math.min(w, Math.ceil(box[2]));
    const y1 = Math.min(h, Math.ceil(box[3]));
    if (x1 - x0 < 8 || y1 - y0 < 8) return false;
    const sx = Math.max(1, Math.floor((x1 - x0) / 80));
    const sy = Math.max(1, Math.floor((y1 - y0) / 80));
    const labs = [];
    const bins = new Map();
    for (let y = y0; y < y1; y += sy) {
      for (let x = x0; x < x1; x += sx) {
        const i = (y * w + x) * 4;
        const lab = rgbToOklab(data[i], data[i + 1], data[i + 2]);
        labs.push(lab);
        const k = Math.round(lab[0] * 20) + ',' + Math.round(lab[1] * 30) + ',' + Math.round(lab[2] * 30);
        bins.set(k, (bins.get(k) || 0) + 1);
      }
    }
    let topK = null;
    let topN = 0;
    for (const [k, n] of bins) if (n > topN) { topN = n; topK = k; }
    if (topN < 0.6 * labs.length) return false;
    const fill = labs.filter((l) => Math.round(l[0] * 20) + ',' + Math.round(l[1] * 30) + ',' + Math.round(l[2] * 30) === topK);
    const L = fill.reduce((s, l) => s + l[0], 0) / fill.length;
    const C = fill.reduce((s, l) => s + Math.hypot(l[1], l[2]), 0) / fill.length;
    if (L < 0.4 || L > 0.8 || C < 0.08) return false;
    // The box is the panel itself, not just the bounds of an arrow crossing one (7.20): its edges
    // have the panel color.
    const A = fill.reduce((q, l) => q + l[1], 0) / fill.length;
    const B = fill.reduce((q, l) => q + l[2], 0) / fill.length;
    let same = 0;
    const steps = 20;
    for (let k = 0; k < steps; k++) {
      const x = x0 + 2 + Math.round(((x1 - x0 - 5) * (k + 0.5)) / steps);
      const y = y0 + 2 + Math.round(((y1 - y0 - 5) * (k + 0.5)) / steps);
      for (const [px, py] of [[x, y0 + 2], [x, y1 - 3], [x0 + 2, y], [x1 - 3, y]]) {
        const i = (py * w + px) * 4;
        const o = rgbToOklab(data[i], data[i + 1], data[i + 2]);
        if (Math.hypot(o[0] - L, o[1] - A, o[2] - B) < 0.06) same++;
      }
    }
    if (same < 0.75 * 4 * steps) return false;
    const light = labs.filter((l) => l[0] >= 0.85 && Math.hypot(l[1], l[2]) < 0.04).length / labs.length;
    return light >= 0.005 && light <= 0.4;
  }

  /** Mean OKLab L of the RGBA pixels in a pixel box [x0,y0,x1,y1], sampled on a ~40x40 grid. */
  function meanL(data, w, h, box) {
    const x0 = Math.max(0, Math.floor(box[0]));
    const y0 = Math.max(0, Math.floor(box[1]));
    const x1 = Math.min(w, Math.ceil(box[2]));
    const y1 = Math.min(h, Math.ceil(box[3]));
    if (x1 <= x0 || y1 <= y0) return 1;
    const sx = Math.max(1, Math.floor((x1 - x0) / 40));
    const sy = Math.max(1, Math.floor((y1 - y0) / 40));
    let sum = 0;
    let n = 0;
    for (let y = y0; y < y1; y += sy) {
      for (let x = x0; x < x1; x += sx) {
        const i = (y * w + x) * 4;
        sum += rgbToOklab(data[i], data[i + 1], data[i + 2])[0];
        n++;
      }
    }
    return n ? sum / n : 1;
  }

  /**
   * Darken RGBA pixels in place, skipping `skip` rectangles in pixel space ([x0,y0,x1,y1]).
   * Returns the number of distinct colors mapped (cache size).
   */
  /** Mean OKLab [L, a, b] of a pixel box (sampled on a ~40x40 grid). */
  function meanLab(data, w, h, box) {
    const x0 = Math.max(0, Math.floor(box[0]));
    const y0 = Math.max(0, Math.floor(box[1]));
    const x1 = Math.min(w, Math.ceil(box[2]));
    const y1 = Math.min(h, Math.ceil(box[3]));
    if (x1 <= x0 || y1 <= y0) return null;
    const sx = Math.max(1, Math.floor((x1 - x0) / 40));
    const sy = Math.max(1, Math.floor((y1 - y0) / 40));
    const sum = [0, 0, 0];
    let n = 0;
    for (let y = y0; y < y1; y += sy) {
      for (let x = x0; x < x1; x += sx) {
        const i = (y * w + x) * 4;
        const o = rgbToOklab(data[i], data[i + 1], data[i + 2]);
        sum[0] += o[0]; sum[1] += o[1]; sum[2] += o[2];
        n++;
      }
    }
    return n ? sum.map((v) => v / n) : null;
  }

  /**
   * Is this image box a flat graphic on white paper (logo, icon, diagram), not a photo? (7.11, owner:
   * the Java logo and a diagram stayed white boxes.) Border mostly near-white, few distinct colors.
   * Such images are darkened like the page: the white becomes the dark page, colors keep their hue.
   */
  const FLAT_EDGE_WHITE = 0.75; // slide images often run under a title or another logo (7.20)
  const FLAT_TOP_BINS = 8;
  const FLAT_TOP_SHARE = 0.85;
  const FLAT_SMOOTH_SHARE = 0.6; // or: most colored samples equal their neighbors (a drawing with many flat colors, 7.20)
  // A soft, blurred photo is as smooth as a drawing, but its colors never repeat exactly (7.45).
  const FLAT_EXACT_SHARE = 0.4; // of the colored samples equal both neighbors exactly
  const FLAT_TOP20_SHARE = 0.3; // ... or are one of the 20 most common exact colors
  function isFlatGraphic(data, w, h, box) {
    const x0 = Math.max(0, Math.floor(box[0]));
    const y0 = Math.max(0, Math.floor(box[1]));
    const x1 = Math.min(w, Math.ceil(box[2]));
    const y1 = Math.min(h, Math.ceil(box[3]));
    if (x1 - x0 < 8 || y1 - y0 < 8) return false;
    const white = (i) => data[i] >= 235 && data[i + 1] >= 235 && data[i + 2] >= 235;
    let edge = 0;
    let edgeWhite = 0;
    const steps = 60;
    for (let k = 0; k <= steps; k++) {
      const x = Math.min(x1 - 1, x0 + Math.round(((x1 - 1 - x0) * k) / steps));
      const y = Math.min(y1 - 1, y0 + Math.round(((y1 - 1 - y0) * k) / steps));
      for (const [px, py] of [[x, y0], [x, y1 - 1], [x0, y], [x1 - 1, y]]) {
        edge++;
        if (white((py * w + px) * 4)) edgeWhite++;
      }
    }
    const whiteEdge = edgeWhite / edge;
    // A few flat colors (plus JPEG noise and anti-aliased edges) cover almost every sample.
    const bins = new Map();
    let n = 0;
    let colored = 0;
    let smooth = 0; // colored samples equal to both next neighbors
    let exact = 0; // ... to the last bit
    const shades = new Map(); // exact colors of the colored samples
    const same = (i, j) => data[i] === data[j] && data[i + 1] === data[j + 1] && data[i + 2] === data[j + 2];
    let half = 0; // ... to at least one
    let whites = 0;
    let whiteSmooth = 0;
    let sumL = 0;
    const near = (i, j) => Math.abs(data[i] - data[j]) <= 2 && Math.abs(data[i + 1] - data[j + 1]) <= 2 && Math.abs(data[i + 2] - data[j + 2]) <= 2;
    const sx = Math.max(1, Math.floor((x1 - x0) / 48));
    const sy = Math.max(1, Math.floor((y1 - y0) / 48));
    for (let y = y0; y < y1; y += sy) {
      for (let x = x0; x < x1; x += sx) {
        const i = (y * w + x) * 4;
        const k = ((data[i] >> 4) << 8) | ((data[i + 1] >> 4) << 4) | (data[i + 2] >> 4);
        bins.set(k, (bins.get(k) || 0) + 1);
        n++;
        sumL += data[i] * 0.3 + data[i + 1] * 0.6 + data[i + 2] * 0.1;
        const h1 = x + 1 >= x1 || near(i, i + 4);
        const v1 = y + 1 >= y1 || near(i, i + w * 4);
        if (white(i)) {
          whites++;
          if (h1 && v1) whiteSmooth++;
        } else {
          colored++;
          if (h1 && v1) {
            smooth++;
            if ((x + 1 >= x1 || same(i, i + 4)) && (y + 1 >= y1 || same(i, i + w * 4))) exact++;
          }
          if (h1 || v1) half++;
          const c = (data[i] << 16) | (data[i + 1] << 8) | data[i + 2];
          shades.set(c, (shades.get(c) || 0) + 1);
        }
      }
    }
    const top = [...bins.values()].sort((a, b) => b - a).slice(0, FLAT_TOP_BINS).reduce((a, b) => a + b, 0);
    if (!n) return false;
    const topShare = top / n;
    // Thin lines on see-through paper (a slide's connector arrows): what shows is the slide itself.
    if (topShare >= FLAT_TOP_SHARE && (smooth + whiteSmooth) / n >= 0.8 && sumL / n > 110) return true;
    if (whiteEdge < FLAT_EDGE_WHITE) return false;
    if (topShare >= FLAT_TOP_SHARE) return true;
    if (smooth >= FLAT_SMOOTH_SHARE * colored) {
      const top20 = [...shades.values()].sort((a, b) => b - a).slice(0, 20).reduce((a, b) => a + b, 0);
      if (exact >= FLAT_EXACT_SHARE * colored || top20 >= FLAT_TOP20_SHARE * colored) return true;
    }
    // Detailed diagrams on white: mostly paper, the rest partly flat or few colors.
    const paperShare = whites / n;
    return whiteEdge >= 0.9 && ((paperShare >= 0.6 && half >= 0.5 * colored) || (paperShare >= 0.75 && topShare >= 0.8));
  }

  /**
   * Shaded lettering on the page's own paper (the title of an ad, 7.48): a gray picture with much white in it, and a
   * line of the page's text runs over its lower or upper edge, on white. A photo ends in a straight frame there.
   */
  const OVERWRITTEN_WHITE = 0.3; // of the picture
  function isOverwrittenPaper(data, w, h, box, runs) {
    const [x0, y0, x1, y1] = [Math.max(0, Math.floor(box[0])), Math.max(0, Math.floor(box[1])), Math.min(w, Math.ceil(box[2])), Math.min(h, Math.ceil(box[3]))];
    const white = (x, y) => { const i = (y * w + x) * 4; return Math.min(data[i], data[i + 1], data[i + 2]) >= 245; };
    // Beside the letters, a little above and below the edge.
    const paperAt = (r, y) => {
      let c = 0, n = 0;
      for (let x = Math.max(x0, Math.floor(r[0])); x < Math.min(x1, r[2]); x++) for (const v of [y - 2, y + 1]) if (v >= 0 && v < h) { n++; if (white(x, v)) c++; }
      return n >= 20 && c >= 0.3 * n;
    };
    const crossed = runs.some((r) => r[0] >= x0 && r[2] <= x1 && [y0, y1].some((y) => r[1] < y - 1 && r[3] > y + 1 && paperAt(r, y)));
    if (!crossed) return false;
    let n = 0, whites = 0;
    for (let y = y0; y < y1; y += 2) {
      for (let x = x0; x < x1; x += 2) {
        const i = (y * w + x) * 4;
        n++;
        if (white(x, y)) whites++;
        else if (Math.max(data[i], data[i + 1], data[i + 2]) - Math.min(data[i], data[i + 1], data[i + 2]) > 16) return false;
      }
    }
    return whites >= OVERWRITTEN_WHITE * n;
  }

  /**
   * The whole page drawn as one light picture (an infographic) under the page's text: it is the page, and
   * is darkened like one. Photos, maps with shading and scans have far fewer smooth places.
   */
  const DRAWING_SMOOTH = 0.8; // of the samples equal their neighbors
  const DRAWING_LIGHT = 0.5; // of them are light
  const DRAWING_TEXTS = 10;
  function isPageDrawing(data, w, h, box, runs) {
    const [x0, y0, x1, y1] = [Math.max(0, Math.floor(box[0])), Math.max(0, Math.floor(box[1])), Math.min(w, Math.ceil(box[2])) - 1, Math.min(h, Math.ceil(box[3])) - 1];
    if (runs.length < DRAWING_TEXTS || (x1 - x0) * (y1 - y0) < FRAME_PAGE * w * h) return false;
    const near = (i, j) => Math.abs(data[i] - data[j]) <= 2 && Math.abs(data[i + 1] - data[j + 1]) <= 2 && Math.abs(data[i + 2] - data[j + 2]) <= 2;
    let n = 0;
    let smooth = 0;
    let light = 0;
    for (let y = y0; y < y1; y += 3) {
      for (let x = x0; x < x1; x += 3) {
        const i = (y * w + x) * 4;
        n++;
        if (near(i, i + 4) && near(i, i + w * 4)) smooth++;
        if (0.3 * data[i] + 0.6 * data[i + 1] + 0.1 * data[i + 2] > 200) light++;
      }
    }
    return smooth >= DRAWING_SMOOTH * n && light >= DRAWING_LIGHT * n;
  }

  /**
   * A whole page flattened into one picture (paper, photos and boxes) with its text drawn on top (7.43):
   * the page is darkened, only the photos in it stay. Returns [{ box, cut }] of those (`cut`: one row of a
   * shape without a straight frame, its paper is not a part of it), or null when the picture is not such a page.
   */
  const FLATTENED_TEXTS = 40; // text runs
  const FLATTENED_PAPER = 0.3; // of the page is white
  const FLATTENED_ON_PAPER = 0.5; // of the runs lie on white
  const PHOTO_TILES = 5; // a photo is at least this many tiles wide and high
  const CUT_MIN = 0.15; // of the longer page side: a smaller shape without a straight frame is a logo
  const PHOTO_BUSY = 0.35; // of its samples differ from their neighbors
  function pagePhotos(data, w, h, box, runs) {
    if (runs.length < FLATTENED_TEXTS || (Math.min(w, box[2]) - Math.max(0, box[0])) * (Math.min(h, box[3]) - Math.max(0, box[1])) < FRAME_PAGE * w * h) return null;
    const T = Math.max(6, Math.round(Math.max(w, h) / 150));
    const W = Math.ceil(w / T);
    const H = Math.ceil(h / T);
    const white = (i) => Math.min(data[i], data[i + 1], data[i + 2]) >= 245;
    const paper = new Uint8Array(W * H);
    let papers = 0;
    // Letters take much of the white of the paper they are written on.
    const written = new Uint8Array(W * H);
    for (const r of runs) for (let y = Math.max(0, Math.floor(r[1] / T)); y <= Math.min(H - 1, Math.floor(r[3] / T)); y++) for (let x = Math.max(0, Math.floor(r[0] / T)); x <= Math.min(W - 1, Math.floor(r[2] / T)); x++) written[y * W + x] = 1;
    for (let ty = 0; ty < H; ty++) {
      for (let tx = 0; tx < W; tx++) {
        let n = 0;
        let c = 0;
        for (let y = ty * T; y < Math.min(h, (ty + 1) * T); y += 2) for (let x = tx * T; x < Math.min(w, (tx + 1) * T); x += 2) { n++; if (white((y * w + x) * 4)) c++; }
        if (c >= (written[ty * W + tx] ? 0.1 : 0.4) * n) { paper[ty * W + tx] = 1; papers++; }
      }
    }
    if (papers < FLATTENED_PAPER * W * H) return null;
    const on = runs.filter((r) => {
      const x = Math.min(W - 1, Math.max(0, Math.floor((r[0] + r[2]) / 2 / T)));
      const y = Math.min(H - 1, Math.max(0, Math.floor((r[1] + r[3]) / 2 / T)));
      return paper[y * W + x];
    });
    if (on.length < FLATTENED_ON_PAPER * runs.length) return null;
    const out = [];
    const seen = paper.slice();
    const near = (i, j) => Math.abs(data[i] - data[j]) + Math.abs(data[i + 1] - data[j + 1]) + Math.abs(data[i + 2] - data[j + 2]) <= 6;
    for (let s = 0; s < seen.length; s++) {
      if (seen[s]) continue;
      const list = [s];
      seen[s] = 1;
      let x0 = W, y0 = H, x1 = 0, y1 = 0;
      for (let k = 0; k < list.length; k++) {
        const x = list[k] % W;
        const y = (list[k] - x) / W;
        x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
        for (const [q, ok] of [[list[k] - 1, x > 0], [list[k] + 1, x + 1 < W], [list[k] - W, y > 0], [list[k] + W, y + 1 < H]]) if (ok && !seen[q]) { seen[q] = 1; list.push(q); }
      }
      if (x1 - x0 + 1 < PHOTO_TILES || y1 - y0 + 1 < PHOTO_TILES) continue;
      let n = 0;
      let busy = 0;
      for (const t of list) {
        const X = (t % W) * T;
        const Y = Math.floor(t / W) * T;
        for (const [dx, dy] of [[1, 1], [T >> 1, T >> 1], [T - 2, 1], [1, T - 2]]) {
          const x = X + dx;
          const y = Y + dy;
          if (x + 1 >= w || y + 1 >= h) continue;
          const i = (y * w + x) * 4;
          n++;
          if (!near(i, i + 4) || !near(i, i + w * 4)) busy++;
        }
      }
      if (busy < PHOTO_BUSY * n) continue; // a flat colored box: mapped like the rest of the page
      if (list.length < 0.85 * (x1 - x0 + 1) * (y1 - y0 + 1)) {
        // No straight frame: a small one is a logo, mapped with the page; of a big one its outline, row by row.
        if (Math.max(x1 - x0 + 1, y1 - y0 + 1) * T < CUT_MIN * Math.max(w, h)) continue;
        const rows = new Map();
        for (const t of list) { const y = Math.floor(t / W); const x = t % W; const r = rows.get(y) || [x, x]; rows.set(y, [Math.min(r[0], x), Math.max(r[1], x)]); }
        for (const [y, [a, b]] of rows) out.push({ box: [Math.max(0, (a - 1) * T), y * T, Math.min(w, (b + 2) * T), Math.min(h, (y + 1) * T)], cut: true });
        continue;
      }
      // Its exact edges: the tiles beside it can hold a part of it.
      const b = [Math.max(0, (x0 - 1) * T), Math.max(0, (y0 - 1) * T), Math.min(w, (x1 + 2) * T), Math.min(h, (y1 + 2) * T)];
      const col = (x) => { let c = 0; let m = 0; for (let y = b[1]; y < b[3]; y += 2) { m++; if (!white((y * w + x) * 4)) c++; } return c > 0.25 * m; };
      const row = (y) => { let c = 0; let m = 0; for (let x = b[0]; x < b[2]; x += 2) { m++; if (!white((y * w + x) * 4)) c++; } return c > 0.25 * m; };
      while (b[0] < b[2] - 1 && !col(b[0])) b[0]++;
      while (b[2] > b[0] + 1 && !col(b[2] - 1)) b[2]--;
      while (b[1] < b[3] - 1 && !row(b[1])) b[1]++;
      while (b[3] > b[1] + 1 && !row(b[3] - 1)) b[3]--;
      out.push({ box: b, cut: false });
    }
    return out;
  }

  /**
   * A faded photo that the page's text is written on (a newsletter's sky and beach, 7.36) is paper: it is
   * darkened with the page, else its text boxes stay light beside dark ones. `over`: pictures on top of it.
   */
  const BACKDROP_MIN_AREA = 0.12; // of the page
  const BACKDROP_MIN_TEXT = 0.12; // of the picture lies under text
  const BACKDROP_LIGHT_L = 0.78;
  const BACKDROP_LIGHT_SHARE = 0.85; // of what shows between the text
  function isPaleBackdrop(data, w, h, box, runs, over = []) {
    const x0 = Math.max(0, Math.floor(box[0]));
    const y0 = Math.max(0, Math.floor(box[1]));
    const x1 = Math.min(w, Math.ceil(box[2]));
    const y1 = Math.min(h, Math.ceil(box[3]));
    const area = (x1 - x0) * (y1 - y0);
    if (x1 <= x0 || y1 <= y0 || area < BACKDROP_MIN_AREA * w * h) return false;
    const inside = runs.filter((r) => r[0] >= x0 - 2 && r[2] <= x1 + 2 && r[1] >= y0 - 2 && r[3] <= y1 + 2);
    if (inside.reduce((a, r) => a + (r[2] - r[0]) * (r[3] - r[1]), 0) < BACKDROP_MIN_TEXT * area) return false;
    const covers = inside.concat(over);
    let n = 0;
    let light = 0;
    for (let i = 0; i < 48; i++) {
      for (let k = 0; k < 48; k++) {
        const x = Math.floor(x0 + ((k + 0.5) / 48) * (x1 - x0));
        const y = Math.floor(y0 + ((i + 0.5) / 48) * (y1 - y0));
        if (covers.some((r) => x >= r[0] - 1 && x <= r[2] + 1 && y >= r[1] - 1 && y <= r[3] + 1)) continue;
        const q = (y * w + x) * 4;
        n++;
        if (rgbToOklab(data[q], data[q + 1], data[q + 2])[0] >= BACKDROP_LIGHT_L) light++;
      }
    }
    return n >= 50 && light >= BACKDROP_LIGHT_SHARE * n;
  }

  // Its light colors become nearly gray, so the mapping takes them for paper: a strong pale blue would stay
  // half light, and the text on it could be neither dark nor light.
  function muteBackdrop(data, w, h, box, over = []) {
    const x0 = Math.max(0, Math.floor(box[0]));
    const y0 = Math.max(0, Math.floor(box[1]));
    const x1 = Math.min(w, Math.ceil(box[2]));
    const y1 = Math.min(h, Math.ceil(box[3]));
    for (let y = y0; y < y1; y++) {
      const row = over.filter((r) => y >= r[1] - 1 && y <= r[3] + 1);
      for (let x = x0; x < x1; x++) {
        if (row.length && row.some((r) => x >= r[0] - 1 && x <= r[2] + 1)) continue;
        const i = (y * w + x) * 4;
        const gray = 0.3 * data[i] + 0.6 * data[i + 1] + 0.1 * data[i + 2];
        const o = rgbToOklab(data[i], data[i + 1], data[i + 2]);
        // A beige box, already near gray, may go on beyond the picture: left as it is.
        const k = 0.75 * Math.min(1, Math.max(0, (o[0] - 0.7) / 0.06)) * Math.min(1, Math.max(0, (Math.hypot(o[1], o[2]) - 0.035) / 0.02));
        if (!k) continue;
        for (let c = 0; c < 3; c++) data[i + c] += (gray - data[i + c]) * k;
      }
    }
  }

  /**
   * Is this picture a QR code? Three corners hold the finder mark: dark-light-dark-light-dark runs of
   * 1:1:3:1:1 through its middle, both ways. Many phones cannot read an inverted one (7.37).
   */
  function isQrCode(data, w, h, box) {
    const x0 = Math.max(0, Math.floor(box[0]));
    const y0 = Math.max(0, Math.floor(box[1]));
    const x1 = Math.min(w, Math.ceil(box[2]));
    const y1 = Math.min(h, Math.ceil(box[3]));
    if (Math.min(x1 - x0, y1 - y0) < 21 || Math.abs((x1 - x0) / (y1 - y0) - 1) > 0.1) return false;
    const dark = (x, y) => { const i = (y * w + x) * 4; return data[i] * 0.3 + data[i + 1] * 0.6 + data[i + 2] * 0.1 < 128; };
    // the code itself, without the white margin
    let [l, t, r, b] = [x1, y1, x0 - 1, y0 - 1];
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) if (dark(x, y)) { if (x < l) l = x; if (x > r) r = x; if (y < t) t = y; if (y > b) b = y; }
    const size = r - l + 1;
    if (size < 21 || Math.abs(size - (b - t + 1)) > 0.05 * size + 1) return false;
    // `at(k)`: is the k-th pixel from the outer edge dark? Gives the size of one module, or 0.
    const mark = (at) => {
      const runs = [];
      let k = 0;
      for (let want = true; runs.length < 5; want = !want) {
        const from = k;
        while (k < size && at(k) === want) k++;
        if (k === from || k >= size) return 0;
        runs.push(k - from);
      }
      const m = k / 7;
      const slack = Math.max(1.1, 0.4 * m);
      return runs.every((n, i) => Math.abs(n - (i === 2 ? 3 : 1) * m) <= slack) ? m : 0;
    };
    const corner = (right, low) => {
      const X = (k) => (right ? r - k : l + k);
      const Y = (k) => (low ? b - k : t + k);
      for (let d = Math.floor(size / 60); d <= size / 5; d++) {
        const m = mark((k) => dark(X(k), Y(d)));
        if (m && d >= 2 * m && d <= 5 * m && mark((k) => dark(X(d), Y(k)))) return true;
      }
      return false;
    };
    return [corner(false, false), corner(true, false), corner(false, true), corner(true, true)].filter(Boolean).length === 3;
  }

  /**
   * Colored shapes and what is drawn on them (7.20, 7.22). Mapping each pixel alone breaks soft
   * edges: the mix of a red slice and a white label is pink, and pink maps to neither of their
   * new colors. So the page is split into fills (flat or smoothly shaded areas); a pixel between
   * them is read as a mix of the fills beside it plus some ink, and gets the same mix of new colors.
   * Returns null on pages without colored fills: there the plain mapping is already smooth.
   */
  const ACCENT_FILL = 0.3; // accentWeight from which a fill counts as colored
  const FLAT_STEP = 24; // RGB steps between neighbors inside a fill
  const THIN_SHARE = 0.0075; // of the longer page side: flat spots up to twice this wide can be letter stems
  const LABEL_SHARE = 0.12; // of the longer page side: white drawings bigger than this are dividers, not letters
  const HOLE_SHARE = 0.8; // of a white drawing beside small colored areas: the hole of a bold letter
  const HOLE_REACH = 6; // times thin: how far outside a letter its hole's color is looked for
  const PALE_BOX = 200; // RGB, its lowest channel
  /**
   * Is this white spot the inside of a letter (the hole of an O in a logo or a title), not a white sign on
   * a colored button (7.45)? It is solid, a thin stroke of the color runs around it with paper right behind,
   * and next to it stands another letter of that color and height that carries no white sign itself.
   * comp: its pixels, box: [x0, y0, x1, y1] (inclusive), C: the color around it.
   */
  const HOLE_STROKE = 1.3; // of the spot's longer side: the stroke around it is thinner
  function isLetterHole(src, w, h, comp, box, C) {
    const [x0, y0, x1, y1] = box;
    const bw = x1 - x0 + 1;
    const bh = y1 - y0 + 1;
    if (comp.length < 0.4 * bw * bh) return false;
    const rows = new Map();
    for (const p of comp) {
      const y = Math.floor(p / w);
      const x = p - y * w;
      const r = rows.get(y);
      if (!r) rows.set(y, [x, x, 1]); else { r[0] = Math.min(r[0], x); r[1] = Math.max(r[1], x); r[2]++; }
    }
    let broken = 0;
    for (const r of rows.values()) if (r[2] < r[1] - r[0] + 1) broken++;
    if (broken > 0.15 * rows.size) return false; // a ring, a digit
    const isC = (p) => Math.abs(src[p * 4] - C[0]) + Math.abs(src[p * 4 + 1] - C[1]) + Math.abs(src[p * 4 + 2] - C[2]) <= 60;
    const pale = (p) => Math.min(src[p * 4], src[p * 4 + 1], src[p * 4 + 2]) >= PALE_BOX;
    const cx = Math.round((x0 + x1) / 2);
    const cy = Math.round((y0 + y1) / 2);
    const most = HOLE_STROKE * Math.max(bw, bh) + 3;
    // How far the color goes on from the spot's edge until paper shows; 0: too far, or no paper.
    const through = (x, y, dx, dy) => {
      let seen = false;
      for (let k = 1; k <= most; k++) {
        x += dx; y += dy;
        if (x < 0 || y < 0 || x >= w || y >= h) return 0;
        const p = y * w + x;
        if (isC(p)) seen = true; else if (seen && pale(p)) return k;
      }
      return 0;
    };
    const mid = rows.get(cy) || [x0, x1];
    const left = through(mid[0], cy, -1, 0);
    const right = through(mid[1], cy, 1, 0);
    const up = through(cx, y0, 0, -1);
    const down = through(cx, y1, 0, 1);
    if (!left || !right || !up || !down) return false;
    const top = y0 - up;
    const bottom = y1 + down;
    const tall = bottom - top;
    // One shape of the color from this pixel: does it look like a letter beside this one?
    const letter = (start) => {
      const seen = new Set([start]);
      const list = [start];
      let a0 = w, a1 = 0, b0 = h, b1 = 0;
      for (let i = 0; i < list.length; i++) {
        const p = list[i];
        const x = p % w;
        const y = (p - x) / w;
        a0 = Math.min(a0, x); a1 = Math.max(a1, x); b0 = Math.min(b0, y); b1 = Math.max(b1, y);
        if (b1 - b0 > 2 * tall || a1 - a0 > 2.5 * tall) return false;
        for (const [q, ok] of [[p - 1, x > 0], [p + 1, x < w - 1], [p - w, y > 0], [p + w, y < h - 1]]) if (ok && !seen.has(q) && isC(q)) { seen.add(q); list.push(q); }
      }
      if (b1 - b0 < 0.55 * tall || b1 - b0 > 1.7 * tall) return false;
      // white inside it, cut off from the paper around it?
      const W = a1 - a0 + 3;
      const H = b1 - b0 + 3;
      const out = new Uint8Array(W * H);
      const todo = [0];
      out[0] = 1;
      while (todo.length) {
        const q = todo.pop();
        const x = q % W;
        const y = (q - x) / W;
        for (const [n, ok] of [[q - 1, x > 0], [q + 1, x < W - 1], [q - W, y > 0], [q + W, y < H - 1]]) {
          if (!ok || out[n]) continue;
          const nx = (n % W) + a0 - 1;
          const ny = Math.floor(n / W) + b0 - 1;
          if (seen.has(ny * w + nx)) continue;
          out[n] = 1;
          todo.push(n);
        }
      }
      for (let y = 1; y < H - 1; y++) for (let x = 1; x < W - 1; x++) if (!out[y * W + x] && pale((y + b0 - 1) * w + x + a0 - 1)) return false;
      return true;
    };
    for (const [from, dir] of [[mid[0] - left, -1], [mid[1] + right, 1]]) {
      const tried = [];
      for (let k = 0; k <= 2 * tall; k += 2) {
        const x = from + dir * k;
        if (x < 0 || x >= w) break;
        for (const y of [cy, Math.round((cy + bottom) / 2), Math.round((cy + top) / 2)]) {
          const p = y * w + x;
          if (y < 0 || y >= h || !isC(p) || tried.some((q) => Math.abs((q % w) - x) < 5)) continue;
          tried.push(p);
          if (letter(p)) return true;
        }
        if (tried.length > 8) break;
      }
    }
    return false;
  }
  const LETTER_PX = 12; // white pixels that make a label
  const GRAY_FILL_L = [0.35, 0.88]; // a big gray fill in this range can carry white letters like a colored one (7.42)
  const GRAY_FILL_RGB = [60, 216]; // about the same range, as RGB
  const GAP_SOLID = 0.85; // of its box: a white spot this full between two fills is the gap between them, not a letter
  const OUTLINE = 0.55; // of `thin`: how far the paper can be from the dark side of a shape's outline
  const FILL_NOISE = 48; // RGB steps: a speck this close to the fill around it is noise
  const SHADE_INK = 0.25; // part of black in such a shade
  const NEAR = 3; // px: how far an edge pixel looks for the fills beside it
  // The part of the page with colored pixels, with room around it: [x0, y0, x1, y1] or null.
  function coloredBox(data, w, h, tint, room) {
    let n = 0;
    let x0 = w, y0 = h, x1 = 0, y1 = 0;
    // Flat gray fills (the gray bar of a chart) belong to it too, but alone they don't count (7.42).
    let grays = 0;
    let gx0 = w, gy0 = h, gx1 = 0, gy1 = 0;
    const up = 4 * w * 4;
    for (let y = 1; y < h; y += 2) {
      for (let x = 1; x < w; x += 2) {
        const i = (y * w + x) * 4;
        const hi = Math.max(data[i], data[i + 1], data[i + 2]);
        if (hi >= GRAY_FILL_RGB[0] && hi <= GRAY_FILL_RGB[1] && x > 4 && y > 4 && data[i] === data[i - 16] && data[i] === data[i - up] && data[i + 1] === data[i - 15] && data[i + 2] === data[i - up + 2]) {
          grays++;
          if (x < gx0) gx0 = x;
          if (x > gx1) gx1 = x;
          if (y < gy0) gy0 = y;
          if (y > gy1) gy1 = y;
        }
        if (hi < 100 || hi - Math.min(data[i], data[i + 1], data[i + 2]) < 20) continue;
        if (n >= 50 && x >= x0 && x <= x1 && y <= y1) continue;
        const o = rgbToOklab(data[i], data[i + 1], data[i + 2]);
        if (accentWeight(o[1], o[2], tint) <= ACCENT_FILL) continue;
        n++;
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
      }
    }
    if (n >= 50 && grays >= 50) { x0 = Math.min(x0, gx0); y0 = Math.min(y0, gy0); x1 = Math.max(x1, gx1); y1 = Math.max(y1, gy1); }
    return n < 50 ? null : [Math.max(0, x0 - room), Math.max(0, y0 - room), Math.min(w, x1 + room), Math.min(h, y1 + room)];
  }

  // `side`: the longer side of the whole page (data can be a part of it).
  function fillMap(data, w, h, boxes, tint, side) {
    const size = w * h;
    const far = 60000;
    const thin = Math.max(3, Math.round(THIN_SHARE * side));
    const diff = (p, q) => {
      const i = p * 4;
      const j = q * 4;
      return Math.abs(data[i] - data[j]) + Math.abs(data[i + 1] - data[j + 1]) + Math.abs(data[i + 2] - data[j + 2]);
    };
    // Is the step to the pixel `d` further a smooth one?
    const steep = (p, d) => {
      const i = p * 4;
      const j = i + d * 4;
      return Math.abs(data[i] - data[j]) + Math.abs(data[i + 1] - data[j + 1]) + Math.abs(data[i + 2] - data[j + 2]) > FLAT_STEP;
    };
    // 1. depth: 0 = not flat, else how deep inside its flat area (city-block steps, capped).
    const depth = new Uint8Array(size);
    const edge = new Uint8Array(size);
    for (let y = 0, p = 0; y < h; y++) {
      for (let x = 0; x < w; x++, p++) {
        if (x + 1 < w && steep(p, 1)) { edge[p] = 1; edge[p + 1] = 1; }
        if (y + 1 < h && steep(p, w)) { edge[p] = 1; edge[p + w] = 1; }
        if (edge[p]) continue;
        depth[p] = 1 + Math.min(250, x ? depth[p - 1] : 250, y ? depth[p - w] : 250);
      }
    }
    for (let y = h - 1, p = size - 1; y >= 0; y--) {
      for (let x = w - 1; x >= 0; x--, p--) {
        if (depth[p]) depth[p] = Math.min(depth[p], 1 + Math.min(250, x + 1 < w ? depth[p + 1] : 250, y + 1 < h ? depth[p + w] : 250));
      }
    }
    const skipped = new Uint8Array(size);
    for (const b of boxes) for (let y = b[1]; y < b[3]; y++) skipped.fill(1, y * w + b[0], y * w + b[2]);
    // 2. flat areas; kind: 0 = not flat, 1 = fill, 2 = colored fill, 3 = thin neutral spot (letter stem?).
    const kind = new Uint8Array(size);
    const area = new Int32Array(size); // which flat area a pixel is in (1, 2, ...)
    let areas = 0;
    const stack = new Int32Array(size);
    const spots = [];
    const first = [0]; // one pixel of each area, for its color
    const means = [null]; // and its mean color
    const tiny = [false]; // at most a bold letter: white inside is its hole (D, R, A), not a label
    const speck = [false]; // only a few pixels
    const stroke = [false]; // no wider than a bold letter's stroke
    const slim = [false]; // and is it as small as a letter (colored text)? Then nothing is written on it
    const isAccent = (p) => {
      const o = rgbToOklab(data[p * 4], data[p * 4 + 1], data[p * 4 + 2]);
      return accentWeight(o[1], o[2], tint) > ACCENT_FILL;
    };
    for (let s = 0; s < size; s++) {
      if (!depth[s] || kind[s] || skipped[s]) continue;
      let n = 0;
      let top = 0;
      let deep = 0;
      stack[top++] = s;
      kind[s] = 1;
      while (n < top) { // breadth first: the list stays in `stack`
        const p = stack[n++];
        if (depth[p] > deep) deep = depth[p];
        const x = p % w;
        if (x && depth[p - 1] && !kind[p - 1] && !skipped[p - 1]) { kind[p - 1] = 1; stack[top++] = p - 1; }
        if (x + 1 < w && depth[p + 1] && !kind[p + 1] && !skipped[p + 1]) { kind[p + 1] = 1; stack[top++] = p + 1; }
        if (p >= w && depth[p - w] && !kind[p - w] && !skipped[p - w]) { kind[p - w] = 1; stack[top++] = p - w; }
        if (p + w < size && depth[p + w] && !kind[p + w] && !skipped[p + w]) { kind[p + w] = 1; stack[top++] = p + w; }
      }
      const spot = deep <= thin && !isAccent(s);
      if (spot) spots.push(stack.slice(0, n));
      areas++;
      first.push(s);
      tiny.push(deep <= thin && n < 6 * thin * thin);
      speck.push(n <= 0.25 * thin * thin);
      slim.push(deep <= thin && n < 3 * thin * thin);
      stroke.push(deep <= thin);
      let sample = 0;
      let vivid = 0;
      const mean = [0, 0, 0];
      const step = Math.max(1, Math.floor(n / 500));
      for (let k = 0; k < n; k += step) {
        const q = stack[k] * 4;
        sample++;
        if (isAccent(stack[k])) vivid++;
        mean[0] += data[q]; mean[1] += data[q + 1]; mean[2] += data[q + 2];
      }
      means.push(mean.map((v) => Math.round(v / sample)));
      const L = rgbToOklab(means[areas][0], means[areas][1], means[areas][2])[0];
      const to = spot ? 3 : vivid >= 0.5 * sample || (deep > 2 * thin && L >= GRAY_FILL_L[0] && L <= GRAY_FILL_L[1]) ? 2 : 1;
      for (let k = 0; k < n; k++) {
        kind[stack[k]] = to;
        area[stack[k]] = areas;
      }
    }
    // 3. the nearest fill of every other pixel (two-pass chamfer).
    const near = new Int32Array(size).fill(-1);
    const dist = new Uint16Array(size).fill(far);
    const seed = (p) => { near[p] = p; dist[p] = 0; };
    let anySlim = false;
    for (let p = 0; p < size; p++) {
      if (kind[p] === 2 && slim[area[p]]) anySlim = true;
      else if (kind[p] === 1 || kind[p] === 2) seed(p);
    }
    const pull = (p, q, d) => { if (dist[q] + d < dist[p]) { dist[p] = dist[q] + d; near[p] = near[q]; } };
    const spread = () => {
      for (let y = 0, p = 0; y < h; y++) {
        for (let x = 0; x < w; x++, p++) {
          if (!dist[p]) continue;
          if (x) pull(p, p - 1, 2);
          if (y) { pull(p, p - w, 2); if (x) pull(p, p - w - 1, 3); if (x + 1 < w) pull(p, p - w + 1, 3); }
        }
      }
      for (let y = h - 1, p = size - 1; y >= 0; y--) {
        for (let x = w - 1; x >= 0; x--, p--) {
          if (!dist[p]) continue;
          if (x + 1 < w) pull(p, p + 1, 2);
          if (y + 1 < h) { pull(p, p + w, 2); if (x + 1 < w) pull(p, p + w + 1, 3); if (x) pull(p, p + w - 1, 3); }
        }
      }
    };
    spread();
    if (anySlim) {
      // A small colored area beside a colored fill is a gap between its letters, not colored text.
      const gap = new Map();
      for (let p = 0; p < size; p++) {
        const a = area[p];
        if (kind[p] !== 2 || !slim[a] || gap.has(a)) continue;
        const q = near[p];
        gap.set(a, q >= 0 && kind[q] === 2 && dist[p] < 4 * thin);
      }
      for (const [a, is] of gap) if (is) slim[a] = false;
      // ... or, in almost the same color, noise of a compressed picture: a part of that fill (7.32).
      const noise = new Set();
      const around = 2 * thin;
      for (const [a, is] of gap) {
        if (!is || !speck[a]) continue;
        const x = first[a] % w;
        const y = (first[a] - x) / w;
        for (let Y = Math.max(0, y - around); Y <= Math.min(h - 1, y + around) && !noise.has(a); Y++) {
          for (let X = Math.max(0, x - around); X <= Math.min(w - 1, x + around); X++) {
            const c = area[Y * w + X];
            if (!c || gap.has(c) || kind[Y * w + X] !== 2) continue;
            const [m, f] = [means[a], means[c]];
            if (Math.abs(m[0] - f[0]) + Math.abs(m[1] - f[1]) + Math.abs(m[2] - f[2]) <= FILL_NOISE) { noise.add(a); break; }
            // ... or the soft middle of a dark letter on that fill, a shade of it: ink, not a fill of its own (7.46).
            const u = unmix(m, f, f, 0);
            if (u.ink >= SHADE_INK && u.off <= MIX_NOISE * MIX_NOISE * 4) { noise.add(a); break; }
          }
        }
      }
      for (const a of noise) gap.delete(a);
      if (noise.size) for (let p = 0; p < size; p++) if (kind[p] === 2 && noise.has(area[p])) kind[p] = 0;
      for (let p = 0; p < size; p++) if (kind[p] === 2 && gap.has(area[p])) seed(p);
      spread();
    }
    // The hole of a white 6 or e on a slice is as small as a bold colored letter, but the slice goes on
    // just outside the stroke: it is a part of the slice, and the stroke a label on it (7.28, 7.29).
    const goesOn = (a) => {
      const s = first[a];
      const x = s % w;
      const c = means[a];
      for (const [d, room] of [[-1, x], [1, w - 1 - x], [-w, (s - x) / w], [w, h - 1 - (s - x) / w]]) {
        for (let k = 1, p = s + d; k <= Math.min(room, HOLE_REACH * thin); k++, p += d) {
          const b = area[p];
          if (b === a || kind[p] !== 2 || tiny[b]) continue;
          if (Math.abs(means[b][0] - c[0]) + Math.abs(means[b][1] - c[1]) + Math.abs(means[b][2] - c[2]) <= 2 * FLAT_STEP) return true;
        }
      }
      return false;
    };
    for (let a = 1; a <= areas; a++) if (tiny[a] && kind[first[a]] === 2 && goesOn(a)) { tiny[a] = false; slim[a] = false; }
    // 4. thin neutral spots: letters when they lie on a colored fill, else ordinary fills.
    for (const list of spots) {
      let on = 0;
      let beside = 0; // light spots next to the paper are gaps in a drawing, not letters
      const s = list[0] * 4;
      const isLight = data[s] + data[s + 1] + data[s + 2] > 480;
      for (const p of list) {
        if (near[p] >= 0 && kind[near[p]] === 2 && !slim[area[near[p]]]) on++;
        if (isLight && [-5, 5, -5 * w, 5 * w].some((d) => kind[p + d] === 1)) beside++;
      }
      if (on < 0.7 * list.length || beside > 0.03 * list.length) for (const p of list) { kind[p] = 1; near[p] = p; dist[p] = 0; }
    }
    // 5. white drawings on colored fills: letters stay white; dividers and grid lines, which touch the
    // paper or run across the page, go dark with it.
    const white = new Uint8Array(size); // 1 = white letter, 2 = divider
    const label = LABEL_SHARE * side;
    const isWhite = (p) => kind[p] !== 2 && !skipped[p] && Math.min(data[p * 4], data[p * 4 + 1], data[p * 4 + 2]) >= 225;
    for (let s = 0; s < size; s++) {
      if (white[s] || kind[s] === 1 || !isWhite(s)) continue;
      let n = 0;
      let top = 0;
      let x0 = w, x1 = 0, y0 = h, y1 = 0, paper = false;
      stack[top++] = s;
      white[s] = 1;
      while (n < top) {
        const p = stack[n++];
        const x = p % w;
        const y = (p - x) / w;
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
        for (let dy = -1; dy <= 1; dy++) {
          for (let dx = -1; dx <= 1; dx++) {
            if (x + dx < 0 || x + dx >= w || y + dy < 0 || y + dy >= h) continue;
            const q = p + dy * w + dx;
            if (white[q]) continue;
            // Paper, or a pale box: brighter dots in the holes of the letters on it are no letters (7.44).
            if (kind[q] === 1 && !skipped[q] && Math.min(data[q * 4], data[q * 4 + 1], data[q * 4 + 2]) >= PALE_BOX) { paper = true; continue; }
            if (!isWhite(q)) continue;
            white[q] = 1;
            stack[top++] = q;
          }
        }
      }
      // All of a letter's hole is next to that letter; a white stroke only passes small flat spots.
      let inLetter = 0;
      for (let k = 0; k < n; k++) { const q = near[stack[k]]; if (q >= 0 && (slim[area[q]] || tiny[area[q]])) inLetter++; }
      // The gap between two bars, closed by grid lines, shows the paper (7.42).
      let gap = false;
      if (n >= GAP_SOLID * (x1 - x0 + 1) * (y1 - y0 + 1)) {
        const beside = new Map();
        for (let k = 0; k < n; k++) { const q = near[stack[k]]; if (q >= 0) beside.set(area[q], (beside.get(area[q]) || 0) + 1); }
        const two = [...beside].filter((e) => e[1] >= 0.25 * n);
        gap = two.length === 2 && diff(first[two[0][0]], first[two[1][0]]) > FLAT_STEP;
      }
      let off = paper || gap || inLetter > HOLE_SHARE * n || x1 - x0 > label || y1 - y0 > label;
      if (!off && n >= 4) {
        const by = near[stack[0]];
        const c = by >= 0 && kind[by] === 2 && means[area[by]];
        off = !!c && isLetterHole(data, w, h, stack.slice(0, n), [x0, y0, x1, y1], c);
      }
      if (off) for (let k = 0; k < n; k++) white[stack[k]] = 2;
    }
    // 6. a fill that carries white letters keeps its designed color: raised, it would drown them.
    const letters = new Int32Array(areas + 1);
    for (let p = 0; p < size; p++) if (white[p] === 1 && near[p] >= 0 && dist[p] < 4 * thin && kind[near[p]] === 2) letters[area[near[p]]]++;
    const keepArea = new Uint8Array(areas + 1);
    const keptColors = [];
    for (let a = 1; a <= areas; a++) {
      if (slim[a] || letters[a] < LETTER_PX) continue;
      const q = first[a] * 4;
      if (rgbToOklab(data[q], data[q + 1], data[q + 2])[0] < ACCENT_MIN_L) keptColors.push(first[a]);
    }
    // Lines may cut one shape into several areas: all areas of that color are kept.
    const alike = new Set();
    for (let a = 1; a <= areas; a++) if (!slim[a] && keptColors.some((q) => diff(first[a], q) <= FLAT_STEP)) { keepArea[a] = 1; if (stroke[a] && letters[a] < LETTER_PX) alike.add(a); }
    // ... but not the big letters of a title in that color: strokes with paper around them (7.44).
    if (alike.size) {
      const onPaper = new Int32Array(areas + 1);
      const all = new Int32Array(areas + 1);
      for (let p = 0; p < size; p++) {
        const a = area[p];
        if (!alike.has(a) || kind[p] !== 2) continue;
        const x = p % w;
        const y = (p - x) / w;
        for (const [d, room] of [[-1, x], [1, w - 1 - x], [-w, y], [w, h - 1 - y]]) {
          if (!room || area[p + d] === a) continue;
          for (let k = 1, q = p + d; k <= Math.min(room, 2 * NEAR); k++, q += d) {
            if (!kind[q]) continue;
            if (area[q] !== a) { all[a]++; if (kind[q] === 1) onPaper[a]++; }
            break;
          }
        }
      }
      for (const a of alike) if (onPaper[a] > 0.7 * all[a]) keepArea[a] = 0;
    }
    const kept = new Uint8Array(size);
    for (let p = 0; p < size; p++) if (kind[p] === 2 && keepArea[area[p]]) kept[p] = 1;
    return { kind, near, dist, white, kept, area, means, skipped, mixes: new Map(), line: new Uint8Array(size), outline: Math.max(4.4, OUTLINE * thin), reach: 2 * (thin + NEAR) };
  }

  const INK_FILL_L = 0.35; // a neutral area darker than this is ink
  const INK_REACH = 30; // px: how far outside the ink the next flat area is looked for
  const ON_FILL = 0.6; // of its border: lies on fills that stay bright
  /** Thick black shapes on a fill that stays bright (bold words, a drawing on a yellow slide) stay as
   *  designed, like the thin strokes beside them (7.42). */
  function keepInkOnFills(map, src, w, h, mapped) {
    const { kind, area, means, kept } = map;
    const ink = means.map((m) => !!m && rgbToOklab(m[0], m[1], m[2])[0] < INK_FILL_L);
    if (!ink.some(Boolean)) return;
    const group = means.map((m, a) => a); // ink areas joined by thin strokes are one shape
    const root = (a) => { while (group[a] !== a) a = group[a] = group[group[a]]; return a; };
    const bright = new Map(); // per fill: does it stay bright?
    const on = new Int32Array(means.length);
    const all = new Int32Array(means.length);
    for (let y = 0, p = 0; y < h; y++) {
      for (let x = 0; x < w; x++, p++) {
        const a = area[p];
        if (kind[p] !== 1 || !ink[a]) continue;
        for (const [d, room] of [[-1, x], [1, w - 1 - x], [-w, y], [w, h - 1 - y]]) {
          if (!room || kind[p + d]) continue; // inside the shape
          for (let k = 2, q = p + 2 * d; k <= Math.min(room, INK_REACH); k++, q += d) {
            const b = area[q];
            if (!b || !kind[q]) continue;
            if (b === a) break;
            if (ink[b]) { group[root(b)] = root(a); break; }
            if (!bright.has(b)) bright.set(b, kind[q] === 2 && !isDarkNow(mapped(means[b][0], means[b][1], means[b][2])));
            all[a]++;
            if (bright.get(b)) on[a]++;
            break;
          }
        }
      }
    }
    for (let a = 1; a < means.length; a++) { const r = root(a); if (r !== a) { on[r] += on[a]; all[r] += all[a]; } }
    const stays = means.map((m, a) => ink[a] && on[root(a)] > ON_FILL * all[root(a)]);
    for (let p = 0; p < kept.length; p++) if (kind[p] === 1 && stays[area[p]]) kept[p] = 1;
  }

  /** Is the page's most common color a pale tint (a light blue slide)? Then tints are neutrals (7.20). */
  function tintedPage(data, w, h) {
    const bins = new Map();
    let n = 0;
    const sx = Math.max(1, Math.floor(w / 60));
    const sy = Math.max(1, Math.floor(h / 60));
    for (let y = 0; y < h; y += sy) {
      for (let x = 0; x < w; x += sx) {
        const i = (y * w + x) * 4;
        const key = (data[i] << 16) | (data[i + 1] << 8) | data[i + 2];
        bins.set(key, (bins.get(key) || 0) + 1);
        n++;
      }
    }
    let top = 0;
    let most = 0;
    for (const [k, c] of bins) if (c > most) { most = c; top = k; }
    const o = rgbToOklab(top >> 16, (top >> 8) & 255, top & 255);
    const C = Math.hypot(o[1], o[2]);
    return most >= 0.3 * n && o[0] > 0.85 && C >= 0.006 && C < FULL_CHROMA;
  }

  function darkenPixels(data, w, h, skip = [], paper, tinted = !!paper || tintedPage(data, w, h)) {
    const boxes = skip.map((r) => [Math.max(0, Math.floor(r[0])), Math.max(0, Math.floor(r[1])), Math.min(w, Math.ceil(r[2])), Math.min(h, Math.ceil(r[3]))])
      .filter((r) => r[2] > r[0] && r[3] > r[1]);
    const cache = new Map();
    const mapped = (r, g, b) => {
      const key = (r << 16) | (g << 8) | b;
      let out = cache.get(key);
      if (!out) {
        out = mapColor(r, g, b, paper, tinted);
        if (cache.size < 200000) cache.set(key, out);
      }
      return out;
    };
    const tint = tinted ? TINT_CHROMA : 0;
    const side = Math.max(w, h);
    const part = coloredBox(data, w, h, tint, Math.round(0.05 * side));
    let map = null;
    let src = null; // that part before mapping, to look at neighbors
    let pw = 0;
    let ph = 0;
    if (part) {
      pw = part[2] - part[0];
      ph = part[3] - part[1];
      src = new Uint8ClampedArray(pw * ph * 4);
      for (let y = 0; y < ph; y++) src.set(data.subarray(((y + part[1]) * w + part[0]) * 4, ((y + part[1]) * w + part[2]) * 4), y * pw * 4);
      const inner = boxes.map((b) => [Math.max(0, b[0] - part[0]), Math.max(0, b[1] - part[1]), Math.min(pw, b[2] - part[0]), Math.min(ph, b[3] - part[1])]).filter((b) => b[2] > b[0] && b[3] > b[1]);
      map = fillMap(src, pw, ph, inner, tint, side);
      keepInkOnFills(map, src, pw, ph, mapped);
      lightLines(map, src, pw, ph, mapped);
    }
    const page = mapped(255, 255, 255);
    const light = mapped(0, 0, 0);
    let lastKey = -1;
    let last = page;
    for (let y = 0; y < h; y++) {
      const rowBoxes = boxes.filter((b) => y >= b[1] && y < b[3]);
      const inRow = part && y >= part[1] && y < part[3];
      for (let x = 0; x < w; x++) {
        if (rowBoxes.length && rowBoxes.some((b) => x >= b[0] && x < b[2])) continue;
        const i = (y * w + x) * 4;
        let out = null;
        if (inRow && x >= part[0] && x < part[2]) {
          const X = x - part[0];
          const Y = y - part[1];
          const p = Y * pw + X;
          if (map.kept[p]) continue;
          if (map.dist[p]) { if (map.dist[p] <= map.reach) out = mixPixel(map, src, pw, ph, X, Y, mapped, page, light); } else if (map.kind[p] === 2) out = mapFill(map, src, pw, ph, X, Y, mapped);
        }
        if (!out) {
          const key = (data[i] << 16) | (data[i + 1] << 8) | data[i + 2];
          if (key !== lastKey) { last = mapped(data[i], data[i + 1], data[i + 2]); lastKey = key; }
          out = last;
        }
        data[i] = out[0];
        data[i + 1] = out[1];
        data[i + 2] = out[2];
      }
    }
    return cache.size;
  }

  // A pixel of a colored fill. Pale tints change fast with their chroma, which turns invisible noise
  // (compressed pictures) into speckles: map the local mean and add the pixel's own difference.
  function mapFill(map, src, w, h, x, y, mapped) {
    const p = y * w + x;
    const i = p * 4;
    const [r, g, b] = [src[i], src[i + 1], src[i + 2]];
    const same = (j) => src[j] === r && src[j + 1] === g && src[j + 2] === b;
    const row = w * 4;
    if ((x < 3 || same(i - 12)) && (x + 3 >= w || same(i + 12)) && (y < 3 || same(i - 3 * row)) && (y + 3 >= h || same(i + 3 * row))
      && (x < 6 || y < 6 || same(i - 6 * row - 24)) && (x + 6 >= w || y + 6 >= h || same(i + 6 * row + 24))) return mapped(r, g, b);
    const area = map.area;
    const own = area[p];
    let s0 = 0, s1 = 0, s2 = 0;
    let n = 0;
    let noisy = false;
    for (let Y = y - 6; Y <= y + 6; Y += 3) {
      if (Y < 0 || Y >= h) continue;
      for (let X = x - 6; X <= x + 6; X += 3) {
        if (X < 0 || X >= w) continue;
        const q = Y * w + X;
        if (area[q] !== own) continue;
        const j = q * 4;
        const R = src[j], G = src[j + 1], B = src[j + 2];
        const off = Math.abs(R - r) + Math.abs(G - g) + Math.abs(B - b);
        if (off > FLAT_STEP) continue;
        if (off) noisy = true;
        s0 += R; s1 += G; s2 += B;
        n++;
      }
    }
    if (!noisy) return mapped(r, g, b);
    const m0 = Math.round(s0 / n), m1 = Math.round(s1 / n), m2 = Math.round(s2 / n);
    const v = mapped(m0, m1, m2);
    return [v[0] + r - m0, v[1] + g - m1, v[2] + b - m2];
  }

  // A pixel beside or between fills, at least one of them colored: see fillMap. Its new color, or null = map it plainly.
  function mixPixel(map, src, w, h, x, y, mapped, page, light) {
    const known = map.mixes.get(y * w + x); // read for the lines already
    const m = known !== undefined ? known : readMix(map, src, w, h, x, y, mapped);
    // Slivers of the fill inside a kept black shape: designed, like the shape.
    if (m === 0) return map.kept[map.near[y * w + x]] ? Array.from(src.subarray((y * w + x) * 4, (y * w + x) * 4 + 3)) : null;
    if (!m) return null;
    const { P, base, base2, ink, dark } = m;
    if (isOtherColor(P, base, ink, dark)) return mapped(P[0], P[1], P[2]);
    const p = y * w + x;
    // What the ink adds as designed, and what it becomes where the fill under it is dark now.
    // One choice for the whole width of a line, or it breaks into light and dark dots (7.32).
    let turned = m.divider && !dark ? 1 : 0;
    if (dark && ink > 0) turned = map.line[p] ? 1 : m.darkA === m.darkB ? m.darkA : isOutline(map, src, w, x, y, m) ? 1 : 0;
    const other = dark ? light : page;
    return P.map((c, k) => Math.round((1 - ink) * base2[k] + (1 - turned) * (c - (1 - ink) * base[k]) + turned * ink * other[k]));
  }

  // Dark ink with a fill that stays bright on one side and one that is dark now on the other. Between two
  // colored fills it stays dark; the outline of a shape on the paper, and ink on the paper itself, turn
  // light; letters on the bright fill (it lies between them and the paper) stay dark.
  const PALE_STEP = 60; // RGB distance
  function isOutline(map, src, w, x, y, m) {
    const paper = m.darkA ? m.a : m.b;
    const fill = (m.darkA ? m.b : m.a) * 4;
    if (map.kind[paper] !== 1) return false;
    const dx = (paper % w) - x;
    const dy = Math.floor(paper / w) - y;
    const steps = Math.max(Math.abs(dx), Math.abs(dy));
    if (Math.hypot(dx, dy) > map.outline) return false;
    const F = [src[fill], src[fill + 1], src[fill + 2]];
    const W = [src[paper * 4], src[paper * 4 + 1], src[paper * 4 + 2]];
    // A pale fill looks like the paper: there a letter shows by the gap between it and the outline.
    const pale = Math.hypot(F[0] - W[0], F[1] - W[1], F[2] - W[2]) < PALE_STEP;
    let gap = false;
    for (let k = 1; k < steps; k++) {
      const q = ((y + Math.round((k * dy) / steps)) * w + x + Math.round((k * dx) / steps)) * 4;
      const u = unmix([src[q], src[q + 1], src[q + 2]], F, W, 0);
      if (!pale) { if ((1 - u.ink) * (1 - u.t) > 0.5) return false; } else if (u.ink < 0.3) gap = true; else if (gap && u.ink > 0.5) return false;
    }
    return true;
  }

  // A color of its own, not a shade of the fill beside it: a thin yellow rim on a red shape.
  const OTHER_COLOR = 90; // RGB steps
  function isOtherColor(P, base, ink, dark) {
    let off = 0;
    for (let k = 0; k < 3; k++) off += Math.abs(P[k] - (base[k] + ink * ((dark ? 0 : 255) - base[k])));
    if (off <= OTHER_COLOR) return false;
    const o = rgbToOklab(P[0], P[1], P[2]);
    return accentWeight(o[1], o[2]) >= 1;
  }

  const MIX_NOISE = 16; // RGB distance: closer to a plain mix of the two fills there is no ink
  // The pixel as a mix of the fills A and B and black (z = 0) or white (z = 255) ink: the closest point
  // of that triangle. `t`: the part of B in the fill, `ink`: the part of the ink, `off`: squared distance.
  function unmix(P, A, B, z) {
    let aa = 0, bb = 0, ab = 0, pa = 0, pb = 0, pp = 0;
    for (let k = 0; k < 3; k++) {
      const u = A[k] - z;
      const v = B[k] - z;
      const q = P[k] - z;
      aa += u * u; bb += v * v; ab += u * v; pa += q * u; pb += q * v; pp += q * q;
    }
    const left = (a, b) => pp - 2 * (a * pa + b * pb) + a * a * aa + b * b * bb + 2 * a * b * ab;
    const at = (a, b) => ({ t: b > 0 ? b / (a + b) : 0, ink: 1 - a - b, off: left(a, b) });
    const det = aa * bb - ab * ab;
    if (det > 0.001 * aa * bb) {
      const a = (pa * bb - pb * ab) / det;
      const b = (pb * aa - pa * ab) / det;
      if (a >= 0 && b >= 0 && a + b <= 1) return at(a, b);
    }
    const cut = (v) => Math.min(1, Math.max(0, v));
    const onA = at(aa ? cut(pa / aa) : 0, 0);
    const onB = at(0, bb ? cut(pb / bb) : 0);
    const len = aa + bb - 2 * ab;
    const t = len ? cut((aa - ab - pa + pb) / len) : 0;
    const onAB = at(1 - t, t);
    const best = onA.off <= onB.off ? onA : onB;
    return onAB.off <= best.off ? onAB : best;
  }

  // Reads the pixel as a mix of the fill(s) beside it (base, and base2 in their new colors) and ink.
  function readMix(map, src, w, h, x, y, mapped) {
    const { kind, near, white, kept } = map;
    const p = y * w + x;
    const a = near[p];
    let b = -1; // the closest fill of another color
    let db = 1e9;
    let divider = false;
    const ai = a * 4;
    const area = map.area;
    const areaA = area[a];
    const look = (from, to) => { // runs for every edge pixel of the page: the cheap tests come first
      const x0 = Math.max(-to, -x);
      const x1 = Math.min(to, w - 1 - x);
      const y1 = Math.min(to, h - 1 - y);
      for (let dy = Math.max(-to, -y); dy <= y1; dy++) {
        const inner = from && Math.abs(dy) < from;
        for (let dx = x0, q = p + dy * w + x0; dx <= x1; dx++, q++) {
          if (inner && dx > -from && dx < from) { q += from - 1 - dx; dx = from - 1; continue; }
          if (!from && white[q] === 2) divider = true;
          const k = kind[q];
          if ((k !== 1 && k !== 2) || area[q] === areaA) continue;
          const d = dx * dx + dy * dy;
          if (d >= db) continue;
          const j = q * 4;
          if (Math.abs(src[j] - src[ai]) + Math.abs(src[j + 1] - src[ai + 1]) + Math.abs(src[j + 2] - src[ai + 2]) > (k === kind[a] ? 2 : 0.7) * FLAT_STEP) { db = d; b = q; }
        }
      }
    };
    look(0, NEAR);
    // On the fill's side of a slanted outline the paper is a little further away (7.32).
    if (b < 0 && src[p * 4] + src[p * 4 + 1] + src[p * 4 + 2] < 0.85 * (src[ai] + src[ai + 1] + src[ai + 2])) look(NEAR + 1, 2 * NEAR);
    // Between the letters on a pale box: exactly the color of the box, which goes on a little further away (7.44).
    const lowest = Math.min(src[p * 4], src[p * 4 + 1], src[p * 4 + 2]);
    if (b < 0 && kind[a] === 2 && lowest >= PALE_BOX && lowest < 235) {
      look(NEAR + 1, 3 * NEAR);
      if (b >= 0 && (kind[b] !== 1 || Math.abs(src[b * 4] - src[p * 4]) + Math.abs(src[b * 4 + 1] - src[p * 4 + 1]) + Math.abs(src[b * 4 + 2] - src[p * 4 + 2]) > 12)) { b = -1; db = 1e9; }
    }
    if (kind[a] !== 2 && (b < 0 || kind[b] !== 2)) return b < 0 ? 0 : null;
    // The color of a fill is that of its whole area: single pixels of compressed pictures are noisy.
    const colorOf = (q) => {
      const c = [src[q * 4], src[q * 4 + 1], src[q * 4 + 2]];
      const m = map.means[map.area[q]];
      return m && Math.abs(m[0] - c[0]) + Math.abs(m[1] - c[1]) + Math.abs(m[2] - c[2]) <= 2 * FLAT_STEP ? m : c;
    };
    const newColor = (q, c) => {
      if (kept[q]) return c;
      return c === map.means[map.area[q]] ? mapped(c[0], c[1], c[2]) : mapFill(map, src, w, h, q % w, Math.floor(q / w), mapped);
    };
    const A = colorOf(a);
    const P = [src[p * 4], src[p * 4 + 1], src[p * 4 + 2]];
    const A2 = newColor(a, A);
    let base = A;
    let base2 = A2;
    let share = 0; // of the fill under the ink, how much is b
    let dark = false;
    let ink = 0;
    let B2 = A2;
    if (b >= 0) {
      const B = colorOf(b);
      B2 = newColor(b, B);
      const v = [B[0] - A[0], B[1] - A[1], B[2] - A[2]];
      const t = Math.min(1, Math.max(0, ((P[0] - A[0]) * v[0] + (P[1] - A[1]) * v[1] + (P[2] - A[2]) * v[2]) / Math.max(1, v[0] * v[0] + v[1] * v[1] + v[2] * v[2])));
      base = A.map((c, k) => c + t * v[k]);
      const off = (c, k) => (c - P[k]) * (c - P[k]);
      const plain = off(base[0], 0) + off(base[1], 1) + off(base[2], 2);
      share = t;
      if (plain > MIX_NOISE * MIX_NOISE) {
        const onBlack = unmix(P, A, B, 0);
        const onWhite = unmix(P, A, B, 255);
        const best = onWhite.off < onBlack.off ? onWhite : onBlack;
        dark = best === onBlack;
        ink = best.ink;
        share = best.t;
        base = A.map((c, k) => c + share * v[k]);
      }
      base2 = A2.map((c, k) => c + share * (B2[k] - c));
    } else {
      const yb = (A[0] + A[1] + A[2]) / 3;
      const yp = (P[0] + P[1] + P[2]) / 3;
      dark = yp < yb;
      if (Math.hypot(P[0] - A[0], P[1] - A[1], P[2] - A[2]) > MIX_NOISE) ink = dark ? (yb - yp) / Math.max(1, yb) : (yp - yb) / Math.max(1, 255 - yb);
    }
    // Decided once per area, so a line along it doesn't flicker between black and white.
    const isDark = (q, now) => (!kept[q] && isDarkNow(now) ? 1 : 0);
    const darkA = isDark(a, A2);
    const darkB = b < 0 ? darkA : isDark(b, B2);
    return { P, base, base2, ink, dark, divider, darkA, darkB, a, b };
  }

  // A dark line that runs from a colored shape out onto the paper (an arrow) turns light there; it
  // does so along its whole length on shapes that keep their dark design (7.23).
  const MIXES_MAX = 60000; // pixels kept in memory for mixPixel
  const LINE_INK = 0.3;
  const LINE_PX = 5; // on the paper and on the shape
  /** A straight stroke (an arrow, a dash) or a few thin joined lines, not a word. */
  const STROKE_SPREAD = 2; // px, standard deviation across the stroke
  const THIN_INK = 2.5; // ink pixels per pixel of length; words have more
  function isStroke(list, w) {
    const n = list.length;
    let mx = 0, my = 0, xx = 0, yy = 0, xy = 0;
    let x0 = w, x1 = 0, y0 = Infinity, y1 = 0;
    for (const p of list) {
      const x = p % w;
      const y = Math.floor(p / w);
      mx += x; my += y;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
    }
    const long = Math.max(x1 - x0, y1 - y0);
    if (long >= 30 && n <= THIN_INK * long) return true;
    mx /= n; my /= n;
    for (const p of list) { const x = p % w - mx; const y = Math.floor(p / w) - my; xx += x * x; yy += y * y; xy += x * y; }
    const mid = (xx + yy) / (2 * n);
    const off = Math.hypot((xx - yy) / (2 * n), xy / n);
    return Math.sqrt(Math.max(0, mid - off)) <= STROKE_SPREAD;
  }
  function lightLines(map, src, w, h, mapped) {
    const { dist, kind, near } = map;
    const size = w * h;
    const ink = new Uint8Array(size); // 1 = on paper, 2 = on a kept shape, 3 = on another shape
    for (let p = 0; p < size; p++) {
      if (!dist[p] || dist[p] > map.reach || map.skipped[p]) continue;
      const i = p * 4;
      const j = near[p] * 4;
      if (src[i] + src[i + 1] + src[i + 2] >= src[j] + src[j + 1] + src[j + 2] - 60) continue; // not darker: no ink
      const m = readMix(map, src, w, h, p % w, Math.floor(p / w), mapped);
      if (map.mixes.size < MIXES_MAX) map.mixes.set(p, m);
      if (!m) { ink[p] = 1; continue; }
      if (!m.dark || m.ink < LINE_INK) continue;
      ink[p] = kind[m.a] === 1 ? (m.darkA ? 1 : 3) : map.kept[m.a] ? 2 : 3;
    }
    const seen = new Uint8Array(size);
    const stack = [];
    const inside = []; // lines that never leave the kept shapes
    let lit = false;
    const light = (list) => {
      for (const p of list) { // with its soft edge
        if (ink[p] === 3) continue; // e.g. the outline of a yellow box the arrow starts from
        const x = p % w;
        for (let dy = -2 * w; dy <= 2 * w; dy += w) for (let dx = -2; dx <= 2; dx++) if (x + dx >= 0 && x + dx < w && p + dy + dx >= 0 && p + dy + dx < size) map.line[p + dy + dx] = 1;
      }
    };
    for (let s = 0; s < size; s++) {
      if (!ink[s] || seen[s]) continue;
      stack.length = 0;
      stack.push(s);
      seen[s] = 1;
      const count = [0, 0, 0, 0];
      for (let n = 0; n < stack.length; n++) {
        const p = stack[n];
        count[ink[p]]++;
        const x = p % w;
        // The line fades where it crosses the edge of a shape: bridge such gaps.
        for (let dy = -NEAR * w; dy <= NEAR * w; dy += w) {
          for (let dx = -NEAR; dx <= NEAR; dx++) {
            const q = p + dy + dx;
            if (q < 0 || q >= size || x + dx < 0 || x + dx >= w || !ink[q] || seen[q]) continue;
            seen[q] = 1;
            stack.push(q);
          }
        }
      }
      if (count[1] >= LINE_PX && count[2] >= LINE_PX) { light(stack); lit = true; } else if (count[2] >= 3 && count[2] > count[1] && isStroke(stack, w)) inside.push(stack.slice());
    }
    // Arrows of one drawing look alike: once one of them went light, so do those drawn on the kept
    // shapes only (7.30). Light ink is readable there: these shapes carry white letters.
    if (lit) for (const list of inside) light(list);
  }
  // From here down light letters read better than the designed dark ones (contrast is equal at about 0.55).
  const DARK_NOW_L = 0.55;
  const isDarkNow = (c) => rgbToOklab(c[0], c[1], c[2])[0] < DARK_NOW_L;

  /**
   * The paper tone of a page whose design has dark panels or dark slides: their hue, never lighter
   * than TONE_MAX_L so light slides look like the dark ones (7.20). `lab`: their mean color.
   */
  const TONE_MAX_L = 0.22;
  function paperTone(lab) {
    const L = Math.min(TONE_MAX_L, Math.max(PAGE_L - 0.05, lab[0]));
    const k = Math.min(1, L / Math.max(0.01, lab[0])); // less colorful when darkened
    return [L, lab[1] * k, lab[2] * k];
  }

  /** Mean OKLab of the pixels darker than `maxL` (a dark slide's background without its text). */
  /**
   * Is this see-through picture (RGBA, straight alpha) a soft shadow: dark and gray wherever it
   * shows, its strength changing slowly? Black icons have hard edges. (7.34: the shadow of a text
   * sheet covers the whole sheet, which was then kept white like a photo.)
   */
  function isSoftShadow(layer, w, h) {
    let shown = 0;
    let dark = 0;
    let partial = 0;
    let slow = 0;
    for (let y = 0; y < h - 1; y++) {
      for (let x = 0; x < w - 1; x++) {
        const i = (y * w + x) * 4;
        const a = layer[i + 3];
        if (a < 13) continue;
        shown++;
        const hi = Math.max(layer[i], layer[i + 1], layer[i + 2]);
        if (hi < 70 && hi - Math.min(layer[i], layer[i + 1], layer[i + 2]) < 30) dark++;
        if (a > 240) continue;
        partial++;
        if (Math.abs(a - layer[i + 7]) < 45 && Math.abs(a - layer[i + w * 4 + 3]) < 45) slow++;
      }
    }
    return shown >= 50 && dark >= 0.97 * shown && partial >= 0.03 * shown && slow >= 0.85 * partial;
  }

  /**
   * The page behind the see-through pictures of blendLayer, darkened like any page: words on a yellow
   * slide next to a cut-out drawing must know the fill they lie on (7.42). null: no colored fills there,
   * the plain mapping is enough.
   */
  const BEHIND_ROOM = 24; // px around a picture: the fills beside its edge count
  function pageBehind(before, w, h, layer, at, keep, paper, only) {
    const [ax, ay, W, H] = at;
    const tinted = !!paper || tintedPage(before, w, h);
    const out = new Uint8ClampedArray(W * H * 4);
    const last = [255, 255, 255];
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const j = (y * W + x) * 4;
        const a = layer[j + 3] / 255;
        const i = ((y + ay) * w + x + ax) * 4;
        // Where the picture covers most of the page, the color beside it goes on under it.
        if (a < 0.5) for (let k = 0; k < 3; k++) last[k] = Math.min(255, Math.max(0, Math.round((before[i + k] - a * layer[j + k]) / (1 - a))));
        out[j] = last[0]; out[j + 1] = last[1]; out[j + 2] = last[2]; out[j + 3] = 255;
      }
    }
    if (!coloredBox(out, W, H, tinted ? TINT_CHROMA : 0, 0)) return null;
    // Only where the pictures are: their common box can be the whole page.
    const drawn = out.slice();
    for (const b of only || [[ax, ay, ax + W, ay + H]]) {
      const x0 = Math.max(0, Math.floor(b[0]) - ax - BEHIND_ROOM); const y0 = Math.max(0, Math.floor(b[1]) - ay - BEHIND_ROOM);
      const x1 = Math.min(W, Math.ceil(b[2]) - ax + BEHIND_ROOM); const y1 = Math.min(H, Math.ceil(b[3]) - ay + BEHIND_ROOM);
      const pw = x1 - x0; const ph = y1 - y0;
      if (pw <= 0 || ph <= 0) continue;
      const part = new Uint8ClampedArray(pw * ph * 4);
      for (let y = 0; y < ph; y++) part.set(drawn.subarray(((y + y0) * W + x0) * 4, ((y + y0) * W + x1) * 4), y * pw * 4);
      darkenPixels(part, pw, ph, keep.map((k) => [k[0] - ax - x0, k[1] - ay - y0, k[2] - ax - x0, k[3] - ay - y0]), paper, tinted);
      const inX = Math.max(0, Math.floor(b[0]) - ax) - x0; const outX = Math.min(W, Math.ceil(b[2]) - ax) - x0;
      for (let y = Math.max(0, Math.floor(b[1]) - ay) - y0; y < Math.min(H, Math.ceil(b[3]) - ay) - y0; y++) {
        if (outX > inX) out.set(part.subarray((y * pw + inX) * 4, (y * pw + outX) * 4), ((y + y0) * W + x0 + inX) * 4);
      }
    }
    return out;
  }

  /**
   * See-through pictures on the darkened page: what shows through them is the dark page, not the
   * white it was drawn on. `layer`: the pictures alone (RGBA, straight alpha) for the part `at` =
   * [x, y, width, height] of the page; `before`/`data`: the page before and after darkening.
   * `keep`: boxes of what stays as drawn (photos, dark panels). `only`: boxes to work in. `shadow`: the layer is a shadow,
   * the page under and over it was darkened already.
   */
  function blendLayer(before, data, w, h, layer, at, keep = [], paper, shadow = false, only = null) {
    const cache = new Map();
    const mapped = (r, g, b) => {
      const key = (r << 16) | (g << 8) | b;
      let out = cache.get(key);
      if (!out) { out = mapColor(r, g, b, paper, !!paper); if (cache.size < 200000) cache.set(key, out); }
      return out;
    };
    const byte = (v) => Math.min(255, Math.max(0, Math.round(v)));
    const behind = shadow ? null : pageBehind(before, w, h, layer, at, keep, paper, only);
    for (let ly = 0; ly < at[3]; ly++) {
      const y = at[1] + ly;
      if (y < 0 || y >= h) continue;
      const row = keep.filter((b) => y >= Math.floor(b[1]) && y < Math.ceil(b[3]));
      const own = only && only.filter((b) => y >= Math.floor(b[1]) && y < Math.ceil(b[3]));
      if (own && !own.length) continue;
      for (let lx = 0; lx < at[2]; lx++) {
        const x = at[0] + lx;
        if (x < 0 || x >= w) continue;
        const j = (ly * at[2] + lx) * 4;
        const a = layer[j + 3] / 255;
        if (a >= 0.98 || (shadow && a < 0.02)) continue;
        if (row.some((b) => x >= Math.floor(b[0]) && x < Math.ceil(b[2]))) continue;
        if (own && !own.some((b) => x >= Math.floor(b[0]) && x < Math.ceil(b[2]))) continue;
        const i = (y * w + x) * 4;
        const back = [0, 1, 2].map((k) => (before[i + k] - a * layer[j + k]) / (1 - a));
        const slack = 6 / (1 - a);
        if (back.every((v) => v >= -slack && v <= 255 + slack)) {
          const under = behind ? behind.subarray(j, j + 3) : mapped(byte(back[0]), byte(back[1]), byte(back[2]));
          for (let k = 0; k < 3; k++) data[i + k] = byte(a * layer[j + k] + (1 - a) * under[k]);
        } else if (!shadow && a < 0.1) {
          const out = mapped(before[i], before[i + 1], before[i + 2]);
          for (let k = 0; k < 3; k++) data[i + k] = out[k];
        }
      }
    }
  }

  /**
   * Cut-out pictures often have the white of their old background mixed into the outline (4.203): a bright, jagged
   * line on the dark page. The color just inside the outline tells how much white is in it; that share becomes
   * the page. `layer`: the pictures alone for the part `at` of the page. Outlines on something other than paper stay.
   */
  const MATTE_RINGS = 2; // px deep
  const MATTE_PAPER = 235;
  const MATTE_MIN = 40; // the object must differ from white by this much, else there is nothing to tell apart
  function unmatte(before, data, w, h, layer, at, keep = []) {
    const [ax, ay, aw, ah] = at;
    const ring = new Uint8Array(aw * ah); // 0 = object, 1.. = from the outline inward, 255 = outside
    for (let j = 0; j < ring.length; j++) if (layer[j * 4 + 3] < 8) ring[j] = 255;
    const near = (j, fn) => {
      const x = j % aw, y = (j - x) / aw;
      for (let v = Math.max(0, y - 1); v <= Math.min(ah - 1, y + 1); v++) for (let u = Math.max(0, x - 1); u <= Math.min(aw - 1, x + 1); u++) if (u !== x || v !== y) fn(v * aw + u);
    };
    const page = (j) => { const x = j % aw + ax, y = Math.floor(j / aw) + ay; return x < 0 || y < 0 || x >= w || y >= h ? -1 : (y * w + x) * 4; };
    const rings = [];
    for (let n = 1; n <= MATTE_RINGS + 1; n++) {
      const list = [];
      const from = n === 1 ? 255 : n - 1;
      for (let j = 0; j < ring.length; j++) {
        if (ring[j]) continue;
        const x = j % aw;
        if ((x && ring[j - 1] === from) || (x < aw - 1 && ring[j + 1] === from) || (j >= aw && ring[j - aw] === from) || (j + aw < ring.length && ring[j + aw] === from)) list.push(j);
      }
      for (const j of list) ring[j] = n;
      rings.push(list);
    }
    const dark = new Map(); // the page next to the outline, darkened; only where it was paper
    const inside = new Map(); // the object's own color
    const mean = (map, j, ok) => {
      const s = [0, 0, 0];
      let n = 0;
      near(j, (q) => { const c = ok(q) ? map(q) : null; if (c) { n++; for (let k = 0; k < 3; k++) s[k] += c[k]; } });
      return n ? s.map((v) => v / n) : null;
    };
    const light = (q) => { const i = page(q); return i >= 0 && Math.min(before[i], before[i + 1], before[i + 2]) >= MATTE_PAPER ? data.subarray(i, i + 3) : null; };
    for (let n = 1; n <= MATTE_RINGS; n++) for (const j of rings[n - 1]) { const c = n === 1 ? mean(light, j, (q) => ring[q] === 255) : mean((q) => dark.get(q), j, (q) => ring[q] === n - 1); if (c) dark.set(j, c); }
    const own = (q) => { const i = page(q); return i >= 0 && layer[q * 4 + 3] >= 250 ? before.subarray(i, i + 3) : null; };
    for (let n = MATTE_RINGS; n >= 1; n--) for (const j of rings[n - 1]) { const c = n === MATTE_RINGS ? mean(own, j, (q) => ring[q] === 0 || ring[q] === n + 1) : mean((q) => inside.get(q), j, (q) => ring[q] === n + 1); if (c) inside.set(j, c); }
    for (let n = 0; n < MATTE_RINGS; n++) {
      for (const j of rings[n]) {
        const under = dark.get(j), c = inside.get(j), i = page(j);
        if (!under || !c || i < 0) continue;
        const x = (i / 4) % w, y = Math.floor(i / 4 / w);
        if (keep.some((b) => x >= Math.floor(b[0]) && x < Math.ceil(b[2]) && y >= Math.floor(b[1]) && y < Math.ceil(b[3]))) continue;
        let top = 0, low = 0;
        for (let k = 0; k < 3; k++) { const d = 255 - c[k]; top += (255 - before[i + k]) * d; low += d * d; }
        if (low < 3 * MATTE_MIN * MATTE_MIN) continue;
        const share = Math.min(1, Math.max(0, top / low)); // of the object in this pixel
        if (share > 0.95) continue;
        for (let k = 0; k < 3; k++) data[i + k] = Math.round(share * c[k] + (1 - share) * under[k]);
      }
    }
  }

  /**
   * A page that is one single picture (an exported map, 7.40) has its white margins inside the picture.
   * Returns the box of the framed part, or `box` when the picture does not fill the page or its content is
   * not a full rectangle, drawn up to all four corners: a scanned page is white around its text and stays whole.
   */
  const FRAME_PAGE = 0.9; // of the page is this picture
  const FRAME_CORNER = 8; // px: this much of each corner ...
  const FRAME_DRAWN = 0.7; // ... is not white in this share
  function framedPart(data, w, h, box) {
    const b = [Math.max(0, Math.floor(box[0])), Math.max(0, Math.floor(box[1])), Math.min(w, Math.ceil(box[2])), Math.min(h, Math.ceil(box[3]))];
    if ((b[2] - b[0]) * (b[3] - b[1]) < FRAME_PAGE * w * h) return box;
    const part = b.slice();
    // The share of white on the outermost line of `part`: side 0 left, 1 top, 2 right, 3 bottom.
    const white = (side) => {
      const at = side < 2 ? part[side] : part[side] - 1;
      const [from, to] = side % 2 ? [part[0], part[2]] : [part[1], part[3]];
      let n = 0;
      for (let k = from; k < to; k++) {
        const i = (side % 2 ? at * w + k : k * w + at) * 4;
        if (Math.min(data[i], data[i + 1], data[i + 2]) >= 240) n++;
      }
      return n / Math.max(1, to - from);
    };
    for (const side of [0, 1, 2, 3]) {
      const step = side < 2 ? 1 : -1;
      while (part[2] - part[0] > 0.3 * w && part[3] - part[1] > 0.3 * h && white(side) >= 0.995) part[side] += step;
      // The blurred first line of the picture is nearly white too.
      if (part[side] !== b[side] && white(side) >= 0.85) part[side] += step;
    }
    if (part.every((v, k) => v === b[k])) return box;
    const drawn = (x, y) => { // two lines in, past a half-white first line
      let n = 0;
      for (let dy = 0; dy < FRAME_CORNER; dy++) {
        for (let dx = 0; dx < FRAME_CORNER; dx++) {
          const i = ((y + dy) * w + x + dx) * 4;
          if (Math.min(data[i], data[i + 1], data[i + 2]) < 240) n++;
        }
      }
      return n >= FRAME_DRAWN * FRAME_CORNER * FRAME_CORNER;
    };
    const far = [part[2] - 2 - FRAME_CORNER, part[3] - 2 - FRAME_CORNER];
    return [part[0] + 2, far[0]].every((x) => [part[1] + 2, far[1]].every((y) => drawn(x, y))) ? part : box;
  }

  /**
   * The outermost lines of a kept photo are often half paper (its edge falls between two pixels) and
   * stay as a white hairline on the dark page (7.33): there the paper's share turns dark. Only where
   * white paper lies right outside, and only a line that is mixed with it along most of its length.
   */
  const CLIP_LINES = 4;
  function trimEdges(before, data, w, h, box, paper) {
    const x0 = Math.max(0, Math.floor(box[0]));
    const y0 = Math.max(0, Math.floor(box[1]));
    const x1 = Math.min(w, Math.ceil(box[2])) - 1;
    const y1 = Math.min(h, Math.ceil(box[3])) - 1;
    if (x1 - x0 < 12 || y1 - y0 < 12) return;
    const page = mapColor(255, 255, 255, paper, !!paper);
    const white = (i) => Math.min(before[i], before[i + 1], before[i + 2]) >= 240;
    // [start of the line, step along it, its length, step inwards]
    const sides = [
      [y0 * w + x0, 1, x1 - x0 + 1, w, y0 > 0], [y1 * w + x0, 1, x1 - x0 + 1, -w, y1 < h - 1],
      [y0 * w + x0, w, y1 - y0 + 1, 1, x0 > 0], [y0 * w + x1, w, y1 - y0 + 1, -1, x1 < w - 1],
    ];
    for (const [first, along, n, inner, room] of sides) {
      if (!room) continue;
      // A picture cut off by its frame ends before its box does: the lines left over are paper (7.43).
      let start = first;
      let empty = 0;
      const blank = (s) => { let c = 0; for (let k = 0; k < n; k++) if (white((s + k * along) * 4)) c++; return c >= 0.98 * n; };
      while (empty <= CLIP_LINES && blank(first + empty * inner)) empty++;
      if (empty && empty <= CLIP_LINES) {
        for (let d = 0; d < empty; d++) for (let k = 0; k < n; k++) { const i = (first + d * inner + k * along) * 4; for (let q = 0; q < 3; q++) data[i + q] = page[q]; }
        start = first + empty * inner;
      }
      const share = new Float32Array(n * 2); // of paper in the two outer lines
      let seen = 0;
      const mixed = [0, 0];
      for (let k = 0; k < n; k++) {
        const p = start + k * along;
        if (!white((p - inner) * 4)) continue;
        const c = (p + 2 * inner) * 4;
        const v = [255 - before[c], 255 - before[c + 1], 255 - before[c + 2]];
        const vv = v[0] * v[0] + v[1] * v[1] + v[2] * v[2];
        if (vv < 3600) continue; // the photo itself is light here
        seen++;
        for (let d = 0; d < 2; d++) {
          const i = (p + d * inner) * 4;
          const t = ((before[i] - before[c]) * v[0] + (before[i + 1] - before[c + 1]) * v[1] + (before[i + 2] - before[c + 2]) * v[2]) / vv;
          share[k * 2 + d] = Math.min(1, Math.max(0, t));
          if (t > 0.12) mixed[d]++;
        }
      }
      if (seen < 0.3 * n) continue;
      for (let d = 0; d < 2 && mixed[d] >= 0.8 * seen; d++) {
        for (let k = 0; k < n; k++) {
          const t = share[k * 2 + d];
          if (!t) continue;
          const i = (start + k * along + d * inner) * 4;
          const c = (start + k * along + 2 * inner) * 4;
          for (let q = 0; q < 3; q++) data[i + q] = Math.round(t * page[q] + (1 - t) * before[c + q]);
        }
      }
    }
  }

  function darkLab(data, w, h, maxL) {
    const sum = [0, 0, 0];
    let n = 0;
    for (let i = 0; i < w * h * 4; i += 4) {
      const o = rgbToOklab(data[i], data[i + 1], data[i + 2]);
      if (o[0] >= maxL) continue;
      sum[0] += o[0]; sum[1] += o[1]; sum[2] += o[2];
      n++;
    }
    return n ? sum.map((v) => v / n) : [0, 0, 0];
  }

  /**
   * The background of a designed dark panel or slide as a small grid of colors, without what is drawn
   * on it, plus the color of its ink (7.24): light panels of the same page are painted with it.
   * `rect`: [x0, y0, x1, y1] in pixels. Null when too little background shows.
   */
  const GRID_W = 24;
  const GRID_H = 14;
  function panelBackground(data, w, h, rect) {
    const x0 = Math.max(0, Math.ceil(rect[0]) + 1);
    const y0 = Math.max(0, Math.ceil(rect[1]) + 1);
    const x1 = Math.min(w, Math.floor(rect[2]) - 1);
    const y1 = Math.min(h, Math.floor(rect[3]) - 1);
    if (x1 - x0 < GRID_W || y1 - y0 < GRID_H) return null;
    const cells = [];
    const median = (list) => list.sort((a, b) => a - b)[list.length >> 1];
    const lights = new Uint32Array(256);
    let n = 0;
    for (let gy = 0; gy < GRID_H; gy++) {
      for (let gx = 0; gx < GRID_W; gx++) {
        const ch = [[], [], []];
        let all = 0;
        for (let y = Math.floor(y0 + (gy * (y1 - y0)) / GRID_H); y < y0 + ((gy + 1) * (y1 - y0)) / GRID_H; y++) {
          for (let x = Math.floor(x0 + (gx * (x1 - x0)) / GRID_W); x < x0 + ((gx + 1) * (x1 - x0)) / GRID_W; x++) {
            const i = (y * w + x) * 4;
            const hi = Math.max(data[i], data[i + 1], data[i + 2]);
            all++;
            n++;
            lights[hi]++;
            if (hi < 110) for (let k = 0; k < 3; k++) ch[k].push(data[i + k]);
          }
        }
        cells.push(ch[0].length >= 0.25 * all && ch[0].length ? ch.map(median) : null);
      }
    }
    if (cells.filter(Boolean).length < 0.5 * cells.length) return null;
    // Cells hidden under big letters take the mean of their known neighbors.
    for (let round = 0; cells.some((c) => !c) && round < GRID_W; round++) {
      const known = cells.slice();
      for (let c = 0; c < cells.length; c++) {
        if (known[c]) continue;
        const gx = c % GRID_W;
        const near = [gx && known[c - 1], gx + 1 < GRID_W && known[c + 1], known[c - GRID_W], known[c + GRID_W]].filter(Boolean);
        if (near.length) cells[c] = [0, 1, 2].map((k) => near.reduce((t, v) => t + v[k], 0) / near.length);
      }
    }
    // Smooth once: medians step by whole color values.
    const grid = cells.map((c, at) => {
      const gx = at % GRID_W;
      const near = [c, c, gx && cells[at - 1], gx + 1 < GRID_W && cells[at + 1], cells[at - GRID_W], cells[at + GRID_W]].filter(Boolean);
      return [0, 1, 2].map((k) => near.reduce((t, v) => t + v[k], 0) / near.length);
    });
    let ink = 255;
    for (let seen = 0; ink > 200; ink--) { seen += lights[ink]; if (seen >= 0.005 * n) break; }
    return { grid, ink: Math.max(225, ink) };
  }

  /**
   * Light panels stacked with the designed dark ones (a folded guide: dark, white, dark, ...): the
   * gaps between them in the same column, cut into pieces of the dark panels' height.
   * Returns [{ rect, like }], `like` = index of the closest dark panel.
   */
  function lightPanels(data, w, h, dark) {
    const out = [];
    const done = new Set();
    for (const d of dark) {
      const column = dark.map((r, i) => ({ r, i })).filter(({ r }) => Math.abs(r[0] - d[0]) < 0.03 * w && Math.abs(r[2] - d[2]) < 0.03 * w).sort((a, b) => a.r[1] - b.r[1]);
      const key = column.map((c) => c.i).join();
      if (done.has(key)) continue;
      done.add(key);
      const edges = [0, ...column.flatMap((c) => [c.r[1], c.r[3]]), h];
      for (let g = 0; g < edges.length; g += 2) {
        const top = Math.max(0, Math.round(edges[g]));
        const end = Math.min(h, Math.round(edges[g + 1]));
        const like = column[Math.min(column.length - 1, g / 2)];
        const size = like.r[3] - like.r[1];
        if (end - top < 0.5 * size) continue;
        const parts = Math.max(1, Math.round((end - top) / size));
        // The body under a dark page header is not a row of panels: its gradient would repeat down
        // the page (7.31). Such pages only take the paper tone.
        if (parts > 1 && parts > column.length) continue;
        for (let k = 0; k < parts; k++) {
          const rect = [Math.max(0, Math.round(like.r[0])), Math.round(top + (k * (end - top)) / parts), Math.min(w, Math.round(like.r[2])), Math.round(top + ((k + 1) * (end - top)) / parts)];
          let paper = 0;
          let n = 0;
          for (let y = rect[1]; y < rect[3]; y += 3) for (let x = rect[0]; x < rect[2]; x += 3) { const i = (y * w + x) * 4; n++; if (Math.min(data[i], data[i + 1], data[i + 2]) >= 245) paper++; }
          if (n && paper >= 0.5 * n) out.push({ rect, like: like.i });
        }
      }
    }
    return out;
  }

  /**
   * Paint a light panel like its dark sibling: its background, and its main ink as light as the ink
   * there (gray headings turn white too). `src`: the page before darkenPixels, `data`: after it.
   * Colored parts keep what darkenPixels made of them. `skip`: photos and kept panels.
   */
  const isPaper = (data, w, h) => {
    let paper = 0;
    let n = 0;
    for (let i = 0; i < w * h * 4; i += 28) { n++; if (Math.min(data[i], data[i + 1], data[i + 2]) >= 245) paper++; }
    return paper >= 0.5 * n;
  };
  function paintPanel(src, data, w, rect, bg, skip = []) {
    const [x0, y0, x1, y1] = rect;
    // The main ink: the darkness most of the drawing has (gray headings, 8 steps wide bins).
    const bins = new Uint32Array(32);
    let drawn = 0;
    const gray = (i) => Math.max(src[i], src[i + 1], src[i + 2]) - Math.min(src[i], src[i + 1], src[i + 2]) < 24;
    for (let y = y0; y < y1; y++) {
      for (let x = x0; x < x1; x++) {
        const i = (y * w + x) * 4;
        const m = (src[i] + src[i + 1] + src[i + 2]) / 3;
        if (m < 200 && gray(i)) { bins[Math.floor(m / 8)]++; drawn++; }
      }
    }
    let main = 0;
    for (let b = 1; b < 32; b++) if (bins[b] > bins[main]) main = b;
    const full = drawn && bins[main] >= 0.2 * drawn ? Math.max(0.35, 1 - (main * 8 + 7) / 255) : 1; // darkness that becomes full ink
    const boxes = skip.filter((r) => r[0] < x1 && r[2] > x0 && r[1] < y1 && r[3] > y0);
    for (let y = y0; y < y1; y++) {
      const gy = Math.min(GRID_H - 1, Math.max(0, ((y + 0.5 - y0) / (y1 - y0)) * GRID_H - 0.5));
      const r0 = Math.floor(gy);
      const r1 = Math.min(GRID_H - 1, r0 + 1);
      const fy = gy - r0;
      for (let x = x0; x < x1; x++) {
        if (boxes.some((b) => x >= Math.floor(b[0]) && x < Math.ceil(b[2]) && y >= Math.floor(b[1]) && y < Math.ceil(b[3]))) continue;
        const i = (y * w + x) * 4;
        const gx = Math.min(GRID_W - 1, Math.max(0, ((x + 0.5 - x0) / (x1 - x0)) * GRID_W - 0.5));
        const c0 = Math.floor(gx);
        const c1 = Math.min(GRID_W - 1, c0 + 1);
        const fx = gx - c0;
        const hi = Math.max(src[i], src[i + 1], src[i + 2]);
        const colored = Math.min(1, Math.max(0, (hi - Math.min(src[i], src[i + 1], src[i + 2]) - 16) / 48));
        const ink = Math.min(1, (1 - (src[i] + src[i + 1] + src[i + 2]) / 765) / full);
        for (let k = 0; k < 3; k++) {
          const g = bg.grid;
          const back = (1 - fy) * ((1 - fx) * g[r0 * GRID_W + c0][k] + fx * g[r0 * GRID_W + c1][k]) + fy * ((1 - fx) * g[r1 * GRID_W + c0][k] + fx * g[r1 * GRID_W + c1][k]);
          data[i + k] = Math.round((1 - colored) * (back + ink * (bg.ink - back)) + colored * data[i + k]);
        }
      }
    }
  }

  // Where a light panel met a dark one, a row of mixed pixels stays as a bright hairline: paint it over.
  function joinPanels(data, w, h, rect) {
    const [x0, y0, x1, y1] = rect;
    for (const [from, to, clean] of [[y0 - 2, y0 + 2, y0 + 3], [y1 - 2, y1 + 2, y1 - 4]]) {
      if (clean < 0 || clean >= h) continue;
      for (let y = Math.max(0, from); y < Math.min(h, to); y++) {
        let bright = 0;
        for (let x = x0; x < x1; x++) { const i = (y * w + x) * 4; if (Math.max(data[i], data[i + 1], data[i + 2]) > 80) bright++; }
        if (bright < 0.9 * (x1 - x0)) continue;
        data.copyWithin((y * w + x0) * 4, (clean * w + x0) * 4, (clean * w + x1) * 4);
      }
    }
  }

  // ---- one color per drawn text run (7.25-7.27) ----
  // The per-pixel mapping can split one letter or word into black and white parts where the
  // background under it changes treatment (kept colored fills, mixed edges). Each text run from the
  // PDF's text layer (cut into pieces about TEXT_SEG heights wide) gets a single ink color instead.
  const TEXT_SEG = 3;
  const INK_STEP = 60; // RGB sum distance from the background that counts as ink
  const MIXED_SHARE = 0.08; // of the ink on the minority side: one word drawn in two inks
  const OFF_LINE = 45; // RGB distance from the background-ink line: another color (a line, a mark), left alone
  const lum = (c) => 0.2126 * lin(c[0]) + 0.7152 * lin(c[1]) + 0.0722 * lin(c[2]);
  const contrast = (a, b) => { const x = lum(a); const y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
  /** Pure: text boxes [x0, y0, x1, y1] (px, any order) -> integer pieces at most TEXT_SEG heights wide, clipped. */
  function textPieces(boxes, w, h) {
    const out = [];
    for (const b of boxes) {
      const x0 = Math.max(0, Math.floor(Math.min(b[0], b[2]))); const x1 = Math.min(w, Math.ceil(Math.max(b[0], b[2])));
      const y0 = Math.max(0, Math.floor(Math.min(b[1], b[3]))); const y1 = Math.min(h, Math.ceil(Math.max(b[1], b[3])));
      const bh = y1 - y0;
      if (bh < 4 || x1 - x0 < 2) continue;
      const step = Math.max(8, TEXT_SEG * bh);
      const n = Math.max(1, Math.round((x1 - x0) / step));
      for (let k = 0; k < n; k++) out.push([x0 + Math.round(((x1 - x0) * k) / n), y0, x0 + Math.round(((x1 - x0) * (k + 1)) / n), y1]);
    }
    return out;
  }
  // before: the page as drawn (light); data: after darkening (changed in place). Returns how many pieces were repainted.
  // Counts colors (5 bits a channel); clear() only touches what was used. `keys`: in order of first use.
  class ColorBins {
    constructor() { this.n = new Uint32Array(32768); this.keys = []; }
    add(k) { if (!this.n[k]++) this.keys.push(k); }
    clear() { for (const k of this.keys) this.n[k] = 0; this.keys.length = 0; }
  }
  const FADED = 3.2; // contrast
  const WAS_CLEAR = 3.8; // contrast; thin letters never reach their full color
  const SAME_GROUND = 12; // RGB distance
  function unifyText(before, data, w, h, boxes, skip = [], paper) {
    let changed = 0;
    const bins = new ColorBins(); // around the run
    const inside = new ColorBins(); // in the run
    const inkBins = new ColorBins();
    // like: a repainted piece beside this one ({ bg, ink, use }): its ink is taken when the background is the same.
    const repaint = (r, like) => {
      const cx = (r[0] + r[2]) / 2; const cy = (r[1] + r[3]) / 2;
      if (skip.some((s) => cx >= s[0] && cx <= s[2] && cy >= s[1] && cy <= s[3])) return null;
      const total = (r[2] - r[0]) * (r[3] - r[1]);
      // 1. the background as drawn: the most common color (5 bits a channel) on a ring just around
      // the run (inside it, bold letters can outnumber it).
      bins.clear();
      let ring = 0;
      const R0 = Math.max(0, r[0] - 2); const R1 = Math.min(w - 1, r[2] + 1); const T0 = Math.max(0, r[1] - 2); const T1 = Math.min(h - 1, r[3] + 1);
      for (let y = T0; y <= T1; y++) for (let x = R0; x <= R1; x++) {
        if (y > T0 && y < T1 && x > R0 && x < R1) continue;
        const i = (y * w + x) * 4;
        const k = ((before[i] >> 3) << 10) | ((before[i + 1] >> 3) << 5) | (before[i + 2] >> 3);
        bins.add(k);
        ring++;
      }
      // ... that also lies under the run (a box edge just above it does not).
      inside.clear();
      for (let y = r[1]; y < r[3]; y++) for (let x = r[0]; x < r[2]; x++) {
        const i = (y * w + x) * 4;
        const k = ((before[i] >> 3) << 10) | ((before[i + 1] >> 3) << 5) | (before[i + 2] >> 3);
        if (bins.n[k]) inside.add(k);
      }
      let mode = -1; let top = 0;
      for (const k of bins.keys) { const c = bins.n[k]; if (c > top && c >= 0.15 * ring && inside.n[k] >= 0.1 * total) { top = c; mode = k; } }
      if (mode < 0) return null;
      const bg = [0, 0, 0]; let nb = 0;
      for (let y = r[1]; y < r[3]; y++) for (let x = r[0]; x < r[2]; x++) {
        const i = (y * w + x) * 4;
        if ((((before[i] >> 3) << 10) | ((before[i + 1] >> 3) << 5) | (before[i + 2] >> 3)) !== mode) continue;
        bg[0] += before[i]; bg[1] += before[i + 1]; bg[2] += before[i + 2]; nb++;
      }
      if (nb < 0.1 * total) return null;
      for (let c = 0; c < 3; c++) bg[c] /= nb;
      if (like && Math.hypot(bg[0] - like.bg[0], bg[1] - like.bg[1], bg[2] - like.bg[2]) > SAME_GROUND) return null;
      // 2. the ink: the most common color clearly away from the background (not the farthest: a
      // colored box edge inside the run is not the text).
      const dist = (i) => Math.abs(before[i] - bg[0]) + Math.abs(before[i + 1] - bg[1]) + Math.abs(before[i + 2] - bg[2]);
      inkBins.clear();
      let inky = 0;
      for (let y = r[1]; y < r[3]; y++) for (let x = r[0]; x < r[2]; x++) {
        const i = (y * w + x) * 4;
        if (dist(i) <= 2 * INK_STEP) continue;
        inky++;
        const k = ((before[i] >> 3) << 10) | ((before[i + 1] >> 3) << 5) | (before[i + 2] >> 3);
        inkBins.add(k);
      }
      if (inky < 0.02 * total || inky > 0.75 * total) return null;
      let inkKey = -1; let inkTop = 0;
      for (const k of inkBins.keys) if (inkBins.n[k] > inkTop) { inkTop = inkBins.n[k]; inkKey = k; }
      const ink = [0, 0, 0]; let ni = 0;
      for (let y = r[1]; y < r[3]; y++) for (let x = r[0]; x < r[2]; x++) {
        const i = (y * w + x) * 4;
        if ((((before[i] >> 3) << 10) | ((before[i + 1] >> 3) << 5) | (before[i + 2] >> 3)) !== inkKey) continue;
        ink[0] += before[i]; ink[1] += before[i + 1]; ink[2] += before[i + 2]; ni++;
      }
      for (let c = 0; c < 3; c++) ink[c] = like ? like.ink[c] : ink[c] / ni;
      const v = [ink[0] - bg[0], ink[1] - bg[1], ink[2] - bg[2]];
      const vv = v[0] * v[0] + v[1] * v[1] + v[2] * v[2];
      // 3. every pixel as a mix of the two; what the background and the ink look like now.
      const alpha = new Float32Array(total);
      const bgA = [0, 0, 0]; let nA = 0; const inkA = [0, 0, 0]; let nI = 0;
      let p = 0;
      for (let y = r[1]; y < r[3]; y++) for (let x = r[0]; x < r[2]; x++, p++) {
        const i = (y * w + x) * 4;
        const d0 = before[i] - bg[0]; const d1 = before[i + 1] - bg[1]; const d2 = before[i + 2] - bg[2];
        const a = (d0 * v[0] + d1 * v[1] + d2 * v[2]) / vv;
        const o0 = d0 - a * v[0]; const o1 = d1 - a * v[1]; const o2 = d2 - a * v[2];
        if (o0 * o0 + o1 * o1 + o2 * o2 > OFF_LINE * OFF_LINE || a < -0.15 || a > 1.3) { alpha[p] = -1; continue; }
        alpha[p] = Math.min(1, Math.max(0, a));
        if (a < 0.08) { bgA[0] += data[i]; bgA[1] += data[i + 1]; bgA[2] += data[i + 2]; nA++; } else if (a > 0.85) { inkA[0] += data[i]; inkA[1] += data[i + 1]; inkA[2] += data[i + 2]; nI++; }
      }
      if (!nA || (!nI && !like)) return null;
      for (let c = 0; c < 3; c++) { bgA[c] /= nA; inkA[c] /= nI || 1; }
      // A busy background now (a picture, a gradient): leave it. Text whose ink is all on one side
      // of the background (all lighter or all darker) and readable is left exactly as mapped.
      let spreadB = 0; let up = 0; let down = 0;
      const lb = lum(bgA);
      p = 0;
      for (let y = r[1]; y < r[3]; y++) for (let x = r[0]; x < r[2]; x++, p++) {
        if (alpha[p] < 0) continue;
        const i = (y * w + x) * 4;
        if (alpha[p] < 0.08) { spreadB += Math.abs(data[i] - bgA[0]) + Math.abs(data[i + 1] - bgA[1]) + Math.abs(data[i + 2] - bgA[2]); continue; }
        if (alpha[p] <= 0.85) continue;
        const px = [data[i], data[i + 1], data[i + 2]];
        if (contrast(px, bgA) < 1.5) continue;
        if (lum(px) > lb) up++; else down++;
      }
      spreadB /= nA;
      if (spreadB > 30) return null;
      const mixed = Math.min(up, down) >= Math.max(3, MIXED_SHARE * (up + down));
      // Ink that was readable on its pale box and no longer is on the dark one (7.44). Otherwise low
      // contrast alone is left to the mapping: thin anti-aliased text reads as gray here.
      const faded = !mixed && nI >= 0.05 * inky && contrast(inkA, bgA) < FADED && contrast(ink, bg) >= WAS_CLEAR && lum(ink) < lum(bg) && lum(inkA) > lb;
      if (!mixed && !faded && !like) return null;
      // 4. one ink: as mapped, else as designed, else the plain light or dark ink.
      const mappedInk = mapColor(Math.round(ink[0]), Math.round(ink[1]), Math.round(ink[2]), paper);
      const plain = [mapColor(0, 0, 0, paper), [20, 20, 20]];
      let use = like ? like.use : [mappedInk, ink.map(Math.round)].find((c) => contrast(c, bgA) >= 4.5);
      // Faded ink gets brighter in its own hue, just enough to read.
      for (let t = 0.1; !use && faded && t < 1; t += 0.1) {
        const c = inkA.map((q, k) => Math.round(q + t * (plain[0][k] - q)));
        if (contrast(c, bgA) >= 4.5) use = c;
      }
      if (!use) use = contrast(plain[0], bgA) >= contrast(plain[1], bgA) ? plain[0] : plain[1];
      p = 0;
      for (let y = r[1]; y < r[3]; y++) for (let x = r[0]; x < r[2]; x++, p++) {
        const a = alpha[p];
        if (a < 0.04) continue;
        const i = (y * w + x) * 4;
        for (let c = 0; c < 3; c++) data[i + c] = Math.round(bgA[c] + a * (use[c] - bgA[c]));
      }
      changed++;
      return { bg, ink, use, faded };
    };
    const pieces = textPieces(boxes, w, h);
    const done = pieces.map((r) => repaint(r));
    // Thin letters read as a paler ink of their own: such a piece takes the ink of its faded neighbor,
    // or one line gets bright and dim words (7.51).
    const spread = (k, from) => {
      const a = pieces[k]; const b = pieces[from];
      if (done[k] || !done[from]?.faded || !a || a[1] !== b[1] || a[3] !== b[3] || (a[0] !== b[2] && a[2] !== b[0])) return;
      done[k] = repaint(a, done[from]);
      if (done[k]) done[k].faded = true;
    };
    for (let k = 1; k < pieces.length; k++) spread(k, k - 1);
    for (let k = pieces.length - 2; k >= 0; k--) spread(k, k + 1);
    return changed;
  }

  // ---- white letters on a kept colored fill (7.25, 7.26) ----
  // Labels drawn white on colored chart slices (often inside pictures, so there is no text layer):
  // thin strokes or a letter's inner parts could be mapped like the paper and turn dark. A small
  // near-white shape enclosed by one colored fill that is still that color after darkening keeps
  // its designed pixels, with its anti-aliased edge.
  const GLYPH_MAX = 0.08; // of the longer page side
  // The color of such a shape: white, or its own pale color (a light blue number on green, 7.35).
  function letterColor(before, comp) {
    const white = [255, 255, 255];
    const bins = new Map();
    for (const p of comp) {
      const i = p * 4;
      if (Math.min(before[i], before[i + 1], before[i + 2]) >= 225) return white;
      const k = (before[i] << 16) | (before[i + 1] << 8) | before[i + 2];
      bins.set(k, (bins.get(k) || 0) + 1);
    }
    let key = 0;
    let most = 0;
    for (const [k, n] of bins) if (n > most) { most = n; key = k; }
    return most >= 0.3 * comp.length ? [key >> 16, (key >> 8) & 255, key & 255] : white;
  }

  // `runs`: boxes of the page's text runs. The holes of bold colored letters (A, D, R) on white paper
  // look like white drawings on a color too (7.33); there the paper is white all around the run.
  const GLYPH_FILL = 40; // RGB range: a fill with less is gray or pale
  function keepWhiteGlyphs(before, data, w, h, skip = [], runs = []) {
    let colored = false; // no such fill on the page: nothing to look for (most text pages)
    for (let i = 0; i < w * h * 4 && !colored; i += 4) colored = Math.max(before[i], before[i + 1], before[i + 2]) - Math.min(before[i], before[i + 1], before[i + 2]) >= GLYPH_FILL;
    if (!colored) return 0;
    const onPaper = runs.filter((r) => {
      const [x0, y0, x1, y1] = [Math.max(0, Math.floor(r[0]) - 2), Math.max(0, Math.floor(r[1]) - 2), Math.min(w - 1, Math.ceil(r[2]) + 2), Math.min(h - 1, Math.ceil(r[3]) + 2)];
      let n = 0;
      let white = 0;
      const look = (x, y) => { const i = (y * w + x) * 4; n++; if (Math.min(before[i], before[i + 1], before[i + 2]) >= PALE_BOX) white++; };
      for (let x = x0; x <= x1; x++) { look(x, y0); look(x, y1); }
      for (let y = y0; y <= y1; y++) { look(x0, y); look(x1, y); }
      return n && white >= 0.8 * n;
    });
    const side = Math.max(w, h);
    const max = Math.max(8, Math.round(GLYPH_MAX * side));
    const near = (i) => Math.min(before[i], before[i + 1], before[i + 2]) >= 160; // thin strokes never reach pure white
    const size = w * h;
    const open = new Uint8Array(size); // near-white and not looked at yet
    for (let p = 0; p < size; p++) if (near(p * 4)) open[p] = 1;
    let kept = 0;
    const stack = new Int32Array(size);
    for (let start = 0; start < size; start++) {
      if (!open[start]) continue;
      // one 4-connected near-white shape; give up on it once it grows past glyph size
      let x0 = w; let y0 = h; let x1 = -1; let y1 = -1; let big = false;
      const comp = [];
      let tip = 0;
      const visit = (q) => { if (open[q]) { open[q] = 0; stack[tip++] = q; } };
      visit(start);
      while (tip) {
        if (big) { // not a letter (mostly the paper): its other pixels are only marked, row by row
          const p = stack[--tip];
          const x = p % w;
          let l = p;
          let r = p;
          while (l > p - x && open[l - 1]) open[--l] = 0;
          while (r < p - x + w - 1 && open[r + 1]) open[++r] = 0;
          const from = l > p - x ? l - 1 : l;
          const to = r < p - x + w - 1 ? r + 1 : r;
          for (const d of [-w, w]) {
            if (from + d < 0 || from + d >= size) continue;
            for (let q = from + d; q <= to + d; q++) {
              if (!open[q]) continue;
              visit(q);
              while (q < to + d && open[q + 1]) q++; // the rest of this run is found from q
            }
          }
          continue;
        }
        const p = stack[--tip];
        const x = p % w; const y = (p - x) / w;
        if (x === 0 || y === 0 || x === w - 1 || y === h - 1) big = true;
        if (!big) comp.push(p);
        if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
        if (x1 - x0 > max || y1 - y0 > max) big = true;
        const l = x > 0; const r = x < w - 1; const u = y > 0; const d = y < h - 1;
        if (l) visit(p - 1);
        if (r) visit(p + 1);
        if (u) visit(p - w);
        if (d) visit(p + w);
        if (u && l) visit(p - w - 1);
        if (u && r) visit(p - w + 1);
        if (d && l) visit(p + w - 1);
        if (d && r) visit(p + w + 1);
      }
      if (big || comp.length < 4) continue;
      const cx = (x0 + x1) / 2; const cy = (y0 + y1) / 2;
      if (skip.some((r) => cx >= r[0] && cx <= r[2] && cy >= r[1] && cy <= r[3])) continue;
      if (onPaper.some((r) => cx >= r[0] && cx <= r[2] && cy >= r[1] && cy <= r[3])) continue;
      // the fill around it: one colored color (other white letters and soft edges between them
      // and the fill aside), unchanged by the mapping
      const win = [];
      const bins = new Map();
      for (let y = Math.max(0, y0 - 3); y <= Math.min(h - 1, y1 + 3); y++) for (let x = Math.max(0, x0 - 3); x <= Math.min(w - 1, x1 + 3); x++) {
        const i = (y * w + x) * 4;
        if (near(i)) continue;
        win.push(i);
        const k = ((before[i] >> 4) << 8) | ((before[i + 1] >> 4) << 4) | (before[i + 2] >> 4);
        bins.set(k, (bins.get(k) || 0) + 1);
      }
      if (win.length < 8) continue;
      let mk = -1; let top = 0;
      for (const [k, c] of bins) if (c > top) { top = c; mk = k; }
      const C = [0, 0, 0]; let nc = 0;
      for (const i of win) if ((((before[i] >> 4) << 8) | ((before[i + 1] >> 4) << 4) | (before[i + 2] >> 4)) === mk) { for (let c = 0; c < 3; c++) C[c] += before[i + c]; nc++; }
      for (let c = 0; c < 3; c++) C[c] /= nc;
      const top1 = letterColor(before, comp);
      const v = [top1[0] - C[0], top1[1] - C[1], top1[2] - C[2]];
      const vv = v[0] * v[0] + v[1] * v[1] + v[2] * v[2] || 1;
      const along = (i) => { // where the pixel lies between the fill (0) and white (1), or -1 off that line
        const d = [before[i] - C[0], before[i + 1] - C[1], before[i + 2] - C[2]];
        const t = (d[0] * v[0] + d[1] * v[1] + d[2] * v[2]) / vv;
        return Math.hypot(d[0] - t * v[0], d[1] - t * v[1], d[2] - t * v[2]) > 40 || t < -0.15 ? -1 : Math.max(0, t);
      };
      let same = 0; let fill = 0; let stays = 0;
      for (const i of win) {
        const t = along(i);
        if (t < 0) continue;
        same++;
        if (t > 0.1) continue;
        fill++;
        if (Math.abs(data[i] - before[i]) + Math.abs(data[i + 1] - before[i + 1]) + Math.abs(data[i + 2] - before[i + 2]) <= 30) stays++;
      }
      if (same < 0.85 * win.length || fill < 0.4 * win.length || stays < 0.85 * fill) continue;
      if (Math.max(...C) - Math.min(...C) < GLYPH_FILL || contrast(top1, C) < 1.5) continue; // gray or pale: not a colored fill
      // something of the letter went dark: a core pixel, or an edge pixel darker than the fill now
      const fillSum = C[0] + C[1] + C[2];
      const pale = Math.min(...top1) < 255; // its own color: lost once it is much darker than it was
      let dark = 0;
      for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
        const i = (y * w + x) * 4;
        if (along(i) >= 0.15 && data[i] + data[i + 1] + data[i + 2] < (pale ? before[i] + before[i + 1] + before[i + 2] - 120 : Math.min(3 * 160, fillSum - 60))) dark++;
      }
      if (dark < 2 || isLetterHole(before, w, h, comp, [x0, y0, x1, y1], C)) continue;
      // restore the shape and its edge (pixels between the fill and white)
      for (let y = Math.max(0, y0 - 2); y <= Math.min(h - 1, y1 + 2); y++) for (let x = Math.max(0, x0 - 2); x <= Math.min(w - 1, x1 + 2); x++) {
        const i = (y * w + x) * 4;
        if (along(i) < 0.05) continue;
        data[i] = before[i]; data[i + 1] = before[i + 1]; data[i + 2] = before[i + 2];
      }
      kept++;
    }
    return kept;
  }

  const api = { unmatte, isOverwrittenPaper, withLightness, scanPicture, keepWhiteGlyphs, textPieces, unifyText, contrast, joinPanels, isPaper, panelBackground, lightPanels, paintPanel, PAGE_L, INK_L, TONE_MAX_L, darkLab, paperTone, mapColor, imageRects, imageDraws, whiteFills, uncoverPaper, isSoftShadow, blendLayer, trimEdges, framedPart, isPageDrawing, pagePhotos, shadingRects, fillRects, isOnVividFill, isGrayLabel, darkShare, isLightTextPanel, meanL, meanLab, isFlatGraphic, isLetterHole, isQrCode, isPaleBackdrop, muteBackdrop, darkenPixels, rgbToOklab };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.DPPdfDark = api;
})(typeof self !== 'undefined' ? self : this);
