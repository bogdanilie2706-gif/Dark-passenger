'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const A = require('../lib/apply.js');

test('waitFor: a hidden tab does not wait for its own held back timers, and runs once (libris.ro, 4.104)', async () => {
  const timers = [];
  const asked = [];
  const win = { document: { hidden: false }, setTimeout: (fn, ms) => timers.push([fn, ms]) };
  const before = globalThis.browser;
  globalThis.browser = { runtime: { sendMessage: (m) => { asked.push(m); return Promise.resolve(); } } };
  try {
    let n = 0;
    A.waitFor(win, () => { n++; }, 25);
    assert.deepEqual([timers.length, asked.length, n], [1, 0, 0], 'a visible tab uses its timer only');
    timers[0][0]();
    assert.equal(n, 1);
    win.document.hidden = true;
    A.waitFor(win, () => { n++; }, 25);
    assert.deepEqual(asked, [{ type: 'dp-wait', ms: 25 }]);
    await new Promise((r) => setImmediate(r));
    assert.equal(n, 2);
    timers[1][0]();
    assert.equal(n, 2, 'the late timer does nothing');
  } finally {
    if (before === undefined) delete globalThis.browser; else globalThis.browser = before;
  }
});
