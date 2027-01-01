// Drives every tool in a real Chrome and checks the files it produces.
// Usage: node tests/e2e.mjs [name filter]      Needs Google Chrome.
import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { chromium } from 'playwright-core';
import { strToU8, strFromU8, unzipSync, zipSync } from 'fflate';
import * as PDFLib from '@cantoo/pdf-lib';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { serve } from '../scripts/serve.mjs';

const { PDFDocument, StandardFonts, degrees } = PDFLib;
const filter = process.argv[2] ?? '';
await mkdir('test-results', { recursive: true });
const server = await serve(0);
const origin = `http://localhost:${server.address().port}`;
const browser = await chromium.launch({ channel: 'chrome' });

/* ---------- Helpers ---------- */

const file = (name, bytes) => ({ name, mimeType: 'application/octet-stream', buffer: Buffer.from(bytes) });
const text = async (bytes, password) => {
  const doc = await getDocument({ data: new Uint8Array(bytes), password, verbosity: 0 }).promise;
  const pages = [];
  for (let n = 1; n <= doc.numPages; n++) {
    pages.push((await (await doc.getPage(n)).getTextContent()).items.map((item) => item.str).join(' ').replace(/\s+/g, ' ').trim());
  }
  await doc.loadingTask.destroy();
  return pages;
};
const makePdf = async (count, { prefix = 'Page', rotate = 0, size = [400, 600] } = {}) => {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  for (let i = 1; i <= count; i++) {
    const page = doc.addPage(size);
    page.drawText(`${prefix} ${i}`, { x: 60, y: 500, size: 24, font });
    if (rotate) page.setRotation(degrees(rotate));
  }
  return doc.save();
};
const picture = async (page, width, height, type = 'image/png') =>
  Buffer.from(await page.evaluate(([w, h, t]) => {
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const c = canvas.getContext('2d');
    for (let i = 0; i < 900; i++) {
      c.fillStyle = `hsl(${(i * 47) % 360} 70% ${30 + (i % 50)}%)`;
      c.fillRect((i * 97) % w, (i * 61) % h, w / 9, h / 11);
    }
    return canvas.toDataURL(t, 0.95).split(',')[1];
  }, [width, height, type]), 'base64');

const docx = (body) => zipSync({
  '[Content_Types].xml': strToU8('<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>'),
  '_rels/.rels': strToU8('<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>'),
  'word/document.xml': strToU8(`<?xml version="1.0"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${body}</w:body></w:document>`),
});

async function open(tool, files) {
  const context = await browser.newContext({ serviceWorkers: 'block', acceptDownloads: true, reducedMotion: 'reduce', viewport: { width: 1280, height: 900 } });
  const page = await context.newPage();
  page.problems = [];
  page.on('pageerror', (error) => page.problems.push(String(error)));
  page.on('console', (message) => message.type() === 'error' && page.problems.push(message.text()));
  page.on('request', (request) => !/^(http:\/\/localhost|blob:|data:)/.test(request.url()) && page.problems.push(`Left the device: ${request.url()}`));
  await page.goto(`${origin}/#/${tool}`);
  await page.waitForSelector('.tool-grid');
  if (files) await page.setInputFiles('#file-input', typeof files === 'function' ? await files(page) : files);
  return page;
}
async function run(page, { zip = false, timeout = 30_000 } = {}) {
  await page.click('.options button[type=submit]:enabled', { timeout: 15_000 });
  await page.waitForSelector('.results, .message', { timeout });
  const error = await page.$('.message.error');
  if (error) throw new Error(await error.textContent());
  const out = [];
  const buttons = zip ? page.getByRole('button', { name: /ZIP/ }) : page.locator('.results').getByRole('button', { name: 'Download', exact: true });
  for (let i = 0; i < (await buttons.count()); i++) {
    const [download] = await Promise.all([page.waitForEvent('download'), buttons.nth(i).click()]);
    out.push({ name: download.suggestedFilename(), bytes: await readFile(await download.path()) });
    await writeFile(`test-results/${download.suggestedFilename()}`, out.at(-1).bytes);
  }
  return out;
}
const sizeOf = async (bytes) => (await PDFDocument.load(bytes)).getPage(0).getSize();

/* ---------- Tests ---------- */

const tests = {
  async 'images: combined, landscape page, renamed'() {
    const page = await open('images', async (p) => [file('a.png', await picture(p, 800, 500)), file('b.jpg', await picture(p, 500, 800, 'image/jpeg'))]);
    await page.click('.options button[type=submit]');
    await page.waitForSelector('.results');
    await page.fill('.rename', 'My album');
    await page.locator('.rename').blur();
    const [download] = await Promise.all([page.waitForEvent('download'), page.click('.results .primary')]);
    assert.equal(download.suggestedFilename(), 'My album.pdf');
    const pdf = await PDFDocument.load(await readFile(await download.path()));
    assert.equal(pdf.getPageCount(), 2);
    assert.ok(pdf.getPage(0).getWidth() > pdf.getPage(0).getHeight());
    assert.ok(pdf.getPage(1).getWidth() < pdf.getPage(1).getHeight());
    await page.selectOption('#option-pageSize', 'a5'); // old results must not survive a new option
    assert.equal(await page.locator('.results').count(), 0);
    return page;
  },
  async 'images: separate files into a ZIP'() {
    const page = await open('images', async (p) => [file('a.png', await picture(p, 300, 200)), file('b.png', await picture(p, 200, 300))]);
    await page.selectOption('#option-pageSize', 'fit');
    await page.uncheck('#option-combine');
    const [{ bytes }] = await run(page, { zip: true });
    const entries = unzipSync(new Uint8Array(bytes));
    assert.deepEqual(Object.keys(entries), ['a.pdf', 'b.pdf']);
    assert.deepEqual(await sizeOf(entries['a.pdf']), { width: 225, height: 150 });
    return page;
  },
  async 'word: selectable text, page break, zero margin'() {
    const p = (t) => `<w:p><w:r><w:t>${t}</w:t></w:r></w:p>`;
    const page = await open('word', [file('letter.docx', docx(`${p('Dear customer, café résumé')}${p('یہ اردو کا متن ہے')}<w:p><w:r><w:br w:type="page"/></w:r></w:p>${p('Second page here')}`))]);
    await page.selectOption('#option-margin', '0');
    const [{ bytes, name }] = await run(page);
    assert.equal(name, 'letter.pdf');
    const pages = await text(bytes);
    assert.equal(pages.length, 2);
    assert.match(pages[0], /Dear customer, café résumé/);
    assert.equal(pages[1], 'Second page here');
    return page;
  },
  async 'documents: long markdown with table, code, list and unsafe HTML'() {
    const md = `# Report\n\n| Name | Total |\n|---|---|\n| Ali | 50 |\n\n1. one\n2. two\n\n- [x] done\n\n\`\`\`\nconst a = 1;\n\`\`\`\n\n[site](https://example.com) [bad](javascript:alert(1))\n\n<img src="https://example.com/track.png" onerror="window.hacked=1"><script>window.hacked=1</script>\n\n${Array.from({ length: 120 }, (_, i) => `Paragraph number ${i + 1} with a little more text to fill the line.`).join('\n\n')}`;
    const page = await open('documents', [file('notes.md', Buffer.from(md))]);
    await page.check('#option-pageNumbers');
    page.expected = /track\.png|Content Security Policy/;
    const [{ bytes }] = await run(page);
    const pages = await text(bytes);
    const all = pages.join(' ');
    for (const part of ['Report', 'Ali', '1. one', '2. two', '[x] done', 'const a = 1;', `1 / ${pages.length}`]) assert.ok(all.includes(part), part);
    for (let i = 1; i <= 120; i++) assert.equal(all.split(`Paragraph number ${i} with`).length, 2, `paragraph ${i} appears once`);
    assert.equal(await page.evaluate(() => window.hacked), undefined);
    const doc = await getDocument({ data: new Uint8Array(bytes), verbosity: 0 }).promise;
    assert.deepEqual((await (await doc.getPage(1)).getAnnotations()).map((a) => a.url), ['https://example.com/']);
    return page;
  },
  async 'documents: txt, csv and html together'() {
    const page = await open('documents', [file('a.txt', Buffer.from('Line one\r\nLine   two')), file('b.csv', Buffer.from('Item,Price\n"Pen, blue",20')), file('c.html', Buffer.from('<h1>Title</h1><p style="text-transform:uppercase">shout</p>'))]);
    const out = await run(page);
    assert.equal(out.length, 3);
    assert.match((await text(out[0].bytes))[0], /Line one Line two/);
    assert.match((await text(out[1].bytes))[0], /Item Price Pen, blue 20/);
    assert.match((await text(out[2].bytes))[0], /Title SHOUT/);
    return page;
  },
  async 'merge: order follows the list'() {
    const page = await open('merge', [file('one.pdf', await makePdf(2, { prefix: 'One' })), file('two.pdf', await makePdf(1, { prefix: 'Two' }))]);
    await page.click('[aria-label="Move two.pdf up"]');
    assert.deepEqual(await text((await run(page))[0].bytes), ['Two 1', 'One 1', 'One 2']);
    return page;
  },
  async 'split: extract, ranges and every page'() {
    const page = await open('split', [file('book.pdf', await makePdf(5))]);
    await page.fill('#option-pages', '4, 1-2');
    assert.deepEqual(await text((await run(page))[0].bytes), ['Page 4', 'Page 1', 'Page 2']);
    await page.selectOption('#option-mode', 'every');
    await page.fill('#option-size', '2');
    const out = await run(page);
    assert.deepEqual(out.map((item) => item.name), ['book-pages-1-2.pdf', 'book-pages-3-4.pdf', 'book-page-5.pdf']);
    await page.selectOption('#option-mode', 'ranges');
    await page.fill('#option-pages', '9');
    await assert.rejects(run(page), /outside this document/);
    return page;
  },
  async 'organize: move, rotate, delete'() {
    const page = await open('organize', [file('book.pdf', await makePdf(3))]);
    await page.click('[aria-label="Move page 3 earlier"]');
    await page.click('[aria-label="Rotate page 3"]');
    await page.click('[aria-label="Delete page 1"]');
    await page.waitForSelector('.sheet canvas');
    const [{ bytes }] = await run(page);
    assert.deepEqual(await text(bytes), ['Page 3', 'Page 2']);
    assert.equal((await PDFDocument.load(bytes)).getPage(0).getRotation().angle, 90);
    return page;
  },
  async 'compress: smaller and still selectable'() {
    const page = await open('compress', async (p) => {
      const doc = await PDFDocument.load(await makePdf(1));
      const image = await doc.embedJpg(await picture(p, 2600, 2000, 'image/jpeg'));
      doc.getPage(0).drawImage(image, { x: 20, y: 20, width: 360, height: 277 });
      return [file('big.pdf', await doc.save())];
    });
    const [{ bytes }] = await run(page);
    assert.match(await page.textContent('.results .file-meta'), /% smaller/);
    assert.deepEqual(await text(bytes), ['Page 1']);
    await page.selectOption('#option-level', 'flatten');
    assert.deepEqual(await text((await run(page))[0].bytes), ['']);
    return page;
  },
  async 'compress image: under 50 KB'() {
    const page = await open('compress-image', async (p) => [file('photo.jpg', await picture(p, 2400, 1800, 'image/jpeg'))]);
    await page.selectOption('#option-target', '50');
    const [{ bytes, name }] = await run(page);
    assert.equal(name, 'photo-compressed.jpg');
    assert.ok(bytes.length <= 50 * 1024 && bytes.length > 15 * 1024, String(bytes.length));
    return page;
  },
  async 'watermark and page numbers on rotated pages'() {
    const source = [file('turned.pdf', await makePdf(2, { rotate: 90 }))];
    const page = await open('watermark', source);
    await page.fill('#option-text', 'خفیہ DRAFT');
    assert.deepEqual(await text((await run(page))[0].bytes), ['Page 1', 'Page 2']);
    const second = await open('page-numbers', source);
    await second.selectOption('#option-format', 'of');
    assert.deepEqual(await text((await run(second))[0].bytes), ['Page 1 Page 1 of 2', 'Page 2 Page 2 of 2']);
    page.problems.push(...second.problems);
    return page;
  },
  async 'protect, then unlock'() {
    const page = await open('protect', [file('secret.pdf', await makePdf(1))]);
    await page.fill('#option-password', 'test-1234');
    await page.fill('#option-confirm', 'test-9999');
    await assert.rejects(run(page), /do not match/);
    await page.fill('#option-confirm', 'test-1234');
    const [{ bytes }] = await run(page);
    await assert.rejects(text(bytes), /password/i);
    assert.deepEqual(await text(bytes, 'test-1234'), ['Page 1']);
    const second = await open('unlock', [file('locked.pdf', bytes)]);
    await second.fill('#option-password', 'wrong');
    await assert.rejects(run(second), /does not open/);
    await second.fill('#option-password', 'test-1234');
    assert.deepEqual(await text((await run(second))[0].bytes), ['Page 1']);
    const third = await open('merge', [file('locked.pdf', bytes)]);
    await third.waitForSelector('.file-meta.bad');
    return page;
  },
  async 'pdf to images and to text'() {
    const source = [file('book.pdf', await makePdf(3))];
    const page = await open('pdf-to-images', source);
    await page.fill('#option-pages', '2-3');
    const out = await run(page);
    assert.deepEqual(out.map((item) => item.name), ['book-2.jpg', 'book-3.jpg']);
    assert.equal(out[0].bytes[0], 0xff);
    const second = await open('pdf-to-text', source);
    const [{ bytes }] = await run(second);
    assert.match(strFromU8(unzipSync(new Uint8Array(bytes))['word/document.xml']), /Page 1.*w:type="page".*Page 2/);
    page.problems.push(...second.problems);
    return page;
  },
  async 'sign: typed signature on a rotated page'() {
    const page = await open('sign', [file('contract.pdf', await makePdf(2, { rotate: 90 }))]);
    await page.waitForSelector('.stage-sheet canvas');
    await page.getByRole('button', { name: 'Signature', exact: true }).click();
    await page.fill('#sign-name', 'Zahoor');
    await page.getByRole('button', { name: 'Add signature' }).click();
    await page.waitForSelector('.stage-box.sign');
    const before = await page.locator('.stage-box').boundingBox();
    await page.mouse.move(before.x + 20, before.y + 12);
    await page.mouse.down();
    await page.mouse.move(before.x - 60, before.y - 80, { steps: 4 });
    await page.mouse.up();
    const after = await page.locator('.stage-box').boundingBox();
    assert.ok(after.x < before.x - 60 && after.y < before.y - 60);
    await page.getByRole('button', { name: 'Text', exact: true }).click();
    await page.fill('#stamp-text', 'منظور شدہ');
    await page.getByRole('button', { name: 'Add text', exact: true }).last().click();
    await page.waitForFunction(() => document.querySelectorAll('.stage-box').length === 2);
    const [{ bytes }] = await run(page);
    await page.screenshot({ path: 'test-results/sign-preview.png', fullPage: true });
    assert.ok(bytes.length > 3000);
    return page;
  },
  async 'redact: covered text is gone'() {
    const page = await open('redact', [file('private.pdf', await makePdf(2, { prefix: 'Secret' }))]);
    await page.waitForSelector('.stage-sheet canvas');
    await page.locator('.stage-sheet').scrollIntoViewIfNeeded();
    const area = await page.locator('.stage-sheet').boundingBox();
    await page.mouse.move(area.x + area.width * 0.1, area.y + area.height * 0.1);
    await page.mouse.down();
    await page.mouse.move(area.x + area.width * 0.7, area.y + area.height * 0.2, { steps: 4 });
    await page.mouse.up();
    const [{ bytes }] = await run(page);
    assert.deepEqual(await text(bytes), ['', 'Secret 2']);
    return page;
  },
  async 'crop, pages per sheet and details'() {
    const source = [file('book.pdf', await makePdf(4))];
    const page = await open('crop', source);
    await page.waitForSelector('.stage-box.crop');
    const crop = (await PDFDocument.load((await run(page))[0].bytes)).getPage(3).getCropBox();
    assert.ok(Math.abs(crop.width - 352) < 2 && Math.abs(crop.x - 24) < 1, JSON.stringify(crop));
    const second = await open('pages-per-sheet', [file('mixed.pdf', await makePdf(4, { rotate: 90 }))]);
    const sheets = await text((await run(second))[0].bytes);
    assert.deepEqual(sheets, ['Page 1 Page 2', 'Page 3 Page 4']);
    const third = await open('details', source);
    await third.fill('#option-title', 'Annual report');
    const doc = await PDFDocument.load((await run(third))[0].bytes, { updateMetadata: false });
    assert.equal(doc.getTitle(), 'Annual report');
    assert.ok(!doc.getProducer());
    page.problems.push(...second.problems, ...third.problems);
    return page;
  },
  async 'fill form'() {
    const doc = await PDFDocument.create();
    const sheet = doc.addPage([400, 400]);
    const form = doc.getForm();
    form.createTextField('full_name').addToPage(sheet, { x: 50, y: 300, width: 200, height: 24 });
    form.createCheckBox('agree').addToPage(sheet, { x: 50, y: 250, width: 16, height: 16 });
    const city = form.createDropdown('city');
    city.addOptions(['Lahore', 'Karachi']);
    city.addToPage(sheet, { x: 50, y: 200, width: 120, height: 24 });
    const page = await open('fill-form', [file('form.pdf', await doc.save())]);
    await page.getByLabel('full name').fill('Zahoor Ahmed');
    await page.getByLabel('agree').check();
    await page.getByLabel('city').selectOption('Karachi');
    const filled = (await PDFDocument.load((await run(page))[0].bytes)).getForm();
    assert.equal(filled.getTextField('full_name').getText(), 'Zahoor Ahmed');
    assert.ok(filled.getCheckBox('agree').isChecked());
    assert.deepEqual(filled.getDropdown('city').getSelected(), ['Karachi']);
    await page.getByLabel('full name').fill('ظہور');
    await assert.rejects(run(page), /For Urdu or Arabic/);
    await page.getByLabel('full name').fill('Zahoor Ahmed');
    await page.check('#option-flatten');
    assert.match((await text((await run(page))[0].bytes))[0], /Zahoor Ahmed/);
    return page;
  },
  async 'ocr: scan becomes searchable'() {
    const page = await open('ocr', async (p) => [file('scan.png', Buffer.from(await p.evaluate(() => {
      const canvas = document.createElement('canvas');
      canvas.width = 1000;
      canvas.height = 300;
      const c = canvas.getContext('2d');
      c.fillStyle = '#fff';
      c.fillRect(0, 0, 1000, 300);
      c.fillStyle = '#000';
      c.font = '60px Arial';
      c.fillText('Invoice number 4821', 60, 160);
      return canvas.toDataURL().split(',')[1];
    }), 'base64'))]);
    const [{ bytes }] = await run(page, { timeout: 60_000 });
    assert.match((await text(bytes))[0], /Invoice number 4821/);
    return page;
  },
  async 'ocr: Urdu text'() {
    const page = await open('ocr', async (p) => [file('urdu.png', Buffer.from(await p.evaluate(() => {
      const canvas = document.createElement('canvas');
      canvas.width = 1000;
      canvas.height = 700;
      const c = canvas.getContext('2d');
      c.fillStyle = '#fff';
      c.fillRect(0, 0, 1000, 700);
      c.fillStyle = '#000';
      c.font = '52px "Segoe UI", "Noto Naskh Arabic", sans-serif';
      c.direction = 'rtl';
      ['پاکستان ایک خوبصورت ملک ہے', 'یہ کتاب میرے پاس موجود ہے', 'ہم سب مل کر کام کرتے ہیں', 'آج موسم بہت اچھا ہے'].forEach((line, i) => c.fillText(line, 940, 130 + i * 140));
      return canvas.toDataURL().split(',')[1];
    }), 'base64'))]);
    await page.selectOption('#option-language', 'urd');
    await page.selectOption('#option-format', 'txt');
    const [{ bytes }] = await run(page, { timeout: 60_000 });
    assert.match(bytes.toString('utf8'), /پاکستان/);
    return page;
  },
  async 'edit text: old words leave the file'() {
    const page = await open('edit-text', [file('offer.pdf', await makePdf(2, { prefix: 'Price' }))]);
    await page.getByRole('button', { name: 'Edit: Price 1' }).click();
    await page.fill('#edit-words', 'Cost 99');
    await page.getByRole('button', { name: 'Apply' }).click();
    await page.getByRole('button', { name: 'Next page' }).click();
    await page.getByRole('button', { name: 'Edit: Price 2' }).click();
    await page.fill('#edit-words', 'قیمت');
    await page.getByRole('button', { name: 'Apply' }).click();
    const [{ bytes }] = await run(page);
    assert.deepEqual(await text(bytes), ['Cost 99', '']);
    assert.equal(await page.locator('.message.warning').count(), 0);
    return page;
  },
  async 'edit text: a document made by this app, and a rotated page'() {
    const maker = await open('documents', [file('letter.md', Buffer.from('# Heading\n\nFirst line here.\n\nSecond **bold** line.'))]);
    const [{ bytes: made }] = await run(maker);
    const page = await open('edit-text', [file('letter.pdf', made)]);
    await page.getByRole('button', { name: 'Edit: Heading' }).click();
    assert.ok(await page.getByRole('checkbox', { name: 'Bold' }).isChecked(), 'bold is recognised');
    await page.getByRole('button', { name: 'Close' }).click();
    await page.getByRole('button', { name: 'Edit: First line here.' }).click();
    await page.fill('#edit-words', 'Changed line.');
    await page.getByRole('button', { name: 'Apply' }).click();
    assert.match((await text((await run(page))[0].bytes))[0], /^Heading Second bold line\. ?Changed line\.$/);
    const turned = await open('edit-text', [file('turned.pdf', await makePdf(1, { rotate: 90 }))]);
    await turned.getByRole('button', { name: 'Edit: Page 1' }).click();
    await turned.getByRole('button', { name: 'Delete line' }).click();
    assert.deepEqual(await text((await run(turned))[0].bytes), ['']);
    page.problems.push(...maker.problems, ...turned.problems);
    return page;
  },
  async 'annotate: every kind of mark'() {
    const page = await open('annotate', [file('notes.pdf', await makePdf(1, { rotate: 90 }))]);
    await page.waitForSelector('.stage-sheet canvas');
    await page.locator('.stage-sheet').scrollIntoViewIfNeeded();
    const area = await page.locator('.stage-sheet').boundingBox();
    const drag = async (name, x0, y0, x1, y1) => {
      await page.getByRole('button', { name, exact: true }).click();
      await page.mouse.move(area.x + area.width * x0, area.y + area.height * y0);
      await page.mouse.down();
      await page.mouse.move(area.x + area.width * x1, area.y + area.height * y1, { steps: 6 });
      await page.mouse.up();
    };
    await drag('Highlight', 0.8, 0.12, 0.9, 0.4);
    await drag('Pen', 0.1, 0.5, 0.3, 0.7);
    await drag('Box', 0.1, 0.1, 0.3, 0.3);
    await drag('Arrow', 0.4, 0.4, 0.6, 0.6);
    await drag('Line', 0.4, 0.8, 0.7, 0.8);
    await page.getByRole('button', { name: 'Text', exact: true }).click();
    await page.mouse.click(area.x + area.width * 0.4, area.y + area.height * 0.15);
    await page.fill('#stamp-text', 'Check this');
    await page.getByRole('button', { name: 'Add text' }).click();
    await page.waitForFunction(() => document.querySelectorAll('.draw svg > *').length === 6);
    await page.locator('.stage-sheet').screenshot({ path: 'test-results/annotate-preview.png' });
    const [{ bytes }] = await run(page);
    assert.deepEqual(await text(bytes), ['Page 1']);
    return page;
  },
  async 'long image and print'() {
    const source = [file('book.pdf', await makePdf(3))];
    const page = await open('pdf-to-long-image', source);
    await page.selectOption('#option-width', '720');
    await page.selectOption('#option-format', 'png');
    const [{ bytes, name }] = await run(page);
    assert.equal(name, 'book-long.png');
    assert.deepEqual([bytes.readUInt32BE(16), bytes.readUInt32BE(20)], [720, 3240]);
    await page.setInputFiles('#file-input', [file('tall.pdf', await makePdf(20))]);
    assert.equal((await run(page)).length, 2);
    const second = await open('print', source);
    await second.fill('#option-pages', '2-3');
    await second.click('.options button[type=submit]:enabled');
    await second.getByRole('button', { name: 'Print', exact: true }).waitFor();
    assert.equal((await getDocument({ data: new Uint8Array(await second.pdf({ preferCSSPageSize: true })), verbosity: 0 }).promise).numPages, 2);
    page.problems.push(...second.problems);
    return page;
  },
  async 'my files: import, folders, bin, favourites'() {
    const page = await open('merge');
    const go = (hash) => page.evaluate((to) => { location.hash = to; }, hash);
    const menu = async (item, choice) => {
      await page.getByRole('button', { name: `Options for ${item}` }).click();
      await page.getByRole('button', { name: choice, exact: true }).click();
    };
    await go('#/files');
    await page.setInputFiles('#import-input', [file('a.pdf', await makePdf(1, { prefix: 'A' })), file('b.pdf', await makePdf(1, { prefix: 'B' }))]);
    await page.getByRole('button', { name: 'New folder' }).click();
    await page.fill('#ask-input', 'Office');
    await page.getByRole('button', { name: 'Create folder' }).click();
    await page.getByRole('link', { name: /Office/ }).waitFor();
    await menu('a.pdf', 'Move to a folder');
    await page.getByRole('dialog').getByRole('button', { name: 'Office' }).click();
    await page.getByText('1 item', { exact: true }).waitFor();
    await menu('b.pdf', 'Rename');
    await page.fill('#ask-input', 'bill');
    await page.getByRole('button', { name: 'Rename' }).click();
    await menu('bill.pdf', 'Add to Favourites');
    await menu('bill.pdf', 'Move to recycle bin');
    await menu('Office', 'Move to recycle bin');
    await page.getByText('No files yet').waitFor();
    await page.reload(); // everything must survive a restart
    await go('#/bin');
    await page.locator('li', { hasText: 'bill.pdf' }).getByRole('button', { name: 'Restore' }).click();
    await page.locator('li', { hasText: 'bill.pdf' }).waitFor({ state: 'detached' });
    await page.getByRole('button', { name: 'Empty bin' }).click();
    await page.getByRole('button', { name: 'Delete for good', exact: true }).click();
    await page.getByText('The recycle bin is empty.').waitFor();
    await go('#/favourites');
    await page.locator('main').getByText('bill.pdf').waitFor();
    await go('#/tools');
    await page.fill('#tool-search', 'split');
    await page.getByRole('button', { name: 'Add Split PDF to Favourites' }).click();
    await go('#/favourites');
    await page.getByRole('link', { name: /Split PDF/ }).first().waitFor();
    await go('#/split');
    await page.getByRole('button', { name: 'From My files' }).click();
    await page.getByLabel('bill.pdf').check();
    await page.getByRole('button', { name: 'Use these files' }).click();
    await page.fill('#option-pages', '1');
    assert.deepEqual(await text((await run(page))[0].bytes), ['B 1']);
    await page.getByRole('button', { name: 'Save to My files' }).click();
    await page.getByText('Saved in My files.').waitFor();
    await page.evaluate(() => { location.hash = '#/recent'; });
    await page.locator('main').getByText('bill-extracted.pdf').waitFor();
    const left = await page.evaluate(() => new Promise((resolve) => {
      indexedDB.open('zakpdf').onsuccess = (e) => { e.target.result.transaction('blobs').objectStore('blobs').count().onsuccess = (r) => resolve(r.target.result); };
    }));
    assert.equal(left, 2, 'deleted files leave nothing behind');
    return page;
  },
  async 'damaged and wrong files are explained'() {
    const page = await open('merge', [file('broken.pdf', Buffer.from('not a pdf')), file('ok.pdf', await makePdf(1))]);
    await page.waitForSelector('.file-meta.bad');
    assert.ok(await page.isDisabled('.options button[type=submit]'));
    page.expected = /InvalidPDF|Invalid PDF/;
    await page.setInputFiles('#file-input', [file('old.doc', Buffer.from('x'))]);
    assert.match(await page.textContent('#toast'), /\.doc files are not supported/);
    return page;
  },
  async 'install button, dashboard and offline use'() {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, reducedMotion: 'reduce' });
    const page = await context.newPage();
    page.problems = [];
    page.on('pageerror', (error) => page.problems.push(String(error)));
    await page.goto(origin);
    await page.waitForFunction(() => navigator.serviceWorker.controller);
    assert.ok((await page.evaluate(() => document.documentElement.scrollWidth)) <= 390, 'no sideways scrolling');
    assert.deepEqual(await page.locator('.tabbar .tab').allInnerTexts(), ['Home', 'Recent', 'Favourite', 'Tools']);
    await page.screenshot({ path: 'test-results/phone-home.png' });
    await page.evaluate(() => {
      const event = new Event('beforeinstallprompt', { cancelable: true });
      event.prompt = () => { window.prompted = true; };
      event.userChoice = Promise.resolve({ outcome: 'accepted' });
      dispatchEvent(event);
    });
    await page.click('.topbar [data-install]');
    assert.ok(await page.evaluate(() => window.prompted));
    await page.click('.topbar [data-install]'); // no event left: shows the manual steps
    await page.waitForSelector('dialog .steps');
    await page.click('dialog .icon-button');
    await page.evaluate(() => navigator.serviceWorker.controller.postMessage('cache-all'));
    for (let i = 0; (await page.evaluate(async () => (await (await caches.open('zakpdf-vendor-v1')).keys()).length)) < 24; i++) {
      assert.ok(i < 60, 'every tool is stored for offline use');
      await page.waitForTimeout(250);
    }
    await context.setOffline(true);
    await page.goto(`${origin}/#/merge`);
    await page.reload();
    await page.setInputFiles('#file-input', [file('a.pdf', await makePdf(1)), file('b.pdf', await makePdf(1))]);
    await page.click('.options button[type=submit]:enabled');
    await page.waitForSelector('.results');
    return page;
  },
};

/* ---------- Runner: two at a time, to stay light on small machines ---------- */

const queue = Object.entries(tests).filter(([name]) => name.includes(filter));
let failed = 0;
await Promise.all(Array.from({ length: 2 }, async () => {
  for (let next = queue.shift(); next; next = queue.shift()) {
    const [name, body] = next;
    const started = Date.now();
    try {
      const page = await body();
      const problems = page.problems.filter((problem) => !page.expected?.test(problem));
      assert.deepEqual(problems, [], 'console must stay clean');
      await page.context().close();
      console.log(`ok   ${name} (${((Date.now() - started) / 1000).toFixed(1)}s)`);
    } catch (error) {
      failed++;
      console.log(`FAIL ${name}\n     ${String(error.message).slice(0, 600).replace(/\n/g, '\n     ')}`);
    }
  }
}));
await browser.close();
server.close();
console.log(failed ? `${failed} failed` : 'All passed');
process.exit(failed ? 1 : 0);
