// 業務テンプレートを書くための部品。乱数はシードだけで決まり、同じシードなら必ず同じ業務になる。
export function createRandom(seed) {
  let state = 0x811c9dc5;
  for (const char of String(seed)) state = Math.imul(state ^ char.codePointAt(0), 0x01000193) >>> 0;
  const next = () => { // mulberry32
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return (t ^ (t >>> 14)) >>> 0;
  };
  const r = {
    int: (min, max) => min + next() % (max - min + 1),
    pick: list => list[next() % list.length],
    chance: (n, of) => next() % of < n,
    shuffle(list) { const copy = [...list]; for (let i = copy.length - 1; i > 0; i -= 1) { const j = next() % (i + 1); [copy[i], copy[j]] = [copy[j], copy[i]]; } return copy; },
    sample: (list, count) => r.shuffle(list).slice(0, count),
    list: (count, make) => Array.from({ length: count }, (_, i) => make(i)),
  };
  return r;
}

// 指摘の文。問題の場所、理由、あるべき状態、直し方のヒントを必ずそろえる。
export const feedback = (where, reason, expected, hint) => `【${where}】${reason}\nあるべき状態: ${expected}\nヒント: ${hint}`;
export function readFeedback(text) {
  const match = /^【(.+?)】([^]*)\nあるべき状態: ([^]*)\nヒント: ([^]*)$/.exec(text);
  return match ? { where: match[1], reason: match[2], expected: match[3], hint: match[4] } : { where: '実行', reason: text, expected: '最後まで実行できる状態', hint: '表示されたエラーを、上から順に読んでください。' };
}

export const literal = value => value === null ? 'NULL' : typeof value === 'number' ? String(value) : `'${value.replaceAll("'", "''")}'`;
export const insert = (table, rows) => rows.length ? `INSERT INTO ${table} VALUES ${rows.map(row => `(${row.map(literal).join(', ')})`).join(', ')};` : '';
export const pad = (number, width = 2) => String(number).padStart(width, '0');
// 2026 年の通し日（1〜365）を日付にする。
export const dayOf = (number, year = 2026) => { const date = []; let rest = number; const months = [31, year % 4 === 0 ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31]; let month = 0; while (rest > months[month]) { rest -= months[month]; month += 1; } date.push(year, pad(month + 1), pad(rest)); return date.join('-'); };
export const PEOPLE = ['青木', '井上', '上田', '江口', '小川', '加藤', '木村', '工藤', '佐々木', '清水', '鈴木', '高田', '土屋', '中西', '野口', '橋本'];
