// Word, Markdown, HTML, CSV and plain text to PDF.
//
// The browser lays the document out in an isolated frame, then every word is written into
// the PDF as real text at exactly the position the browser gave it. The result can be
// selected, searched and printed sharply. Words in scripts the bundled fonts do not cover
// (Urdu, Arabic, Hindi, Chinese, emoji) are drawn by the browser, which shapes them
// correctly, and are placed as high-resolution images.
import { loadBinary, loadCoverage, loadJsPDF, loadMammoth, loadMarked, loadPurify, vendorUrl } from './libs.js';
import {
  PAGE_SIZES_MM, UserError, decodeText, escapeHTML, extOf, mmToPx, paginate, parseCSV, stemOf,
} from './util.js';

const FONTS = {
  'sans-normal': { file: 'fonts/sans-regular.ttf', family: 'ZaK Sans', weight: 400, style: 'normal' },
  'sans-bold': { file: 'fonts/sans-bold.ttf', family: 'ZaK Sans', weight: 700, style: 'normal' },
  'sans-italic': { file: 'fonts/sans-italic.ttf', family: 'ZaK Sans', weight: 400, style: 'italic' },
  'sans-bolditalic': { file: 'fonts/sans-bolditalic.ttf', family: 'ZaK Sans', weight: 700, style: 'italic' },
  'mono-normal': { file: 'fonts/mono-regular.ttf', family: 'ZaK Mono', weight: 400, style: 'normal' },
};
const SYSTEM_FONTS = '"Segoe UI","Noto Naskh Arabic","Geeza Pro","Noto Sans",system-ui,"Segoe UI Emoji","Noto Color Emoji",sans-serif';
const PX_TO_PT = 0.75;
const RASTER_SCALE = 4;

/* ---------- Reading source files ---------- */

export async function fileToHtml(file) {
  const ext = extOf(file.name);
  const buffer = await file.arrayBuffer();

  if (ext === 'docx') {
    const mammoth = await loadMammoth();
    try {
      const result = await mammoth.convertToHtml(
        { arrayBuffer: buffer },
        { styleMap: ["br[type='page'] => hr.page-break", 'u => u', 'strike => s'] },
      );
      return result.value;
    } catch (error) {
      console.error(error);
      throw new UserError(
        `“${file.name}” could not be read. It may be damaged, password-protected, or an old .doc file renamed to .docx.`,
      );
    }
  }

  const text = decodeText(buffer);
  if (ext === 'html' || ext === 'htm') return text;
  if (ext === 'md' || ext === 'markdown') {
    const { marked } = await loadMarked();
    return marked.parse(text, { gfm: true, async: false });
  }
  if (ext === 'csv') {
    const [head = [], ...rows] = parseCSV(text);
    const cells = (row, tag) => row.map((cell) => `<${tag}>${escapeHTML(cell)}</${tag}>`).join('');
    return `<table><thead><tr>${cells(head, 'th')}</tr></thead><tbody>${rows
      .map((row) => `<tr>${cells(row, 'td')}</tr>`)
      .join('')}</tbody></table>`;
  }
  return text
    .split(/\r\n|\r|\n/)
    .map((line) =>
      line.startsWith('\f')
        ? `<hr class="page-break"><div class="line">${escapeHTML(line.slice(1))}</div>`
        : `<div class="line">${escapeHTML(line)}</div>`,
    )
    .join('');
}

async function sanitize(html) {
  const purify = await loadPurify();
  return purify.sanitize(html, {
    USE_PROFILES: { html: true, svg: true },
    FORBID_TAGS: ['style', 'link', 'form', 'button', 'select', 'textarea', 'video', 'audio', 'picture', 'dialog'],
    FORBID_ATTR: ['id', 'name', 'srcset', 'background'],
    ALLOW_DATA_ATTR: false,
  });
}

/* ---------- Layout frame ---------- */

const styles = (fontSize) => `
${Object.values(FONTS).map((f) => `@font-face{font-family:"${f.family}";font-weight:${f.weight};font-style:${f.style};src:url("${vendorUrl(f.file)}")}`).join('\n')}
*{box-sizing:border-box;font-family:"ZaK Sans",${SYSTEM_FONTS}!important;font-kerning:none!important;font-variant-ligatures:none!important;
letter-spacing:0!important;animation:none!important;transition:none!important}
code,pre,kbd,samp,code *,pre *{font-family:"ZaK Mono",monospace!important}
html,body{margin:0;padding:0;background:#fff}
body{font-size:${fontSize}px;line-height:1.55;color:#1a1a1a;overflow-wrap:break-word}
h1,h2,h3,h4,h5,h6{line-height:1.25;margin:1.3em 0 .5em;font-weight:700}
h1{font-size:1.9em}h2{font-size:1.5em}h3{font-size:1.22em}h4,h5,h6{font-size:1.05em}
p,ul,ol,pre,blockquote,table,figure{margin:0 0 .85em}
body>:first-child{margin-top:0}
.line{white-space:pre-wrap;min-height:1.55em}
ul,ol{padding-inline-start:2em;list-style:none}
li{position:relative;margin:.2em 0}
li>.marker{position:absolute;inset-inline-end:100%;margin-inline-end:.55em;white-space:nowrap}
a{color:#1f4e9e;text-decoration:underline}
blockquote{margin-inline:0;padding:.1em 1em;border-inline-start:3px solid #c9ced6;color:#4a5260}
code,kbd,samp{font-size:.9em;background:#f1f3f6;padding:.1em .3em}
pre{background:#f1f3f6;padding:.8em 1em;white-space:pre-wrap;overflow-wrap:anywhere}
pre code{background:none;padding:0}
table{border-collapse:collapse;max-width:100%}
th,td{border:1px solid #c9ced6;padding:.4em .6em;text-align:start;vertical-align:top}
th{background:#f1f3f6;font-weight:700}
td p,th p{margin:0}
img,svg{max-width:100%}
hr{border:0;border-top:1px solid #c9ced6;margin:1.4em 0}
hr.page-break{border:0;height:0;margin:0}
mark{background:#fff1a8}
sub,sup{font-size:.75em;line-height:0}`;

async function createFrame(html, { width, height, fontSize, warnings }) {
  const frame = document.createElement('iframe');
  frame.setAttribute('sandbox', 'allow-same-origin'); // no scripts can run in here
  frame.setAttribute('aria-hidden', 'true');
  frame.tabIndex = -1;
  frame.style.cssText = `position:fixed;left:-20000px;top:0;width:${width}px;height:${height}px;border:0;opacity:0;pointer-events:none`;
  const loaded = new Promise((resolve) => frame.addEventListener('load', resolve, { once: true }));
  frame.srcdoc = `<!doctype html><html><head><meta charset="utf-8"><style>${styles(fontSize)}</style></head><body>${html}</body></html>`;
  document.body.append(frame);
  await loaded;
  const doc = frame.contentDocument;

  for (const el of doc.querySelectorAll('p,li,h1,h2,h3,h4,h5,h6,td,th,blockquote,div')) {
    if (!el.hasAttribute('dir')) el.setAttribute('dir', 'auto');
  }
  for (const box of doc.querySelectorAll('input')) {
    box.replaceWith(box.type === 'checkbox' ? (box.checked ? '[x] ' : '[ ] ') : '');
  }
  for (const list of doc.querySelectorAll('ul,ol')) {
    let number = Number(list.getAttribute('start')) || 1;
    for (const item of list.children) {
      if (item.tagName !== 'LI') continue;
      if (item.hasAttribute('value')) number = Number(item.getAttribute('value')) || number;
      const marker = doc.createElement('span');
      marker.className = 'marker';
      marker.textContent = list.tagName === 'OL' ? `${number++}.` : '•';
      item.prepend(marker);
    }
  }

  await Promise.all(Object.values(FONTS).map((f) => doc.fonts.load(`${f.style} ${f.weight} 16px "${f.family}"`, 'Aa')));
  const images = [...doc.images];
  await Promise.all(images.map((image) => image.decode().catch(() => {})));
  let missing = 0;
  for (const image of images) {
    if (!image.naturalWidth) {
      missing++;
      const note = doc.createElement('em');
      note.textContent = `[Image${image.alt ? `: ${image.alt}` : ''}]`;
      image.replaceWith(note);
    } else if (image.getBoundingClientRect().height > height) {
      image.style.cssText += `;width:auto!important;height:${Math.floor(height) - 2}px!important`;
    }
  }
  if (missing) {
    warnings.push(
      `${missing} linked image${missing === 1 ? ' was' : 's were'} left out. Only images stored inside the document are used, so nothing is requested from the internet.`,
    );
  }
  return frame;
}

/* ---------- Reading the layout back ---------- */

function parseColor(value) {
  const match = /rgba?\(([\d.]+)[, ]+([\d.]+)[, ]+([\d.]+)(?:[,/ ]+([\d.]+))?\)/.exec(value);
  if (!match) return { rgb: [26, 26, 26], alpha: 1 };
  const alpha = match[4] === undefined ? 1 : Number(match[4]);
  return { rgb: [1, 2, 3].map((i) => Math.round(Number(match[i]) * alpha + 255 * (1 - alpha))), alpha };
}

async function readLayout(frame, { coverage, signal }) {
  const doc = frame.contentDocument;
  const win = frame.contentWindow;
  const measure = doc.createElement('canvas').getContext('2d');
  const ascents = new Map();
  const ascentOf = (fontKey) => {
    if (!ascents.has(fontKey)) {
      const f = FONTS[fontKey];
      measure.font = `${f.style} ${f.weight} 100px "${f.family}"`;
      ascents.set(fontKey, measure.measureText('x').fontBoundingBoxAscent / 100);
    }
    return ascents.get(fontKey);
  };

  const layout = { rects: [], images: [], words: [], links: [], atoms: [], breaks: [], width: 0, height: 0 };
  const styleCache = new Map();
  const textStyle = (el) => {
    if (!styleCache.has(el)) {
      const cs = win.getComputedStyle(el);
      const mono = cs.fontFamily.includes('Mono');
      const bold = Number(cs.fontWeight) >= 600;
      const italic = cs.fontStyle !== 'normal';
      const key = mono ? 'mono-normal' : `sans-${bold ? 'bold' : ''}${italic ? 'italic' : ''}`.replace(/-$/, '-normal');
      const lines = [];
      for (let p = el; p && p !== doc.body; p = p.parentElement) {
        const line = win.getComputedStyle(p).textDecorationLine;
        if (line.includes('underline') && !lines.includes('under')) lines.push('under');
        if (line.includes('line-through') && !lines.includes('strike')) lines.push('strike');
      }
      styleCache.set(el, {
        key,
        size: parseFloat(cs.fontSize),
        color: parseColor(cs.color).rgb,
        hidden: cs.visibility !== 'visible',
        rtl: cs.direction === 'rtl',
        justify: cs.textAlign === 'justify',
        transform: cs.textTransform,
        lines,
      });
    }
    return styleCache.get(el);
  };

  const walker = doc.createTreeWalker(doc.body, win.NodeFilter.SHOW_ELEMENT | win.NodeFilter.SHOW_TEXT);
  const range = doc.createRange();
  let steps = 0;

  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (++steps % 800 === 0) {
      await new Promise((resolve) => setTimeout(resolve));
      signal.throwIfAborted();
    }

    if (node.nodeType === 1) {
      if (node.ownerSVGElement) continue;
      const box = node.getBoundingClientRect();
      if (node.matches('hr.page-break')) {
        layout.breaks.push(box.top);
        continue;
      }
      if (!box.width && !box.height) continue;
      if (node.matches('img,svg')) {
        layout.images.push({ node, x: box.left, top: box.top, width: box.width, height: box.height });
        layout.atoms.push({ top: box.top, bottom: box.bottom });
        continue;
      }
      const cs = win.getComputedStyle(node);
      const background = parseColor(cs.backgroundColor);
      if (background.alpha > 0) {
        for (const r of node.getClientRects()) {
          layout.rects.push({ x: r.left, top: r.top, width: r.width, height: r.height, color: background.rgb });
        }
      }
      const border = (side) => (cs[`border${side}Style`] === 'none' ? 0 : parseFloat(cs[`border${side}Width`]));
      const line = (side, x, top, width, height) =>
        layout.rects.push({ x, top, width, height, color: parseColor(cs[`border${side}Color`]).rgb });
      const [t, r, b, l] = ['Top', 'Right', 'Bottom', 'Left'].map(border);
      if (t) line('Top', box.left, box.top, box.width, t);
      if (b) line('Bottom', box.left, box.bottom - b, box.width, b);
      if (l) line('Left', box.left, box.top, l, box.height);
      if (r) line('Right', box.right - r, box.top, r, box.height);
      if (node.matches('tr')) layout.atoms.push({ top: box.top, bottom: box.bottom });
      if (node.matches('h1,h2,h3,h4,h5,h6')) layout.atoms.push({ top: box.top, bottom: box.bottom + 44 }); // keep with next
      if (node.matches('a[href]') && /^(https?:|mailto:|tel:)/i.test(node.getAttribute('href'))) {
        for (const r of node.getClientRects()) {
          layout.links.push({ x: r.left, top: r.top, width: r.width, height: r.height, url: node.href });
        }
      }
      continue;
    }

    if (!node.data.trim() || !node.parentElement || node.parentElement.closest('svg')) continue;
    const style = textStyle(node.parentElement);
    if (style.hidden) continue;
    let previous = null;
    const push = (start, end, rect) => {
      let text = node.data.slice(start, end).replace(/\u00ad/g, '');
      if (!text || !rect.width) return;
      if (style.transform === 'uppercase') text = text.toUpperCase();
      if (style.transform === 'lowercase') text = text.toLowerCase();
      const raster = !coverage.test(text);
      // Neighbouring words that need drawing are drawn together, as one image per line.
      if (raster && previous?.raster && !style.justify && Math.abs(previous.top - rect.top) < 1) {
        const right = Math.max(previous.x + previous.width, rect.right);
        previous.x = Math.min(previous.x, rect.left);
        previous.width = right - previous.x;
        previous.text = node.data.slice(previous.start, end).replace(/\s+/g, ' ');
        return;
      }
      previous = {
        text, raster, start, x: rect.left, top: rect.top, width: rect.width, height: rect.height,
        baseline: rect.top + ascentOf(style.key) * style.size, style,
      };
      layout.words.push(previous);
      layout.atoms.push({ top: rect.top, bottom: rect.bottom });
    };

    for (const match of node.data.matchAll(/\S+/g)) {
      const start = match.index;
      const end = start + match[0].length;
      range.setStart(node, start);
      range.setEnd(node, end);
      const rects = range.getClientRects();
      if (rects.length === 1) {
        push(start, end, rects[0]);
        continue;
      }
      // A long word wrapped onto several lines: split it where the line changes.
      let from = start;
      let current = null;
      for (let i = start; i < end; ) {
        const size = node.data.codePointAt(i) > 0xffff ? 2 : 1;
        range.setStart(node, i);
        range.setEnd(node, i + size);
        const r = range.getBoundingClientRect();
        if (current && Math.abs(r.top - current.top) > 1) {
          push(from, i, current);
          from = i;
          current = null;
        }
        if (r.width || !current) {
          const left = Math.min(current?.left ?? r.left, r.left);
          const right = Math.max(current?.right ?? r.right, r.right);
          current = { left, right, top: r.top, bottom: r.bottom, width: right - left, height: r.height };
        }
        i += size;
      }
      if (current) push(from, end, current);
    }
  }

  layout.width = Math.max(doc.documentElement.clientWidth, doc.body.scrollWidth);
  layout.height = doc.body.getBoundingClientRect().bottom;
  return layout;
}

/* ---------- Writing the PDF ---------- */

function drawWord(doc, word) {
  const { style } = word;
  const font = FONTS[style.key];
  const pad = Math.ceil(style.size);
  const canvas = doc.createElement('canvas');
  const scale = Math.min(RASTER_SCALE, 8000 / (word.width + pad * 2));
  canvas.width = Math.ceil((word.width + pad * 2) * scale);
  canvas.height = Math.ceil(pad * 3.4 * scale);
  const context = canvas.getContext('2d');
  context.scale(scale, scale);
  context.font = `${font.style} ${font.weight} ${style.size}px "${font.family}",${SYSTEM_FONTS}`;
  context.fontKerning = 'none';
  context.fillStyle = `rgb(${style.color.join(',')})`;
  context.direction = style.rtl ? 'rtl' : 'ltr';
  context.textAlign = style.rtl ? 'right' : 'left';
  const above = pad * 2;
  context.fillText(word.text, style.rtl ? pad + word.width : pad, above);
  return {
    data: canvas.toDataURL('image/png'),
    x: word.x - pad,
    top: word.baseline - above,
    width: canvas.width / scale,
    height: canvas.height / scale,
  };
}

async function drawImage(doc, image) {
  const canvas = doc.createElement('canvas');
  const scale = Math.min(3, 4000 / Math.max(image.width, image.height));
  canvas.width = Math.max(1, Math.round(image.width * scale));
  canvas.height = Math.max(1, Math.round(image.height * scale));
  const context = canvas.getContext('2d');
  context.fillStyle = '#fff';
  context.fillRect(0, 0, canvas.width, canvas.height);
  let source = image.node;
  if (source.tagName.toLowerCase() === 'svg') {
    const copy = source.cloneNode(true);
    copy.setAttribute('width', image.width);
    copy.setAttribute('height', image.height);
    source = new Image();
    source.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(new XMLSerializer().serializeToString(copy))}`;
    await source.decode();
  }
  context.drawImage(source, 0, 0, canvas.width, canvas.height);
  const photo = /^data:image\/jpe?g/i.test(source.src ?? '');
  return { data: canvas.toDataURL(photo ? 'image/jpeg' : 'image/png', 0.9), type: photo ? 'JPEG' : 'PNG' };
}

const binaryString = (bytes) => {
  let out = '';
  for (let i = 0; i < bytes.length; i += 0x8000) out += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return out;
};

export async function htmlToPdf(html, { title, options, signal, warnings = [], onPage = () => {} }) {
  const [JsPDF, coverage, clean] = await Promise.all([loadJsPDF(), loadCoverage(), sanitize(html)]);
  signal.throwIfAborted();

  let [widthMm, heightMm] = PAGE_SIZES_MM[options.pageSize];
  if (options.orientation === 'landscape') [widthMm, heightMm] = [heightMm, widthMm];
  const pageWidth = mmToPx(widthMm);
  const pageHeight = mmToPx(heightMm);
  const margin = mmToPx(Number(options.margin));
  const bottom = options.pageNumbers ? Math.max(margin, mmToPx(13)) : margin;
  const contentWidth = pageWidth - margin * 2;
  const contentHeight = pageHeight - margin - bottom;

  const frame = await createFrame(clean, {
    width: contentWidth, height: contentHeight, fontSize: Number(options.fontSize), warnings,
  });
  try {
    const layout = await readLayout(frame, { coverage, signal });
    if (!layout.words.length && !layout.images.length) {
      throw new UserError(`“${title}” has no text or images to convert.`);
    }
    const shrink = Math.min(1, contentWidth / layout.width); // wide tables are scaled to fit
    const pages = paginate(layout.atoms, layout.height, contentHeight / shrink, layout.breaks);

    const pdf = new JsPDF({
      unit: 'pt',
      format: [pageWidth * PX_TO_PT, pageHeight * PX_TO_PT],
      orientation: pageWidth > pageHeight ? 'landscape' : 'portrait',
      compress: true,
    });
    pdf.setProperties({ title, creator: 'ZaK PDF' });
    for (const key of new Set(layout.words.filter((w) => !w.raster).map((w) => w.style.key))) {
      pdf.addFileToVFS(`${key}.ttf`, binaryString(await loadBinary(FONTS[key].file)));
      pdf.addFont(`${key}.ttf`, key, 'normal', undefined, 'Identity-H');
    }

    const unit = PX_TO_PT * shrink;
    const left = margin * PX_TO_PT;
    const top = margin * PX_TO_PT;
    const X = (x) => left + x * unit;
    // Tight headings can reach slightly above the first line, so the first page has no upper limit.
    const on = (page) => (item) => (page === pages[0] || item.top >= page.start - 0.6) && (page === pages.at(-1) || item.top < page.end - 0.6);

    for (const [index, page] of pages.entries()) {
      signal.throwIfAborted();
      onPage(index, pages.length);
      if (index % 5 === 0) await new Promise((resolve) => setTimeout(resolve));
      if (index) pdf.addPage();
      const Y = (y) => top + (y - page.start) * unit;
      const visible = on(page);

      for (const r of layout.rects) {
        const from = Math.max(r.top, page.start);
        const to = Math.min(r.top + r.height, page.end);
        if (to <= from) continue;
        pdf.setFillColor(...r.color);
        pdf.rect(X(r.x), Y(from), r.width * unit, (to - from) * unit, 'F');
      }
      for (const image of layout.images.filter(visible)) {
        const { data, type } = await drawImage(frame.contentDocument, image);
        pdf.addImage(data, type, X(image.x), Y(image.top), image.width * unit, image.height * unit, undefined, 'FAST');
      }
      for (const word of layout.words.filter(visible)) {
        const { style } = word;
        if (word.raster) {
          const art = drawWord(frame.contentDocument, word);
          pdf.addImage(art.data, 'PNG', X(art.x), Y(art.top), art.width * unit, art.height * unit, undefined, 'FAST');
        } else {
          pdf.setFont(style.key, 'normal');
          pdf.setFontSize(style.size * unit);
          pdf.setTextColor(...style.color);
          pdf.text(word.text, X(word.x), Y(word.baseline));
        }
        for (const line of style.lines) {
          const y = word.baseline + style.size * (line === 'under' ? 0.13 : -0.3);
          pdf.setFillColor(...style.color);
          pdf.rect(X(word.x), Y(y), word.width * unit, Math.max(0.5, style.size * 0.05 * unit), 'F');
        }
      }
      for (const link of layout.links.filter(visible)) {
        pdf.link(X(link.x), Y(link.top), link.width * unit, link.height * unit, { url: link.url });
      }
      if (options.pageNumbers) {
        pdf.setFont('helvetica', 'normal');
        pdf.setFontSize(9);
        pdf.setTextColor(110, 116, 126);
        pdf.text(`${index + 1} / ${pages.length}`, (pageWidth * PX_TO_PT) / 2, (pageHeight - mmToPx(6)) * PX_TO_PT, { align: 'center' });
      }
    }
    return new Uint8Array(pdf.output('arraybuffer'));
  } finally {
    frame.remove();
  }
}

export async function documentsToPdf({ files, options, progress, signal }) {
  const outputs = [];
  const warnings = [];
  for (const [index, file] of files.entries()) {
    signal.throwIfAborted();
    const label = files.length > 1 ? `${file.name} (${index + 1} of ${files.length})` : file.name;
    progress(index / files.length, `Reading ${label}`);
    const bytes = await htmlToPdf(await fileToHtml(file), {
      title: stemOf(file.name),
      options,
      signal,
      warnings,
      onPage: (page, total) => progress((index + page / total) / files.length, `Writing page ${page + 1} of ${total}`),
    });
    outputs.push({ name: `${stemOf(file.name)}.pdf`, bytes });
  }
  return { outputs, warnings };
}
