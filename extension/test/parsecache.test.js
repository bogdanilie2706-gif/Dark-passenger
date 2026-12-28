'use strict';
const test = require('node:test');
const assert = require('node:assert');
const Color = require('../lib/color.js');

test('parse: a remembered color comes back as a copy of its own (4.104)', () => {
  const a = Color.parse('rgba(1, 2, 3, 0.5)');
  a.r = 200;
  assert.deepStrictEqual(Color.parse('rgba(1, 2, 3, 0.5)'), { r: 1, g: 2, b: 3, a: 0.5 });
  assert.strictEqual(Color.parse('nonsense'), null);
  assert.strictEqual(Color.parse('nonsense'), null);
  for (let i = 0; i < 2500; i++) Color.parse(`rgb(${i % 256}, ${i >> 8}, 0)`); // more than it keeps
  assert.deepStrictEqual(Color.parse('rgb(255, 1, 0)'), { r: 255, g: 1, b: 0, a: 1 });
});
