import test from 'node:test';
import assert from 'node:assert/strict';
import {
  UserError, chunkPages, decodeText, extOf, jpegInfo, paginate, parseCSV, parsePageGroups, parsePageRange, safeFilename, stemOf, uniqueNames,
} from '../js/core/util.js';
import { findTextOps, removeLine } from '../js/core/content-edit.js';

test('page ranges keep their order and accept open ends', () => {
  assert.deepEqual(parsePageRange('3, 1, 5-7', 10), [2, 0, 4, 5, 6]);
  assert.deepEqual(parsePageRange('4-2,8-', 9), [3, 2, 1, 7, 8]);
  assert.deepEqual(parsePageRange('1,1,1-2', 3), [0, 1]);
  assert.deepEqual(parsePageGroups('1-2,4', 4), [[0, 1], [3]]);
});

test('bad page ranges are reported, not ignored', () => {
  for (const value of ['', 'abc', '0', '11', '1-99', '-', '2x']) assert.throws(() => parsePageRange(value, 10), UserError, value);
});

test('pages are chunked', () => assert.deepEqual(chunkPages(5, 2), [[0, 1], [2, 3], [4]]));

test('file names are safe and unique', () => {
  assert.equal(safeFilename('a/b:c?.pdf'), 'a_b_c_.pdf');
  assert.equal(safeFilename('CON.pdf'), '_CON.pdf');
  assert.equal(safeFilename('رپورٹ.pdf'), 'رپورٹ.pdf');
  assert.equal(safeFilename(`${'x'.repeat(400)}.pdf`).length, 154);
  assert.deepEqual(uniqueNames(['a.pdf', 'A.pdf', 'a.pdf']), ['a.pdf', 'A (2).pdf', 'a (3).pdf']);
  assert.equal(stemOf('my.report.docx'), 'my.report');
  assert.equal(extOf('PHOTO.JPG'), 'jpg');
});

test('text encodings are detected', () => {
  assert.equal(decodeText(new TextEncoder().encode('سلام')), 'سلام');
  assert.equal(decodeText(new Uint8Array([0x63, 0x61, 0x66, 0xe9])), 'café');
  assert.equal(decodeText(new Uint8Array([0xff, 0xfe, 0x41, 0])), 'A');
});

test('CSV handles quotes and separators', () => {
  assert.deepEqual(parseCSV('a,b\r\n"x, ""y""",2\n'), [['a', 'b'], ['x, "y"', '2']]);
  assert.deepEqual(parseCSV('a;b\n1;2'), [['a', 'b'], ['1', '2']]);
});

test('pages never end inside a line', () => {
  const lines = Array.from({ length: 50 }, (_, i) => ({ top: i * 23, bottom: i * 23 + 20 }));
  const pages = paginate(lines, 1150, 300);
  for (const { end } of pages) assert.ok(!lines.some((line) => line.top < end - 0.5 && line.bottom > end + 0.5));
  assert.equal(pages[0].start, 0);
  assert.equal(pages.at(-1).end, 1150);
  pages.slice(1).forEach((page, i) => assert.equal(page.start, pages[i].end));
});

test('forced breaks and oversized items do not loop forever', () => {
  assert.deepEqual(paginate([], 500, 400, [100]).map((page) => page.end), [100, 500]);
  assert.equal(paginate([{ top: 0, bottom: 5000 }], 5000, 1000).length, 5);
});

test('JPEG headers are read', () => {
  const sof = [0xff, 0xc0, 0, 17, 8, 0, 20, 0, 30, 3, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
  const exif = [0xff, 0xe1, 0, 34, 0x45, 0x78, 0x69, 0x66, 0, 0, 0x4d, 0x4d, 0, 42, 0, 0, 0, 8, 0, 1, 1, 0x12, 0, 3, 0, 0, 0, 1, 0, 6, 0, 0, 0, 0, 0, 0];
  assert.deepEqual(jpegInfo(new Uint8Array([0xff, 0xd8, ...exif, ...sof])), { orientation: 6, components: 3, width: 30, height: 20 });
  assert.equal(jpegInfo(new Uint8Array([1, 2, 3])).components, 0);
});

const pdfBytes = (text) => new TextEncoder().encode(text);
const pdfText = (bytes) => new TextDecoder('latin1').decode(bytes);
const at = (x, y, width, size = 12) => ({ x, y, width, size, angle: 0 });

test('text commands are found through every kind of move', () => {
  const ops = findTextOps(pdfBytes(`q 2 0 0 2 10 10 cm BT /F1 12 Tf 14 TL 5 5 Td (a \\) b) Tj T* [(c) -20 (d]) ] TJ (e) ' ET Q
    BI /W 1 ID \x01(Tj EI BT 1 0 0 1 100 200 Tm <41> Tj (next) Tj 3 Tr 0 -20 Td (h) Tj ET`));
  assert.deepEqual(ops.map((op) => [op.x, op.y]).slice(0, 4), [[20, 20], [20, -8], [20, -36], [100, 200]]);
  assert.equal(ops[4].leader, ops[3]);
  assert.deepEqual([ops[5].x, ops[5].y, ops[5].hidden], [100, 180, true]);
});

test('one line is removed and its neighbours stay', () => {
  const source = pdfBytes('BT /F1 12 Tf 50 700 Td (Keep) Tj 0 -20 Td (Old ) Tj (words) Tj 200 0 Td (Right) Tj ET');
  const lines = [at(50, 700, 30), at(50, 680, 60), at(250, 680, 30)];
  const result = pdfText(removeLine(source, lines[1], [lines[0], lines[2]]).bytes);
  assert.ok(result.includes('(Keep)') && result.includes('(Right)') && result.includes('200 0 Td'));
  assert.ok(!/Old|words/.test(result));
});

test('a line is not removed when its command also draws a neighbour', () => {
  const source = pdfBytes('BT 50 700 Td [(Name) -9000 (Total)] TJ ET');
  assert.equal(removeLine(source, at(50, 700, 40), [at(198, 700, 40)]), null);
  assert.equal(removeLine(source, at(50, 400, 40), []), null);
});
