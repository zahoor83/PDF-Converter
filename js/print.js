import { pagesForPrint } from './core/pdf-edit.js';
import { dialog, h } from './ui.js';

/** Prepare a PDF, then offer the Print button: browsers want a fresh tap before they open the print window. */
export async function printPdf(file, pages = '', job) {
  const { urls, size } = await pagesForPrint(file, pages, job);
  const images = urls.map((src) => h('img', { src, alt: '' }));
  await Promise.all(images.map((image) => image.decode().catch(() => {})));
  const area = h('div', { id: 'print-area' },
    h('style', {}, `@page { size: ${size.width.toFixed(1)}pt ${size.height.toFixed(1)}pt; margin: 0; }`), images);
  document.body.append(area);
  const box = dialog('Ready to print',
    h('p', {}, `${urls.length} page${urls.length === 1 ? '' : 's'} of “${file.name}”. Choose the printer, copies and paper size in the next window.`),
    h('div.dialog-actions', { style: 'margin-top:16px' },
      h('button.button.primary', { type: 'button', onclick: () => print() }, 'Print'),
      h('button.button', { type: 'button', onclick: () => box.close() }, 'Done')));
  box.addEventListener('close', () => {
    area.remove();
    urls.forEach((url) => URL.revokeObjectURL(url));
  });
}

export async function printTool({ files: [file], options, progress, signal }) {
  await printPdf(file, options.pages, { progress, signal });
  return { outputs: [] };
}
