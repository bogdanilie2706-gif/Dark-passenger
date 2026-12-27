const test = require('node:test');
const assert = require('node:assert');
const D = require('../pdf/darken.js');
const M = require('../lib/model.js');

const hue = (rgb) => { const [, a, b] = D.rgbToOklab(...rgb); return Math.atan2(b, a) * 180 / Math.PI; };
const dh = (x, y) => { const d = Math.abs(x - y) % 360; return d > 180 ? 360 - d : d; };

test('mapColor: white paper becomes the dark page, black ink light text with >= 7:1', () => {
  const page = D.mapColor(255, 255, 255);
  const ink = D.mapColor(0, 0, 0);
  assert.ok(M.rgbToOklab(page)[0] < 0.25, String(page));
  assert.ok(M.contrast(ink, page) >= 7, `${ink} on ${page}: ${M.contrast(ink, page)}`);
  assert.ok(M.contrast(D.mapColor(26, 26, 26), page) >= 7);
});

test('mapColor: chart colors keep their hue', () => {
  for (const c of [[217, 51, 51], [51, 153, 77], [51, 102, 217], [242, 166, 26], [0, 51, 204]]) {
    const out = D.mapColor(...c);
    assert.ok(dh(hue(c), hue(out)) < 8, `${c} -> ${out}: dH ${dh(hue(c), hue(out))}`);
  }
});

test('imageRects: images under nested transforms and form XObjects, masks ignored', () => {
  const OPS = { save: 10, restore: 11, transform: 12, paintFormXObjectBegin: 74, paintFormXObjectEnd: 75, paintImageXObject: 85, paintInlineImageXObject: 86, paintImageXObjectRepeat: 88, paintImageMaskXObject: 83 };
  const fnArray = [10, 12, 85, 11, 74, 12, 86, 75, 83];
  const argsArray = [null, [480, 0, 0, 320, 60, 420], ['img1'], null, [[1, 0, 0, 1, 100, 0], null], [10, 0, 0, 20, 0, 0], [{}], null, [{}]];
  const rects = D.imageRects({ fnArray, argsArray }, OPS);
  assert.deepStrictEqual(rects, [[60, 420, 540, 740], [100, 0, 110, 20]]);
});

test('darkenPixels: skipped rectangles stay identical, the rest is mapped', () => {
  const w = 4, h = 2;
  const data = new Uint8ClampedArray(w * h * 4).fill(255);
  data.set([10, 200, 30, 255], (1 * w + 2) * 4); // inside the skip box
  D.darkenPixels(data, w, h, [[2, 0, 4, 2]]);
  assert.deepStrictEqual(Array.from(data.slice(0, 4)), [...D.mapColor(255, 255, 255), 255]);
  assert.deepStrictEqual(Array.from(data.slice((1 * w + 2) * 4, (1 * w + 2) * 4 + 4)), [10, 200, 30, 255]);
  assert.deepStrictEqual(Array.from(data.slice(2 * 4, 3 * 4)), [255, 255, 255, 255]);
});

test('mapColor: saturated colors keep their lightness (clamped readable), neutrals invert', () => {
  const L = (c) => M.rgbToOklab(c)[0];
  const orange = [242, 166, 26];
  assert.ok(Math.abs(L(D.mapColor(...orange)) - L(orange)) < 0.02);
  const darkRed = [179, 26, 26];
  assert.ok(L(D.mapColor(...darkRed)) >= 0.6, 'dark red text is lifted to stay readable');
  const gray = [237, 237, 237];
  assert.ok(L(D.mapColor(...gray)) < 0.3, 'light gray fills become dark');
});

test('shadingRects: a gradient fills the clip path built before it, in page space (7.9)', () => {
  const OPS = { save: 10, restore: 11, transform: 12, constructPath: 91, shadingFill: 61, paintFormXObjectBegin: 74, paintFormXObjectEnd: 75 };
  const fnArray = [OPS.transform, OPS.constructPath, OPS.save, OPS.transform, OPS.shadingFill, OPS.restore, OPS.save, OPS.shadingFill, OPS.restore];
  const argsArray = [[2, 0, 0, 2, 10, 0], [28, [], [0, 100, 50, 150]], null, [5, 0, 0, 5, 0, 0], null, null, null, null, null];
  const rects = D.shadingRects({ fnArray, argsArray }, OPS);
  // The clip box is taken under the CTM when the path was built (x2 + 10), not the shading's own matrix.
  assert.deepStrictEqual(rects, [[10, 200, 110, 300], [10, 200, 110, 300]]);
  assert.deepStrictEqual(D.shadingRects({ fnArray: [OPS.shadingFill], argsArray: [null] }, OPS), []);
});

test('meanL: dark panel vs white paper', () => {
  const w = 20;
  const h = 10;
  const data = new Uint8ClampedArray(w * h * 4).fill(255);
  for (let y = 0; y < h; y++) for (let x = 0; x < 10; x++) { const i = (y * w + x) * 4; data[i] = data[i + 1] = data[i + 2] = 30; }
  assert.ok(D.meanL(data, w, h, [0, 0, 10, 10]) < 0.3);
  assert.ok(D.meanL(data, w, h, [10, 0, 20, 10]) > 0.99);
  assert.equal(D.meanL(data, w, h, [30, 0, 40, 10]), 1); // off the canvas: treated as light (darkened)
});

test('mapColor: with a paper tone, white becomes that tone and black ink stays light (7.10)', () => {
  const paper = D.rgbToOklab(35, 42, 44);
  const page = D.mapColor(255, 255, 255, paper);
  const lab = D.rgbToOklab(...page);
  assert.ok(Math.abs(lab[0] - paper[0]) < 0.01 && Math.abs(lab[1] - paper[1]) < 0.01 && Math.abs(lab[2] - paper[2]) < 0.01, JSON.stringify(page));
  const ink = D.mapColor(0, 0, 0, paper);
  assert.ok(M.contrast(ink, page) >= 7);
});

test('isFlatGraphic: a logo on white is flat, a noisy photo is not (7.11)', () => {
  const w = 40;
  const h = 40;
  const logo = new Uint8ClampedArray(w * h * 4).fill(255);
  for (let y = 10; y < 30; y++) for (let x = 10; x < 30; x++) { const i = (y * w + x) * 4; logo[i] = 230; logo[i + 1] = 40; logo[i + 2] = 30; }
  assert.equal(D.isFlatGraphic(logo, w, h, [0, 0, w, h]), true);
  const photo = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < photo.length; i += 4) { photo[i] = (i * 7) % 256; photo[i + 1] = (i * 13) % 256; photo[i + 2] = (i * 29) % 256; photo[i + 3] = 255; }
  assert.equal(D.isFlatGraphic(photo, w, h, [0, 0, w, h]), false);
});

test('fillRects: filled paths give their box in page space; strokes and clips do not (7.12)', () => {
  const OPS = { save: 10, restore: 11, transform: 12, constructPath: 91, fill: 22, eoFill: 23, stroke: 20, endPath: 28, paintFormXObjectBegin: 74, paintFormXObjectEnd: 75 };
  const fnArray = [OPS.transform, OPS.constructPath, OPS.constructPath, OPS.constructPath, OPS.save, OPS.transform, OPS.constructPath, OPS.restore];
  const argsArray = [[2, 0, 0, 2, 0, 0], [OPS.fill, [], [0, 0, 10, 5]], [OPS.stroke, [], [0, 0, 99, 99]], [OPS.endPath, [], [0, 0, 99, 99]], null, [1, 0, 0, 1, 5, 5], [OPS.eoFill, [], [0, 0, 1, 1]], null];
  assert.deepStrictEqual(D.fillRects({ fnArray, argsArray }, OPS), [[0, 0, 20, 10], [10, 10, 12, 12]]);
});

test('darkShare: share of a box darker than a lightness', () => {
  const w = 10;
  const h = 10;
  const data = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < data.length; i += 4) { const v = (i / 4) % w < 9 ? 20 : 255; data[i] = data[i + 1] = v; data[i + 2] = 120; data[i + 3] = 255; }
  assert.ok(Math.abs(D.darkShare(data, w, h, [0, 0, w, h], 0.45) - 0.9) < 1e-9);
  assert.equal(D.darkShare(data, w, h, [9, 0, 10, 10], 0.45), 0);
});

test('isLightTextPanel: a saturated mid-tone panel with white text, not one with dark text or a white box (7.13)', () => {
  const w = 100;
  const h = 60;
  const make = (fill, text) => {
    const d = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = (y * w + x) * 4;
        const c = y >= 20 && y < 26 && x >= 10 && x < 80 && x % 3 ? text : fill; // a line of "text"
        d[i] = c[0]; d[i + 1] = c[1]; d[i + 2] = c[2]; d[i + 3] = 255;
      }
    }
    return d;
  };
  const green = [46, 160, 100];
  assert.equal(D.isLightTextPanel(make(green, [255, 255, 255]), w, h, [0, 0, w, h]), true);
  assert.equal(D.isLightTextPanel(make(green, [20, 20, 20]), w, h, [0, 0, w, h]), false);
  assert.equal(D.isLightTextPanel(make([255, 255, 255], [0, 0, 0]), w, h, [0, 0, w, h]), false);
  assert.equal(D.isLightTextPanel(make([200, 200, 200], [255, 255, 255]), w, h, [0, 0, w, h]), false); // gray, not designed color
});

test('mapColor: pale tints and navy ink are neutrals: the slide goes dark, the title light (7.20)', () => {
  const L = (c) => M.rgbToOklab(c)[0];
  const page = D.mapColor(242, 244, 255, undefined, true);
  assert.ok(L(page) <= 0.24, `${page}`);
  const title = D.mapColor(26, 26, 51, undefined, true);
  assert.ok(M.contrast(title, page) >= 7, `${title} on ${page}`);
});

test('darkenPixels: dark ink on a colored shape stays dark, ink on paper turns light (7.20)', () => {
  const w = 160, h = 80;
  const data = new Uint8ClampedArray(w * h * 4).fill(255);
  const put = (x, y, c) => data.set([...c, 255], (y * w + x) * 4);
  for (let y = 0; y < h; y++) for (let x = 80; x < w; x++) put(x, y, [240, 150, 150]);
  for (let y = 36; y < 44; y++) for (const x0 of [30, 118]) for (let x = x0; x < x0 + 3; x++) put(x, y, [0, 0, 0]);
  D.darkenPixels(data, w, h);
  const at = (x, y) => Array.from(data.slice((y * w + x) * 4, (y * w + x) * 4 + 3));
  assert.ok(M.contrast(at(31, 40), at(20, 40)) >= 7, 'ink on paper');
  assert.deepStrictEqual(at(119, 40), [0, 0, 0]);
  assert.ok(M.contrast(at(119, 40), at(140, 40)) >= 4.5, 'ink on the shape');
});

test('paperTone: the hue of the dark slides, never lighter than L 0.22 (7.20)', () => {
  const t = D.paperTone([0.3, 0.0, -0.12]);
  assert.ok(t[0] <= 0.22 && t[2] < -0.05 && t[2] > -0.12, String(t));
  const slide = D.mapColor(255, 255, 255, t);
  assert.ok(M.rgbToOklab(slide)[0] <= 0.23 && slide[2] > slide[0], String(slide));
  const heading = D.mapColor(130, 130, 130, t);
  assert.ok(M.contrast(heading, slide) >= 4.5, `${heading} on ${slide}`);
});

test('a pale panel on a white page keeps more tint than the same color as the page itself', () => {
  const W = 60;
  const H = 60;
  const page = (bg) => {
    const d = new Uint8ClampedArray(W * H * 4);
    for (let i = 0; i < W * H; i++) d.set(i < W * 10 ? [226, 226, 208, 255] : [...bg, 255], i * 4);
    D.darkenPixels(d, W, H);
    return Array.from(d.slice(0, 3));
  };
  const onWhite = page([255, 255, 255]);
  const asPage = page([226, 226, 208]);
  assert.deepEqual(onWhite, Array.from(D.mapColor(226, 226, 208, undefined, false)).slice(0, 3).map(Math.round));
  assert.ok(Math.max(...onWhite) > Math.max(...asPage), `${onWhite} vs ${asPage}`);
});

// A page with shapes drawn by `color(x, y)`; returns the darkened pixel getter.
function darkPage(w, h, color) {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) data.set([...color(x, y), 255], (y * w + x) * 4);
  D.darkenPixels(data, w, h);
  return (x, y) => [...data.slice((y * w + x) * 4, (y * w + x) * 4 + 3)];
}
const WHITE = [255, 255, 255];
const mixOf = (a, b, t) => a.map((v, i) => Math.round(v + t * (b[i] - v)));
const sumOf = (c) => c[0] + c[1] + c[2];

test('darkenPixels: the soft edge of a colored shape has no light rim (7.22)', () => {
  const red = [255, 49, 49];
  const at = darkPage(200, 200, (x) => (x < 100 ? red : x === 100 ? mixOf(red, WHITE, 0.5) : WHITE));
  const [a, m, b] = [at(90, 100), at(100, 100), at(150, 100)].map(sumOf);
  assert.ok(m < a && m > b, `${a} > ${m} > ${b}`);
});

test('darkenPixels: white labels on a colored shape stay white, with smooth edges (7.22)', () => {
  const red = [255, 49, 49];
  const label = (x, y) => x >= 80 && x < 120 && y >= 95 && y < 105 && x % 8 < 4;
  const at = darkPage(200, 200, (x, y) => (x < 20 || x >= 180 || y < 20 || y >= 180 ? WHITE : label(x, y) ? (x % 8 === 0 || x % 8 === 3 ? mixOf(red, WHITE, 0.5) : WHITE) : red));
  assert.ok(Math.min(...at(81, 100)) > 240, String(at(81, 100)));
  const soft = at(80, 100);
  assert.ok(sumOf(soft) > sumOf(red) && sumOf(soft) < 765, String(soft));
  assert.ok(sumOf(at(5, 5)) < 120); // the paper around it is dark
});

test('darkenPixels: a shape with white letters keeps its color everywhere (7.23)', () => {
  const blue = [51, 102, 204];
  const line = (x) => x === 100; // cuts the shape in two
  const at = darkPage(240, 200, (x, y) => (x < 20 || x >= 220 || y < 20 || y >= 180 ? WHITE : line(x) ? [10, 10, 10] : x >= 40 && x < 70 && y >= 95 && y < 105 && x % 6 < 2 ? WHITE : blue));
  assert.deepEqual(at(60, 150), blue);
  assert.deepEqual(at(180, 150), blue); // the other half too
});

test('darkenPixels: an arrow from a colored shape onto the paper has one color (7.23)', () => {
  const blue = [51, 102, 204];
  const at = darkPage(240, 200, (x, y) => (y === 150 && x >= 100 && x < 230 ? [0, 0, 0]
    : x < 20 || x >= 180 || y < 20 || y >= 180 ? WHITE : x >= 40 && x < 70 && y >= 95 && y < 105 && x % 6 < 2 ? WHITE : blue));
  assert.ok(Math.min(...at(140, 150)) > 180, String(at(140, 150)));
  assert.ok(Math.min(...at(210, 150)) > 180, String(at(210, 150)));
});

test('darkenPixels: a thin white 6 on a slice stays white around its hole (7.28, 7.29)', () => {
  const blue = [51, 102, 204];
  const box = (x, y, d) => x >= 100 + d && x < 112 - d && y >= 95 + d && y < 109 - d;
  // As rendered: a soft outer edge, so the white core of the stroke is closest to its hole.
  const ink = (x, y) => (!box(x, y, 0) || box(x, y, 3) ? blue : box(x, y, 2) ? WHITE : [170, 190, 230]);
  const at = darkPage(240, 200, (x, y) => (x < 20 || x >= 220 || y < 20 || y >= 180 ? WHITE : ink(x, y)));
  for (const [x, y] of [[102, 101], [109, 101], [105, 97], [105, 106]]) assert.ok(Math.min(...at(x, y)) > 200, `${x},${y}: ${at(x, y)}`);
});

test('darkenPixels: arrows drawn on colored shapes only go light with the others of the drawing (7.30)', () => {
  const blue = [51, 102, 204];
  const page = (out) => darkPage(240, 200, (x, y) => ((out && y === 150 && x >= 100 && x < 230) || (y === 60 && x >= 60 && x < 150) ? [0, 0, 0]
    : x < 20 || x >= 180 || y < 20 || y >= 180 ? WHITE : x >= 40 && x < 70 && y >= 95 && y < 105 && x % 6 < 2 ? WHITE : blue));
  const both = page(true);
  assert.ok(Math.min(...both(100, 60)) > 180, String(both(100, 60)));
  const alone = page(false); // nothing leaves the shape: the design is kept
  assert.ok(Math.max(...alone(100, 60)) < 60, String(alone(100, 60)));
});

test('light panels between dark gradient ones get the same background and white ink (7.24)', () => {
  const w = 200;
  const h = 300; // dark, light, dark: 100 px each
  const data = new Uint8ClampedArray(w * h * 4);
  const back = (x) => [20 + Math.round(x / 5), 30 + Math.round(x / 5), 30 + Math.round(x / 5)];
  const letter = (x, y) => x > 20 && x < 60 && y % 100 > 20 && y % 100 < 60 && x % 10 < 5;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const light = y >= 100 && y < 200;
      data.set([...(letter(x, y) ? (light ? [130, 131, 133] : [255, 255, 255]) : light ? [255, 255, 255] : back(x)), 255], (y * w + x) * 4);
    }
  }
  const dark = [[0, 0, w, 100], [0, 200, w, 300]];
  const twins = D.lightPanels(data, w, h, dark);
  assert.deepEqual(twins.map((t) => t.rect), [[0, 100, w, 200]]);
  const src = data.slice();
  D.paintPanel(src, data, w, twins[0].rect, D.panelBackground(src, w, h, dark[twins[0].like]), dark);
  const at = (x, y) => [...data.slice((y * w + x) * 4, (y * w + x) * 4 + 3)];
  for (const x of [10, 100, 190]) at(x, 180).forEach((v, k) => assert.ok(Math.abs(v - back(x)[k]) <= 4, `${at(x, 180)} vs ${back(x)}`));
  assert.ok(Math.min(...at(32, 140)) >= 240, String(at(32, 140))); // the gray heading is white now
  assert.deepEqual(at(10, 50), back(10)); // the dark panel itself is untouched
});

test('lightPanels: panels of the same size only, not the body under a dark header (7.31)', () => {
  const w = 400;
  const h = 560;
  const find = (...dark) => {
    const data = new Uint8ClampedArray(w * h * 4).fill(255);
    for (const [x0, y0, x1, y1] of dark) for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) data.set([30, 38, 40], (y * w + x) * 4);
    return D.lightPanels(data, w, h, dark).map((t) => t.rect);
  };
  assert.deepEqual(find([0, 0, w, 140], [0, 280, w, 420]), [[0, 140, w, 280], [0, 420, w, 560]]); // a folded guide
  assert.deepEqual(find([0, 0, w, 180], [0, 370, w, 560]), [[0, 180, w, 370]]); // a brochure
  assert.deepEqual(find([0, 0, w, 112]), []); // a report with a dark header
  assert.deepEqual(find([0, 0, w, 90], [0, 480, w, 560]), []); // header and footer bands
});

test('darkenPixels: the slanted outline of a shape is light along its whole length, the line between two shapes dark (7.32)', () => {
  const w = 240;
  const h = 200;
  const data = new Uint8ClampedArray(w * h * 4);
  const top = (x) => 40 + 0.23 * x; // paper above it, the shape below: green left, magenta right
  const slope = Math.hypot(1, 0.23);
  const color = (x, y) => {
    const d = (y - top(x)) / slope;
    if (Math.abs(d) < 0.8 || (d > 0 && Math.abs(x - 120) < 0.8)) return [0, 0, 0];
    return d < 0 ? [255, 255, 255] : x < 120 ? [90, 230, 90] : [225, 0, 225];
  };
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const sum = [0, 0, 0];
      for (let k = 0; k < 16; k++) color(x + (k % 4) / 4 + 0.125, y + (k >> 2) / 4 + 0.125).forEach((v, c) => { sum[c] += v / 16; });
      data.set([...sum, 255], (y * w + x) * 4);
    }
  }
  D.darkenPixels(data, w, h);
  const at = (x, y) => [...data.slice((y * w + x) * 4, (y * w + x) * 4 + 3)];
  for (let x = 20; x < 220; x++) {
    if (Math.abs(x - 120) < 8) continue;
    const column = [-1, 0, 1].map((d) => Math.min(...at(x, Math.floor(top(x + 0.5)) + d)));
    assert.ok(Math.max(...column) >= 110, `outline at ${x}: ${column}`);
  }
  for (let y = 110; y < 190; y++) {
    const row = [118, 119, 120, 121].map((x) => at(x, y));
    assert.ok(row.some((c) => Math.max(...c) <= 60), `line at ${y}: ${row.join(' | ')}`);
    assert.ok(row.every((c) => Math.min(...c) <= 120), `no light dots at ${y}: ${row.join(' | ')}`);
  }
});

test('isQrCode: a code with its three corner marks, not a plain pattern (7.37)', () => {
  const N = 21;
  const cell = 4;
  const w = (N + 8) * cell;
  const draw = (marks) => {
    const data = new Uint8ClampedArray(w * w * 4).fill(255);
    const on = (x, y) => {
      for (const [X, Y] of marks) {
        const [dx, dy] = [x - X, y - Y];
        if (dx < -1 || dy < -1 || dx > 7 || dy > 7) continue;
        const ring = Math.max(Math.abs(dx - 3), Math.abs(dy - 3));
        return ring === 3 || ring <= 1;
      }
      return (x * 7 + y * 5 + x * y) % 3 === 0 || x === 0 || y === 0 || x === N - 1 || y === N - 1;
    };
    for (let y = 0; y < N * cell; y++) for (let x = 0; x < N * cell; x++) if (on(Math.floor(x / cell), Math.floor(y / cell))) data.set([0, 0, 0], ((y + 4 * cell) * w + x + 4 * cell) * 4);
    return D.isQrCode(data, w, w, [0, 0, w, w]);
  };
  assert.equal(draw([[0, 0], [14, 0], [0, 14]]), true);
  assert.equal(draw([]), false);
  assert.equal(draw([[0, 0]]), false);
});

test('keepWhiteGlyphs: a pale blue number on a green page keeps its color (7.35)', () => {
  const w = 300;
  const h = 300;
  const data = new Uint8ClampedArray(w * h * 4);
  const blue = [165, 205, 225];
  const inNumber = (x, y) => (x >= 100 && x < 108 && y >= 100 && y < 122);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) data.set([...(inNumber(x, y) ? blue : [51, 153, 102]), 255], (y * w + x) * 4);
  const before = data.slice();
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (inNumber(x, y)) data.set([80, 95, 110], (y * w + x) * 4);
  assert.equal(D.keepWhiteGlyphs(before, data, w, h), 1);
  assert.deepEqual([...data.slice((110 * w + 104) * 4, (110 * w + 104) * 4 + 3)], blue);
});

test('isPaleBackdrop: a faded photo under text, not a photo with a caption or a dark one (7.36)', () => {
  const w = 200;
  const h = 200;
  const page = (f) => { const d = new Uint8ClampedArray(w * h * 4); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) d.set([...f(x, y), 255], (y * w + x) * 4); return d; };
  const pale = page((x, y) => [205 + ((x * 7 + y * 3) % 40), 225 + ((x + y * 5) % 25), 240]);
  const dark = page((x, y) => [60 + ((x * 7 + y * 3) % 90), 90, 120]);
  const box = [0, 0, w, h];
  const lines = Array.from({ length: 10 }, (_, i) => [20, 10 + i * 18, 180, 20 + i * 18]);
  assert.equal(D.isPaleBackdrop(pale, w, h, box, lines), true);
  assert.equal(D.isPaleBackdrop(pale, w, h, box, lines.slice(0, 1)), false);
  assert.equal(D.isPaleBackdrop(dark, w, h, box, lines), false);
  assert.equal(D.isPaleBackdrop(pale, w, h, [0, 0, 40, 40], [[0, 0, 40, 40]]), false);
});

test('dark letters on a pale box that is dark now turn light (7.41, wmza-framework)', () => {
  const w = 200; const h = 100; const data = new Uint8ClampedArray(w * h * 4).fill(255);
  const put = (x, y, c) => { const i = (y * w + x) * 4; data[i] = c[0]; data[i + 1] = c[1]; data[i + 2] = c[2]; };
  for (let y = 20; y < 80; y++) for (let x = 20; x < 180; x++) put(x, y, [194, 224, 209]);
  for (let y = 40; y < 56; y++) put(100, y, [20, 20, 20]);
  D.darkenPixels(data, w, h);
  const at = (x, y) => [...data.slice((y * w + x) * 4, (y * w + x) * 4 + 3)];
  assert.ok(at(100, 48)[0] > at(60, 48)[0] + 60, `${at(100, 48)} on ${at(60, 48)}`);
});

test('white labels on a gray bar stay white, the gap between two bars goes dark (7.42, ch-report)', () => {
  const w = 400; const h = 300; const data = new Uint8ClampedArray(w * h * 4).fill(255);
  const box = (x0, y0, x1, y1, c) => { for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) { const i = (y * w + x) * 4; data[i] = c[0]; data[i + 1] = c[1]; data[i + 2] = c[2]; } };
  box(20, 60, 100, 250, [183, 183, 183]);
  for (let k = 0; k < 4; k++) box(35 + 14 * k, 80, 37 + 14 * k, 96, [255, 255, 255]);
  box(200, 60, 290, 250, [165, 205, 185]);
  box(298, 60, 390, 250, [242, 223, 155]);
  box(200, 120, 390, 121, [200, 200, 200]); box(290, 180, 298, 181, [200, 200, 200]);
  D.darkenPixels(data, w, h);
  const at = (x, y) => data[(y * w + x) * 4];
  assert.ok(at(36, 88) > 220, `label ${at(36, 88)}`);
  assert.ok(at(60, 200) < 90, `bar ${at(60, 200)}`);
  assert.ok(at(294, 150) < 60, `gap ${at(294, 150)}`);
});

test('thick black shapes on a bright fill stay black; the page behind a cut-out too (7.42, bob-deck)', () => {
  const w = 300; const h = 200; const y0 = [240, 190, 0];
  const page = () => { const d = new Uint8ClampedArray(w * h * 4).fill(255); for (let i = 0; i < d.length; i += 4) { const x = (i / 4) % w; const y = Math.floor(i / 4 / w); const c = x > 40 && x < 90 && y > 40 && y < 90 ? [5, 5, 5] : y0; d[i] = c[0]; d[i + 1] = c[1]; d[i + 2] = c[2]; } return d; };
  const data = page();
  D.darkenPixels(data, w, h);
  assert.ok(data[(65 * w + 65) * 4] < 40);
  const before = page(); const out = page();
  D.blendLayer(before, out, w, h, new Uint8ClampedArray(w * h * 4), [0, 0, w, h]);
  assert.ok(out[(65 * w + 65) * 4] < 40);
  assert.ok(out[(150 * w + 200) * 4] > 180);
});

test('pagePhotos: a page flattened into one picture keeps only its photos (7.43, trail map)', () => {
  const w = 600; const h = 800; const data = new Uint8ClampedArray(w * h * 4).fill(255);
  for (let y = 100; y < 300; y++) for (let x = 60; x < 260; x++) { const i = (y * w + x) * 4; data[i] = (x * 37 + y * 11) % 200; data[i + 1] = (x * 13 + y * 29) % 200; data[i + 2] = 60; }
  const runs = [];
  for (let k = 0; k < 50; k++) { const y = 330 + k * 9; runs.push([300, y, 560, y + 8]); for (let x = 300; x < 560; x++) for (let q = 1; q < 7; q++) if (x % 5 < 3) { const i = ((y + q) * w + x) * 4; data[i] = data[i + 1] = data[i + 2] = 20; } }
  const got = D.pagePhotos(data, w, h, [0, 0, w, h], runs);
  assert.deepStrictEqual(got, [{ box: [60, 100, 260, 300], cut: false }]);
  assert.strictEqual(D.pagePhotos(data, w, h, [0, 0, w, h], runs.slice(0, 10)), null);
  assert.strictEqual(D.pagePhotos(data, w, h, [0, 0, w / 2, h], runs), null);
});

test('trimEdges: the white lines a clipped picture leaves in its box go dark (7.43, river guide)', () => {
  const w = 100; const h = 60; const before = new Uint8ClampedArray(w * h * 4).fill(255);
  for (let y = 10; y < 50; y++) for (let x = 10; x < 80; x++) { const i = (y * w + x) * 4; before[i] = 40; before[i + 1] = 80; before[i + 2] = 160; }
  const data = before.slice();
  D.trimEdges(before, data, w, h, [10, 10, 83, 50]);
  assert.ok(data[(30 * w + 81) * 4] < 60);
  assert.strictEqual(data[(30 * w + 79) * 4 + 2], 160);
});

test('ink that fades on a pale box turned dark gets brighter in its own hue (7.44)', () => {
  const w = 60; const h = 20;
  const before = new Uint8ClampedArray(w * h * 4); const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const ink = x > 8 && x < 52 && y > 6 && y < 14 && x % 5 < 2;
    const i = (y * w + x) * 4;
    before.set(ink ? [0, 102, 153, 255] : [217, 232, 240, 255], i);
    data.set(ink ? [59, 142, 198, 255] : [56, 68, 75, 255], i);
  }
  assert.strictEqual(D.unifyText(before, data, w, h, [[6, 4, 54, 16]], []), 1);
  const i = (10 * w + 10) * 4;
  assert.ok(data[i + 2] > data[i] + 20, 'still blue');
  assert.ok(data[i] > 90, 'brighter');
});

test('a clipped picture covers only what the page shows of it (7.44)', () => {
  const OPS = { save: 1, restore: 2, transform: 3, clip: 4, constructPath: 5, paintImageXObject: 6 };
  const list = { fnArray: [1, 4, 5, 3, 6, 2, 3, 6], argsArray: [null, null, [0, [], [360, 0, 720, 405]], [414, 0, 0, 438, 306, 0], ['a'], null, [10, 0, 0, 10, 0, 0], ['b']] };
  assert.deepStrictEqual(D.imageRects(list, OPS), [[360, 0, 720, 405], [0, 0, 10, 10]]);
});

test('a blurred photo on white is not a flat graphic, a drawing is (7.45)', () => {
  const w = 200; const h = 200;
  const page = (draw) => {
    const data = new Uint8ClampedArray(w * h * 4).fill(255);
    for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) data.set(draw(x, y), (y * w + x) * 4);
    return data;
  };
  const photo = page((x, y) => [60 + x * 0.8 + (y % 2), 90 + y * 0.6, 200 - x * 0.7, 255].map(Math.round));
  const colors = Array.from({ length: 12 }, (_, i) => [20 + 18 * i, 200 - 14 * i, (i * 67) % 220, 255]);
  const drawing = page((x, y) => colors[(Math.floor(x / 50) + 4 * Math.floor(y / 67)) % 12]);
  assert.strictEqual(D.isFlatGraphic(photo, w, h, [0, 0, w, h]), false);
  assert.strictEqual(D.isFlatGraphic(drawing, w, h, [0, 0, w, h]), true);
});

test('a photo on a dark panel does not count in how dark the panel is (7.45)', () => {
  const w = 100; const h = 100;
  const data = new Uint8ClampedArray(w * h * 4);
  for (let p = 0; p < w * h; p++) data.set(p < w * 60 ? [240, 180, 160, 255] : [0, 0, 0, 255], p * 4);
  assert.ok(D.darkShare(data, w, h, [0, 0, w, h], 0.45) < 0.5);
  assert.strictEqual(D.darkShare(data, w, h, [0, 0, w, h], 0.45, [[0, 0, w, 60]]), 1);
});

test('the hole of a letter in a logo is paper, a white sign on a button is not (7.45)', () => {
  const w = 160; const h = 60;
  const blue = [14, 52, 100];
  const draw = (paint) => { const d = new Uint8ClampedArray(w * h * 4).fill(255); for (let p = 0; p < w * h; p++) if (paint(p % w, Math.floor(p / w))) d.set(blue, p * 4); return d; };
  const comp = (x0, y0, x1, y1) => { const c = []; for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) c.push(y * w + x); return c; };
  const inBox = (x, y, b) => x >= b[0] && x <= b[2] && y >= b[1] && y <= b[3];
  const o = (x, y, at) => inBox(x, y, [at, 10, at + 27, 45]) && !inBox(x, y, [at + 9, 19, at + 18, 36]);
  const hole = [29, 19, 38, 36];
  const word = draw((x, y) => o(x, y, 20) || inBox(x, y, [56, 10, 64, 45])); // O I
  assert.strictEqual(D.isLetterHole(word, w, h, comp(...hole), hole, blue), true);
  const buttons = draw((x, y) => o(x, y, 20) || o(x, y, 60)); // two buttons, a white sign on each
  assert.strictEqual(D.isLetterHole(buttons, w, h, comp(...hole), hole, blue), false);
  const sign = [32, 22, 35, 33]; // a thin 1 on a wide button beside a letter
  const badge = draw((x, y) => (inBox(x, y, [14, 8, 53, 47]) && !inBox(x, y, sign)) || inBox(x, y, [60, 10, 68, 45]));
  assert.strictEqual(D.isLetterHole(badge, w, h, comp(...sign), sign, blue), false);
});

test('isOnVividFill: a dark label box on a green page, also at its top edge; not one on white paper (7.46)', () => {
  const w = 200, h = 200;
  const page = (ground) => {
    const d = new Uint8ClampedArray(w * h * 4).fill(255);
    for (let y = 20; y < h; y++) for (let x = 10; x < 190; x++) d.set([...ground, 255], (y * w + x) * 4);
    for (let y = 20; y < 70; y++) for (let x = 40; x < 90; x++) d.set([44, 46, 53, 255], (y * w + x) * 4);
    return d;
  };
  assert.strictEqual(D.isOnVividFill(page([147, 188, 60]), w, h, [40, 20, 90, 70]), true);
  assert.strictEqual(D.isOnVividFill(page([255, 255, 255]), w, h, [40, 20, 90, 70]), false);
  assert.strictEqual(D.isOnVividFill(page([30, 60, 120]), w, h, [40, 20, 90, 70]), false);
});

test('isGrayLabel: a gray pill with white text; not without text, light gray, dark or colored (7.47)', () => {
  const w = 160, h = 60;
  const pill = (color, text = true) => {
    const d = new Uint8ClampedArray(w * h * 4).fill(255);
    for (let y = 10; y < 40; y++) for (let x = 20; x < 140; x++) {
      const dx = Math.max(35 - x, 0, x - 124), dy = y - 24.5;
      if (dx * dx + dy * dy > 15 * 15) continue;
      d.set(text && y >= 20 && y < 30 && x > 45 && x < 115 && x % 5 < 2 ? [255, 255, 255, 255] : [...color, 255], (y * w + x) * 4);
    }
    return d;
  };
  const box = [20, 10, 140, 40];
  assert.strictEqual(D.isGrayLabel(pill([95, 95, 95]), w, h, box), true);
  assert.strictEqual(D.isGrayLabel(pill([95, 95, 95], false), w, h, box), false);
  assert.strictEqual(D.isGrayLabel(pill([200, 200, 200]), w, h, box), false);
  assert.strictEqual(D.isGrayLabel(pill([30, 30, 30]), w, h, box), false);
  assert.strictEqual(D.isGrayLabel(pill([20, 90, 200]), w, h, box), false);
  assert.strictEqual(D.isGrayLabel(pill([95, 95, 95]), w, h, [10, 5, 150, 45]), false); // not the box itself
});

test('darkenPixels: the soft middle of a dark "g" on a bright fill stays ink (7.46)', () => {
  // A real letter (14 x 18 px, RGB) of a brochure's back page, on its green.
  const g = [
    '93bb3c93bb3c93bb3c93bb3c93bb3c93bb3c93bb3c93bb3c93bb3c93bb3c93bb3c93bb3c93bb3c93bb3c',
    '93bb3c93bb3c93bb3c93bb3c93bb3c93bb3c93bb3c93bb3c93bb3c93bb3c93bb3c93bb3c93bb3c93bb3c',
    '93bb3c93bb3c93bb3c93bb3c93bb3c93bb3c93bb3c93bb3c93bb3c93bb3c93bb3c93bb3c93bb3c93bb3c',
    '93bb3c93bb3c93bb3c93bb3c84a63a6177385b6e37536537414b365365375b6e377693397693394d5c36',
    '4d5c3693bb3c93bb3c7693393034344d5c367693394753362c2e353034343034345b6e375b6e372c2e35',
    '2c2e357d9d3a93bb3c3b43362c2e3584a63a93bb3c8bb03a3034342c2e3593bb3c93bb3c93bb3c5b6e37',
    '2c2e355b6e3793bb3c2c2e35353b3593bb3c93bb3c93bb3c414b362c2e358bb03a93bb3c93bb3c5b6e37',
    '2c2e3553653793bb3c353b352c2e3584a63a93bb3c93bb3c3b43363b43368bb03a93bb3c93bb3c5b6e37',
    '2c2e3561773893bb3c6f89392c2e354753368bb03a68803930343476933993bb3c93bb3c93bb3c5b6e37',
    '2c2e357d9d3a93bb3c84a63a3b4336414b36414b365365377d9d3a93bb3c93bb3c93bb3c93bb3c5b6e37',
    '53653793bb3c93bb3c3034342c2e35414b36414b36414b36414b365b6e3784a63a93bb3c93bb3c4d5c36',
    '8bb03a93bb3c93bb3c6177382c2e352c2e352c2e352c2e352c2e352c2e352c2e358bb03a4d5c362c2e35',
    '93bb3c93bb3c93bb3c414b365b6e3793bb3c7693398bb03a8bb03a4d5c362c2e356f893993bb3c93bb3c',
    '93bb3c93bb3c6880392c2e358bb03a93bb3c93bb3c93bb3c93bb3c6f89392c2e3584a63a93bb3c93bb3c',
    '93bb3c93bb3c6880392c2e3547533684a63a93bb3c8bb03a6f8939353b3561773893bb3c93bb3c93bb3c',
    '93bb3c93bb3c93bb3c5b6e373b43362c2e352c2e353034344753366f893993bb3c93bb3c93bb3c93bb3c',
    '93bb3c93bb3c93bb3c93bb3c93bb3c93bb3c93bb3c93bb3c93bb3c93bb3c93bb3c93bb3c93bb3c93bb3c',
    '93bb3c93bb3c93bb3c93bb3c93bb3c93bb3c93bb3c93bb3c93bb3c93bb3c93bb3c93bb3c93bb3c93bb3c',
  ];
  const w = 816, h = 960;
  const d = new Uint8ClampedArray(w * h * 4);
  for (let p = 0; p < w * h; p++) d.set([...Buffer.from(g[0].slice(0, 6), 'hex'), 255], p * 4);
  g.forEach((row, y) => Buffer.from(row, 'hex').forEach((v, k) => { d[((300 + y) * w + 300 + Math.floor(k / 3)) * 4 + (k % 3)] = v; }));
  const before = d.slice();
  D.darkenPixels(d, w, h);
  let lighter = 0;
  for (let p = 0; p < w * h; p++) if (d[p * 4] + d[p * 4 + 1] + d[p * 4 + 2] > before[p * 4] + before[p * 4 + 1] + before[p * 4 + 2] + 60) lighter++;
  assert.strictEqual(lighter, 0);
});

test('unmatte: white mixed into the outline of a cut-out becomes the dark page; its own colors and outlines off paper stay (4.203, IMAP sheet)', () => {
  const w = 40, h = 40;
  const make = (paper) => {
    const before = new Uint8ClampedArray(w * h * 4).fill(255);
    const data = new Uint8ClampedArray(w * h * 4).fill(255);
    const layer = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = (y * w + x) * 4;
        const inside = x >= 10 && x < 30 && y >= 10 && y < 30;
        const rim = inside && (x === 10 || x === 29 || y === 10 || y === 29);
        const c = rim ? [140, 140, 140] : [25, 25, 25];
        if (inside) { before.set(c, i); data.set(c, i); layer.set([...c, 255], i); } else { before.set(paper, i); data.set([20, 26, 36], i); }
      }
    }
    D.unmatte(before, data, w, h, layer, [0, 0, w, h]);
    return (x, y) => Array.from(data.slice((y * w + x) * 4, (y * w + x) * 4 + 3));
  };
  const onPaper = make([255, 255, 255]);
  assert.ok(Math.max(...onPaper(10, 20)) < 45, 'the rim is dark, got ' + onPaper(10, 20));
  assert.deepStrictEqual(onPaper(20, 20), [25, 25, 25]);
  assert.deepStrictEqual(make([90, 120, 160])(10, 20), [140, 140, 140]);
});

test('isOverwrittenPaper: a gray picture whose white runs under a text line at its edge is paper; a photo or a line beside it is not (7.48, river guide)', () => {
  const w = 200, h = 100, box = [20, 10, 180, 50];
  const page = (inside) => {
    const d = new Uint8ClampedArray(w * h * 4).fill(255);
    for (let y = 10; y < 50; y++) for (let x = 20; x < 180; x++) { const c = inside(x, y); if (c) d.set([...c, 255], (y * w + x) * 4); }
    return d;
  };
  const letters = page((x, y) => (y < 38 && x % 8 < 4 ? [60 + y * 3, 60 + y * 3, 60 + y * 3] : null));
  const across = [[60, 44, 140, 56]];
  assert.strictEqual(D.isOverwrittenPaper(letters, w, h, box, across), true);
  assert.strictEqual(D.isOverwrittenPaper(letters, w, h, box, [[60, 54, 140, 66]]), false);
  assert.strictEqual(D.isOverwrittenPaper(page((x, y) => [90 + (x % 50), 90 + (x % 50), 90 + (x % 50)]), w, h, box, across), false);
  assert.strictEqual(D.isOverwrittenPaper(page((x, y) => (y < 38 && x % 8 < 4 ? [200, 60, 40] : null)), w, h, box, across), false);
});
