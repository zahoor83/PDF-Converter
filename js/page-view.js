// Page picture with previous and next buttons, shared by Edit text and Annotate.
import { renderPage } from './core/pdf.js';
import { h, iconButton, toast } from './ui.js';

export function pageView(doc, { layer, onShow }) {
  let page = 1;
  let turn = 0;
  let destroyed = false;
  const label = h('span.stage-page');
  const back = iconButton('left', 'Previous page', () => show(page - 1));
  const next = iconButton('right', 'Next page', () => show(page + 1));
  const sheet = h('div.stage-sheet', {}, layer);

  async function show(number) {
    page = Math.min(doc.numPages, Math.max(1, number));
    label.textContent = `Page ${page} of ${doc.numPages}`;
    back.disabled = page === 1;
    next.disabled = page === doc.numPages;
    const mine = ++turn;
    layer.replaceChildren();
    try {
      const { canvas } = await renderPage(doc, page, { width: 1400, maxPixels: 3_000_000 });
      if (destroyed || mine !== turn) return;
      canvas.setAttribute('role', 'img');
      canvas.setAttribute('aria-label', `Page ${page}`);
      sheet.querySelector('canvas')?.remove();
      const ratio = canvas.width / canvas.height;
      sheet.style.aspectRatio = String(ratio);
      sheet.style.maxWidth = `min(100%, calc(74dvh * ${ratio}))`;
      sheet.prepend(canvas);
      await onShow({ page, canvas, ratio, current: () => !destroyed && mine === turn });
    } catch (error) {
      if (destroyed) return;
      console.error(error);
      toast('This page could not be shown.', 'error');
    }
  }

  return {
    nav: h('div.stage-nav', {}, back, label, next),
    sheet,
    show,
    page: () => page,
    destroy() {
      destroyed = true;
      doc.loadingTask.destroy();
    },
  };
}
