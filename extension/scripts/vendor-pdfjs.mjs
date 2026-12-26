// Copies Mozilla's PDF.js viewer into pdf/vendor/ (unmodified) and writes pdf/viewer.html from its page.
// Needs the release zip pdfjs-6.5.438-dist.zip from https://github.com/mozilla/pdf.js/releases, unpacked
// into a folder `dist` beside it. Usage (in extension/): node scripts/vendor-pdfjs.mjs [folder of the zip]
import { cp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const VERSION = '6.5.438';
const ZIP_SHA256 = 'fcbe9ba21d9911843e3502adc178a7f549a524a4055f887bedc942e5490c6ba1';
const ext = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const from = path.resolve(process.argv[2] || path.join(ext, '..', 'collector', 'out', 'pdfjs-release'));
const src = path.join(from, 'dist');
const dst = path.join(ext, 'pdf', 'vendor');
const sha = (buf) => createHash('sha256').update(buf).digest('hex');

if (sha(await readFile(path.join(from, `pdfjs-${VERSION}-dist.zip`))) !== ZIP_SHA256) throw new Error('the zip is not the expected release');

// Left out: source maps, the sample PDF, the debugger, scripting (sandbox, quickjs). The picture decoders
// are WebAssembly (JPEG 2000 takes 25 s and more in their JavaScript versions, which stay as a fallback).
const LANGUAGES = ['cs', 'de', 'en-US', 'es-ES', 'fr', 'hu', 'it', 'ja', 'nl', 'pl', 'pt-BR', 'pt-PT', 'ro', 'ru', 'tr', 'uk', 'zh-CN'];
const all = async (dir) => (await readdir(path.join(src, dir))).sort().map((f) => `${dir}/${f}`);
const files = [
  'LICENSE', 'build/pdf.mjs', 'build/pdf.worker.mjs', 'web/viewer.mjs', 'web/viewer.css',
  ...await all('web/images'), ...await all('web/cmaps'), ...await all('web/standard_fonts'), ...await all('web/iccs'),
  ...(await all('web/wasm')).filter((f) => /^web\/wasm\/((jbig2|openjpeg|qcms_bg)\.wasm|.*_nowasm_fallback\.js|LICENSE_(PDFJS_)?(JBIG2|OPENJPEG|QCMS))$/.test(f)),
  ...LANGUAGES.map((l) => `web/locale/${l}/viewer.ftl`),
];
await rm(dst, { recursive: true, force: true });
const sums = [];
for (const f of files) {
  await mkdir(path.dirname(path.join(dst, f)), { recursive: true });
  await cp(path.join(src, f), path.join(dst, f));
  sums.push(`${sha(await readFile(path.join(dst, f)))}  ${f}`);
}
// sha256sum format, so a reviewer can check the files against the release zip (release/README.md).
await writeFile(path.join(dst, 'VERSION'), `PDF.js ${VERSION} (Apache-2.0), copied unmodified from pdfjs-${VERSION}-dist.zip by scripts/vendor-pdfjs.mjs\n${sums.join('\n')}\n`);

// The page: Mozilla's viewer.html with our script between theirs and our style after theirs.
let html = (await readFile(path.join(src, 'web', 'viewer.html'), 'utf8')).replace(/\r\n/g, '\n');
const swap = (a, b) => {
  if (html.split(a).length !== 2) throw new Error(`viewer.html: "${a}" is not there exactly once`);
  html = html.replace(a, () => b);
};
swap('<title>PDF.js viewer</title>', `<title>PDF · Dark Passenger</title>\n    <!-- Mozilla's viewer.html of PDF.js ${VERSION}, written by scripts/vendor-pdfjs.mjs: other paths, plus viewer.css and viewer.js of Dark Passenger. -->`);
swap('href="locale/locale.json"', 'href="locale.json"');
swap('src="../build/pdf.mjs" type="module"></script>', 'src="vendor/build/pdf.mjs" type="module"></script>\n<script src="viewer.js" type="module"></script>');
swap('<link rel="stylesheet" href="viewer.css" />', '<link rel="stylesheet" href="vendor/web/viewer.css" />\n    <link rel="stylesheet" href="viewer.css" />');
swap('src="viewer.mjs"', 'src="vendor/web/viewer.mjs"');
await writeFile(path.join(ext, 'pdf', 'viewer.html'), html);
const paths = Object.fromEntries(LANGUAGES.map((l) => [l.toLowerCase(), `vendor/web/locale/${l}/viewer.ftl`]));
for (const [short, l] of [['es', 'es-ES'], ['pt', 'pt-PT'], ['zh', 'zh-CN'], ['en', 'en-US']]) paths[short] = `vendor/web/locale/${l}/viewer.ftl`;
await writeFile(path.join(ext, 'pdf', 'locale.json'), JSON.stringify(paths, null, 1) + '\n');
console.log(`PDF.js ${VERSION}: ${files.length} files -> ${path.relative(ext, dst)}`);
