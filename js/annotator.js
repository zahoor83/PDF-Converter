// Annotate: pen, highlighter, box, line, arrow and text on top of the page.
import { arrowHead } from './core/pdf-edit.js';
import { pageView } from './page-view.js';
import { textDialog } from './stage.js';
import { icon } from './icons.js';
import { h } from './ui.js';

const SVG = 'http://www.w3.org/2000/svg';
const TOOLS = [['pen', 'Pen'], ['highlight', 'Highlight'], ['box', 'Box'], ['line', 'Line'], ['arrow', 'Arrow'], ['text', 'Text']];
const clamp = (value) => Math.min(1, Math.max(0, value));

export function annotator(doc, onChange) {
  let marks = [];
  let tool = 'highlight';
  let ratio = 1;
  const svg = document.createElementNS(SVG, 'svg');
  svg.setAttribute('preserveAspectRatio', 'none');
  const layer = h('div.stage-layer.draw', { 'aria-label': 'Drawing area' });

  const view = pageView(doc, {
    layer,
    onShow: (shown) => {
      ({ ratio } = shown);
      svg.setAttribute('viewBox', `0 0 1000 ${1000 / ratio}`);
      layer.append(svg);
      draw();
    },
  });

  const color = h('input', { id: 'mark-color', type: 'color', value: '#ffe14d', 'aria-label': 'Colour' });
  const width = h('select', { 'aria-label': 'Line thickness' }, [['0.002', 'Thin'], ['0.005', 'Medium'], ['0.01', 'Thick']].map(([value, text]) => h('option', { value, selected: value === '0.005' }, text)));
  const buttons = TOOLS.map(([id, text]) => h('button.button.small', { type: 'button', 'aria-pressed': String(id === tool), html: icon({ pen: 'sign', highlight: 'highlight', box: 'box', line: 'line', arrow: 'right', text: 'text' }[id]), onclick: () => {
    // Pale yellow suits a highlighter and nothing else, so the colour follows unless it was chosen by hand.
    if (!picked) color.value = id === 'highlight' ? '#ffe14d' : '#c8171e';
    tool = id;
    buttons.forEach((button, i) => button.setAttribute('aria-pressed', String(TOOLS[i][0] === id)));
  } }, text));
  let picked = false;
  color.addEventListener('input', () => { picked = true; });
  const undo = h('button.button.small', { type: 'button', html: icon('undo'), onclick: () => {
    const last = marks.findLastIndex((mark) => mark.page === view.page());
    if (last >= 0) marks.splice(last, 1);
    changed();
  } }, 'Undo');

  function changed() {
    onChange();
    draw();
  }

  /** SVG uses a 1000-wide page so that line thickness is the same in both directions. */
  function shape(mark) {
    const points = mark.points.map(([x, y]) => ({ x: x * 1000, y: (y * 1000) / ratio }));
    const [a] = points;
    const b = points.at(-1);
    const add = (tag, attributes) => {
      const el = document.createElementNS(SVG, tag);
      for (const [name, value] of Object.entries(attributes)) el.setAttribute(name, value);
      return el;
    };
    const box = { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), width: Math.abs(a.x - b.x), height: Math.abs(a.y - b.y) };
    const stroke = { fill: 'none', stroke: mark.color, 'stroke-width': mark.width * 1000, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' };
    if (mark.type === 'highlight') return add('rect', { ...box, fill: mark.color, style: 'mix-blend-mode:multiply' });
    if (mark.type === 'box') return add('rect', { ...box, ...stroke, 'stroke-linejoin': 'miter' });
    if (mark.type === 'text') return add('image', { href: mark.stamp.url, x: a.x, y: a.y, width: mark.stamp.w * 1000, height: (mark.stamp.h * 1000) / ratio });
    let path = `M${points.map((p) => `${p.x} ${p.y}`).join('L')}${points.length === 1 ? 'h.01' : ''}`;
    if (mark.type === 'arrow') path += arrowHead(a, b, mark.width * 1000).map((end) => `M${b.x} ${b.y}L${end.x} ${end.y}`).join('');
    return add('path', { d: path, ...stroke });
  }

  function draw(extra) {
    const visible = marks.filter((mark) => mark.page === view.page());
    undo.disabled = !visible.length;
    svg.replaceChildren(...visible.map(shape), ...(extra ? [shape(extra)] : []));
  }

  layer.addEventListener('pointerdown', (event) => {
    if (event.button) return;
    event.preventDefault();
    const area = layer.getBoundingClientRect();
    const at = (e) => [clamp((e.clientX - area.left) / area.width), clamp((e.clientY - area.top) / area.height)];
    const start = at(event);
    if (tool === 'text') {
      textDialog('', (stamp) => {
        const w = Math.min(stamp.w, 1 - start[0]);
        marks.push({ page: view.page(), type: 'text', color: color.value, width: 0, points: [start], stamp: { ...stamp, w, h: (w / stamp.ratio) * ratio } });
        changed();
      }, color.value);
      return;
    }
    const mark = { page: view.page(), type: tool, color: color.value, width: Number(width.value), points: [start] };
    const move = (e) => {
      if (tool === 'pen') mark.points.push(...(e.getCoalescedEvents?.().length ? e.getCoalescedEvents() : [e]).map(at));
      else mark.points[1] = at(e);
      draw(mark);
    };
    const end = (e) => {
      for (const [type, handler] of [['pointermove', move], ['pointerup', end], ['pointercancel', end]]) removeEventListener(type, handler);
      const [x, y] = mark.points.at(-1);
      // A tap with a shape tool draws nothing; a tap with the pen leaves a dot.
      if (e.type === 'pointerup' && (tool === 'pen' || Math.hypot(x - start[0], y - start[1]) > 0.008)) marks.push(mark);
      changed();
    };
    for (const [type, handler] of [['pointermove', move], ['pointerup', end], ['pointercancel', end]]) addEventListener(type, handler);
  });

  view.show(1);
  return {
    element: h('section.panel', {},
      h('div.section-head', {}, view.nav, undo),
      h('div.mark-tools', {}, buttons, color, width),
      h('p.note', {}, 'Choose a tool and drag on the page. Marks become part of the page when you save.'),
      view.sheet),
    plan: () => ({ marks: marks.map((mark) => ({ ...mark })) }),
    destroy() {
      for (const mark of marks) if (mark.stamp) URL.revokeObjectURL(mark.stamp.url);
      view.destroy();
    },
  };
}
