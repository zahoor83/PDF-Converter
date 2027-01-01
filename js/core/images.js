// Images to PDF.
import { loadPdfLib } from './libs.js';
import { PAGE_SIZES_MM, UserError, dateStamp, extOf, jpegInfo, mmToPt, stemOf } from './util.js';

const PRESETS = {
  small: { edge: 1600, quality: 0.6 },
  balanced: { edge: 2400, quality: 0.8 },
  high: { edge: 4000, quality: 0.92 },
  original: { edge: 8000, quality: 0.95 },
};

export function canvasToBytes(canvas, type, quality) {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) =>
        blob
          ? blob.arrayBuffer().then((buffer) => resolve(new Uint8Array(buffer)), reject)
          : reject(new UserError('This device ran out of memory. Try a lower quality or fewer files.')),
      type,
      quality,
    );
  });
}

async function decode(file) {
  if (extOf(file.name) !== 'svg') {
    try {
      const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
      return { source: bitmap, width: bitmap.width, height: bitmap.height, close: () => bitmap.close() };
    } catch {
      // Some browsers cannot decode every format here; the <img> route below may still work.
    }
  }
  const url = URL.createObjectURL(file);
  const image = new Image();
  image.src = url;
  try {
    await image.decode();
  } catch {
    URL.revokeObjectURL(url);
    throw new UserError(`“${file.name}” is damaged or is not an image this browser can read.`);
  }
  return {
    source: image,
    width: image.naturalWidth || 1000,
    height: image.naturalHeight || 1000,
    close: () => URL.revokeObjectURL(url),
  };
}

/** Returns { type: 'jpg' | 'png', bytes, width, height } with the display size in pixels. */
async function prepare(file, presetName) {
  const preset = PRESETS[presetName] ?? PRESETS.balanced;
  const ext = extOf(file.name);

  if (presetName === 'original' && /^jpe?g$/.test(ext)) {
    const bytes = new Uint8Array(await file.arrayBuffer());
    const info = jpegInfo(bytes);
    // Upright RGB/grey photos can go in untouched, with no loss at all.
    if (info.orientation === 1 && (info.components === 1 || info.components === 3)) {
      return { type: 'jpg', bytes, width: info.width, height: info.height };
    }
  }

  const image = await decode(file);
  try {
    const vector = ext === 'svg';
    const longest = Math.max(image.width, image.height);
    const scale = vector ? preset.edge / longest : Math.min(1, preset.edge / longest);
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(image.width * scale));
    canvas.height = Math.max(1, Math.round(image.height * scale));
    const context = canvas.getContext('2d');
    const lossless = presetName === 'original' && ext === 'png';
    if (!lossless) {
      context.fillStyle = '#fff';
      context.fillRect(0, 0, canvas.width, canvas.height);
    }
    context.imageSmoothingQuality = 'high';
    context.drawImage(image.source, 0, 0, canvas.width, canvas.height);
    const bytes = await canvasToBytes(canvas, lossless ? 'image/png' : 'image/jpeg', preset.quality);
    canvas.width = 0; // releases the pixels straight away on iOS
    return { type: lossless ? 'png' : 'jpg', bytes, width: image.width, height: image.height };
  } finally {
    image.close();
  }
}

async function addImagePage(pdf, file, options) {
  const image = await prepare(file, options.quality);
  const embedded = image.type === 'png' ? await pdf.embedPng(image.bytes) : await pdf.embedJpg(image.bytes);

  if (options.pageSize === 'fit') {
    const width = image.width * 0.75;
    const height = image.height * 0.75;
    pdf.addPage([width, height]).drawImage(embedded, { x: 0, y: 0, width, height });
    return;
  }

  let [width, height] = PAGE_SIZES_MM[options.pageSize].map(mmToPt);
  const landscape =
    options.orientation === 'landscape' || (options.orientation === 'auto' && image.width > image.height);
  if (landscape) [width, height] = [height, width];
  const margin = mmToPt(Number(options.margin));
  const scale = Math.min((width - margin * 2) / image.width, (height - margin * 2) / image.height);
  const w = image.width * scale;
  const h = image.height * scale;
  pdf.addPage([width, height]).drawImage(embedded, { x: (width - w) / 2, y: (height - h) / 2, width: w, height: h });
}

export async function imagesToPdf({ files, options, progress, signal }) {
  const { PDFDocument } = await loadPdfLib();
  const outputs = [];
  let pdf = null;
  for (const [index, file] of files.entries()) {
    signal.throwIfAborted();
    progress(index / files.length, `Adding image ${index + 1} of ${files.length}`);
    pdf ??= await PDFDocument.create();
    await addImagePage(pdf, file, options);
    if (!options.combine) {
      outputs.push({ name: `${stemOf(file.name)}.pdf`, bytes: await pdf.save() });
      pdf = null;
    }
  }
  if (pdf) {
    const name = files.length === 1 ? stemOf(files[0].name) : `images-${dateStamp()}`;
    outputs.push({ name: `${name}.pdf`, bytes: await pdf.save() });
  }
  return { outputs };
}
