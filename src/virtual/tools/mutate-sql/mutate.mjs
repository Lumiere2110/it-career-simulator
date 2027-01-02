// 正解の SQL を1か所だけ壊したもの（変異）を作る開発用の道具。評価器の見落としを探すために使う。ゲームには含めない。
import { tokenize } from '../../db/statements.mjs';

const SWAP = { '<': ['<='], '>': ['>='], '+': ['-'], '-': ['+'], '=': ['<>'] };
const WORDS = { ASC: ['DESC'], DESC: ['ASC'], AND: ['OR'], LEFT: [''], DISTINCT: [''], UNIQUE: [''], MAX: ['MIN'], MIN: ['MAX'], SUM: ['MAX'], RANK: ['DENSE_RANK', 'ROW_NUMBER'], UNION: ['EXCEPT'], INTERSECT: ['EXCEPT'], LOWER: [''], TRIM: [''] };

export function mutationsOf(sql) {
  const tokens = tokenize(sql);
  const made = new Map();
  const add = (kind, from, to, text) => {
    const at = tokens[from].at;
    const end = tokens[to].at + tokens[to].text.length;
    const result = sql.slice(0, at) + text + sql.slice(end);
    if (result !== sql) made.set(result, `${kind}: ${sql.slice(Math.max(0, at - 15), at)}【${sql.slice(at, end)}→${text || '削除'}】`);
  };
  const real = tokens.map((token, n) => ({ ...token, n })).filter(token => token.type !== 'space');
  real.forEach((token, i) => {
    const next = real[i + 1];
    const pair = next && next.at === token.at + 1 ? token.text + next.text : '';
    if (['<=', '>=', '<>'].includes(pair)) add('比較', token.n, next.n, { '<=': '<', '>=': '>', '<>': '=' }[pair]);
    else if (SWAP[token.text] && !['<', '>'].includes(real[i - 1]?.text)) SWAP[token.text].forEach(text => add('演算子', token.n, token.n, text));
    if (token.type === 'word') (WORDS[token.upper] ?? []).forEach(text => add('語', token.n, token.n, text));
    if (token.type === 'number' && /^\d+$/.test(token.text)) add('数', token.n, token.n, String(Number(token.text) + 1));
    if (token.type === 'word' && ['NOT'].includes(token.upper) && next?.upper !== 'EXISTS') add(next.upper === 'NULL' ? 'NOT NULL' : 'NOT', token.n, next.upper === 'NULL' ? next.n : token.n, '');
    if (['WHERE', 'AND', 'HAVING', 'CHECK', 'ORDER', 'REFERENCES', 'PARTITION'].includes(token.upper) && token.type === 'word') {
      // 条件や制約を丸ごと外す。同じ深さの次の区切りまで。
      let depth = 0;
      let end = i;
      for (let n = i + 1; n < real.length; n += 1) {
        const { text, upper, type } = real[n];
        if (text === '(') depth += 1;
        if (text === ')') { depth -= 1; if (depth < 0) break; }
        if (depth === 0 && (text === ';' || (text === ',' && !['ORDER', 'PARTITION'].includes(token.upper)) || (type === 'word' && ['AND', 'OR', 'GROUP', 'ORDER', 'HAVING', 'LIMIT', 'UNION', 'EXCEPT', 'THEN', 'WHERE', 'ROWS'].includes(upper) && !(upper === 'AND' && real.slice(i, n).filter(item => item.upper === 'BETWEEN').length > real.slice(i, n).filter(item => item.upper === 'AND').length - (token.upper === 'AND' ? 1 : 0))))) break;
        end = n;
      }
      if (end > i) add('条件の削除', token.n, real[end].n, ['WHERE', 'HAVING'].includes(token.upper) && real[end + 1]?.upper === 'AND' ? token.text + ' 1=1' : '');
    }
  });
  return [...made].map(([text, label]) => ({ sql: text, label }));
}
