// Darkens one rendered PDF page (7.2, 7.39). Runs in a worker (darkworker.js), so scrolling stays
// smooth while a page is worked on; it only needs pixels and boxes, nothing from PDF.js or the DOM.
import './darken.js'; /* global DPPdfDark, DPPdfScan */
import './scan.js';

const SHADING_MIN_AREA = 0.05; // of the page
export const SHADING_DARK_L = 0.45; // mean OKLab L below this: the panel is already dark
const BAND_WIDTH = 0.95; // of the page: a dark band from edge to edge (a footer) is kept whatever its height (7.36)
const BAND_MIN_HEIGHT = 0.02;
const BAND_DARK_SHARE = 0.7; // a band holds a line of text and a logo, which take more of it (7.41)
const FILL_DARK_SHARE = 0.85; // a flat fill is kept when this share of it is darker than SHADING_DARK_L
const LABEL_MIN_AREA = 0.002; // of the page: a dark label box on a vivid fill (7.46)
const LABEL_MIN_SIDE = 12; // px
const OCR_TEXT = 0.1; // of the page: with less recognized text on it a page-wide picture is a map or a photo (7.49)
const LAYER_MIN = 8; // px: smaller pictures are left alone

// Draws a see-through or turned picture alone, as it lies on the page, onto a canvas whose corner is at (x, y).
function drawLayer(ctx, d, x, y) {
  const { layer, m } = d;
  ctx.setTransform(m[0] / layer.w, m[1] / layer.w, -m[2] / layer.h, -m[3] / layer.h, m[2] + m[4] - x, m[3] + m[5] - y);
  ctx.drawImage(layer.source, 0, 0);
  ctx.setTransform(1, 0, 0, 1, 0, 0);
}
// The picture alone on white paper, as RGBA pixels.
function flatLook(layer) {
  const ctx = new OffscreenCanvas(layer.w, layer.h).getContext('2d', { willReadFrequently: true });
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, layer.w, layer.h);
  ctx.drawImage(layer.source, 0, 0);
  return ctx.getImageData(0, 0, layer.w, layer.h).data;
}

/**
 * Darkens the RGBA pixels `data` (w x h) in place. All boxes are [x0, y0, x1, y1] in these pixels:
 * images [{ box, order, m: matrix of the unit square, layer: { source, w, h, turned } | null }],
 * shadings, fills [box], whites [{ box, order }], text [box], scan { box, ocr } when one picture is the page (7.49). `getDeck` (async) gives the look of the
 * document's dark slides; it is only asked when the page has no dark panel of its own.
 * Returns what was found, for the tests.
 */
export async function darkenPage({ data, w, h, images, shadings, fills, whites, text: textBoxes, scan }, getDeck) {
  const info = {};
  const scanned = () => {
    const found = DPPdfScan.darkenScan(data, w, h, scan.box);
    if (found) Object.assign(info, { scan: found.paper.toFixed(2), images: found.kept.filter((p) => p.kind).length });
    return !!found;
  };
  if (scan && (!scan.ocr || textBoxes.reduce((s, t) => s + (t[2] - t[0]) * (t[3] - t[1]), 0) >= OCR_TEXT * w * h) && scanned()) return info;
  // Photos stay as they are; flat graphics on white (logos, icons, diagrams) are darkened (7.11).
  const skip = [];
  let flat = 0;
  const solid = []; // photos without see-through parts, and dark panels
  const shadows = [];
  const cutouts = [];
  const backdrops = []; // faded photos under the text: paper (7.36)
  const covered = []; // photos with white shapes drawn over them later
  for (const d of images) {
    const r = d.layer ? d.box : DPPdfDark.framedPart(data, w, h, d.box); // without its own white margins
    const at = [Math.max(0, Math.floor(r[0])), Math.max(0, Math.floor(r[1]))];
    at.push(Math.min(w, Math.ceil(r[2])) - at[0], Math.min(h, Math.ceil(r[3])) - at[1]);
    const layered = at[2] >= LAYER_MIN && at[3] >= LAYER_MIN && d.layer;
    let parts = null; // the photos of a page flattened into one picture (7.43)
    let look = [data, w, h, r]; // where to see whether it is a flat graphic
    if (layered) {
      const lctx = new OffscreenCanvas(at[2], at[3]).getContext('2d', { willReadFrequently: true });
      drawLayer(lctx, d, at[0], at[1]);
      const layer = lctx.getImageData(0, 0, at[2], at[3]).data;
      // A shadow is part of the page under it: the page is darkened, then shaded again (7.34).
      if (DPPdfDark.isSoftShadow(layer, at[2], at[3])) { shadows.push({ layer, at }); continue; }
      // The box of a turned picture holds much of the page around it: look at the picture alone.
      if (layered.turned) look = [flatLook(layered), layered.w, layered.h, [0, 0, layered.w, layered.h]];
    }
    const later = () => images.filter((o) => o.order > d.order).map((o) => o.box);
    if (!layered && DPPdfDark.isPaleBackdrop(data, w, h, r, textBoxes, later())) {
      flat++;
      backdrops.push({ r, over: later() });
    } else if ((DPPdfDark.isFlatGraphic(...look) && !DPPdfDark.isQrCode(...look)) || (!layered && (DPPdfDark.isPageDrawing(data, w, h, r, textBoxes) || DPPdfDark.isOverwrittenPaper(data, w, h, r, textBoxes)))) flat++;
    else if ((parts = layered ? null : DPPdfDark.pagePhotos(data, w, h, d.box, textBoxes))) {
      flat++;
      for (const p of parts) {
        skip.push(p.box);
        if (p.cut) covered.push({ r: p.box, over: [p.box] });
        else solid.push(p.box);
      }
    } else {
      skip.push(r);
      if (layered) cutouts.push({ d, r });
      else {
        solid.push(r);
        const over = whites.filter((f) => f.order > d.order).map((f) => f.box).filter((c) => c[0] < r[2] && c[2] > r[0] && c[1] < r[3] && c[3] > r[1]);
        if (over.length) covered.push({ r, over });
      }
    }
  }
  const photos = skip.slice();
  info.flatImages = flat;
  // Big gradient panels that are already dark stay as designed (7.9, JBL guide): like photos.
  const pageArea = w * h;
  let darkShadings = 0;
  const panels = []; // designed dark gradient panels
  // The paper of a page with dark panels takes their mean tone (7.10, owner on the JBL guide: "keep
  // the same theme as the other slides"), so white and dark panels read as one design.
  const tone = [0, 0, 0];
  let toneW = 0;
  for (const r of shadings) {
    const area = (r[2] - r[0]) * (r[3] - r[1]);
    if (area < SHADING_MIN_AREA * pageArea) continue;
    if (DPPdfDark.meanL(data, w, h, r) >= SHADING_DARK_L) continue;
    const lab = DPPdfDark.meanLab(data, w, h, r);
    if (lab) { for (let i = 0; i < 3; i++) tone[i] += lab[i] * area; toneW += area; }
    skip.push(r);
    solid.push(r);
    panels.push(r);
    darkShadings++;
  }
  info.darkShadings = darkShadings;
  // Big flat fills that are already dark (a slide's deep blue background) stay too, with their
  // white text (7.12); a dark fill mostly covered by light cards later is not kept (FILL_DARK_SHARE).
  let darkFills = 0;
  let grayLabels = 0;
  for (const r of fills) {
    const area = (r[2] - r[0]) * (r[3] - r[1]);
    const band = r[2] - r[0] >= BAND_WIDTH * w && r[3] - r[1] >= BAND_MIN_HEIGHT * h;
    const label = area < SHADING_MIN_AREA * pageArea && !band;
    if (label && textBoxes.some((t) => t[0] >= r[0] - 2 && t[2] <= r[2] + 2 && t[1] >= r[1] - 4 && t[3] <= r[3] + 4) && DPPdfDark.isGrayLabel(data, w, h, r)) {
      skip.push(r);
      solid.push(r);
      const i = ((Math.floor(r[1]) + 2) * w + Math.round((r[0] + r[2]) / 2)) * 4;
      covered.push({ r, over: [r], fill: Math.min(data[i], data[i + 1], data[i + 2]) }); // the paper at its round corners
      grayLabels++;
      continue;
    }
    if (label && !(area >= LABEL_MIN_AREA * pageArea && Math.min(r[2] - r[0], r[3] - r[1]) >= LABEL_MIN_SIDE && DPPdfDark.isOnVividFill(data, w, h, r))) continue;
    if (skip.some((s) => s[0] <= r[0] && s[1] <= r[1] && s[2] >= r[2] && s[3] >= r[3])) continue;
    // With a photo on it, the text takes more of what is left (7.45).
    const onPanel = photos.filter((s) => s[0] >= r[0] - 2 && s[2] <= r[2] + 2 && s[1] >= r[1] - 2 && s[3] <= r[3] + 2 && (s[2] - s[0]) * (s[3] - s[1]) >= 0.3 * area && (s[2] - s[0]) * (s[3] - s[1]) <= 0.8 * area);
    if (DPPdfDark.darkShare(data, w, h, r, SHADING_DARK_L, onPanel) < (band || label || onPanel.length ? BAND_DARK_SHARE : FILL_DARK_SHARE)) continue;
    const lab = DPPdfDark.meanLab(data, w, h, r);
    if (lab && area >= SHADING_MIN_AREA * pageArea) { for (let i = 0; i < 3; i++) tone[i] += lab[i] * area; toneW += area; }
    skip.push(r);
    solid.push(r);
    darkFills++;
  }
  info.darkFills = darkFills;
  info.grayLabels = grayLabels;
  let paper;
  let deckBack = null; // the gradient of the deck's dark slides, for this light one
  if (toneW) paper = DPPdfDark.paperTone(tone.map((v) => v / toneW));
  else {
    const deck = await getDeck();
    if (deck) paper = DPPdfDark.paperTone(deck.tone);
    if (deck && deck.back && w > h && DPPdfDark.isPaper(data, w, h)) deckBack = deck.back;
  }
  info.paper = paper ? paper.map((v) => v.toFixed(3)).join(',') : '';
  // Light panels between dark gradient ones get the same background and ink (7.24).
  const backs = panels.map((r) => DPPdfDark.panelBackground(data, w, h, r));
  const twins = DPPdfDark.lightPanels(data, w, h, panels).filter((t) => backs[t.like]);
  if (deckBack) { backs.push(deckBack); twins.push({ rect: [0, 0, w, h], like: backs.length - 1 }); }
  for (const b of backdrops) DPPdfDark.muteBackdrop(data, w, h, b.r, b.over);
  info.backdrops = backdrops.length;
  const before = data.slice();
  DPPdfDark.darkenPixels(data, w, h, skip, paper);
  for (const r of solid) DPPdfDark.trimEdges(before, data, w, h, r, paper);
  for (const c of covered) DPPdfDark.uncoverPaper(before, data, w, h, c.r, c.over, paper, c.fill);
  for (const s of shadows) DPPdfDark.blendLayer(before, data, w, h, s.layer, s.at, skip, paper, true);
  // Around and inside cut-out pictures the page shows: dark, not the white they were drawn on (7.33).
  if (cutouts.length) {
    const lctx = new OffscreenCanvas(w, h).getContext('2d', { willReadFrequently: true });
    for (const c of cutouts) drawLayer(lctx, c.d, 0, 0);
    const x0 = Math.max(0, Math.floor(Math.min(...cutouts.map((c) => c.r[0]))));
    const y0 = Math.max(0, Math.floor(Math.min(...cutouts.map((c) => c.r[1]))));
    const x1 = Math.min(w, Math.ceil(Math.max(...cutouts.map((c) => c.r[2]))));
    const y1 = Math.min(h, Math.ceil(Math.max(...cutouts.map((c) => c.r[3]))));
    const layer = lctx.getImageData(x0, y0, x1 - x0, y1 - y0).data;
    // Outside the cut-outs' own boxes nothing is touched: keep = the solid photos there.
    DPPdfDark.blendLayer(before, data, w, h, layer, [x0, y0, x1 - x0, y1 - y0], solid, paper, false, cutouts.map((c) => c.r));
    DPPdfDark.unmatte(before, data, w, h, layer, [x0, y0, x1 - x0, y1 - y0], solid);
  }
  info.cutouts = cutouts.length;
  info.shadows = shadows.length;
  for (const t of twins) {
    DPPdfDark.paintPanel(before, data, w, t.rect, backs[t.like], skip);
    if (!deckBack) DPPdfDark.joinPanels(data, w, h, t.rect);
  }
  info.twinPanels = twins.length;
  info.whiteGlyphs = DPPdfDark.keepWhiteGlyphs(before, data, w, h, photos, textBoxes);
  info.unifiedText = textBoxes.length ? DPPdfDark.unifyText(before, data, w, h, textBoxes, photos, paper) : 0;
  info.images = skip.length;
  return info;
}
