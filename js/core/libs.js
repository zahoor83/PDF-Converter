// Third-party libraries are self-hosted in /vendor and fetched only when a tool needs them.
import { UserError } from './util.js';

const base = new URL('../../vendor/', import.meta.url);
export const vendorUrl = (path) => new URL(path, base).href;

const pending = new Map();

function once(key, load) {
  if (!pending.has(key)) {
    pending.set(
      key,
      load().catch((error) => {
        pending.delete(key); // allow a retry after a network failure
        console.error(error);
        throw new UserError('Part of the app could not be loaded. Check your connection and try again.');
      }),
    );
  }
  return pending.get(key);
}

const script = (file, pick) =>
  once(
    file,
    () =>
      new Promise((resolve, reject) => {
        const el = document.createElement('script');
        el.src = vendorUrl(file);
        el.onload = () => (pick() ? resolve(pick()) : reject(new Error(`${file} did not initialise`)));
        el.onerror = () => {
          el.remove();
          reject(new Error(`${file} failed to load`));
        };
        document.head.append(el);
      }),
  );

export const loadPdfLib = () => script('pdf-lib.min.js', () => window.PDFLib);
export const loadJsPDF = () => script('jspdf.umd.min.js', () => window.jspdf?.jsPDF);
export const loadMammoth = () => script('mammoth.browser.min.js', () => window.mammoth);
export const loadTesseract = () => script('tesseract/tesseract.min.js', () => window.Tesseract);
export const loadMarked = () => once('marked', () => import('../../vendor/marked.esm.js'));
export const loadPurify = () => once('purify', async () => (await import('../../vendor/purify.es.js')).default);
export const loadZip = () => once('zip', () => import('../../vendor/fflate.js'));
export const loadCoverage = () =>
  once('coverage', async () => new RegExp((await import('../../vendor/fonts/coverage.js')).default, 'u'));
export const loadPdfJs = () =>
  once('pdfjs', async () => {
    const pdfjs = await import('../../vendor/pdfjs/pdf.min.js');
    pdfjs.GlobalWorkerOptions.workerSrc = vendorUrl('pdfjs/pdf.worker.min.js');
    return pdfjs;
  });

const binaries = new Map();
export async function loadBinary(path) {
  if (!binaries.has(path)) {
    const response = await fetch(vendorUrl(path)).catch(() => null);
    if (!response?.ok) throw new UserError('A font could not be loaded. Check your connection and try again.');
    binaries.set(path, new Uint8Array(await response.arrayBuffer()));
  }
  return binaries.get(path);
}
