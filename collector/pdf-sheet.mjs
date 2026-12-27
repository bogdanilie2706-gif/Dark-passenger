// Draws pages of PDFs in the dark viewer and saves each as <name>-<page>-dark.png / -light.png.
// Usage: node pdf-sheet.mjs <file.pdf>[:1,3,5|:all]... [--out dir] [--zoom 100] [--light] [--ext dir]
//   <file.pdf>: any path, or the id of a review PDF (out/pdfs-review). --light: the original pages too.
//   Prints per page: ms in the worker and what was found (info). sheet.js puts the pictures side by side.
import http from 'node:http';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { findFirefox } from './browsers.js';
import * as viewer from './pdf-check.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const opt = (name, def) => { const i = args.indexOf(name); return i < 0 ? def : args.splice(i, 2)[1]; };
const out = path.resolve(opt('--out', path.join(here, 'out', 'pdf-sheet')));
const zoom = opt('--zoom', '100');
const ext = path.resolve(opt('--ext', path.join(here, '..', 'extension')));
const li = args.indexOf('--light');
const light = li >= 0 && !!args.splice(li, 1);
if (!args.length) throw new Error('Usage: node pdf-sheet.mjs <file.pdf>[:pages]...');
const jobs = args.map((a) => {
  const [, name, pages] = a.match(/^(.*?)(?::(all|[\d,]+))?$/);
  const review = path.join(here, 'out', 'pdfs-review', `${name}.pdf`);
  const file = existsSync(name) ? path.resolve(name) : review;
  return { file, id: path.basename(file, '.pdf').replace(/[^\w]+/g, '-').slice(0, 24).replace(/^-|-$/g, ''), pages: pages === 'all' ? 'all' : (pages || '1').split(',').map(Number) };
});
await mkdir(out, { recursive: true });
const server = http.createServer(async (req, res) => {
  const n = Number(new URL(req.url, 'http://x').pathname.match(/^\/(\d+)\.pdf$/)?.[1] ?? -1);
  if (n < 0) { res.writeHead(200, { 'content-type': 'text/html' }); res.end('<!DOCTYPE html><title>start</title>'); return; }
  res.writeHead(200, { 'content-type': 'application/pdf' });
  res.end(await readFile(jobs[n].file));
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${server.address().port}/`;
const { default: puppeteer } = await import('puppeteer-core');
const copy = await viewer.testCopy(ext);
const b = await puppeteer.launch({ browser: 'firefox', executablePath: findFirefox(), headless: true, env: { ...process.env, MOZ_REMOTE_ALLOW_SYSTEM_ACCESS: '1' },
  extraPrefsFirefox: { 'extensions.webextensions.uuids': JSON.stringify({ [viewer.EXT_ID]: viewer.EXT_UUID }) } });
try {
  await b.installExtension(copy);
  const page = await b.newPage();
  await page.setViewport({ width: 1100, height: 900 });
  for (const [k, j] of jobs.entries()) {
    for (const dark of light ? [true, false] : [true]) {
      let pages = j.pages;
      for (let i = 0; pages === 'all' || i < pages.length; i++) {
        const n = pages === 'all' ? 1 : pages[i];
        if (!i) await viewer.open(page, base, viewer.viewerUrl(`${base}${k}.pdf`, `page=${n}&zoom=${zoom}`, dark));
        else await page.evaluate((p) => { document.documentElement.dataset.rendered = ''; window.PDFViewerApplication.page = p; }, n);
        const s = await viewer.waitRendered(page, `${n}@`, 60000);
        if (pages === 'all') pages = Array.from({ length: Number(s.pages) }, (_, x) => x + 1);
        if (!String(s.rendered).startsWith(`${n}@`)) { console.log(`${j.id} p${n}: not drawn (${s.error || s.rendered})`); continue; }
        const url = await page.evaluate(`${viewer.CANVAS}(${n}).toDataURL('image/png')`);
        await writeFile(path.join(out, `${j.id}-${String(n).padStart(2, '0')}-${dark ? 'dark' : 'light'}.png`), Buffer.from(url.split(',')[1], 'base64'));
        if (dark) console.log(`${j.id} p${n}: ${JSON.stringify(JSON.parse(s.info || '{}')[n] || {})}`);
      }
    }
  }
} finally {
  await b.close().catch(() => {});
  server.close();
  await rm(copy, { recursive: true, force: true }).catch(() => {});
}
