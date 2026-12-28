// End-to-end check of the extension's PDF viewer (Phase 7) in the system Firefox.
// Usage: node pdf-check.js [--ext dir] [--out dir] [--report [dir]] [--report-only [dir]]
// --report-only: only the report shots below, no checks. --only id,id: just these shots.
// --report: also write original/dark page shots of the test PDFs for the owner report (7.6),
//   one folder per PDF in out/report (pdf-<name>/light.png, dp.png, meta.json), read by report.js.
// Serves out/pdfs (make-test-pdfs.mjs) on 127.0.0.1, opens pdf/viewer.html?src=..., checks that
// every test PDF renders, scrolling, zoom, search, links, saving and printing work, that no light page
// is ever shown, and saves screenshots to out/pdf-viewer/<name>-p<page>.png.
// Zoom 75% is used for pixel checks: there one PDF point is one CSS pixel.
import http from 'node:http';
import { access, mkdir, readFile, writeFile, cp, mkdtemp, rm, readdir } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { findFirefox } from './browsers.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const EXT_ID = 'dark-passenger@bay-harbor';
export const EXT_UUID = '5d1c3e2a-7b9f-4c61-9d0e-2f8a6b4c1e37'; // fixed internal UUID for the test profile
const PDF_DIR = path.join(__dirname, 'out', 'pdfs');
// Owner PDFs for the report (0.4i): local only (git-ignored), served under /owner/ for --report.
const OWNER_DIR = path.join(__dirname, '..', 'test_pages', 'pdfs');
const DL_DIR = path.join(os.tmpdir(), 'dp-pdf-downloads');

/** PDF pages shown in the report: the generated slides, one owner PDF, the public review set. */
// PDFs of the owner's courses (0.25): every file put in this folder is in the report by itself.
const COURSES_DIR = path.join(OWNER_DIR, 'courses');

/** Short id of a course PDF: the first words of its name; the same name always gives the same id. */
export function courseId(name) {
  const words = name.replace(/\.pdf$/i, '').normalize('NFD').toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
  let id = 'course';
  for (const w of words.slice(0, 4)) if (`${id}-${w}`.length <= 32) id += `-${w}`;
  return id;
}
/** Pages to show: the first and a middle one, or the hard ones named in pages.json ({ id: [page, ...] }). */
export function coursePages(count, hard = []) {
  const middle = Math.ceil((count + 1) / 2);
  return [...new Set([1, ...(hard.length ? hard : [middle])])].filter((n) => n >= 1 && n <= count).sort((a, b) => a - b).slice(0, 3);
}
async function courseList() {
  const files = (await readdir(COURSES_DIR).catch(() => [])).filter((n) => n.toLowerCase().endsWith('.pdf')).sort();
  if (!files.length) return [];
  const { PDFDocument } = await import('pdf-lib');
  const hard = JSON.parse(await readFile(path.join(COURSES_DIR, 'pages.json'), 'utf8').catch(() => '{}'));
  const list = [];
  const used = new Set();
  for (const name of files) {
    let id = courseId(name);
    for (let n = 2; used.has(id); n++) id = `${courseId(name)}-${n}`;
    used.add(id);
    const count = await readFile(path.join(COURSES_DIR, name)).then((b) => PDFDocument.load(b, { ignoreEncryption: true, updateMetadata: false })).then((d) => d.getPageCount()).catch(() => 1);
    for (const pg of coursePages(count, hard[id])) list.push({ id: `${id}-p${pg}`, file: `courses/${encodeURIComponent(name)}`, page: pg, whole: true, label: `Your course: ${name.replace(/\.pdf$/i, '')} (page ${pg} of ${count})` });
  }
  return list;
}

export async function reviewPdfList() {
  const own = (await readdir(OWNER_DIR).catch(() => [])).filter((n) => n.toLowerCase().endsWith('.pdf')).sort();
  const list = [
    { id: 'slides-p2', file: 'slides.pdf', page: 2, label: 'Designed slides, page 2: light slide that now takes the navy of the deck (changed from the approved look)' },
  ];
  if (own[1]) list.push({ id: 'own02', file: 'owner/' + own[1], page: 1, label: `Your PDF: ${own[1].replace(/\.pdf$/i, '')} (page 1)` });
  const review = JSON.parse(await readFile(path.join(__dirname, 'review-pdfs.json'), 'utf8')).pdfs;
  for (const p of review) for (const pg of p.pages) list.push({ id: `${p.id}-p${pg}`, file: `review/${p.id}.pdf`, page: pg, label: `${p.label}, page ${pg} (${p.license})` });
  return [...await courseList(), ...list];
}

function parseArgs(argv) {
  const o = { ext: path.join(__dirname, '..', 'extension'), out: path.join(__dirname, 'out', 'pdf-viewer') };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--ext') o.ext = path.resolve(argv[++i]);
    else if (argv[i] === '--out') o.out = path.resolve(argv[++i]);
    else if (argv[i] === '--only') o.only = argv[++i].split(',');
    else if (argv[i] === '--report-only') { o.reportOnly = true; o.report = argv[i + 1] && !argv[i + 1].startsWith('--') ? path.resolve(argv[++i]) : path.join(__dirname, 'out', 'report'); }
    else if (argv[i] === '--report') o.report = argv[i + 1] && !argv[i + 1].startsWith('--') ? path.resolve(argv[++i]) : path.join(__dirname, 'out', 'report');
    else throw new Error(`Unknown option: ${argv[i]}`);
  }
  return o;
}

// WebDriver BiDi may not navigate to moz-extension:// itself. The test copy of the extension
// lets 127.0.0.1 pages open the viewer (web_accessible_resources); the real manifest does not.
export async function testCopy(extDir) {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'dp-pdf-'));
  await cp(extDir, dir, { recursive: true, filter: (src) => !src.includes('node_modules') });
  const mf = JSON.parse(await readFile(path.join(dir, 'manifest.json'), 'utf8'));
  mf.web_accessible_resources = [{ resources: ['pdf/*'], matches: ['http://127.0.0.1/*'] }];
  await writeFile(path.join(dir, 'manifest.json'), JSON.stringify(mf, null, 2));
  // PDF.js keeps the browser's print() when it loads: a check can only listen from before that, and a
  // real print dialog would block the browser.
  const viewer = path.join(dir, 'pdf', 'viewer.js');
  await writeFile(viewer, `${await readFile(viewer, 'utf8')}\nwindow.print = () => window.dpPrint?.();\n`).catch(() => {});
  return dir;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// Bound every call into the page: a BiDi call caught by a navigation can otherwise hang forever.
export function bounded(p, ms = 10000) {
  return Promise.race([p, sleep(ms).then(() => { throw new Error(`page call timed out after ${ms} ms`); })]);
}

/** The dark viewer's address for a PDF. `hash`: e.g. page=3&zoom=75. */
export const viewerUrl = (src, hash = '', dark = true) => `moz-extension://${EXT_UUID}/pdf/viewer.html?src=${encodeURIComponent(src)}${dark ? '' : '&dark=0'}${hash ? `#${hash}` : ''}`;
/** In-page: the canvas of a drawn page (0 = the current one). */
export const CANVAS = `((n) => document.querySelector('.page[data-page-number="' + (n || PDFViewerApplication.page) + '"] .canvasWrapper canvas'))`;

export async function open(page, base, url) {
  if (!page.url().startsWith('moz-extension:')) await bounded(page.goto(base + 'start', { waitUntil: 'load' }), 20000);
  // Navigate after evaluate has returned, then wait for the new URL (no waitForNavigation).
  await bounded(page.evaluate((u) => { setTimeout(() => { location.href = u; }, 0); }, url));
  const t0 = Date.now();
  while (page.url() !== url && Date.now() - t0 < 10000) await sleep(50);
  await sleep(100);
}

export function serve(dir) {
  const server = http.createServer(async (req, res) => {
    const pathname = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    const name = path.basename(pathname);
    if (/^\/(owner|courses)\//.test(pathname) && name.toLowerCase().endsWith('.pdf')) {
      try {
        const body = await readFile(path.join(pathname.startsWith('/courses/') ? COURSES_DIR : OWNER_DIR, name));
        res.writeHead(200, { 'Content-Type': 'application/pdf' });
        res.end(body);
      } catch (e) {
        res.writeHead(404);
        res.end();
      }
      return;
    }
    if (pathname.startsWith('/review/')) {
      const body = await readFile(path.join(__dirname, 'out', 'pdfs-review', name)).catch(() => null);
      res.writeHead(body ? 200 : 404, { 'Content-Type': 'application/pdf' });
      res.end(body || '');
      return;
    }
    if (name === 'start') {
      res.writeHead(200, { 'Content-Type': 'text/html' });
      res.end('<!DOCTYPE html><title>start</title>');
      return;
    }
    // private.pdf: like a PDF behind a login (Moodle pluginfile.php): only sent with the session cookie.
    if (name === 'private.pdf' && !/(^|;\s*)dpsession=1/.test(req.headers.cookie || '')) {
      res.writeHead(303, { Location: '/start' });
      res.end();
      return;
    }
    try {
      const body = await readFile(path.join(dir, name === 'private.pdf' ? 'text.pdf' : name));
      res.writeHead(200, { 'Content-Type': 'application/pdf', 'Access-Control-Allow-Origin': '*' });
      res.end(body);
    } catch (e) {
      res.writeHead(404);
      res.end();
    }
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server)));
}

// In-page: most frequent color (page bg), the color with the highest contrast to it (ink).
const PAGE_STATS = () => {
  const c = document.querySelector('.page[data-page-number="1"] .canvasWrapper canvas');
  const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
  const counts = new Map();
  for (let i = 0; i < d.length; i += 16) {
    const k = (d[i] << 16) | (d[i + 1] << 8) | d[i + 2];
    counts.set(k, (counts.get(k) || 0) + 1);
  }
  let bgK = 0;
  let best = -1;
  for (const [k, n] of counts) if (n > best) { best = n; bgK = k; }
  const rgb = (k) => [(k >> 16) & 255, (k >> 8) & 255, k & 255];
  const lin = (v) => { v /= 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
  const lum = (c) => 0.2126 * lin(c[0]) + 0.7152 * lin(c[1]) + 0.0722 * lin(c[2]);
  const con = (a, b) => (Math.max(lum(a), lum(b)) + 0.05) / (Math.min(lum(a), lum(b)) + 0.05);
  const bg = rgb(bgK);
  let ink = bg;
  for (const k of counts.keys()) if (con(rgb(k), bg) > con(ink, bg)) ink = rgb(k);
  return { bg: `rgb(${bg})`, ink: `rgb(${ink})`, inkContrast: con(ink, bg), ratio: c.width / c.getBoundingClientRect().width, images: JSON.parse(document.documentElement.dataset.info || '{}')[1]?.images };
};
const PIXELS = (pts) => {
  const ctx = document.querySelector('.page[data-page-number="1"] .canvasWrapper canvas').getContext('2d');
  return pts.map(([x, y]) => Array.from(ctx.getImageData(Math.round(x), Math.round(y), 1, 1).data.slice(0, 3)));
};
// FNV-1a over the pixels of a rectangle (inset 3 px to skip anti-aliased edges).
const HASH = (r) => {
  const ctx = document.querySelector('.page[data-page-number="1"] .canvasWrapper canvas').getContext('2d');
  const x = Math.ceil(r[0]) + 3, y = Math.ceil(r[1]) + 3;
  const d = ctx.getImageData(x, y, Math.floor(r[2]) - 3 - x, Math.floor(r[3]) - 3 - y).data;
  let h = 0x811c9dc5;
  for (let i = 0; i < d.length; i++) h = Math.imul(h ^ d[i], 16777619) >>> 0;
  return h.toString(16);
};

function hueDiff(a, b) {
  const lab = (c) => {
    const l = c.map((v) => { v /= 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; });
    const L = Math.cbrt(0.4122214708 * l[0] + 0.5363325363 * l[1] + 0.0514459929 * l[2]);
    const M = Math.cbrt(0.2119034982 * l[0] + 0.6806995451 * l[1] + 0.1073969566 * l[2]);
    const S = Math.cbrt(0.0883024619 * l[0] + 0.2817188376 * l[1] + 0.6299787005 * l[2]);
    return [1.9779984951 * L - 2.428592205 * M + 0.4505937099 * S, 0.0259040371 * L + 0.7827717662 * M - 0.808675766 * S];
  };
  const h = (c) => { const [A, B] = lab(c); return Math.atan2(B, A) * 180 / Math.PI; };
  const d = Math.abs(h(a) - h(b)) % 360;
  return d > 180 ? 360 - d : d;
}

/** Waits for "page@zoom" (with a trailing @: that page at any zoom). */
export async function waitRendered(page, want, timeout = 15000) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeout) {
    const s = await bounded(page.evaluate(() => ({ ...document.documentElement.dataset })), 3000).catch(() => ({}));
    if (s.error) return s;
    if (s.rendered && (!want || s.rendered === want || (want.endsWith('@') && s.rendered.startsWith(want)))) return s;
    await sleep(100);
  }
  return bounded(page.evaluate(() => ({ ...document.documentElement.dataset })), 3000).catch(() => ({}));
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  try {
    await access(path.join(opts.ext, 'pdf', 'vendor', 'VERSION'));
  } catch (e) {
    throw new Error('PDF.js not vendored: run `node scripts/vendor-pdfjs.mjs` in extension/');
  }
  try {
    await access(path.join(PDF_DIR, 'text.pdf'));
  } catch (e) {
    throw new Error('test PDFs missing: run `node make-test-pdfs.mjs` in collector/');
  }
  await mkdir(opts.out, { recursive: true });
  await rm(DL_DIR, { recursive: true, force: true });
  await mkdir(DL_DIR, { recursive: true });
  const server = await serve(PDF_DIR);
  const base = `http://127.0.0.1:${server.address().port}/`;
  const { default: puppeteer } = await import('puppeteer-core');
  const browser = await puppeteer.launch({
    browser: 'firefox',
    executablePath: findFirefox(),
    headless: true,
    // Scripting and screenshots of moz-extension:// pages need this in the (throwaway) test browser.
    env: { ...process.env, MOZ_REMOTE_ALLOW_SYSTEM_ACCESS: '1' },
    extraPrefsFirefox: {
      'extensions.webextensions.uuids': JSON.stringify({ [EXT_ID]: EXT_UUID }),
      // "Save" lands in a throwaway folder, without asking.
      'browser.download.folderList': 2,
      'browser.download.dir': DL_DIR,
      'browser.download.useDownloadDir': true,
      'browser.download.always_ask_before_handling_new_types': false,
    },
  });
  let failed = false;
  let extDir = null;
  const check = (ok, what) => {
    console.log(`  ${ok ? 'PASS' : 'FAIL'} ${what}`);
    if (!ok) failed = true;
  };
  try {
    extDir = await testCopy(opts.ext);
    await browser.installExtension(extDir);
    let page = await browser.newPage();
    await page.setViewport({ width: 1100, height: 900 });
    const viewer = (file, hash = 'zoom=75', dark = true) => viewerUrl(base + file, hash, dark);
    // Report shots (7.6, 0.4i): test PDFs and the owner's PDFs, original vs dark viewer.
    const reportShots = async () => {
      console.log('report shots');
      const list = await reviewPdfList();
      for (const it of list.filter((x) => !opts.only || opts.only.includes(x.id))) {
        const dir = path.join(opts.report, `pdf-${it.id}`);
        await rm(dir, { recursive: true, force: true });
        await mkdir(dir, { recursive: true });
        // One retry in a fresh tab: a BiDi call can hang across a navigation.
        for (let t = 1; t <= 2; t++) {
          const tab = await bounded(browser.newPage(), 20000);
          try {
            await tab.setViewport({ width: 1100, height: it.whole ? 1300 : 900 });
            const want = `${it.page}@`;
            await open(tab, base, viewer(it.file, `page=${it.page}${it.whole ? '&zoom=page-fit' : ''}`));
            let r = await waitRendered(tab, want, 60000);
            if (r.error || !String(r.rendered).startsWith(want)) throw new Error(r.error || `rendered ${r.rendered}`);
            await sleep(700); // its neighbours
            await sleep(300);
            await bounded(tab.screenshot({ path: path.join(dir, 'dp.png') }), 30000);
            await bounded(tab.click('#dpMode'));
            r = await waitRendered(tab, want, 30000);
            await sleep(700);
            await bounded(tab.screenshot({ path: path.join(dir, 'light.png') }), 30000);
            await writeFile(path.join(dir, 'meta.json'), JSON.stringify({ group: 'pdf', url: '', label: it.label, applied: true }));
            check(r.dark === '0', `report shots for ${it.id} (light + dark)`);
            break;
          } catch (e) {
            if (t === 2) check(false, `report shots for ${it.id}: ${e.message}`);
          } finally { bounded(tab.close(), 5000).catch(() => {}); }
        }
      }
    };
    if (opts.reportOnly) {
      await reportShots();
      console.log(failed ? 'FAIL' : 'PASS');
      if (failed) process.exitCode = 1;
      return;
    }
    const shot = (name) => bounded(page.screenshot({ path: path.join(opts.out, name) }), 20000);
    // Watches every frame: a visible page may never be light, neither its canvas nor its empty box (7.38).
    const WATCH = () => {
      const light = (r, g, b) => 0.2126 * r + 0.7152 * g + 0.0722 * b > 110;
      window.dpFlash = { frames: 0, light: [] };
      const look = () => {
        const f = window.dpFlash;
        f.frames++;
        for (const div of document.querySelectorAll('#viewer .page')) {
          const box = div.getBoundingClientRect();
          if (box.bottom < 0 || box.top > innerHeight) continue;
          const n = div.dataset.pageNumber;
          const bg = getComputedStyle(div).backgroundColor.match(/[\d.]+/g).map(Number);
          if (bg[3] !== 0 && light(...bg)) f.light.push(`${n} empty`);
          for (const c of div.querySelectorAll('canvas')) {
            if (c.hidden || !c.width || !c.getClientRects().length) continue;
            const ctx = c.getContext('2d');
            const at = [[4, 4], [c.width - 5, 4], [4, c.height - 5], [c.width - 5, c.height - 5]].map(([x, y]) => ctx.getImageData(x, y, 1, 1).data);
            if (at.filter((p) => p[3] > 0 && light(...p)).length > 1) f.light.push(`${n} canvas`);
          }
        }
        window.dpWatch = requestAnimationFrame(look);
      };
      look();
    };
    const flashes = () => bounded(page.evaluate(() => { cancelAnimationFrame(window.dpWatch); return window.dpFlash; }));
    const toPage = (n) => bounded(page.evaluate((k) => { const i = document.getElementById('pageNumber'); i.value = String(k); i.dispatchEvent(new Event('change')); }, n));
    const press = async (...keys) => { for (const k of keys) await page.keyboard.down(k); for (const k of keys.reverse()) await page.keyboard.up(k); };
    for (const [name, pages] of [['text.pdf', 6], ['chart.pdf', 1], ['image.pdf', 1]]) {
      console.log(name);
      await open(page, base, viewer(name));
      let s = await waitRendered(page, '1@0.75');
      check(!s.error && s.rendered === '1@0.75' && Number(s.pages) === pages, `renders page 1 of ${pages} (${s.error || s.rendered}, pages ${s.pages})`);
      await bounded(page.evaluate(WATCH));
      await shot(`${name.replace('.pdf', '')}-p1.png`);
      if (pages > 1) {
        await page.click('#next');
        s = await waitRendered(page, '2@0.75');
        check(s.rendered === '2@0.75', `next button -> page 2 (${s.rendered})`);
        await toPage(5);
        s = await waitRendered(page, '5@0.75');
        check(s.rendered === '5@0.75', `page box -> page 5 (${s.rendered})`);
        await shot(`${name.replace('.pdf', '')}-p5.png`);
        // Continuous scrolling: from the top to the last page, with the bottom of one page and the top of the next together on the screen.
        const both = await bounded(page.evaluate(async () => {
          const box = document.getElementById('viewerContainer');
          box.scrollTop = 0;
          let most = 0;
          while (box.scrollTop + box.clientHeight < box.scrollHeight - 2) {
            box.scrollTop += 60;
            await new Promise((r) => requestAnimationFrame(r));
            most = Math.max(most, [...document.querySelectorAll('#viewer .page')].filter((d) => { const r = d.getBoundingClientRect(); return r.bottom > 40 && r.top < innerHeight; }).length);
          }
          return most;
        }), 30000);
        s = await waitRendered(page, '6@0.75');
        check(both >= 2 && s.rendered === '6@0.75', `scrolling runs through the pages (${both} at once), ends at page ${s.rendered}`);
      }
      const width = (n) => page.evaluate((k) => document.querySelector(`.page[data-page-number="${k}"]`).getBoundingClientRect().width, n);
      const w1 = await width(s.page);
      await page.click('#zoomInButton');
      await sleep(100);
      s = await waitRendered(page, `${s.page}@`);
      const w2 = await width(s.page);
      check(Number(s.scale) > 0.75 && Math.abs(w2 / w1 - s.scale / 0.75) < 0.02, `zoom in -> ${Math.round(s.scale * 100)}% (width ${Math.round(w1)} -> ${Math.round(w2)})`);
      await sleep(300);
      const f = await flashes();
      check(f.frames > 5 && !f.light.length, `no light page in ${f.frames} frames of changing pages, scrolling and zooming (${[...new Set(f.light)].join(', ')})`);
    }
    // 7.2 dark rendering: compare the dark page with the original (?dark=0) at 100%.
    const grab = async (file, dark) => {
      await open(page, base, viewer(file, 'zoom=75', dark));
      await waitRendered(page, '1@0.75');
      return bounded(page.evaluate(PAGE_STATS));
    };
    const tl = await grab('text.pdf', false);
    const td = await grab('text.pdf', true);
    await bounded(page.screenshot({ path: path.join(opts.out, 'text-dark.png') }));
    check(td.inkContrast >= 7, `text: ink ${td.ink} on page ${td.bg}, contrast ${td.inkContrast.toFixed(1)} >= 7 (light: ${tl.inkContrast.toFixed(1)})`);
    const cl = await grab('chart.pdf', false);
    const cd = await grab('chart.pdf', true);
    await bounded(page.screenshot({ path: path.join(opts.out, 'chart-dark.png') }));
    const bars = [[140, 540], [240, 585], [340, 565], [440, 525]]; // bar centers, PDF points
    const before = await bounded(page.evaluate(PIXELS, bars.map(([x, y]) => [x * cl.ratio, (842 - y) * cl.ratio])));
    await open(page, base, viewer('chart.pdf', 'zoom=75', false));
    await waitRendered(page, '1@0.75');
    const light = await bounded(page.evaluate(PIXELS, bars.map(([x, y]) => [x * cl.ratio, (842 - y) * cl.ratio])));
    const dH = light.map((c, i) => hueDiff(c, before[i]));
    check(Math.max(...dH) < 8, `chart: bar hue shift max ${Math.max(...dH).toFixed(1)}° (${light.map((c, i) => `${c}->${before[i]}`).join(', ')}), bg ${cd.bg}`);
    const photo = [60, 842 - 740, 540, 842 - 420]; // image rect in viewport points, inset below
    const il = await grab('image.pdf', false);
    const hl = await bounded(page.evaluate(HASH, photo.map((v) => v * il.ratio)));
    const id = await grab('image.pdf', true);
    const hd = await bounded(page.evaluate(HASH, photo.map((v) => v * id.ratio)));
    await bounded(page.screenshot({ path: path.join(opts.out, 'image-dark.png') }));
    check(hl === hd && id.images === 1, `image: photo pixels identical (${hl} vs ${hd}, images ${id.images}), page ${id.bg}`);

    // 7.4 viewer basics on text.pdf.
    console.log('basics');
    await open(page, base, viewer('text.pdf'));
    let b = await waitRendered(page, '1@0.75');
    const sel = await bounded(page.evaluate(() => {
      const box = document.querySelector('.page[data-page-number="1"] .textLayer');
      const r = document.createRange();
      r.selectNodeContents(box);
      getSelection().removeAllRanges();
      getSelection().addRange(r);
      return { spans: box.querySelectorAll('span').length, text: getSelection().toString() };
    }));
    check(sel.spans > 10 && sel.text.includes('Chapter 1') && sel.text.includes('contrast'), `text layer: ${sel.spans} pieces, selection copies "${sel.text.slice(0, 30).replace(/\s+/g, ' ')}…"`);
    await bounded(page.evaluate(() => getSelection().removeAllRanges()));
    await press('Control', 'f');
    const focused = await bounded(page.evaluate(() => document.activeElement && document.activeElement.id));
    check(focused === 'findInput', `Ctrl+F focuses the search box (${focused})`);
    await page.keyboard.type('Chapter 4');
    b = await waitRendered(page, '4@0.75');
    await sleep(300);
    const hit = await bounded(page.evaluate(() => { const h = document.querySelector('.textLayer .highlight.selected'); return h && `${h.closest('.page').dataset.pageNumber}: ${h.textContent}`; }));
    check(b.rendered === '4@0.75' && hit === '4: Chapter 4', `search "Chapter 4" -> page ${b.page}, highlighted "${hit}"`);
    await shot('text-find.png');
    await bounded(page.evaluate(() => { const i = document.getElementById('findInput'); i.value = 'Chapter'; i.dispatchEvent(new Event('input')); }));
    await sleep(600);
    const at = Number((await waitRendered(page, null)).page);
    await page.click('#findNextButton');
    b = await waitRendered(page, `${at + 1}@0.75`);
    check(b.rendered === `${at + 1}@0.75`, `next match: page ${at} -> ${b.rendered}`);
    await page.click('#findPreviousButton');
    b = await waitRendered(page, `${at}@0.75`);
    check(b.rendered === `${at}@0.75`, `previous match -> page ${at} (${b.rendered})`);
    await press('Escape');
    await press('End');
    b = await waitRendered(page, '6@0.75');
    check(b.rendered === '6@0.75', `End -> last page (${b.rendered})`);
    await press('Home');
    b = await waitRendered(page, '1@0.75');
    check(b.rendered === '1@0.75', `Home -> first page (${b.rendered})`);
    const link = await bounded(page.evaluate(() => { const l = [...document.querySelectorAll('.page[data-page-number="1"] .annotationLayer a')].map((x) => x.href).filter(Boolean); return l[0] || ''; }));
    check(/^https?:/.test(link), `links on the page can be clicked (${link})`);
    const corner = () => bounded(page.evaluate(`Array.from(${CANVAS}().getContext('2d').getImageData(4, 4, 1, 1).data.slice(0, 3)).join()`));
    await page.click('#dpMode');
    b = await waitRendered(page, '1@0.75');
    check(b.dark === '0' && await corner() === '255,255,255', `light/dark switch -> original page (dark=${b.dark}, paper ${await corner()})`);
    await page.click('#dpMode');
    b = await waitRendered(page, '1@0.75');
    check(b.dark === '1' && await corner() !== '255,255,255', `... and back to dark (dark=${b.dark}, paper ${await corner()})`);
    const orig = await readFile(path.join(PDF_DIR, 'text.pdf'));
    await page.click('#downloadButton');
    let saved = null;
    for (let t = 0; t < 50 && !saved; t++) {
      await sleep(200);
      saved = await readFile(path.join(DL_DIR, 'text.pdf')).catch(() => null);
    }
    check(saved && saved.equals(orig), `Save writes the original file (${saved ? saved.length : 'no file'} vs ${orig.length} bytes)`);
    await bounded(page.evaluate(() => {
      window.dpPrint = () => {
        const imgs = [...document.querySelectorAll('#printContainer img')];
        Promise.all(imgs.map((i) => i.decode())).then(() => {
          const papers = imgs.map((i) => { const c = new OffscreenCanvas(8, 8).getContext('2d'); c.drawImage(i, 4, 4, 8, 8, 0, 0, 8, 8); return c.getImageData(4, 4, 1, 1).data.slice(0, 3).join(); });
          document.documentElement.dataset.printed = JSON.stringify(papers);
        });
      };
    }));
    await page.click('#printButton');
    let pr = [];
    for (let t = 0; t < 150 && !pr.length; t++) {
      await sleep(200);
      pr = JSON.parse(await bounded(page.evaluate(() => document.documentElement.dataset.printed || '[]')));
    }
    check(pr.length === 6 && pr.every((p) => p === '255,255,255'), `Print gets the 6 pages in their original colors (${pr.length}, paper ${pr[0]})`);

    // Firefox shows the saved PDF in a new tab in front, and hidden pages are not drawn: go on in one of our own.
    page = await bounded(browser.newPage(), 20000);
    await page.setViewport({ width: 1100, height: 900 });
    await open(page, base, viewer('missing.pdf'));
    const s = await waitRendered(page, null, 8000);
    check(!!s.error, `missing file shows an error (${s.error})`);

    if (opts.report && !opts.reportOnly) await reportShots();

    let t0;
    // 7.8: a PDF that needs the site's session cookie still opens dark.
    await bounded(page.goto(base + 'start', { waitUntil: 'load' }), 20000);
    await bounded(page.evaluate(() => { document.cookie = 'dpsession=1; path=/'; }));
    await open(page, base, viewer('private.pdf'));
    b = await waitRendered(page, '1@0.75', 10000);
    check(b.rendered === '1@0.75', `PDF behind a login cookie opens in the dark viewer (${b.rendered || b.error})`);
    await bounded(page.goto(base + 'start', { waitUntil: 'load' }), 20000);
    await bounded(page.evaluate(() => { document.cookie = 'dpsession=; path=/; max-age=0'; }));
    await open(page, base, viewer('private.pdf'));
    t0 = Date.now();
    while (page.url().startsWith('moz-extension:') && Date.now() - t0 < 10000) await sleep(100);
    check(page.url() === base + 'start', `expired session: the site's own page is shown, not an error (${page.url().replace(base, '')})`);

    // 7.5 edge cases.
    console.log('edge cases');
    t0 = Date.now();
    await open(page, base, viewer('big.pdf'));
    b = await waitRendered(page, '1@0.75');
    const firstMs = Number(b.firstMs); // viewer navigation start -> first page drawn
    check(b.rendered === '1@0.75' && b.pages === '100' && firstMs < 2000, `100-page PDF: first page ${firstMs} ms after the viewer opened (< 2000), pages ${b.pages}`);
    t0 = Date.now();
    await press('Control', 'f');
    await page.keyboard.type('needle');
    b = await waitRendered(page, '100@0.75', 20000);
    check(b.rendered === '100@0.75', `search across 100 pages -> page 100 in ${Date.now() - t0} ms (${b.rendered})`);
    const lockedUrl = base + 'locked.pdf';
    await open(page, base, viewer('locked.pdf'));
    t0 = Date.now();
    while (page.url() !== lockedUrl && Date.now() - t0 < 10000) await sleep(100);
    await sleep(1500);
    check(page.url() === lockedUrl, `password PDF -> Firefox's viewer, no redirect back (${page.url().replace(base, '')})`);
    await open(page, base, viewerUrl('file:///C:/missing/local.pdf'));
    const fl = await waitRendered(page, null, 8000);
    check(/Local files/.test(fl.error || ''), `file:// PDF explains the limit (${fl.error})`);
  } finally {
    await browser.close().catch(() => {});
    server.close();
    if (extDir) await rm(extDir, { recursive: true, force: true }).catch(() => {});
  }
  console.log(failed ? 'FAIL' : 'PASS');
  if (failed) process.exitCode = 1;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((e) => {
    console.error(e);
    process.exitCode = 1;
  });
}
