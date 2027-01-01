import test from 'node:test';
import assert from 'node:assert/strict';
import {
  UserError, chunkPages, decodeText, extOf, jpegInfo, paginate, parseCSV, parsePageGroups, parsePageRange, safeFilename, stemOf, uniqueNames,
} from '../js/core/util.js';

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
