// Finds and removes text drawing commands in a PDF page's content stream. No DOM access.

const WHITE = new Set([0, 9, 10, 12, 13, 32]);
const DELIMITER = new Set([...'()<>[]{}/%'].map((c) => c.charCodeAt(0)));
const multiply = (a, b) => [
  a[0] * b[0] + a[1] * b[2], a[0] * b[1] + a[1] * b[3],
  a[2] * b[0] + a[3] * b[2], a[2] * b[1] + a[3] * b[3],
  a[4] * b[0] + a[5] * b[2] + b[4], a[4] * b[1] + a[5] * b[3] + b[5],
];
const IDENTITY = [1, 0, 0, 1, 0, 0];

/** Split a stream into operations: { op, args: [number | null], start, end }. */
function* operations(bytes) {
  let pos = 0;
  let args = [];
  let start = -1;
  const word = () => {
    const from = pos;
    while (pos < bytes.length && !WHITE.has(bytes[pos]) && !DELIMITER.has(bytes[pos])) pos++;
    return String.fromCharCode(...bytes.subarray(from, pos));
  };
  const string = () => {
    let depth = 0;
    do {
      const c = bytes[pos++];
      if (c === 92) pos++;
      else if (c === 40) depth++;
      else if (c === 41) depth--;
    } while (depth && pos < bytes.length);
  };
  while (pos < bytes.length) {
    const c = bytes[pos];
    if (WHITE.has(c)) {
      pos++;
      continue;
    }
    if (c === 37) {
      while (pos < bytes.length && bytes[pos] !== 10 && bytes[pos] !== 13) pos++;
      continue;
    }
    if (start < 0) start = pos;
    if (c === 40) {
      string();
      args.push(null);
    } else if (c === 60 && bytes[pos + 1] !== 60) {
      while (pos < bytes.length && bytes[pos] !== 62) pos++;
      pos++;
      args.push(null);
    } else if (c === 91 || (c === 60 && bytes[pos + 1] === 60)) {
      // Arrays and dictionaries are skipped whole; strings inside may hold brackets.
      let depth = 0;
      do {
        const d = bytes[pos];
        if (d === 40) {
          string();
          continue;
        }
        if (d === 91 || (d === 60 && bytes[pos + 1] === 60)) {
          depth++;
          pos += d === 60 ? 2 : 1;
        } else if (d === 93 || (d === 62 && bytes[pos + 1] === 62)) {
          depth--;
          pos += d === 62 ? 2 : 1;
        } else if (d === 60) {
          while (pos < bytes.length && bytes[pos] !== 62) pos++;
          pos++;
        } else pos++;
      } while (depth > 0 && pos < bytes.length);
      args.push(null);
    } else if (c === 47) {
      pos++;
      word();
      args.push(null);
    } else if (DELIMITER.has(c)) {
      pos++;
    } else {
      const token = word();
      if (/^[+-]?(\d+\.?\d*|\.\d+)$/.test(token)) args.push(Number(token));
      else if (token === 'true' || token === 'false' || token === 'null') args.push(null);
      else {
        if (token === 'BI') {
          // Inline image data is binary: jump to the EI that stands alone.
          while (pos < bytes.length && !(WHITE.has(bytes[pos - 1]) && bytes[pos] === 69 && bytes[pos + 1] === 73 && (pos + 2 >= bytes.length || WHITE.has(bytes[pos + 2])))) pos++;
          pos += 2;
        }
        yield { op: token, args, start, end: pos };
        args = [];
        start = -1;
      }
    }
  }
}

/** Every text drawing command with the point where it starts, in page coordinates. */
export function findTextOps(bytes) {
  const found = [];
  let ctm = IDENTITY;
  let mode = 0;
  const stack = [];
  let line = IDENTITY;
  let leading = 0;
  let leader = null; // the command whose end is where the next one begins
  const moveTo = (matrix) => {
    line = matrix;
    leader = null;
  };
  const nextLine = (x, y) => moveTo(multiply([1, 0, 0, 1, x, y], line));
  for (const { op, args, start, end } of operations(bytes)) {
    if (op === 'q') stack.push([ctm, mode, leading]);
    else if (op === 'Q' && stack.length) [ctm, mode, leading] = stack.pop();
    else if (op === 'cm') ctm = multiply(args, ctm);
    else if (op === 'BT') moveTo(IDENTITY);
    else if (op === 'Tr') [mode] = args;
    else if (op === 'TL') [leading] = args;
    else if (op === 'Tm') moveTo(args);
    else if (op === 'Td') nextLine(args[0], args[1]);
    else if (op === 'TD') {
      leading = -args[1];
      nextLine(args[0], args[1]);
    } else if (op === 'T*') nextLine(0, -leading);
    else if (['Tj', 'TJ', "'", '"'].includes(op)) {
      if (op === "'" || op === '"') nextLine(0, -leading);
      const at = multiply(line, ctm);
      const item = { op, args, start, end, x: at[4], y: at[5], hidden: mode === 3, leader };
      leader ??= item;
      found.push(item);
    }
  }
  return found;
}

/**
 * Remove the commands that draw `target`, one visible line: { x, y, angle, width, size }.
 * `others` are the page's remaining lines. Returns null when the line cannot be removed
 * without touching another one; the caller then has to cover it instead.
 */
export function removeLine(bytes, target, others) {
  const ops = findTextOps(bytes);
  const cos = Math.cos(target.angle);
  const sin = Math.sin(target.angle);
  const starts = (op, line) => {
    const dx = op.x - line.x;
    const dy = op.y - line.y;
    return Math.abs(dy * cos - dx * sin) < line.size * 0.3 && dx * cos + dy * sin > -line.size * 0.3 && dx * cos + dy * sin < line.width - line.size * 0.05;
  };
  const leaders = new Set(ops.filter((op) => !op.leader && starts(op, target)));
  if (!leaders.size) return null;
  const free = ops.filter((op) => !op.leader && !leaders.has(op));
  const near = others.filter((line) => Math.abs((line.y - target.y) * cos - (line.x - target.x) * sin) < target.size * 0.3);
  // A neighbour with no command of its own is drawn by one of ours.
  if (near.some((line) => !free.some((op) => starts(op, line)))) return null;

  const doomed = ops.filter((op) => leaders.has(op) || leaders.has(op.leader));
  const out = bytes.slice();
  for (const op of doomed) {
    out.fill(32, op.start, op.end);
    const keep = op.op === "'" ? 'T*' : op.op === '"' ? `${op.args[0]} Tw ${op.args[1]} Tc T*` : '';
    if (keep.length > op.end - op.start) return null;
    for (let i = 0; i < keep.length; i++) out[op.start + i] = keep.charCodeAt(i);
  }
  return { bytes: out, hidden: doomed.every((op) => op.hidden) };
}
