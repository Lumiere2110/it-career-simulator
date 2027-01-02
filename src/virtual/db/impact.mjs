// 変更を実行する前に、どの表の何行が変わるかを調べる。誤更新と誤削除を、確定する前に見つけるため。
// 実際に実行してから取り消すので、件数は本物。元のデータは変わらない。
import { diffContents } from './compare.mjs';
import { diagnose } from './diagnose.mjs';
import { classify, splitStatements } from './statements.mjs';

const SAMPLES = 20;
const TEXT = {
  NO_WHERE: 'WHERE がありません。表の全部の行が対象になります。',
  ALL_ROWS: '表の全部の行が変わります。条件が正しいか確かめてください。',
  CASCADE: '指定していない表の行も変わります（外部キーの CASCADE か、トリガー）。',
  NO_ROWS: '1行も変わりません。条件の値や、列の名前を確かめてください。',
  NOT_IN_TRANSACTION: '取引の外です。実行すると、その場で確定します。BEGIN から始めると、確かめてから確定できます。',
};
export const hasWhere = tokens => { let depth = 0; return tokens.some(({ text, upper }) => { if (text === '(') depth += 1; if (text === ')') depth -= 1; return depth === 0 && upper === 'WHERE'; }); };
// 変更の文が対象にする表の名前。
export function targetOf(tokens) {
  let depth = 0;
  const at = tokens.findIndex(({ text, upper }) => { if (text === '(') depth += 1; if (text === ')') depth -= 1; return depth === 0 && ['UPDATE', 'DELETE', 'INSERT', 'REPLACE'].includes(upper); });
  const rest = tokens.slice(at + 1);
  if (rest[0]?.upper === 'OR') rest.splice(0, 2);
  return (['FROM', 'INTO'].includes(rest[0]?.upper) ? rest[1] : rest[0])?.text.replace(/^["`[]|["`\]]$/g, '') ?? null;
}

export function previewChange(database, sql) {
  const statements = splitStatements(String(sql));
  const refuse = hint => ({ code: 'INVALID_INPUT', title: '影響を調べられません', hint });
  if (!statements.length || statements.some(item => classify(item).kind !== 'change')) return refuse('INSERT、UPDATE、DELETE だけを指定してください。BEGIN と COMMIT は除いてください。');
  const wasOpen = database.execute('SAVEPOINT impact_preview').code === 'OK' && database.execute('SELECT 1').inTransaction;
  // SAVEPOINT で取引が始まるので、もともと取引中だったかは、取り消した後の状態で見る。
  const before = database.contents();
  const result = database.execute(String(sql));
  const after = result.code === 'OK' ? database.contents() : null;
  if (wasOpen) database.execute('ROLLBACK TO impact_preview; RELEASE impact_preview');
  const inTransaction = database.execute('SELECT 1').inTransaction;
  if (!after) return { code: result.code, diagnosis: diagnose(result) };
  const changes = diffContents(before, after);
  const direct = new Set(statements.map(item => targetOf(item.tokens)?.toLowerCase()));
  const tables = [...new Set(changes.map(change => change.table))].map(table => {
    const count = type => changes.filter(change => change.table === table && change.type === type).length;
    return { table, rowCount: before[table].rows.length, inserted: count('inserted'), updated: count('updated'), deleted: count('deleted'), direct: direct.has(table.toLowerCase()) };
  });
  const warnings = [];
  const warn = (kind, table = null) => warnings.push({ kind, table, text: TEXT[kind] });
  for (const { tokens } of statements) if (['UPDATE', 'DELETE'].some(word => tokens[0].upper === word) && !hasWhere(tokens)) warn('NO_WHERE', targetOf(tokens));
  for (const item of tables) {
    if (item.direct && item.rowCount > 1 && item.updated + item.deleted === item.rowCount) warn('ALL_ROWS', item.table);
    if (!item.direct) warn('CASCADE', item.table);
  }
  if (!changes.length) warn('NO_ROWS');
  if (!inTransaction) warn('NOT_IN_TRANSACTION');
  return { code: 'OK', tables, warnings, samples: changes.slice(0, SAMPLES), total: changes.length };
}
