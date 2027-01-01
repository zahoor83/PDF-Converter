// Sign, crop, redact, forms, text extraction, OCR, pages per sheet and document details.
import { loadPdfLib, loadTesseract, loadZip, vendorUrl } from './libs.js';
import { canvasToBytes } from './images.js';
import { canWrite, openForEdit, openForView, renderPage, suffix, viewOf } from './pdf.js';
import { PAGE_SIZES_MM, UserError, extOf, mmToPt, escapeHTML, stemOf } from './util.js';

/* ---------- Sign ---------- */

export async function signPdf({ files: [file], plan }) {
  if (!plan?.boxes.length) throw new UserError('Add a signature, text or date to the page first.');
  const { degrees } = await loadPdfLib();
  const pdf = await openForEdit(file);
  for (const box of plan.boxes) {
    const page = pdf.getPage(box.page - 1);
    const view = viewOf(page);
    page.drawImage(await pdf.embedPng(box.bytes), {
      ...view.toPage(box.x * view.width, (1 - box.y - box.h) * view.height),
      width: box.w * view.width, height: box.h * view.height, rotate: degrees(view.angle),
    });
  }
  return { outputs: [{ name: suffix(file, 'signed'), bytes: await pdf.save() }] };
}

/* ---------- Crop ---------- */

export async function cropPdf({ files: [file], options, plan }) {
  const [box] = plan.boxes;
  const pdf = await openForEdit(file);
  const pages = options.scope === 'page' ? [pdf.getPage(plan.page - 1)] : pdf.getPages();
  for (const page of pages) {
    const view = viewOf(page);
    const a = view.toPage(box.x * view.width, (1 - box.y) * view.height);
    const b = view.toPage((box.x + box.w) * view.width, (1 - box.y - box.h) * view.height);
    page.setCropBox(Math.min(a.x, b.x), Math.min(a.y, b.y), Math.abs(a.x - b.x), Math.abs(a.y - b.y));
  }
  return { outputs: [{ name: suffix(file, 'cropped'), bytes: await pdf.save() }] };
}

/* ---------- Redact ---------- */

/** Pages with boxes are rebuilt from pixels, so nothing under a box survives in the file. */
export async function redactPdf({ files: [file], plan, progress, signal }) {
  if (!plan?.boxes.length) throw new UserError('Cover something with a black box first.');
  const { PDFDocument } = await loadPdfLib();
  const source = await openForEdit(file);
  const view = await openForView(file);
  try {
    const output = await PDFDocument.create();
    for (let n = 1; n <= view.numPages; n++) {
      signal.throwIfAborted();
      progress((n - 1) / view.numPages, `Checking page ${n}`);
      const boxes = plan.boxes.filter((box) => box.page === n);
      if (!boxes.length) {
        const [page] = await output.copyPages(source, [n - 1]);
        output.addPage(page);
        continue;
      }
      const { canvas, width, height } = await renderPage(view, n, { scale: 200 / 72 });
      const context = canvas.getContext('2d');
      context.fillStyle = '#000';
      for (const box of boxes) {
        context.fillRect(Math.floor(box.x * canvas.width), Math.floor(box.y * canvas.height), Math.ceil(box.w * canvas.width) + 1, Math.ceil(box.h * canvas.height) + 1);
      }
      const image = await output.embedJpg(await canvasToBytes(canvas, 'image/jpeg', 0.88));
      canvas.width = 0;
      output.addPage([width, height]).drawImage(image, { x: 0, y: 0, width, height });
    }
    return {
      outputs: [{ name: suffix(file, 'redacted'), bytes: await output.save() }],
      warnings: ['Pages with black boxes are now pictures, so their hidden text is gone for good. Check that other pages do not repeat the same information.'],
    };
  } finally {
    await view.loadingTask.destroy();
  }
}

/* ---------- Forms ---------- */

export async function readForm(file) {
  const { PDFTextField, PDFCheckBox, PDFDropdown, PDFRadioGroup, PDFOptionList } = await loadPdfLib();
  const pdf = await openForEdit(file);
  return pdf.getForm().getFields().flatMap((field) => {
    const name = field.getName();
    const base = { name, label: name.split('.').pop().replace(/\[\d+\]$/, '').replace(/[_-]+/g, ' ') || name, readOnly: field.isReadOnly() };
    if (field instanceof PDFTextField) {
      let value = '';
      try { value = field.getText() ?? ''; } catch { /* rich text cannot be read as plain text */ }
      return { ...base, type: 'text', value, multiline: field.isMultiline(), maxLength: field.getMaxLength() };
    }
    if (field instanceof PDFCheckBox) return { ...base, type: 'checkbox', value: field.isChecked() };
    if (field instanceof PDFRadioGroup) return { ...base, type: 'choice', choices: field.getOptions(), value: field.getSelected() ?? '' };
    if (field instanceof PDFDropdown || field instanceof PDFOptionList) {
      return { ...base, type: 'choice', choices: field.getOptions(), value: field.getSelected()[0] ?? '' };
    }
    return []; // buttons and signature fields
  });
}

export async function fillForm({ files: [file], options, plan }) {
  if (!plan?.fields) throw new UserError('This PDF has no fillable fields. Use Sign & add text instead.');
  const { PDFTextField, PDFCheckBox, StandardFonts } = await loadPdfLib();
  const pdf = await openForEdit(file);
  const form = pdf.getForm();
  const refuse = () => {
    throw new UserError('Form fields accept English and Western European letters only. For Urdu or Arabic, use Sign & add text.');
  };
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  if (Object.values(plan.values).some((value) => typeof value === 'string' && !canWrite(font, value))) refuse();
  for (const [name, value] of Object.entries(plan.values)) {
    const field = form.getField(name);
    if (field instanceof PDFTextField) field.setText(value);
    else if (field instanceof PDFCheckBox) value ? field.check() : field.uncheck();
    else value ? field.select(value) : field.clear();
  }
  try {
    form.updateFieldAppearances();
    if (options.flatten) form.flatten();
    return { outputs: [{ name: suffix(file, 'filled'), bytes: await pdf.save() }] };
  } catch (error) {
    if (/encode/i.test(error.message)) {
      refuse();
    }
    throw error;
  }
}

/* ---------- Text ---------- */

/** Group text pieces into lines, then lines into paragraphs by the gap between them. */
async function readPageText(view, number) {
  const page = await view.getPage(number);
  const { items } = await page.getTextContent();
  const paragraphs = [];
  let line = '';
  let lastY = null;
  let lastHeight = 12;
  let open = false;
  const flush = (y, height) => {
    if (!line.trim()) return;
    const gap = lastY === null ? 0 : Math.abs(lastY - y);
    if (open && gap < Math.max(height, lastHeight) * 1.75 && paragraphs.length) paragraphs[paragraphs.length - 1].push(line.trim());
    else paragraphs.push([line.trim()]);
    open = true;
    lastY = y;
    lastHeight = height;
    line = '';
  };
  let y = 0;
  let height = 12;
  for (const item of items) {
    if (item.str === undefined) continue;
    if (item.str) {
      const itemY = item.transform[5];
      if (line && Math.abs(itemY - y) > Math.max(2, height * 0.6)) flush(y, height);
      y = itemY;
      height = item.height || height;
      line += item.str;
    }
    if (item.hasEOL) flush(y, height);
  }
  flush(y, height);
  page.cleanup();
  return paragraphs;
}

const invalidXml = new RegExp('[\\u0000-\\u0008\\u000b\\u000c\\u000e-\\u001f\\ufffe\\uffff]', 'g');

/** A small but valid Word document: one paragraph per block, page breaks between pages. */
export async function textToDocx(pages) {
  const { zipSync, strToU8 } = await loadZip();
  const run = (text) => `<w:t xml:space="preserve">${escapeHTML(text.replace(invalidXml, ''))}</w:t>`;
  const rtl = (text) => /[\u0590-\u08ff\ufb1d-\ufefc]/.test(text);
  const body = pages.map((paragraphs, i) =>
    (i ? '<w:p><w:r><w:br w:type="page"/></w:r></w:p>' : '') +
    paragraphs.map((lines) => {
      const bidi = rtl(lines.join(' '));
      return `<w:p>${bidi ? '<w:pPr><w:bidi/></w:pPr>' : ''}<w:r>${bidi ? '<w:rPr><w:rtl/></w:rPr>' : ''}${run(lines.join(' '))}</w:r></w:p>`;
    }).join('')).join('');
  const head = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
  const parts = {
    '[Content_Types].xml': `${head}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>`,
    '_rels/.rels': `${head}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>`,
    'word/document.xml': `${head}<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${body}<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1134" w:right="1134" w:bottom="1134" w:left="1134" w:header="0" w:footer="0" w:gutter="0"/></w:sectPr></w:body></w:document>`,
  };
  return zipSync(Object.fromEntries(Object.entries(parts).map(([name, xml]) => [name, strToU8(xml)])));
}

async function textOutput(file, pages, format) {
  const bytes = format === 'docx'
    ? await textToDocx(pages)
    : new TextEncoder().encode(`\ufeff${pages.map((paragraphs) => paragraphs.map((lines) => lines.join('\r\n')).join('\r\n\r\n')).join('\r\n\r\n')}`);
  return { name: `${stemOf(file.name)}.${format}`, bytes };
}

export async function pdfToText({ files, options, progress, signal }) {
  const outputs = [];
  const warnings = [];
  for (const [index, file] of files.entries()) {
    const view = await openForView(file);
    try {
      const pages = [];
      for (let n = 1; n <= view.numPages; n++) {
        signal.throwIfAborted();
        progress((index + (n - 1) / view.numPages) / files.length, `Reading page ${n} of ${view.numPages}`);
        pages.push(await readPageText(view, n));
      }
      if (pages.some((page) => page.length)) outputs.push(await textOutput(file, pages, options.format));
      else warnings.push(`“${file.name}” is a scan with no text inside. Use Scan to text (OCR) for it.`);
    } finally {
      await view.loadingTask.destroy();
    }
  }
  return { outputs, warnings };
}

/* ---------- OCR ---------- */

export async function ocr({ files, options, progress, signal }) {
  const Tesseract = await loadTesseract();
  const { PDFDocument } = await loadPdfLib();
  let report = () => {};
  const worker = await Tesseract.createWorker(options.language.split('+'), 1, {
    workerPath: vendorUrl('tesseract/worker.min.js'),
    corePath: vendorUrl('tesseract/tesseract-core-simd-lstm.wasm.js'),
    langPath: vendorUrl('tesseract/lang').replace(/\/$/, ''),
    workerBlobURL: false,
    logger: (message) => message.status === 'recognizing text' && report(message.progress),
  });
  const stop = () => worker.terminate();
  signal.addEventListener('abort', stop);
  // A terminated worker never answers, so cancelling has to win the race.
  const cancelled = new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason)));
  cancelled.catch(() => {});
  try {
    const outputs = [];
    for (const [index, file] of files.entries()) {
      const isPdf = extOf(file.name) === 'pdf';
      const view = isPdf ? await openForView(file) : null;
      const total = view?.numPages ?? 1;
      const pages = [];
      const merged = options.format === 'pdf' ? await PDFDocument.create() : null;
      try {
        for (let n = 1; n <= total; n++) {
          signal.throwIfAborted();
          const label = total > 1 ? `Reading page ${n} of ${total}` : `Reading ${file.name}`;
          report = (part) => progress((index + (n - 1 + part) / total) / files.length, label);
          report(0);
          let image = file;
          let size = null;
          if (view) {
            const { canvas, width, height } = await renderPage(view, n, { scale: 250 / 72, maxPixels: 10_000_000 });
            image = canvas;
            size = [width, height];
          }
          const { data } = await Promise.race([worker.recognize(image, {}, { text: true, pdf: Boolean(merged) }), cancelled]);
          pages.push(data.text.trim() ? data.text.trim().split(/\n\s*\n/).map((block) => block.split('\n')) : []);
          if (merged) {
            const [page] = await merged.copyPages(await PDFDocument.load(new Uint8Array(data.pdf)), [0]);
            merged.addPage(page);
            if (size) page.scale(size[0] / page.getWidth(), size[1] / page.getHeight());
          }
        }
      } finally {
        await view?.loadingTask.destroy();
      }
      if (!pages.some((page) => page.length)) throw new UserError(`No text was found in “${file.name}”. Try a sharper scan, or another language.`);
      outputs.push(merged ? { name: suffix(file, 'searchable'), bytes: await merged.save() } : await textOutput(file, pages, options.format));
    }
    return { outputs, warnings: ['Text recognition is never perfect. Check names, numbers and dates against the original.'] };
  } finally {
    signal.removeEventListener('abort', stop);
    await worker.terminate();
  }
}

/* ---------- Pages per sheet ---------- */

export async function pagesPerSheet({ files: [file], options }) {
  const { PDFDocument, degrees, rgb } = await loadPdfLib();
  const source = await openForEdit(file);
  const output = await PDFDocument.create();
  const perSheet = Number(options.count);
  const first = viewOf(source.getPage(0));
  const wide = first.width > first.height;
  // Two upright pages sit side by side; two wide ones are stacked. Larger grids follow the page shape.
  const landscape = perSheet === 2 ? !wide : wide;
  const [cols, rows] = { 2: wide ? [1, 2] : [2, 1], 4: [2, 2], 9: [3, 3] }[perSheet];
  let [width, height] = PAGE_SIZES_MM[options.pageSize].map(mmToPt);
  if (landscape) [width, height] = [height, width];
  const gap = 14;
  const cellWidth = (width - gap * (cols + 1)) / cols;
  const cellHeight = (height - gap * (rows + 1)) / rows;
  const pages = source.getPages();
  for (const page of pages) if (!page.node.Contents()) page.drawText(''); // a blank page cannot be embedded otherwise
  let sheet;
  for (const [i, page] of pages.entries()) {
    if (i % perSheet === 0) sheet = output.addPage([width, height]);
    const view = viewOf(page);
    const crop = page.getCropBox();
    const embedded = await output.embedPage(page, { left: crop.x, bottom: crop.y, right: crop.x + crop.width, top: crop.y + crop.height });
    const scale = Math.min(cellWidth / view.width, cellHeight / view.height);
    const w = view.width * scale;
    const h = view.height * scale;
    const x = gap + (i % cols) * (cellWidth + gap) + (cellWidth - w) / 2;
    const y = height - gap - (Math.floor((i % perSheet) / cols) + 1) * (cellHeight + gap) + gap + (cellHeight - h) / 2;
    // Turning a page clockwise moves its origin to another corner of the cell.
    const [ox, oy] = { 0: [0, 0], 90: [0, h], 180: [w, h], 270: [w, 0] }[view.angle] ?? [0, 0];
    sheet.drawPage(embedded, { x: x + ox, y: y + oy, width: crop.width * scale, height: crop.height * scale, rotate: degrees(-view.angle) });
    if (options.border) sheet.drawRectangle({ x, y, width: w, height: h, borderWidth: 0.6, borderColor: rgb(0.6, 0.6, 0.62) });
  }
  return { outputs: [{ name: suffix(file, `${perSheet}-per-sheet`), bytes: await output.save() }] };
}

/* ---------- Document details ---------- */

export async function editDetails({ files, options }) {
  const { PDFName } = await loadPdfLib();
  const outputs = [];
  for (const file of files) {
    const pdf = await openForEdit(file);
    pdf.catalog.delete(PDFName.of('Metadata')); // the second, XML copy of the same details
    const now = new Date();
    pdf.setTitle(options.title.trim());
    pdf.setAuthor(options.author.trim());
    pdf.setSubject(options.subject.trim());
    pdf.setKeywords([]);
    pdf.setCreator('');
    pdf.setProducer('');
    pdf.setCreationDate(now);
    pdf.setModificationDate(now);
    outputs.push({ name: suffix(file, 'details'), bytes: await pdf.save() });
  }
  return { outputs };
}
