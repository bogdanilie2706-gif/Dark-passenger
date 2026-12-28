'use strict';
const test = require('node:test');
const assert = require('node:assert');
const A = require('../lib/apply.js');

const pic = (fill) => `url("data:image/svg+xml,<svg xmlns=%22http://www.w3.org/2000/svg%22 viewBox=%220 0 54 21%22><path d=%22M 0 0 L 9 9 Z%22 fill=%22${fill}%22></path></svg>")`;
const box = (parentElement, filter, extra = {}) => ({ parentElement, filter, textContent: '', querySelector: () => null, getBoundingClientRect: () => ({ width: 54, height: 54 }), ...extra });
const win = { getComputedStyle: (e) => ({ filter: e.filter }) };

test('invertedLogo: a white inline logo the site turns black with a filter on a box around it (mollie.com, 4.207)', () => {
  const page = box(null, 'none');
  const wrap = box(page, 'invert(1)');
  const el = box(box(wrap, 'none'), 'none');
  assert.strictEqual(A.invertedLogo(el, win, pic('rgb(255,255,255)')), wrap);
  assert.strictEqual(A.invertedLogo(el, win, pic('rgb(20,20,20)')), null, 'a dark one is light already');
  assert.strictEqual(A.invertedLogo(box(box(page, 'invert(0)'), 'none'), win, pic('rgb(255,255,255)')), null);
  assert.strictEqual(A.invertedLogo(box(box(page, 'invert(1)', { textContent: 'Menu' }), 'none'), win, pic('rgb(255,255,255)')), null, 'texts inside');
  assert.strictEqual(A.invertedLogo(box(box(page, 'invert(1)', { getBoundingClientRect: () => ({ width: 1200, height: 600 }) }), 'none'), win, pic('rgb(255,255,255)')), null, 'a big box');
});
