// The tool catalogue. The interface is generated from this list.
import { compressImages, imagesToPdf } from './core/images.js';
import { documentsToPdf } from './core/document.js';
import {
  compressPdf, mergePdfs, numberPdf, organizePdf, pdfToImages, protectPdf, splitPdf, unlockPdf, watermarkPdf,
} from './core/pdf.js';
import {
  cropPdf, editDetails, fillForm, ocr, pagesPerSheet, pdfToText, redactPdf, signPdf,
} from './core/pdf-extra.js';
import { annotatePdf, editText, pdfToLongImage } from './core/pdf-edit.js';
import { printTool } from './print.js';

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

export const GROUPS = ['Convert', 'Edit & sign', 'Manage', 'Organize', 'Finish & secure'];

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
    id: 'pdf-to-long-image', icon: 'long', group: 'Convert', title: 'PDF to long image', action: 'Create long image',
    description: 'Join all pages into one tall picture for WhatsApp.',
    accept: ['pdf'], run: pdfToLongImage,
    options: [
      { id: 'pages', type: 'text', label: 'Pages', value: '', placeholder: 'All pages, or 1, 3, 5-8' },
      select('width', 'Width', '1080', [['720', 'Small, 720 pixels'], ['1080', 'Normal, 1080 pixels'], ['1600', 'Sharp, 1600 pixels']]),
      select('format', 'Format', 'jpg', [['jpg', 'JPG'], ['png', 'PNG']]),
      check('gap', 'Leave a gap between pages', false),
    ],
    note: 'A very long document is saved as several long pictures, because phones cannot open a picture that is too tall.',
  },
  {
    id: 'pdf-to-text', icon: 'totext', group: 'Convert', title: 'PDF to text or Word', action: 'Get the text',
    description: 'Take the words out as a TXT or editable DOCX.',
    accept: ['pdf'], multiple: true, run: pdfToText,
    options: [select('format', 'Save as', 'docx', [['docx', 'Word document (.docx)'], ['txt', 'Plain text (.txt)']])],
    note: 'Only the text is kept. Images, tables and the page design are not copied. For a scanned PDF use Scan to text.',
  },
  {
    id: 'ocr', icon: 'ocr', group: 'Convert', title: 'Scan to text (OCR)', action: 'Read the text',
    description: 'Read English and Urdu text from scans and photos.',
    accept: ['pdf', 'jpg', 'jpeg', 'png', 'webp', 'bmp'], multiple: true, run: ocr,
    options: [
      select('language', 'Language in the scan', 'eng', [['eng', 'English'], ['urd', 'Urdu'], ['eng+urd', 'English and Urdu']]),
      select('format', 'Save as', 'pdf', [['pdf', 'Searchable PDF'], ['docx', 'Word document (.docx)'], ['txt', 'Plain text (.txt)']]),
    ],
    note: 'Reading takes a few seconds for each page. Straight, sharp scans give the best result. Printed text works; handwriting does not. The first use loads about 8 MB.',
  },
  {
    id: 'edit-text', icon: 'edit', group: 'Edit & sign', title: 'Edit text', action: 'Save edited PDF',
    description: 'Change or delete words already in the PDF.',
    accept: ['pdf'], run: editText, options: [], panel: 'edit',
  },
  {
    id: 'annotate', icon: 'annotate', group: 'Edit & sign', title: 'Annotate PDF', action: 'Save annotated PDF',
    description: 'Highlight, draw, and add arrows, boxes and comments.',
    accept: ['pdf'], run: annotatePdf, options: [], panel: 'annotate',
  },
  {
    id: 'sign', icon: 'sign', group: 'Edit & sign', title: 'Sign & add text', action: 'Save signed PDF',
    description: 'Draw your signature, add text or a date anywhere.',
    accept: ['pdf'], run: signPdf, options: [], panel: 'sign',
  },
  {
    id: 'fill-form', icon: 'form', group: 'Edit & sign', title: 'Fill PDF form', action: 'Save filled PDF',
    description: 'Complete form fields and lock the answers.',
    accept: ['pdf'], run: fillForm, panel: 'form',
    options: [check('flatten', 'Lock the answers so they cannot be edited', false)],
  },
  {
    id: 'redact', icon: 'redact', group: 'Edit & sign', title: 'Redact PDF', action: 'Remove for good',
    description: 'Black out private details permanently.',
    accept: ['pdf'], run: redactPdf, options: [], panel: 'redact',
  },
  {
    id: 'crop', icon: 'crop', group: 'Edit & sign', title: 'Crop PDF', action: 'Crop PDF',
    description: 'Trim wide margins or keep one part of the page.',
    accept: ['pdf'], run: cropPdf, panel: 'crop',
    options: [select('scope', 'Apply to', 'all', [['all', 'Every page'], ['page', 'Only the page shown']])],
    note: 'Cropping hides what is outside the frame but does not delete it. To remove private details use Redact PDF.',
  },
  {
    id: 'print', icon: 'print', group: 'Manage', title: 'Print PDF', action: 'Prepare to print',
    description: 'Print all pages, or only the ones you need.',
    accept: ['pdf'], run: printTool,
    options: [{ id: 'pages', type: 'text', label: 'Pages', value: '', placeholder: 'All pages, or 1, 3, 5-8' }],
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
    accept: ['pdf'], run: organizePdf, options: [], panel: 'pages',
  },
  {
    id: 'pages-per-sheet', icon: 'sheets', group: 'Organize', title: 'Pages per sheet', action: 'Create sheets',
    description: 'Print 2, 4 or 9 pages on each sheet of paper.',
    accept: ['pdf'], run: pagesPerSheet,
    options: [
      select('count', 'Pages on each sheet', '2', [['2', '2'], ['4', '4'], ['9', '9']]),
      pageSize(), check('border', 'Draw a border around each page', true),
    ],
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
    id: 'compress-image', icon: 'images', group: 'Finish & secure', title: 'Compress image', action: 'Compress images',
    description: 'Shrink photos, or fit them under a size like 100 KB.',
    accept: IMAGE_TYPES.filter((ext) => ext !== 'svg'), multiple: true, paste: true, run: compressImages,
    options: [
      select('target', 'Target size', '0', [['0', 'No target, use quality'], ['20', 'Under 20 KB'], ['50', 'Under 50 KB'], ['100', 'Under 100 KB'], ['200', 'Under 200 KB'], ['500', 'Under 500 KB'], ['1024', 'Under 1 MB']]),
      select('quality', 'Quality', '0.75', [['0.5', 'Small file'], ['0.75', 'Balanced'], ['0.88', 'High']], { when: (o) => o.target === '0' }),
      select('edge', 'Longest side', '0', [['0', 'Keep size'], ['2560', '2560 pixels'], ['1920', '1920 pixels'], ['1280', '1280 pixels'], ['800', '800 pixels']]),
      select('format', 'Save as', 'jpg', [['jpg', 'JPG, works everywhere'], ['webp', 'WebP, smaller']]),
    ],
    note: 'Application websites often ask for a photo under 50 or 100 KB. Choose that as the target size.',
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
  {
    id: 'details', icon: 'details', group: 'Finish & secure', title: 'Document details', action: 'Save details',
    description: 'Set the title and author, or remove hidden details.',
    accept: ['pdf'], multiple: true, run: editDetails,
    options: [
      { id: 'title', type: 'text', label: 'Title', value: '' },
      { id: 'author', type: 'text', label: 'Author', value: '' },
      { id: 'subject', type: 'text', label: 'Subject', value: '' },
    ],
    note: 'Old details, including the name of the program that made the file, are replaced. Leave a box empty to remove that detail.',
  },
];

export const toolById = (id) => TOOLS.find((tool) => tool.id === id);
