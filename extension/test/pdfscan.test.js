// Scanned and photographed pages in the PDF viewer (7.49).
const test = require('node:test');
const assert = require('node:assert');
const D = require('../pdf/darken.js');
const S = require('../pdf/scan.js');

const W = 600;
const H = 800;
// Paper with a shadow to the right and lines of text; `color(x, y)` draws over it (null = paper).
function scan(color = () => null) {
  const d = new Uint8ClampedArray(W * H * 4);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const light = 1 - 0.35 * (x / W);
      const text = y > 300 && y % 20 < 8 && x > 60 && x < 540 && x % 6 < 2;
      const c = color(x, y) || (text ? [40, 38, 36] : [245, 240, 225]);
      d.set([...c.map((v) => v * light), 255], (y * W + x) * 4);
    }
  }
  return d;
}
const lum = (d, x, y) => { const i = (y * W + x) * 4; return 0.3 * d[i] + 0.59 * d[i + 1] + 0.11 * d[i + 2]; };
const all = [0, 0, W, H];

test('paper in a shadow gets one dark color, its text is light', () => {
  const d = scan();
  assert.ok(S.darkenScan(d, W, H, all));
  for (const x of [20, 300, 580]) assert.ok(Math.abs(lum(d, x, 100) - 24) < 4, `paper at ${x}: ${lum(d, x, 100)}`);
  for (const x of [120, 300, 480]) assert.ok(lum(d, x, 402) > 170, `ink at ${x}: ${lum(d, x, 402)}`);
});
test('a photo on the page keeps its pixels', () => {
  const photo = (x, y) => (x >= 100 && x < 400 && y >= 60 && y < 260 ? [60 + (x * 37 + y * 17) % 120, 40 + (x * 5) % 90, 30 + (y * 11) % 100] : null);
  const d = scan(photo);
  const before = d.slice();
  assert.ok(S.darkenScan(d, W, H, all).kept.some((p) => p.kind === 1));
  for (const [x, y] of [[150, 100], [250, 160], [350, 220]]) assert.deepEqual([...d.slice((y * W + x) * 4, (y * W + x) * 4 + 3)], [...before.slice((y * W + x) * 4, (y * W + x) * 4 + 3)]);
});
test('white letters on a dark bar stay light', () => {
  const d = scan((x, y) => (y >= 40 && y < 110 ? (y > 65 && y < 85 && x % 12 < 4 && x > 100 && x < 400 ? [250, 250, 250] : [20, 80, 50]) : null));
  assert.ok(S.darkenScan(d, W, H, all));
  assert.ok(lum(d, 205, 75) > 150, String(lum(d, 205, 75)));
  assert.ok(lum(d, 205, 50) < 100);
});
test('a pale box with dark letters turns over', () => {
  const d = scan((x, y) => (x >= 100 && x < 400 && y >= 60 && y < 260 && !(y % 20 < 8 && x % 6 < 2) ? [205, 225, 160] : null));
  assert.ok(S.darkenScan(d, W, H, all));
  assert.ok(lum(d, 250, 150) < 80, String(lum(d, 250, 150)));
});
test('around the picture the page has the same color', () => {
  const d = scan();
  assert.ok(S.darkenScan(d, W, H, [0, 30, W, H - 30]));
  assert.deepEqual([...d.slice(0, 4)], [...d.slice((H - 1) * W * 4, (H - 1) * W * 4 + 4)]);
  assert.ok(Math.abs(lum(d, 5, 5) - 24) < 3);
});
test('a photo that fills the page is not a scan and is not touched', () => {
  const d = scan((x, y) => (y < 440 ? [150 + y / 8, 180, 220] : [60 + (x * 37 + y * 17) % 120, 90, 40]));
  const before = d.slice();
  assert.equal(S.darkenScan(d, W, H, all), null);
  assert.deepEqual(d, before);
});

const OPS = { save: 1, restore: 2, transform: 3, paintImageXObject: 4, showText: 5, setTextRenderingMode: 6, constructPath: 7, endPath: 8, fill: 9, beginAnnotation: 10, endAnnotation: 11, paintInlineImageXObject: 12, paintImageMaskXObject: 13, shadingFill: 14 };
const list = (...ops) => ({ fnArray: ops.map((o) => o[0]), argsArray: ops.map((o) => o[1] || []) });
const view = [0, 0, 600, 800];
const picture = [[OPS.save], [OPS.transform, [600, 0, 0, 760, 0, 20]], [OPS.paintImageXObject, ['img_1', 600, 760]], [OPS.restore]];
test('a page is a scan when one picture covers it and nothing visible follows', () => {
  assert.deepEqual(D.scanPicture(list(...picture), OPS, view), { box: [0, 20, 600, 780], ocr: false });
  assert.equal(D.scanPicture(list(...picture, [OPS.setTextRenderingMode, [3]], [OPS.showText, [[{ unicode: 'a' }]]]), OPS, view).ocr, true);
  assert.ok(D.scanPicture(list(...picture, [OPS.beginAnnotation], [OPS.constructPath, [OPS.fill]], [OPS.endAnnotation]), OPS, view));
  assert.ok(D.scanPicture(list(...picture, [OPS.paintImageMaskXObject, [{}]]), OPS, view));
  assert.ok(D.scanPicture(list(...picture, [OPS.showText, [[{ unicode: ' ', isSpace: true }, -20]]]), OPS, view));
  assert.equal(D.scanPicture(list(...picture, [OPS.showText, [[{ unicode: 'a' }]]]), OPS, view), null);
  assert.equal(D.scanPicture(list(...picture, [OPS.constructPath, [OPS.fill]]), OPS, view), null);
  assert.equal(D.scanPicture(list([OPS.transform, [300, 0, 0, 400, 0, 0]], [OPS.paintImageXObject, ['img_1', 1, 1]]), OPS, view), null);
});
test('a low dark bar across the page stays dark, a thin line becomes light', () => {
  const d = scan((x, y) => ((y >= 200 && y < 208) || y === 250 || y === 251 ? (x > 60 && x < 540 ? [15, 15, 15] : null) : null));
  assert.ok(S.darkenScan(d, W, H, all));
  assert.ok(lum(d, 300, 204) < 60, String(lum(d, 300, 204)));
  assert.ok(lum(d, 300, 250) > 150, String(lum(d, 300, 250)));
});
