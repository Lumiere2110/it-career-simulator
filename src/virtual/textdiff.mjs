// 行単位の差分と3方向マージ。

// 表が大きくなりすぎる組は対応付けをあきらめ、全体の置き換えとして扱う。
const MAX_CELLS = 4_000_000;

export const toLines = text => text.match(/[^\n]*\n|[^\n]+$/g) ?? [];

// a の行番号 → 対応する b の行番号（最長共通部分列）
function pairLines(a, b) {
  const pairs = new Map();
  let head = 0;
  while (head < a.length && head < b.length && a[head] === b[head]) { pairs.set(head, head); head += 1; }
  let tail = 0;
  while (tail < a.length - head && tail < b.length - head && a.at(-1 - tail) === b.at(-1 - tail)) tail += 1;
  const n = a.length - head - tail;
  const m = b.length - head - tail;
  if (n * m <= MAX_CELLS) {
    const width = m + 1;
    const table = new Uint32Array((n + 1) * width);
    for (let i = n - 1; i >= 0; i -= 1) {
      for (let j = m - 1; j >= 0; j -= 1) {
        table[i * width + j] = a[head + i] === b[head + j]
          ? table[(i + 1) * width + j + 1] + 1
          : Math.max(table[(i + 1) * width + j], table[i * width + j + 1]);
      }
    }
    for (let i = 0, j = 0; i < n && j < m;) {
      if (a[head + i] === b[head + j]) { pairs.set(head + i, head + j); i += 1; j += 1; }
      else if (table[(i + 1) * width + j] >= table[i * width + j + 1]) i += 1;
      else j += 1;
    }
  }
  for (let k = tail; k > 0; k -= 1) pairs.set(a.length - k, b.length - k);
  return pairs;
}

// 一致した行の組 [a の番号, b の番号]。小さい順。
export const matchLines = (a, b) => [...pairLines(a, b)];

export function unifiedDiff(name, before, after) {
  const a = toLines(before ?? '');
  const b = toLines(after ?? '');
  const pairs = pairLines(a, b);
  const rows = [];
  for (let i = 0, j = 0; i < a.length || j < b.length;) {
    if (i < a.length && pairs.get(i) === j) rows.push({ sign: ' ', text: a[i], i: i++, j: j++ });
    else if (i < a.length && !pairs.has(i)) rows.push({ sign: '-', text: a[i], i: i++, j });
    else rows.push({ sign: '+', text: b[j], i, j: j++ });
  }
  const keep = new Set();
  rows.forEach((row, at) => {
    if (row.sign !== ' ') for (let k = at - 3; k <= at + 3; k += 1) keep.add(k);
  });
  let output = `--- ${before === undefined ? '/dev/null' : 'a/' + name}\n+++ ${after === undefined ? '/dev/null' : 'b/' + name}\n`;
  for (let at = 0; at < rows.length; at += 1) {
    if (!keep.has(at)) continue;
    let end = at;
    while (end < rows.length && keep.has(end)) end += 1;
    const hunk = rows.slice(at, end);
    const range = (start, count) => `${count ? start + 1 : start}${count === 1 ? '' : ',' + count}`;
    const oldCount = hunk.filter(row => row.sign !== '+').length;
    const newCount = hunk.filter(row => row.sign !== '-').length;
    output += `@@ -${range(hunk[0].i, oldCount)} +${range(hunk[0].j, newCount)} @@\n`;
    for (const row of hunk) {
      output += row.sign + row.text + (row.text.endsWith('\n') ? '' : '\n\\ No newline at end of file\n');
    }
    at = end;
  }
  return output;
}

const closed = text => (text === '' || text.endsWith('\n') ? text : text + '\n');

export function mergeText(base, ours, theirs, labels) {
  const o = toLines(base);
  const a = toLines(ours);
  const b = toLines(theirs);
  const inA = pairLines(o, a);
  const inB = pairLines(o, b);
  let conflict = false;
  let text = '';
  let io = 0;
  let ia = 0;
  let ib = 0;
  for (;;) {
    let next = io;
    while (next < o.length && !(inA.has(next) && inB.has(next))) next += 1;
    const last = next === o.length;
    const endA = last ? a.length : inA.get(next);
    const endB = last ? b.length : inB.get(next);
    const partO = o.slice(io, next).join('');
    const partA = a.slice(ia, endA).join('');
    const partB = b.slice(ib, endB).join('');
    if (partA === partB || partB === partO) text += partA;
    else if (partA === partO) text += partB;
    else {
      conflict = true;
      text += `<<<<<<< ${labels.ours}\n${closed(partA)}=======\n${closed(partB)}>>>>>>> ${labels.theirs}\n`;
    }
    if (last) return { text, conflict };
    text += o[next];
    io = next + 1;
    ia = endA + 1;
    ib = endB + 1;
  }
}
