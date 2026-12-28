const test = require('node:test');
const assert = require('node:assert');
const { isMeterFill } = require('../lib/apply.js');

const rect = (left, top, width, height) => ({ left, top, width, height });
const gray = (v, a = 1) => ({ r: v, g: v, b: v, a });

test('isMeterFill: the black part of a bar on its light track (4.49)', () => {
  const track = rect(830, 575, 177, 28);
  assert.strictEqual(isMeterFill(gray(24), rect(830, 575, 156, 28), gray(245), track), true);
  assert.strictEqual(isMeterFill(gray(24), rect(830, 575, 177, 28), gray(245), track), true, 'full');
  assert.strictEqual(isMeterFill(gray(24), rect(4, 60, 8, 40), gray(245), rect(4, 0, 8, 100)), true, 'upright');
  assert.strictEqual(isMeterFill(gray(180), rect(830, 575, 156, 28), gray(245), track), false, 'a gray one is mapped like any box');
  assert.strictEqual(isMeterFill(gray(245), rect(830, 575, 156, 28), gray(24), track), false, 'light on dark');
  assert.strictEqual(isMeterFill(gray(24), rect(840, 580, 20, 18), gray(245), track), false, 'a box inside');
  assert.strictEqual(isMeterFill(gray(24), rect(0, 0, 300, 200), gray(245), rect(0, 0, 400, 200)), false, 'a panel');
  assert.strictEqual(isMeterFill(gray(24), rect(830, 575, 156, 28), null, track), false, 'no track color');
});
