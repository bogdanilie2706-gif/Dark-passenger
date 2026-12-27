const test = require('node:test');
const assert = require('node:assert');
const { mapFnFromMapping } = require('../lib/theme.js');
const Color = require('../lib/color.js');

const L = (c) => Color.rgbToOklch(c).l;
const fn = mapFnFromMapping({ 'text|255,255,255,1': [105, 105, 104], 'text|150,150,150,1': [105, 105, 104], 'text|255,250,250,1': [20, 20, 20] }, () => null);

test('white letters on a dark ground stay near white, not a gray that just passes (nasa.gov menu)', () => {
  assert.ok(L(fn('text', { r: 255, g: 255, b: 255, a: 1 }, { bg: { r: 0, g: 0, b: 0 } })) >= 0.87);
  assert.ok(L(fn('text', { r: 255, g: 255, b: 255, a: 1 }, { bg: { r: 110, g: 0, b: 20 } })) >= 0.87);
});

test('gray letters stay gray, and dark letters on a light button stay dark', () => {
  assert.ok(L(fn('text', { r: 150, g: 150, b: 150, a: 1 }, { bg: { r: 0, g: 0, b: 0 } })) < 0.65);
  assert.ok(L(fn('text', { r: 255, g: 250, b: 250, a: 1 }, { bg: { r: 240, g: 240, b: 240 } })) < 0.4);
});

test('neutral dark letters get at most a hint of color; colored ones and grounds keep the predicted one (ziare.com, 4.49)', () => {
  const { calmGray } = require('../lib/theme.js');
  const [a, b] = calmGray('link|34,34,34,1', [0.25, 0, 0], 0, 0.04, 0.03);
  assert.ok(Math.abs(Math.hypot(a, b) - 0.015) < 1e-9);
  assert.ok(Math.abs(a / b - 4 / 3) < 1e-9); // the same hue
  assert.deepStrictEqual(calmGray('text|34,34,34,1', [0.25, 0, 0], 0, 0.003, 0.004), [0.003, 0.004]);
  assert.deepStrictEqual(calmGray('text|30,40,90,1', [0.3, 0, -0.1], 0.1, 0.04, 0.03), [0.04, 0.03]);
  assert.deepStrictEqual(calmGray('text|200,200,200,1', [0.83, 0, 0], 0, 0.04, 0.03), [0.04, 0.03]);
  assert.deepStrictEqual(calmGray('bg|34,34,34,1', [0.25, 0, 0], 0, 0.04, 0.03), [0.04, 0.03]);
});
