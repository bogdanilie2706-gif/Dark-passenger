// Where does our time go in the real Firefox? Its own profiler sees the browser's work too (style, layout, each DOM getter).
// Takes the samples with a function of our files on the stack and lists: our source lines, the browser work under them, the functions.
// node gecko-profile.mjs <url> [--ext dir] [--top 14] [--scroll] [--under name]   --under: only samples inside this function of ours
import puppeteer from 'puppeteer-core';
import path from 'node:path';
import os from 'node:os';
import { mkdtemp, readFile, rm, cp } from 'node:fs/promises';
import { findFirefox, FIREFOX_SCHEME_PREF } from './browsers.js';

const args = process.argv.slice(2);
const flag = (n) => { const i = args.indexOf(`--${n}`); if (i < 0) return false; args.splice(i, 1); return true; };
const opt = (n, d) => { const i = args.indexOf(`--${n}`); return i < 0 ? d : args.splice(i, 2)[1]; };
const scroll = flag('scroll');
const ext = path.resolve(opt('ext', '../extension'));
const top = Number(opt('top', 14));
const under = opt('under', '');
const dir = await mkdtemp(path.join(os.tmpdir(), 'dp-perf-'));
const out = path.join(dir, 'profile.json');
try {
  await cp(ext, path.join(dir, 'ext'), { recursive: true, filter: (f) => !/node_modules|[\\/]test$/.test(f) });
  const browser = await puppeteer.launch({
    browser: 'firefox', executablePath: findFirefox(), headless: true, protocolTimeout: 90000,
    extraPrefsFirefox: { 'layout.css.prefers-color-scheme.content-override': FIREFOX_SCHEME_PREF.light },
    env: { ...process.env, MOZ_PROFILER_STARTUP: '1', MOZ_PROFILER_STARTUP_FEATURES: 'js', MOZ_PROFILER_STARTUP_FILTERS: 'GeckoMain', MOZ_PROFILER_STARTUP_INTERVAL: '1', MOZ_PROFILER_STARTUP_ENTRIES: '16777216', MOZ_PROFILER_SHUTDOWN: out },
  });
  try {
    await browser.installExtension(path.join(dir, 'ext'));
    const page = await browser.newPage();
    await page.setViewport({ width: 1280, height: 800 });
    await page.goto(args[0], { waitUntil: 'load', timeout: 60000 }).catch(() => {});
    await page.evaluate(async (go) => {
      const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
      await sleep(3000);
      if (go) for (let i = 0; i < 24; i++) { scrollBy(0, innerHeight / 4); await sleep(250); }
    }, scroll);
  } finally { await browser.close(); }
  const prof = JSON.parse(await readFile(out, 'utf8'));
  const threads = [];
  const walk = (p) => { threads.push(...(p.threads || [])); for (const q of p.processes || []) walk(q); };
  walk(prof);
  for (const t of threads) report(t);
} finally { await rm(dir, { recursive: true, force: true }).catch(() => {}); }

function report(t) {
  const S = t.stringTable, st = t.stackTable, fr = t.frameTable;
  const pre = st.schema.prefix, frm = st.schema.frame, loc = fr.schema.location;
  const ours = (s) => /moz-extension:.*\/(lib|content)/.test(s);
  const short = (s) => s.replace(/moz-extension:\/\/[^/]+\//, '').replace(/^(\S+) \((?:extension\/)?(?:lib\/)?(.*)\)$/, '$1 $2');
  const lines = new Map(), pairs = new Map(), funcs = new Map(), leafs = new Map();
  let n = 0;
  const add = (m, k) => m.set(k, (m.get(k) || 0) + 1);
  for (const row of t.samples.data) {
    let s = row[t.samples.schema.stack];
    const stack = [];
    while (s !== null && s !== undefined) { stack.push(S[fr.data[st.data[s][frm]][loc]]); s = st.data[s][pre]; }
    const at = stack.findIndex(ours);
    if (at < 0 || (under && !stack.some((x) => ours(x) && x.startsWith(under + ' ')))) continue;
    n++;
    const line = short(stack[at]);
    const leaf = at ? stack.slice(0, at).filter((x) => !/^(0x|js::|\(root\))/.test(x)).slice(0, 2).reverse().join(' > ') || '(native)' : '(own code)';
    add(lines, line); add(leafs, leaf); add(pairs, `${leaf}  @ ${line}`);
    for (const f of new Set(stack.filter(ours).map((x) => short(x).split(' ')[0]))) add(funcs, f);
  }
  if (n < 20) return;
  console.log(`${t.processName || t.name} pid ${t.pid}: ${n} samples (about 1 ms each) in our files`);
  for (const [name, m] of [['functions (inclusive)', funcs], ['browser work', leafs], ['our lines', lines], ['work @ line', pairs]]) {
    console.log(`  ${name}`);
    for (const [k, v] of [...m].sort((a, b) => b[1] - a[1]).slice(0, top)) console.log(`  ${String(v).padStart(6)} ${(100 * v / n).toFixed(1).padStart(5)}%  ${k.slice(0, 170)}`);
  }
}
