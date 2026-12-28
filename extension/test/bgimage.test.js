const test = require('node:test');
const assert = require('node:assert');
const A = require('../lib/apply.js');
const { shouldDropBgImage, gradientAt } = A;

const base = { isRoot: false, repeat: 'repeat', size: 'auto', hasText: false, width: 300, height: 150, vw: 1280 };

test('Moodle course card image (no text of its own, default repeat) is kept', () => {
  assert.strictEqual(shouldDropBgImage({ ...base }), false);
});

test('Moodle course card pattern sized cover is kept even with text', () => {
  assert.strictEqual(shouldDropBgImage({ ...base, size: 'cover', hasText: true, width: 900 }), false);
});

test('contain-sized banner is kept', () => {
  assert.strictEqual(shouldDropBgImage({ ...base, size: 'contain', hasText: true }), false);
});

test('big repeating texture behind text is dropped', () => {
  assert.strictEqual(shouldDropBgImage({ ...base, hasText: true }), true);
});

test('small icon sprite with text (default repeat) is kept', () => {
  assert.strictEqual(shouldDropBgImage({ ...base, hasText: true, width: 20, height: 20 }), false);
});

test('wide no-repeat box behind text is dropped', () => {
  assert.strictEqual(shouldDropBgImage({ ...base, repeat: 'no-repeat', hasText: true, width: 700, height: 40 }), true);
});

test('html/body background image is always dropped', () => {
  assert.strictEqual(shouldDropBgImage({ ...base, isRoot: true, size: 'cover' }), true);
});

test('an illustration drawn at an explicit size well under its wide text box is kept (data.gov hero, 4.59)', () => {
  const hero = { isRoot: false, repeat: 'no-repeat', hasText: true, width: 1280, height: 400, vw: 1280 };
  assert.strictEqual(shouldDropBgImage({ ...hero, size: '35% auto' }), false);
  assert.strictEqual(shouldDropBgImage({ ...hero, size: '420px 300px' }), false);
  // full-width or natural-size images behind the text still go
  assert.strictEqual(shouldDropBgImage({ ...hero, size: '100% auto' }), true);
  assert.strictEqual(shouldDropBgImage({ ...hero, size: 'auto' }), true);
  assert.strictEqual(shouldDropBgImage({ ...hero, size: '1200px auto' }), true);
});

// 4.84: near-white flat texture pictures behind text are dropped.
const { isLightTexturePixels } = require('../lib/apply.js');
function px(n, f) {
  const d = new Uint8ClampedArray(n * 4);
  for (let i = 0; i < n; i++) { const [r, g, b, a] = f(i); d.set([r, g, b, a], i * 4); }
  return d;
}

test('near-white flat texture (investopedia sidebar) is a light texture', () => {
  assert.strictEqual(isLightTexturePixels(px(576, (i) => [240 + (i % 9), 242 + (i % 7), 250, 255])), true);
});

test('a bright sky photo with darker parts is not a light texture', () => {
  assert.strictEqual(isLightTexturePixels(px(576, (i) => (i % 10 === 0 ? [60, 80, 90, 255] : [235, 240, 248, 255]))), false);
});

test('a mid-tone photo is not a light texture', () => {
  assert.strictEqual(isLightTexturePixels(px(576, () => [150, 160, 170, 255])), false);
});

test('a see-through picture is not a texture', () => {
  assert.strictEqual(isLightTexturePixels(px(576, () => [250, 250, 250, 120])), false);
});

test('textureCrop: the shown part of a sprite without its edges (4.103, itu.int)', () => {
  const { textureCrop } = require('../lib/apply.js');
  assert.deepStrictEqual(textureCrop({ x: 0, y: 0, w: 940, h: 370 }), { x: 12, y: 12, w: 916, h: 346 });
  assert.deepStrictEqual(textureCrop({ x: 10, y: 5, w: 40, h: 20 }), { x: 15, y: 10, w: 30, h: 10 });
  assert.strictEqual(textureCrop(null), null);
});

test('a drawing on a light ground: light fills go dark, the drawing stays (4.149, careers.ibm.com)', () => {
  const { isLightGroundPixels, darkenSvgGround } = require('../lib/apply.js');
  const banner = px(576, (i) => (i % 5 === 0 ? [15, 98, 254, 255] : [229, 246, 255, 255]));
  assert.strictEqual(isLightTexturePixels(banner), false);
  assert.strictEqual(isLightGroundPixels(banner), true);
  assert.strictEqual(isLightGroundPixels(px(576, (i) => (i % 2 ? [15, 98, 254, 255] : [229, 246, 255, 255]))), false, 'half dark');
  assert.strictEqual(isLightGroundPixels(px(576, () => [229, 246, 255, 100])), false, 'see-through');
  const out = darkenSvgGround('<path fill="#E5F6FF"/><path style="fill:white" stroke="#0F62FE"/><path fill="#123456"/><g fill="none"/>', () => 'rgb(0, 32, 61)');
  assert.strictEqual(out, '<path fill="rgb(0, 32, 61)"/><path style="fill:rgb(0, 32, 61)" stroke="#0F62FE"/><path fill="#123456"/><g fill="none"/>');
});

test('an SVG ground of middle tones under dark text gets dark in all its fills, hue kept (manchester.ac.uk)', () => {
  const { isLightGroundPixels, darkenSvgGround } = require('../lib/apply.js');
  const Color = require('../lib/color.js');
  const px = [[214, 142, 209], [110, 208, 152], [244, 239, 233], [60, 184, 97]].flatMap((c) => [...c, 255]);
  assert.strictEqual(isLightGroundPixels(px), false);
  assert.strictEqual(isLightGroundPixels(px, 0.6, 0.85), true);
  const src = '<stop stop-color="#6ED098"/><stop stop-color="#F4EFE9"/><path fill="#1C1C50"/>';
  const same = (css) => css;
  const out = darkenSvgGround(src, same, true);
  const got = [...out.matchAll(/rgb\([^)]*\)/g)].map((m) => Color.parse(m[0]));
  assert.strictEqual(got.length, 2);
  for (const c of got) assert.ok(Color.contrast({ r: 227, g: 230, b: 233, a: 1 }, c) >= 7, JSON.stringify(c));
  assert.ok(got[0].g > got[0].r, 'still green');
  assert.ok(out.includes('#1C1C50'), 'dark drawing kept');
  assert.ok(darkenSvgGround(src, same).includes('#6ED098'), 'light-ground rule unchanged');
});

test('the sideways-repeated light skin of a button with a dark label is dropped (manchester.ac.uk Search)', () => {
  const b = { isRoot: false, repeat: 'repeat-x', size: 'auto', hasText: true, width: 126, height: 46, vw: 1280, darkButton: true };
  assert.strictEqual(shouldDropBgImage(b), true);
  assert.strictEqual(shouldDropBgImage({ ...b, darkButton: false }), false);
  assert.strictEqual(shouldDropBgImage({ ...b, repeat: 'repeat' }), false);
  assert.strictEqual(shouldDropBgImage({ ...b, width: 24 }), false);
});

test('lightTextIn: the heading decides, by its color before we wrote ours (zotero.org hero)', () => {
  const { lightTextIn } = require('../lib/apply.js');
  const text = [{ nodeType: 3, textContent: 'Admitere' }];
  const h = { color: 'rgb(255, 255, 255)', childNodes: text };
  const box = (...all) => ({ color: 'rgb(0, 0, 0)', querySelectorAll: () => all });
  const win = { getComputedStyle: (e) => ({ color: e.color }) };
  assert.strictEqual(lightTextIn(box(h), win), true);
  assert.strictEqual(lightTextIn(box(h), win, new Map([[h, 'rgb(20, 20, 20)']])), false);
  assert.strictEqual(lightTextIn(box(), win), false);
  // A black <p> that only wraps the white title says nothing (ucv.ro, 4.199).
  assert.strictEqual(lightTextIn(box({ color: 'rgb(0, 0, 0)', childNodes: [h] }, h), win), true);
  assert.strictEqual(lightTextIn(box({ color: 'rgb(0, 0, 0)', childNodes: text }, h), win), false);
});

test('gradientAt: a see-through gradient at the height of the text (4.166, polimi.it)', () => {
  const box = { left: 0, top: 35, right: 1279, bottom: 715 };
  const at = (img, top, bottom, left = 82, right = 658) => { const c = gradientAt(img, box, { left, right, top, bottom }); return c && { r: Math.round(c.r), a: Math.round(c.a * 100) / 100 }; };
  const fade = 'linear-gradient(to top, rgb(255, 255, 255) 2.74%, rgba(255, 255, 255, 0) 60.44%)';
  assert.deepStrictEqual(at(fade, 485, 702), { r: 255, a: 0.74 }); // the headline, in the strong part
  assert.strictEqual(at(fade, 60, 120).a, 0); // a text at the top lies on the clear photo
  assert.strictEqual(at('linear-gradient(90deg, rgba(255, 255, 255, 0.95), rgba(255, 255, 255, 0.7) 30%)', 58, 103, 1000, 1100).a, 0.7);
  assert.deepStrictEqual(at('linear-gradient(rgb(0, 0, 0), rgb(100, 100, 100), rgb(200, 200, 200))', 375, 375), { r: 100, a: 1 }); // stops without a place, downwards
  // Slanted (uipath.com's hero, 4.49): strong at the left, clear at the right.
  const slant = 'linear-gradient(100deg, rgba(255, 240, 220, 0.95) 0%, rgba(255, 240, 220, 0.55) 48%, rgba(255, 240, 220, 0) 70%)';
  assert.ok(at(slant, 300, 400, 80, 500).a > 0.7 && at(slant, 300, 400, 1000, 1200).a === 0);
  assert.strictEqual(at('linear-gradient(to top right, rgb(0, 0, 0), rgb(255, 255, 255))', 60, 120), null);
  assert.strictEqual(at('radial-gradient(rgb(0, 0, 0), rgb(255, 255, 255))', 60, 120), null);
});

test('strips: a gradient drawn as a thin repeated picture is mapped, a dark one stays (4.169, edecon.ro)', () => {
  assert.strictEqual(A.mayBeStrip('repeat', 186, 28), true);
  assert.strictEqual(A.mayBeStrip('repeat-x', 186, 28), true);
  assert.strictEqual(A.mayBeStrip('no-repeat', 186, 28), false);
  assert.strictEqual(A.mayBeStrip('repeat', 186, 4), false);
  const map = () => 'rgb(20, 21, 22)';
  const light = Uint8ClampedArray.from([255, 255, 255, 255, 242, 242, 242, 255, 200, 200, 200, 0]);
  assert.strictEqual(A.darkenStripPixels(light, map), true);
  assert.deepStrictEqual(Array.from(light), [20, 21, 22, 255, 20, 21, 22, 255, 200, 200, 200, 0]);
  const dark = Uint8ClampedArray.from([30, 60, 30, 255, 40, 80, 40, 255]);
  assert.strictEqual(A.darkenStripPixels(dark, map), false);
  assert.deepStrictEqual(Array.from(dark), [30, 60, 30, 255, 40, 80, 40, 255]);
});

test('weakestStop: a radial veil is at least as strong as its weakest color (4.170, uffizi.it)', () => {
  const f = A.weakestStop;
  assert.strictEqual(f('radial-gradient(rgb(255, 255, 255), rgba(255, 255, 255, 0.6))').a, 0.6);
  assert.strictEqual(f('linear-gradient(35deg, rgb(255, 255, 255), rgba(255, 255, 255, 0))').a, 0); // clear at one end
  assert.strictEqual(f('radial-gradient(rgb(255, 255, 255), rgb(0, 0, 0))'), null); // light and dark
  assert.strictEqual(f('radial-gradient(rgb(255, 255, 255), rgb(250, 250, 250)), url("a.jpg")'), null);
  assert.strictEqual(f('none'), null);
});

test('isPlatePixels: a pale gray bar without letters; ink, colors or holes make it something else (4.175, edecon.ro)', () => {
  const px = (n, f) => { const d = new Uint8ClampedArray(n * 4); for (let i = 0; i < n; i++) d.set(f(i), i * 4); return d; };
  assert.strictEqual(A.isPlatePixels(px(100, (i) => [220 + i % 30, 220 + i % 30, 222 + i % 30, 255]), 10), true);
  assert.strictEqual(A.isPlatePixels(px(100, (i) => (i % 20 ? [240, 240, 240, 255] : [40, 40, 40, 255])), 10), false);
  assert.strictEqual(A.isPlatePixels(px(100, () => [250, 240, 190, 255]), 10), false);
  assert.strictEqual(A.isPlatePixels(px(100, (i) => [240, 240, 240, i % 2 ? 255 : 0]), 10), false);
  assert.strictEqual(A.isPlatePixels(px(100, (i) => [240, 240, 240, i < 50 ? 255 : 0]), 10), true); // the end of a box, see-through below
  const d = px(1, () => [235, 235, 235, 255]);
  A.darkenPlatePixels(d, { r: 29, g: 32, b: 38 });
  assert.deepStrictEqual(Array.from(d), [36, 39, 45, 255]);
  const cs = (backgroundRepeat, backgroundPosition, backgroundSize = 'auto') => ({ backgroundRepeat, backgroundPosition, backgroundSize });
  assert.strictEqual(A.mayBePlainStrip(cs('no-repeat', '-6px -285px'), 203, 16), true);
  assert.strictEqual(A.mayBePlainStrip(cs('no-repeat', '-6px -285px'), 24, 24), false);
  assert.strictEqual(A.mayBePlainStrip(cs('repeat-y', '0px 0px'), 193, 586), true);
  assert.strictEqual(A.mayBePlainStrip(cs('repeat', '0px 0px', 'cover'), 900, 500), false);
  assert.strictEqual(A.mayBePlainStrip(cs('no-repeat', '50% 50%'), 900, 500), false);
});

test('isFlake: small white dots that move are snow and stay white (4.200, nemira.ro)', () => {
  const { isFlake } = require('../lib/apply.js');
  const cs = { width: '7.28px', height: '7.28px', position: 'absolute', animationName: 'fall', borderTopLeftRadius: '50%' };
  const white = { r: 255, g: 255, b: 255, a: 1 };
  assert.ok(isFlake(cs, white));
  assert.ok(!isFlake({ ...cs, animationName: 'none' }, white)); // the inside of a radio button
  assert.ok(!isFlake({ ...cs, position: 'static' }, white));
  assert.ok(!isFlake({ ...cs, width: '60px', height: '60px' }, white));
  assert.ok(!isFlake({ ...cs, borderTopLeftRadius: '0px' }, white));
  assert.ok(!isFlake(cs, { r: 0, g: 80, b: 200, a: 1 }));
});

test('veilAt: round and stacked veils are measured under the text (4.201, salrom.ro)', () => {
  const { veilAt, radialAt } = require('../lib/apply.js');
  const b = { left: 0, top: 0, right: 1000, bottom: 500 };
  const at = (x, y) => ({ left: x - 10, right: x + 10, top: y - 5, bottom: y + 5 });
  const round = 'radial-gradient(80% 100% at 0px 100%, rgba(255, 255, 255, 1) 0%, rgba(255, 255, 255, 0) 100%)';
  assert.ok(radialAt(round, b, at(10, 495)).a > 0.95);
  assert.ok(Math.abs(radialAt(round, b, at(400, 500)).a - 0.5) < 0.01);
  assert.strictEqual(radialAt(round, b, at(990, 10)).a, 0);
  assert.strictEqual(radialAt('radial-gradient(circle farthest-side at 50% 50%, red, blue)', b, at(10, 10)), null);
  const straight = 'linear-gradient(rgba(255, 255, 255, 0.5), rgba(255, 255, 255, 0.5))';
  assert.ok(Math.abs(veilAt(round + ', ' + straight, b, at(400, 500)).a - 0.75) < 0.01); // both together
  assert.ok(Math.abs(veilAt(straight, b, at(400, 500)).a - 0.5) < 0.01);
  assert.strictEqual(veilAt('url("a.png")', b, at(1, 1)), null);
});

test('darkWatermark: a pale drawing gets faint dark shades; one with ink or color of its own is not a watermark (lichess.org)', () => {
  const { darkWatermark } = require('../lib/apply.js');
  const url = (svg) => `url("data:image/svg+xml,${encodeURIComponent(svg)}")`;
  const out = decodeURIComponent(darkWatermark(url("<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 50 50'><path fill='#dadada' stroke='#dadada' d='M0 0h9v9z'/></svg>")));
  assert.ok(!/#dadada/.test(out) && (out.match(/rgb\((\d+), \1, \1\)/g) || []).length === 2, out);
  assert.strictEqual(darkWatermark(url("<svg xmlns='http://www.w3.org/2000/svg'><path fill='#dadada' d='M0 0'/><path fill='#123456' d='M0 0'/></svg>")), null);
  assert.strictEqual(darkWatermark(url("<svg xmlns='http://www.w3.org/2000/svg'><path d='M0 0'/></svg>")), null);
  assert.strictEqual(darkWatermark('url("https://x.org/a.svg")'), null);
});

test('coloredStrip: the mean color of a green header strip; null for a pale, a gray or a partly light one (infoarena.ro)', () => {
  const { coloredStrip } = require('../lib/apply.js');
  const px = (...cs) => new Uint8ClampedArray(cs.flatMap((c) => [...c, 255]));
  const base = { r: 20, g: 20, b: 20 };
  const tail = px(...Array(9).fill([100, 160, 10]), [255, 255, 255]);
  assert.strictEqual(coloredStrip(tail, base), 'rgb(100, 160, 10)');
  assert.deepStrictEqual([...tail.slice(-4)], [20, 20, 20, 255]);
  assert.strictEqual(coloredStrip(px([110, 170, 10], [90, 150, 10])), 'rgb(100, 160, 10)');
  assert.strictEqual(coloredStrip(px([240, 245, 240], [230, 240, 230])), null);
  assert.strictEqual(coloredStrip(px([90, 90, 90], [70, 70, 70])), null);
  assert.strictEqual(coloredStrip(px([110, 170, 10], [250, 255, 240]), base), null);
});

test('isLightShapePixels: a pale see-through shape on nothing; not a photo cut-out, a few specks or a dark shape (4.49, visitcluj.ro)', () => {
  const { isLightShapePixels } = require('../lib/apply.js');
  const px = (f) => new Uint8ClampedArray(Array.from({ length: 400 }, (_, i) => f(i)).flat());
  assert.strictEqual(isLightShapePixels(px((i) => (i < 240 ? [230, 242, 242, 171] : [0, 0, 0, 0]))), true);
  assert.strictEqual(isLightShapePixels(px((i) => (i < 40 ? [230, 242, 242, 171] : [0, 0, 0, 0]))), false);
  assert.strictEqual(isLightShapePixels(px((i) => (i < 240 ? [i, 200, 200, 255] : [0, 0, 0, 0]))), false);
  assert.strictEqual(isLightShapePixels(px((i) => (i < 240 ? [20, 40, 90, 255] : [0, 0, 0, 0]))), false);
});

test('darkenPaperPixels: the white of a drawing on paper gets dark, its colors stay; a photo is left alone (4.49, Spark)', () => {
  const make = (f) => { const d = new Uint8ClampedArray(400); for (let i = 0; i < 100; i++) d.set([...f(i), 255], i * 4); return d; };
  const base = { r: 20, g: 24, b: 30 };
  const waves = make((i) => (i < 60 ? [255, 255, 255] : [60, 140, 220]));
  assert.strictEqual(A.darkenPaperPixels(waves, base), true);
  assert.deepStrictEqual(Array.from(waves.slice(0, 3)), [20, 24, 30]);
  assert.ok(waves[242] > 140 && waves[240] < 30, 'still blue');
  const photo = make((i) => (i < 60 ? [255, 255, 255] : [90, 85, 80]));
  assert.strictEqual(A.darkenPaperPixels(photo, base), false);
  assert.strictEqual(photo[0], 255);
});

test('isPseudoBackdrop: only a big layer under the texts (4.49, TensorFlow)', () => {
  const ps = { position: 'absolute', zIndex: '-1', width: '1440px', height: '904px' };
  assert.strictEqual(A.isPseudoBackdrop(ps), true);
  assert.strictEqual(A.isPseudoBackdrop({ ...ps, position: 'fixed' }), true); // helm.sh
  assert.strictEqual(A.isPseudoBackdrop({ ...ps, zIndex: 'auto' }), false);
  assert.strictEqual(A.isPseudoBackdrop({ ...ps, width: '24px' }), false);
});

test('onDarkGround: a vivid bar of middle lightness counts only when asked for (4.49, Solr)', () => {
  const doc = { body: {}, documentElement: {} };
  const ground = (css) => {
    const bar = {};
    const el = { parentElement: bar, parentNode: bar, ownerDocument: doc };
    return [false, true].map((v) => A.onDarkGround({ origBgCss: new Map([[bar, css]]) }, null, el, v));
  };
  assert.deepStrictEqual(ground('rgb(217, 65, 30)'), [false, true]);
  assert.deepStrictEqual(ground('rgb(20, 20, 30)'), [true, true]);
  assert.deepStrictEqual(ground('rgb(150, 150, 150)'), [false, false]);
});

test('isDivider: a wide low empty shape, not an icon or a whole section (4.49, Cassandra)', () => {
  const ps = { position: 'absolute', width: '1152px', height: '75px' };
  assert.strictEqual(A.isDivider(ps, '""'), true);
  assert.strictEqual(A.isDivider({ ...ps, width: '20px' }, '""'), false);
  assert.strictEqual(A.isDivider({ ...ps, height: '552px' }, '""'), false);
  assert.strictEqual(A.isDivider(ps, '"x"'), false);
});

test('headerPicture: a blue one stays, a light one gets dark paper and keeps its colors, half a photo is dropped (4.49)', () => {
  const make = (f) => { const d = new Uint8ClampedArray(400); for (let i = 0; i < 100; i++) d.set(f(i), i * 4); return d; };
  const base = { r: 20, g: 24, b: 30 };
  const blue = make(() => [40, 110, 200, 255]);
  assert.match(A.headerPicture(blue, base), /40, 110, 200/);
  assert.deepStrictEqual(Array.from(blue.slice(0, 3)), [40, 110, 200]);
  const lyx = make((i) => (i < 80 ? [255, 255, 255, 255] : i < 90 ? [220, 30, 30, 255] : [0, 0, 0, 255]));
  assert.ok(A.headerPicture(lyx, base));
  assert.deepStrictEqual(Array.from(lyx.slice(0, 3)), [20, 24, 30]);
  assert.ok(lyx[320] > 200 && lyx[321] < 80, 'red stays red');
  assert.ok(lyx[380] > 200, 'black letters turn light');
  assert.strictEqual(A.headerPicture(make((i) => (i < 45 ? [250, 250, 250, 255] : [60, 60, 60, 255])), base), null);
  const cs = { backgroundSize: 'auto', backgroundPosition: '50% 0%' };
  assert.strictEqual(A.isHeaderPicture(cs, 0, 816, 100, 59), true);
  assert.strictEqual(A.isHeaderPicture(cs, 0, 1280, 1953, 59), false);
  assert.strictEqual(A.isHeaderPicture(cs, 0, 816, 100, 900), false);
});

test('darkPatternLayers: an inline pattern on a white sheet goes dark under the gradients (4.49, exercism.org)', () => {
  const { darkPatternLayers } = require('../lib/apply.js');
  const url = (svg) => 'url("data:image/svg+xml;base64,' + Buffer.from(svg).toString('base64') + '")';
  const sheet = "<svg xmlns='x'><rect width='100%' height='100%' fill='hsla(0,0%,100%,1)'/><path d='M0 0' stroke='hsla(259, 0%, 90%, 1)' fill='none'/></svg>";
  const value = 'linear-gradient(red, blue), ' + url(sheet) + ', none';
  const out = darkPatternLayers(value, () => 'rgb(10, 11, 12)');
  assert.ok(out.startsWith('linear-gradient(red, blue), url(') && out.endsWith(', none'));
  const svg = decodeURIComponent(out);
  assert.ok(svg.includes('rgb(10, 11, 12)') && !svg.includes('hsla(') && svg.includes("fill='none'"), svg);
  const loose = url("<svg><path d='M0 0' fill='#ffffff'/></svg>");
  assert.strictEqual(darkPatternLayers(loose, () => 'red'), loose, 'no sheet: a drawing, left alone');
});

test('isMarkerStroke: a wide light stroke behind a word is paper, thin or dark lines are not (4.49, exercism.org)', () => {
  const { isMarkerStroke } = require('../lib/apply.js');
  const svg = { position: 'absolute', pointerEvents: 'none' };
  const pen = { fill: 'none', stroke: 'rgb(255, 241, 118)', strokeWidth: '63.65px' };
  assert.strictEqual(isMarkerStroke(pen, svg), true);
  assert.strictEqual(isMarkerStroke({ ...pen, strokeWidth: '4px' }, svg), false);
  assert.strictEqual(isMarkerStroke({ ...pen, stroke: 'rgb(63, 58, 90)' }, svg), false);
  assert.strictEqual(isMarkerStroke(pen, { position: 'static', pointerEvents: 'auto' }), false);
});

test('swapWavePixels: a wave in the color of the section beside it follows that section (4.49, glovoapp.com)', () => {
  const { swapWavePixels } = require('../lib/apply.js');
  const swaps = [{ from: { r: 255, g: 194, b: 68 }, to: { r: 112, g: 78, b: 0 } }, { from: { r: 255, g: 255, b: 255 }, to: { r: 28, g: 28, b: 29 } }];
  const wave = Uint8ClampedArray.from([255, 194, 68, 255, 254, 193, 67, 255, 255, 194, 68, 120, 0, 0, 0, 0]);
  assert.strictEqual(swapWavePixels(wave, swaps), true);
  assert.deepStrictEqual(Array.from(wave.slice(0, 12)), [112, 78, 0, 255, 112, 78, 0, 255, 112, 78, 0, 120]);
  assert.strictEqual(swapWavePixels(Uint8ClampedArray.from([255, 194, 68, 255, 10, 90, 200, 255, 0, 0, 0, 0]), swaps), false, 'a drawing');
  assert.strictEqual(swapWavePixels(Uint8ClampedArray.from([255, 194, 68, 255, 255, 194, 68, 255]), swaps), false, 'no wave: full');
});

test('endsInColor: a logo picture that runs into its bar (4.49)', () => {
  const w = 130, h = 10;
  const d = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) d.set([58, 51, 44, 255], i * 4);
  d.set([240, 180, 40, 255], (3 * w + 40) * 4); // the letters
  assert.strictEqual(A.endsInColor(d, w, h, { r: 57, g: 50, b: 43, a: 1 }), true);
  assert.strictEqual(A.endsInColor(d, w, h, { r: 20, g: 20, b: 20, a: 1 }), false);
  assert.strictEqual(A.endsInColor(d, w, h, { r: 57, g: 50, b: 43, a: 0 }), false);
});

test('isUnderTitle: a canvas over a hero picture stays, the title on that picture is dark (4.209, hackerrank.com)', () => {
  const box = (left, top, width, height) => ({ left, top, width, height, right: left + width, bottom: top + height });
  const root = { contains: () => true };
  const node = (r, over) => ({ getBoundingClientRect: () => r, parentElement: root, contains: () => false, compareDocumentPosition: () => 4, ...over });
  const win = { innerWidth: 1280, getComputedStyle: () => ({ backgroundColor: 'rgba(0, 0, 0, 0)', backgroundImage: 'none' }) };
  const h1 = node(box(280, 250, 720, 90));
  const canvas = node(box(0, 0, 1280, 1051));
  const doc = (media) => ({ querySelector: () => h1, querySelectorAll: () => media });
  const under = (media) => A.isUnderTitle(doc(media), win, canvas, canvas.getBoundingClientRect());
  assert.strictEqual(under([]), true);
  assert.strictEqual(under([node(box(80, 20, 160, 30))]), true, 'a logo elsewhere');
  assert.strictEqual(under([node(box(208, 230, 865, 454))]), true, 'a frame of corner marks around the title');
  assert.strictEqual(under([node(box(0, 0, 1280, 1051))]), false);
});

test('onLightPhoto: a logo on the photo of the dark texts, unless its bar has a color (4.209)', () => {
  const box = (left, top, width, height) => ({ left, top, width, height, right: left + width, bottom: top + height });
  const root = { contains: () => true };
  const photo = { isConnected: true, getBoundingClientRect: () => box(0, 0, 1280, 1051), compareDocumentPosition: () => 4 };
  const bar = { bg: 'rgba(0, 0, 0, 0)', contains: () => false, parentElement: root };
  const logo = (y) => ({ getBoundingClientRect: () => box(80, y, 160, 30), parentElement: bar });
  const win = { getComputedStyle: (e) => ({ backgroundColor: e.bg }) };
  const st = { darkTextOn: new Set([photo]) };
  assert.strictEqual(A.onLightPhoto(st, win, logo(20)), true);
  assert.strictEqual(A.onLightPhoto(st, win, logo(1400)), false);
  bar.bg = 'rgb(255, 255, 255)';
  assert.strictEqual(A.onLightPhoto(st, win, logo(20)), false);
  assert.strictEqual(A.onLightPhoto({ darkTextOn: new Set() }, win, logo(20)), false);
});

test('addsCanvas: a canvas that comes in late, alone or in a box (4.209)', () => {
  const el = (localName, inside) => ({ nodeType: 1, localName, firstElementChild: inside ? {} : null, querySelector: () => (inside === 'canvas' ? {} : null) });
  assert.strictEqual(A.addsCanvas({ addedNodes: [{ nodeType: 3 }, el('canvas')] }), true);
  assert.strictEqual(A.addsCanvas({ addedNodes: [el('div', 'canvas')] }), true);
  assert.strictEqual(A.addsCanvas({ addedNodes: [el('div', 'p'), el('p')] }), false);
  assert.strictEqual(A.addsCanvas({}), false);
});

test('darkPatternLayers: a white first shape in numbers is a sheet too, the one of a clipPath is not (4.49, cypress.io)', () => {
  const { darkPatternLayers } = require('../lib/apply.js');
  const svg = (s) => `url("data:image/svg+xml,${encodeURIComponent(`<svg width='384' height='236' viewBox='0 0 384 236' xmlns='http://www.w3.org/2000/svg'>${s}</svg>`)}")`;
  const wave = "<g style='mix-blend-mode:multiply'><path d='M0 0h9' fill='#69D3A7'/></g>";
  const clip = "<clipPath id='c'><rect width='384' height='236' fill='white'/></clipPath>";
  const out = decodeURIComponent(darkPatternLayers(svg("<rect x='0' y='0' width='384' height='236' fill='white' />" + wave + clip), () => 'rgb(10, 11, 12)'));
  assert.match(out, /height='236' fill='rgb\(10, 11, 12\)'/);
  assert.match(out, /opacity:0\.35/);
  assert.match(out, /<clipPath id='c'><rect width='384' height='236' fill='white'/);
  for (const s of [wave + clip, wave + "<rect width='384' height='236' fill='white'/>", "<rect width='38' height='23' fill='white'/>" + wave]) assert.strictEqual(darkPatternLayers(svg(s), () => 'red'), svg(s));
});

test('darkPatternLayers: paper in the root style of an inline SVG follows the box (nixos.org, 4.210)', () => {
  const { darkPatternLayers } = require('../lib/apply.js');
  const svg = (style) => 'url("data:image/svg+xml;base64,' + Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" style="' + style + '" viewBox="0 0 9 9"><path d="M0 0L9 9" style="stroke:#fff"/></svg>').toString('base64') + '")';
  const out = decodeURIComponent(darkPatternLayers(svg('background-color:#3b5487;opacity:.3'), () => 'rgb(25, 48, 95)'));
  assert.match(out, /background-color:rgb\(25, 48, 95\);opacity:\.3/);
  assert.match(out, /stroke:#fff/, 'the lines stay');
  const none = svg('opacity:.3');
  assert.strictEqual(darkPatternLayers(none, () => 'red'), none);
});
