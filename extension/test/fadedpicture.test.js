const test = require('node:test');
const assert = require('node:assert');
const { maskedAway, brightGradient, lightenInlineSvg } = require('../lib/apply.js');

const box = { left: 0, right: 1280, top: 0, bottom: 800 };
const title = { left: 72, right: 655, top: 232, bottom: 432 };

test('maskedAway: the picture fades out under the text (fly.io, 4.49)', () => {
  const fly = 'radial-gradient(14% 20% at 100% 0px, rgba(0, 0, 0, 0) 88%, rgb(0, 0, 0)), linear-gradient(to left, rgb(0, 0, 0) min(48%, 616px), rgba(0, 0, 0, 0) min(100%, 1280px)), linear-gradient(rgba(0, 0, 0, 0), rgb(0, 0, 0) 14%)';
  assert.strictEqual(maskedAway({ maskImage: fly, maskComposite: 'intersect' }, box, title), true);
  assert.strictEqual(maskedAway({ maskImage: fly, maskComposite: 'add' }, box, title), false, 'layers that add up are not read');
  const bottom = 'linear-gradient(rgb(0, 0, 0) 80%, rgba(0, 0, 0, 0))';
  assert.strictEqual(maskedAway({ maskImage: bottom, maskComposite: 'add' }, box, title), false, 'only its lower edge fades');
  assert.strictEqual(maskedAway({ maskImage: bottom }, box, { ...title, top: 740, bottom: 780 }), true);
  assert.strictEqual(maskedAway({ maskImage: 'none' }, box, title), false);
  assert.strictEqual(maskedAway({ maskImage: 'url("shape.svg")' }, box, title), false);
});

test('brightGradient: a button between two bright colors keeps its dark label (pnpm.io, 4.49)', () => {
  const ink = { r: 17, g: 17, b: 20, a: 1 };
  assert.ok(brightGradient('linear-gradient(135deg, rgb(246, 146, 32), rgb(249, 173, 0))', ink));
  assert.strictEqual(brightGradient('linear-gradient(135deg, rgb(246, 146, 32), rgb(90, 40, 0))', ink), null);
  assert.strictEqual(brightGradient('linear-gradient(rgb(250, 250, 250), rgb(230, 230, 230))', ink), null, 'gray');
  assert.strictEqual(brightGradient('linear-gradient(rgb(246, 146, 32), rgba(249, 173, 0, 0))', ink), null, 'fades out');
});

test('lightenInlineSvg: fill="000000" is not a color, so the sign is black (playwright.dev, 4.49)', () => {
  const out = lightenInlineSvg("<svg viewBox='0 0 71 55' fill='000000'><path d='M0 0h9'/></svg>", { r: 24, g: 26, b: 28, a: 1 }, () => 'rgb(230, 230, 230)');
  assert.match(out, /fill="rgb\(230, 230, 230\)"/);
});
