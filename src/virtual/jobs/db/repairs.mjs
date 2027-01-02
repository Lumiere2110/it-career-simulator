// 継続業務で足りなかった3種: 制約違反の対応、対象を確かめてからの修正、動いている表への列の追加。
import { PEOPLE, dayOf, feedback as fb, insert } from '../kit.mjs';
import { change, probe, sameRows, sameState } from './changes.mjs';

const range = (from, to) => Array.from({ length: to - from + 1 }, (_, i) => from + i);
const careful = table => ({ type: 'careful_change', table, feedback: fb('作業の進め方', '取引の外で変えているか、確定の前に結果を確かめていません。', 'BEGIN の後で変更し、SELECT で確かめてから COMMIT する', '件数や中身が違っていたら、ROLLBACK で戻せます。') });

export const REPAIRS = [
  {
    key: 'X-DB-31', title: '制約違反で止まった取り込みの対応', topic: '制約違反',
    themes: [['members', 'orders', 'member_id', 'amount', '会員', '注文'], ['rooms', 'bookings', 'room_id', 'people', '部屋', '予約'], ['products', 'shipments', 'product_id', 'quantity', '商品', '出荷']],
    build({ r, theme: [parent, child, key, amount, parentLabel, childLabel] }) {
      const data = kind => {
        const parents = range(1, 5).map(id => [id, `${parentLabel}${id}`]);
        const existing = [[1, 1, 10], [2, 2, 20]];
        const incoming = kind === 'edge' ? [[3, 1, 1], [4, 1, 0], [5, 5, 1], [2, 2, 99]]
          : [[3, 1, r.int(2, 9)], [4, 9, r.int(2, 9)], [5, 2, -r.int(1, 9)], [6, null, 4], [1, 3, r.int(2, 9)], [7, 4, null], ...range(8, kind === 'sample' ? 10 : 25).map(id => [id, r.pick([1, 2, 3, 4, 5, 77]), r.int(-2, 30)])];
        return `CREATE TABLE ${parent} (${key} INTEGER PRIMARY KEY, name TEXT NOT NULL);
CREATE TABLE ${child} (id INTEGER PRIMARY KEY, ${key} INTEGER NOT NULL REFERENCES ${parent} (${key}), ${amount} INTEGER NOT NULL CHECK (${amount} >= 1));
CREATE TABLE incoming (id INTEGER, ${key} INTEGER, ${amount} INTEGER);
CREATE TABLE rejected (id INTEGER, reason TEXT NOT NULL);
${insert(parent, parents)}\n${insert(child, existing)}\n${insert('incoming', incoming)}`;
      };
      const reason = `CASE WHEN i.id IN (SELECT id FROM ${child}) THEN 'duplicate' WHEN i.${key} IS NULL OR i.${key} NOT IN (SELECT ${key} FROM ${parent}) THEN 'no_parent' WHEN i.${amount} IS NULL OR i.${amount} < 1 THEN 'bad_value' END`;
      const answer = `BEGIN;
INSERT INTO rejected SELECT id, reason FROM (SELECT i.id, ${reason} AS reason FROM incoming i) WHERE reason IS NOT NULL;
INSERT INTO ${child} (id, ${key}, ${amount}) SELECT id, ${key}, ${amount} FROM incoming WHERE id NOT IN (SELECT id FROM rejected);
SELECT * FROM ${child};
COMMIT;`;
      const two = `BEGIN;
INSERT INTO rejected SELECT id, 'duplicate' FROM incoming WHERE EXISTS (SELECT 1 FROM ${child} c WHERE c.id = incoming.id);
INSERT INTO rejected SELECT i.id, 'no_parent' FROM incoming i LEFT JOIN ${parent} p ON p.${key} = i.${key} WHERE p.${key} IS NULL AND i.id NOT IN (SELECT id FROM rejected);
INSERT INTO rejected SELECT id, 'bad_value' FROM incoming WHERE coalesce(${amount}, 0) < 1 AND id NOT IN (SELECT id FROM rejected);
INSERT INTO ${child} SELECT * FROM incoming i WHERE NOT EXISTS (SELECT 1 FROM rejected x WHERE x.id = i.id);
SELECT count(*) FROM ${child}; COMMIT;`;
      return {
        ...change({ data, answer, checks: setup => [
          sameRows(setup, answer, 'SELECT id, reason FROM rejected', fb('rejected', '取り込めなかった行か、その理由が一致しません。', '取り込めない行が、理由と一緒に1行ずつ残っている', '理由が2つ以上当てはまる行は、依頼に書かれた順で最初のものだけを入れます。NULL も確かめてください。')),
          sameState(setup, answer, fb(child, '取り込んだ後の内容が一致しません。', '決まりに合う行だけが増え、前からある行は変わっていない', '制約を外したり、値を書き換えて通したりしないでください。'), { ignore: ['rejected'] }),
          careful(child)] }),
        brief: [`取引先から届いた${childLabel}（incoming）の取り込みが、制約違反で止まりました。取り込める行だけを ${child} に入れ、残りは理由を付けて rejected に入れてください。`, '', '理由は、次の順で最初に当てはまるものを1つだけ入れます。', `・duplicate: id が ${child} にもうある`, `・no_parent: ${key} が空か、${parent} にない`, `・bad_value: ${amount} が空か、1 より小さい`, '', `・制約は変えません。incoming と ${parent} も変えません。`, '・取引の中で行い、確定の前に結果を確かめます。'],
        starter: `INSERT INTO ${child} (id, ${key}, ${amount})\nSELECT id, ${key}, ${amount} FROM incoming;`,
        guidance: ['エラーの文には、どの制約に反したかが出ます。まず、反する行を SELECT で探します。', 'NOT IN の中に NULL があると、何も見つからなくなります。NULL かどうかは、先に IS NULL で調べます。', '理由を入れてから、rejected にない行だけを取り込むと、条件を2回書かずに済みます。'],
        talk: ['npc:operations', '運用担当', '制約を一時的に外せば入りますよね、と聞かれて止めました。決まりに合わない行は、取引先に直してもらいます。'],
        others: [two],
        wrong: [`INSERT OR IGNORE INTO ${child} SELECT * FROM incoming`, answer.replace(`i.${key} IS NULL OR `, ''), answer.replace(`i.${amount} IS NULL OR `, ''), answer.replace('BEGIN;', '').replace('COMMIT;', ''), answer.replace(`i.${amount} < 1`, `i.${amount} < 0`)],
      };
    },
  },
  {
    key: 'X-DB-32', title: '重なる条件での一括修正', topic: '安全なデータ修正',
    themes: [['tickets', 'assignee', 'status', 'open', 'done', '問い合わせ'], ['tasks', 'owner', 'state', 'todo', 'closed', '作業'], ['loans', 'keeper', 'state', 'lent', 'returned', '貸出']],
    build({ r, theme: [table, person, status, active, finished, label] }) {
      const [from, to, third] = r.sample(PEOPLE, 3);
      const from_ = r.int(100, 250);
      const day = dayOf(from_);
      const data = kind => {
        const rows = kind === 'edge'
          ? [[1, from, active, day, 'x'], [2, from, finished, day, 'x'], [3, `${from} `, active, day, 'x'], [4, to, active, day, 'x'], [5, from, active, dayOf(from_ - 1), 'x'], [6, null, active, day, 'x']]
          : [[1, from, active, dayOf(from_ + 3), 'a'], [2, from, finished, dayOf(from_ + 3), 'a'], [3, from, active, dayOf(from_ - 5), 'a'], ...range(4, kind === 'sample' ? 9 : 30).map(id => [id, r.pick([from, to, third, null]), r.pick([active, active, finished]), dayOf(from_ + r.int(-20, 60)), r.pick(['a', 'b'])])];
        return `CREATE TABLE ${table} (id INTEGER PRIMARY KEY, ${person} TEXT, ${status} TEXT NOT NULL, opened_on TEXT NOT NULL, memo TEXT NOT NULL);\nCREATE TABLE change_note (table_name TEXT NOT NULL, row_id INTEGER NOT NULL, old_value TEXT, new_value TEXT);\n${insert(table, rows)}`;
      };
      const where = `${person} = '${from}' AND ${status} = '${active}' AND opened_on >= '${day}'`;
      const answer = `BEGIN;
INSERT INTO change_note SELECT '${table}', id, ${person}, '${to}' FROM ${table} WHERE ${where};
UPDATE ${table} SET ${person} = '${to}' WHERE ${where};
SELECT * FROM ${table};
COMMIT;`;
      return {
        ...change({ data, answer, checks: setup => [
          sameState(setup, answer, fb(table, '直した後の内容が一致しません。', `3つの条件がそろった行だけ、${person} が ${to} に変わっている`, '終わったもの、前の日付のもの、ほかの担当のものは変えません。'), { ignore: ['change_note'] }),
          sameRows(setup, answer, 'SELECT * FROM change_note', fb('change_note', '変更の記録が一致しません。', '変えた行ごとに、表の名前、番号、前の値、新しい値が残っている', 'UPDATE の後では、前の値を読めません。先に記録します。')),
          careful(table)] }),
        brief: [`${label}の担当を、${from}さんから${to}さんに変えてください。対象は、次の3つがすべて当てはまる行です。`, '', `・${person} が ${from}`, `・${status} が ${active}`, `・opened_on が ${day} 以降（当日を含む）`, '', "・変えた行ごとに、change_note へ table_name、row_id、old_value（前の担当）、new_value（新しい担当）を残します。", '・取引の中で行い、確定の前に結果を確かめます。'],
        starter: `UPDATE ${table} SET ${person} = '${to}' WHERE ${person} = '${from}';`,
        guidance: ['同じ WHERE の SELECT を先に動かし、対象の件数を数えます。', '前の値は、変える前にしか読めません。記録を先に入れます。', '「以降」は当日を含みます。>= を使います。'],
        talk: ['npc:planner', '企画担当', `${from}さんが受け終えた分は、実績なので名前を残してください。`],
        others: [`BEGIN; CREATE TEMP TABLE target AS SELECT id FROM ${table} WHERE ${where}; INSERT INTO change_note (table_name, row_id, old_value, new_value) SELECT '${table}', id, '${from}', '${to}' FROM target; UPDATE ${table} SET ${person} = '${to}' WHERE id IN (SELECT id FROM target); SELECT count(*) FROM ${table} WHERE ${person} = '${to}'; COMMIT`],
        wrong: [answer.replaceAll(` AND ${status} = '${active}'`, ''), answer.replaceAll('opened_on >=', 'opened_on >'), answer.replace(/INSERT INTO change_note[^;]*;/, ''), answer.replace('BEGIN;', '').replace('COMMIT;', ''), answer.replace(/(INSERT[^;]*;)\n(UPDATE[^;]*;)/, '$2\n$1')],
      };
    },
  },
  {
    key: 'X-DB-33', title: '使っている表への区分の追加', topic: 'スキーマ更新',
    themes: [['customers', 'rank', ['normal', 'silver', 'gold'], 'total', '顧客', '購入額'], ['articles', 'grade', ['low', 'middle', 'high'], 'views', '記事', '閲覧数'], ['shops', 'size', ['small', 'medium', 'large'], 'seats', '店舗', '席数']],
    build({ r, theme: [table, column, [low, middle, high], measure, label, measureLabel] }) {
      const a = r.int(2, 5) * 100;
      const b = a + r.int(3, 9) * 100;
      const data = kind => `CREATE TABLE ${table} (id INTEGER PRIMARY KEY, name TEXT NOT NULL, ${measure} INTEGER);\nCREATE INDEX ${table}_name ON ${table} (name);\n${insert(table, kind === 'edge' ? [[1, 'x', a], [2, 'y', a - 1], [3, 'z', b], [4, 'w', b - 1], [5, 'v', null], [6, 'u', 0]] : range(1, kind === 'sample' ? 6 : 25).map(id => [id, `${label}${id}`, r.chance(1, 8) ? null : r.int(0, b + 300)]))}`;
      const answer = `BEGIN;
ALTER TABLE ${table} ADD COLUMN ${column} TEXT NOT NULL DEFAULT '${low}' CHECK (${column} IN ('${low}', '${middle}', '${high}'));
UPDATE ${table} SET ${column} = CASE WHEN ${measure} >= ${b} THEN '${high}' ELSE '${middle}' END WHERE ${measure} >= ${a};
CREATE INDEX ${table}_${column} ON ${table} (${column});
COMMIT;`;
      const rebuild = `BEGIN;
CREATE TABLE ${table}_new (id INTEGER PRIMARY KEY, name TEXT NOT NULL, ${measure} INTEGER, ${column} TEXT NOT NULL DEFAULT '${low}', CHECK (${column} = '${low}' OR ${column} = '${middle}' OR ${column} = '${high}'));
INSERT INTO ${table}_new SELECT id, name, ${measure}, CASE WHEN ${measure} >= ${b} THEN '${high}' WHEN ${measure} >= ${a} THEN '${middle}' ELSE '${low}' END FROM ${table};
DROP TABLE ${table}; ALTER TABLE ${table}_new RENAME TO ${table};
CREATE INDEX ${table}_name ON ${table} (name); CREATE INDEX by_${column} ON ${table} (${column}, id); COMMIT;`;
      return {
        ...change({ data, answer, checks: setup => [
          sameRows(setup, answer, `SELECT id, name, ${measure}, ${column} FROM ${table}`, fb(`${table}.${column}`, '追加した後の内容が一致しません。', `${measureLabel}に合う区分が入り、ほかの列と行は変わっていない`, `${a} と ${b} ちょうどの値と、${measure} が空の行を確かめてください。`)),
          { type: 'probes', feedback: fb(`${table}.${column} の決まり`, '決まりにない区分が入るか、今のアプリの登録が止まります。', `3つの区分だけを受け付け、${column} を知らないアプリが登録すると ${low} になる`, 'NOT NULL、DEFAULT、CHECK の3つを付けます。'), probes: [
            probe('old-app', `INSERT INTO ${table} (id, name, ${measure}) VALUES (900, 'n', 1); SELECT 1 / (${column} = '${low}') FROM ${table} WHERE id = 900`, 'OK'), probe('default', `INSERT INTO ${table} (id, name) SELECT 901, ${column} FROM ${table} WHERE 0; INSERT INTO ${table} (id, name, ${measure}) VALUES (902, 'n', 1); UPDATE ${table} SET ${measure} = 2 WHERE id = 902 AND ${column} = '${low}'`, 'OK'),
            probe('unknown', `INSERT INTO ${table} (id, name, ${column}) VALUES (903, 'n', 'other')`, 'CHECK_VIOLATION'), probe('empty', `INSERT INTO ${table} (id, name, ${column}) VALUES (904, 'n', NULL)`, 'NOT_NULL_VIOLATION')] },
          { type: 'holds', sql: `INSERT INTO ${table} (id, name) VALUES (905, 'n'); SELECT ${column} FROM ${table} WHERE id = 905; DELETE FROM ${table} WHERE id = 905; SELECT count(*) FROM ${table} WHERE id = 905`, rows: [[0]], feedback: fb('今のアプリ', '今のアプリの登録が止まります。', `${column} を書かない登録も成功する`, '必須にするときは、DEFAULT も付けます。') },
          { type: 'plan', sql: `SELECT id FROM ${table} WHERE ${column} = '${high}'`, feedback: fb('索引', '区分で探す検索が、全部の行を読みます。', `${column} から始まる索引がある`, `CREATE INDEX で、${column} を最初の列にします。`) },
          { type: 'plan', sql: `SELECT id FROM ${table} WHERE name = 'x'`, feedback: fb('前からある索引', 'name の索引がなくなっています。', '前からある索引も使える', '表を作り直すと、索引は消えます。もう一度作ります。') }] }),
        brief: [`${label}（${table}）に区分 ${column} を追加してください。今のアプリは、${column} を知らないまま登録を続けます。`, '', `・${measure} が ${b} 以上は ${high}、${a} 以上 ${b} 未満は ${middle}、それ以外（空も含む）は ${low}。`, `・${column} は必須で、3つの値だけを受け付けます。書かずに登録すると ${low} になります。`, `・${column} で探す画面を作るので、索引も付けます。`, '・ほかの列、行、前からある索引は変えません。途中の状態が見えないように、1つの取引で行います。'],
        starter: `ALTER TABLE ${table} ADD COLUMN ${column} TEXT;\nUPDATE ${table} SET ${column} = '${low}';`,
        guidance: ['行が入っている表に必須の列を足すには、DEFAULT が要ります。', '大きい値の条件から順に調べると、CASE の条件を短く書けます。', 'NULL と数を比べると、結果は「分からない」になり、CASE の ELSE に進みます。'],
        talk: ['npc:developer', '開発担当', 'アプリの入れ替えは来週です。それまで、今のアプリが動かなくなると困ります。'],
        others: [rebuild],
        wrong: [answer.replace(" NOT NULL DEFAULT '" + low + "'", ''), answer.replace(/ CHECK \([^;]*\)\);/, ';').replace(/ CHECK \(.*\);/, ';'), answer.replace(`${measure} >= ${b}`, `${measure} > ${b}`), answer.replace(/CREATE INDEX[^;]*;/, ''), rebuild.replace(`CREATE INDEX ${table}_name ON ${table} (name);`, '')],
      };
    },
  },
];
