// Dark pages for the PDF.js viewer (7.38, 7.39), without changing Mozilla's files: page.render() of an
// opened document is wrapped, so a page counts as drawn only when it is dark. The viewer keeps a page's
// canvas hidden until then: no light page is ever shown. Printing keeps the original colors.
import { SHADING_DARK_L } from './pagedark.js';
/* global DPPdfDark */

const DECK_SAMPLE = 6; // pages looked at for the tone of a slide deck
const DECK_THUMB = 160; // px wide
const DECK_FILL_AREA = 0.6; // of the page: a slide background

/** `isDark()` is asked for every page that is drawn; `onPage(pageNumber, info)` hears what was found. */
export function createDarkener(pdfjsLib, { isDark, onPage = () => {} }) {
  const { OPS, Util, ImageKind, RenderingCancelledException } = pdfjsLib;
  const plain = new WeakMap(); // page -> its own render()
  let worker = null;
  let lastId = 0;
  const jobs = new Map(); // id -> { resolve, reject, getDeck }

  function start() {
    worker = new Worker(new URL('./darkworker.js', import.meta.url), { type: 'module' });
    worker.onmessage = async ({ data: msg }) => {
      const job = jobs.get(msg.id);
      if (!job) return;
      if (msg.ask) {
        const deck = await job.getDeck();
        worker.postMessage({ id: msg.id, deck });
        return;
      }
      jobs.delete(msg.id);
      if (msg.error) job.reject(new Error(msg.error));
      else job.resolve(msg);
    };
    worker.onerror = (e) => { // it could not even start: no page would ever show
      for (const job of jobs.values()) job.reject(new Error(e.message || 'the dark page worker failed'));
      jobs.clear();
      worker = null;
    };
  }
  // One page at a time: pages scrolled past meanwhile are dropped before their turn. Null = cancelled.
  let last = Promise.resolve();
  function send(page, getDeck, cancelled) {
    const turn = last.then(() => (cancelled() ? null : sendNow(page, getDeck)));
    last = turn.catch(() => {});
    return turn;
  }
  function sendNow(page, getDeck) {
    if (!worker) start();
    const id = ++lastId;
    return new Promise((resolve, reject) => {
      jobs.set(id, { resolve, reject, getDeck });
      worker.postMessage({ id, page }, [page.data.buffer]);
    });
  }

  // A picture's bitmap when it is see-through (a cut-out object, a shadow) or turned, else null.
  function layerOf(page, d) {
    try {
      const store = typeof d.src === 'string' ? (d.src.startsWith('g_') ? page.commonObjs : page.objs) : null;
      const obj = store ? (store.has(d.src) ? store.get(d.src) : null) : d.src;
      if (!obj || !(obj.width > 0 && obj.height > 0)) return null;
      let source = obj.bitmap || null;
      if (!source) {
        if (!obj.data || obj.kind !== ImageKind.RGBA_32BPP) return null;
        source = new OffscreenCanvas(obj.width, obj.height);
        source.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(obj.data), obj.width, obj.height), 0, 0);
      }
      const small = new OffscreenCanvas(32, 32).getContext('2d', { willReadFrequently: true });
      small.drawImage(source, 0, 0, 32, 32);
      const px = small.getImageData(0, 0, 32, 32).data;
      let clear = 0;
      for (let i = 3; i < px.length; i += 4) if (px[i] < 245) clear++;
      const turned = Math.min(Math.hypot(d.m[1], d.m[2]), Math.hypot(d.m[0], d.m[3])) > 0.01 * Math.hypot(...d.m.slice(0, 4));
      if (clear < 5 && !turned) return null;
      if (source instanceof OffscreenCanvas) source = source.transferToImageBitmap();
      return { source, w: obj.width, h: obj.height, turned };
    } catch { return null; } // a picture we cannot read stays a plain box
  }

  const shapes = new WeakMap(); // page -> promise of its boxes in PDF user space
  function shapesOf(page) {
    if (!shapes.has(page)) {
      shapes.set(page, (async () => {
        const [ops, text] = await Promise.all([page.getOperatorList(), page.getTextContent().catch(() => ({ items: [] }))]);
        return {
          scan: DPPdfDark.scanPicture(ops, OPS, page.view), images: DPPdfDark.imageDraws(ops, OPS), shadings: DPPdfDark.shadingRects(ops, OPS), fills: DPPdfDark.fillRects(ops, OPS), whites: DPPdfDark.whiteFills(ops, OPS),
          text: text.items.filter((it) => it.str && it.str.trim() && it.transform).map((it) => ({ width: it.width, transform: it.transform })),
        };
      })());
      shapes.get(page).catch(() => shapes.delete(page));
    }
    return shapes.get(page);
  }

  async function darken(doc, page, { canvas, viewport, transform }, cancelled) {
    const found = await shapesOf(page);
    if (cancelled()) return;
    const full = Util.transform(transform || [1, 0, 0, 1, 0, 0], viewport.transform); // PDF user space -> canvas pixels
    const toPx = (r) => {
      const pt = (x, y) => [full[0] * x + full[2] * y + full[4], full[1] * x + full[3] * y + full[5]];
      const [x0, y0] = pt(r[0], r[1]);
      const [x1, y1] = pt(r[2], r[3]);
      return [Math.min(x0, x1), Math.min(y0, y1), Math.max(x0, x1), Math.max(y0, y1)];
    };
    // Text runs (horizontal ones), for one ink color per run (7.25-7.27).
    const text = [];
    const across = viewport.scale * (transform ? transform[0] : 1);
    for (const it of found.text) {
      const m = Util.transform(full, it.transform);
      if (Math.abs(m[1]) > 0.1 * Math.abs(m[0]) || m[0] <= 0) continue;
      const fh = Math.hypot(m[2], m[3]);
      text.push([m[4], m[5] - 0.8 * fh, m[4] + it.width * across, m[5] + 0.2 * fh]);
    }
    const { width: w, height: h } = canvas;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    const job = {
      data: ctx.getImageData(0, 0, w, h).data, w, h, text, scan: found.scan && { box: toPx(found.scan.box), ocr: found.scan.ocr },
      images: found.images.map((d) => ({ box: toPx(d.box), order: d.order, m: Util.transform(full, d.m), layer: layerOf(page, d) })),
      shadings: found.shadings.map(toPx), fills: found.fills.map(toPx), whites: found.whites.map((f) => ({ box: toPx(f.box), order: f.order })),
    };
    const done = await send(job, () => deckTone(doc), cancelled);
    if (!done || cancelled()) return;
    const { data, info } = done;
    ctx.putImageData(new ImageData(data, w, h), 0, 0);
    onPage(page.pageNumber, info);
  }

  // Light slides take the background tone of the deck's own dark slides (7.20). Looks at up to
  // DECK_SAMPLE landscape pages once per document, as small thumbnails. Resolves to
  // { tone: OKLab color, back: the background of its first gradient slide or null } or null (7.24).
  const decks = new WeakMap();
  function deckTone(doc) {
    if (!decks.has(doc)) decks.set(doc, findDeckTone(doc).catch(() => null));
    return decks.get(doc);
  }
  async function findDeckTone(doc) {
    const total = doc.numPages;
    if (total < 2) return null;
    const count = Math.min(DECK_SAMPLE, total);
    const pages = [...new Set(Array.from({ length: count }, (_, i) => 1 + Math.round((i * (total - 1)) / (count - 1))))];
    const sum = [0, 0, 0];
    let found = 0;
    let back = null;
    for (const n of pages) {
      const page = await doc.getPage(n);
      const base = page.getViewport({ scale: 1 });
      if (base.width <= base.height) return null; // a document, not slides
      const ops = await page.getOperatorList();
      const t = base.transform;
      const isBig = (r) => {
        const w = Math.min(base.width, Math.abs((r[2] - r[0]) * t[0] + (r[3] - r[1]) * t[2]));
        const h = Math.min(base.height, Math.abs((r[2] - r[0]) * t[1] + (r[3] - r[1]) * t[3]));
        return w * h >= DECK_FILL_AREA * base.width * base.height;
      };
      const gradient = DPPdfDark.shadingRects(ops, OPS).some(isBig);
      if (!gradient && !DPPdfDark.fillRects(ops, OPS).some(isBig)) continue;
      const viewport = page.getViewport({ scale: DECK_THUMB / base.width });
      const c = document.createElement('canvas');
      c.width = Math.floor(viewport.width);
      c.height = Math.floor(viewport.height);
      const cx = c.getContext('2d', { willReadFrequently: true });
      await plain.get(page)({ canvas: c, canvasContext: cx, viewport }).promise;
      const data = cx.getImageData(0, 0, c.width, c.height).data;
      const box = [0, 0, c.width, c.height];
      if (DPPdfDark.darkShare(data, c.width, c.height, box, SHADING_DARK_L) < 0.6) continue;
      const lab = DPPdfDark.darkLab(data, c.width, c.height, SHADING_DARK_L);
      for (let i = 0; i < 3; i++) sum[i] += lab[i];
      if (gradient && !back) back = DPPdfDark.panelBackground(data, c.width, c.height, box);
      found++;
    }
    return found ? { tone: sum.map((v) => v / found), back } : null;
  }

  // What the viewer sees instead of the RenderTask of PDF.js. `isWorkerRendering` tells it that nothing
  // is on the canvas before the end, so it never shows a half-drawn (light) page.
  function darkTask(doc, page, params) {
    // PDF.js asks for an opaque canvas, where Firefox smooths letters with colored edges: wrong on dark
    // paper, and each of them would have to be read as a colored shape. The first request decides.
    params.canvas.getContext('2d', { willReadFrequently: true });
    const task = plain.get(page)(params);
    let stopped = null;
    let stop = null;
    const wrapper = {
      onContinue: null, onError: null, onFrame: null,
      isWorkerRendering: true,
      get separateAnnots() { return task.separateAnnots; },
      get imageCoordinates() { return task.imageCoordinates; },
      get recordedBBoxes() { return task.recordedBBoxes; },
      cancel(extraDelay = 0) {
        task.cancel(extraDelay);
        if (stopped) return;
        stopped = new RenderingCancelledException(`Rendering cancelled, page ${page.pageNumber}`, extraDelay);
        if (stop) { // drawn already, being darkened
          if (wrapper.onError) wrapper.onError(stopped);
          stop(stopped);
        }
      },
    };
    task.onContinue = (go) => (wrapper.onContinue ? wrapper.onContinue(go) : go());
    task.onError = (e) => { if (wrapper.onError) wrapper.onError(e); };
    wrapper.promise = task.promise.then(() => new Promise((resolve, reject) => {
      if (stopped) { reject(stopped); return; }
      stop = reject;
      darken(doc, page, params, () => !!stopped).then(resolve, (e) => {
        console.error(`Dark Passenger: page ${page.pageNumber} stays light: ${e && e.message}`);
        resolve();
      });
    })).finally(() => { stop = null; });
    return wrapper;
  }

  /** Wraps render() of every page of `doc`. */
  function attach(doc) {
    const getPage = doc.getPage.bind(doc);
    doc.getPage = async (n) => {
      const page = await getPage(n);
      if (!plain.has(page)) {
        plain.set(page, page.render.bind(page));
        page.render = (params) => (isDark() && params.canvas && (params.intent || 'display') === 'display'
          ? darkTask(doc, page, params) : plain.get(page)(params));
      }
      return page;
    };
  }

  return { attach };
}
