// Pictures that fill a PDF page (7.40): white margins inside the picture, whole-page drawings.
const test = require('node:test');
const assert = require('node:assert');
const D = require('../pdf/darken.js');

const W = 200;
const H = 160;
// A white page with a picture made by `color(x, y)` inside `frame`.
function page(frame, color) {
  const d = new Uint8ClampedArray(W * H * 4).fill(255);
  for (let y = frame[1]; y < frame[3]; y++) for (let x = frame[0]; x < frame[2]; x++) d.set(color(x, y), (y * W + x) * 4);
  return d;
}
const all = [0, 0, W, H];
const map = (x, y) => [120 + ((x * 7 + y * 13) % 90), 160, 110];
const runs = Array.from({ length: 12 }, (_, i) => [10, 10 * i, 60, 10 * i + 8]);

test('the white margins of a framed picture are cut off', () => {
  assert.deepEqual(D.framedPart(page([30, 12, 170, 150], map), W, H, all), [30, 12, 170, 150]);
});
test('a scanned page (white up to its text) stays whole', () => {
  const scan = page([30, 20, 170, 140], (x, y) => (y % 10 < 5 && x % 4 < 2 ? [20, 20, 20] : [255, 255, 255]));
  assert.deepEqual(D.framedPart(scan, W, H, all), all);
});
test('a picture that is only a part of the page keeps its box', () => {
  assert.deepEqual(D.framedPart(page([30, 12, 170, 150], map), W, H, [0, 0, W, H / 2]), [0, 0, W, H / 2]);
});
test('a light drawing under the text of the page is the page, a map or photo is not', () => {
  const flat = page([20, 20, 100, 90], () => [0, 120, 190]);
  assert.equal(D.isPageDrawing(flat, W, H, all, runs), true);
  assert.equal(D.isPageDrawing(flat, W, H, all, runs.slice(0, 3)), false);
  assert.equal(D.isPageDrawing(page([5, 5, 195, 155], map), W, H, all, runs), false);
});
