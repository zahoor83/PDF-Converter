// A page preview with boxes on top, used by Sign, Crop and Redact.
// Box positions are fractions of the page as the reader sees it, measured from the top left.
import { renderPage } from './core/pdf.js';
import { canvasToBytes } from './core/images.js';
import { icon } from './icons.js';
import { dialog, h, iconButton, toast } from './ui.js';

const clamp = (value, low, high) => Math.min(high, Math.max(low, value));

export function stage(doc, mode, onChange) {
  let page = 1;
  let boxes = mode === 'crop' ? [{ x: 0.06, y: 0.06, w: 0.88, h: 0.88 }] : [];
  let destroyed = false;
  let drawing = 0;

  const label = h('span.stage-page');
  const back = iconButton('left', 'Previous page', () => show(page - 1));
  const next = iconButton('right', 'Next page', () => show(page + 1));
  const layer = h('div.stage-layer');
  const sheet = h('div.stage-sheet', {}, layer);
  const button = (name, text, onclick) => h('button.button.small', { type: 'button', onclick, html: icon(name) }, text);
  const tools = {
    sign: () => [
      button('sign', 'Signature', () => signatureDialog((stamp) => add({ ...stamp, w: 0.28 }))),
      button('text', 'Text', () => textDialog('', (stamp) => add(stamp))),
      button('calendar', 'Date', async () => add(await textStamp(new Date().toLocaleDateString(undefined, { dateStyle: 'medium' })))),
    ],
    redact: () => [button('redact', 'Add a black box', () => add({ x: 0.3, y: 0.4, w: 0.4, h: 0.04 }))],
    crop: () => [button('undo', 'Reset', () => {
      boxes = [{ x: 0, y: 0, w: 1, h: 1 }];
      changed();
    })],
  }[mode]();
  const hint = {
    sign: 'Add a signature, text or date, then drag it into place. Drag the corner to resize.',
    redact: 'Drag across the page to cover something. Everything under a box is permanently removed.',
    crop: 'Drag the frame and its corner to choose the part to keep.',
  }[mode];
  const element = h('section.panel', {},
    h('div.section-head', {}, h('div.stage-nav', {}, back, label, next), ...tools),
    h('p.note', {}, hint), sheet);

  const onPage = (box) => mode === 'crop' || box.page === page;

  function changed() {
    onChange();
    draw();
  }

  function add(box) {
    const ratio = sheet.clientWidth / Math.max(1, sheet.clientHeight);
    const height = box.h ?? (box.w / box.ratio) * ratio;
    const offset = (boxes.filter(onPage).length % 6) * 0.03;
    boxes.push({ x: 0.36, y: 0.6 - offset, ...box, h: Math.min(0.9, height), page });
    changed();
    layer.lastElementChild?.focus();
  }

  function draw() {
    layer.replaceChildren(...boxes.filter(onPage).map((box) => {
      const el = h(`div.stage-box.${mode}`, {
        tabIndex: 0,
        role: 'group',
        'aria-label': `${{ sign: 'Item', redact: 'Black box', crop: 'Crop frame' }[mode]}. Arrow keys move it, Shift with arrows resizes${mode === 'crop' ? '' : ', Delete removes'}.`,
        onpointerdown: (event) => drag(event, box, el, event.target.classList.contains('handle')),
        onkeydown: (event) => key(event, box, el),
      },
      box.url && h('img', { src: box.url, alt: box.text ?? 'Signature', draggable: false }),
      mode !== 'crop' && h('button.stage-remove', {
        type: 'button', 'aria-label': 'Remove', html: icon('close'),
        onpointerdown: (event) => event.stopPropagation(),
        onclick: () => remove(box),
      }),
      h('span.handle', { 'aria-hidden': 'true' }));
      place(el, box);
      return el;
    }));
  }

  const place = (el, box) => {
    el.style.left = `${box.x * 100}%`;
    el.style.top = `${box.y * 100}%`;
    el.style.width = `${box.w * 100}%`;
    el.style.height = `${box.h * 100}%`;
  };

  function remove(box) {
    boxes = boxes.filter((other) => other !== box);
    changed();
  }

  function resize(box, start, dx, dy) {
    box.w = clamp(start.w + dx, 0.02, 1 - box.x);
    box.h = clamp(start.h + dy, 0.01, 1 - box.y);
    if (box.ratio) {
      const sheetRatio = sheet.clientWidth / sheet.clientHeight;
      box.w = Math.min(box.w, ((1 - box.y) * box.ratio) / sheetRatio);
      box.h = (box.w / box.ratio) * sheetRatio;
    }
  }

  function drag(event, box, el, resizing) {
    if (event.button) return;
    event.preventDefault();
    event.stopPropagation();
    el.focus();
    const area = sheet.getBoundingClientRect();
    const start = { ...box, px: event.clientX, py: event.clientY };
    const move = (e) => {
      const dx = (e.clientX - start.px) / area.width;
      const dy = (e.clientY - start.py) / area.height;
      if (resizing) resize(box, start, dx, dy);
      else {
        box.x = clamp(start.x + dx, 0, 1 - box.w);
        box.y = clamp(start.y + dy, 0, 1 - box.h);
      }
      place(el, box);
    };
    track(move, onChange);
  }

  /** Follow the pointer anywhere in the window until it is released. */
  function track(move, done) {
    const end = () => {
      removeEventListener('pointermove', move);
      removeEventListener('pointerup', end);
      removeEventListener('pointercancel', end);
      done();
    };
    addEventListener('pointermove', move);
    addEventListener('pointerup', end);
    addEventListener('pointercancel', end);
  }

  function key(event, box, el) {
    if (event.target !== el) return;
    if ((event.key === 'Delete' || event.key === 'Backspace') && mode !== 'crop') {
      event.preventDefault();
      remove(box);
      return;
    }
    const step = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[event.key];
    if (!step) return;
    event.preventDefault();
    if (event.shiftKey) resize(box, { ...box }, step[0] * 0.01, step[1] * 0.01);
    else {
      box.x = clamp(box.x + step[0] * 0.01, 0, 1 - box.w);
      box.y = clamp(box.y + step[1] * 0.01, 0, 1 - box.h);
    }
    place(el, box);
    onChange();
  }

  if (mode === 'redact') {
    sheet.addEventListener('pointerdown', (event) => {
      if (event.button || event.target !== layer) return;
      event.preventDefault();
      const area = sheet.getBoundingClientRect();
      const x0 = (event.clientX - area.left) / area.width;
      const y0 = (event.clientY - area.top) / area.height;
      const box = { page, x: x0, y: y0, w: 0, h: 0 };
      const ghost = h('div.stage-box.redact');
      layer.append(ghost);
      track((e) => {
        const x = clamp((e.clientX - area.left) / area.width, 0, 1);
        const y = clamp((e.clientY - area.top) / area.height, 0, 1);
        Object.assign(box, { x: Math.min(x, x0), y: Math.min(y, y0), w: Math.abs(x - x0), h: Math.abs(y - y0) });
        place(ghost, box);
      }, () => {
        if (box.w > 0.005 && box.h > 0.004) boxes.push(box);
        changed();
      });
    });
  }

  async function show(number) {
    page = clamp(number, 1, doc.numPages);
    label.textContent = `Page ${page} of ${doc.numPages}`;
    back.disabled = page === 1;
    next.disabled = page === doc.numPages;
    const turn = ++drawing;
    try {
      const { canvas } = await renderPage(doc, page, { width: 1400, maxPixels: 3_000_000 });
      if (destroyed || turn !== drawing) return;
      canvas.setAttribute('role', 'img');
      canvas.setAttribute('aria-label', `Page ${page}`);
      sheet.querySelector('canvas')?.remove();
      sheet.style.aspectRatio = `${canvas.width} / ${canvas.height}`;
      sheet.style.maxWidth = `min(100%, calc(74dvh * ${canvas.width / canvas.height}))`;
      sheet.prepend(canvas);
      draw();
    } catch (error) {
      console.error(error);
      toast('This page could not be shown.', 'error');
    }
  }
  show(1);

  return {
    element,
    plan: () => ({ page, boxes: boxes.map((box) => ({ ...box })) }),
    destroy() {
      destroyed = true;
      for (const box of boxes) if (box.url) URL.revokeObjectURL(box.url);
      doc.loadingTask.destroy();
    },
  };
}

/* ---------- Stamps ---------- */

/** Trim empty edges and turn a canvas into a stamp. Returns null for an empty canvas. */
async function toStamp(canvas, extra = {}) {
  const { width, height } = canvas;
  const { data } = canvas.getContext('2d').getImageData(0, 0, width, height);
  let [x0, y0, x1, y1] = [width, height, -1, -1];
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (data[(y * width + x) * 4 + 3] > 8) {
        x0 = Math.min(x0, x);
        x1 = Math.max(x1, x);
        y0 = Math.min(y0, y);
        y1 = Math.max(y1, y);
      }
    }
  }
  if (x1 < 0) return null;
  const cut = document.createElement('canvas');
  cut.width = x1 - x0 + 5;
  cut.height = y1 - y0 + 5;
  cut.getContext('2d').drawImage(canvas, 2 - x0, 2 - y0);
  const bytes = await canvasToBytes(cut, 'image/png');
  return { bytes, url: URL.createObjectURL(new Blob([bytes], { type: 'image/png' })), ratio: cut.width / cut.height, ...extra };
}

async function textStamp(text, font = '400 64px "Inter","Segoe UI",system-ui,sans-serif', color = '#15171c', lineWidth = 0.011) {
  const canvas = document.createElement('canvas');
  const context = canvas.getContext('2d');
  context.font = font;
  const measured = context.measureText(text).width;
  const scale = Math.min(1, 3600 / (measured + 120));
  canvas.width = Math.ceil((measured + 120) * scale);
  canvas.height = Math.ceil(220 * scale);
  context.scale(scale, scale);
  context.font = font;
  context.fillStyle = color;
  context.textAlign = 'center';
  context.fillText(text, (measured + 120) / 2, 130);
  return toStamp(canvas, { text, w: Math.min(0.85, Math.max(0.03, [...text].length * lineWidth)) });
}

export function textDialog(value, done, color) {
  const input = h('input', { id: 'stamp-text', value, maxlength: 120, autocomplete: 'off' });
  const box = dialog('Add text', h('form.stack', { onsubmit: async (event) => {
    event.preventDefault();
    if (!input.value.trim()) return;
    const stamp = await textStamp(input.value.trim(), undefined, color);
    box.close();
    if (stamp) done(stamp);
  } }, h('div.field', {}, h('label', { htmlFor: 'stamp-text' }, 'Text to place on the page'), input), h('button.button.primary', { type: 'submit' }, 'Add text')));
  input.focus();
}

function signatureDialog(done) {
  const pad = h('canvas.pad', { width: 1200, height: 450, 'aria-label': 'Drawing area for your signature' });
  const context = pad.getContext('2d');
  let ink = '#12213f';
  let last = null;
  const point = (event) => {
    const area = pad.getBoundingClientRect();
    return { x: ((event.clientX - area.left) * pad.width) / area.width, y: ((event.clientY - area.top) * pad.height) / area.height };
  };
  const line = (from, to) => {
    context.strokeStyle = ink;
    context.lineWidth = 9;
    context.lineCap = 'round';
    context.beginPath();
    context.moveTo(from.x, from.y);
    context.lineTo(to.x, to.y);
    context.stroke();
  };
  pad.addEventListener('pointerdown', (event) => {
    event.preventDefault();
    pad.setPointerCapture(event.pointerId);
    last = point(event);
    line(last, last);
  });
  pad.addEventListener('pointermove', (event) => {
    if (!last) return;
    for (const e of event.getCoalescedEvents?.().length ? event.getCoalescedEvents() : [event]) {
      const now = point(e);
      line(last, now);
      last = now;
    }
  });
  for (const type of ['pointerup', 'pointercancel']) pad.addEventListener(type, () => { last = null; });

  const typed = h('input', { id: 'sign-name', autocomplete: 'off', maxlength: 60, placeholder: 'Or type your name' });
  const upload = h('input', { type: 'file', accept: 'image/png,image/jpeg,image/webp', hidden: true, onchange: async () => {
    try {
      const bitmap = await createImageBitmap(upload.files[0]);
      const scale = Math.min(1, 1600 / Math.max(bitmap.width, bitmap.height));
      const canvas = document.createElement('canvas');
      canvas.width = Math.round(bitmap.width * scale);
      canvas.height = Math.round(bitmap.height * scale);
      const art = canvas.getContext('2d');
      art.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      // White paper becomes transparent, so a photographed signature sits cleanly on the page.
      const image = art.getImageData(0, 0, canvas.width, canvas.height);
      for (let i = 0; i < image.data.length; i += 4) {
        const light = Math.min(image.data[i], image.data[i + 1], image.data[i + 2]);
        if (light > 150) image.data[i + 3] = Math.round(image.data[i + 3] * clamp((215 - light) / 65, 0, 1));
      }
      art.putImageData(image, 0, 0);
      finish(await toStamp(canvas));
    } catch {
      toast('That image could not be read.', 'error');
    }
  } });
  const finish = (stamp) => {
    if (!stamp) {
      toast('Draw or type your signature first.', 'error');
      return;
    }
    box.close();
    done(stamp);
  };
  const color = h('select', { 'aria-label': 'Ink colour', onchange: () => { ink = color.value; } },
    h('option', { value: '#12213f' }, 'Dark blue ink'), h('option', { value: '#111111' }, 'Black ink'));
  const box = dialog('Your signature', h('div.stack', {},
    pad,
    h('div.field', {}, h('label', { htmlFor: 'sign-name' }, 'Type instead of drawing'), typed),
    h('div.field', {}, color),
    h('div.dialog-actions', {},
      h('button.button', { type: 'button', onclick: () => context.clearRect(0, 0, pad.width, pad.height) }, 'Clear'),
      h('button.button', { type: 'button', onclick: () => upload.click() }, 'Use a photo'),
      h('button.button.primary', { type: 'button', onclick: async () => {
        const name = typed.value.trim();
        finish(name ? { ...(await textStamp(name, 'italic 400 76px "Segoe Script","Snell Roundhand","Brush Script MT","Dancing Script",cursive', ink)) } : await toStamp(pad));
      } }, 'Add signature')),
    upload,
    h('p.note', {}, 'This places a picture of your signature. It is not a certificate-based digital signature. Nothing is saved after you close the tool.')));
}
