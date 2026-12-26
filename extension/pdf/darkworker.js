// Worker of the PDF viewer (7.39): darkens page pixels off the main thread, see pagedark.js.
// In: { id, page } or { id, deck } (answer to a question). Out: { id, data, info }, { id, ask: 'deck' } or { id, error }.
import { darkenPage } from './pagedark.js';

const waiting = new Map(); // id -> resolves with the look of the deck's dark slides
self.onmessage = async ({ data: msg }) => {
  const { id, page } = msg;
  if (!page) {
    const answer = waiting.get(id);
    waiting.delete(id);
    if (answer) answer(msg.deck);
    return;
  }
  const askDeck = () => new Promise((resolve) => {
    waiting.set(id, resolve);
    self.postMessage({ id, ask: 'deck' });
  });
  try {
    const t0 = performance.now();
    const info = await darkenPage(page, askDeck);
    info.ms = Math.round(performance.now() - t0);
    self.postMessage({ id, data: page.data, info }, [page.data.buffer]);
  } catch (e) {
    self.postMessage({ id, error: String((e && e.message) || e) });
  }
};
