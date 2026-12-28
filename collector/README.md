# collector
Node + Playwright: renders sites light/dark and collects color pairs.

## Setup
```
cd collector
npm install
npx playwright install chromium
```
Firefox renders use the **installed Firefox** (puppeteer-core over WebDriver BiDi), found in the standard install folder or via `FIREFOX_PATH`. Playwright's own Firefox build does not start on this machine (see `docs/DECISIONS.md`).

## Render a site (light + dark screenshots and meta.json into `out/<host>/`)
```
node render.js https://developer.mozilla.org/en-US/ [--browser firefox|chromium|both] [--out dir] [--width 1280] [--height 800] [--full]
```

Tests: `npm test`

## Check native-dark detection (Chromium, dark scheme)
```
node detect-check.js [urls-or-html-files...]
```

## End-to-end extension check (system Firefox, light scheme; screenshots at 100/500/2000 ms per visit)
```
node ext-check.js <url>... [--shots 3] [--scheme light|dark] [--force]
```

## Verify native-dark sites (system Firefox, light vs dark render) into `sites.json`
```
node sites-check.js [--limit N] [--concurrency 2] [--in sites-candidates.txt] [--out sites.json] [--recheck]
```
Resumes from the existing `sites.json`; `verified: true` = light luminance >= 0.6 and dark <= 0.25.

## Collect light -> dark color pairs per element (verified sites from `sites.json`) into `data/pairs.jsonl`
```
node pairs.js [--limit N] [--concurrency 2] [--browser chromium|firefox] [--out data/pairs.jsonl] [--sites sites.json]
node pairs-stats.js [--in data/pairs.jsonl] [--out data/pairs-stats.json]
```
One JSONL row per (site, element, property bg|text|border|link) with light/dark rgba and context features; one `{"meta":true,...}` line per finished site (match counts; also the resume marker, by URL). Only colors, numbers and tag names are stored. `data/*.jsonl` is git-ignored, `data/pairs-stats.json` may be committed. Max 3000 elements per render; page loads are spaced >= 1 s per host and robots.txt is respected.

## Comparison screenshots
```
node report-shots.js [--only host,host] [--out out/report]
```
`report-shots.js` reads `report-sites.json` (owner-editable: `noDark` = sites without their own dark theme, `ownDark` = hold-out sites with one; each entry `{url, label}`) and, in Firefox at 1280x800 (viewport shots), writes per site into `out/report/<host>/`: `light.png`, `baseline.png` (rule-based theme injected), `darkreader.png`, `dp.png` (real extension, second visit), and for `ownDark` also `real-dark.png`, plus `meta.json` (`applied`, `failed: {file: reason}`). Page loads are spaced >= 1.1 s per host and robots.txt is respected.

## Baseline (regression) set

```
node baseline.js add https://example.org/ [--id name]   # offline copy (DOM without scripts + assets)
node baseline.js add-pdf file.pdf --id name [--page N]
node baseline.js approve [id,id] [--ext dir]            # record the current look as the approved one
node baseline.js check [id,id] [--ext dir]              # compare with it; exit 1 on a regression
```

`eval/baseline/config.json` lists the items and the limits: texts may move by CIEDE2000 5, large surfaces and pixels by 3 (the formula understates differences between dark shades), no text may fall below 4.5:1, at most 1% of the pixels may change visibly. An item that differs is themed a second time in a fresh browser; only a difference that repeats is a regression. The saved copies (`eval/baseline/items/`) are third-party pages and stay local. `snapshot.js` makes the copies; `fetch-review-pdfs.mjs` downloads the public PDFs of `review-pdfs.json` for the report; `sheet.js` joins PNGs into one contact sheet.

## All commands of the project

From the repo root (`eval/` and `model/` steps too).

| Step | Command |
|---|---|
| Find sites with a native dark theme | `cd collector && node sites-check.js` |
| Collect light → dark color pairs | `node pairs.js` |
| Split by site, train, export | `cd model && .venv/Scripts/python.exe split.py && .venv/Scripts/python.exe train.py && .venv/Scripts/python.exe export.py` |
| Evaluate | `node eval/predict.js && model/.venv/Scripts/python.exe eval/metrics.py` |
| Dark Reader comparison | `cd collector && node darkreader-pairs.js`, then `node eval/predict.js --pairs eval/data/darkreader-pairs.jsonl --out eval/data/predictions-dr.jsonl` and `eval/metrics.py --in … --append` |
| Review report (sites, PDFs, speed, extension zip) in one command | `cd collector && node make-report.mjs` |
| Test zip with the day in its version (made by the report too) | `cd collector && node dated-zip.mjs` |
| Colors of a button or link at rest and while hovered | `cd collector && node hover-check.mjs <url> --text "<label>"` |
| Do slides and cards still move smoothly with the extension on? | `cd collector && node motion-check.mjs <url> --find "<text in the section>" [--hover "<selector>"] [--click "<selector>"]` |
| Do pictures blended with the light page (multiply) turn dark while loading? | `cd collector && node blend-frames.mjs <url> [--scroll]` |
| Are menus, dialogs and tabs dark in the first frame they open in? | `cd collector && node open-check.mjs` |
| When do pictures show, and how long are the frames, extension off and on | `cd collector && node image-times.mjs <url>... [--runs 3]` |
| How long do our own functions take while a page opens and scrolls | `cd collector && node func-times.mjs <url>... [--slow] [--names all] [--top N]` |
| What Firefox itself does under our code (styles, layout, each DOM read), from its own profiler | `cd collector && node gecko-profile.mjs <url> [--scroll] [--under function] [--top N]` |
| When does a visitor see the final theme, two versions in turns (first and later visit) | `cd collector && node theme-times.mjs <url>... --ref <revision or folder> [--rounds 3]` (alone, on AC) |
| How do pages of any PDF look in the dark viewer (pictures, light and dark) | `cd collector && node pdf-sheet.mjs <file.pdf>[:1,3 or :all]... [--light]` |
| Which step of darkening a PDF page is slow, and is the result the same picture | `cd collector && node pdf-profile.mjs <id>:<page>... [--hash]` |
| How much of our time is pure calculation that another thread could do | `cd collector && node thread-share.mjs <url>...` |
| "Force dark theme" on sites with their own dark theme | `cd collector && node force-check.mjs <url>...` (same look from a light and a dark browser preference) |
| End-to-end check in Firefox | `cd collector && node ext-check.js <url>` |
| Text contrast on the themed page (4.19) | `cd collector && node text-contrast.js <url> [--full]` |
| Quality sweep of many sites at once (skip list, robots.txt, contrast, contact sheets) | `cd collector && node sweep.mjs <url>...` or `--file list.txt` (`--again` repeats swept sites, never bot-check ones) |
| Computed colors of elements (debug) | `cd collector && node style-peek.js <url> "<selector>"` |
| PDF viewer check (Phase 7) | `cd extension && node scripts/vendor-pdfjs.mjs`, then `cd collector && node make-test-pdfs.mjs && node pdf-check.js` |
| Baseline check (approved pages and PDFs, saved offline) | `cd collector && node baseline.js check` (exit 1 on a regression); `add <url>`, `add-pdf <file> --id <name>`, `approve [ids]`; limits in `eval/baseline/config.json` |
| Where our loading time goes on a saved page, two versions in turns | `cd collector && node phase-compare.mjs <baseline id> --ref <extension folder>` |
| Cost on animated pages: fps, CPU, our script time (4.80) | `cd collector && node perf-check.js <url> [--slow] [--headful]` |
| Is a wrong "has its own dark theme" verdict avoided, and forgotten when it happened (4.160) | `cd collector && node native-check.mjs` (`--dark <url>`: a dark site must stay untouched) |
| Re-theme stability check (4.12) | `cd collector && node retheme-check.js` |
| Big background surfaces, light → mapped dark | `cd collector && node bg-probe.js <url>` |
| Sites without a dark theme (5.0) | `cd collector && node light-only-eval.js` (+ `--no-ext --out ../eval/data/light-only-reference.json`), then `node eval/light-only-table.js` → `eval/RESULTS-light-only.md` |

Tests: `cd extension && npm test`, `cd collector && npm test`, `cd model && .venv/Scripts/python.exe -m pytest`.
