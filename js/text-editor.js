// Edit text: every line on the page becomes a button that opens its words for editing.
import { readLines } from './core/pdf-edit.js';
import { pageView } from './page-view.js';
import { dialog, h } from './ui.js';

const hex = (r, g, b) => `#${[r, g, b].map((v) => v.toString(16).padStart(2, '0')).join('')}`;

/** Paper colour is the most common colour round the line; ink is the one furthest from it. */
function colours(canvas, box) {
  const x = Math.max(0, Math.floor(box.x * canvas.width) - 2);
  const y = Math.max(0, Math.floor(box.y * canvas.height) - 2);
  const w = Math.max(1, Math.min(canvas.width - x, Math.ceil(box.w * canvas.width) + 4));
  const height = Math.max(1, Math.min(canvas.height - y, Math.ceil(box.h * canvas.height) + 4));
  const { data } = canvas.getContext('2d').getImageData(x, y, w, height);
  const counts = new Map();
  for (let i = 0; i < data.length; i += 4) {
    const key = (data[i] << 16) | (data[i + 1] << 8) | data[i + 2];
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  const split = (key) => [key >> 16, (key >> 8) & 255, key & 255];
  const paper = split([...counts].reduce((a, b) => (b[1] > a[1] ? b : a))[0]);
  let ink = paper;
  let best = -1;
  for (const key of counts.keys()) {
    const colour = split(key);
    const distance = colour.reduce((sum, v, i) => sum + (v - paper[i]) ** 2, 0);
    if (distance > best) [ink, best] = [colour, distance];
  }
  return { paper: hex(...paper), color: best < 900 ? '#000000' : hex(...ink) };
}

export function textEditor(doc, onChange) {
  const edits = new Map(); // "page:line" -> edit
  const layer = h('div.stage-layer.lines');
  const note = h('p.note', {}, 'Tap a line to change its words, size or colour. Urdu and Arabic can be typed too.');
  let canvas = null;
  let lines = [];

  const view = pageView(doc, {
    layer,
    onShow: async (shown) => {
      const read = await readLines(doc, shown.page);
      if (!shown.current()) return;
      ({ canvas } = shown);
      lines = read;
      note.textContent = lines.length
        ? 'Tap a line to change its words, size or colour. Urdu and Arabic can be typed too.'
        : 'This page has no text that can be edited. It may be a scan: run Scan to text (OCR) first and save a searchable PDF.';
      draw();
    },
  });

  function draw() {
    layer.replaceChildren(...lines.map((line) => {
      const edit = edits.get(`${view.page()}:${line.index}`);
      const el = h(edit ? 'button.line.edited' : 'button.line', { type: 'button', 'aria-label': `Edit: ${edit?.text ?? line.text}`, onclick: () => open(line) });
      el.style.cssText = `left:${line.box.x * 100}%;top:${line.box.y * 100}%;width:${line.box.w * 100}%;height:${line.box.h * 100}%`;
      if (edit) {
        el.style.background = edit.paper;
        const scale = view.sheet.clientHeight * (line.box.h / (1.2 * line.size)); // screen pixels for one PDF point
        const words = h('span', { dir: 'auto' }, edit.text);
        words.style.cssText = `${line.rtl ? 'right' : 'left'}:0;color:${edit.color};font:${edit.italic ? 'italic ' : ''}${edit.bold ? 700 : 400} ${edit.size * scale}px/1 ${{ sans: 'Arial,sans-serif', serif: '"Times New Roman",serif', mono: '"Courier New",monospace' }[line.family]}`;
        if (Math.abs(line.angle) < 0.01) el.append(words);
      }
      return el;
    }));
  }

  function open(line) {
    const key = `${view.page()}:${line.index}`;
    const found = colours(canvas, line.box);
    const start = edits.get(key) ?? { text: line.text, size: Math.round(line.size * 10) / 10, bold: line.bold, italic: line.italic, ...found };
    const words = h('input', { id: 'edit-words', value: start.text, dir: 'auto', autocomplete: 'off' });
    const size = h('input', { id: 'edit-size', type: 'number', value: start.size, min: 2, max: 300, step: 'any' });
    const color = h('input', { id: 'edit-color', type: 'color', value: start.color });
    const bold = h('input', { type: 'checkbox', checked: start.bold });
    const italic = h('input', { type: 'checkbox', checked: start.italic });
    const done = (text) => {
      edits.set(key, {
        page: view.page(), line, lines, text, size: Math.min(300, Math.max(2, Number(size.value) || line.size)),
        bold: bold.checked, italic: italic.checked, color: color.value, paper: start.paper,
      });
      finish();
    };
    const finish = () => {
      box.close();
      onChange();
      draw();
      layer.children[line.index]?.focus();
    };
    const box = dialog('Edit this line', h('form.stack', { onsubmit: (event) => {
      event.preventDefault();
      done(words.value);
    } },
    h('div.field', {}, h('label', { htmlFor: 'edit-words' }, 'Words'), words),
    h('div.edit-row', {},
      h('div.field', {}, h('label', { htmlFor: 'edit-size' }, 'Size'), size),
      h('div.field', {}, h('label', { htmlFor: 'edit-color' }, 'Colour'), color),
      h('label.check', {}, bold, 'Bold'), h('label.check', {}, italic, 'Italic')),
    h('div.dialog-actions', {},
      h('button.button.primary', { type: 'submit' }, 'Apply'),
      h('button.button', { type: 'button', onclick: () => done('') }, 'Delete line'),
      edits.has(key) && h('button.button', { type: 'button', onclick: () => { edits.delete(key); finish(); } }, 'Undo change')),
    h('p.note', {}, 'The new words use a standard font close to the original. Other lines do not move.')));
    words.focus();
  }

  view.show(1);
  return {
    element: h('section.panel', {}, h('div.section-head', {}, view.nav), note, view.sheet),
    plan: () => ({ edits: [...edits.values()] }),
    destroy: view.destroy,
  };
}
