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
