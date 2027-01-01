// Everything that starts from an existing PDF.
import { loadPdfJs, loadPdfLib, vendorUrl } from './libs.js';
import { canvasToBytes } from './images.js';
import { UserError, chunkPages, dateStamp, jpegInfo, parsePageGroups, parsePageRange, stemOf } from './util.js';

/* ---------- Opening ---------- */

export class LockedError extends UserError {}

export async function openForEdit(file, password) {
  const { PDFDocument } = await loadPdfLib();
  const bytes = new Uint8Array(await file.arrayBuffer());
  try {
    return await PDFDocument.load(bytes, { updateMetadata: false, ...(password === undefined ? {} : { password }) });
  } catch (error) {
    if (/encrypt|password/i.test(`${error?.name} ${error?.message}`)) {
      throw new LockedError(
        password === undefined
          ? `“${file.name}” is password-protected. Remove the password with Unlock PDF first.`
          : `That password does not open “${file.name}”.`,
      );
    }
    console.error(error);
    throw new UserError(`“${file.name}” is damaged or is not a valid PDF.`);
  }
}

/** Open for viewing. The caller must call `.loadingTask.destroy()` on the result. */
export async function openForView(file) {
  const pdfjs = await loadPdfJs();
  const task = pdfjs.getDocument({
    data: new Uint8Array(await file.arrayBuffer()),
    cMapUrl: vendorUrl('pdfjs/cmaps/'),
    cMapPacked: true,
    fontExtraProperties: true, // keeps the font's own name, which tells Edit text about bold and italic
    standardFontDataUrl: vendorUrl('pdfjs/standard_fonts/'),
    wasmUrl: vendorUrl('pdfjs/wasm/'),
  });
  try {
    return await task.promise;
  } catch (error) {
    await task.destroy().catch(() => {});
    if (error?.name === 'PasswordException') {
      throw new LockedError(`“${file.name}” is password-protected. Remove the password with Unlock PDF first.`);
    }
    console.error(error);
    throw new UserError(`“${file.name}” is damaged or is not a valid PDF.`);
  }
}

export async function renderPage(doc, pageNumber, { scale, maxPixels = 16_000_000, width }) {
  const page = await doc.getPage(pageNumber);
  const natural = page.getViewport({ scale: 1 });
  let factor = width ? width / natural.width : scale;
  factor = Math.min(factor, Math.sqrt(maxPixels / (natural.width * natural.height)));
  const viewport = page.getViewport({ scale: factor });
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.floor(viewport.width));
  canvas.height = Math.max(1, Math.floor(viewport.height));
  await page.render({ canvas, viewport, background: '#fff' }).promise;
  page.cleanup();
  return { canvas, width: natural.width, height: natural.height };
}

async function copyInto(target, source, indexes) {
  for (const page of await target.copyPages(source, indexes)) target.addPage(page);
}

/** The library writes "?" for letters a standard font lacks, so this has to be asked first. */
export const canWrite = (font, text) => {
  const known = new Set(font.getCharacterSet());
  return [...text].every((letter) => known.has(letter.codePointAt(0)) || /\s/.test(letter));
};

export const suffix = (file, text) => `${stemOf(file.name)}-${text}.pdf`;

/* ---------- Organise ---------- */

export async function mergePdfs({ files, progress, signal }) {
  if (files.length < 2) throw new UserError('Add at least two PDFs to merge.');
  const { PDFDocument } = await loadPdfLib();
  const output = await PDFDocument.create();
  for (const [index, file] of files.entries()) {
    signal.throwIfAborted();
    progress(index / files.length, `Adding ${file.name}`);
    const source = await openForEdit(file);
    await copyInto(output, source, source.getPageIndices());
  }
  return { outputs: [{ name: `merged-${dateStamp()}.pdf`, bytes: await output.save() }] };
}

const describe = (pages) => {
  const first = pages[0] + 1;
  const last = pages[pages.length - 1] + 1;
  return first === last ? `page-${first}` : `pages-${first}-${last}`;
};

export async function splitPdf({ files: [file], options, progress, signal }) {
  const { PDFDocument } = await loadPdfLib();
  const source = await openForEdit(file);
  const count = source.getPageCount();
  let groups;
  if (options.mode === 'every') groups = chunkPages(count, options.size);
  else if (options.mode === 'ranges') groups = parsePageGroups(options.pages, count);
  else groups = [parsePageRange(options.pages, count)];

  const outputs = [];
  for (const [index, pages] of groups.entries()) {
    signal.throwIfAborted();
    progress(index / groups.length, `Creating file ${index + 1} of ${groups.length}`);
    const part = await PDFDocument.create();
    await copyInto(part, source, pages);
    outputs.push({
      name: suffix(file, options.mode === 'extract' ? 'extracted' : describe(pages)),
      bytes: await part.save(),
    });
  }
  return { outputs };
}

/** plan: [{ index, rotate }] in the order wanted. */
export async function organizePdf({ files: [file], plan }) {
  if (!plan?.length) throw new UserError('Keep at least one page.');
  const { PDFDocument, degrees } = await loadPdfLib();
  const source = await openForEdit(file);
  const output = await PDFDocument.create();
  const pages = await output.copyPages(source, plan.map((item) => item.index));
  pages.forEach((page, i) => {
    output.addPage(page);
    if (plan[i].rotate) page.setRotation(degrees((page.getRotation().angle + plan[i].rotate) % 360));
  });
  return { outputs: [{ name: suffix(file, 'organized'), bytes: await output.save() }] };
}

/* ---------- Drawing on pages ---------- */

/** The page as the reader sees it, and a converter from that view to PDF coordinates. */
export function viewOf(page) {
  const box = page.getCropBox();
  const angle = ((page.getRotation().angle % 360) + 360) % 360;
  const sideways = angle === 90 || angle === 270;
  return {
    angle,
    width: sideways ? box.height : box.width,
    height: sideways ? box.width : box.height,
    toPage(x, y) {
      const [px, py] = {
        0: [x, y],
        90: [box.width - y, x],
        180: [box.width - x, box.height - y],
        270: [y, box.height - x],
      }[angle] ?? [x, y];
      return { x: box.x + px, y: box.y + py };
    },
  };
}

async function watermarkImage(text, color) {
  const canvas = document.createElement('canvas');
  const context = canvas.getContext('2d');
  const font = '700 200px "Inter","Segoe UI","Noto Naskh Arabic",system-ui,sans-serif';
  context.font = font;
  const box = context.measureText(text);
  const width = Math.ceil(box.width + 80);
  const scale = Math.min(1, 3000 / width);
  canvas.width = Math.ceil(width * scale);
  canvas.height = Math.ceil(400 * scale);
  context.scale(scale, scale);
  context.font = font;
  context.fillStyle = color;
  context.textAlign = 'center';
  context.textBaseline = 'middle';
  context.fillText(text, width / 2, 200);
  return { bytes: await canvasToBytes(canvas, 'image/png'), ratio: canvas.height / canvas.width };
}

export async function watermarkPdf({ files, options, progress, signal }) {
  const text = options.text.trim();
  if (!text) throw new UserError('Enter the watermark text.');
  const { degrees } = await loadPdfLib();
  const art = await watermarkImage(text, options.color);
  const outputs = [];
  for (const [index, file] of files.entries()) {
    signal.throwIfAborted();
    progress(index / files.length, `Marking ${file.name}`);
    const pdf = await openForEdit(file);
    const image = await pdf.embedPng(art.bytes);
    for (const page of pdf.getPages()) {
      const view = viewOf(page);
      const tilt = options.layout === 'diagonal' ? (Math.atan2(view.height, view.width) * 180) / Math.PI : 0;
      const radians = (tilt * Math.PI) / 180;
      const place = (cx, cy, width) => {
        const height = width * art.ratio;
        const x = cx - (Math.cos(radians) * width) / 2 + (Math.sin(radians) * height) / 2;
        const y = cy - (Math.sin(radians) * width) / 2 - (Math.cos(radians) * height) / 2;
        page.drawImage(image, {
          ...view.toPage(x, y), width, height, rotate: degrees(tilt + view.angle), opacity: Number(options.opacity),
        });
      };
      if (options.layout === 'tiled') {
        const width = view.width / 3.6;
        for (let row = 0; row < 6; row++) {
          for (let col = 0; col < 3; col++) place((view.width * (col + 0.5)) / 3, (view.height * (row + 0.5)) / 6, width);
        }
      } else {
        const diagonal = Math.hypot(view.width, view.height);
        const limit = (view.height * 0.35) / art.ratio; // keep one-letter marks from filling the page
        place(view.width / 2, view.height / 2, Math.min(limit, options.layout === 'diagonal' ? diagonal * 0.72 : view.width * 0.8));
      }
    }
    outputs.push({ name: suffix(file, 'watermarked'), bytes: await pdf.save() });
  }
  return { outputs };
}

export async function numberPdf({ files, options, progress, signal }) {
  const { StandardFonts, degrees, rgb } = await loadPdfLib();
  const outputs = [];
  const first = Math.max(0, Math.floor(Number(options.start) || 0));
  for (const [index, file] of files.entries()) {
    signal.throwIfAborted();
    progress(index / files.length, `Numbering ${file.name}`);
    const pdf = await openForEdit(file);
    const font = await pdf.embedFont(StandardFonts.Helvetica);
    const pages = pdf.getPages();
    const size = 10;
    pages.forEach((page, i) => {
      if (options.skipFirst && i === 0) return;
      const number = first + i - (options.skipFirst ? 1 : 0);
      const total = first + pages.length - 1 - (options.skipFirst ? 1 : 0);
      const text = { n: `${number}`, page: `Page ${number}`, of: `Page ${number} of ${total}` }[options.format];
      const view = viewOf(page);
      const width = font.widthOfTextAtSize(text, size);
      const [vertical, horizontal] = options.position.split('-');
      const x = { left: 36, center: (view.width - width) / 2, right: view.width - 36 - width }[horizontal];
      const y = vertical === 'top' ? view.height - 30 : 22;
      page.drawText(text, { ...view.toPage(x, y), size, font, color: rgb(0.25, 0.27, 0.32), rotate: degrees(view.angle) });
    });
    outputs.push({ name: suffix(file, 'numbered'), bytes: await pdf.save() });
  }
  return { outputs };
}

/* ---------- Compress ---------- */

async function shrinkImages(pdf, { edge, quality }, { signal, onStep }) {
  const { PDFName, PDFNumber, PDFRawStream, PDFArray } = await loadPdfLib();
  const name = (key) => PDFName.of(key);
  const images = pdf.context.enumerateIndirectObjects().filter(([, object]) => {
    if (!(object instanceof PDFRawStream)) return false;
    const { dict } = object;
    let filter = dict.lookup(name('Filter'));
    if (filter instanceof PDFArray && filter.size() === 1) filter = filter.lookup(0);
    return dict.lookup(name('Subtype')) === name('Image') && filter === name('DCTDecode') && !dict.has(name('Decode')) && !dict.has(name('Mask'));
  });

  for (const [index, [ref, stream]] of images.entries()) {
    signal.throwIfAborted();
    onStep(index, images.length);
    const original = stream.getContents();
    const info = jpegInfo(original);
    if (info.components !== 1 && info.components !== 3) continue; // CMYK colours would shift
    let bitmap;
    try {
      bitmap = await createImageBitmap(new Blob([original], { type: 'image/jpeg' }), { imageOrientation: 'none' });
    } catch {
      continue;
    }
    // An EXIF turn that the PDF reader ignores would change the picture, so leave such images alone.
    if (bitmap.width !== info.width || bitmap.height !== info.height) {
      bitmap.close();
      continue;
    }
    const scale = Math.min(1, edge / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const context = canvas.getContext('2d');
    context.imageSmoothingQuality = 'high';
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    bitmap.close();
    const bytes = await canvasToBytes(canvas, 'image/jpeg', quality);
    if (bytes.length > original.length * 0.95) continue;
    const dict = stream.dict.clone(pdf.context);
    dict.set(name('Width'), PDFNumber.of(canvas.width));
    dict.set(name('Height'), PDFNumber.of(canvas.height));
    dict.set(name('ColorSpace'), name('DeviceRGB'));
    dict.set(name('BitsPerComponent'), PDFNumber.of(8));
    dict.set(name('Filter'), name('DCTDecode'));
    dict.set(name('Length'), PDFNumber.of(bytes.length));
    dict.delete(name('DecodeParms'));
    pdf.context.assign(ref, PDFRawStream.of(dict, bytes));
  }
}

async function flatten(file, { signal, onStep }) {
  const { PDFDocument } = await loadPdfLib();
  const view = await openForView(file);
  try {
    const output = await PDFDocument.create();
    for (let n = 1; n <= view.numPages; n++) {
      signal.throwIfAborted();
      onStep(n - 1, view.numPages);
      const { canvas, width, height } = await renderPage(view, n, { scale: 110 / 72 });
      const image = await output.embedJpg(await canvasToBytes(canvas, 'image/jpeg', 0.55));
      canvas.width = 0;
      output.addPage([width, height]).drawImage(image, { x: 0, y: 0, width, height });
    }
    return output.save();
  } finally {
    await view.loadingTask.destroy();
  }
}

export async function compressPdf({ files, options, progress, signal }) {
  const outputs = [];
  const warnings = [];
  for (const [index, file] of files.entries()) {
    const onStep = (i, total) => progress((index + i / Math.max(1, total)) / files.length, `Compressing ${file.name}`);
    onStep(0, 1);
    let bytes;
    if (options.level === 'flatten') {
      bytes = await flatten(file, { signal, onStep });
    } else {
      const pdf = await openForEdit(file);
      const preset = options.level === 'light' ? { edge: 2400, quality: 0.8 } : { edge: 1500, quality: 0.6 };
      await shrinkImages(pdf, preset, { signal, onStep });
      bytes = await pdf.save({ useObjectStreams: true });
    }
    if (bytes.length >= file.size) {
      warnings.push(`“${file.name}” is already as small as this setting can make it, so no new file was created.`);
      continue;
    }
    outputs.push({ name: suffix(file, 'compressed'), bytes, before: file.size });
  }
  return { outputs, warnings };
}

/* ---------- Security ---------- */

export async function protectPdf({ files, options, progress, signal }) {
  if (options.password.length < 4) throw new UserError('Use a password of at least 4 characters.');
  if (options.password !== options.confirm) throw new UserError('The two passwords do not match.');
  const outputs = [];
  for (const [index, file] of files.entries()) {
    signal.throwIfAborted();
    progress(index / files.length, `Protecting ${file.name}`);
    const pdf = await openForEdit(file);
    await pdf.encrypt({
      userPassword: options.password,
      ownerPassword: crypto.randomUUID() + crypto.randomUUID(),
      permissions: {
        printing: 'highResolution', copying: options.allowCopy, contentAccessibility: true,
        modifying: false, annotating: false, fillingForms: true, documentAssembly: false,
      },
    });
    outputs.push({ name: suffix(file, 'protected'), bytes: await pdf.save() });
  }
  return { outputs };
}

export async function unlockPdf({ files, options, progress, signal }) {
  const { PDFDocument } = await loadPdfLib();
  const outputs = [];
  for (const [index, file] of files.entries()) {
    signal.throwIfAborted();
    progress(index / files.length, `Unlocking ${file.name}`);
    const source = await openForEdit(file, options.password);
    const output = await PDFDocument.create(); // a fresh document carries no encryption
    await copyInto(output, source, source.getPageIndices());
    outputs.push({ name: suffix(file, 'unlocked'), bytes: await output.save() });
  }
  return { outputs };
}

/* ---------- PDF to images ---------- */

export async function pdfToImages({ files: [file], options, progress, signal }) {
  const view = await openForView(file);
  try {
    const pages = options.pages.trim()
      ? parsePageRange(options.pages, view.numPages)
      : Array.from({ length: view.numPages }, (_, i) => i);
    const jpeg = options.format === 'jpg';
    const digits = String(view.numPages).length;
    const outputs = [];
    for (const [index, page] of pages.entries()) {
      signal.throwIfAborted();
      progress(index / pages.length, `Drawing page ${page + 1}`);
      const { canvas } = await renderPage(view, page + 1, { scale: Number(options.dpi) / 72 });
      const bytes = await canvasToBytes(canvas, jpeg ? 'image/jpeg' : 'image/png', 0.92);
      canvas.width = 0;
      outputs.push({ name: `${stemOf(file.name)}-${String(page + 1).padStart(digits, '0')}.${options.format}`, bytes });
    }
    return { outputs };
  } finally {
    await view.loadingTask.destroy();
  }
}
