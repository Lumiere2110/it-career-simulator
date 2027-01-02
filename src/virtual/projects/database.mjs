// DB が中心の長期プロジェクト: 販売 DB の構築、勤怠の移行、顧客管理の改善、大量データの移行。
import { PEOPLE, dayOf, feedback as fb, insert, pad } from '../jobs/kit.mjs';
import { UNCHANGED, change, probe, sameRows } from '../jobs/db/changes.mjs';
import { both } from '../jobs/workspace.mjs';

const range = (from, to) => Array.from({ length: to - from + 1 }, (_, i) => from + i);
const isView = (name, feedback) => ({ type: 'state', sql: `SELECT type FROM sqlite_schema WHERE name = '${name}'`, columns: ['type'], rows: [['view']], options: {}, feedback });
const join = (...parts) => parts.map(part => part.trim().replace(/;?$/, ';')).join('\n');
const shell = (run, rest = {}) => ({ kind: 'probe', run, ...rest });
const MIO = { name: 'mio', uid: 1000, groups: ['sudo'] };

// 1. 商品販売 DB の構築 ------------------------------------------------
const shop = {
  key: 'LP-01', title: '商品販売データベースの構築', links: ['PJ-01'],
  summary: '紙と表計算で管理していた販売の記録を、DB に移す。設計から公開までを通して行う。',
  plan: r => ({ max: r.int(2, 9) * 100, product: r.pick(['文房具', '食器', '園芸用品']), version: `1.${r.int(0, 9)}.0`, search: r.int(3, 20), from: r.int(20, 200), base: r.int(1, 50) }),
  npc: p => [
    { id: 'LP-01-rules', role: 'planner', title: '業務の決まり', data: { rules: [`${p.product}の商品には、重ならない商品コードがある`, `1回の会計で、同じ商品は1行にまとめる。数は 1〜${p.max}`, '名前を聞かないお客様もいる', '商品の値段は変わる。売ったときの値段も残す'] } },
    { id: 'LP-01-screens', role: 'programmer', title: '画面で使う検索', data: { queries: ['商品を選ぶと、その商品が入った会計の一覧が出る', '日付の範囲で、会計を日付の順に出す'] } },
  ],
  steps: [
    {
      key: 'design', title: '表の設計', kind: 'sql', needs: ['LP-01-rules'], gives: 'LP-01-design', role: 'database-engineer', approved: '決まりを DB で守れる設計です。次は、この表に過去の記録を入れてください。',
      build({ p }) {
        const answer = `CREATE TABLE products (product_id INTEGER PRIMARY KEY, code TEXT NOT NULL UNIQUE, name TEXT NOT NULL, price INTEGER NOT NULL CHECK (price >= 0));
CREATE TABLE sales (sale_id INTEGER PRIMARY KEY, sold_on TEXT NOT NULL, customer TEXT);
CREATE TABLE sale_items (sale_id INTEGER NOT NULL REFERENCES sales (sale_id) ON DELETE CASCADE, product_id INTEGER NOT NULL REFERENCES products (product_id), quantity INTEGER NOT NULL CHECK (quantity BETWEEN 1 AND ${p.max}), unit_price INTEGER NOT NULL CHECK (unit_price >= 0), PRIMARY KEY (sale_id, product_id));`;
        const given = "INSERT INTO products (product_id, code, name, price) VALUES (1, 'A-1', '品1', 100), (2, 'A-2', '品2', 0); INSERT INTO sales (sale_id, sold_on, customer) VALUES (1, '2026-04-01', NULL), (2, '2026-04-01', '青木');";
        const item = (sale, product, quantity = 1, price = 100) => `INSERT INTO sale_items (sale_id, product_id, quantity, unit_price) VALUES (${sale}, ${product}, ${quantity}, ${price})`;
        const rule = (id, where, expected, hint, probes) => ({ id, visible: false, checks: [{ type: 'probes', feedback: fb(where, '決まりに合わないデータが登録できてしまいます。', expected, hint), probes: probes.map(([name, sql, code]) => probe(name, sql, code, given)) }] });
        return {
          answer,
          cases: [
            { id: 'valid', visible: true, checks: [{ type: 'probes', feedback: fb('表の形', '正しいデータが登録できません。', '指定した表と列があり、決まりに合うデータは登録できる', '表と列の名前、数の上限、名前のないお客様を確かめてください。'), probes: [probe('items', `${item(1, 1)}; ${item(1, 2, p.max, 0)}; ${item(2, 1)}`, 'OK', given)] }] },
            rule('products', 'products', '商品コードは必須で重ならない。名前は必須。値段は必須で 0 以上', 'UNIQUE・NOT NULL・CHECK を確かめてください。', [['same', "INSERT INTO products VALUES (3, 'A-1', 'x', 1)", 'UNIQUE_VIOLATION'], ['no-code', "INSERT INTO products VALUES (3, NULL, 'x', 1)", 'NOT_NULL_VIOLATION'], ['no-name', "INSERT INTO products VALUES (3, 'x', NULL, 1)", 'NOT_NULL_VIOLATION'], ['minus', "INSERT INTO products VALUES (3, 'x', 'x', -1)", 'CHECK_VIOLATION'], ['no-price', "INSERT INTO products VALUES (3, 'x', 'x', NULL)", 'NOT_NULL_VIOLATION'], ['no-day', 'INSERT INTO sales VALUES (3, NULL, NULL)', 'NOT_NULL_VIOLATION']]),
            rule('items', 'sale_items', `実在する会計と商品だけ。1つの会計に同じ商品は1行。数は 1〜${p.max}、売った値段は 0 以上`, '2列の主キー、外部キー、CHECK、NOT NULL を確かめてください。', [['twice', `${item(1, 1)}; ${item(1, 1, 2)}`, 'UNIQUE_VIOLATION'], ['sale', item(99, 1), 'FOREIGN_KEY_VIOLATION'], ['product', item(1, 99), 'FOREIGN_KEY_VIOLATION'], ['zero', item(1, 1, 0), 'CHECK_VIOLATION'], ['over', item(1, 1, p.max + 1), 'CHECK_VIOLATION'], ['no-quantity', item(1, 1, 'NULL'), 'NOT_NULL_VIOLATION'], ['no-price', item(1, 1, 1, 'NULL'), 'NOT_NULL_VIOLATION'], ['minus', item(1, 1, 1, -1), 'CHECK_VIOLATION'], ['used-product', `${item(1, 1)}; DELETE FROM products WHERE product_id = 1`, 'FOREIGN_KEY_VIOLATION']]),
            { id: 'cancel', visible: false, checks: [{ type: 'state', sql: `${given} ${item(1, 1)}; ${item(2, 1)}; DELETE FROM sales WHERE sale_id = 1; SELECT sale_id FROM sale_items`, columns: ['sale_id'], rows: [[2]], options: {}, feedback: fb('会計の取り消し', '会計を消したときに、明細が残るか、消せません。', 'その会計の明細だけが、一緒に消える', 'sale_id の外部キーに ON DELETE CASCADE を付けます。') }] },
          ],
          setup: '',
          brief: [`${p.product}の店の、販売を記録する DB を作ります。最初の工程は、表の設計です。`, '', '・products: product_id（主キー）、code（必須。重ならない）、name（必須）、price（今の値段。必須、0 以上）', '・sales: sale_id（主キー。会計の番号）、sold_on（日付。必須）、customer（空でもよい）', `・sale_items: sale_id、product_id、quantity（必須、1〜${p.max}）、unit_price（売ったときの値段。必須、0 以上）`, '・1つの会計に、同じ商品は1行だけ。', '・会計を消したら、明細も一緒に消える。売れたことのある商品は消せない。', '', 'この設計は、後の工程（移行・集計・索引・公開）でそのまま使います。'],
          starter: 'CREATE TABLE products (\n  product_id INTEGER PRIMARY KEY\n);',
          guidance: ['商品・会計・明細の3つに分けます。明細は、会計と商品をつなぐ表です。', '明細の主キーは (sale_id, product_id) の組にします。', '今の値段と、売ったときの値段は別のものです。今の値段が変わっても、過去の売上は変わりません。'],
          talk: ['npc:planner', '企画担当', '「業務の決まり」を送りました。値段は年に何度か変わります。'],
          others: [answer.replace(`BETWEEN 1 AND ${p.max}`, `> 0 AND quantity <= ${p.max}`).replace('code TEXT NOT NULL UNIQUE, name', 'code TEXT NOT NULL, name').replace('CHECK (price >= 0))', 'CHECK (price >= 0), UNIQUE (code))')],
          wrong: [answer.replace(' ON DELETE CASCADE', ''), answer.replace(', PRIMARY KEY (sale_id, product_id)', ''), answer.replace(' UNIQUE', ''), answer.replace(' REFERENCES products (product_id)', '')],
        };
      },
    },
    {
      key: 'load', title: '過去の記録の取り込み', kind: 'sql', needs: ['LP-01-design'], gives: 'LP-01-load', role: 'database-engineer', approved: '行のこぼれも重なりもありません。集計に進めます。',
      build({ p, got, r }) {
        const data = kind => {
          const prices = range(1, 5).map(() => r.int(1, 30) * 10);
          const rows = kind === 'edge' ? [[1, 7, '2026/04/01', '', 'B-1', '品', 1, 100], [2, 7, '2026/04/01', '', 'B-1', '品', 2, 100], [3, 9, '2026/05/01', '青木', 'B-1', '新しい名前', 1, 120], [4, 8, '2026/04/30', null, 'B-2', '無料の品', 1, 0]]
            : range(1, kind === 'sample' ? 6 : 14).flatMap(receipt => { const [day, customer] = [dayOf(receipt * 9).replaceAll('-', '/'), r.pick([...PEOPLE.slice(0, 4), ''])]; return r.sample(range(1, 5), r.int(1, 3)).flatMap(n => Array.from({ length: r.int(1, 2) }, () => [receipt, day, customer, `B-${n}`, `${p.product}${n}`, r.int(1, 4), prices[n - 1] + Math.floor(receipt / 4) * 10])); }).map((row, i) => [i + 1, ...row]);
          return join(got['LP-01-design'].sql, 'CREATE TABLE old_sales (line INTEGER PRIMARY KEY, receipt INTEGER NOT NULL, sold_on TEXT NOT NULL, customer TEXT, code TEXT NOT NULL, name TEXT NOT NULL, quantity INTEGER NOT NULL, unit_price INTEGER NOT NULL)', insert('old_sales', rows));
        };
        const answer = `INSERT INTO products (code, name, price) SELECT code, name, unit_price FROM (SELECT *, ROW_NUMBER() OVER (PARTITION BY code ORDER BY sold_on DESC, line DESC) AS recent FROM old_sales) WHERE recent = 1 ORDER BY code;
INSERT INTO sales (sale_id, sold_on, customer) SELECT receipt, replace(MIN(sold_on), '/', '-'), NULLIF(MAX(customer), '') FROM old_sales GROUP BY receipt;
INSERT INTO sale_items (sale_id, product_id, quantity, unit_price) SELECT o.receipt, p.product_id, SUM(o.quantity), MAX(o.unit_price) FROM old_sales o JOIN products p ON p.code = o.code GROUP BY o.receipt, p.product_id;`;
        return {
          ...change({ data, answer, checks: setup => [
            sameRows(setup, answer, 'SELECT code, name, price FROM products', fb('products', '商品の一覧が一致しません。', '商品コードごとに1行。名前と値段は、いちばん新しい記録のもの', '同じ商品でも、時期で名前や値段が違います。日付が同じなら line が大きいほうを使います。')),
            sameRows(setup, answer, 'SELECT sale_id, sold_on, customer FROM sales', fb('sales', '会計の一覧が一致しません。', '会計の番号ごとに1行。日付は 2026-04-01 の形、名前がなければ NULL', '空の文字列と NULL は別のものです。NULLIF を使うと、空の文字列を NULL にできます。')),
            sameRows(setup, answer, 'SELECT i.sale_id, p.code, i.quantity, i.unit_price FROM sale_items i JOIN products p USING (product_id)', fb('sale_items', '明細が一致しません。', '1つの会計の同じ商品は、数を足して1行にする。値段は売ったときのもの', 'JOIN で行が増えていないか、INSERT OR IGNORE で行を捨てていないかを確かめてください。')),
          ] }),
          brief: ['表計算の記録 old_sales を、設計した3つの表に移してください。', '', '・old_sales の receipt が、会計の番号（sale_id）になります。', '・商品の名前と今の値段は、いちばん新しい記録（日付、同じ日なら line が大きいほう）のものにします。', '・日付は「2026/04/01」を「2026-04-01」に直します。お客様の名前が空の文字列なら NULL にします。', '・1つの会計に同じ商品が2行あれば、数を足して1行にします（同じ会計の中では、値段は同じです）。', '・product_id は、自動で付く番号のままで構いません。'],
          starter: 'INSERT INTO products (code, name, price)\nSELECT DISTINCT code, name, unit_price\nFROM old_sales;',
          guidance: ['商品、会計、明細の順に入れます。明細は、先の2つがないと入りません。', '「いちばん新しい1行」は、ROW_NUMBER() で順番を付けて選べます。', '明細の product_id は、code で products と結合して引きます。'],
          talk: ['npc:general-affairs', '総務担当', '同じ会計で同じ商品を、2行に分けて書いてしまった日があります。'],
          others: [`INSERT INTO products (code, name, price) SELECT DISTINCT code, (SELECT name FROM old_sales b WHERE b.code = a.code ORDER BY sold_on DESC, line DESC LIMIT 1), (SELECT unit_price FROM old_sales b WHERE b.code = a.code ORDER BY sold_on DESC, line DESC LIMIT 1) FROM old_sales a; INSERT INTO sales SELECT DISTINCT receipt, replace(sold_on, '/', '-'), CASE WHEN customer = '' THEN NULL ELSE customer END FROM old_sales; INSERT INTO sale_items (sale_id, product_id, quantity, unit_price) SELECT receipt, (SELECT product_id FROM products WHERE products.code = old_sales.code), SUM(quantity), unit_price FROM old_sales GROUP BY receipt, code`],
          wrong: [answer.replace('sold_on DESC, line DESC', 'sold_on, line'), answer.replace("NULLIF(MAX(customer), '')", 'MAX(customer)'), answer.replace('INSERT INTO sale_items', 'INSERT OR IGNORE INTO sale_items').replace('SUM(o.quantity), MAX(o.unit_price)', 'o.quantity, o.unit_price').replace(/ GROUP BY o\.receipt, p\.product_id/, ''), answer.replace("replace(MIN(sold_on), '/', '-')", 'MIN(sold_on)')],
        };
      },
    },
    {
      key: 'report', title: '月ごとの集計', kind: 'sql', needs: ['LP-01-design', 'LP-01-load'], gives: 'LP-01-report', role: 'database-engineer', approved: '値段が変わっても、過去の売上が動きません。画面の担当に渡します。',
      build({ got, r }) {
        const data = kind => join(got['LP-01-design'].sql, 'CREATE TABLE old_sales (line INTEGER PRIMARY KEY, receipt INTEGER NOT NULL, sold_on TEXT NOT NULL, customer TEXT, code TEXT NOT NULL, name TEXT NOT NULL, quantity INTEGER NOT NULL, unit_price INTEGER NOT NULL)',
          insert('old_sales', kind === 'edge' ? [[1, 1, '2026/04/30', 'x', 'B-1', '品', 1, 100], [2, 2, '2026/05/01', 'x', 'B-1', '品', 1, 130]] : range(1, kind === 'sample' ? 8 : 20).map(n => [n, n, dayOf(n * 11).replaceAll('-', '/'), r.pick(PEOPLE), `B-${n % 3 + 1}`, `品${n % 3 + 1}`, r.int(1, 5), 100 + n * 10])), got['LP-01-load'].sql);
        const answer = `CREATE VIEW monthly_sales AS SELECT substr(s.sold_on, 1, 7) AS month, p.code, p.name, SUM(i.quantity) AS quantity, SUM(i.quantity * i.unit_price) AS amount FROM sale_items i JOIN sales s ON s.sale_id = i.sale_id JOIN products p ON p.product_id = i.product_id GROUP BY month, p.product_id;`;
        const later = "UPDATE products SET price = price + 500; INSERT INTO products (product_id, code, name, price) VALUES (900, 'Z-9', '売れていない品', 1); INSERT INTO sales (sale_id, sold_on, customer) VALUES (900, '2027-01-31', NULL); INSERT INTO sale_items (sale_id, product_id, quantity, unit_price) SELECT 900, MIN(product_id), 3, 7 FROM products;";
        return {
          ...change({ data, answer, checks: setup => [UNCHANGED,
            sameRows(setup, answer, 'SELECT * FROM monthly_sales', fb('monthly_sales', '集計の結果が一致しません。', '列は month（2026-04 の形）、code、name、quantity、amount。売れた月と商品だけが出る', '金額は、売ったときの値段（unit_price）×数の合計です。')),
            sameRows(setup, answer, `${later} SELECT * FROM monthly_sales`, fb('monthly_sales', '後から売れた分が入らないか、値段を変えると過去の金額が変わります。', 'いつも最新の記録から作られ、金額は売ったときの値段で計算される', 'products.price は「今の値段」です。')),
            isView('monthly_sales', fb('monthly_sales', '表として作られています。', 'VIEW になっている', 'CREATE VIEW で作ります。'))] }),
          brief: ['画面の担当が使う、月ごと・商品ごとの集計 monthly_sales を VIEW で作ってください。', '', '・列は month（「2026-04」の形）、code、name、quantity（数の合計）、amount（金額の合計）。', '・金額は、売ったときの値段で計算します。', '・1つも売れていない月や商品は出しません。', '', '表には、前の工程であなたが作った SQL で、記録が入っています。'],
          starter: 'CREATE VIEW monthly_sales AS\nSELECT substr(sold_on, 1, 7) AS month\nFROM sales;',
          guidance: ['明細から始めて、会計と商品を結合します。', 'GROUP BY は、月と商品の2つです。', '値段の列は2つあります。どちらが過去の売上に合うかを考えてください。'],
          talk: ['npc:programmer', '画面の担当', 'この列の名前で、画面を作り始めています。'],
          others: [`CREATE VIEW monthly_sales (month, code, name, quantity, amount) AS SELECT strftime('%Y-%m', sold_on), code, name, SUM(quantity), SUM(unit_price * quantity) FROM sales JOIN sale_items USING (sale_id) JOIN products USING (product_id) GROUP BY 1, code`],
          wrong: [answer.replace('i.quantity * i.unit_price', 'i.quantity * p.price'), answer.replace('VIEW', 'TABLE'), answer.replace('GROUP BY month, p.product_id', 'GROUP BY p.product_id')],
        };
      },
    },
    {
      key: 'index', title: '検索のための索引', kind: 'sql', needs: ['LP-01-design', 'LP-01-screens'], gives: 'LP-01-index', role: 'database-engineer', approved: '記録が増えても、画面の検索が遅くなりません。',
      build({ p, got }) {
        const setup = join(got['LP-01-design'].sql, 'INSERT INTO products (product_id, code, name, price) WITH RECURSIVE n (x) AS (SELECT 1 UNION ALL SELECT x + 1 FROM n WHERE x < 50) SELECT x, \'C-\' || x, \'品\' || x, x FROM n', "INSERT INTO sales (sale_id, sold_on, customer) WITH RECURSIVE n (x) AS (SELECT 1 UNION ALL SELECT x + 1 FROM n WHERE x < 1500) SELECT x, date('2026-01-01', '+' || (x * 7 % 360) || ' days'), NULL FROM n", 'INSERT INTO sale_items (sale_id, product_id, quantity, unit_price) SELECT s.sale_id, 1 + (s.sale_id * k.n) % 50, 1, 10 FROM sales s, (SELECT 1 AS n UNION SELECT 7) k WHERE true ON CONFLICT DO NOTHING');
        const answer = 'CREATE INDEX idx_sale_items_product ON sale_items (product_id); CREATE INDEX idx_sales_day ON sales (sold_on);';
        const byProduct = `SELECT sale_id, quantity FROM sale_items WHERE product_id = ${p.search}`;
        const byDay = `SELECT sale_id, sold_on, customer FROM sales WHERE sold_on BETWEEN '${dayOf(p.from)}' AND '${dayOf(p.from + 20)}' ORDER BY sold_on`;
        return {
          answer, setup,
          cases: [
            { id: 'product', visible: true, setup, checks: [UNCHANGED, { type: 'plan', sql: byProduct, feedback: fb('商品からの検索', '明細の全件を読んでいます。', 'product_id の索引で絞り込む', '主キー (sale_id, product_id) の索引は、左の sale_id が決まっていないと使えません。') }] },
            { id: 'day', visible: true, setup, checks: [{ type: 'plan', sql: byDay, feedback: fb('日付の範囲の検索', '会計の全件を読むか、並べ替えの作業をしています。', 'sold_on の索引で、絞り込みと並び順がそろう', 'sold_on の索引を作ります。') }, { type: 'indexes', maxPerTable: 2, feedback: fb('索引の数', '使われない索引があります。', '検索に必要な索引だけ', '索引は、登録のたびに書き直されます。') }] },
          ],
          brief: ['画面の担当から、使う検索が2つ届きました。記録が増えても、全件を読まずに済むようにしてください。', '', `A: ${byProduct.replace(/= \d+/, '= ?')}`, `B: ${byDay.replace(/'[^']+'/g, '?')}`, '', '・索引は、1つの表に2つまで。ほかの索引で代用できるものは作りません。', '・データは変えません。'],
          starter: 'EXPLAIN QUERY PLAN\nSELECT sale_id, quantity FROM sale_items WHERE product_id = 1;',
          guidance: ['EXPLAIN QUERY PLAN の結果に SCAN とあれば、全件を読んでいます。', '主キーにも索引が付いています。ただし、左の列から順にしか使えません。', '外部キーの列には、索引が自動では付きません。'],
          talk: ['npc:programmer', '画面の担当', '今は速いのですが、3年分たまったときが心配です。'],
          others: ['CREATE INDEX a ON sale_items (product_id, sale_id, quantity); CREATE INDEX b ON sales (sold_on, customer);'],
          wrong: ['CREATE INDEX a ON sale_items (sale_id); CREATE INDEX b ON sales (sold_on);', 'CREATE INDEX a ON sale_items (product_id);', 'CREATE INDEX a ON sale_items (product_id); CREATE INDEX b ON sales (customer, sold_on);'],
        };
      },
    },
    {
      key: 'release', title: '移行の SQL の公開', kind: 'workspace', needs: ['LP-01-design', 'LP-01-load', 'LP-01-report', 'LP-01-index'], gives: 'LP-01-release', role: 'database-engineer', reviewer: 'npc:sato', approved: '番号の順に動かせば、誰でも同じ DB を作れます。',
      build({ p, got }) {
        const root = '/home/mio/shop-db';
        const parts = ['design', 'load', 'report', 'index'].map((name, n) => [name, `${root}/db/00${n + 1}_${name}.sql`, got[`LP-01-${name}`].sql]);
        const branch = 'feature/first-release';
        const readme = '# 販売 DB\n\n番号の順に SQL を動かします。\n';
        const on = (path, text) => ({ kind: 'branch_text_equals', branch: 'main', remote: true, path, text });
        const copy = parts.map(([name, path]) => `cp ~/deliverables/${name}.sql ${path}`);
        const pull = { pull: { title: '最初の版', source: branch, target: 'main' } };
        return {
          workspace: { cwd: root, files: Object.fromEntries(parts.map(([name, , sql]) => [`/home/mio/deliverables/${name}.sql`, sql])), git: { root, commits: [{ key: 'a', author: '佐藤', message: '説明を追加', files: { 'README.md': readme } }], branches: { main: 'a' }, remote: { main: 'a' }, protected: ['main'] }, system: { users: [MIO] } },
          review: { reviewer: 'npc:sato', rules: parts.map(([name, path, sql]) => ({ condition: { id: `r-${name}`, kind: 'branch_text_equals', branch, remote: true, path, text: sql }, comment: `${path.replace(root + '/', '')} がないか、承認された ${name}.sql と内容が違います。` })) },
          checks: [
            ['files', both(...parts.map(([, path, sql]) => on(path, sql))), fb('db', '承認された SQL が、main にそろっていません。', 'db に 001_design.sql、002_load.sql、003_report.sql、004_index.sql があり、~/deliverables と同じ内容', '名前を変えて写し、commit して push し、PR を統合します。')],
            ['reviewed', { kind: 'pull_status', source: branch, target: 'main', status: 'merged' }, fb('PR', 'レビューを通して統合していません。', `${branch} から main への PR が統合されている`, 'PR を作り、レビューを頼み、承認されてから統合します。')],
            ['tag', { kind: 'tag_on', tag: `v${p.version}`, remote: true, branch: 'main' }, fb(`v${p.version}`, 'タグがないか、push されていないか、統合の前のコミットに付いています。', `リモートの main の最新のコミットに v${p.version} が付いている`, '統合した後に、main に戻って git pull をしてから付けます。')],
          ],
          brief: ['これまでに承認された4つの SQL を、リポジトリにまとめて公開してください。', '', '・~/deliverables に、あなたの成果物が置いてあります。内容は変えません。', '・db フォルダーに、動かす順の番号を付けて入れる: 001_design.sql、002_load.sql、003_report.sql、004_index.sql', `・ブランチ ${branch} で作業し、PR のレビューを受けて main に統合する。`, `・統合した後の main に、タグ v${p.version} を付けて push する。`],
          guidance: ['ls ~/deliverables で、材料を確かめます。', '番号を付けるのは、後から作る人が順番を間違えないためです。', '統合は GitHub の側で行われます。手元の main は、git pull をするまで古いままです。'],
          talk: ['npc:sato', '佐藤さん', 'この番号の順に、別の環境でも DB を作り直せるようにしたいんです。'],
          answer: [`git switch -c ${branch}`, 'mkdir db', ...copy, 'git add db', `git commit -m '販売 DB の最初の版'`, `git push -u origin ${branch}`, pull, { request: 1 }, { merge: 1 }, 'git switch main', 'git pull', `git tag -a v${p.version} -m '最初の版'`, `git push origin v${p.version}`],
          others: [[`git switch -c ${branch}`, 'mkdir db', 'n=1; for f in design load report index; do cp ~/deliverables/$f.sql db/00${n}_$f.sql; n=$((n + 1)); done', 'git add .', 'git commit -m 公開', `git push origin ${branch}`, pull, { request: 1 }, { merge: 1 }, 'git fetch', `git tag v${p.version} origin/main`, 'git push --tags']],
          wrong: [[`git switch -c ${branch}`, 'mkdir db', ...copy, 'git add db', 'git commit -m 公開', `git push -u origin ${branch}`, pull, { request: 1 }, { merge: 1 }, 'git switch main', `git tag v${p.version}`, `git push origin v${p.version}`], [`git switch -c ${branch}`, 'mkdir db', ...copy.slice(0, 3), 'git add db', 'git commit -m 公開', `git push -u origin ${branch}`, pull, { request: 1 }, { merge: 1 }], [`git switch -c ${branch}`, 'cp -r ~/deliverables db', 'git add db', 'git commit -m 公開', `git push -u origin ${branch}`, pull, { request: 1 }]],
        };
      },
    },
  ],
};

// 2. 勤怠の移行 --------------------------------------------------------
const timesBase = (rows, staff) => `CREATE TABLE staff (staff_id INTEGER PRIMARY KEY, code TEXT NOT NULL UNIQUE, name TEXT NOT NULL);
CREATE TABLE old_times (id INTEGER PRIMARY KEY, staff_code TEXT NOT NULL, worked_on TEXT NOT NULL, start_at TEXT NOT NULL, end_at TEXT, rest_minutes INTEGER NOT NULL DEFAULT 0);
CREATE TABLE attendances (attendance_id INTEGER PRIMARY KEY, staff_id INTEGER NOT NULL REFERENCES staff (staff_id), worked_on TEXT NOT NULL, minutes INTEGER NOT NULL CHECK (minutes >= 0), UNIQUE (staff_id, worked_on));
CREATE TABLE rejected (old_id INTEGER PRIMARY KEY, reason TEXT NOT NULL);
${insert('staff', staff)}
${insert('old_times', rows)}`;
const times = (r, kind) => {
  const staff = PEOPLE.slice(0, 4).map((name, i) => [10 + i, `S${i + 1}`, name]);
  if (kind === 'edge') return timesBase([[1, 'S1', '2026-04-01', '09:00', '09:00', 0], [2, 'S1', '2026-04-01', '09:00', '18:00', 60], [3, 'X9', '2026-04-01', '18:00', '09:00', 0], [4, 'S2', '2026-04-02', '08:30', null, 0], [5, 'S2', '2026-04-03', '08:05', '12:00', 0], [6, 'S3', '2026-04-03', '08:05', '12:00', 15]], staff);
  const rows = [];
  for (const day of range(1, kind === 'sample' ? 4 : 9)) for (const [, code] of staff) if (r.chance(4, 5)) rows.push([rows.length + 1, code, `2026-04-${pad(day)}`, `0${r.int(7, 9)}:${pad(r.int(0, 11) * 5)}`, `1${r.int(5, 9)}:${pad(r.int(0, 11) * 5)}`, r.pick([0, 45, 60])]);
  const more = (code, start, end, day = '2026-04-20') => rows.push([rows.length + 1, code, day, start, end, 0]);
  more('S9', '09:00', '18:00'); more('S1', '18:00', '09:00'); more('S2', '09:00', null); more('S3', '09:00', '17:00'); more('S3', '10:00', '17:00');
  return timesBase(rows, staff);
};
const PROBLEMS = `CREATE VIEW problems AS SELECT o.id AS old_id, CASE WHEN s.staff_id IS NULL THEN 'unknown' WHEN o.end_at IS NULL OR o.end_at <= o.start_at THEN 'reversed' ELSE 'duplicate' END AS reason FROM old_times o LEFT JOIN staff s ON s.code = o.staff_code WHERE s.staff_id IS NULL OR o.end_at IS NULL OR o.end_at <= o.start_at OR EXISTS (SELECT 1 FROM old_times e WHERE e.staff_code = o.staff_code AND e.worked_on = o.worked_on AND e.id < o.id);`;
const MINUTES = "(CAST(substr(o.end_at, 1, 2) AS INTEGER) * 60 + CAST(substr(o.end_at, 4, 2) AS INTEGER)) - (CAST(substr(o.start_at, 1, 2) AS INTEGER) * 60 + CAST(substr(o.start_at, 4, 2) AS INTEGER)) - o.rest_minutes";

const attendance = {
  key: 'LP-02', title: '社内勤怠システムの移行', links: ['PJ-02'],
  summary: '古い勤怠の記録を新しいシステムに移し、数字を確かめてから切り替える。',
  plan: r => ({ port: r.pick([8080, 8180, 8280]), noise: r.int(10, 90) }),
  npc: p => [{ id: 'LP-02-tables', role: 'programmer', title: '新しい勤怠の表', data: { tables: ['staff', 'attendances', 'rejected'], port: p.port } }],
  steps: [
    {
      key: 'survey', title: '古い記録の調査', kind: 'sql', needs: ['LP-02-tables'], gives: 'LP-02-survey', role: 'database-engineer', approved: '移せない記録が、理由と一緒に分かります。',
      build({ r }) {
        const data = kind => times(r, kind);
        return {
          ...change({ data, answer: PROBLEMS, checks: setup => [UNCHANGED,
            sameRows(setup, PROBLEMS, 'SELECT * FROM problems', fb('problems', '見つけた記録か、理由が一致しません。', '列は old_id と reason。問題のある記録が1行ずつ。理由は unknown、reversed、duplicate の順に優先する', '1つの記録に問題が2つあっても、1行だけにします。終わりが空の記録も reversed です。')),
            isView('problems', fb('problems', '表として作られています。', 'VIEW になっている', '次の工程でも、いつも今の記録を調べられるようにします。'))] }),
          brief: ['古い勤怠の記録 old_times には、そのまま移せないものがあります。VIEW problems で、問題のある記録を一覧にしてください。', '', '・列は old_id（old_times の id）と reason。1つの記録は1行だけ。', '・unknown: staff_code が staff にない。', '・reversed: 終わり（end_at）が空か、始まり（start_at）と同じか前。', '・duplicate: 同じ人・同じ日の記録が、もっと小さい id にもある。', '・2つ以上当てはまるときは、上に書いた理由を優先します。', '・記録は変えません。'],
          starter: "CREATE VIEW problems AS\nSELECT id AS old_id, 'unknown' AS reason\nFROM old_times\nWHERE staff_code NOT IN (SELECT code FROM staff);",
          guidance: ['LEFT JOIN して、相手が NULL の行が「staff にない」記録です。', 'NULL との比較は、真にも偽にもなりません。end_at IS NULL を別に書きます。', 'CASE は、上から順に最初に当てはまったものが選ばれます。'],
          talk: ['npc:hr', '人事担当', '打刻を忘れた日や、2回押した日があるはずです。'],
          others: ["CREATE VIEW problems (old_id, reason) AS WITH marked AS (SELECT o.*, ROW_NUMBER() OVER (PARTITION BY staff_code, worked_on ORDER BY id) AS n FROM old_times o) SELECT id, IIF(staff_code NOT IN (SELECT code FROM staff), 'unknown', IIF(COALESCE(end_at, '') <= start_at, 'reversed', 'duplicate')) FROM marked WHERE staff_code NOT IN (SELECT code FROM staff) OR COALESCE(end_at, '') <= start_at OR n > 1"],
          wrong: [PROBLEMS.replaceAll('o.end_at IS NULL OR ', ''), PROBLEMS.replaceAll('o.end_at <= o.start_at', 'o.end_at < o.start_at'), PROBLEMS.replace('e.id < o.id', 'e.id <> o.id'), PROBLEMS.replace('VIEW', 'TABLE')],
        };
      },
    },
    {
      key: 'migrate', title: '記録の移行', kind: 'sql', needs: ['LP-02-tables', 'LP-02-survey'], gives: 'LP-02-migrate', role: 'database-engineer', approved: '移した記録も、移せなかった記録も、行き先が分かります。',
      build({ r, got }) {
        const data = kind => join(times(r, kind), got['LP-02-survey'].sql);
        const answer = `BEGIN;
INSERT INTO rejected (old_id, reason) SELECT old_id, reason FROM problems;
INSERT INTO attendances (staff_id, worked_on, minutes) SELECT s.staff_id, o.worked_on, ${MINUTES} FROM old_times o JOIN staff s ON s.code = o.staff_code WHERE o.id NOT IN (SELECT old_id FROM problems);
COMMIT;`;
        return {
          ...change({ data, answer, checks: setup => [
            sameRows(setup, answer, 'SELECT s.code, a.worked_on, a.minutes FROM attendances a JOIN staff s USING (staff_id)', fb('attendances', '移した記録が一致しません。', '問題のない記録だけが、働いた分数（終わり − 始まり − 休憩）で入っている', '「08:05」の時と分を分けて、分に直します。')),
            sameRows(setup, answer, 'SELECT old_id, reason FROM rejected', fb('rejected', '移せなかった記録の一覧が一致しません。', 'problems の全行が、理由と一緒に残っている', '捨てた記録も残します。人事の担当が1件ずつ確かめます。')),
            sameRows(setup, answer, 'SELECT * FROM old_times', fb('old_times', '古い記録が変わっています。', '依頼の前と同じ', '移行が終わっても、元の記録は確認が済むまで残します。'))] }),
          brief: ['調査の結果を使って、記録を新しい表に移してください。problems は、前の工程であなたが作った VIEW です。', '', '・問題のない記録を attendances に入れます。minutes は「終わり − 始まり − 休憩」の分数です。', '・problems の記録は移さず、rejected に old_id と reason を残します。', '・attendance_id は、自動で付く番号のままで構いません。', '・old_times は変えません。'],
          starter: 'INSERT INTO attendances (staff_id, worked_on, minutes)\nSELECT 0, worked_on, 0\nFROM old_times;',
          guidance: ["substr(start_at, 1, 2) で「時」、substr(start_at, 4, 2) で「分」を取り出せます。", '「移した件数 + 移せなかった件数 = 元の件数」になるかを確かめると、こぼれが見つかります。', 'BEGIN と COMMIT で囲むと、途中で失敗しても半端に残りません。'],
          talk: ['npc:hr', '人事担当', '移せなかった分は、本人に聞いて手で入れます。一覧をください。'],
          others: ["INSERT INTO rejected SELECT * FROM problems; INSERT INTO attendances (staff_id, worked_on, minutes) SELECT staff_id, worked_on, (strftime('%s', '2000-01-01 ' || end_at) - strftime('%s', '2000-01-01 ' || start_at)) / 60 - rest_minutes FROM old_times JOIN staff ON code = staff_code LEFT JOIN rejected ON old_id = id WHERE old_id IS NULL"],
          wrong: [answer.replace(' - o.rest_minutes', ''), answer.replace(/INSERT INTO rejected[^;]*;/, ''), answer.replace('INSERT INTO attendances', 'INSERT OR REPLACE INTO attendances').replace(' WHERE o.id NOT IN (SELECT old_id FROM problems)', " WHERE o.end_at > o.start_at"), answer.replace('COMMIT;', 'DELETE FROM old_times WHERE id IN (SELECT old_id FROM rejected); COMMIT;')],
        };
      },
    },
    {
      key: 'verify', title: '移行後の突き合わせ', kind: 'sql', needs: ['LP-02-tables', 'LP-02-survey', 'LP-02-migrate'], gives: 'LP-02-verify', role: 'database-engineer', approved: '違いがある人だけが分かるので、切り替えの判断に使えます。',
      build({ r, got }) {
        const data = kind => join(times(r, kind), got['LP-02-survey'].sql, got['LP-02-migrate'].sql, kind === 'edge' ? 'DELETE FROM attendances' : `UPDATE attendances SET minutes = minutes + 30 WHERE attendance_id = (SELECT MIN(attendance_id) FROM attendances); DELETE FROM attendances WHERE attendance_id = (SELECT MAX(attendance_id) FROM attendances)${kind === 'sample' ? '' : "; INSERT INTO attendances (staff_id, worked_on, minutes) SELECT staff_id, '2030-01-01', 1 FROM staff WHERE code = 'S4'"}`);
        const answer = `CREATE VIEW reconciliation AS SELECT s.code, COALESCE(o.total, 0) AS old_minutes, COALESCE(n.total, 0) AS new_minutes FROM staff s LEFT JOIN (SELECT o.staff_code, SUM(${MINUTES}) AS total FROM old_times o WHERE o.id NOT IN (SELECT old_id FROM rejected) GROUP BY o.staff_code) o ON o.staff_code = s.code LEFT JOIN (SELECT staff_id, SUM(minutes) AS total FROM attendances GROUP BY staff_id) n ON n.staff_id = s.staff_id WHERE COALESCE(o.total, 0) <> COALESCE(n.total, 0);`;
        const repaired = "DELETE FROM attendances; INSERT INTO attendances (staff_id, worked_on, minutes) SELECT s.staff_id, o.worked_on, " + MINUTES + ' FROM old_times o JOIN staff s ON s.code = o.staff_code WHERE o.id NOT IN (SELECT old_id FROM rejected);';
        return {
          ...change({ data, answer, checks: setup => [UNCHANGED,
            sameRows(setup, answer, 'SELECT * FROM reconciliation', fb('reconciliation', '突き合わせの結果が一致しません。', '列は code、old_minutes、new_minutes。合計が違う人だけが出る。片方にしか記録がない人は、ない側を 0 にする', '内部結合だと、片方にしかない人が消えます。old_times と attendances を直接つなぐと、行が掛け算で増えます。')),
            sameRows(setup, answer, `${repaired} SELECT * FROM reconciliation`, fb('reconciliation', '正しく移っているのに、違いがあると出ます。', 'すべて一致していれば、1行も出ない', 'rejected の記録は、古いほうの合計から除きます。'))] }),
          brief: ['切り替えの前に、移した数字を確かめます。確認用の環境では、わざと記録が壊してあります。違いを見つける VIEW reconciliation を作ってください。', '', '・列は code、old_minutes（古い記録の合計）、new_minutes（新しい記録の合計）。', '・合計が違う人だけを出します。全員が一致していれば、0行です。', '・古い記録の合計には、rejected に入れたものを含めません。', '・片方にしか記録がない人は、ない側を 0 とします。', '・記録は直しません（直すのは、原因が分かってからです）。'],
          starter: 'CREATE VIEW reconciliation AS\nSELECT s.code, 0 AS old_minutes, SUM(a.minutes) AS new_minutes\nFROM staff s JOIN attendances a USING (staff_id)\nGROUP BY s.code;',
          guidance: ['先に、古いほうと新しいほうを、それぞれ人ごとに合計します。その後で結合します。', '記録が片方にしかない人を残すには、staff から LEFT JOIN します。', '件数だけの確認では、値の違いは見つかりません。'],
          talk: ['npc:lead', '主任', '違いが 0 件になるまで、切り替えの許可は出せないよ。'],
          others: [`CREATE VIEW reconciliation AS SELECT code, SUM(old) AS old_minutes, SUM(new) AS new_minutes FROM (SELECT o.staff_code AS code, ${MINUTES} AS old, 0 AS new FROM old_times o WHERE NOT EXISTS (SELECT 1 FROM rejected WHERE old_id = o.id) UNION ALL SELECT s.code, 0, a.minutes FROM attendances a JOIN staff s USING (staff_id)) GROUP BY code HAVING SUM(old) <> SUM(new)`],
          wrong: [answer.replaceAll('LEFT JOIN', 'JOIN'), answer.replace(' WHERE o.id NOT IN (SELECT old_id FROM rejected)', ''), answer.replace(/ WHERE COALESCE\(o\.total, 0\) <>.*$/, ';')],
        };
      },
    },
    {
      key: 'switch', title: '新しいシステムへの切り替え', kind: 'workspace', needs: ['LP-02-tables', 'LP-02-migrate', 'LP-02-verify'], gives: 'LP-02-switch', approved: '順番どおりに切り替わり、起動し直しても新しいシステムが動きます。',
      build({ p, got }) {
        const conf = '/etc/kintai/app.conf';
        const lines = database => `port=${p.port}\ndatabase=${database}\nsession_minutes=${p.noise}\n`;
        const unit = name => `[Unit]\nDescription=${name}\n\n[Service]\nUser=kintai\nExecStart=/opt/${name}/server\nRestart=no\n\n[Install]\nWantedBy=multi-user.target\n`;
        const at = name => `/srv/kintai/sql/${name}.sql`;
        const place = ['sudo mkdir -p /srv/kintai/sql', 'sudo cp ~/deliverables/migrate.sql ~/deliverables/verify.sql /srv/kintai/sql/', 'sudo chown -R kintai:kintai /srv/kintai/sql', 'sudo chmod 640 /srv/kintai/sql/*.sql'];
        const setConf = `sudo sed -i 's/^database=.*/database=kintai_new/' ${conf}`;
        const files = [['migrate', got['LP-02-migrate'].sql], ['verify', got['LP-02-verify'].sql]];
        return {
          workspace: {
            cwd: '/home/mio', files: { ...Object.fromEntries(files.map(([name, sql]) => [`/home/mio/deliverables/${name}.sql`, sql])), '/opt/kintai/server': 'new', '/opt/kintai-old/server': 'old', '/etc/systemd/system/kintai.service': unit('kintai'), '/etc/systemd/system/kintai-old.service': unit('kintai-old'), [conf]: lines('CHANGE_ME') },
            modes: { '/opt/kintai/server': '755', '/opt/kintai-old/server': '755' }, directories: ['/srv/kintai'],
            system: { users: [MIO, { name: 'kintai', uid: 300, home: '/opt/kintai', shell: '/usr/sbin/nologin' }, { name: 'ren', uid: 1001 }],
              programs: { '/opt/kintai-old/server': { port: p.port, http: { '/': { body: 'old' } } }, '/opt/kintai/server': { port: { file: conf, key: 'port' }, needs: [{ kind: 'config', file: conf, key: 'database', equals: 'kintai_new', message: `${conf}: database の接続先が正しくありません` }, { kind: 'file', path: at('migrate'), message: `${at('migrate')} がありません` }], http: { '/': { body: 'new' } } } },
              services: { 'kintai-old.service': { active: true, enabled: true }, 'kintai.service': { active: false, enabled: false } } },
          },
          checks: [
            ['files', both(...files.flatMap(([name, sql]) => [{ kind: 'file_text_equals', path: at(name), text: sql }, { kind: 'access_is', user: 'kintai', path: at(name), access: 'r', allowed: true }, { kind: 'access_is', user: 'ren', path: at(name), access: 'r', allowed: false }])), fb('/srv/kintai/sql', '承認された SQL がそろっていないか、読める人が違います。', 'migrate.sql と verify.sql があり、kintai は読めて、ほかの人は読めない', '持ち主を kintai:kintai にして、640 にします。')],
            ['running', both({ kind: 'unit_is', unit: 'kintai.service', active: true, enabled: true }, shell(`curl -s localhost:${p.port}/`, { stdout: 'new' })), fb('kintai', '新しいシステムが動いていないか、再起動の後に動きません。', `ポート ${p.port} で新しいシステムが応え、自動で起動する設定になっている`, 'journalctl -u kintai で、起動できない理由を見てください。')],
            ['old', { kind: 'unit_is', unit: 'kintai-old.service', active: false, enabled: false }, fb('kintai-old', '古いシステムが動いているか、再起動の後にまた動き出します。', '止まっていて、自動で起動しない', 'stop と disable の両方が要ります。')],
            ['order', { kind: 'happened_before', first: { event: 'stop', target: 'kintai-old.service' }, then: { event: 'start', target: 'kintai.service' } }, fb('作業の順', '古いシステムを止める前に、新しいほうを動かそうとしています。', '古いほうを止めてから、新しいほうを起動する', '同じポートは、同時に2つのプログラムでは使えません。')],
            ['outside', both({ kind: 'file_text_equals', path: conf, text: lines('kintai_new') }, { kind: 'file_exists', path: '/opt/kintai-old/server' }, { kind: 'only_changed_within', roots: ['/srv/kintai', conf, '/etc/systemd/system'] }), fb('依頼の範囲の外', 'ほかの設定か、古いプログラムが変わっています。', '接続先だけが変わり、古いプログラムは戻せるように残っている', 'sed で行を絞って直します。')],
          ],
          brief: ['突き合わせで違いがないことを確かめました。新しい勤怠システム kintai に切り替えてください。', '', '・~/deliverables の migrate.sql と verify.sql を /srv/kintai/sql に置く。kintai だけが読めるようにする（持ち主は kintai:kintai）。', `・${conf} の database を kintai_new にする。ほかの行は変えない。`, '・古い kintai-old を止めてから、kintai を起動する。', '・サーバーを再起動しても、新しいほうだけが動くようにする。', '・古いプログラムは、戻せるように残しておく。'],
          guidance: ['順番は、準備（SQL と設定）→ 古いほうを止める → 新しいほうを起動 → 確かめる、です。', 'systemctl disable --now で、止めるのと自動起動をやめるのが同時にできます。', `curl localhost:${p.port}/ で、どちらが応えているかが分かります。`],
          talk: ['npc:operations', '運用担当', '止まっている時間を短くしたいので、先にできる準備は済ませておいてください。'],
          answer: [...place, setConf, 'sudo systemctl stop kintai-old', 'sudo systemctl disable kintai-old', 'sudo systemctl start kintai', 'sudo systemctl enable kintai', `curl -s localhost:${p.port}/`, 'systemctl status kintai'],
          others: [[setConf, 'sudo install -d -o kintai -g kintai /srv/kintai/sql 2>/dev/null || sudo mkdir /srv/kintai/sql', ...place.slice(1), 'sudo systemctl disable --now kintai-old', 'sudo systemctl enable --now kintai']],
          wrong: [[...place, setConf, 'sudo systemctl start kintai', 'sudo systemctl stop kintai-old', 'sudo systemctl start kintai', 'sudo systemctl enable kintai'], [...place, setConf, 'sudo systemctl stop kintai-old', 'sudo systemctl start kintai'], [...place.slice(0, 2), setConf, 'sudo systemctl disable --now kintai-old', 'sudo systemctl enable --now kintai'], [...place, 'sudo systemctl disable --now kintai-old', 'sudo systemctl enable --now kintai']],
        };
      },
    },
  ],
};

// 3. 顧客管理 DB の改善 ------------------------------------------------
const clients = (r, kind) => {
  const rows = kind === 'edge' ? [[5, '青木', 'a@example.test', '', null], [6, '青木', ' A@Example.test ', '0766-11-2222', '0766 11 2222'], [7, '井上', null, '(0766)33-4444', ''], [8, '井上', '', null, null], [9, '青木', 'a@example.test', '076-611-2222', null], [10, '上田', null, '0766-55-0000', null], [11, '江口', '', null, null]]
    : range(1, kind === 'sample' ? 7 : 16).map(n => { const person = r.int(1, kind === 'sample' ? 4 : 9); return [n * 3, PEOPLE[person], n === 2 ? null : r.pick([`user${person}@example.test`, `User${person}@example.test `, `user${person}@example.test`]), r.pick([`0766-${person}0-${1000 + n % 2}`, `0766${person}0${1000 + n % 2}`, null]), r.pick(['', null, `(090) 1111-${2000 + person}`])]; });
  return `CREATE TABLE customers (id INTEGER PRIMARY KEY, name TEXT NOT NULL, email TEXT, tel1 TEXT, tel2 TEXT);
CREATE TABLE orders (id INTEGER PRIMARY KEY, customer_id INTEGER NOT NULL REFERENCES customers (id), amount INTEGER NOT NULL);
${insert('customers', rows)}
${insert('orders', rows.flatMap(([id], i) => [[i * 2 + 1, id, r.int(1, 90) * 10], ...(i % 2 ? [[i * 2 + 2, id, r.int(1, 90) * 10]] : [])]))}`;
};
const digits = column => `replace(replace(replace(replace(${column}, '-', ''), ' ', ''), '(', ''), ')', '')`;
const KEY = "lower(trim(email))";

const crm = {
  key: 'LP-03', title: '顧客管理データベースの改善', links: ['PJ-03'],
  summary: '動いている顧客管理の DB を、データを失わずに少しずつ直す。',
  plan: r => ({ note: r.int(1, 9) }),
  npc: () => [{ id: 'LP-03-issues', role: 'programmer', title: '困っていること', data: { issues: ['電話番号の書き方がばらばらで、検索できない', '同じ人が何度も登録されている', '問い合わせの担当に、全員のメールアドレスが見えている'] } }],
  steps: [
    {
      key: 'phones', title: '電話番号の表の分割', kind: 'sql', needs: ['LP-03-issues'], gives: 'LP-03-phones', role: 'database-engineer', approved: '電話番号が何件あっても、同じ方法で検索できます。',
      build({ r }) {
        const data = kind => clients(r, kind);
        const answer = `CREATE TABLE customer_phones (customer_id INTEGER NOT NULL REFERENCES customers (id), phone TEXT NOT NULL, PRIMARY KEY (customer_id, phone));
INSERT INTO customer_phones (customer_id, phone) SELECT id, ${digits('tel1')} FROM customers WHERE ${digits('tel1')} <> '' UNION SELECT id, ${digits('tel2')} FROM customers WHERE ${digits('tel2')} <> '';`;
        return {
          ...change({ data, answer, checks: (setup, kind) => [UNCHANGED,
            sameRows(setup, answer, 'SELECT customer_id, phone FROM customer_phones', fb('customer_phones', '電話番号の一覧が一致しません。', '数字だけの番号が、お客様ごとに重なりなく入っている。空の番号は入らない', '「-」「 」「(」「)」を取ると、同じ番号になるものがあります。')),
            ...(kind === 'edge' ? [{ type: 'probes', feedback: fb('customer_phones', '同じ番号の重なりや、いないお客様の番号を登録できてしまいます。', '同じお客様に同じ番号は1つ。実在するお客様だけ。番号は必須', '2列の主キーと、外部キーと、NOT NULL を付けます。'), probes: [probe('same', "INSERT INTO customer_phones (customer_id, phone) VALUES (6, '0766112222')", 'UNIQUE_VIOLATION'), probe('nobody', "INSERT INTO customer_phones (customer_id, phone) VALUES (99, '1')", 'FOREIGN_KEY_VIOLATION'), probe('empty', 'INSERT INTO customer_phones (customer_id, phone) VALUES (5, NULL)', 'NOT_NULL_VIOLATION'), probe('shared', "INSERT INTO customer_phones (customer_id, phone) VALUES (5, '0766112222')", 'OK')] }] : [])] }),
          brief: ['お客様の電話番号を、customers の tel1・tel2 から、新しい表 customer_phones に分けてください。', '', '・列は customer_id（customers を参照。必須）と phone（必須）。1人に同じ番号は1つだけ。違う人が同じ番号でも構いません。', '・番号は数字だけにします。「-」、空白、「(」、「)」を取り除きます。', '・NULL と空の番号は入れません。', '・customers の列は、まだ画面で使っているので、消しません。'],
          starter: 'CREATE TABLE customer_phones (\n  customer_id INTEGER,\n  phone TEXT\n);',
          guidance: ['replace(tel1, \'-\', \'\') を重ねて書くと、いくつもの文字を取り除けます。', 'UNION は重なりを除きます。UNION ALL は除きません。', '列を消すのは、使っている画面がなくなってからです。'],
          talk: ['npc:support', '問い合わせ担当', '電話番号で探すと、ハイフンの有無で見つからないことがあるんです。'],
          others: [`CREATE TABLE customer_phones (customer_id INTEGER NOT NULL REFERENCES customers (id) ON DELETE CASCADE, phone TEXT NOT NULL CHECK (phone <> ''), UNIQUE (customer_id, phone)); INSERT INTO customer_phones SELECT DISTINCT id, phone FROM (SELECT id, ${digits('tel1')} AS phone FROM customers UNION ALL SELECT id, ${digits('tel2')} FROM customers) WHERE length(phone) > 0;`],
          wrong: [answer.replaceAll(` <> ''`, ' IS NOT NULL'), answer.replace(', PRIMARY KEY (customer_id, phone)', ''), answer.replace(' REFERENCES customers (id)', ''), answer.replace(/ UNION SELECT[^;]*/, '')],
        };
      },
    },
    {
      key: 'merge', title: '重なった登録の統合', kind: 'sql', needs: ['LP-03-phones'], gives: 'LP-03-merge', role: 'database-engineer', approved: '注文も電話番号も失われずに、1人にまとまりました。',
      build({ r, got }) {
        const data = kind => join(clients(r, kind), got['LP-03-phones'].sql);
        const answer = `BEGIN;
CREATE TABLE merged_customers AS SELECT id AS old_id, MIN(id) OVER (PARTITION BY ${KEY}) AS keep_id FROM customers WHERE trim(email) <> '';
DELETE FROM merged_customers WHERE old_id = keep_id;
UPDATE orders SET customer_id = (SELECT keep_id FROM merged_customers WHERE old_id = customer_id) WHERE customer_id IN (SELECT old_id FROM merged_customers);
INSERT OR IGNORE INTO customer_phones (customer_id, phone) SELECT keep_id, phone FROM customer_phones JOIN merged_customers ON old_id = customer_id;
DELETE FROM customer_phones WHERE customer_id IN (SELECT old_id FROM merged_customers);
DELETE FROM customers WHERE id IN (SELECT old_id FROM merged_customers);
COMMIT;`;
        return {
          ...change({ data, answer, checks: setup => [
            sameRows(setup, answer, 'SELECT id, name, email FROM customers', fb('customers', '残ったお客様が一致しません。', '同じメールアドレスなら、いちばん小さい id だけが残る。メールのない人は、そのまま残る', '大文字と小文字、前後の空白の違いは、同じアドレスとみなします。空どうしは、同じ人ではありません。')),
            sameRows(setup, answer, 'SELECT id, customer_id, amount FROM orders', fb('orders', '注文が失われたか、別の人に付いています。', 'すべての注文が残り、統合先のお客様に付いている', '注文の付け替えは、お客様を消す前に行います。')),
            sameRows(setup, answer, 'SELECT customer_id, phone FROM customer_phones', fb('customer_phones', '電話番号が失われたか、重なっています。', '統合した全員の番号が、統合先に重なりなく残る', '同じ番号を2人とも持っていることがあります。'))] }),
          brief: ['同じ人が何度も登録されています。メールアドレスが同じ登録を、1つにまとめてください。', '', '・メールアドレスは、大文字・小文字と、前後の空白の違いを無視して比べます。', '・いちばん小さい id の登録を残し、注文と電話番号（customer_phones）をそこに移します。', '・メールアドレスが NULL か空の登録は、まとめません。', '・残した登録の name や email は変えません。', '・作業用の表を作っても構いません。'],
          starter: `SELECT ${KEY} AS address, count(*)\nFROM customers\nGROUP BY address;`,
          guidance: ['先に「古い id → 残す id」の対応表を作ると、後の作業が楽になります。', '順番は、注文と電話番号の付け替え → お客様の削除、です。逆だと外部キーで断られます。', '付け替えると重なる電話番号があります。INSERT OR IGNORE で移してから、元を消す方法があります。'],
          talk: ['npc:support', '問い合わせ担当', '注文の履歴が消えると、返品の対応ができなくなってしまいます。'],
          others: [`BEGIN; CREATE TEMP TABLE m AS SELECT c.id AS a, (SELECT MIN(d.id) FROM customers d WHERE lower(trim(d.email)) = lower(trim(c.email))) AS b FROM customers c WHERE c.email IS NOT NULL AND trim(c.email) <> ''; UPDATE orders SET customer_id = m.b FROM m WHERE m.a = orders.customer_id; UPDATE OR IGNORE customer_phones SET customer_id = m.b FROM m WHERE m.a = customer_phones.customer_id; DELETE FROM customer_phones WHERE customer_id IN (SELECT a FROM m WHERE a <> b); DELETE FROM customers WHERE id IN (SELECT a FROM m WHERE a <> b); COMMIT`],
          wrong: [answer.replaceAll(KEY, 'email'), answer.replace(/INSERT OR IGNORE INTO customer_phones[^;]*;/, ''), answer.replace(" WHERE trim(email) <> ''", ''), answer.replace(/UPDATE orders[^;]*;/, 'DELETE FROM orders WHERE customer_id IN (SELECT old_id FROM merged_customers);')],
        };
      },
    },
    {
      key: 'guard', title: '重なりの再発防止', kind: 'sql', needs: ['LP-03-phones', 'LP-03-merge'], gives: 'LP-03-guard', role: 'database-engineer', approved: '書き方が違っても、同じアドレスは2度登録できません。',
      build({ r, got }) {
        const data = kind => join(clients(r, kind), got['LP-03-phones'].sql, got['LP-03-merge'].sql);
        const answer = `CREATE UNIQUE INDEX customers_email_key ON customers (${KEY}) WHERE trim(email) <> '';`;
        const add = (id, email) => `INSERT INTO customers (id, name, email) VALUES (${id}, 'x', ${email})`;
        return {
          ...change({ data, answer, checks: () => [UNCHANGED, { type: 'probes', feedback: fb('customers.email', '重なりを防げていないか、正しい登録まで断っています。', '大文字・小文字と前後の空白が違うだけのアドレスは断る。アドレスのない人は、何人でも登録できる', `lower(trim(email)) のような式にも、UNIQUE の索引を付けられます。空の文字列は、NULL と違って重なりとみなされます。`), probes: [
            probe('same', add(901, "'new@example.test'"), 'UNIQUE_VIOLATION', add(900, "'new@example.test'") + ';'), probe('case', add(901, "'New@Example.test'"), 'UNIQUE_VIOLATION', add(900, "'new@example.test'") + ';'), probe('space', add(901, "' new@example.test '"), 'UNIQUE_VIOLATION', add(900, "'new@example.test'") + ';'),
            probe('change', "UPDATE customers SET email = 'NEW@example.test' WHERE id = 901", 'UNIQUE_VIOLATION', `${add(900, "'new@example.test'")}; ${add(901, "'b@example.test'")};`), probe('blank', `${add(900, "''")}; ${add(901, "''")}; ${add(902, 'NULL')}; ${add(903, 'NULL')}; ${add(904, "' '")}`, 'OK'), probe('other', `${add(900, "'c@example.test'")}; ${add(901, "'d@example.test'")}`, 'OK')] }] }),
          brief: ['まとめた後に、また同じ人が2度登録されては困ります。DB の側で防いでください。', '', '・大文字・小文字と、前後の空白が違うだけのアドレスは、同じとみなして断ります。', '・アドレスが NULL か空（空白だけも含む）の人は、何人でも登録できるようにします。', '・変更（UPDATE）で重なるときも断ります。', '・今のデータは変えません。'],
          starter: 'CREATE UNIQUE INDEX customers_email_key\nON customers (email);',
          guidance: ['列そのままの UNIQUE だと、大文字と小文字が違えば別の値になります。', 'CREATE UNIQUE INDEX 名前 ON 表 (式) と書けます。', '末尾に WHERE を付けると、条件に合う行だけを対象にできます（部分索引）。'],
          talk: ['npc:programmer', '画面の担当', '画面でも調べていますが、2人が同時に押すとすり抜けることがあります。'],
          others: [`CREATE UNIQUE INDEX one_mail ON customers (NULLIF(${KEY}, ''));`],
          wrong: ['CREATE UNIQUE INDEX k ON customers (email);', `CREATE UNIQUE INDEX k ON customers (${KEY});`, `CREATE INDEX k ON customers (${KEY});`, "CREATE UNIQUE INDEX k ON customers (lower(email)) WHERE trim(email) <> '';"],
        };
      },
    },
    {
      key: 'mask', title: '問い合わせ担当への公開', kind: 'sql', needs: ['LP-03-phones', 'LP-03-merge', 'LP-03-guard'], gives: 'LP-03-mask', role: 'database-engineer', approved: '本人の確認に必要な分だけが見えます。',
      build({ r, got }) {
        const data = kind => join(clients(r, kind), got['LP-03-phones'].sql, got['LP-03-merge'].sql, got['LP-03-guard'].sql);
        const answer = `CREATE VIEW customer_support AS SELECT c.id, c.name, CASE WHEN instr(trim(c.email), '@') > 1 THEN substr(trim(c.email), 1, 1) || '***' || substr(trim(c.email), instr(trim(c.email), '@')) END AS email_hint, (SELECT '***' || substr(MIN(p.phone), -4) FROM customer_phones p WHERE p.customer_id = c.id) AS phone_hint, (SELECT count(*) FROM orders o WHERE o.customer_id = c.id) AS orders FROM customers c;`;
        const later = "INSERT INTO customers (id, name, email) VALUES (950, '追加', 'zed@example.test'); INSERT INTO customer_phones (customer_id, phone) VALUES (950, '0999998888'), (950, '0111112222');";
        return {
          ...change({ data, answer, checks: setup => [UNCHANGED,
            sameRows(setup, answer, 'SELECT * FROM customer_support', fb('customer_support', '見える内容が決まりと違います。', '列は id、name、email_hint、phone_hint、orders の5つ。注文や電話のない人も1行ずつ出る', '注文と電話を同時に結合すると、行が掛け算で増えて件数が狂います。')),
            sameRows(setup, answer, `${later} SELECT * FROM customer_support`, fb('customer_support', '後から登録した人が出ないか、表示が違います。', 'いつも今の内容が見える', 'CREATE VIEW で作ります。電話が2つあるときは、番号の小さいほうです。'))] }),
          brief: ['問い合わせの担当に見せる VIEW customer_support を作ってください。本人の確認に必要な分だけを見せます。', '', '・id、name はそのまま。', '・email_hint: 前後の空白を除いたアドレスの、最初の1文字 + *** + @ から後ろ（例: a***@example.test）。アドレスがなければ NULL。', '・phone_hint: *** + 下4桁。番号が複数あれば、文字の順で最初のもの。なければ NULL。', '・orders: 注文の件数。なければ 0。', '・お客様1人に1行です。', '※ SQLite には利用者ごとの権限がありません。本番の PostgreSQL では、この VIEW だけに GRANT SELECT を付けます。'],
          starter: 'CREATE VIEW customer_support AS\nSELECT c.id, c.name, c.email\nFROM customers c;',
          guidance: ["instr(email, '@') で、@ の位置が分かります。substr と組み合わせます。", '1人に1行を守るには、件数や電話番号を、SELECT の中の小さな SELECT で引くのが簡単です。', 'count(*) は、1件もないときに 0 を返します。'],
          talk: ['npc:security', '情報管理の担当', '「全部見えるけれど、見ないでください」では、守れていることになりません。'],
          others: [`CREATE VIEW customer_support AS SELECT c.id, c.name, CASE WHEN trim(c.email) LIKE '_%@%' THEN substr(trim(c.email), 1, 1) || '***@' || substr(trim(c.email), instr(trim(c.email), '@') + 1) END AS email_hint, '***' || substr(p.phone, length(p.phone) - 3) AS phone_hint, COALESCE(o.n, 0) AS orders FROM customers c LEFT JOIN (SELECT customer_id, MIN(phone) AS phone FROM customer_phones GROUP BY customer_id) p ON p.customer_id = c.id LEFT JOIN (SELECT customer_id, count(*) AS n FROM orders GROUP BY customer_id) o ON o.customer_id = c.id`],
          wrong: [answer.replace('c.name, CASE', 'c.name, c.email, CASE'), answer.replace('VIEW', 'TABLE'), 'CREATE VIEW customer_support AS SELECT c.id, c.name, substr(trim(c.email), 1, 1) || \'***\' || substr(trim(c.email), instr(trim(c.email), \'@\')) AS email_hint, \'***\' || substr(MIN(p.phone), -4) AS phone_hint, count(o.id) AS orders FROM customers c JOIN customer_phones p ON p.customer_id = c.id JOIN orders o ON o.customer_id = c.id GROUP BY c.id'],
        };
      },
    },
  ],
};

// 4. 大量データの移行 --------------------------------------------------
const eventsBase = (p, kind, r) => {
  const count = kind === 'edge' ? p.size : kind === 'sample' ? p.size * 2 + 3 : p.size * 3 + r.int(1, p.size - 1);
  return `CREATE TABLE events_old (id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL, kind TEXT NOT NULL, happened_at TEXT NOT NULL, value INTEGER NOT NULL);
CREATE TABLE events (id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL, kind TEXT NOT NULL CHECK (kind IN ('view', 'buy', 'cancel')), happened_at TEXT NOT NULL CHECK (happened_at LIKE '____-__-__ __:__'), value INTEGER NOT NULL);
CREATE TABLE progress (name TEXT PRIMARY KEY, last_id INTEGER NOT NULL);
INSERT INTO progress VALUES ('events', 0);
INSERT INTO events_old WITH RECURSIVE n (x) AS (SELECT 1 UNION ALL SELECT x + 1 FROM n WHERE x < ${count}) SELECT x * ${p.gap} + x / 5, x * 7 % 20, CASE x % 3 WHEN 0 THEN 'VIEW' WHEN 1 THEN 'buy' ELSE 'Cancel' END, strftime('%Y/%m/%d %H:%M', '2026-01-01', '+' || (x * 37) || ' minutes'), x * 11 % 90 FROM n;`;
};
const COPY = "id, user_id, lower(kind), replace(happened_at, '/', '-'), value";
const ENOUGH = 6;

const bulk = {
  key: 'LP-04', title: '大量データの移行', links: [],
  summary: '動いているシステムを止めずに、大量の記録を新しい形の表に移す。',
  plan: r => ({ size: r.int(3, 9) * 10, gap: r.int(2, 4) }),
  npc: p => [{ id: 'LP-04-limits', role: 'operations', title: '夜間の作業の決まり', data: { rowsPerRun: p.size, rules: ['1回で動かす行数を守る', '途中で止まっても、続きから再開できる'] } }],
  steps: [
    {
      key: 'batch', title: '小分けの移行', kind: 'sql', needs: ['LP-04-limits'], gives: 'LP-04-batch', role: 'database-engineer', approved: '何回動かしても、止まったところから正しく続きます。',
      build({ p, r }) {
        const answer = `BEGIN;
INSERT INTO events (id, user_id, kind, happened_at, value) SELECT ${COPY} FROM events_old WHERE id > (SELECT last_id FROM progress WHERE name = 'events') ORDER BY id LIMIT ${p.size};
UPDATE progress SET last_id = MAX(last_id, COALESCE((SELECT MAX(id) FROM events), 0)) WHERE name = 'events';
COMMIT;`;
        const runs = (id, count, kind, visible, where, reason, hint) => { const setup = eventsBase(p, kind, r); const reference = Array(count).fill(answer).join('\n'); const note = fb(where, reason, `1回につき ${p.size} 行ずつ、id の小さい順に移り、progress.last_id が最後に移した id になっている`, hint); return { id, visible, setup, sequence: Array.from({ length: count }, () => ({ step: 'main' })), checks: [sameRows(setup, reference, 'SELECT * FROM events', note), sameRows(setup, reference, 'SELECT * FROM progress', note), sameRows(setup, reference, 'SELECT * FROM events_old', note)], errorHint: '同じ SQL を続けて何度動かしても、エラーにならないようにしてください。' }; };
        return {
          answer,
          cases: [runs('once', 1, 'sample', true, '1回目', '1回目に移った内容が一致しません。', 'id は続き番号ではありません。「last_id + 件数」までの範囲で選ぶと、行が足りなくなります。'), runs('twice', 2, 'other', false, '2回目', '2回目が、続きから始まっていません。', '同じ SQL を、そのまま2回動かします。last_id を読んで続きを選んでください。'), runs('finished', ENOUGH, 'other', false, '終わった後', '全部を移し終えた後に動かすと、結果が変わります。', '移す行がないとき、MAX は NULL になります。last_id が変わらないようにしてください。'), runs('exact', 2, 'edge', false, '終わった後', 'ちょうどで終わったときに、結果が変わります。', '移す行が0件でも動くか確かめてください。')],
          brief: [`記録の表 events_old を、新しい events に移します。一度に全部を動かすと、ほかの処理が止まってしまうので、${p.size} 行ずつ移す SQL を作ってください。`, '', '・この SQL は、全部を移し終えるまで、同じものを何度も続けて動かします。', `・1回につき、まだ移していない行を、id の小さい順に ${p.size} 行だけ移します。`, "・progress の name = 'events' の last_id に、最後に移した id を記録します。次はその続きから始めます。", '・kind は小文字に、happened_at は「2026/01/02 03:04」を「2026-01-02 03:04」に直します。', '・全部を移し終えた後に動かしても、何も変わらず、エラーにもなりません。', '・移行と記録は、1つの取引にします。events_old は変えません。'],
          starter: `INSERT INTO events (id, user_id, kind, happened_at, value)\nSELECT ${COPY}\nFROM events_old;`,
          guidance: ['続きを選ぶ条件は WHERE id > (progress の last_id) です。', 'ORDER BY id LIMIT 件数 で、id が飛んでいても、ちょうどの件数になります。', '移行と記録を別々に確定すると、間で止まったときに、同じ行をもう一度移そうとして失敗します。'],
          talk: ['npc:operations', '運用担当', '昼間の負荷を見ながら、5分おきに動かす予定です。'],
          others: [`BEGIN; INSERT INTO events SELECT ${COPY} FROM events_old WHERE id > (SELECT last_id FROM progress) ORDER BY id LIMIT ${p.size}; UPDATE progress SET last_id = (SELECT MAX(id) FROM events) WHERE EXISTS (SELECT 1 FROM events); COMMIT`],
          wrong: [answer.replace(`ORDER BY id LIMIT ${p.size}`, `AND id <= (SELECT last_id FROM progress) + ${p.size}`), answer.replace(` ORDER BY id LIMIT ${p.size}`, ''), answer.replace(/UPDATE progress[^;]*;/, ''), answer.replace("WHERE id > (SELECT last_id FROM progress WHERE name = 'events') ", ''), answer.replace('lower(kind)', 'kind')],
        };
      },
    },
    {
      key: 'sync', title: '移行中の変更の反映', kind: 'sql', needs: ['LP-04-limits', 'LP-04-batch'], gives: 'LP-04-sync', role: 'database-engineer', approved: '変わった行だけが反映されています。',
      build({ p, r, got }) {
        const audit = `CREATE TABLE events_audit (seq INTEGER PRIMARY KEY, id INTEGER NOT NULL); ${['INSERT', 'UPDATE', 'DELETE'].map(event => `CREATE TRIGGER audit_${event.toLowerCase()} AFTER ${event} ON events BEGIN INSERT INTO events_audit (id) VALUES (${event === 'DELETE' ? 'old' : 'new'}.id); END;`).join(' ')}`;
        const data = kind => join(eventsBase(p, kind, r), Array(ENOUGH).fill(got['LP-04-batch'].sql.trim().replace(/;?$/, ';')).join('\n'), kind === 'edge' ? 'DELETE FROM events_old' : `UPDATE events_old SET value = value + 1 WHERE id % ${r.pick([7, 11])} = 0; UPDATE events_old SET kind = 'BUY' WHERE id % 13 = 1; DELETE FROM events_old WHERE id % ${r.pick([17, 19])} = 3; INSERT INTO events_old VALUES (90001, 1, 'View', '2026/12/01 10:00', 5), (90002, 2, 'buy', '2026/12/01 10:01', 6)`, audit);
        const answer = `BEGIN;
DELETE FROM events WHERE id NOT IN (SELECT id FROM events_old);
INSERT INTO events (id, user_id, kind, happened_at, value) SELECT ${COPY} FROM events_old WHERE true ON CONFLICT (id) DO UPDATE SET user_id = excluded.user_id, kind = excluded.kind, happened_at = excluded.happened_at, value = excluded.value WHERE (excluded.user_id, excluded.kind, excluded.happened_at, excluded.value) IS NOT (events.user_id, events.kind, events.happened_at, events.value);
COMMIT;`;
        return {
          ...change({ data, answer, after: [{ step: 'main' }], checks: setup => [
            sameRows(setup, answer, 'SELECT * FROM events', fb('events', '反映した後の内容が一致しません。', 'events_old と同じ行が、新しい書き方（小文字の kind、- の日付）で入っている', '変わった行、増えた行、消えた行の3つを、すべて反映します。')),
            sameRows(setup, answer, 'SELECT DISTINCT id FROM events_audit', fb('events_audit', '変わっていない行まで書き直しています。', '本当に違う行だけが、追加・更新・削除される', '全部を消して入れ直すと、行数の分だけ負荷がかかります。違いがある行だけに絞ってください。')),
            sameRows(setup, answer, 'SELECT * FROM events_old', fb('events_old', '元の表が変わっています。', '依頼の前と同じ', '今も使われている表です。'))] }),
          brief: ['移している間にも、events_old の行は追加・変更・削除されていました。差を events に反映してください。', '', '・終わったら、events の中身は events_old と同じになります（書き方の直し方は、前の工程と同じです）。', '・違いのない行には触りません。events を変えた行の id は、自動で events_audit に残ります。', '・2回続けて動かしても、2回目は何も変わらないようにします。', '・events_old は変えません。'],
          starter: `DELETE FROM events;\nINSERT INTO events\nSELECT ${COPY}\nFROM events_old;`,
          guidance: ['消えた行は、events にあって events_old にない id です。', 'INSERT ... SELECT ... WHERE true ON CONFLICT (id) DO UPDATE SET ... WHERE 違うとき、と書けます（WHERE true は、SQLite で文の区切りを見分けるために要ります）。', '比べるのは、直した後の値どうしです。直す前の kind と比べると、毎回違うことになります。'],
          talk: ['npc:operations', '運用担当', '全件を書き直すと、写しの DB への転送があふれてしまいます。'],
          others: [`BEGIN; DELETE FROM events WHERE NOT EXISTS (SELECT 1 FROM events_old o WHERE o.id = events.id); UPDATE events SET user_id = o.user_id, kind = lower(o.kind), happened_at = replace(o.happened_at, '/', '-'), value = o.value FROM events_old o WHERE o.id = events.id AND (o.user_id <> events.user_id OR lower(o.kind) <> events.kind OR replace(o.happened_at, '/', '-') <> events.happened_at OR o.value <> events.value); INSERT INTO events SELECT ${COPY} FROM events_old WHERE id NOT IN (SELECT id FROM events); COMMIT`],
          wrong: [`DELETE FROM events; INSERT INTO events SELECT ${COPY} FROM events_old;`, answer.replace(/DELETE FROM events[^;]*;/, ''), answer.replace(/ WHERE \(excluded\.user_id[^;]*;/, ';'), `INSERT OR IGNORE INTO events SELECT ${COPY} FROM events_old; DELETE FROM events WHERE id NOT IN (SELECT id FROM events_old);`],
        };
      },
    },
    {
      key: 'check', title: '範囲ごとの照合', kind: 'sql', needs: ['LP-04-limits', 'LP-04-batch', 'LP-04-sync'], gives: 'LP-04-check', role: 'database-engineer', approved: '違いのある範囲だけが分かり、全件を見比べずに済みます。',
      build({ p, r, got }) {
        const data = kind => join(eventsBase(p, kind, r), got['LP-04-batch'].sql, got['LP-04-sync'].sql, kind === 'edge' ? 'DELETE FROM events' : 'UPDATE events SET value = value + 1 WHERE id = (SELECT MIN(id) FROM events); DELETE FROM events WHERE id = (SELECT MAX(id) FROM events)', kind === 'other' ? 'INSERT INTO events VALUES (90500, 1, \'buy\', \'2026-12-01 10:00\', 3)' : 'SELECT 1');
        const answer = `CREATE VIEW migration_check AS SELECT bucket, SUM(old_rows) AS old_rows, SUM(new_rows) AS new_rows, SUM(old_value) AS old_value, SUM(new_value) AS new_value FROM (SELECT id / 100 AS bucket, 1 AS old_rows, 0 AS new_rows, value AS old_value, 0 AS new_value FROM events_old UNION ALL SELECT id / 100, 0, 1, 0, value FROM events) GROUP BY bucket HAVING SUM(old_rows) <> SUM(new_rows) OR SUM(old_value) <> SUM(new_value);`;
        return {
          ...change({ data, answer, checks: setup => [UNCHANGED,
            sameRows(setup, answer, 'SELECT * FROM migration_check', fb('migration_check', '照合の結果が一致しません。', '列は bucket、old_rows、new_rows、old_value、new_value。行数か合計が違う範囲だけが出る。片方にしかない範囲も出て、ない側は 0', '2つの表を id で結合すると、片方にしかない行が消えます。別々に数えてから合わせます。')),
            sameRows(setup, answer, `DELETE FROM events; INSERT INTO events SELECT ${COPY} FROM events_old; SELECT * FROM migration_check`, fb('migration_check', '正しく移っているのに、違いがあると出ます。', 'すべて同じなら、1行も出ない', 'いつも今の内容を調べる VIEW にしてください。'))] }),
          brief: ['移した結果を、範囲ごとに確かめる VIEW migration_check を作ってください。確認用の環境では、わざと行が壊してあります。', '', '・id を 100 で割った商（id / 100）を bucket とし、範囲ごとにまとめます。', '・列は bucket、old_rows、new_rows（行数）、old_value、new_value（value の合計）。', '・行数か合計が違う範囲だけを出します。片方にしかない範囲では、ない側を 0 にします。', '・データは直しません。'],
          starter: 'CREATE VIEW migration_check AS\nSELECT o.id / 100 AS bucket, count(*) AS old_rows, count(n.id) AS new_rows\nFROM events_old o LEFT JOIN events n ON n.id = o.id\nGROUP BY bucket;',
          guidance: ['2つの表を UNION ALL で縦につなぎ、「古い側の数」「新しい側の数」の列を分けておくと、1回の集計で比べられます。', 'HAVING で、違う範囲だけに絞ります。', '行数と合計が同じでも、中身が違うことはあり得ます。本番では、ほかの列も加えて調べます。'],
          talk: ['npc:lead', '主任', '1億行を1行ずつ見比べるのは無理だからね。違う範囲が分かれば、そこだけ調べられる。'],
          others: ['CREATE VIEW migration_check AS WITH o AS (SELECT id / 100 AS b, count(*) AS n, SUM(value) AS v FROM events_old GROUP BY 1), e AS (SELECT id / 100 AS b, count(*) AS n, SUM(value) AS v FROM events GROUP BY 1) SELECT x.b AS bucket, COALESCE(o.n, 0) AS old_rows, COALESCE(e.n, 0) AS new_rows, COALESCE(o.v, 0) AS old_value, COALESCE(e.v, 0) AS new_value FROM (SELECT b FROM o UNION SELECT b FROM e) x LEFT JOIN o ON o.b = x.b LEFT JOIN e ON e.b = x.b WHERE (COALESCE(o.n, 0), COALESCE(o.v, 0)) <> (COALESCE(e.n, 0), COALESCE(e.v, 0))'],
          wrong: [answer.replace(/ HAVING.*$/, ';'), answer.replace(' OR SUM(old_value) <> SUM(new_value)', ''), 'CREATE VIEW migration_check AS SELECT o.id / 100 AS bucket, count(*) AS old_rows, count(n.id) AS new_rows, SUM(o.value) AS old_value, COALESCE(SUM(n.value), 0) AS new_value FROM events_old o LEFT JOIN events n ON n.id = o.id GROUP BY bucket HAVING count(*) <> count(n.id)'],
        };
      },
    },
    {
      key: 'switch', title: '表の切り替え', kind: 'sql', needs: ['LP-04-limits', 'LP-04-batch', 'LP-04-sync', 'LP-04-check'], gives: 'LP-04-switch', role: 'database-engineer', approved: '古い画面も新しい画面も動き、元の記録も残っています。',
      build({ p, r, got }) {
        const data = kind => join(eventsBase(p, kind, r), Array(ENOUGH).fill(got['LP-04-batch'].sql.trim().replace(/;?$/, ';')).join('\n'), got['LP-04-sync'].sql, got['LP-04-check'].sql);
        const answer = `BEGIN;
DROP VIEW migration_check;
ALTER TABLE events_old RENAME TO events_archive;
CREATE VIEW events_old AS SELECT id, user_id, kind, replace(happened_at, '-', '/') AS happened_at, value FROM events;
COMMIT;`;
        const later = "INSERT INTO events VALUES (99999, 1, 'buy', '2027-01-01 00:00', 1);";
        return {
          ...change({ data, answer, checks: setup => [
            sameRows(setup, answer, 'SELECT * FROM events_archive', fb('events_archive', '元の記録が残っていません。', '元の events_old の行が、名前だけ変わって、そのまま残っている', 'ALTER TABLE 元の名前 RENAME TO 新しい名前 を使います。')),
            sameRows(setup, answer, 'SELECT * FROM events', fb('events', '新しい表の中身が変わっています。', '切り替えの前と同じ', '切り替えでは、行は動かしません。')),
            { type: 'state', sql: "SELECT count(*) AS n FROM sqlite_schema WHERE name = 'migration_check'", columns: ['n'], rows: [[0]], options: {}, feedback: fb('migration_check', '照合用の VIEW が残っています。', '役目を終えた VIEW は消えている', 'DROP VIEW で消します。') },
            sameRows(setup, answer, `${later} SELECT * FROM events_old`, fb('events_old', '古い画面が、新しい記録を読めません。', 'events_old は、events の内容を、前の日付の書き方（2026/01/02 03:04）で見せる VIEW', '名前を変えた後に、同じ名前の VIEW を作ります。'))] }),
          brief: ['照合で違いがないことを確かめました。画面が使う表を切り替えてください。', '', '・元の表は events_archive という名前にして、残しておきます。', '・まだ直していない古い画面のために、events_old という名前の VIEW を作ります。列は元と同じ（id、user_id、kind、happened_at、value）で、中身は events から。happened_at は前の書き方「2026/01/02 03:04」に戻します。', '・照合に使った migration_check は、もう要らないので消します。', '・途中の状態を誰にも見せないように、1つの取引で行うのがお勧めです（ここでは採点しません）。'],
          starter: 'ALTER TABLE events_old RENAME TO events_archive;',
          guidance: ['名前を変えた後なら、同じ名前で VIEW を作れます。', "replace(happened_at, '-', '/') で、日付の区切りを戻せます。", '古い画面が1つずつ新しい表に移り、使う人がいなくなったら、VIEW と archive を消します。'],
          talk: ['npc:programmer', '画面の担当', '古い画面は3つ残っています。来月には全部直せます。'],
          others: [`ALTER TABLE events_old RENAME TO events_archive; DROP VIEW IF EXISTS migration_check; CREATE VIEW events_old (id, user_id, kind, happened_at, value) AS SELECT id, user_id, kind, substr(happened_at, 1, 4) || '/' || substr(happened_at, 6, 2) || '/' || substr(happened_at, 9), value FROM events`],
          wrong: [answer.replace('ALTER TABLE events_old RENAME TO events_archive;', 'DROP TABLE events_old;'), answer.replace("replace(happened_at, '-', '/') AS happened_at", 'happened_at'), answer.replace('FROM events;', 'FROM events_archive;'), answer.replace('DROP VIEW migration_check;', '')],
        };
      },
    },
  ],
};

export const DATABASE_PROJECTS = [shop, attendance, crm, bulk];
