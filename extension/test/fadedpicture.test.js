const test = require('node:test');
const assert = require('node:assert');
const { maskedAway, brightGradient, lightenInlineSvg, isPictureStrip, isCardBand, onLightCards } = require('../lib/apply.js');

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

test('lightenInlineSvg: dark letters beside a sign with white in it turn light only in a wordmark (svelte.dev, 4.49)', () => {
  const svg = "<svg viewBox='0 0 634 177'><path style='fill:#ff3e00'/><path style='fill:#fff'/><path style='fill:#4a4a55'/></svg>";
  const ground = { r: 24, g: 25, b: 34, a: 1 };
  const out = lightenInlineSvg(svg, ground, () => 'rgb(230, 230, 230)', true);
  assert.match(out, /ff3e00[\s\S]*#fff[\s\S]*rgb\(230, 230, 230\)/);
  assert.strictEqual(lightenInlineSvg(svg, ground, () => 'rgb(230, 230, 230)'), null);
});

test('layerDrawnSize: calc() widths (svelte.dev, 4.49)', () => {
  const d = require('../lib/apply.js').layerDrawnSize('calc(100% - 20px) auto', { w: 132, h: 60 }, { w: 634.6, h: 177.4, ratio: true });
  assert.strictEqual(Math.round(d.w), 112);
  assert.strictEqual(Math.round(d.h), 31);
});

test('brightGradient: two vivid colors under a white label stay (influxdata.com, 4.49)', () => {
  const white = { r: 255, g: 255, b: 255, a: 1 };
  assert.ok(brightGradient('linear-gradient(90deg, rgb(211, 9, 113) 0%, rgb(155, 42, 255) 100%)', white));
  assert.strictEqual(brightGradient('linear-gradient(90deg, rgb(120, 70, 90) 0%, rgb(155, 42, 255) 100%)', white), null, 'dull');
});

test('isPictureStrip: a low bar filled by one picture (4.49)', () => {
  const cs = { backgroundSize: 'cover', backgroundImage: 'url("https://a.example/x.png")' };
  assert.strictEqual(isPictureStrip(cs, 1280, 52, 1280), true);
  assert.strictEqual(isPictureStrip(cs, 1280, 400, 1280), false);
  assert.strictEqual(isPictureStrip(cs, 300, 52, 1280), false);
  assert.strictEqual(isPictureStrip({ ...cs, backgroundSize: 'auto' }, 1280, 52, 1280), false);
});

test('isCardBand / onLightCards: a pale band behind light cards is dimmed (data.gov, 4.211)', () => {
  const cs = { backgroundSize: 'cover', backgroundImage: 'url("https://a.example/x.jpg")' };
  assert.strictEqual(isCardBand(cs, 1280, 218, 1280), true);
  assert.strictEqual(isCardBand(cs, 1280, 400, 1280), false, 'a hero');
  assert.strictEqual(isCardBand(cs, 1280, 90, 1280), false, 'a strip');
  const band = (colors, loose) => {
    const el = {};
    const cards = colors.map((bg) => ({ bg, parentElement: el }));
    const texts = cards.map((c) => ({ nodeValue: 'Name', parentElement: { bg: 'rgba(0, 0, 0, 0)', parentElement: c } }));
    if (loose) texts.push({ nodeValue: 'Title', parentElement: el });
    let i = 0;
    el.ownerDocument = { createTreeWalker: () => ({ nextNode: () => texts[i++] || null }) };
    return { el, cards };
  };
  const win = { getComputedStyle: (e) => ({ backgroundColor: e.bg }) };
  const white = 'rgb(255, 255, 255)';
  assert.strictEqual(onLightCards(band([white, white, white]).el, win, new Map()), true);
  assert.strictEqual(onLightCards(band([white, white]).el, win, new Map()), false, 'two cards');
  assert.strictEqual(onLightCards(band([white, white, white], true).el, win, new Map()), false, 'a title on the picture');
  assert.strictEqual(onLightCards(band([white, white, 'rgb(20, 40, 90)']).el, win, new Map()), false, 'a dark card');
  const themed = band(['rgb(38, 38, 37)', 'rgb(38, 38, 37)', 'rgb(38, 38, 37)']);
  assert.strictEqual(onLightCards(themed.el, win, new Map(themed.cards.map((c) => [c, white]))), true, 'on a second pass');
});

test('isRampToPaper: a dark ground running into the light box is dropped (element.io, 4.210)', () => {
  const { isRampToPaper } = require('../lib/apply.js');
  const white = { r: 255, g: 255, b: 255, a: 1 };
  const picture = (rowColor) => {
    const d = new Uint8ClampedArray(24 * 24 * 4);
    for (let y = 0; y < 24; y++) for (let x = 0; x < 24; x++) d.set([...rowColor(y, x), 255], (y * 24 + x) * 4);
    return d;
  };
  const ramp = (y) => (y < 10 ? [16, 19, 23] : [16, 19, 23].map((v) => Math.round(v + (254 - v) * (y - 10) / 13)));
  assert.strictEqual(isRampToPaper(picture(ramp), 24, 24, white), true);
  assert.strictEqual(isRampToPaper(picture((y) => ramp(23 - y)), 24, 24, white), true, 'upwards');
  assert.strictEqual(isRampToPaper(picture(ramp), 24, 24, { r: 20, g: 20, b: 20, a: 1 }), false, 'a dark box');
  assert.strictEqual(isRampToPaper(picture((y, x) => (x === 5 ? [200, 30, 30] : ramp(y))), 24, 24, white), false, 'a photo');
  assert.strictEqual(isRampToPaper(picture((y, x) => ramp(Math.min(23, y + Math.round(3 * Math.sin(x / 8))))), 24, 24, white), true, 'a curved edge');
  assert.strictEqual(isRampToPaper(picture(() => [16, 19, 23]), 24, 24, white), false, 'no light end');
});
