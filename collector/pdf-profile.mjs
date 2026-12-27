// Where does darkening a PDF page spend its time? Times the functions of pdf/darken.js in the viewer's worker.
// Usage: node pdf-profile.mjs <id>:<page>... [--ext dir] [--rounds 3] [--top 12] [--hash] [--out dir]
//   <id>: a PDF of out/pdfs-review (or /owner/... or a file of out/pdfs). --hash: also a hash of the dark pixels,
//   --out: also save the dark page as <id>-<page>.png.
//   to see whether two versions draw the same page. Times are inclusive (a function holds the ones it calls).
import { readFile, writeFile, rm } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { findFirefox } from './browsers.js';
import * as viewer from './pdf-check.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const opt = (name, def) => { const i = args.indexOf(name); return i < 0 ? def : args.splice(i, 2)[1]; };
const ext = path.resolve(opt('--ext', path.join(here, '..', 'extension')));
const rounds = Number(opt('--rounds', 3));
const out = opt('--out', '');
const top = Number(opt('--top', 12));
const hi = args.indexOf('--hash');
const hash = hi >= 0 && !!args.splice(hi, 1);
if (!args.length) throw new Error('Usage: node pdf-profile.mjs <id>:<page>...');

const dir = await viewer.testCopy(ext);
const file = path.join(dir, 'pdf', 'darken.js');
let src = await readFile(file, 'utf8');
// Small per-pixel helpers would mostly measure the clock.
const SKIP = /^(rgbToOklab|oklabToLinear|mapColor|mapFill|mixPixel|isOutline|isOtherColor|unmix|readMix|isStroke|boxOf|paperTone)$/;
src = src.replace(/^ {2}function (\w+)\(/gm, (all, name) => (SKIP.test(name) ? all
  : `  function ${name}(...a) { const t = performance.now(); try { return ${name}__(...a); } finally { const T = self.dpT || (self.dpT = {}); T.${name} = (T.${name} || 0) + performance.now() - t; } }\n  function ${name}__(`));
await writeFile(file, src);
const pd = path.join(dir, 'pdf', 'pagedark.js');
await writeFile(pd, (await readFile(pd, 'utf8')).replace('const info = {};', 'const info = {}; self.dpT = {};')
  .replace(/return info;\r?\n\}\s*$/, 'info.times = self.dpT;\n  return info;\n}\n'));

const { default: puppeteer } = await import('puppeteer-core');
const server = await viewer.serve(path.join(here, 'out', 'pdfs'));
const base = `http://127.0.0.1:${server.address().port}/`;
const b = await puppeteer.launch({ browser: 'firefox', executablePath: findFirefox(), headless: true, env: { ...process.env, MOZ_REMOTE_ALLOW_SYSTEM_ACCESS: '1' },
  extraPrefsFirefox: { 'extensions.webextensions.uuids': JSON.stringify({ [viewer.EXT_ID]: viewer.EXT_UUID }) } });
try {
  await b.installExtension(dir);
  await new Promise((r) => setTimeout(r, 1000));
  const page = await b.newPage();
  await page.setViewport({ width: 1280, height: 900 });
  for (const a of args) {
    const [id, n = '1'] = a.split(':');
    const name = existsSync(path.join(here, 'out', 'pdfs-review', `${id}.pdf`)) ? `review/${id}.pdf` : `${id}.pdf`;
    const runs = [];
    let h = '';
    for (let i = 0; i < rounds; i++) {
      await viewer.open(page, base, viewer.viewerUrl(`${base}${name}?r=${i}`, `page=${n}&zoom=100`));
      await viewer.waitRendered(page, `${n}@`, 60000);
      runs.push(await page.evaluate((p) => JSON.parse(document.documentElement.dataset.info || '{}')[p], Number(n)));
      if (out && !i) await writeFile(path.join(out, `${id}-${n}.png`), Buffer.from((await page.evaluate(`${viewer.CANVAS}(${n}).toDataURL('image/png')`)).split(',')[1], 'base64'));
      if (hash && !i) h = await page.evaluate(`(() => { const c = ${viewer.CANVAS}(${n}); const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; let h = 0x811c9dc5; for (let i = 0; i < d.length; i++) h = Math.imul(h ^ d[i], 16777619) >>> 0; return c.width + 'x' + c.height + ' ' + h.toString(16); })()`);
    }
    const mid = (l) => l.sort((x, y) => x - y)[l.length >> 1];
    const ok = runs.filter(Boolean);
    if (!ok.length) { console.log(`${a}: not drawn`); continue; }
    const names = Object.keys(ok[0].times || {}).map((k) => [k, mid(ok.map((r) => r.times[k] || 0))]).sort((x, y) => y[1] - x[1]).slice(0, top);
    console.log(`${a}: ${mid(ok.map((r) => r.ms))} ms${h && ` [${h}]`}  ${names.map(([k, v]) => `${k} ${Math.round(v)}`).join(' · ')}`);
  }
} finally {
  await b.close();
  server.close();
  await rm(dir, { recursive: true, force: true }).catch(() => {});
}
