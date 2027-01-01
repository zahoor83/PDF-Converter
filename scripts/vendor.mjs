// Copies the browser builds of our libraries from node_modules into /vendor.
// Run `npm install && npm run vendor` after changing a version, then raise VENDOR in sw.js.
import { cp, mkdir, readdir, readFile, writeFile } from 'node:fs/promises';

const from = (path) => `node_modules/${path}`;
const files = {
  '@cantoo/pdf-lib/dist/pdf-lib.min.js': 'pdf-lib.min.js',
  'jspdf/dist/jspdf.umd.min.js': 'jspdf.umd.min.js',
  'mammoth/mammoth.browser.min.js': 'mammoth.browser.min.js',
  'marked/lib/marked.esm.js': 'marked.esm.js',
  'dompurify/dist/purify.es.mjs': 'purify.es.js',
  'fflate/esm/browser.js': 'fflate.js',
  // .mjs is served with the wrong type by some hosts, so these become .js
  'pdfjs-dist/legacy/build/pdf.min.mjs': 'pdfjs/pdf.min.js',
  'tesseract.js/dist/tesseract.min.js': 'tesseract/tesseract.min.js',
  'tesseract.js/dist/worker.min.js': 'tesseract/worker.min.js',
  'tesseract.js-core/tesseract-core-simd-lstm.wasm.js': 'tesseract/tesseract-core-simd-lstm.wasm.js',
  'pdfjs-dist/legacy/build/pdf.worker.min.mjs': 'pdfjs/pdf.worker.min.js',
};

await mkdir('vendor/pdfjs', { recursive: true });
await mkdir('vendor/tesseract/lang', { recursive: true });
await mkdir('vendor/licenses', { recursive: true });
for (const [source, target] of Object.entries(files)) {
  const code = (await readFile(from(source), 'utf8')).replace(/\n?\/\/# sourceMappingURL=.*\s*$/, '\n');
  await writeFile(`vendor/${target}`, code);
}
for (const dir of ['cmaps', 'standard_fonts', 'wasm']) {
  await cp(from(`pdfjs-dist/${dir}`), `vendor/pdfjs/${dir}`, { recursive: true, filter: (path) => !/quickjs/i.test(path) });
}
for (const lang of ['eng', 'urd']) {
  await cp(from(`@tesseract.js-data/${lang}/4.0.0_best_int/${lang}.traineddata.gz`), `vendor/tesseract/lang/${lang}.traineddata.gz`);
}
for (const name of ['@cantoo/pdf-lib', 'jspdf', 'mammoth', 'marked', 'dompurify', 'fflate', 'pdfjs-dist', 'tesseract.js-core']) {
  const license = (await readdir(from(name))).find((file) => /^licen[sc]e(\.\w+)?$/i.test(file));
  if (license) await cp(from(`${name}/${license}`), `vendor/licenses/${name.replace(/^@|\//g, (c) => (c === '/' ? '-' : ''))}.txt`);
}
console.log('vendor/ is up to date');
