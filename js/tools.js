// The tool catalogue. The interface is generated from this list.
import { imagesToPdf } from './core/images.js';
import { documentsToPdf } from './core/document.js';
import {
  compressPdf, mergePdfs, numberPdf, organizePdf, pdfToImages, protectPdf, splitPdf, unlockPdf, watermarkPdf,
} from './core/pdf.js';

const IMAGE_TYPES = ['jpg', 'jpeg', 'png', 'webp', 'gif', 'bmp', 'svg', 'avif'];

const select = (id, label, value, choices, extra) => ({ id, type: 'select', label, value, choices, ...extra });
const check = (id, label, value, extra) => ({ id, type: 'checkbox', label, value, ...extra });

const pageSize = (extra = []) =>
  select('pageSize', 'Page size', 'a4', [['a4', 'A4'], ['a3', 'A3'], ['a5', 'A5'], ['letter', 'US Letter'], ['legal', 'US Legal'], ...extra]);

const documentOptions = (fontSize) => [
  pageSize(),
  select('orientation', 'Orientation', 'portrait', [['portrait', 'Portrait'], ['landscape', 'Landscape']]),
  select('margin', 'Margins', '20', [['0', 'None'], ['10', 'Narrow'], ['20', 'Normal'], ['30', 'Wide']]),
  select('fontSize', 'Text size', fontSize, [['12', 'Small'], ['14.667', 'Normal'], ['17', 'Large'], ['20', 'Extra large']]),
  check('pageNumbers', 'Add page numbers', false),
];

const SELECTABLE = 'The PDF contains real text you can select and search. Urdu, Arabic and other complex scripts keep their correct shape, and are placed as sharp images.';

export const GROUPS = ['Convert', 'Organize', 'Finish & secure'];

export const TOOLS = [
  {
    id: 'images', icon: 'images', group: 'Convert', title: 'Images to PDF', action: 'Create PDF',
    description: 'Photos, scans and screenshots into one tidy document.',
    accept: IMAGE_TYPES, multiple: true, paste: true, run: imagesToPdf,
    options: [
      pageSize([['fit', 'Same as image']]),
      select('orientation', 'Orientation', 'auto', [['auto', 'Match each image'], ['portrait', 'Portrait'], ['landscape', 'Landscape']], { when: (o) => o.pageSize !== 'fit' }),
      select('margin', 'Margins', '10', [['0', 'None'], ['5', 'Small'], ['10', 'Normal'], ['20', 'Large']], { when: (o) => o.pageSize !== 'fit' }),
      select('quality', 'Image quality', 'balanced', [['small', 'Small file'], ['balanced', 'Balanced'], ['high', 'High'], ['original', 'Original, no loss for JPG and PNG']]),
      check('combine', 'Put all images in one PDF', true, { when: (_, files) => files.length > 1 }),
    ],
  },
  {
    id: 'word', icon: 'word', group: 'Convert', title: 'Word to PDF', action: 'Convert to PDF',
    description: 'DOCX letters, reports and CVs, with selectable text.',
    accept: ['docx'], multiple: true, run: documentsToPdf, options: documentOptions('14.667'),
    note: `${SELECTABLE} Headings, lists, tables, links and images are kept; exact fonts, headers, footers and text boxes are not. For old .doc files, save them as .docx in Word first.`,
  },
  {
    id: 'documents', icon: 'docs', group: 'Convert', title: 'Text & web to PDF', action: 'Convert to PDF',
    description: 'TXT, Markdown, HTML and CSV into clean pages.',
    accept: ['txt', 'md', 'markdown', 'html', 'htm', 'csv'], multiple: true, run: documentsToPdf,
    options: documentOptions('14.667'), note: SELECTABLE,
  },
  {
    id: 'pdf-to-images', icon: 'toimages', group: 'Convert', title: 'PDF to images', action: 'Create images',
    description: 'Save pages as JPG or PNG for sharing.',
    accept: ['pdf'], run: pdfToImages,
    options: [
      { id: 'pages', type: 'text', label: 'Pages', value: '', placeholder: 'All pages, or 1, 3, 5-8' },
      select('format', 'Format', 'jpg', [['jpg', 'JPG'], ['png', 'PNG']]),
      select('dpi', 'Resolution', '150', [['96', 'Screen, 96 dpi'], ['150', 'Standard, 150 dpi'], ['300', 'Print, 300 dpi']]),
    ],
  },
  {
    id: 'merge', icon: 'merge', group: 'Organize', title: 'Merge PDFs', action: 'Merge PDFs',
    description: 'Join several PDFs in the order you choose.',
    accept: ['pdf'], multiple: true, min: 2, run: mergePdfs, options: [],
    note: 'Files are joined from top to bottom. Use the arrows or drag to change the order.',
  },
  {
    id: 'split', icon: 'split', group: 'Organize', title: 'Split PDF', action: 'Split PDF',
    description: 'Extract pages, or break a document into parts.',
    accept: ['pdf'], run: splitPdf,
    options: [
      select('mode', 'How to split', 'extract', [['extract', 'Extract pages into one PDF'], ['ranges', 'One PDF for each range'], ['every', 'Every few pages']]),
      { id: 'pages', type: 'text', label: 'Pages', value: '', placeholder: '1, 3, 5-8', when: (o) => o.mode !== 'every' },
      { id: 'size', type: 'number', label: 'Pages in each file', value: '1', min: 1, when: (o) => o.mode === 'every' },
    ],
  },
  {
    id: 'organize', icon: 'organize', group: 'Organize', title: 'Organize pages', action: 'Save PDF',
    description: 'Reorder, rotate and delete pages by sight.',
    accept: ['pdf'], run: organizePdf, options: [], pageGrid: true,
  },
  {
    id: 'compress', icon: 'compress', group: 'Finish & secure', title: 'Compress PDF', action: 'Compress PDF',
    description: 'Make a PDF small enough to email or upload.',
    accept: ['pdf'], multiple: true, run: compressPdf,
    options: [
      select('level', 'Compression', 'balanced', [['light', 'Light, best quality'], ['balanced', 'Balanced'], ['flatten', 'Strongest, pages become images']]),
    ],
    note: 'Light and Balanced shrink the photos and keep text selectable. Strongest turns each page into a picture, which suits scans.',
  },
  {
    id: 'watermark', icon: 'watermark', group: 'Finish & secure', title: 'Add watermark', action: 'Add watermark',
    description: 'Stamp DRAFT, a name or a company on every page.',
    accept: ['pdf'], multiple: true, run: watermarkPdf,
    options: [
      { id: 'text', type: 'text', label: 'Watermark text', value: 'CONFIDENTIAL', maxlength: 80 },
      select('layout', 'Layout', 'diagonal', [['diagonal', 'Diagonal'], ['center', 'Straight, in the centre'], ['tiled', 'Repeated']]),
      select('color', 'Colour', '#5b6472', [['#5b6472', 'Grey'], ['#b3261e', 'Red'], ['#1f4e9e', 'Blue']]),
      select('opacity', 'Strength', '0.2', [['0.1', 'Faint'], ['0.2', 'Normal'], ['0.4', 'Strong']]),
    ],
  },
  {
    id: 'page-numbers', icon: 'numbers', group: 'Finish & secure', title: 'Page numbers', action: 'Add numbers',
    description: 'Number the pages of any existing PDF.',
    accept: ['pdf'], multiple: true, run: numberPdf,
    options: [
      select('position', 'Position', 'bottom-center', [['bottom-center', 'Bottom centre'], ['bottom-right', 'Bottom right'], ['bottom-left', 'Bottom left'], ['top-center', 'Top centre'], ['top-right', 'Top right'], ['top-left', 'Top left']]),
      select('format', 'Format', 'n', [['n', '1'], ['page', 'Page 1'], ['of', 'Page 1 of 10']]),
      { id: 'start', type: 'number', label: 'Start from', value: '1', min: 0 },
      check('skipFirst', 'Leave the cover page without a number', false),
    ],
  },
  {
    id: 'protect', icon: 'lock', group: 'Finish & secure', title: 'Protect PDF', action: 'Protect PDF',
    description: 'Lock a document with a password.',
    accept: ['pdf'], multiple: true, run: protectPdf,
    options: [
      { id: 'password', type: 'password', label: 'Password', value: '', autocomplete: 'new-password' },
      { id: 'confirm', type: 'password', label: 'Repeat password', value: '', autocomplete: 'new-password' },
      check('allowCopy', 'Allow copying text', true),
    ],
    note: 'The password is never stored. If you forget it, the protected file cannot be opened, so keep the original.',
  },
  {
    id: 'unlock', icon: 'unlock', group: 'Finish & secure', title: 'Unlock PDF', action: 'Remove password',
    description: 'Remove a password you already know.',
    accept: ['pdf'], multiple: true, run: unlockPdf, acceptsLocked: true,
    options: [{ id: 'password', type: 'password', label: 'Current password', value: '', autocomplete: 'off' }],
    note: 'Use this only for documents you are allowed to unlock.',
  },
];

export const toolById = (id) => TOOLS.find((tool) => tool.id === id);
