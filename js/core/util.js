// Pure helpers. No DOM access here, so everything in this file runs under `node --test`.

/** An error whose message is written for the person using the app. */
export class UserError extends Error {
  constructor(message) {
    super(message);
    this.name = 'UserError';
  }
}

export const PAGE_SIZES_MM = {
  a3: [297, 420],
  a4: [210, 297],
  a5: [148, 210],
  letter: [215.9, 279.4],
  legal: [215.9, 355.6],
};

export const mmToPt = (mm) => (mm * 72) / 25.4;
export const mmToPx = (mm) => (mm * 96) / 25.4;

export function extOf(filename) {
  const match = /\.([a-z0-9]+)$/i.exec(String(filename));
  return match ? match[1].toLowerCase() : '';
}

export function stemOf(filename) {
  return String(filename).replace(/\.[a-z0-9]+$/i, '') || 'document';
}

export function formatBytes(bytes) {
  const size = Number(bytes) || 0;
  if (size < 1024) return `${size} B`;
  if (size < 1024 ** 2) return `${(size / 1024).toFixed(1)} KB`;
  if (size < 1024 ** 3) return `${(size / 1024 ** 2).toFixed(1)} MB`;
  return `${(size / 1024 ** 3).toFixed(2)} GB`;
}

/** Make a name safe on Windows, macOS, Linux and Android while keeping its extension. */
export function safeFilename(name) {
  const clean = String(name)
    .replace(/[<>:"/\\|?*\x00-\x1f\u202a-\u202e\u2066-\u2069]/g, '_')
    .replace(/\s+/g, ' ')
    .replace(/^[. ]+|[. ]+$/g, '');
  const ext = extOf(clean);
  let stem = (ext ? clean.slice(0, -(ext.length + 1)) : clean).slice(0, 150).trim() || 'document';
  if (/^(con|prn|aux|nul|com\d|lpt\d)$/i.test(stem)) stem = `_${stem}`;
  return ext ? `${stem}.${ext}` : stem;
}

/** Give repeated names a " (2)" suffix so nothing is overwritten inside a ZIP. */
export function uniqueNames(names) {
  const used = new Set();
  return names.map((name) => {
    const ext = extOf(name);
    const stem = ext ? name.slice(0, -(ext.length + 1)) : name;
    let candidate = name;
    for (let n = 2; used.has(candidate.toLowerCase()); n++) {
      candidate = `${stem} (${n})${ext ? `.${ext}` : ''}`;
    }
    used.add(candidate.toLowerCase());
    return candidate;
  });
}

export function dateStamp(now = new Date()) {
  const pad = (n) => String(n).padStart(2, '0');
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

/**
 * Parse "1, 3, 5-8, 12-" into groups of zero-based page indexes, one group per
 * comma-separated part. Order is kept and "8-5" counts down. Anything that is not
 * a real page is reported instead of being dropped silently.
 */
export function parsePageGroups(value, pageCount) {
  const parts = String(value ?? '')
    .split(/[,،;]/)
    .map((part) => part.trim())
    .filter(Boolean);
  if (!parts.length) throw new UserError('Enter the pages you want, for example 1, 3, 5-8.');

  return parts.map((part) => {
    const match = /^(\d+)?\s*([-–—])?\s*(\d+)?$/.exec(part);
    if (!match || (!match[1] && !match[3])) {
      throw new UserError(`“${part}” is not a page or a range. Use a form like 1, 3, 5-8.`);
    }
    const start = match[1] ? Number(match[1]) : 1;
    const end = match[2] ? (match[3] ? Number(match[3]) : pageCount) : start;
    if (start < 1 || end < 1 || start > pageCount || end > pageCount) {
      throw new UserError(`“${part}” is outside this document, which has ${pageCount} page${pageCount === 1 ? '' : 's'}.`);
    }
    const step = start <= end ? 1 : -1;
    const pages = [];
    for (let page = start; page !== end + step; page += step) pages.push(page - 1);
    return pages;
  });
}

/** The same syntax flattened to one list without repeats. */
export function parsePageRange(value, pageCount) {
  return [...new Set(parsePageGroups(value, pageCount).flat())];
}

export function chunkPages(pageCount, size) {
  const step = Math.max(1, Math.floor(Number(size) || 1));
  const groups = [];
  for (let start = 0; start < pageCount; start += step) {
    groups.push(Array.from({ length: Math.min(step, pageCount - start) }, (_, i) => start + i));
  }
  return groups;
}

export function escapeHTML(value) {
  return String(value ?? '').replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
  );
}

/** Decode a text file: byte order mark first, then UTF-8, then the old Windows encoding. */
export function decodeText(buffer) {
  const bytes = new Uint8Array(buffer);
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder('utf-16le').decode(bytes);
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder('utf-16be').decode(bytes);
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder('windows-1252').decode(bytes);
  }
}

/** Parse CSV, including quoted fields, and detect comma, semicolon or tab. */
export function parseCSV(text) {
  const firstLine = text.split(/\r?\n/, 1)[0];
  const separator = [',', ';', '\t']
    .map((c) => [c, firstLine.split(c).length])
    .sort((a, b) => b[1] - a[1])[0][0];
  const rows = [];
  let row = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') {
        field += '"';
        i++;
      } else if (c === '"') quoted = false;
      else field += c;
    } else if (c === '"' && field === '') quoted = true;
    else if (c === separator) {
      row.push(field);
      field = '';
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else field += c;
  }
  if (field || row.length) {
    row.push(field);
    rows.push(row);
  }
  return rows.filter((cells) => cells.some((cell) => cell.trim()));
}

/**
 * Choose where pages end so that no line, image or table row is cut in half.
 * atoms: [{top, bottom}] in one continuous column; breaks: forced break positions.
 * Returns [{start, end}] slices.
 */
export function paginate(atoms, totalHeight, pageHeight, breaks = []) {
  const sorted = atoms
    .filter((atom) => atom.bottom - atom.top <= pageHeight)
    .sort((a, b) => a.top - b.top);
  const pages = [];
  let start = 0;
  while (start < totalHeight - 0.5) {
    let end = Math.min(start + pageHeight, totalHeight);
    for (const at of breaks) if (at > start + 0.5 && at < end) end = at;
    if (end < totalHeight) {
      for (let moved = true; moved; ) {
        moved = false;
        for (const atom of sorted) {
          if (atom.top >= end - 0.5) break;
          if (atom.top > start + 0.5 && atom.bottom > end + 0.5) {
            end = atom.top;
            moved = true;
            break;
          }
        }
      }
    }
    pages.push({ start, end });
    start = end;
  }
  return pages.length ? pages : [{ start: 0, end: pageHeight }];
}

/** EXIF orientation of a JPEG (1 when absent) and its number of colour components. */
export function jpegInfo(bytes) {
  const info = { orientation: 1, components: 0, width: 0, height: 0 };
  if (bytes[0] !== 0xff || bytes[1] !== 0xd8) return info;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let pos = 2;
  while (pos + 9 < bytes.length && bytes[pos] === 0xff) {
    const marker = bytes[pos + 1];
    if (marker === 0xff) {
      pos++;
      continue;
    }
    const length = view.getUint16(pos + 2);
    if (marker === 0xe1 && pos + 18 < bytes.length && view.getUint32(pos + 4) === 0x45786966) {
      const tiff = pos + 10;
      const little = view.getUint16(tiff) === 0x4949;
      const ifd = tiff + view.getUint32(tiff + 4, little);
      if (ifd + 2 <= bytes.length) {
        const count = view.getUint16(ifd, little);
        for (let i = 0; i < count && ifd + 14 + i * 12 <= bytes.length; i++) {
          const entry = ifd + 2 + i * 12;
          if (view.getUint16(entry, little) === 0x0112) {
            info.orientation = view.getUint16(entry + 8, little) || 1;
          }
        }
      }
    }
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
      info.height = view.getUint16(pos + 5);
      info.width = view.getUint16(pos + 7);
      info.components = bytes[pos + 9];
      return info;
    }
    if (marker === 0xda) return info;
    pos += 2 + length;
  }
  return info;
}
