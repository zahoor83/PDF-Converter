// App files: network first, so a new deployment shows up at once; cached copy when offline.
// Vendor files: cache first. Raise VENDOR when anything in /vendor changes.
const SHELL = 'zakpdf-shell-v2';
const VENDOR = 'zakpdf-vendor-v1';

const SHELL_FILES = [
  './', 'manifest.webmanifest', 'css/app.css', 'icons/logo.svg', 'icons/icon-192.png',
  'js/theme.js', 'js/app.js', 'js/ui.js', 'js/icons.js', 'js/tools.js', 'js/pwa.js', 'js/workspace.js', 'js/page-grid.js', 'js/stage.js', 'js/form-panel.js',
  'js/page-view.js', 'js/text-editor.js', 'js/annotator.js', 'js/print.js', 'js/files-page.js',
  'js/core/util.js', 'js/core/libs.js', 'js/core/images.js', 'js/core/document.js', 'js/core/pdf.js', 'js/core/pdf-extra.js', 'js/core/pdf-edit.js', 'js/core/content-edit.js', 'js/core/library.js',
  'vendor/fonts/inter.woff2', 'vendor/fonts/fraunces.woff2',
];
const VENDOR_FILES = [
  'pdf-lib.min.js', 'jspdf.umd.min.js', 'mammoth.browser.min.js', 'marked.esm.js', 'purify.es.js', 'fflate.js',
  'pdfjs/pdf.min.js', 'pdfjs/pdf.worker.min.js', 'fonts/coverage.js',
  'fonts/sans-regular.ttf', 'fonts/sans-bold.ttf', 'fonts/sans-italic.ttf', 'fonts/sans-bolditalic.ttf', 'fonts/mono-regular.ttf',
  'tesseract/tesseract.min.js', 'tesseract/worker.min.js', 'tesseract/tesseract-core-simd-lstm.wasm.js',
  'tesseract/lang/eng.traineddata.gz', 'tesseract/lang/urd.traineddata.gz',
  'pdfjs/wasm/openjpeg.wasm', 'pdfjs/wasm/jbig2.wasm', 'pdfjs/wasm/qcms_bg.wasm',
  'pdfjs/standard_fonts/LiberationSans-Regular.ttf', 'pdfjs/standard_fonts/LiberationSans-Bold.ttf',
].map((file) => `vendor/${file}`);

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(SHELL)
      .then((cache) => cache.addAll(SHELL_FILES.map((url) => new Request(url, { cache: 'reload' }))))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    for (const key of await caches.keys()) {
      if (key.startsWith('zakpdf-') && key !== SHELL && key !== VENDOR) await caches.delete(key);
    }
    await self.clients.claim();
  })());
});

self.addEventListener('message', (event) => {
  if (event.data !== 'cache-all') return;
  event.waitUntil((async () => {
    const cache = await caches.open(VENDOR);
    for (const file of VENDOR_FILES) {
      if (!(await cache.match(file))) await cache.add(file).catch(() => {});
    }
  })());
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== location.origin) return;
  const vendor = url.pathname.includes('/vendor/');

  event.respondWith((async () => {
    const cache = await caches.open(vendor ? VENDOR : SHELL);
    const key = request.mode === 'navigate' ? './' : request;
    if (vendor) {
      const hit = (await cache.match(key)) ?? (await caches.match(key));
      if (hit) return hit;
    }
    try {
      const response = await fetch(request);
      if (response.ok && response.status === 200) event.waitUntil(cache.put(key, response.clone()));
      return response;
    } catch (error) {
      const hit = await cache.match(key, { ignoreSearch: true });
      if (hit) return hit;
      throw error;
    }
  })());
});
