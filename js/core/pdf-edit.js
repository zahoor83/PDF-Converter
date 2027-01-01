// Edit text, annotate, long image and print.
import { loadPdfLib } from './libs.js';
import { canvasToBytes } from './images.js';
import { openForEdit, openForView, renderPage, suffix, viewOf } from './pdf.js';
import { removeLine } from './content-edit.js';
import { UserError, parsePageRange, stemOf } from './util.js';

const toRgb = (rgb, hex) => rgb(...[1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255));

/* ---------- Edit text ---------- */

/** Read one page as editable lines, in PDF coordinates, with a font guess for each. */
export async function readLines(doc, number) {
  const page = await doc.getPage(number);
  const { items, styles } = await page.getTextContent();
  const viewport = page.getViewport({ scale: 1 });
  const lines = [];
  for (const item of items) {
    if (!item.str?.trim()) continue;
    const [a, b, c, d, x, y] = item.transform;
    const size = Math.hypot(c, d) || Math.hypot(a, b);
    const angle = Math.atan2(b, a);
    let font = {};
    try { font = page.commonObjs.get(item.fontName); } catch { /* not drawn yet: use the plain style */ }
    const name = `${font.name ?? ''} ${styles[item.fontName]?.fontFamily ?? ''}`;
    const last = lines.at(-1);
    if (last && Math.abs(last.angle - angle) < 0.01 && Math.abs(last.size - size) < size * 0.25) {
      const dx = x - last.x;
      const dy = y - last.y;
      const along = dx * Math.cos(angle) + dy * Math.sin(angle);
      const gap = along - last.width;
      if (Math.abs(dy * Math.cos(angle) - dx * Math.sin(angle)) < size * 0.25 && gap > -size * 0.5 && gap < size * 1.2) {
        last.text += (gap > size * 0.15 && !/\s$/.test(last.text) && !/^\s/.test(item.str) ? ' ' : '') + item.str;
        last.width = Math.max(last.width, along + item.width);
        continue;
      }
    }
    lines.push({
      text: item.str, x, y, angle, size, width: item.width, rtl: item.dir === 'rtl',
      bold: Boolean(font.bold || font.black) || /bold|black|heavy/i.test(name),
      italic: Boolean(font.italic) || /italic|oblique/i.test(name),
      family: /mono|courier|consol/i.test(name) ? 'mono' : /sans-serif|arial|helvet|calibri|segoe/i.test(name) ? 'sans' : /serif|times|georgia|roman|cambria|garamond/i.test(name) ? 'serif' : 'sans',
    });
  }
  return lines.map((line, index) => {
    const corner = (along, up) => viewport.convertToViewportPoint(
      line.x + along * Math.cos(line.angle) - up * Math.sin(line.angle),
      line.y + along * Math.sin(line.angle) + up * Math.cos(line.angle),
    );
    const points = [corner(0, -0.25 * line.size), corner(line.width, -0.25 * line.size), corner(0, 0.95 * line.size), corner(line.width, 0.95 * line.size)];
    const xs = points.map((p) => p[0] / viewport.width);
    const ys = points.map((p) => p[1] / viewport.height);
    return { ...line, index, box: { x: Math.min(...xs), y: Math.min(...ys), w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys) } };
  });
}

const STANDARD = {
  sans: ['Helvetica', 'HelveticaBold', 'HelveticaOblique', 'HelveticaBoldOblique'],
  serif: ['TimesRoman', 'TimesRomanBold', 'TimesRomanItalic', 'TimesRomanBoldItalic'],
  mono: ['Courier', 'CourierBold', 'CourierOblique', 'CourierBoldOblique'],
};

/** Words the standard PDF fonts cannot write (Urdu, Arabic…) are shaped by the browser and placed as an image. */
async function wordsAsImage(text, { bold, italic, color }) {
  const em = 96;
  const font = `${italic ? 'italic ' : ''}${bold ? 700 : 400} ${em}px "Segoe UI","Noto Naskh Arabic","Geeza Pro",system-ui,sans-serif`;
  const canvas = document.createElement('canvas');
  const context = canvas.getContext('2d');
  context.font = font;
  const width = context.measureText(text).width + em * 0.2;
  const scale = Math.min(1, 6000 / width);
  canvas.width = Math.ceil(width * scale);
  canvas.height = Math.ceil(em * 2.6 * scale);
  context.scale(scale, scale);
  context.font = font;
  context.fillStyle = color;
  context.fillText(text, em * 0.1, em * 1.6);
  return { bytes: await canvasToBytes(canvas, 'image/png'), width: width / em, height: 2.6, below: 1 };
}

export async function editText({ files: [file], plan }) {
  if (!plan?.edits.length) throw new UserError('Choose a line on the page and change it first.');
  const { PDFArray, PDFName, PDFRawStream, StandardFonts, decodePDFRawStream, radians, rgb } = await loadPdfLib();
  const pdf = await openForEdit(file);
  const fonts = new Map();
  let covered = 0;
  for (const { page: number, line, lines, text, size, bold, italic, color, paper } of plan.edits) {
    const page = pdf.getPage(number - 1);
    const contents = page.node.Contents();
    const streams = contents instanceof PDFArray ? contents.asArray().map((ref) => pdf.context.lookup(ref)) : [contents];
    let removed = null;
    if (streams.every((stream) => stream instanceof PDFRawStream)) {
      const parts = streams.map((stream) => decodePDFRawStream(stream).decode());
      const bytes = new Uint8Array(parts.reduce((sum, part) => sum + part.length + 1, 0)).fill(10);
      let offset = 0;
      for (const part of parts) {
        bytes.set(part, offset);
        offset += part.length + 1;
      }
      removed = removeLine(bytes, line, lines.filter((other) => other.index !== line.index));
      if (removed) page.node.set(PDFName.of('Contents'), pdf.context.register(pdf.context.flateStream(removed.bytes)));
    }
    const at = (along, up) => ({
      x: line.x + along * Math.cos(line.angle) - up * Math.sin(line.angle),
      y: line.y + along * Math.sin(line.angle) + up * Math.cos(line.angle),
      rotate: radians(line.angle),
    });
    if (!removed || removed.hidden) {
      // The words are part of a scan, or cannot be separated: paint over them in the paper colour.
      page.drawRectangle({ ...at(-0.05 * line.size, -0.26 * line.size), width: line.width + 0.1 * line.size, height: 1.22 * line.size, color: toRgb(rgb, paper) });
      if (!removed) covered++;
    }
    if (!text.trim()) continue;
    const name = STANDARD[line.family][(bold ? 1 : 0) + (italic ? 2 : 0)];
    if (!fonts.has(name)) fonts.set(name, await pdf.embedFont(StandardFonts[name]));
    const font = fonts.get(name);
    let width = null;
    try { width = font.widthOfTextAtSize(text, size); } catch { /* letters outside the standard fonts */ }
    if (width === null) {
      const art = await wordsAsImage(text, { bold, italic, color });
      const start = line.rtl ? line.width - art.width * size : 0;
      page.drawImage(await pdf.embedPng(art.bytes), { ...at(start, -art.below * size), width: art.width * size, height: art.height * size });
    } else page.drawText(text, { ...at(0, 0), size, font, color: toRgb(rgb, color) });
  }
  return {
    outputs: [{ name: suffix(file, 'edited'), bytes: await pdf.save() }],
    warnings: covered
      ? [`${covered} line${covered === 1 ? ' was' : 's were'} covered and written over, because the old words could not be taken out of this file. They are no longer visible but may still be found by search. For private details use Redact PDF.`]
      : [],
  };
}

/* ---------- Annotate ---------- */

/** marks: { page, type, color, width, points: [[x, y]], stamp? } in fractions of the page from the top left. */
export async function annotatePdf({ files: [file], plan }) {
  if (!plan?.marks.length) throw new UserError('Draw, highlight or write something on the page first.');
  const { BlendMode, LineCapStyle, degrees, rgb } = await loadPdfLib();
  const pdf = await openForEdit(file);
  for (const mark of plan.marks) {
    const page = pdf.getPage(mark.page - 1);
    const view = viewOf(page);
    const points = mark.points.map(([x, y]) => view.toPage(x * view.width, (1 - y) * view.height));
    const [first] = points;
    const last = points.at(-1);
    const thickness = mark.width * view.width;
    const stroke = { thickness, color: toRgb(rgb, mark.color), lineCap: LineCapStyle.Round };
    const line = (start, end) => page.drawLine({ start, end, ...stroke });
    const box = { x: Math.min(first.x, last.x), y: Math.min(first.y, last.y), width: Math.abs(first.x - last.x), height: Math.abs(first.y - last.y) };
    if (mark.type === 'highlight') page.drawRectangle({ ...box, color: toRgb(rgb, mark.color), blendMode: BlendMode.Multiply });
    else if (mark.type === 'box') page.drawRectangle({ ...box, borderColor: toRgb(rgb, mark.color), borderWidth: thickness });
    else if (mark.type === 'text') {
      const [[x, y]] = mark.points;
      const { w, h } = mark.stamp;
      page.drawImage(await pdf.embedPng(mark.stamp.bytes), { ...view.toPage(x * view.width, (1 - y - h) * view.height), width: w * view.width, height: h * view.height, rotate: degrees(view.angle) });
    } else {
      if (points.length === 1) line(first, first);
      for (let i = 1; i < points.length; i++) line(points[i - 1], points[i]);
      if (mark.type === 'arrow') for (const end of arrowHead(first, last, thickness)) line(last, end);
    }
  }
  return { outputs: [{ name: suffix(file, 'annotated'), bytes: await pdf.save() }] };
}

/** The two ends of an arrow head; works in any coordinates with equal units. */
export function arrowHead(from, to, thickness) {
  const length = Math.min(thickness * 5, Math.hypot(to.x - from.x, to.y - from.y));
  const angle = Math.atan2(to.y - from.y, to.x - from.x);
  return [0.5, -0.5].map((turn) => ({ x: to.x - length * Math.cos(angle + turn), y: to.y - length * Math.sin(angle + turn) }));
}

/* ---------- Long image ---------- */

export async function pdfToLongImage({ files: [file], options, progress, signal }) {
  const view = await openForView(file);
  try {
    const numbers = options.pages.trim() ? parsePageRange(options.pages, view.numPages).map((i) => i + 1) : Array.from({ length: view.numPages }, (_, i) => i + 1);
    const width = Number(options.width);
    const gap = options.gap ? Math.round(width / 60) : 0;
    const sizes = [];
    for (const number of numbers) {
      const { width: w, height: h } = (await view.getPage(number)).getViewport({ scale: 1 });
      sizes.push(Math.round((h / w) * width));
    }
    // Phones cannot hold pictures beyond about 16 million pixels, so very long documents get several parts.
    const limit = Math.min(16_000, Math.floor(16_000_000 / width));
    const parts = [];
    for (const [i, height] of sizes.entries()) {
      const last = parts.at(-1);
      if (last && last.height + gap + height <= limit) {
        last.pages.push([numbers[i], last.height + gap]);
        last.height += gap + height;
      } else parts.push({ pages: [[numbers[i], 0]], height });
    }
    const outputs = [];
    let done = 0;
    for (const [index, part] of parts.entries()) {
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = part.height;
      const context = canvas.getContext('2d');
      context.fillStyle = gap ? '#d5d7db' : '#fff';
      context.fillRect(0, 0, canvas.width, canvas.height);
      for (const [number, top] of part.pages) {
        signal.throwIfAborted();
        progress(done++ / numbers.length, `Adding page ${number}`);
        const { canvas: sheet } = await renderPage(view, number, { width });
        context.drawImage(sheet, 0, top, width, Math.round((sheet.height / sheet.width) * width));
        sheet.width = 0;
      }
      const bytes = await canvasToBytes(canvas, options.format === 'jpg' ? 'image/jpeg' : 'image/png', 0.9);
      canvas.width = 0;
      outputs.push({ name: `${stemOf(file.name)}-long${parts.length > 1 ? `-${index + 1}` : ''}.${options.format}`, bytes });
    }
    return {
      outputs,
      warnings: parts.length > 1 ? [`This document is too long for one picture, so it was saved as ${parts.length} long images.`] : [],
    };
  } finally {
    await view.loadingTask.destroy();
  }
}

/* ---------- Print ---------- */

/** Pages as pictures, which every phone and desktop browser can print. */
export async function pagesForPrint(file, pages, { progress = () => {}, signal } = {}) {
  const view = await openForView(file);
  const urls = [];
  try {
    const numbers = pages.trim() ? parsePageRange(pages, view.numPages).map((i) => i + 1) : Array.from({ length: view.numPages }, (_, i) => i + 1);
    let size = null;
    for (const [i, number] of numbers.entries()) {
      signal?.throwIfAborted();
      progress(i / numbers.length, `Preparing page ${i + 1} of ${numbers.length}`);
      const { canvas, width, height } = await renderPage(view, number, { scale: 200 / 72, maxPixels: 6_000_000 });
      size ??= { width, height };
      urls.push(URL.createObjectURL(new Blob([await canvasToBytes(canvas, 'image/jpeg', 0.9)], { type: 'image/jpeg' })));
      canvas.width = 0;
    }
    return { urls, size };
  } catch (error) {
    urls.forEach((url) => URL.revokeObjectURL(url));
    throw error;
  } finally {
    await view.loadingTask.destroy();
  }
}
