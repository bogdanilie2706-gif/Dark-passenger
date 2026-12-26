// Dark Passenger PDF viewer (7.39): Mozilla's PDF.js viewer (vendor/, unmodified) with dark pages.
// Runs between pdf.mjs and viewer.mjs: sets the viewer's options, wraps getDocument() so that pages
// are darkened before they are shown (darkener.js), and adds two buttons to the toolbar.
// ?src=<url>: the PDF (?file= is the old name); &dark=0: original colors.
import { createDarkener } from './darkener.js';

/* global pdfjsLib */
const root = document.documentElement;
const params = new URLSearchParams(location.search);
const file = params.get('src') ?? params.get('file');
const here = (p) => new URL(p, import.meta.url).href;
let dark = params.get('dark') !== '0';
let app = null;

// The viewer opens ?file= itself and refuses PDFs of other sites: it must not see that name.
if (params.has('file')) {
  params.delete('file');
  params.set('src', file);
  history.replaceState(null, '', `?${params}${location.hash}`);
}

const OPTIONS = {
  defaultUrl: '', // we open the PDF below
  disablePreferences: true,
  viewerCssTheme: 2, // dark toolbar
  annotationEditorMode: -1, // no drawing tools: their colors are made for white paper
  enableScripting: false, // scripts inside PDFs do not run
  enableHWA: false, // the pixels of every page are read back
  enableWebGPU: false,
  enableDetailCanvas: false, // pages are darkened whole: a cut-out has other neighbours, so other colors
  maxCanvasPixels: 2 ** 23, // sharp up to about 300% on A4; a bigger zoom is stretched
  workerSrc: here('vendor/build/pdf.worker.mjs'),
  cMapUrl: here('vendor/web/cmaps/'),
  iccUrl: here('vendor/web/iccs/'),
  standardFontDataUrl: here('vendor/web/standard_fonts/'),
  wasmUrl: here('vendor/web/wasm/'),
  imageResourcesPath: here('vendor/web/images/'),
};

function showMessage(text, isError = true) {
  const m = document.createElement('p');
  m.id = 'dpMessage';
  m.setAttribute('role', 'alert');
  m.textContent = text;
  document.getElementById('dpMessage')?.remove();
  document.getElementById('viewerContainer').append(m);
  if (isError) root.dataset.error = text;
}

// 7.3: back to Firefox's viewer for this one load (the background lets it through once).
async function toFirefoxViewer(replace) {
  if (!file || !/^https?:/i.test(file)) return;
  try {
    await browser.runtime.sendMessage({ type: 'dp-pdf-bypass', url: file });
  } catch { /* not an extension context (tests): just navigate */ }
  if (replace) location.replace(file); // Back skips this page
  else location.href = file;
}

const darkener = createDarkener(pdfjsLib, {
  isDark: () => dark,
  onPage: (n, info) => { root.dataset.info = JSON.stringify({ ...JSON.parse(root.dataset.info || '{}'), [n]: info }); },
});
const { getDocument } = pdfjsLib;
pdfjsLib.getDocument = (src) => {
  const task = getDocument(src);
  // 7.5: a PDF with a password goes to Firefox's viewer, which asks for it. We never handle passwords.
  Object.defineProperty(task, 'onPassword', {
    get: () => () => {
      root.dataset.fallback = 'password';
      showMessage('This PDF needs a password: opening it in Firefox\'s viewer…', false);
      toFirefoxViewer(true);
    },
    set() {},
  });
  task.promise.then((doc) => darkener.attach(doc), () => {}); // before the viewer's own then()
  return task;
};

function applyMode() {
  root.classList.toggle('dp-light', !dark);
  root.dataset.dark = dark ? '1' : '0';
  const label = document.getElementById('dpMode');
  label.textContent = dark ? 'Light page' : 'Dark page';
}

function setDark(on) {
  dark = on;
  root.dataset.rendered = '';
  applyMode();
  app.pdfViewer.refresh();
  // Thumbnails keep their picture until they are drawn again.
  const thumbs = app.pdfThumbnailViewer;
  for (let i = 0; i < app.pagesCount; i++) thumbs?.getThumbnail(i)?.reset?.();
  thumbs?.forceRendering?.();
}

function addButtons() {
  const button = (id, title, text, onClick) => {
    const b = document.createElement('button');
    b.id = id;
    b.type = 'button';
    b.className = 'dpButton';
    b.title = title;
    b.textContent = text;
    b.addEventListener('click', onClick);
    return b;
  };
  document.getElementById('toolbarViewerRight').prepend(
    button('dpMode', 'Switch between the dark and the original page', '', () => setDark(!dark)),
    button('dpOriginal', 'Open this PDF in Firefox\'s own viewer', 'Firefox viewer', () => toFirefoxViewer(false)),
  );
  applyMode();
}

// For the checks in collector/: "page@zoom" once the current page is drawn, with its text.
function markRendered() {
  const view = app.pdfViewer.getPageView(app.page - 1);
  root.dataset.pages = app.pagesCount;
  root.dataset.page = app.page;
  root.dataset.scale = app.pdfViewer.currentScale;
  const done = view && view.renderingState === 3 && view.textLayer?.div?.childElementCount !== undefined;
  root.dataset.rendered = done ? `${app.page}@${app.pdfViewer.currentScale}` : '';
  if (done && !root.dataset.firstMs) root.dataset.firstMs = Math.round(performance.now()); // 7.5: time to the first page
}

async function main() {
  await app.initializedPromise;
  const bus = app.eventBus;
  for (const name of ['pagerendered', 'textlayerrendered', 'pagechanging', 'scalechanging']) bus.on(name, () => setTimeout(markRendered, 0));
  if (!file) { showMessage('No PDF given (?src=<url>).'); return; }
  let url;
  try {
    url = new URL(file);
  } catch {
    showMessage('Not a valid PDF address.');
    return;
  }
  // 7.5: webRequest never sees file:// loads, so local PDFs stay in Firefox's viewer; an extension
  // page can't read them either. Say so instead of a fetch error.
  if (!/^https?:$/.test(url.protocol)) {
    showMessage(`Local files (${url.protocol}//) open in Firefox's own viewer: extensions can't read them.`);
    return;
  }
  try {
    await app.open({ url: url.href });
  } catch (e) {
    // 7.8: the server sent something that isn't a PDF (a login page when the session expired, an
    // error page): let Firefox load the address itself, so the reader sees that page.
    if (e && e.name === 'InvalidPDFException') {
      root.dataset.fallback = 'invalid';
      toFirefoxViewer(true);
      return;
    }
    if (!root.dataset.fallback) showMessage(`Could not open the PDF: ${e && e.message}`);
  }
}

document.addEventListener('webviewerloaded', () => {
  app = window.PDFViewerApplication;
  window.PDFViewerApplicationOptions.setAll(OPTIONS);
  addButtons();
  main().catch((e) => showMessage(String(e && e.message)));
}, { once: true });
