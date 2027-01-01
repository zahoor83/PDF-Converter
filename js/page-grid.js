// Thumbnails for Organize pages: reorder, rotate, delete.
import { renderPage } from './core/pdf.js';
import { h, iconButton } from './ui.js';

export function pageGrid(doc, onChange) {
  const original = () => Array.from({ length: doc.numPages }, (_, index) => ({ index, rotate: 0, removed: false }));
  let pages = original();
  const canvases = new Map();
  let queue = Promise.resolve();
  let destroyed = false;
  let dragged = null;

  const list = h('ul.pages');
  const count = h('h2');
  const element = h('section.panel', {},
    h('div.section-head', {}, count,
      h('button.button.small', { type: 'button', onclick: () => { pages.forEach((page) => { page.rotate = (page.rotate + 90) % 360; }); update(); } }, 'Rotate all'),
      h('button.button.small', { type: 'button', onclick: () => { pages.reverse(); update(); } }, 'Reverse order'),
      h('button.button.small', { type: 'button', onclick: () => { pages = original(); update(); } }, 'Reset')),
    list);

  // Only pages near the screen are drawn, one at a time, so long documents stay responsive.
  const observer = new IntersectionObserver((entries) => {
    for (const entry of entries) {
      if (!entry.isIntersecting) continue;
      observer.unobserve(entry.target);
      const index = Number(entry.target.dataset.page);
      if (canvases.has(index)) continue;
      canvases.set(index, null);
      queue = queue.then(async () => {
        if (destroyed) return;
        const { canvas } = await renderPage(doc, index + 1, { width: 240, maxPixels: 400_000 });
        canvases.set(index, canvas);
        list.querySelector(`[data-page="${index}"]`)?.replaceChildren(canvas);
        turn(pages.find((page) => page.index === index));
      }).catch((error) => console.warn(`Page ${index + 1} has no preview:`, error));
    }
  }, { rootMargin: '400px' });

  function turn(page) {
    const canvas = canvases.get(page.index);
    if (!canvas) return;
    const ratio = Math.min(124 / canvas.width, 140 / canvas.height);
    const sideways = page.rotate % 180 !== 0;
    const fit = sideways ? Math.min(1, 124 / (canvas.height * ratio), 140 / (canvas.width * ratio)) : 1;
    canvas.style.rotate = `${page.rotate}deg`;
    canvas.style.scale = String(fit);
  }

  function update() {
    onChange();
    render();
  }

  function move(from, to) {
    if (to < 0 || to >= pages.length || from === to) return;
    pages.splice(to, 0, ...pages.splice(from, 1));
    update();
  }

  function render() {
    const kept = pages.filter((page) => !page.removed).length;
    count.textContent = `${kept} of ${doc.numPages} page${doc.numPages === 1 ? '' : 's'} kept`;
    const focus = document.activeElement?.dataset?.key;
    list.replaceChildren(...pages.map((page, position) => {
      const number = page.index + 1;
      const sheet = h('div.sheet', { 'data-page': page.index }, canvases.get(page.index));
      const key = (name) => ({ 'data-key': `${name}-${page.index}` });
      const item = h(page.removed ? 'li.removed' : 'li', {
        draggable: true,
        ondragstart: (event) => {
          dragged = position;
          event.dataTransfer.setData('text/plain', `Page ${number}`);
          item.classList.add('dragging');
        },
        ondragend: () => {
          dragged = null;
          item.classList.remove('dragging');
        },
        ondrop: () => dragged !== null && move(dragged, position),
      }, sheet, h('span.page-label', {}, page.removed ? `Page ${number}, deleted` : `Page ${number}`),
      h('div.row-actions', {},
        iconButton('left', `Move page ${number} earlier`, () => move(position, position - 1), { disabled: position === 0, ...key('left') }),
        iconButton('rotate', `Rotate page ${number}`, () => { page.rotate = (page.rotate + 90) % 360; update(); }, key('rotate')),
        iconButton(page.removed ? 'undo' : 'trash', page.removed ? `Restore page ${number}` : `Delete page ${number}`, () => { page.removed = !page.removed; update(); }, key('delete')),
        iconButton('right', `Move page ${number} later`, () => move(position, position + 1), { disabled: position === pages.length - 1, ...key('right') })));
      if (!canvases.has(page.index)) observer.observe(sheet);
      return item;
    }));
    pages.forEach(turn);
    if (focus) list.querySelector(`[data-key="${focus}"]`)?.focus(); // keep the keyboard place after a move
  }

  render();
  return {
    element,
    plan: () => pages.filter((page) => !page.removed).map(({ index, rotate }) => ({ index, rotate })),
    destroy() {
      destroyed = true;
      observer.disconnect();
      doc.loadingTask.destroy();
    },
  };
}
