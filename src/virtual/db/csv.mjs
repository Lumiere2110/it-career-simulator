// CSV の読み書き（RFC 4180）。区切りはカンマ、改行は CRLF と LF のどちらも読める。
export const CSV_LIMITS = { length: 512 * 1024, rows: 5000, columns: 100 };

// → { code, header, rows }。引用符で囲んだ空文字は ''、囲まない空欄は null にして区別する。
export function parseCsv(source) {
  if (typeof source !== 'string' || source.length > CSV_LIMITS.length) return { code: 'LIMIT_EXCEEDED' };
  const text = source.replace(/^\uFEFF/, '');
  const rows = [];
  let row = [];
  let at = 0;
  let line = 1;
  while (at < text.length) {
    let value;
    if (text[at] === '"') {
      value = '';
      const start = line;
      for (at += 1; ; at += 1) {
        if (at >= text.length) return { code: 'INVALID_CSV', line: start, reason: '引用符が閉じていません' };
        if (text[at] === '"') { if (text[at + 1] !== '"') break; at += 1; }
        if (text[at] === '\n') line += 1;
        value += text[at];
      }
      at += 1;
      if (at < text.length && !',\r\n'.includes(text[at])) return { code: 'INVALID_CSV', line, reason: '引用符の後ろに文字があります' };
    } else {
      let end = at;
      while (end < text.length && !',\r\n'.includes(text[end])) end += 1;
      value = text.slice(at, end);
      if (value.includes('"')) return { code: 'INVALID_CSV', line, reason: '引用符は、値の先頭から囲んでください' };
      if (value === '') value = null;
      at = end;
    }
    row.push(value);
    if (text[at] === ',') { at += 1; if (at < text.length) continue; row.push(null); }
    if (text[at] === '\r') at += 1;
    if (text[at] === '\n') at += 1;
    line += 1;
    rows.push(row);
    row = [];
    if (rows.length > CSV_LIMITS.rows + 1 || rows.at(-1).length > CSV_LIMITS.columns) return { code: 'LIMIT_EXCEEDED' };
  }
  const [header, ...body] = rows;
  if (!header || header.some(name => !name?.trim())) return { code: 'INVALID_CSV', line: 1, reason: '1行目に列の名前が必要です' };
  const names = header.map(name => name.trim());
  if (new Set(names.map(name => name.toLowerCase())).size !== names.length) return { code: 'INVALID_CSV', line: 1, reason: '列の名前が重複しています' };
  const wrong = body.findIndex(item => item.length !== names.length);
  if (wrong >= 0) return { code: 'INVALID_CSV', line: wrong + 2, reason: `列が ${names.length} 個必要ですが、${body[wrong].length} 個です` };
  return { code: 'OK', header: names, rows: body };
}

// 表計算ソフトが式として実行する先頭の記号（=、+、-、@）は、文字列のときだけ ' を前に付けられる。
export function formatCsv(header, rows, { safe = false } = {}) {
  const cell = value => {
    if (value === null || value === undefined) return '';
    let item = value instanceof Uint8Array ? [...value].map(byte => byte.toString(16).padStart(2, '0')).join('') : String(value);
    if (safe && typeof value === 'string' && /^[=+\-@\t\r]/.test(item)) item = "'" + item;
    return item === '' || /[",\r\n]/.test(item) ? '"' + item.replaceAll('"', '""') + '"' : item;
  };
  return [header, ...rows].map(row => row.map(cell).join(',') + '\r\n').join('');
}
