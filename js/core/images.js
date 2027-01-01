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

/** Photo in, smaller photo out. With a target size, quality drops first and dimensions second. */
export async function compressImages({ files, options, progress, signal }) {
  const outputs = [];
  const warnings = [];
  const mime = `image/${options.format === 'jpg' ? 'jpeg' : options.format}`;
  const target = Number(options.target) * 1024;
  for (const [index, file] of files.entries()) {
    signal.throwIfAborted();
    progress(index / files.length, `Compressing ${file.name}`);
    const image = await decode(file);
    try {
      const encode = async (edge, quality) => {
        const scale = Math.min(1, edge / Math.max(image.width, image.height));
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(image.width * scale));
        canvas.height = Math.max(1, Math.round(image.height * scale));
        const context = canvas.getContext('2d');
        if (options.format === 'jpg') {
          context.fillStyle = '#fff';
          context.fillRect(0, 0, canvas.width, canvas.height);
        }
        context.imageSmoothingQuality = 'high';
        context.drawImage(image.source, 0, 0, canvas.width, canvas.height);
        const bytes = await canvasToBytes(canvas, mime, quality);
        canvas.width = 0;
        return bytes;
      };
      let edge = Number(options.edge) || 8000;
      let bytes;
      if (target) {
        edge = Math.min(edge, Math.max(image.width, image.height));
        for (;;) {
          signal.throwIfAborted();
          bytes = null;
          let low = 0.4;
          let high = 0.95;
          for (let i = 0; i < 5; i++) {
            const quality = (low + high) / 2;
            const attempt = await encode(edge, quality);
            if (attempt.length <= target) {
              bytes = attempt;
              low = quality;
            } else high = quality;
          }
          if (bytes || edge < 120) break;
          edge *= 0.8;
        }
        if (!bytes) {
          warnings.push(`“${file.name}” could not be made that small.`);
          continue;
        }
      } else {
        bytes = await encode(edge, Number(options.quality));
        if (bytes.length >= file.size) {
          warnings.push(`“${file.name}” is already small, so no new file was created. Try a lower quality or a smaller size.`);
          continue;
        }
      }
      const type = bytes[0] === 0x89 ? 'png' : options.format; // browsers without WebP support answer with PNG
      outputs.push({ name: `${stemOf(file.name)}-compressed.${type}`, bytes, before: file.size });
    } finally {
      image.close();
    }
  }
  return { outputs, warnings };
}
