// 設計・正規化・移行・性能・取引・復旧・個人情報の業務。最終状態を、正解の SQL を動かした状態と比べる。
import { PEOPLE, dayOf, feedback as fb, insert, pad } from '../kit.mjs';

const range = (from, to) => Array.from({ length: to - from + 1 }, (_, i) => from + i);
const KINDS = ['sample', 'edge', 'other'];
// checks(setup) は、どのデータでも行う確認。見本だけを公開する。
export const change = ({ data, answer, checks, after }) => ({
  answer,
  cases: KINDS.map((kind, i) => {
    const setup = data(kind);
    return { id: kind, visible: i === 0, setup, errorHint: '見本にない値や、行が1件もない場合でも動くか確かめてください。', ...(after && { sequence: [{ step: 'main' }, ...after] }), checks: checks(setup, kind) };
  }),
});
export const script = (answer, after = []) => [answer, ...after.map(item => item.sql ?? answer)].join('\n');
export const sameState = (setup, answer, feedback, extra = {}) => ({ type: 'state_like', setup, reference: answer, feedback, ...extra });
export const sameRows = (setup, answer, sql, feedback, options = {}) => ({ type: 'select_like', setup, reference: answer, sql, feedback, options });
export const UNCHANGED = { type: 'changes', changes: [], allowNewTables: true, feedback: fb('元の表', '変えない決まりの表の中身が変わっています。', '依頼の前と同じデータ', '元の表は読むだけにして、新しい表や VIEW を作ってください。') };
export const probe = (id, sql, expect, given) => ({ id, sql, expect: [expect].flat(), ...(given && { given }) });

export const CHANGES = [
  {
    key: 'X-DB-13', title: '新しい業務の表の設計', topic: 'DB 設計',
    themes: [['rooms', 'bookings', '会議室', '予約', 'people', '人数', ['reserved', 'used', 'cancelled']], ['courses', 'sessions', '講座', '開催', 'seats', '定員', ['planned', 'open', 'closed']], ['products', 'purchases', '商品', '仕入れ', 'quantity', '数量', ['ordered', 'received', 'returned']]],
    build({ r, theme: [parent, child, parentLabel, childLabel, amount, amountLabel, states] }) {
      const key = `${parent.slice(0, -1)}_id`;
      const max = r.int(5, 20) * 10;
      const answer = `CREATE TABLE ${parent} (${key} INTEGER PRIMARY KEY, code TEXT NOT NULL UNIQUE, name TEXT NOT NULL);
CREATE TABLE ${child} (${child.slice(0, -1)}_id INTEGER PRIMARY KEY, ${key} INTEGER NOT NULL REFERENCES ${parent} (${key}), ${amount} INTEGER NOT NULL CHECK (${amount} BETWEEN 1 AND ${max}), status TEXT NOT NULL DEFAULT '${states[0]}' CHECK (status IN (${states.map(state => `'${state}'`).join(', ')})), starts_on TEXT NOT NULL, ends_on TEXT, CHECK (ends_on IS NULL OR ends_on >= starts_on));`;
      const given = `INSERT INTO ${parent} (${key}, code, name) VALUES (1, 'P-1', '最初'), (2, 'P-2', '次');`;
      const id = `${child.slice(0, -1)}_id`;
      const add = (values, columns = `${id}, ${key}, ${amount}, status, starts_on, ends_on`) => `INSERT INTO ${child} (${columns}) VALUES (${values})`;
      const rule = (name, where, expected, hint, probes) => ({ id: name, visible: false, checks: [{ type: 'probes', feedback: fb(where, '登録してはいけないデータが登録できてしまいます。', expected, hint), probes }] });
      return {
        answer,
        cases: [
          { id: 'valid', visible: true, checks: [{ type: 'probes', feedback: fb('表の形', '正しいデータが登録できません。', '指定した表と列があり、決まりに合うデータは登録できる', '表と列の名前、上限の値、終わりの日が空のときを確かめてください。'), probes: [
            probe('full', add(`1, 1, 1, '${states[2]}', '2026-04-01', '2026-04-01'`), 'OK', given), probe('max', add(`1, 2, ${max}, '${states[1]}', '2026-04-01', NULL`), 'OK', given), probe('same-name', `INSERT INTO ${parent} (${key}, code, name) VALUES (3, 'P-3', '最初')`, 'OK', given),
            probe('twice', `${add(`1, 1, 1, '${states[0]}', '2026-04-01', NULL`)}; ${add(`2, 1, 1, '${states[0]}', '2026-04-01', NULL`)}`, 'OK', given)] },
          { type: 'state', sql: `${given} ${add(`9, 1, 5, '2026-04-01'`, `${id}, ${key}, ${amount}, starts_on`)}; SELECT status, ends_on FROM ${child}`, columns: ['status', 'ends_on'], rows: [[states[0], null]], options: {}, feedback: fb('status の初期値', 'status を書かずに登録したときの値が違います。', `status は ${states[0]}、ends_on は空`, 'DEFAULT を使います。') }] },
          rule('keys', `${parent} のコードと番号`, 'コードと番号は重ならず、コードと名前は必ず入る', '主キー、UNIQUE、NOT NULL を確かめてください。', [probe('same-code', `INSERT INTO ${parent} (${key}, code, name) VALUES (3, 'P-1', 'x')`, 'UNIQUE_VIOLATION', given), probe('same-id', `INSERT INTO ${parent} (${key}, code, name) VALUES (1, 'P-9', 'x')`, 'UNIQUE_VIOLATION', given), probe('no-code', `INSERT INTO ${parent} (${key}, name) VALUES (3, 'x')`, 'NOT_NULL_VIOLATION', given), probe('no-name', `INSERT INTO ${parent} (${key}, code) VALUES (3, 'P-3')`, 'NOT_NULL_VIOLATION', given)]),
          rule('reference', `${child}.${key}`, `実在する${parentLabel}だけを登録でき、使用中の${parentLabel}は消せない`, '外部キーと NOT NULL を付けます。', [probe('missing', add(`1, 99, 1, '${states[0]}', '2026-04-01', NULL`), 'FOREIGN_KEY_VIOLATION', given), probe('empty', add(`1, NULL, 1, '${states[0]}', '2026-04-01', NULL`), 'NOT_NULL_VIOLATION', given), probe('delete', `DELETE FROM ${parent} WHERE ${key} = 1`, 'FOREIGN_KEY_VIOLATION', `${given} ${add(`1, 1, 1, '${states[0]}', '2026-04-01', NULL`)}`)]),
          rule('amount', `${child}.${amount}`, `1 以上 ${max} 以下`, 'CHECK で、下と上の両方を決めます。', [probe('zero', add(`1, 1, 0, '${states[0]}', '2026-04-01', NULL`), 'CHECK_VIOLATION', given), probe('over', add(`1, 1, ${max + 1}, '${states[0]}', '2026-04-01', NULL`), 'CHECK_VIOLATION', given), probe('empty', add(`1, 1, NULL, '${states[0]}', '2026-04-01', NULL`), 'NOT_NULL_VIOLATION', given)]),
          rule('status', `${child}.status と日付`, `status は ${states.join('・')} のどれか。終わりは始まりより前にならない`, 'CHECK に NULL を渡すと通ってしまうので、NOT NULL も要ります。', [probe('unknown', add(`1, 1, 1, 'x', '2026-04-01', NULL`), 'CHECK_VIOLATION', given), probe('null', add("1, 1, 1, NULL, '2026-04-01', NULL"), 'NOT_NULL_VIOLATION', given), probe('no-start', add(`1, 1, 1, '${states[0]}', NULL, NULL`), 'NOT_NULL_VIOLATION', given), probe('reversed', add(`1, 1, 1, '${states[0]}', '2026-04-02', '2026-04-01'`), 'CHECK_VIOLATION', given)]),
        ],
        setup: '',
        brief: [`${parentLabel}と${childLabel}を管理する表を作ってください。`, '', `・${parent}: ${key}（主キー）、code（必須。重ならない）、name（必須。同じ名前は許す）`, `・${child}: ${id}（主キー）、${key}（必須。${parent} を参照）、${amount}（${amountLabel}。必須、1〜${max}）、status、starts_on（必須）、ends_on（空でもよい）`, `・status は ${states.join('、')} のどれかで必須。書かなければ ${states[0]} にします。`, '・ends_on は、starts_on と同じか後の日です。日付は「2026-04-01」の形の TEXT で持ちます。'],
        starter: `CREATE TABLE ${parent} (\n  ${key} INTEGER,\n  code TEXT,\n  name TEXT\n);\n\nCREATE TABLE ${child} (\n  ${id} INTEGER,\n  ${key} INTEGER,\n  ${amount} INTEGER,\n  status TEXT,\n  starts_on TEXT,\n  ends_on TEXT\n);`,
        guidance: ['決まりを1つずつ、PRIMARY KEY・NOT NULL・UNIQUE・CHECK・REFERENCES のどれで守るか考えます。', 'CHECK (status IN (...)) は、NULL を断りません。NOT NULL と組み合わせます。', '2つの列を比べる CHECK は、列の後ろに、表の制約として書けます。'],
        talk: ['npc:planner', '企画担当', `${childLabel}の終わりが決まっていないこともあります。でも、始まりより前になることはありません。`],
        others: [answer.replace(`BETWEEN 1 AND ${max}`, `> 0 AND ${amount} <= ${max}`).replace('ends_on IS NULL OR ends_on >= starts_on', 'NOT ends_on < starts_on').replace('code TEXT NOT NULL UNIQUE, name TEXT NOT NULL)', 'code TEXT NOT NULL, name TEXT NOT NULL, UNIQUE (code))')],
        wrong: [answer.replace(' UNIQUE', ''), answer.replace(/ REFERENCES \w+ \(\w+\)/, ''), answer.replace(`BETWEEN 1 AND ${max}`, '> 0'), answer.replace('ends_on >= starts_on', 'ends_on > starts_on'), answer.replace('TEXT NOT NULL DEFAULT', 'TEXT DEFAULT')],
      };
    },
  },
  {
    key: 'X-DB-14', title: '多対多の関係の設計', topic: 'DB 設計',
    themes: [['members', 'circles', 'memberships', '会員', 'サークル', 'role', ['member', 'leader']], ['employees', 'projects', 'assignments', '社員', '案件', 'duty', ['staff', 'manager']], ['students', 'classes', 'enrollments', '受講者', '授業', 'kind', ['regular', 'audit']]],
    build({ r, theme: [left, right, link, leftLabel, rightLabel, attribute, values] }) {
      const [a, b] = [`${left.slice(0, -1)}_id`, `${right === 'classes' ? 'class' : right.slice(0, -1)}_id`];
      const start = r.int(1, 20);
      const setup = `CREATE TABLE ${left} (${a} INTEGER PRIMARY KEY, name TEXT NOT NULL); CREATE TABLE ${right} (${b} INTEGER PRIMARY KEY, title TEXT NOT NULL);
${insert(left, [1, 2, 3].map((n, i) => [start + n, PEOPLE[i]]))} ${insert(right, [1, 2].map(n => [start + n * 10, `${rightLabel}${n}`]))}`;
      const answer = `CREATE TABLE ${link} (${a} INTEGER NOT NULL REFERENCES ${left} (${a}), ${b} INTEGER NOT NULL REFERENCES ${right} (${b}) ON DELETE CASCADE, ${attribute} TEXT NOT NULL DEFAULT '${values[0]}' CHECK (${attribute} IN ('${values.join("', '")}')), joined_on TEXT NOT NULL, PRIMARY KEY (${a}, ${b}));`;
      const row = (x, y, extra = `'${values[0]}', '2026-04-01'`) => `INSERT INTO ${link} (${a}, ${b}, ${attribute}, joined_on) VALUES (${x}, ${y}, ${extra})`;
      const [m1, m2, g1, g2] = [start + 1, start + 2, start + 10, start + 20];
      return {
        answer, setup,
        cases: [
          { id: 'valid', visible: true, setup, checks: [UNCHANGED, { type: 'probes', feedback: fb('正しい組み合わせ', '登録できるはずの組み合わせが登録できません。', `1人が複数の${rightLabel}に、1つの${rightLabel}に複数の${leftLabel}が入れる`, `主キーは ${a} だけ、${b} だけではなく、2つの組にします。`), probes: [probe('many', `${row(m1, g1)}; ${row(m1, g2)}; ${row(m2, g1, `'${values[1]}', '2026-04-02'`)}`, 'OK'), probe('default', `INSERT INTO ${link} (${a}, ${b}, joined_on) VALUES (${m1}, ${g1}, '2026-04-01')`, 'OK')] }] },
          { id: 'same-pair', visible: false, setup, checks: [{ type: 'probes', feedback: fb('同じ組み合わせ', `同じ${leftLabel}が、同じ${rightLabel}に2回登録できてしまいます。`, '組み合わせは1回だけ', `PRIMARY KEY (${a}, ${b}) か、2列の UNIQUE を付けます。`), probes: [probe('twice', row(m1, g1, `'${values[1]}', '2026-05-01'`), 'UNIQUE_VIOLATION', row(m1, g1) + ';')] }] },
          { id: 'rules', visible: false, setup, checks: [{ type: 'probes', feedback: fb('列の決まり', '決まりに合わないデータが登録できてしまいます。', `実在する${leftLabel}と${rightLabel}だけ。${attribute} は ${values.join(' か ')}、joined_on は必須`, '外部キー、CHECK、NOT NULL を確かめてください。'), probes: [probe('left', row(99, g1), 'FOREIGN_KEY_VIOLATION'), probe('right', row(m1, 99), 'FOREIGN_KEY_VIOLATION'), probe('kind', row(m1, g1, "'x', '2026-04-01'"), 'CHECK_VIOLATION'), probe('kind-null', row(m1, g1, "NULL, '2026-04-01'"), 'NOT_NULL_VIOLATION'), probe('day', row(m1, g1, `'${values[0]}', NULL`), 'NOT_NULL_VIOLATION'), probe('left-null', row('NULL', g1), 'NOT_NULL_VIOLATION'), probe('right-null', row(m1, 'NULL'), 'NOT_NULL_VIOLATION')] }] },
          { id: 'delete-right', visible: false, setup, checks: [{ type: 'state', sql: `${row(m1, g1)}; ${row(m1, g2)}; DELETE FROM ${right} WHERE ${b} = ${g1}; SELECT ${a}, ${b}, ${attribute} FROM ${link}`, columns: [a, b, attribute], rows: [[m1, g2, values[0]]], options: {}, feedback: fb(`${rightLabel}の削除`, `${rightLabel}を消したときの動きが違います。`, `その${rightLabel}の参加の記録だけが一緒に消える`, `${b} の外部キーに ON DELETE CASCADE を付けます。`) }] },
          { id: 'delete-left', visible: false, setup, checks: [{ type: 'probes', feedback: fb(`${leftLabel}の削除`, `参加中の${leftLabel}が消せてしまい、記録も失われます。`, `参加の記録がある${leftLabel}は消せない`, `${a} の外部キーには CASCADE を付けません。`), probes: [probe('left', `DELETE FROM ${left} WHERE ${a} = ${m1}`, 'FOREIGN_KEY_VIOLATION', row(m1, g1) + ';')] }] },
        ],
        brief: [`${leftLabel}が、どの${rightLabel}に参加しているかを記録する表 ${link} を作ってください。${left} と ${right} はもうあり、変えません。`, '', `・列は ${a}、${b}、${attribute}（${values.join(' か ')}。必須で、書かなければ ${values[0]}）、joined_on（必須）。`, `・同じ${leftLabel}を、同じ${rightLabel}に2回登録できないようにします。`, `・${rightLabel}を消したら、その参加の記録も一緒に消します。`, `・参加の記録がある${leftLabel}は、消せないようにします。`],
        starter: `CREATE TABLE ${link} (\n  ${a} INTEGER PRIMARY KEY REFERENCES ${left} (${a}),\n  ${b} INTEGER REFERENCES ${right} (${b}),\n  ${attribute} TEXT,\n  joined_on TEXT\n);`,
        guidance: ['多対多は、2つの表の番号を組にした表（中間の表）で表します。', '主キーは、2つの列を組にできます。PRIMARY KEY (列1, 列2) と書きます。', '親を消したときの動きは、外部キーごとに ON DELETE で決めます。何も書かなければ、消すことを断ります。'],
        talk: ['npc:senior-dbe', '先輩エンジニア', '消したときにどうなってほしいかは、必ず依頼した人に確かめよう。今回は確認済みだよ。'],
        others: [`CREATE TABLE ${link} (id INTEGER PRIMARY KEY, ${a} INTEGER NOT NULL, ${b} INTEGER NOT NULL, ${attribute} TEXT NOT NULL DEFAULT '${values[0]}' CHECK (${attribute} = '${values[0]}' OR ${attribute} = '${values[1]}'), joined_on TEXT NOT NULL, UNIQUE (${b}, ${a}), FOREIGN KEY (${a}) REFERENCES ${left} ON DELETE RESTRICT, FOREIGN KEY (${b}) REFERENCES ${right} ON DELETE CASCADE);`],
        wrong: [answer.replace(`, PRIMARY KEY (${a}, ${b})`, ''), answer.replace(' ON DELETE CASCADE', ''), answer.replace(`(${a}), ${b}`, `(${a}) ON DELETE CASCADE, ${b}`), answer.replace(`PRIMARY KEY (${a}, ${b})`, `PRIMARY KEY (${a})`)],
      };
    },
  },
  {
    key: 'X-DB-15', title: '1つの表にまとまったデータの正規化', topic: '正規化',
    themes: [['orders_flat', 'customers', 'orders', '顧客', '注文', 'tel'], ['visits_flat', 'patients', 'visits', '患者', '来院', 'phone'], ['repairs_flat', 'owners', 'repairs', '持ち主', '修理', 'contact']],
    build({ r, theme: [flat, parent, child, parentLabel, childLabel, contact] }) {
      const key = `${parent.slice(0, -1)}_code`;
      const data = kind => {
        const codes = kind === 'edge' ? ['X1', 'X2'] : range(1, kind === 'sample' ? 3 : 7).map(n => `C${pad(n)}`);
        const rows = kind === 'edge' ? [[1, 'X1', '同名', null, '2026-01-01', 5], [2, 'X2', '同名', '1', '2026-01-01', 5], [3, 'X1', '同名', '2', '2026-02-01', 5], [4, 'X1', '改名', '3', '2026-01-15', 9]]
          : [...r.list(codes.length + 4, i => { const code = codes[i % codes.length]; return [i + 1, code, PEOPLE[codes.indexOf(code)], `0${r.int(100, 999)}`, dayOf(i * 9 + r.int(1, 8)), r.int(1, 30) * 100]; })];
        return `CREATE TABLE ${flat} (no INTEGER PRIMARY KEY, ${key} TEXT NOT NULL, name TEXT NOT NULL, ${contact} TEXT, happened_on TEXT NOT NULL, amount INTEGER NOT NULL);\n${insert(flat, rows)}`;
      };
      const answer = `CREATE TABLE ${parent} (${key} TEXT PRIMARY KEY NOT NULL, name TEXT NOT NULL, ${contact} TEXT);
CREATE TABLE ${child} (no INTEGER PRIMARY KEY, ${key} TEXT NOT NULL REFERENCES ${parent} (${key}), happened_on TEXT NOT NULL, amount INTEGER NOT NULL);
INSERT INTO ${parent} SELECT ${key}, name, ${contact} FROM (SELECT *, ROW_NUMBER() OVER (PARTITION BY ${key} ORDER BY happened_on DESC, no DESC) AS recent FROM ${flat}) WHERE recent = 1;
INSERT INTO ${child} SELECT no, ${key}, happened_on, amount FROM ${flat};`;
      return {
        ...change({ data, answer, checks: setup => [UNCHANGED,
          sameRows(setup, answer, `SELECT ${key}, name, ${contact} FROM ${parent}`, fb(parent, `${parentLabel}の内容が一致しません。`, `1つの ${key} につき1行で、名前と連絡先は、いちばん新しい${childLabel}のもの`, 'MAX(name) のように列ごとに選ぶと、別々の行の値が混ざります。日付の新しい1行を選んでください。同じ名前でも、番号が違えば別の人です。')),
          sameRows(setup, answer, `SELECT no, ${key}, happened_on, amount FROM ${child}`, fb(child, `${childLabel}の内容が一致しません。`, `元の${childLabel}が1件も減らず、増えずに移っている`, `${parentLabel}と結合して入れると、行が増えることがあります。元の表からそのまま移せます。`)),
          { type: 'relations', relations: [{ from: child, columns: [key], to: parent }], feedback: fb(`${child}.${key}`, '2つの表のつながりが、DB に伝わっていません。', `${parent} への外部キーがある`, 'REFERENCES を付けます。') },
          { type: 'probes', feedback: fb('主キーと列', `同じ ${key} を2回登録できるか、${child} に余分な${parentLabel}の列が残っています。`, `${key} が ${parent} の主キーで、${child} は no、${key}、happened_on、amount だけを持つ`, '同じ情報を2か所に持つと、片方だけ直したときに食い違います。'), probes: [probe('duplicate', `INSERT INTO ${parent} (${key}, name) SELECT ${key}, name FROM ${parent} LIMIT 1`, 'UNIQUE_VIOLATION'), probe('no-name', `SELECT name FROM ${child}`, 'UNKNOWN_COLUMN'), probe('no-contact', `SELECT ${contact} FROM ${child}`, 'UNKNOWN_COLUMN')] }] }),
        brief: [`${flat} には、${childLabel}のたびに${parentLabel}の名前と連絡先が書かれていて、直し漏れが起きています。2つの表に分けて、データを移してください。`, '', `・${parent}: ${key}（主キー）、name、${contact}`, `・${child}: no（主キー）、${key}（${parent} を参照）、happened_on、amount`, `・名前や連絡先が${childLabel}によって違うときは、happened_on がいちばん新しい行（同じ日なら no が大きい行）のものを使います。空（NULL）でも、その行のとおりにします。`, `・元の ${flat} は消さずに残します。`],
        starter: `CREATE TABLE ${parent} (\n  ${key} TEXT PRIMARY KEY,\n  name TEXT,\n  ${contact} TEXT\n);\n\nINSERT INTO ${parent}\nSELECT DISTINCT ${key}, name, ${contact}\nFROM ${flat};`,
        guidance: [`${key} が決まれば決まるもの（名前・連絡先）を、${parent} に移します。`, 'SELECT DISTINCT は、連絡先が1度でも変わっていると、同じ番号で2行になります。', 'ROW_NUMBER() で新しい順に番号を付け、1番だけを取り出せます。'],
        talk: ['npc:operations', '運用担当', `電話番号が変わると、過去の${childLabel}を全部直していました。1か所で済むと助かります。`],
        others: [`CREATE TABLE ${parent} (${key} TEXT NOT NULL, name TEXT, ${contact} TEXT, PRIMARY KEY (${key})); CREATE TABLE ${child} (no INTEGER PRIMARY KEY, ${key} TEXT REFERENCES ${parent}, happened_on TEXT, amount INTEGER); INSERT INTO ${parent} SELECT ${key}, name, ${contact} FROM ${flat} f WHERE no = (SELECT no FROM ${flat} g WHERE g.${key} = f.${key} ORDER BY happened_on DESC, no DESC LIMIT 1); INSERT INTO ${child} (no, ${key}, happened_on, amount) SELECT no, ${key}, happened_on, amount FROM ${flat}`],
        wrong: [answer.replace('happened_on DESC, no DESC', 'no DESC'), answer.replace(/INSERT INTO \w+ SELECT \w+, name, \w+ FROM [^;]+;/, `INSERT INTO ${parent} SELECT ${key}, MAX(name), MAX(${contact}) FROM ${flat} GROUP BY ${key};`), answer.replace(/ REFERENCES \w+ \(\w+\)/, '')],
      };
    },
  },
  {
    key: 'X-DB-16', title: '1列に並んだ値の正規化', topic: '正規化',
    themes: [['articles', 'tags', '記事', 'タグ', ['旅行', '料理', '防災', '子育て', '健康']], ['employees', 'skills', '社員', '資格', ['簿記', '英語', '運転', '電気', '危険物']], ['recipes', 'allergens', '料理', 'アレルギー', ['卵', '乳', '小麦', 'そば', 'えび']]],
    build({ r, theme: [table, column, label, valueLabel, words] }) {
      const single = column.slice(0, -1);
      const key = `${table.slice(0, -1)}_id`;
      const link = `${table.slice(0, -1)}_${column}`;
      const data = kind => `CREATE TABLE ${table} (id INTEGER PRIMARY KEY, title TEXT NOT NULL, ${column} TEXT);\n${insert(table, kind === 'edge' ? [[1, 'a', ' 卵 , 乳,卵'], [2, 'b', ''], [3, 'c', null], [4, 'd', ',乳,,'], [5, 'e', '長い 名前']]
        : r.list(kind === 'sample' ? 4 : 10, i => [i + 1, `${label}${i + 1}`, r.sample(words, r.int(1, 3)).join(r.pick([',', ', ']))]))}`;
      const answer = `CREATE TABLE ${column} (${single} TEXT PRIMARY KEY NOT NULL);
CREATE TABLE ${link} (${key} INTEGER NOT NULL REFERENCES ${table} (id), ${single} TEXT NOT NULL REFERENCES ${column} (${single}), PRIMARY KEY (${key}, ${single}));
CREATE TABLE split_work AS WITH RECURSIVE parts (id, word, rest) AS (SELECT id, '', ${column} || ',' FROM ${table} WHERE ${column} IS NOT NULL UNION ALL SELECT id, trim(substr(rest, 1, instr(rest, ',') - 1)), substr(rest, instr(rest, ',') + 1) FROM parts WHERE rest <> '')
SELECT DISTINCT id, word FROM parts WHERE word <> '';
INSERT INTO ${column} SELECT DISTINCT word FROM split_work; INSERT INTO ${link} SELECT id, word FROM split_work; DROP TABLE split_work;`;
      return {
        ...change({ data, answer, checks: setup => [UNCHANGED,
          sameRows(setup, answer, `SELECT ${single} FROM ${column}`, fb(column, `${valueLabel}の一覧が一致しません。`, '前後の空白を除いた値が1回ずつ。空の値はない', '空白の付いた値は、別の値に見えます。trim を使ってください。')),
          sameRows(setup, answer, `SELECT ${key}, ${single} FROM ${link}`, fb(link, `${label}と${valueLabel}の組が一致しません。`, '書かれていた組が1回ずつ', '値がいくつあっても分けられるか、同じ値が2回書かれた行、空文字、NULL を確かめてください。')),
          { type: 'relations', relations: [{ from: link, columns: [key], to: table }, { from: link, columns: [single], to: column }], feedback: fb(link, '表のつながりが足りません。', `${table} と ${column} の両方への外部キーがある`, 'REFERENCES を2つ付けます。') },
          { type: 'probes', feedback: fb(link, '同じ組を2回登録できてしまいます。', `${key} と ${single} の組が主キー`, 'PRIMARY KEY (列1, 列2) と書きます。'), probes: [probe('pair', `INSERT INTO ${link} (${key}, ${single}) SELECT ${key}, ${single} FROM ${link} LIMIT 1`, 'UNIQUE_VIOLATION')] }] }),
        brief: [`${table}.${column} に、${valueLabel}が「,」で区切って入っています。検索と集計ができるように、表を分けてください。`, '', `・${column}: ${single}（主キー）`, `・${link}: ${key}（${table} を参照）、${single}（${column} を参照）。2つの組が主キー。`, '・前後の空白は除きます。空の値は入れません。同じ値が2回書かれていても1回にします。', `・1行に書かれた${valueLabel}の数は決まっていません。元の ${table} は変えません。`],
        starter: `CREATE TABLE ${column} (\n  ${single} TEXT PRIMARY KEY\n);\n\n-- 1つめの値だけを取り出す例\nSELECT id, substr(${column}, 1, instr(${column} || ',', ',') - 1) AS word\nFROM ${table};`,
        guidance: ['先頭の1つを切り出し、残りについて同じことを繰り返します。WITH RECURSIVE が使えます。', "末尾に ',' を足しておくと、最後の値も同じ方法で切り出せます。", '分けた結果を一時的な表に入れてから、2つの表に移すと見通しがよくなります。'],
        talk: ['npc:planner', '企画担当', `LIKE で探すと、名前の一部が同じ別の${valueLabel}まで出てしまうんです。`],
        others: [`CREATE TABLE ${column} (${single} TEXT PRIMARY KEY); CREATE TABLE ${link} (${key} INTEGER REFERENCES ${table}, ${single} TEXT REFERENCES ${column}, PRIMARY KEY (${key}, ${single})); INSERT OR IGNORE INTO ${column} SELECT trim(j.value) FROM ${table} t, json_each('["' || replace(COALESCE(t.${column}, ''), ',', '","') || '"]') j WHERE trim(j.value) <> ''; INSERT OR IGNORE INTO ${link} SELECT t.id, trim(j.value) FROM ${table} t, json_each('["' || replace(COALESCE(t.${column}, ''), ',', '","') || '"]') j WHERE trim(j.value) <> ''`],
        wrong: [answer.replace('trim(substr(rest, 1, instr(rest, \',\') - 1))', "substr(rest, 1, instr(rest, ',') - 1)"), answer.replace(" WHERE word <> ''", ''), answer.replace(`, PRIMARY KEY (${key}, ${single})`, '')],
      };
    },
  },
  {
    key: 'X-DB-17', title: '表記の混ざった列の移行', topic: 'データ移行',
    themes: [['works', 'spent', 'minutes', '作業時間', 'm', 'h', 60], ['parcels', 'weight', 'grams', '重さ', 'g', 'kg', 1000], ['cables', 'length', 'centimeters', '長さ', 'cm', 'm', 100]],
    build({ r, theme: [table, old, now, label, small, large, factor] }) {
      const data = kind => `CREATE TABLE ${table} (id INTEGER PRIMARY KEY, name TEXT NOT NULL, ${old} TEXT);\n${insert(table, kind === 'edge' ? [[1, 'a', ` 2${large} `], [2, 'b', `0${small}`], [3, 'c', null], [4, 'd', ''], [5, 'e', `約3${large}`], [6, 'f', `-5${small}`], [7, 'g', large], [8, 'h', `0.5${large.toUpperCase()}`], [9, 'i', '120']]
        : r.list(kind === 'sample' ? 6 : 16, i => [i + 1, `${label}${i + 1}`, r.chance(1, 6) ? '不明' : r.chance(1, 2) ? `${r.int(1, 90)}${small}` : `${r.pick(['1', '2', '1.5', '2.5', '0.5'])}${large}`]).concat([[99, '最後', '要確認']]))}`;
      const clean = `lower(trim(${old}))`;
      const digits = (unit, text = clean) => `substr(${text}, 1, length(${text}) - ${unit.length})`;
      const whole = `${clean} LIKE '%${small}' AND ${digits(small)} <> '' AND ${digits(small)} NOT GLOB '*[^0-9]*'`;
      const decimal = `${clean} LIKE '%${large}' AND ${digits(large)} GLOB '[0-9]*' AND ${digits(large)} NOT GLOB '*[^0-9.]*'`;
      const answer = `ALTER TABLE ${table} ADD COLUMN ${now} INTEGER;
UPDATE ${table} SET ${now} = CASE WHEN ${whole} THEN CAST(${digits(small)} AS INTEGER) WHEN ${decimal} THEN CAST(ROUND(CAST(${digits(large)} AS REAL) * ${factor}) AS INTEGER) END;
CREATE TABLE unconverted (id INTEGER PRIMARY KEY, original TEXT);
INSERT INTO unconverted SELECT id, ${old} FROM ${table} WHERE ${now} IS NULL;`;
      const convert = fb(`${table}.${now}`, `数値に直した${label}が一致しません。`, `「90${small}」は 90、「1.5${large}」は ${1.5 * factor}。読み取れない値は NULL で、0 にしない`, 'CAST は、数字で始まらない文字を 0 にします。先に形を確かめてから変換してください。前後の空白と大文字・小文字の違いは無視します。');
      return {
        ...change({ data, answer, checks: setup => [
          sameRows(setup, answer, `SELECT id, ${now} FROM ${table}`, convert), sameRows(setup, answer, `SELECT id, original FROM unconverted`, fb('unconverted', '変換できなかった行の記録が一致しません。', `${now} が NULL になったすべての行の id と、元の値`, `元の値が NULL や空文字の行も、確認が要るので記録します。`)),
          sameRows(setup, answer, `SELECT id, name, ${old} FROM ${table}`, fb(`${table}.${old}`, '元の列が変わっています。', '確認が終わるまで、元の値をそのまま残す', '新しい列だけを更新してください。')),
          sameRows(setup, answer, `SELECT DISTINCT typeof(${now}) AS kind FROM ${table} WHERE ${now} IS NOT NULL`, fb(`${table}.${now}`, '整数で入っていません。', '整数の値', 'ROUND の結果は小数（90.0）です。CAST で整数にしてください。'))] }),
        brief: [`${table}.${old}（${label}）は、「90${small}」「1.5${large}」のような文字で入っています。計算できるように、整数の列へ移してください。`, '', `・${table} に ${now}（整数）を足し、${small} の単位に直した値を入れます。1${large} は ${factor}${small} です。`, `・単位は ${small}（0 以上の整数）か ${large}（小数もある）です。前後の空白と、大文字・小文字の違いは無視します。`, '・それ以外の形は、推測で直さずに NULL のままにします。', `・NULL になった行は、表 unconverted に id と original（元の値）を入れて、担当者に渡します。`, `・元の列は変えません。`],
        starter: `ALTER TABLE ${table} ADD COLUMN ${now} INTEGER;\n\nUPDATE ${table}\nSET ${now} = CAST(${old} AS INTEGER);`,
        guidance: [`${small} で終わる値と ${large} で終わる値を、CASE で分けます。${large.endsWith(small) || small.endsWith(large) ? `${small} と ${large} は、終わりの文字が同じなので、判定の順と、残りが数字だけかに注意します。` : ''}`, "GLOB '*[^0-9]*' は「数字以外を含む」です。NOT GLOB で、数字だけかを確かめられます。", '変換できなかった行は、新しい列が NULL の行です。最後に件数を数えて、元の行数と合うか確かめましょう。'],
        talk: ['npc:senior-dbe', '先輩エンジニア', '読めない値を 0 にすると、後から「本当に 0 だった行」と区別できなくなるよ。'],
        others: [answer.replace('CREATE TABLE unconverted (id INTEGER PRIMARY KEY, original TEXT);\nINSERT INTO unconverted SELECT', 'CREATE TABLE unconverted AS SELECT').replace(`id, ${old} FROM`, `id, ${old} AS original FROM`)],
        wrong: [answer.replace(/CASE WHEN[^]*?END;/, `CASE WHEN ${clean} LIKE '%${large}' AND ${clean} NOT LIKE '%${small}' THEN CAST(${old} AS REAL) * ${factor} ELSE CAST(${old} AS INTEGER) END;`), answer.replaceAll(clean, old), answer.replace(`CAST(${digits(large)} AS REAL)`, `CAST(${digits(large)} AS INTEGER)`), answer.replace(`WHERE ${now} IS NULL`, `WHERE ${now} IS NULL AND ${old} IS NOT NULL`)],
      };
    },
  },
  {
    key: 'X-DB-18', title: '取引先データの取り込みと更新', topic: 'データ移行',
    themes: [['items', 'incoming_items', '商品', 'price', 'maker'], ['branches', 'incoming_branches', '支店', 'seats', 'phone'], ['parts', 'incoming_parts', '部品', 'stock', 'shelf']],
    build({ r, theme: [table, staging, label, amount, extra] }) {
      const data = kind => {
        const rows = kind === 'edge' ? [[['A1', 'x', 5, 'p', 1], ['A2', 'y', 0, null, 0]], [['A1', 'x', 0, null, 1], ['A2', null, null, 'q', 2], ['A3', 'new', 7, null, 3]]]
          : [range(1, 6).map(n => [`A${n}`, `${label}${n}`, r.int(1, 50) * 10, r.pick(['甲', '乙', null]), r.int(0, 5)]), r.sample(range(2, 10), kind === 'sample' ? 5 : 8).map((n, i) => [`A${n}`, n > 6 || r.chance(1, 2) ? `${label}${n}改` : null, n > 6 || r.chance(1, 2) ? r.int(1, 50) * 10 : null, r.pick(['丙', null]), i])];
        return `CREATE TABLE ${table} (code TEXT PRIMARY KEY NOT NULL, name TEXT NOT NULL, ${amount} INTEGER NOT NULL, ${extra} TEXT, version INTEGER NOT NULL DEFAULT 1);\nCREATE TABLE ${staging} (code TEXT PRIMARY KEY NOT NULL, name TEXT, ${amount} INTEGER, ${extra} TEXT, line INTEGER NOT NULL);\n${insert(table, rows[0])}\n${insert(staging, rows[1])}`;
      };
      const columns = ['name', amount, extra];
      const clean = `UPDATE ${table} SET version = version + 1, ${columns.map(name => `${name} = COALESCE(s.${name}, ${table}.${name})`).join(', ')} FROM ${staging} s WHERE s.code = ${table}.code AND (${columns.map(name => `COALESCE(s.${name}, ${table}.${name}) IS NOT ${table}.${name}`).join(' OR ')});
INSERT INTO ${table} (code, name, ${amount}, ${extra}) SELECT code, name, ${amount}, ${extra} FROM ${staging} s WHERE NOT EXISTS (SELECT 1 FROM ${table} t WHERE t.code = s.code);`;
      const again = [{ step: 'main' }];
      return {
        ...change({ data, answer: clean, after: again, checks: setup => [
          sameState(setup, script(clean, again), fb(table, '取り込んだ後の内容が一致しません。', '新しい code は追加、ある code は空でない項目だけを更新し、本当に変わった行だけ version が 1 増える。届いていない行は変わらない', 'もう一度同じデータを取り込んでも、何も変わらないことを確かめてください。届いた 0 は「空」ではありません。'))] }),
        brief: [`${label}の最新データが ${staging} に届きました。${table} に取り込む SQL を書いてください。`, '', '・code が新しければ追加します（version は 1）。', '・code がすでにあれば、届いた値で更新します。届いた値が NULL の項目は、今の値を残します。', '・更新で内容が変わった行だけ、version を 1 増やします。', `・届いていない${label}は、消さずにそのまま残します。`, '・途中で止まってやり直すことがあるので、2回続けて動かしても、結果が変わらないようにします。'],
        starter: `INSERT OR REPLACE INTO ${table} (code, name, ${amount}, ${extra})\nSELECT code, name, ${amount}, ${extra}\nFROM ${staging};`,
        guidance: ['INSERT OR REPLACE は、行を消して入れ直します。書かなかった列や NULL の項目は、今の値が失われます。', 'COALESCE(届いた値, 今の値) なら、NULL のときだけ今の値が残ります。', 'NULL かもしれない値の比較には、<> ではなく IS NOT（PostgreSQL では IS DISTINCT FROM）を使います。'],
        talk: ['npc:partner', '取引先の担当者', '変更のない項目は、空欄で送っています。'],
        others: [`INSERT INTO ${table} (code, name, ${amount}, ${extra}) SELECT s.code, COALESCE(s.name, t.name), COALESCE(s.${amount}, t.${amount}), COALESCE(s.${extra}, t.${extra}) FROM ${staging} s LEFT JOIN ${table} t ON t.code = s.code WHERE true ON CONFLICT (code) DO UPDATE SET name = excluded.name, ${amount} = excluded.${amount}, ${extra} = excluded.${extra}, version = version + 1 WHERE (excluded.name, excluded.${amount}, excluded.${extra}) IS NOT (${table}.name, ${table}.${amount}, ${table}.${extra})`],
        wrong: [`INSERT OR REPLACE INTO ${table} (code, name, ${amount}, ${extra}) SELECT s.code, COALESCE(s.name, t.name), COALESCE(s.${amount}, t.${amount}), COALESCE(s.${extra}, t.${extra}) FROM ${staging} s LEFT JOIN ${table} t ON t.code = s.code`, clean.replace(/ AND \(COALESCE[^;]*\)/, ''), clean.replaceAll(' IS NOT ', ' <> '), `${clean} DELETE FROM ${table} WHERE code NOT IN (SELECT code FROM ${staging});`],
      };
    },
  },
  {
    key: 'X-DB-19', title: '遅い一覧画面の改善', topic: '性能改善',
    themes: [['device_logs', 'device', 'temperature', '機器'], ['price_changes', 'product', 'price', '商品'], ['positions', 'truck', 'distance', 'トラック']],
    build({ r, theme: [table, group, value, label] }) {
      const groups = r.pick([41, 43, 47, 53, 59, 61, 67]);
      const data = kind => `CREATE TABLE ${table} (id INTEGER PRIMARY KEY, ${group} INTEGER NOT NULL, recorded_at TEXT NOT NULL, ${value} INTEGER NOT NULL);\n${kind === 'edge' ? insert(table, [[1, 1, '2026-01-02', 5], [2, 1, '2026-01-02', 6], [3, 1, '2026-01-01', 9], [4, 2, '2025-12-31', 1]])
        : `INSERT INTO ${table} WITH RECURSIVE n (x) AS (SELECT 1 UNION ALL SELECT x + 1 FROM n WHERE x < ${kind === 'sample' ? 900 : 1200}) SELECT x, x * 7 % ${groups}, date('2026-01-01', '+' || (x * ${r.pick([37, 41, 43])} % 300) || ' days'), x * 13 % 500 FROM n;`}`;
      const slow = `SELECT a.${group}, a.recorded_at, a.${value}\nFROM ${table} a\nWHERE NOT EXISTS (\n  SELECT 1 FROM ${table} b\n  WHERE b.${group} = a.${group}\n    AND (b.recorded_at > a.recorded_at OR (b.recorded_at = a.recorded_at AND b.id > a.id))\n)\nORDER BY a.${group};`;
      const answer = `SELECT ${group}, recorded_at, ${value} FROM (SELECT *, ROW_NUMBER() OVER (PARTITION BY ${group} ORDER BY recorded_at DESC, id DESC) AS recent FROM ${table}) WHERE recent = 1 ORDER BY ${group};`;
      return {
        ...change({ data, answer, checks: (setup, kind) => [UNCHANGED, { type: 'matches', setup, reference: answer, options: { rowOrder: true }, feedback: fb('検索の結果', '速くする前と結果が違います。', `${label}ごとに、いちばん新しい記録が1行。同じ日時なら id が大きいほう`, '同じ日時の記録が2件あるときも、1行だけになるか確かめてください。') },
          ...(kind === 'edge' ? [] : [{ type: 'cost_like', setup, reference: answer, factor: 3, feedback: fb('処理量', '1行ごとに、表の全体を読み直しています。', '表を1〜2回読むだけで結果が出る', 'ウィンドウ関数で1回読むか、先に GROUP BY で最大の日時を求めてから結合します。') }])] }),
        brief: [`${label}ごとの最新の記録を出す画面が遅くなっています。結果を変えずに、読む量を減らした SQL に書き直してください。`, '', `・列は ${group}、recorded_at、${value}。${group}の順に並べます。`, '・同じ日時の記録があれば、id が大きいほうを最新とします。', '・索引や表は変えられません（別のチームが管理しています）。SELECT だけを直します。'],
        starter: slow,
        guidance: ['今の SQL は、1行ごとに同じ表を読み直します。行数が2倍になると、手間は約4倍になります。', 'EXPLAIN QUERY PLAN を前に付けると、どの表を何度読むかが分かります。', 'ROW_NUMBER() OVER (PARTITION BY ... ORDER BY ... DESC) で、1回読むだけで順番を付けられます。'],
        talk: ['npc:operations', '運用担当', '去年は気にならなかったのに、記録が増えるほど遅くなっています。'],
        others: [`SELECT t.${group}, t.recorded_at, t.${value} FROM ${table} t JOIN (SELECT MAX(recorded_at || printf('%010d', id)) AS last, CAST(substr(MAX(recorded_at || printf('%010d', id)), -10) AS INTEGER) AS id FROM ${table} GROUP BY ${group}) m ON m.id = t.id ORDER BY t.${group}`],
        wrong: [slow, `SELECT ${group}, MAX(recorded_at) AS recorded_at, ${value} FROM ${table} GROUP BY ${group} ORDER BY ${group}`, answer.replace(', id DESC', '')],
      };
    },
  },
  {
    key: 'X-DB-20', title: '索引の見直し', topic: '索引',
    themes: [['tickets', 'assignee_id', 'state', 'due_on'], ['bookings', 'hotel_id', 'plan', 'stay_on'], ['parcels', 'office_id', 'status', 'arrives_on']],
    build({ r, theme: [table, owner, state, day] }) {
      const size = r.int(20, 30) * 100;
      const setup = `CREATE TABLE ${table} (id INTEGER PRIMARY KEY, ${owner} INTEGER NOT NULL, ${state} TEXT NOT NULL, ${day} TEXT NOT NULL, serial TEXT NOT NULL, note TEXT NOT NULL);
INSERT INTO ${table} WITH RECURSIVE n (x) AS (SELECT 1 UNION ALL SELECT x + 1 FROM n WHERE x < ${size}) SELECT x, x % 40, CASE x % 3 WHEN 0 THEN 'open' WHEN 1 THEN 'hold' ELSE 'closed' END, date('2026-01-01', '+' || (x * 7 % 365) || ' days'), 'S' || printf('%06d', x), 'memo ' || x FROM n;
CREATE INDEX idx_${table}_owner ON ${table} (${owner}); CREATE INDEX idx_${table}_state ON ${table} (${state}); CREATE INDEX idx_${table}_note ON ${table} (note);`;
      const answer = `DROP INDEX idx_${table}_owner; DROP INDEX idx_${table}_state; DROP INDEX idx_${table}_note;
CREATE INDEX idx_${table}_list ON ${table} (${owner}, ${state}, ${day}); CREATE UNIQUE INDEX idx_${table}_serial ON ${table} (serial);`;
      const [a, b] = [r.int(1, 39), r.int(100, 999)];
      const list = `SELECT id, ${day}, note FROM ${table} WHERE ${owner} = ${a} AND ${state} = 'open' ORDER BY ${day} LIMIT 20`;
      const find = `SELECT * FROM ${table} WHERE serial = 'S${pad(b, 6)}'`;
      return {
        answer, setup,
        cases: [
          { id: 'list', visible: true, setup, checks: [UNCHANGED, { type: 'plan', sql: list, feedback: fb('一覧の画面', '全件を読むか、並べ替えの作業が残っています。', `索引だけで絞り込みと ${day} の順がそろう`, `= で絞る列を先に、並べ替える列を最後にした、1つの索引にします。`) }] },
          { id: 'find', visible: true, setup, checks: [{ type: 'plan', sql: find, feedback: fb('番号での検索', '全件を読んでいます。', 'serial の索引を使う', 'serial だけの索引を作ります。') }, { type: 'indexes', maxPerTable: 2, feedback: fb('索引の数', '使われない索引か、ほかの索引で代用できる索引が残っています。', '2つの画面に必要な、2つの索引だけ', '索引は、追加や更新のたびに書き直されます。要らないものは DROP INDEX で消します。') }] },
          { id: 'unique', visible: false, setup, checks: [{ type: 'probes', feedback: fb('serial の重複', '同じ serial を2回登録できてしまいます。', 'serial は重ならない', 'CREATE UNIQUE INDEX なら、検索を速くしながら重複も防げます。'), probes: [probe('same', `INSERT INTO ${table} VALUES (${size + 1}, 1, 'open', '2026-01-01', 'S000001', '')`, 'UNIQUE_VIOLATION'), probe('new', `INSERT INTO ${table} VALUES (${size + 1}, 1, 'open', '2026-01-01', 'X', '')`, 'OK')] }] },
          { id: 'other-values', visible: false, setup, checks: [{ type: 'plan', sql: list.replace(`= ${a}`, '= 7').replace("'open'", "'hold'"), feedback: fb('一覧の画面', 'ほかの担当や状態では、索引が使われません。', 'どの値でも同じ索引で検索できる', `WHERE 付きの索引（部分索引）は、ほかの状態では使えません。`) }] },
        ],
        brief: [`${table} の索引を見直してください。追加の処理が遅く、一覧も速くありません。`, '', 'よく使う検索は、次の2つです。', `A: ${list.replace(`= ${a}`, '= ?').replace("'open'", '?')}`, `B: ${find.replace(/'S\d+'/, '?')}`, '', '・A も B も、全件を読まず、並べ替えの作業もしないようにします。', `・serial は重ならない決まりです。DB でも守るようにします。`, `・索引は2つまでにします（今は idx_${table}_owner、idx_${table}_state、idx_${table}_note があります）。`, '・データは変えません。'],
        starter: `CREATE INDEX idx_${table}_day ON ${table} (${day});`,
        guidance: ['EXPLAIN QUERY PLAN の SCAN は全件を読むこと、TEMP B-TREE は並べ替えの作業を表します。', `索引は、電話帳のように左の列から順に並んでいます。${owner}、${state} で絞ると、残りは次の列の順に並びます。`, '(a, b, c) の索引があれば、(a) だけの索引はたいてい要りません。'],
        talk: ['npc:senior-dbe', '先輩エンジニア', '索引は、足すより先に「誰が使っているか」を調べるといいよ。'],
        others: [answer.replace(`(${owner}, ${state}, ${day})`, `(${state}, ${owner}, ${day}, note)`)],
        wrong: [answer.replace(`(${owner}, ${state}, ${day})`, `(${day}, ${owner}, ${state})`), answer.replace('UNIQUE ', ''), answer.replace(`DROP INDEX idx_${table}_note;`, ''), answer.replace(`(${owner}, ${state}, ${day})`, `(${owner}, ${day}) WHERE ${state} = 'open'`)],
      };
    },
  },
  {
    key: 'X-DB-21', title: '途中で止めない在庫の移動', topic: '取引',
    themes: [['stocks', 'warehouse', '倉庫', '在庫'], ['points', 'account', '口座', 'ポイント'], ['budgets', 'department', '部署', '予算']],
    build({ r, theme: [table, place, label, valueLabel] }) {
      const amount = r.int(3, 9) * 10;
      const number = r.int(100, 900);
      const data = kind => `CREATE TABLE ${table} (${place} TEXT PRIMARY KEY NOT NULL, amount INTEGER NOT NULL CHECK (amount >= 0));\nCREATE TABLE transfers (no INTEGER PRIMARY KEY, from_${place} TEXT NOT NULL, to_${place} TEXT NOT NULL, amount INTEGER NOT NULL);\n${insert(table, [['東', { sample: amount + 50, edge: amount - 1, other: amount }[kind]], ['西', r.int(0, 50)], ['南', 500]])}\n${insert('transfers', [[1, '南', '東', 5]])}`;
      const has = `EXISTS (SELECT 1 FROM transfers WHERE no = ${number})`;
      const answer = `BEGIN;
INSERT INTO transfers SELECT ${number}, '東', '西', ${amount} FROM ${table} WHERE ${place} = '東' AND amount >= ${amount};
UPDATE ${table} SET amount = amount - ${amount} WHERE ${place} = '東' AND ${has};
UPDATE ${table} SET amount = amount + ${amount} WHERE ${place} = '西' AND ${has};
SELECT * FROM ${table};
COMMIT;`;
      return {
        ...change({ data, answer, checks: setup => [
          sameState(setup, answer, fb(`${table} と transfers`, '移動した後の内容が一致しません。', '足りるときは、両方の数と記録がそろって変わる。足りないときは、どれも変わらない', '片方だけが変わると、合計が合わなくなります。足りないときも確かめてください。')),
          { type: 'careful_change', table, feedback: fb('取引の進め方', `2つの${label}の更新が1つの取引になっていないか、確定の前に結果を見ていません。`, 'BEGIN から COMMIT までの中で更新し、最後に SELECT で確かめてから確定する', '更新の途中で止まっても、取引の中なら元に戻ります。') }] }),
        brief: [`東の${label}から西の${label}へ、${valueLabel}を ${amount} 移してください。`, '', `・transfers に、no ${number}、from_${place} 東、to_${place} 西、amount ${amount} の記録を1件残します。`, `・東の${valueLabel}が足りないときは、エラーにせず、${table} も transfers も変えないまま終えます。`, '・全体を1つの取引にし、確定の前に SELECT で結果を確かめます。'],
        starter: `UPDATE ${table} SET amount = amount - ${amount} WHERE ${place} = '東';\nUPDATE ${table} SET amount = amount + ${amount} WHERE ${place} = '西';\nINSERT INTO transfers VALUES (${number}, '東', '西', ${amount});`,
        guidance: ['BEGIN と COMMIT で囲むと、途中で失敗したときに全部を取り消せます。', '「足りるときだけ」を、3つの文で別々に判定すると、1つめの更新で結果が変わることがあります。', '先に、足りるときだけ記録を1件入れ（INSERT ... SELECT ... WHERE）、あとの2つは「記録があるなら」で更新する方法があります。'],
        talk: ['npc:operations', '運用担当', '先月、片方だけ減って、合計が合わなくなったことがありました。'],
        others: [`BEGIN; UPDATE ${table} SET amount = amount + CASE ${place} WHEN '東' THEN -${amount} ELSE ${amount} END WHERE ${place} IN ('東', '西') AND (SELECT amount FROM ${table} WHERE ${place} = '東') >= ${amount}; INSERT INTO transfers SELECT ${number}, '東', '西', ${amount} WHERE changes() = 2; SELECT * FROM ${table}; COMMIT;`],
        wrong: [answer.replace(`amount >= ${amount}`, `amount > ${amount}`), answer.replace(/^BEGIN;|COMMIT;$/gm, ''), answer.replace(` AND amount >= ${amount}`, ''), answer.replace(`SELECT * FROM ${table};\n`, '')],
      };
    },
  },
  {
    key: 'X-DB-23', title: '3つの処理が待ち合う障害の解消', topic: 'ロック', simulated: true,
    themes: [['accounts', 'balance', '口座', '送金'], ['stores', 'stock', '店舗', '在庫の移動'], ['plans', 'seats', '便', '座席の振り替え']],
    build({ r, theme: [table, value, label, moveLabel] }) {
      const amounts = r.list(3, () => r.int(1, 9) * 10);
      const [x, y, z] = r.sample(range(1, 9), 3).sort((p, q) => p - q);
      const routes = [[x, y], [y, z], [z, x]];
      const add = (id, amount) => `UPDATE ${table} SET ${value} = ${value} ${amount < 0 ? '-' : '+'} ${Math.abs(amount)} WHERE id = ${id};`;
      const names = ['a', 'b', 'c'];
      const write = sort => Object.fromEntries(names.map((name, i) => { const [from, to] = routes[i]; const pair = [[from, -amounts[i]], [to, amounts[i]]]; if (sort) pair.sort(([p], [q]) => p - q); return [name, `BEGIN;\n${pair.map(item => add(...item)).join('\n')}\nCOMMIT;`]; }));
      const answer = write(true);
      const starter = write(false);
      const setup = (...start) => `CREATE TABLE ${table} (id INTEGER PRIMARY KEY, ${value} INTEGER NOT NULL CHECK (${value} >= 0));\n${insert(table, [[x, start[0]], [y, start[1]], [z, start[2]]])}`;
      const one = (id, visible, order, start) => ({
        id, visible, sessions: names, order, setup: setup(...start), invariant: { sql: `SELECT sum(${value}) AS total FROM ${table}`, columns: ['total'], rows: [[start[0] + start[1] + start[2]]] },
        feedback: { deadlock: fb('ロックの順', '3つの処理が、輪のように待ち合う順が残っています。', `どの処理も、同じ順（たとえば id の小さい順）で${label}をロックする`, '2つの処理だけを見ると問題がなくても、3つめが輪を閉じることがあります。'), invariant: fb('取引の区切り', '途中で確定していて、合計が合わない時間があります。', '減らす更新と増やす更新が、1つの取引の中にある', 'BEGIN と COMMIT は、処理ごとに1組だけにします。') },
        checks: [sameState(setup(...start), names.map(name => answer[name]).join('\n'), fb(`${label}の数`, `${moveLabel}の後の数が一致しません。`, '金額と、減らす・増やす相手は元のまま', '変えるのは順番だけです。決まった数を直接入れると、ほかの処理の結果を消してしまいます。'))],
      });
      return {
        answer, setup: setup(900, 900, 900), sessions: names,
        cases: [one('first', true, names, [900, 900, 900]), one('reverse', false, ['c', 'b', 'a'], [900, 900, 900]), one('other', false, ['b', 'a', 'c'], [200, 300, 100])],
        brief: [`3つの${moveLabel}が同時に動くと、ときどき失敗します。どの順で進んでも待ち合いにならないように、書き直してください。`, '', ...routes.map(([from, to], i) => `・処理 ${names[i]}: ${label}${from}から${label}${to}へ ${amounts[i]}`), '', '・数と相手は変えません。処理ごとに1つの取引のままにします。', '・使える文は BEGIN、UPDATE、SELECT ... FOR UPDATE、SELECT、COMMIT です。', '※ 行ロックの順だけを調べる模擬です。本物の同時実行ではありません。'],
        starter,
        guidance: ['それぞれの処理が、どの行を先にロックするかを書き出してみましょう。', `a は ${x} を持って ${y} を待ち、b は ${y} を持って ${z} を待ち、c は ${z} を持って ${x} を待つと、輪になります。`, '全部の処理が id の小さい順に更新すれば、輪はできません。'],
        talk: ['npc:senior-dbe', '先輩エンジニア', '2つずつ見ると問題なさそうに見えるのが、この障害のやっかいなところだね。'],
        others: [Object.fromEntries(names.map((name, i) => [name, starter[name].replace('BEGIN;', `BEGIN;\nSELECT * FROM ${table} WHERE id IN (${routes[i].join(', ')}) ORDER BY id FOR UPDATE;`)]))],
        wrong: [starter, { ...answer, c: starter.c.replace('BEGIN;\n', '').replace('\nCOMMIT;', '') }, { ...answer, a: answer.a.replace(String(amounts[0]), String(amounts[0] + 1)) }, { ...answer, b: '' }],
      };
    },
  },
  {
    key: 'X-DB-24', title: '見せてよい列だけの公開', topic: '権限',
    themes: [['employees', 'employee_directory', '社員', 'salary', 'department'], ['patients', 'patient_schedule', '患者', 'diagnosis', 'clinic'], ['applicants', 'applicant_list', '応募者', 'evaluation', 'position']],
    build({ r, theme: [table, view, label, secret, group] }) {
      const data = kind => `CREATE TABLE ${table} (id INTEGER PRIMARY KEY, name TEXT NOT NULL, ${group} TEXT, phone TEXT, ${secret} TEXT, hidden INTEGER NOT NULL DEFAULT 0);\n${insert(table, kind === 'edge' ? [[1, 'x', null, null, 's', 0], [2, 'y', 'A', '12', 's', 0], [3, 'z', 'A', '0761234567', null, 1]]
        : r.list(kind === 'sample' ? 5 : 12, i => [i + 1, PEOPLE[i], r.pick(['第1', '第2']), `0766${r.int(100000, 999999)}`, `秘密${i}`, r.chance(1, 4) ? 1 : 0]))}`;
      const answer = `CREATE VIEW ${view} AS SELECT id, name, COALESCE(${group}, '未定') AS ${group}, CASE WHEN length(phone) >= 4 THEN '***' || substr(phone, -4) END AS phone FROM ${table} WHERE hidden = 0;`;
      const later = `INSERT INTO ${table} VALUES (500, '追加', '第9', '0101112222', 'x', 0); UPDATE ${table} SET hidden = 1 WHERE id = 1;`;
      return {
        ...change({ data, answer, checks: setup => [UNCHANGED,
          sameRows(setup, answer, `SELECT * FROM ${view}`, fb(view, '見える内容が決まりと違います。', `列は id、name、${group}、phone だけ。電話番号は「***」と下4桁、hidden が 1 の人は出ない`, `SELECT * で作ると、${secret} まで見えてしまいます。4桁より短い番号や空の番号は、NULL にします。`)),
          sameRows(setup, answer, `${later} SELECT * FROM ${view}`, fb(view, `後から${label}が増えたり、非公開になったりしても、内容が変わりません。`, `いつも今の ${table} の内容が見える`, '表に写すのではなく、CREATE VIEW で作ります。')),
          { type: 'state', sql: `SELECT type FROM sqlite_schema WHERE name = '${view}'`, columns: ['type'], rows: [['view']], options: {}, feedback: fb(view, '表として作られています。', 'VIEW になっている', '写した表は、元が変わっても古いままです。') }] }),
        brief: [`ほかの部署に${label}の一覧を見せることになりました。見せてよい情報だけの VIEW ${view} を作ってください。`, '', `・列は id、name、${group}、phone の4つ。${secret} は、絶対に見せません。`, `・${group} が空なら「未定」とします。`, '・phone は「***」の後に下4桁だけを付けます。4桁より短いか空なら NULL にします。', '・hidden が 1 の人は出しません。', '※ SQLite には利用者ごとの権限がありません。本番の PostgreSQL では、この VIEW だけに GRANT SELECT を付け、元の表の権限は外します。'],
        starter: `CREATE VIEW ${view} AS\nSELECT *\nFROM ${table};`,
        guidance: ['見せる列を、1つずつ名前で書きます。* だと、後から増えた列まで見えてしまいます。', "substr(phone, -4) は、後ろから4文字です。|| で文字をつなげられます。", 'VIEW は、見るたびに元の表から作られるので、データの写しは増えません。'],
        talk: ['npc:security', '情報管理の担当', '必要のない情報は「見ないでください」ではなく、見えないようにするのが基本です。'],
        others: [`CREATE VIEW ${view} (id, name, ${group}, phone) AS SELECT id, name, IFNULL(${group}, '未定'), IIF(length(phone) < 4, NULL, '***' || substr(phone, length(phone) - 3)) FROM ${table} WHERE NOT hidden;`],
        wrong: [answer.replace(' AS phone', ` AS phone, ${secret}`), answer.replace(' WHERE hidden = 0', ''), answer.replace('VIEW', 'TABLE'), answer.replace('CASE WHEN length(phone) >= 4 THEN ', '').replace(' END AS phone', ' AS phone')],
      };
    },
  },
  {
    key: 'X-DB-25', title: '控えを取ってからの古いデータの整理', topic: 'バックアップ',
    themes: [['access_logs', 'path', 'アクセス記録'], ['messages', 'body', '通知の記録'], ['receipts', 'memo', '受付の記録']],
    build({ r, theme: [table, column, label] }) {
      const day = dayOf(r.int(120, 300));
      const backup = `${table}_backup`;
      const data = kind => `CREATE TABLE ${table} (id INTEGER PRIMARY KEY, created_on TEXT NOT NULL, ${column} TEXT, keep INTEGER NOT NULL DEFAULT 0);\nCREATE TABLE cleanup_log (id INTEGER PRIMARY KEY, table_name TEXT NOT NULL, copied INTEGER NOT NULL, deleted INTEGER NOT NULL);\n${insert(table, kind === 'edge' ? [[1, day, 'x', 0], [2, '2020-01-01', null, 1], [3, '2020-01-01', null, 0]] : r.list(kind === 'sample' ? 10 : 25, i => [i + 1, dayOf(r.int(1, 365)), `${label}${i}`, r.chance(1, 5) ? 1 : 0]).concat([[90, '2026-01-01', '最古', 0]]))}`;
      const where = `created_on < '${day}' AND keep = 0`;
      const answer = `BEGIN;
CREATE TABLE ${backup} AS SELECT * FROM ${table} WHERE ${where};
DELETE FROM ${table} WHERE id IN (SELECT id FROM ${backup});
INSERT INTO cleanup_log (table_name, copied, deleted) SELECT '${table}', count(*), changes() FROM ${backup};
SELECT count(*) FROM ${table};
COMMIT;`;
      return {
        ...change({ data, answer, checks: setup => [
          sameRows(setup, answer, `SELECT id, created_on, ${column}, keep FROM ${backup}`, fb(backup, '控えの内容が、消す行と一致しません。', '消す行のすべての列が、そのまま入っている', '先に控えを作り、同じ条件で消します。消した後に控えを作ると、空になります。')),
          sameState(setup, answer, fb(table, '残った行が一致しません。', `${day} より前で、keep が 0 の行だけが消えている`, `${day} の当日の行と、keep が 1 の行は残します。`), { ignore: [backup, 'cleanup_log'] }),
          sameRows(setup, answer, 'SELECT table_name, copied, deleted FROM cleanup_log', fb('cleanup_log', '作業の記録が一致しません。', '控えた件数と、消した件数が1行で残っている', '控えた件数は控えの表を数えます。消した件数は changes() でも分かります。')),
          { type: 'careful_change', table, feedback: fb('作業の進め方', '取引の外で消しているか、確定の前に結果を確かめていません。', 'BEGIN の後で控えと削除を行い、SELECT で確かめてから COMMIT する', '件数が違っていたら ROLLBACK で戻せるようにします。') }] }),
        brief: [`${label}が増えすぎたので、${day} より前の行を ${table} から消します。先に控えを取ってください。`, '', '・keep が 1 の行は、古くても消しません。', `・消す行を、すべての列ごと、新しい表 ${backup} に控えます。`, `・cleanup_log に、table_name '${table}'、copied（控えた件数）、deleted（消した件数）を1行残します。`, '・控えから記録までを1つの取引にし、確定の前に SELECT で確かめます。'],
        starter: `DELETE FROM ${table}\nWHERE created_on < '${day}';`,
        guidance: ['CREATE TABLE ... AS SELECT で、検索の結果をそのまま表にできます（主キーや制約は写りません）。', '消す条件を2回書くと、食い違うことがあります。控えに入った id で消すと、必ず一致します。', 'changes() は、直前の INSERT・UPDATE・DELETE で変わった行数です（SQLite の関数です）。'],
        talk: ['npc:operations', '運用担当', '前に条件を間違えて消してしまったことがあって。戻せるようにしておきたいんです。'],
        others: [`BEGIN; CREATE TABLE ${backup} (id INTEGER PRIMARY KEY, created_on TEXT, ${column} TEXT, keep INTEGER); INSERT INTO ${backup} SELECT * FROM ${table} WHERE ${where}; INSERT INTO cleanup_log (table_name, copied, deleted) VALUES ('${table}', (SELECT count(*) FROM ${backup}), (SELECT count(*) FROM ${table} WHERE ${where})); DELETE FROM ${table} WHERE ${where}; SELECT * FROM ${table}; COMMIT`],
        wrong: [answer.replaceAll('created_on <', 'created_on <='), answer.replace(' AND keep = 0', ''), answer.replace('SELECT * FROM', 'SELECT id, created_on, NULL AS ' + column + ', keep FROM'), answer.replace('BEGIN;', '').replace('COMMIT;', '')],
      };
    },
  },
  {
    key: 'X-DB-26', title: '誤った一括更新からの復旧', topic: '復旧',
    themes: [['products', 'price', 'category', '商品', '価格'], ['members', 'rank', 'branch', '会員', '等級'], ['rooms', 'fee', 'floor', '部屋', '料金']],
    build({ r, theme: [table, value, group, label, valueLabel] }) {
      const hour = r.int(13, 16);
      const wrongAt = `2026-12-10 ${hour}:${pad(r.int(10, 50))}:00`;
      const data = kind => {
        const ids = range(1, kind === 'edge' ? 5 : kind === 'sample' ? 7 : 15);
        const before = ids.map(id => [id, `${label}${id}`, r.pick(['A', 'B']), id === 1 ? 0 : r.int(2, 40) * 10, '2026-12-09 10:00:00']);
        if (kind === 'edge') { before.forEach(row => { row[2] = 'A'; }); before[3][2] = 'B'; }
        const now = before.map(row => row[2] === 'A' ? [row[0], row[1], row[2], 0, wrongAt] : [...row]);
        const edits = kind === 'edge' ? [[2, 777, '2026-12-10 18:00:00'], [3, 0, '2026-12-10 18:30:00'], [4, 0, '2026-12-10 09:00:00']] : [[2, 5550, '2026-12-10 18:00:00'], [ids.at(-1), 6660, '2026-12-10 08:00:00']];
        for (const [id, changed, at] of edits) { const row = now[id - 1]; if (at > wrongAt || row[4] !== wrongAt) { row[3] = changed; row[4] = at; } }
        return `CREATE TABLE ${table} (id INTEGER PRIMARY KEY, name TEXT NOT NULL, ${group} TEXT NOT NULL, ${value} INTEGER NOT NULL, updated_at TEXT NOT NULL);\nCREATE TABLE ${table}_backup (id INTEGER PRIMARY KEY, name TEXT NOT NULL, ${group} TEXT NOT NULL, ${value} INTEGER NOT NULL, updated_at TEXT NOT NULL);\n${insert(`${table}_backup`, before)}\n${insert(table, [...now, [50, '新しい' + label, 'A', 980, '2026-12-10 19:00:00']])}`;
      };
      const answer = `BEGIN;
UPDATE ${table} SET ${value} = (SELECT b.${value} FROM ${table}_backup b WHERE b.id = ${table}.id), updated_at = (SELECT b.updated_at FROM ${table}_backup b WHERE b.id = ${table}.id) WHERE updated_at = '${wrongAt}';
SELECT * FROM ${table};
COMMIT;`;
      return {
        ...change({ data, answer, checks: setup => [
          sameState(setup, answer, fb(table, '復旧した後の内容が一致しません。', '誤った更新を受けたままの行だけが控えの値に戻り、ほかの行はそのまま', `${valueLabel}が 0 の行がすべて被害とは限りません。${wrongAt} の後に正しく直された行と、新しく登録された行は残します。`)),
          { type: 'careful_change', table, feedback: fb('作業の進め方', '取引の外で直しているか、確定の前に結果を確かめていません。', 'BEGIN の後で直し、SELECT で確かめてから COMMIT する', '復旧の作業でもう一度間違えると、被害が広がります。') }] }),
        brief: [`2026年12月10日の ${wrongAt.slice(11, 16)} に、誤って ${group} が A の${label}すべての ${value} が 0 になりました。控えから戻してください。`, '', `・${table}_backup は、前日の夜の控えです。`, `・誤った更新は、updated_at が '${wrongAt}' になっています。`, `・被害の行の ${value} と updated_at を、控えの値に戻します。`, '・被害の後に、担当者が手で直した行や、新しく登録した行があります。それらは変えません。', '・1つの取引にし、確定の前に SELECT で確かめます。'],
        starter: `DELETE FROM ${table};\nINSERT INTO ${table} SELECT * FROM ${table}_backup;`,
        guidance: ['全部を控えに戻すと、被害の後の正しい変更まで消えます。', '被害の行を見分ける手がかり（ここでは updated_at）で絞ります。', `先に SELECT で、被害の行と控えを並べて見ると安心です。UPDATE の SET の中で、控えから値を引けます。`],
        talk: ['npc:operations', '運用担当', '夕方に、急ぎの分だけ手で直してしまいました。その分は今の値が正しいです。'],
        others: [`BEGIN; UPDATE ${table} SET ${value} = b.${value}, updated_at = b.updated_at FROM ${table}_backup b WHERE b.id = ${table}.id AND ${table}.updated_at = '${wrongAt}' AND ${table}.${value} = 0; SELECT count(*) FROM ${table}; COMMIT`],
        wrong: [answer.replace(`updated_at = '${wrongAt}'`, `${value} = 0`), answer.replace(`WHERE updated_at = '${wrongAt}'`, `WHERE ${group} = 'A' AND id IN (SELECT id FROM ${table}_backup)`), answer.replace(/, updated_at = \(SELECT[^)]*\)/, ''), `BEGIN; DELETE FROM ${table}; INSERT INTO ${table} SELECT * FROM ${table}_backup; SELECT * FROM ${table}; COMMIT`],
      };
    },
  },
  {
    key: 'X-DB-27', title: '二重に登録された顧客の統合', topic: 'データ品質',
    themes: [['customers', 'orders', '顧客', '注文', 'phone'], ['suppliers', 'contracts', '仕入先', '契約', 'address'], ['guests', 'stays', '宿泊客', '宿泊', 'city']],
    build({ r, theme: [table, child, label, childLabel, extra] }) {
      const key = `${table.slice(0, -1)}_id`;
      const data = kind => {
        const rows = kind === 'edge' ? [[3, 'c', ' A@x.test', null], [1, 'a', 'a@x.test', null], [2, 'b', 'b@x.test', 'B'], [7, 'g', 'a@x.test ', 'seven'], [9, 'i', 'A@X.test', 'nine'], [4, 'd', null, 'd'], [5, 'e', null, null]]
          : range(1, kind === 'sample' ? 7 : 16).map(id => { const n = r.int(1, kind === 'sample' ? 4 : 8); return [id, PEOPLE[n], r.chance(1, 3) ? `User${n}@example.test` : `user${n}@example.test`, r.chance(1, 2) ? `${extra}-${id}` : null]; });
        const ids = rows.map(row => row[0]);
        return `CREATE TABLE ${table} (id INTEGER PRIMARY KEY, name TEXT NOT NULL, email TEXT, ${extra} TEXT);\nCREATE TABLE ${child} (id INTEGER PRIMARY KEY, ${key} INTEGER NOT NULL REFERENCES ${table} (id), amount INTEGER NOT NULL);\n${insert(table, rows)}\n${insert(child, [...ids, ...ids.slice(0, 3)].map((id, i) => [i + 1, id, r.int(1, 50) * 100]))}`;
      };
      const answer = `BEGIN;
CREATE TABLE merge_work AS SELECT id, MIN(id) OVER (PARTITION BY COALESCE(lower(trim(email)), 'none-' || id)) AS keep_id FROM ${table};
UPDATE ${table} SET ${extra} = COALESCE(${extra}, (SELECT d.${extra} FROM ${table} d JOIN merge_work m ON m.id = d.id WHERE m.keep_id = ${table}.id AND d.${extra} IS NOT NULL ORDER BY d.id LIMIT 1)) WHERE id IN (SELECT keep_id FROM merge_work);
UPDATE ${child} SET ${key} = (SELECT keep_id FROM merge_work m WHERE m.id = ${child}.${key});
DELETE FROM ${table} WHERE id IN (SELECT id FROM merge_work WHERE id <> keep_id);
DROP TABLE merge_work;
SELECT * FROM ${table};
COMMIT;`;
      return {
        ...change({ data, answer, checks: setup => [
          sameRows(setup, answer, `SELECT id, ${key}, amount FROM ${child}`, fb(child, `${childLabel}の付け替え先が一致しません。`, `すべての${childLabel}が残り、統合した後の${label}に付いている`, `${label}を消す前に、${childLabel}の ${key} を残す番号に変えます。`)),
          sameState(setup, answer, fb(table, `統合した後の${label}が一致しません。`, `同じメールアドレスの中で、いちばん小さい id だけが残る。メールが空の人は統合しない`, `残す行の ${extra} が空なら、統合する行のうち、id が小さい順で最初の空でない値を引き継ぎます。name と email は変えません。`))] }),
        brief: [`同じ${label}が何度も登録されています。メールアドレスが同じ${label}を1人にまとめてください。`, '', '・メールアドレスは、前後の空白と、大文字・小文字の違いを無視して比べます。', `・id がいちばん小さい行を残し、ほかの行の${childLabel}を付け替えてから、ほかの行を消します。`, `・残す行の ${extra} が空（NULL）なら、消す行の ${extra} のうち、id が小さい順で最初の空でない値を入れます。残す行の、ほかの列は変えません。`, '・メールアドレスが空の人は、同じ人か分からないので、まとめません。', '・途中で使った表は、最後に消してください。'],
        starter: `DELETE FROM ${table}\nWHERE id NOT IN (\n  SELECT MIN(id) FROM ${table} GROUP BY email\n);`,
        guidance: ['先に「今の id」と「残す id」の対応表を作ると、3つの手順で同じ対応を使えます。', '外部キーがあるので、先に消そうとすると断られます。付け替えが先です。', 'NULL どうしは、GROUP BY や PARTITION BY では同じ組になります。まとめない決まりなので、別に扱います。'],
        talk: ['npc:support', '問い合わせ担当', `お客様から「履歴が半分しか見えない」と言われるんです。同じ人が2人いるみたいで。`],
        others: [`BEGIN; CREATE TABLE pairs AS SELECT a.id AS old_id, (SELECT MIN(b.id) FROM ${table} b WHERE lower(trim(b.email)) = lower(trim(a.email))) AS new_id FROM ${table} a WHERE a.email IS NOT NULL; UPDATE ${child} SET ${key} = new_id FROM pairs WHERE old_id = ${key}; UPDATE ${table} SET ${extra} = (SELECT d.${extra} FROM ${table} d, pairs WHERE d.id = old_id AND new_id = ${table}.id AND d.${extra} IS NOT NULL ORDER BY d.id) WHERE ${extra} IS NULL AND id IN (SELECT new_id FROM pairs); DELETE FROM ${table} WHERE id IN (SELECT old_id FROM pairs WHERE old_id > new_id); DROP TABLE pairs; COMMIT`],
        wrong: [answer.replace("COALESCE(lower(trim(email)), 'none-' || id)", 'lower(trim(email))'), answer.replace('lower(trim(email))', 'email'), answer.replace('ORDER BY d.id', 'ORDER BY d.id DESC'), answer.replace(/UPDATE \w+ SET \w+ = COALESCE[^;]*;/, '')],
      };
    },
  },
  {
    key: 'X-DB-28', title: 'テスト用の匿名データの作成', topic: '個人情報',
    themes: [['customers', '顧客', 'area'], ['residents', '住民', 'town'], ['subscribers', '契約者', 'plan']],
    build({ r, theme: [table, label, group] }) {
      const copy = `${table}_for_test`;
      const data = kind => `CREATE TABLE ${table} (id INTEGER PRIMARY KEY, name TEXT NOT NULL, email TEXT, birthday TEXT, postal_code TEXT, ${group} TEXT NOT NULL);\n${insert(table, kind === 'edge' ? [[7, "O'Brien", null, null, null, 'A'], [12, 'user-7', 'user12@example.test', '1999-12-31', '12', 'B'], [13, 'n', '', '2000-01-01', '9300001', 'B']]
        : r.list(kind === 'sample' ? 5 : 14, i => [i * 3 + 1, PEOPLE[i], `p${i}@mail.test`, `${r.int(1950, 2007)}-${pad(r.int(1, 12))}-${pad(r.int(1, 28))}`, `93${r.int(0, 9)}-${r.int(1000, 9999)}`, r.pick(['甲', '乙'])]))}`;
      const answer = `CREATE TABLE ${copy} (id INTEGER PRIMARY KEY, name TEXT NOT NULL, email TEXT, birth_decade INTEGER, postal_area TEXT, ${group} TEXT NOT NULL);
INSERT INTO ${copy} SELECT id, 'user-' || id, CASE WHEN email IS NOT NULL THEN 'user' || id || '@example.test' END, CAST(substr(birthday, 1, 3) AS INTEGER) * 10, substr(postal_code, 1, 3), ${group} FROM ${table};`;
      return {
        ...change({ data, answer, checks: setup => [UNCHANGED,
          sameRows(setup, answer, `SELECT * FROM ${copy}`, fb(copy, 'テスト用の表が、決まりと一致しません。', `id、name、email、birth_decade、postal_area、${group} の6列だけで、本人の情報が残っていない`, '元の名前、メール、誕生日、番地が1つでも残ると、匿名とは言えません。空の値は空のまま残します。')),
          sameRows(setup, answer, `SELECT count(*) AS rows, count(DISTINCT id) AS ids FROM ${copy}`, fb(copy, '件数が一致しません。', `元の${label}と同じ件数`, '条件で行が減っていないか確かめてください。'))] }),
        brief: [`開発チームが、本物に近いデータで試験をしたいそうです。個人が分からないようにした表 ${copy} を作ってください。`, '', '・id と ' + group + ': 元のまま', "・name: 'user-' の後に id（例: user-7）", "・email: 'user' と id に @example.test を付けた形（例: user7@example.test）。元が NULL なら NULL", '・birth_decade: 生まれた年の、10年ごとの区切り（1987年なら整数の 1980）。元が NULL なら NULL', '・postal_area: 郵便番号の先頭3文字', `・列はこの6つだけです。元の ${table} は変えません。`],
        starter: `CREATE TABLE ${copy} AS\nSELECT id, name, email, birthday AS birth_decade, postal_code AS postal_area, ${group}\nFROM ${table};`,
        guidance: ['名前を消しても、誕生日と郵便番号がそろうと、本人が分かることがあります。だから、おおまかにします。', 'substr(birthday, 1, 3) で年の上3桁が取れます。整数にして10を掛けます。', 'example.test は、実在しないことが決められている名前です。誤って本人にメールが届くことがありません。'],
        talk: ['npc:security', '情報管理の担当', '試験用の環境は、守りが弱いことが多いんです。本物の個人情報は持ち出せません。'],
        others: [`CREATE TABLE ${copy} AS SELECT id, printf('user-%d', id) AS name, 'user' || id || substr('@example.test', 1, CASE WHEN email IS NULL THEN NULL ELSE 99 END) AS email, CAST(strftime('%Y', birthday) AS INTEGER) / 10 * 10 AS birth_decade, substr(postal_code, 1, 3) AS postal_area, ${group} FROM ${table}`],
        wrong: [answer.replace("CASE WHEN email IS NOT NULL THEN 'user' || id || '@example.test' END", "'user' || id || '@example.test'"), answer.replace('CAST(substr(birthday, 1, 3) AS INTEGER) * 10', 'CAST(substr(birthday, 1, 4) AS INTEGER)'), answer.replace("'user-' || id", 'name')],
      };
    },
  },
  {
    key: 'X-DB-29', title: '個人情報の削除依頼への対応', topic: '個人情報',
    themes: [['users', 'orders', '利用者', '注文', 'addresses'], ['members', 'payments', '会員', '支払い', 'devices'], ['guests', 'bookings', '宿泊客', '予約', 'preferences']],
    build({ r, theme: [table, child, label, childLabel, detail] }) {
      const key = `${table.slice(0, -1)}_id`;
      const data = kind => {
        const ids = range(1, kind === 'edge' ? 4 : kind === 'sample' ? 6 : 12);
        const children = kind === 'edge' ? [[1, 1, 'done'], [2, 1, 'open'], [3, 3, 'done']] : ids.flatMap(id => r.list(r.int(0, 2), () => [id, r.pick(['done', 'done', 'open'])])).map((row, i) => [i + 1, ...row]).concat([[98, 1, 'open'], [99, 2, 'done']]);
        const asked = kind === 'edge' ? [1, 2, 3] : [1, 2, ...r.sample(ids.slice(2), 2)].sort((a, b) => a - b);
        return `CREATE TABLE ${table} (id INTEGER PRIMARY KEY, name TEXT NOT NULL, email TEXT UNIQUE, phone TEXT);\nCREATE TABLE ${child} (id INTEGER PRIMARY KEY, ${key} INTEGER NOT NULL REFERENCES ${table} (id), state TEXT NOT NULL);\nCREATE TABLE ${detail} (id INTEGER PRIMARY KEY, ${key} INTEGER NOT NULL REFERENCES ${table} (id), content TEXT NOT NULL);\nCREATE TABLE deletion_requests (id INTEGER PRIMARY KEY, ${key} INTEGER NOT NULL, state TEXT NOT NULL);
${insert(table, ids.map(id => [id, PEOPLE[id], `m${id}@mail.test`, `090${id}`]))}\n${insert(child, children)}\n${insert(detail, ids.flatMap(id => [[id * 2, id, `内容${id}`], [id * 2 + 1, id, `内容${id}b`]]))}\n${insert('deletion_requests', [...asked.map((id, i) => [i + 1, id, 'new']), [80, ids.at(-1), 'withdrawn']])}`;
      };
      const ready = `SELECT d.${key} FROM deletion_requests d WHERE d.state = 'new' AND NOT EXISTS (SELECT 1 FROM ${child} c WHERE c.${key} = d.${key} AND c.state = 'open')`;
      const answer = `BEGIN;
DELETE FROM ${detail} WHERE ${key} IN (${ready});
UPDATE ${table} SET name = '削除済み', email = NULL, phone = NULL WHERE id IN (${ready});
UPDATE deletion_requests SET state = CASE WHEN ${key} IN (${ready}) THEN 'done' ELSE 'waiting' END WHERE state = 'new';
SELECT * FROM ${table};
COMMIT;`;
      return {
        ...change({ data, answer, checks: setup => [
          sameState(setup, answer, fb('削除の範囲', '対応した後のデータが一致しません。', `進行中の${childLabel}がない依頼者だけ、個人情報が消えている。${childLabel}の記録は残り、依頼の状態が正しい`, `取り下げられた依頼（withdrawn）は対象にしません。進行中の${childLabel}がある人は waiting にして、データは変えません。`)),
          { type: 'careful_change', table, feedback: fb('作業の進め方', '取引の外で消しているか、確定の前に結果を確かめていません。', '1つの取引の中で、確かめてから確定する', '個人情報の削除は、途中で止まると「一部だけ残る」ことになります。') }] }),
        brief: [`${label}から、個人情報の削除依頼が届いています（deletion_requests の state が new の行）。対応してください。`, '', `・進行中（state が open）の${childLabel}がない人: ${table} の name を「削除済み」、email と phone を NULL にし、${detail} の行を消して、依頼を done にします。`, `・進行中の${childLabel}がある人: 何も消さず、依頼を waiting にします。`, `・${childLabel}の記録は会計のために残す決まりなので、${table} の行も、${child} の行も消しません。`, '・withdrawn（取り下げ）の依頼は変えません。', '・1つの取引にし、確定の前に SELECT で確かめます。'],
        starter: `DELETE FROM ${table}\nWHERE id IN (SELECT ${key} FROM deletion_requests);`,
        guidance: ['行を消すことと、個人が分からないようにすることは別です。残す決まりの記録につながる行は、中身を置き換えます。', '「進行中がない」は、行が1件もない人も含みます。NOT EXISTS が使えます。', '依頼の状態を先に done にすると、その後の対象を選べなくなります。順番に注意しましょう。'],
        talk: ['npc:legal', '法務担当', '消す義務のある情報と、残す義務のある記録があります。分けて考えてください。'],
        others: [`BEGIN; CREATE TABLE targets AS ${ready}; UPDATE deletion_requests SET state = 'waiting' WHERE state = 'new' AND ${key} NOT IN (SELECT ${key} FROM targets); UPDATE deletion_requests SET state = 'done' WHERE state = 'new'; DELETE FROM ${detail} WHERE ${key} IN (SELECT ${key} FROM targets); UPDATE ${table} SET (name, email, phone) = ('削除済み', NULL, NULL) WHERE id IN (SELECT ${key} FROM targets); DROP TABLE targets; SELECT * FROM ${table}; COMMIT`],
        wrong: [answer.replaceAll(` AND NOT EXISTS (SELECT 1 FROM ${child} c WHERE c.${key} = d.${key} AND c.state = 'open')`, ''), answer.replaceAll("d.state = 'new' AND ", ''), answer.replace(/DELETE FROM \w+ WHERE [^;]*;\n/, ''), answer.replace(', phone = NULL', '')],
      };
    },
  },
  {
    key: 'X-DB-30', title: '変更の履歴を自動で残す', topic: 'データ品質',
    themes: [['products', 'price', '価格'], ['contracts', 'fee', '料金'], ['machines', 'threshold', '警告の基準値']],
    build({ r, theme: [table, value, label] }) {
      const data = kind => `CREATE TABLE ${table} (id INTEGER PRIMARY KEY, name TEXT NOT NULL, ${value} INTEGER);\nCREATE TABLE ${value}_history (id INTEGER PRIMARY KEY, ${table.slice(0, -1)}_id INTEGER NOT NULL, old_${value} INTEGER, new_${value} INTEGER, reason TEXT NOT NULL);\n${insert(table, kind === 'edge' ? [[1, 'a', null], [2, 'b', 0], [3, 'c', 5]] : range(1, 5).map(id => [id, `${label}${id}`, r.int(1, 90) * 10]))}`;
      const history = `${value}_history`;
      const columns = `${table.slice(0, -1)}_id, old_${value}, new_${value}, reason`;
      const answer = `CREATE TRIGGER ${table}_${value}_updated AFTER UPDATE OF ${value} ON ${table} WHEN OLD.${value} IS NOT NEW.${value} BEGIN INSERT INTO ${history} (${columns}) VALUES (NEW.id, OLD.${value}, NEW.${value}, 'update'); END;
CREATE TRIGGER ${table}_deleted AFTER DELETE ON ${table} BEGIN INSERT INTO ${history} (${columns}) VALUES (OLD.id, OLD.${value}, NULL, 'delete'); END;`;
      const work = [`UPDATE ${table} SET ${value} = COALESCE(${value}, 0) + ${r.int(1, 9)} WHERE id IN (1, 3);`, `UPDATE ${table} SET ${value} = ${value}; UPDATE ${table} SET name = name || '改' WHERE id = 2;`, `UPDATE ${table} SET ${value} = NULL WHERE id = 2; DELETE FROM ${table} WHERE id = 3;`];
      const after = work.map(sql => ({ sql, feedback: fb('業務アプリの操作', 'トリガーを足した後、ふだんの更新や削除が失敗するようになりました。', '業務アプリは、これまでどおり動く', 'トリガーの中で使っている列の名前と、NOT NULL の列を確かめてください。') }));
      return {
        ...change({ data, answer, after, checks: setup => [
          sameState(setup, script(answer, after), fb(table, `${table} の内容が、業務アプリの操作の結果と違います。`, 'トリガーは履歴を足すだけで、元の変更を妨げない', `トリガーの中で ${table} を書き換えないでください。`), { ignore: [history] }),
          sameRows(setup, script(answer, after), `SELECT ${columns} FROM ${history}`, fb(history, '残った履歴が一致しません。', `${label}が実際に変わった行ごとに1件。同じ値での更新や、名前だけの変更では残さない。削除も残す`, 'NULL から数値、数値から NULL への変更も残します。NULL を含む比較には IS NOT を使ってください。'))] }),
        brief: [`${label}を誰かが変えても、後から分かるようにしたいです。${history} に履歴を自動で残すトリガーを作ってください。`, '', `・${value} が実際に変わったとき: ${columns.replace(', reason', '')} に、番号、前の値、新しい値を入れ、reason を 'update' にします。1行の変更につき1件です。`, `・同じ値での更新や、name だけの変更では、履歴を残しません。`, '・NULL（未定）から値が入ったとき、値から NULL になったときも、変更です。', `・行が削除されたとき: new_${value} を NULL、reason を 'delete' にして残します。`],
        starter: `CREATE TRIGGER ${table}_changed\nAFTER UPDATE ON ${table}\nBEGIN\n  INSERT INTO ${history} (${columns})\n  VALUES (NEW.id, OLD.${value}, NEW.${value}, 'update');\nEND;`,
        guidance: ['トリガーの中では、変更の前の行が OLD、後の行が NEW です。', 'WHEN を付けると、条件に合うときだけ動きます。', 'OLD.x <> NEW.x は、どちらかが NULL だと真になりません。IS NOT なら、NULL との違いも分かります。'],
        talk: ['npc:auditor', '監査担当', '「いつの間にか変わっていた」をなくしたいです。消された行も追えるようにしてください。'],
        others: [`CREATE TRIGGER t1 BEFORE UPDATE ON ${table} FOR EACH ROW WHEN NOT (OLD.${value} IS NEW.${value}) BEGIN INSERT INTO ${history} (${columns}) SELECT OLD.id, OLD.${value}, NEW.${value}, 'update'; END; CREATE TRIGGER t2 BEFORE DELETE ON ${table} BEGIN INSERT INTO ${history} (${columns}) VALUES (OLD.id, OLD.${value}, NULL, 'delete'); END`],
        wrong: [answer.replace('IS NOT NEW', '<> NEW'), answer.replace(/ WHEN OLD\.\w+ IS NOT NEW\.\w+/, ''), answer.split('\n')[0], answer.replace(`NEW.id, OLD.${value}, NEW.${value}`, `NEW.id, NEW.${value}, OLD.${value}`)],
      };
    },
  },
];
