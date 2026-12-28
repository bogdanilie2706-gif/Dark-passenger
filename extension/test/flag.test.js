const test = require('node:test');
const assert = require('node:assert');
const { isFlagField } = require('../lib/apply.js');

const rect = (left, top, width, height) => ({ left, top, width, height });
const star = (x, y) => ({ rect: rect(x, y, 2, 2), L: 0.9, C: 0.18 });
const blue = { l: 0.35, c: 0.18, h: 262 };

test('the blue field of an EU flag keeps its color under its stars', () => {
  const field = rect(0, 0, 30, 20);
  assert.strictEqual(isFlagField(blue, field, [star(5, 5), star(15, 3), star(20, 9)]), true);
  assert.strictEqual(isFlagField(blue, field, [star(5, 5), star(15, 3)]), false, 'too few');
  assert.strictEqual(isFlagField(blue, field, [star(35, 5), star(45, 3), star(50, 9)]), false, 'beside it');
  assert.strictEqual(isFlagField({ l: 0.2, c: 0.01, h: 0 }, field, [star(5, 5), star(15, 3), star(20, 9)]), false, 'black ink');
});

test('flagMask: the EU flag inside a logo file keeps its colors; a blue bar, a sign without stars and plain letters do not (4.204)', () => {
  const { flagMask } = require('../lib/apply.js');
  const w = 80, h = 40;
  const draw = (stars) => {
    const d = new Uint8ClampedArray(w * h * 4);
    const box = (x0, y0, bw, bh, c) => { for (let y = y0; y < y0 + bh; y++) for (let x = x0; x < x0 + bw; x++) d.set([...c, 255], (y * w + x) * 4); };
    box(5, 10, 30, 20, [0, 51, 153]);
    for (let k = 0; k < stars; k++) box(9 + k * 6, 18, 2, 2, [255, 237, 0]);
    box(45, 12, 15, 4, [88, 89, 91]);
    box(70, 10, 2, 20, [0, 51, 153]);
    return d;
  };
  const keep = flagMask(draw(4), w, h);
  assert.ok(keep);
  assert.strictEqual(keep[20 * w + 20], 1);
  assert.strictEqual(keep[18 * w + 9], 1);
  assert.strictEqual(keep[13 * w + 50], 0);
  assert.strictEqual(keep[20 * w + 70], 0);
  assert.strictEqual(flagMask(draw(0), w, h), null);
  assert.strictEqual(flagMask(draw(2), w, h), null);
});

test('isBandedField: the blue ground of a Union Jack stays blue; a logo with a white sign does not count (4.49)', () => {
  const { isBandedField } = require('../lib/apply.js');
  const disc = rect(0, 0, 28, 28);
  const white = { rect: rect(-15, 0, 58, 28.5), L: 1, C: 0, h: 0 }, red = { rect: rect(-15, 0, 58, 28.5), L: 0.52, C: 0.2, h: 23 };
  assert.strictEqual(isBandedField(blue, disc, [white, red]), true);
  assert.strictEqual(isBandedField(blue, disc, [white]), false, 'one color');
  assert.strictEqual(isBandedField(blue, disc, [{ ...white, rect: rect(5, 5, 18, 18) }, red]), false, 'a sign on it');
  assert.strictEqual(isBandedField({ l: 0.2, c: 0.01, h: 0 }, disc, [white, red]), false, 'black ink');
});
