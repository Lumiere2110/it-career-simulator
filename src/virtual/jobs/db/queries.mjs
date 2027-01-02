// 集計・抽出・修正の業務。元のデータは変更しない。
import { PEOPLE, dayOf, feedback as fb, insert, pad } from '../kit.mjs';

const SAFE = { type: 'unchanged', feedback: fb('元のデータ', '調べるだけの業務ですが、表の中身が変わっています。', '依頼の前と同じデータ', 'SELECT だけで書いてください。') };
// 見本（公開）、境目のデータ、ほかのデータの3つで、正解の SQL と結果を比べる。
const query = ({ data, answer, rowOrder = true, options = {}, comments }) => ({
  answer,
  cases: ['sample', 'edge', 'other'].map((kind, i) => {
    const setup = data(kind);
    return { id: kind, visible: i === 0, setup, checks: [SAFE, { type: 'matches', setup, reference: answer, options: { rowOrder, ...options }, feedback: comments[i] ?? comments.at(-1) }] };
  }),
});
const range = (from, to) => Array.from({ length: to - from + 1 }, (_, i) => from + i);

export const QUERIES = [
  {
    key: 'X-DB-01', title: '月別・区分別の集計', topic: '集計',
    themes: [['sales', 'sold_on', 'amount', 'categories', '売上', '商品区分', ['文具', '雑貨', '食品', '書籍']], ['loans', 'loaned_on', 'copies', 'genres', '貸出冊数', 'ジャンル', ['文学', '科学', '歴史', '絵本']], ['visits', 'visited_on', 'patients', 'departments', '来院者数', '診療科', ['内科', '外科', '眼科', '小児科']]],
    build({ r, theme: [fact, date, value, dim, label, dimLabel, names] }) {
      const first = r.int(1, 9);
      const months = range(first, first + 3).map(month => `2026-${pad(month)}`);
      const data = kind => [
        `CREATE TABLE months (month TEXT PRIMARY KEY); CREATE TABLE ${dim} (id INTEGER PRIMARY KEY, name TEXT NOT NULL);`,
        `CREATE TABLE ${fact} (id INTEGER PRIMARY KEY, ${dim.slice(0, -1)}_id INTEGER NOT NULL REFERENCES ${dim} (id), ${date} TEXT NOT NULL, ${value} INTEGER NOT NULL);`,
        insert('months', months.map(month => [month])), insert(dim, names.map((name, i) => [i + 1, name])),
        insert(fact, kind === 'edge' ? [[1, 1, `${months[0]}-01`, 5], [2, 1, `${months[0]}-28`, 7], [3, 2, `${months[3]}-28`, 1], [4, 4, `2025-${months[1].slice(5)}-10`, 900]]
          : r.list(kind === 'sample' ? 8 : 20, i => [i + 1, r.int(1, 3), `${r.pick(months.slice(0, 3))}-${pad(r.int(1, 28))}`, r.int(1, 50) * 10])),
      ].join('\n');
      const key = `${dim.slice(0, -1)}_id`;
      const answer = `SELECT m.month, d.name, COALESCE(SUM(f.${value}), 0) AS total FROM months m CROSS JOIN ${dim} d
LEFT JOIN ${fact} f ON f.${key} = d.id AND substr(f.${date}, 1, 7) = m.month GROUP BY m.month, d.id, d.name ORDER BY m.month, d.id;`;
      return {
        ...query({ data, answer, comments: [fb('集計の結果', `${label}の表と一致しません。`, 'すべての月と区分の組が1行ずつあり、実績のない組は 0', '月と区分の組を先に作り、そこへ実績を LEFT JOIN で付けます。'), fb('実績のない組と年の違い', '別のデータでは結果が一致しません。', '実績のない組は 0、ほかの年の実績は含まない', '月は「2026-05」のように年を含めて比べてください。')] }),
        brief: [`${label}を、月と${dimLabel}ごとにまとめる SQL を1つ書いてください。`, '', `・列は month、name（${dimLabel}の名前）、total。月、区分の id の順に並べます。`, `・months にある月だけを対象にします。`, '・実績が1件もない月と区分の組も、total を 0 にして出します。'],
        starter: `SELECT substr(${date}, 1, 7) AS month, ${key}, SUM(${value}) AS total\nFROM ${fact}\nGROUP BY month, ${key};`,
        guidance: ['実績の表だけを集計すると、実績のない月や区分の行は出てきません。', 'CROSS JOIN で、月と区分のすべての組を作れます。', 'LEFT JOIN で相手がない行の SUM は NULL です。COALESCE で 0 にします。'],
        talk: ['npc:sales-manager', '依頼した課長', '0 の所が抜けると、表計算の資料とずれてしまうんです。'],
        others: [`SELECT m.month, d.name, (SELECT COALESCE(SUM(${value}), 0) FROM ${fact} f WHERE f.${key} = d.id AND f.${date} LIKE m.month || '-%') AS total FROM months m, ${dim} d ORDER BY m.month, d.id`],
        wrong: [answer.replace('LEFT JOIN', 'JOIN'), answer.replace('COALESCE(SUM(f.' + value + '), 0)', `SUM(f.${value})`), answer.replace(`substr(f.${date}, 1, 7) = m.month`, `substr(f.${date}, 6, 2) = substr(m.month, 6, 2)`)],
      };
    },
  },
  {
    key: 'X-DB-02', title: '区分ごとの上位の抽出', topic: '集計',
    themes: [['products', 'shelf', 'sold', '商品', '売り場'], ['players', 'team', 'points', '選手', 'チーム'], ['articles', 'section', 'views', '記事', '欄']],
    build({ r, theme: [table, group, value, label, groupLabel] }) {
      const top = r.int(2, 3);
      const data = kind => [`CREATE TABLE ${table} (id INTEGER PRIMARY KEY, ${group} TEXT NOT NULL, name TEXT NOT NULL, ${value} INTEGER NOT NULL);`,
        insert(table, kind === 'edge' ? [[1, 'B', 'x', 5], [2, 'B', 'y', 5], [3, 'B', 'z', 5], [4, 'B', 'w', 5], [5, 'A', 'p', 0], [6, 'C', 'q', 9], [7, 'C', 's', 7], [8, 'C', 't', 7], [9, 'C', 'u', 6], [10, 'C', 'v', 3], [11, 'D', 'l', 8], [12, 'D', 'm', 8], [13, 'D', 'n', 5]]
          : r.shuffle(range(1, kind === 'sample' ? 12 : 30)).map(id => [id, r.pick(['A', 'B', 'C']), `${label}${id}`, r.int(1, 12) * 10]))].join('\n');
      const answer = `SELECT ${group}, name, ${value}, position FROM (SELECT ${group}, id, name, ${value}, RANK() OVER (PARTITION BY ${group} ORDER BY ${value} DESC) AS position FROM ${table})
WHERE position <= ${top} ORDER BY ${group}, position, id;`;
      return {
        ...query({ data, answer, comments: [fb('順位', '見本データの結果が一致しません。', `${groupLabel}ごとに ${top} 位までの行`, '順位は全体ではなく、区分の中で数えます。'), fb('同じ値の扱い', '同じ値が並ぶデータで、結果が一致しません。', '同じ値は同じ順位で、その次は人数分だけ飛ぶ。同じ順位の行はすべて出す', 'RANK・DENSE_RANK・ROW_NUMBER の違いを確かめてください。')] }),
        brief: [`${groupLabel}（${group}）ごとに、${value} の多い順で ${top} 位までの${label}を出す SQL を1つ書いてください。`, '', `・列は ${group}、name、${value}、position（順位）。`, '・同じ値は同じ順位にし、次の順位はその分だけ飛ばします（1位、1位、3位）。同じ順位なら、何行でもすべて出します。', `・${group}、順位、id の順に並べます。`],
        starter: `SELECT ${group}, name, ${value}\nFROM ${table}\nORDER BY ${value} DESC\nLIMIT ${top};`,
        guidance: ['LIMIT は結果全体の行数を絞るので、区分ごとには使えません。', 'RANK() OVER (PARTITION BY 区分 ORDER BY 値 DESC) で、区分の中の順位を付けられます。', 'WHERE の中ではウィンドウ関数を使えません。サブクエリか WITH で囲んでから絞ります。'],
        talk: ['npc:planner', '企画担当', `${groupLabel}ごとの目玉を選びたいです。同じ数なら、どちらも候補にします。`],
        others: [`WITH ranked AS (SELECT a.*, 1 + (SELECT count(*) FROM ${table} b WHERE b.${group} = a.${group} AND b.${value} > a.${value}) AS position FROM ${table} a) SELECT ${group}, name, ${value}, position FROM ranked WHERE position < ${top + 1} ORDER BY 1, 4, id`],
        wrong: [answer.replace('RANK()', 'ROW_NUMBER()'), answer.replace('RANK()', 'DENSE_RANK()'), answer.replace(`PARTITION BY ${group} `, '')],
      };
    },
  },
  {
    key: 'X-DB-03', title: '対応が済んでいない依頼の抽出', topic: '複雑な SQL',
    themes: [['requests', 'replies', '問い合わせ', '返信'], ['applications', 'approvals', '申請', '承認'], ['orders', 'shipments', '注文', '発送']],
    build({ r, theme: [parent, child, label, childLabel] }) {
      const limit = dayOf(r.int(180, 300));
      const key = `${parent.slice(0, -1)}_id`;
      const near = Number(limit.slice(8)) > 1 ? limit.slice(0, 8) + pad(Number(limit.slice(8)) - 1) : limit;
      const data = kind => [`CREATE TABLE ${parent} (id INTEGER PRIMARY KEY, title TEXT NOT NULL, created_on TEXT NOT NULL, status TEXT NOT NULL);`, `CREATE TABLE ${child} (id INTEGER PRIMARY KEY, ${key} INTEGER REFERENCES ${parent} (id), done INTEGER NOT NULL);`,
        insert(parent, kind === 'edge' ? [[1, 'a', limit, 'open'], [2, 'b', near, 'open'], [3, 'c', '2025-01-01', 'cancelled'], [4, 'd', '2025-01-01', 'open'], [5, 'e', '2025-01-01', 'open']]
          : range(1, kind === 'sample' ? 8 : 18).map(id => [id, `${label}${id}`, dayOf(r.int(100, 360)), r.chance(1, 4) ? 'cancelled' : 'open']).concat([[90, `${label}90`, '2026-01-05', 'open']])),
        insert(child, kind === 'edge' ? [[1, null, 1], [2, 4, 0], [3, 4, 0], [4, 5, 0], [5, 5, 1]] : r.list(6, i => [i + 1, r.chance(1, 5) ? null : r.int(1, 8), r.int(0, 1)]).concat([[80, null, 1], [81, 90, 0]]))].join('\n');
      const answer = `SELECT p.id, p.title, p.created_on FROM ${parent} p WHERE p.status <> 'cancelled' AND p.created_on < '${limit}'
AND NOT EXISTS (SELECT 1 FROM ${child} c WHERE c.${key} = p.id AND c.done = 1) ORDER BY p.created_on, p.id;`;
      return {
        ...query({ data, answer, comments: [fb('抽出の条件', '見本データの結果が一致しません。', `完了した${childLabel}が1件もない${label}`, `${childLabel}の行があっても、done が 0 なら完了していません。`), fb('境目と空の値', '別のデータでは、行が足りないか、余分に出ています。', `${limit} より前に作られ、取り消されておらず、完了した${childLabel}のない${label}が1行ずつ`, '基準の日の当日は含みません。相手の id が NULL の行があっても、正しく動くか確かめてください。')] }),
        brief: [`${limit} より前に作られ、まだ完了していない${label}を一覧にしてください。`, '', `・列は id、title、created_on。古い順に、同じ日なら id の順に並べます。`, `・${child} に done = 1 の行が1件でもあれば完了です。`, '・status が cancelled のものは除きます。', `・${child} の ${key} は、取り込みの都合で NULL のことがあります。`],
        starter: `SELECT p.id, p.title, p.created_on\nFROM ${parent} p\nJOIN ${child} c ON c.${key} = p.id\nWHERE c.done = 0;`,
        guidance: ['「完了していない」には、行がない場合と、あっても done が 0 の場合があります。', 'NOT EXISTS なら、条件に合う行が1件もないことをそのまま書けます。', 'NOT IN の中に NULL があると、結果は 0 行になります。'],
        talk: ['npc:operations', '運用担当', '対応の漏れを今週中になくしたいので、古いものから順に見せてください。'],
        others: [`SELECT p.id, p.title, p.created_on FROM ${parent} p LEFT JOIN ${child} c ON c.${key} = p.id AND c.done = 1 WHERE c.id IS NULL AND p.status = 'open' AND p.created_on < '${limit}' ORDER BY p.created_on, p.id`],
        wrong: [answer.replace('created_on <', 'created_on <='), answer.replace(`NOT EXISTS (SELECT 1 FROM ${child} c WHERE c.${key} = p.id AND c.done = 1)`, `p.id NOT IN (SELECT ${key} FROM ${child} WHERE done = 1)`), answer.replace(' AND c.done = 1', '')],
      };
    },
  },
  {
    key: 'X-DB-04', title: '時間の重なりの検出', topic: '複雑な SQL',
    themes: [['reservations', 'room', '会議室の予約'], ['rentals', 'car', '社用車の貸出'], ['shifts', 'staff', '担当者の割り当て']],
    build({ r, theme: [table, resource, label] }) {
      const time = minutes => `${pad(9 + Math.floor(minutes / 60))}:${pad(minutes % 60)}`;
      const data = kind => [`CREATE TABLE ${table} (id INTEGER PRIMARY KEY, ${resource} TEXT NOT NULL, starts_at TEXT NOT NULL, ends_at TEXT NOT NULL, cancelled INTEGER NOT NULL DEFAULT 0, CHECK (starts_at < ends_at));`,
        insert(table, (kind === 'edge' ? [['A', 0, 60, 0], ['A', 60, 120, 0], ['A', 30, 45, 0], ['B', 0, 60, 0], ['A', 0, 60, 1], ['C', 0, 30, 0], ['C', 0, 30, 0], ['C', 10, 20, 0]]
          : [['A', 0, 60, 0], ['A', 30, 90, 0], ['B', 30, 90, 0], ...r.list(kind === 'sample' ? 6 : 16, () => { const start = r.int(0, 14) * 30; return [r.pick(['A', 'B', 'C']), start, start + r.int(1, 4) * 30, r.chance(1, 5) ? 1 : 0]; })])
          .map(([name, from, to, cancelled], i) => [i + 1, name, `2026-12-10 ${time(from)}`, `2026-12-10 ${time(to)}`, cancelled]))].join('\n');
      const answer = `SELECT a.${resource}, a.id AS first_id, b.id AS second_id FROM ${table} a JOIN ${table} b ON a.${resource} = b.${resource} AND a.id < b.id AND a.starts_at < b.ends_at AND b.starts_at < a.ends_at
WHERE a.cancelled = 0 AND b.cancelled = 0 ORDER BY a.id, b.id;`;
      return {
        ...query({ data, answer, comments: [fb('重なりの判定', '見本データの結果が一致しません。', '時間が一部でも重なる組が、1回ずつ', '同じ組が逆順でもう一度出ていないか、自分自身と組になっていないかを確かめてください。'), fb('境目の時刻', '終了と開始が同じ時刻の予約や、すっぽり含まれる予約で、結果が一致しません。', '10:00 に終わる予約と 10:00 に始まる予約は重ならない。含まれる場合も重なる', '「自分の開始 < 相手の終了」と「相手の開始 < 自分の終了」の両方で判定できます。')] }),
        brief: [`${label}に、時間が重なっている組がないか調べてください。`, '', `・列は ${resource}、first_id（小さい id）、second_id（大きい id）。first_id、second_id の順に並べます。`, `・同じ ${resource} で、時間が少しでも重なる組を、1組につき1行だけ出します。`, '・片方の終了と、もう片方の開始が同じ時刻なら、重なりではありません。', '・cancelled が 1 のものは除きます。'],
        starter: `SELECT a.${resource}, a.id AS first_id, b.id AS second_id\nFROM ${table} a\nJOIN ${table} b ON a.${resource} = b.${resource}\nWHERE a.starts_at = b.starts_at;`,
        guidance: ['同じ表に別の名前を2つ付けて結合すると、行どうしを比べられます。', 'a.id < b.id とすれば、自分自身との組と、逆順の組を除けます。', '2つの期間が重なるのは、どちらも相手が終わる前に始まっているときです。'],
        talk: ['npc:general-affairs', '総務担当', '同じ時間に2組入っていて、当日に困ったことがあります。'],
        others: [`WITH active AS (SELECT * FROM ${table} WHERE cancelled = 0) SELECT a.${resource}, a.id AS first_id, b.id AS second_id FROM active a, active b WHERE a.id < b.id AND a.${resource} = b.${resource} AND NOT (a.ends_at <= b.starts_at OR b.ends_at <= a.starts_at) ORDER BY 2, 3`],
        wrong: [answer.replace('a.starts_at < b.ends_at', 'a.starts_at <= b.ends_at').replace('b.starts_at < a.ends_at', 'b.starts_at <= a.ends_at'), answer.replace('a.id < b.id', 'a.id <> b.id'), answer.replace('a.starts_at < b.ends_at AND b.starts_at < a.ends_at', 'b.starts_at BETWEEN a.starts_at AND a.ends_at'), answer.replace(' AND b.cancelled = 0', '')],
      };
    },
  },
  {
    key: 'X-DB-05', title: '階層をたどる集計', topic: '複雑な SQL',
    themes: [['departments', 'expenses', '部署', '経費', ['本社', '営業部', '開発部', '営業1課', '営業2課', '基盤課', '応用課', '応用1係']], ['folders', 'files', 'フォルダー', '容量', ['共有', '営業', '開発', '見積', '契約', '設計', '試験', '結果']], ['areas', 'orders', '地域', '受注額', ['全国', '東日本', '西日本', '関東', '東北', '近畿', '九州', '沖縄']]],
    build({ r, theme: [table, fact, label, valueLabel, names] }) {
      const parents = [null, 1, 1, 2, 2, 3, 3, 7];
      const key = `${table.slice(0, -1)}_id`;
      const data = kind => [`CREATE TABLE ${table} (id INTEGER PRIMARY KEY, name TEXT NOT NULL, parent_id INTEGER REFERENCES ${table} (id)); CREATE TABLE ${fact} (id INTEGER PRIMARY KEY, ${key} INTEGER NOT NULL REFERENCES ${table} (id), amount INTEGER NOT NULL);`,
        insert(table, kind === 'edge' ? [[1, 'x', null], [5, 'y', 1], [9, 'z', 5], [10, 'w', 9], [11, 'v', 10], [20, 'u', null]] : names.map((name, i) => [i + 1, name, parents[i]])),
        insert(fact, kind === 'edge' ? [[1, 11, 7], [2, 1, 1], [3, 9, 2]] : r.list(kind === 'sample' ? 8 : 20, i => [i + 1, r.int(1, 8), r.int(1, 40) * 100]))].join('\n');
      const answer = `WITH RECURSIVE tree (top_id, id) AS (SELECT id, id FROM ${table} UNION ALL SELECT t.top_id, d.id FROM tree t JOIN ${table} d ON d.parent_id = t.id)
SELECT p.id, p.name, COALESCE(SUM(f.amount), 0) AS total FROM ${table} p JOIN tree t ON t.top_id = p.id LEFT JOIN ${fact} f ON f.${key} = t.id GROUP BY p.id, p.name ORDER BY p.id;`;
      return {
        ...query({ data, answer, comments: [fb('集計の範囲', '見本データの結果が一致しません。', `自分と、その下にあるすべての${label}の合計`, '直接の子だけでなく、孫やその下も含めます。'), fb('深い階層', '階層が深いデータや、頂点が2つあるデータでは、結果が一致しません。', '何段あっても、すべて合計される', 'JOIN の回数を決めて書くと、それより深い段を見落とします。WITH RECURSIVE を使ってください。')] }),
        brief: [`${label}ごとに、自分と、その下にあるすべての${label}を合わせた${valueLabel}の合計を出してください。`, '', '・列は id、name、total。id の順に並べます。', `・${table}.parent_id が、1つ上の${label}です。段の数は決まっていません。`, `・${valueLabel}がない${label}は 0 にします。`],
        starter: `SELECT p.id, p.name, SUM(f.amount) AS total\nFROM ${table} p\nJOIN ${fact} f ON f.${key} = p.id\nGROUP BY p.id, p.name;`,
        guidance: ['WITH RECURSIVE は、前の結果に次の段を足すことを、増えなくなるまで繰り返します。', '「頂点の id」と「たどり着いた id」を組にしておくと、あとで頂点ごとに集計できます。', '最初の行に、自分自身の組（id, id）を入れます。'],
        talk: ['npc:accounting', '経理担当', `上の${label}を見れば、下の分も全部入っている表が欲しいです。`],
        others: [`SELECT p.id, p.name, (WITH RECURSIVE below (id) AS (SELECT p.id UNION SELECT d.id FROM ${table} d JOIN below b ON d.parent_id = b.id) SELECT COALESCE(SUM(amount), 0) FROM ${fact} WHERE ${key} IN (SELECT id FROM below)) AS total FROM ${table} p ORDER BY p.id`],
        wrong: [`SELECT p.id, p.name, COALESCE(SUM(f.amount), 0) AS total FROM ${table} p LEFT JOIN ${table} c ON c.id = p.id OR c.parent_id = p.id LEFT JOIN ${fact} f ON f.${key} = c.id GROUP BY p.id, p.name ORDER BY p.id`, answer.replace('LEFT JOIN', 'JOIN')],
      };
    },
  },
  {
    key: 'X-DB-06', title: '累計と移動平均', topic: '集計',
    themes: [['daily_sales', 'store', 'amount', '店舗の売上'], ['power_usage', 'building', 'kwh', '建物の電力使用量'], ['web_access', 'site', 'hits', 'サイトの閲覧数']],
    build({ r, theme: [table, group, value, label] }) {
      const width = r.int(3, 5);
      const data = kind => [`CREATE TABLE ${table} (${group} TEXT NOT NULL, day TEXT NOT NULL, ${value} INTEGER NOT NULL, PRIMARY KEY (${group}, day));`,
        insert(table, r.shuffle(kind === 'edge' ? [['A', '2026-12-01', 1], ['A', '2026-12-09', 2], ['A', '2027-01-01', 4], ['A', '2027-01-02', 8], ['A', '2027-01-03', 16], ['A', '2027-01-04', 32], ['A', '2027-01-05', 64], ['B', '2026-12-31', 5]]
          : ['東', '西', '南'].slice(0, kind === 'sample' ? 2 : 3).flatMap(name => range(1, 7).map(day => [name, `2026-11-${pad(day)}`, r.int(1, 30) * 10]))))].join('\n');
      const answer = `SELECT ${group}, day, ${value}, SUM(${value}) OVER (PARTITION BY ${group} ORDER BY day) AS running_total,
ROUND(AVG(${value}) OVER (PARTITION BY ${group} ORDER BY day ROWS BETWEEN ${width - 1} PRECEDING AND CURRENT ROW), 1) AS moving_average FROM ${table} ORDER BY ${group}, day;`;
      return {
        ...query({ data, answer, options: { tolerance: 1e-6 }, comments: [fb('累計と移動平均', '見本データの結果が一致しません。', `${group}ごとに計算し、移動平均はその行を含む直近 ${width} 件`, 'PARTITION BY と ORDER BY、計算する行の範囲を確かめてください。'), fb('記録のない日', '日付が飛んでいるデータや、件数が足りない最初のほうの行で、結果が一致しません。', `日数ではなく記録 ${width} 件で計算し、足りなければある分だけで平均する`, '範囲は ROWS BETWEEN ... PRECEDING で、行数で決めてください。')] }),
        brief: [`${label}の動きを見る表を作ってください。元の行は1行も減らしません。`, '', `・列は ${group}、day、${value}、running_total、moving_average。${group}、day の順に並べます。`, `・running_total は、その${group}の最初の記録からその日までの累計です。`, `・moving_average は、その日を含む直近 ${width} 件の記録の平均で、小数第1位に四捨五入します。${width} 件に足りなければ、ある分だけで計算します。`],
        starter: `SELECT ${group}, day, ${value}\nFROM ${table}\nORDER BY ${group}, day;`,
        guidance: ['ウィンドウ関数は、行をまとめずに、前後の行を使って計算します。', `SUM(...) OVER (PARTITION BY ${group} ORDER BY day) で累計になります。`, `直近 ${width} 件は ROWS BETWEEN ${width - 1} PRECEDING AND CURRENT ROW です。`],
        talk: ['npc:analyst', '分析担当', '日ごとの波が大きいので、ならした動きも一緒に見たいです。'],
        others: [`SELECT a.${group}, a.day, a.${value}, (SELECT SUM(${value}) FROM ${table} b WHERE b.${group} = a.${group} AND b.day <= a.day) AS running_total, (SELECT ROUND(AVG(${value}), 1) FROM (SELECT ${value} FROM ${table} b WHERE b.${group} = a.${group} AND b.day <= a.day ORDER BY day DESC LIMIT ${width})) AS moving_average FROM ${table} a ORDER BY 1, 2`],
        wrong: [answer.replace(`${width - 1} PRECEDING`, `${width} PRECEDING`), answer.replaceAll(`PARTITION BY ${group} `, ''), answer.replace(` ROWS BETWEEN ${width - 1} PRECEDING AND CURRENT ROW`, '')],
      };
    },
  },
  {
    key: 'X-DB-07', title: '連続した日数の調査', topic: '複雑な SQL',
    themes: [['logins', 'member', 'ログイン', '会員'], ['attendances', 'employee', '出勤', '社員'], ['failures', 'machine', '異常の記録', '機械']],
    build({ r, theme: [table, who, label, whoLabel] }) {
      const data = kind => {
        const days = kind === 'edge' ? [['B', '2026-12-30'], ['B', '2026-12-31'], ['B', '2027-01-01'], ['B', '2027-01-02'], ['A', '2026-02-27'], ['A', '2026-02-28'], ['A', '2026-03-01'], ['A', '2026-03-01'], ['C', '2026-05-05']]
          : (kind === 'sample' ? ['青木', '井上'] : PEOPLE.slice(0, 5)).flatMap(name => range(1, 20).filter(() => r.chance(3, 5)).flatMap(day => r.chance(1, 5) ? [[name, dayOf(day + 80)], [name, dayOf(day + 80)]] : [[name, dayOf(day + 80)]]).concat([[name, dayOf(120)]]));
        return [`CREATE TABLE ${table} (id INTEGER PRIMARY KEY, ${who} TEXT NOT NULL, happened_on TEXT NOT NULL);`, insert(table, r.shuffle(days).map((row, i) => [i + 1, ...row]))].join('\n');
      };
      const answer = `WITH days AS (SELECT DISTINCT ${who}, happened_on FROM ${table}),
marked AS (SELECT ${who}, CAST(julianday(happened_on) AS INTEGER) - ROW_NUMBER() OVER (PARTITION BY ${who} ORDER BY happened_on) AS island FROM days),
runs AS (SELECT ${who}, COUNT(*) AS length FROM marked GROUP BY ${who}, island)
SELECT ${who}, MAX(length) AS longest FROM runs GROUP BY ${who} ORDER BY longest DESC, ${who};`;
      return {
        ...query({ data, answer, comments: [fb('連続の数え方', '見本データの結果が一致しません。', `${whoLabel}ごとの、いちばん長い連続日数`, '記録の件数ではなく、途切れずに続いた日数です。同じ日に2回あっても1日です。'), fb('月や年の変わり目', '月末や年末をまたぐデータで、結果が一致しません。', '2月28日と3月1日、12月31日と1月1日も連続', '日付の文字ではなく、日数に直した差で調べてください。')] }),
        brief: [`${whoLabel}ごとに、${label}が途切れずに続いた、いちばん長い日数を調べてください。`, '', `・列は ${who}、longest。longest の大きい順、同じなら ${who} の順に並べます。`, '・同じ日に何回記録があっても、1日と数えます。', '・月や年をまたいでも、続いていれば連続です。'],
        starter: `SELECT ${who}, COUNT(*) AS longest\nFROM ${table}\nGROUP BY ${who};`,
        guidance: ['先に、同じ日の重複を DISTINCT で除きます。', '日付を日数に直し（julianday）、日付順の連番を引くと、続いている間は同じ値になります。', 'その値ごとに数えると、ひと続きの長さが分かります。'],
        talk: ['npc:planner', '依頼した担当者', '合計の日数ではなく、続いた長さを見たいんです。'],
        others: [`WITH RECURSIVE days AS (SELECT DISTINCT ${who}, happened_on FROM ${table}), walk (${who}, day, length) AS (SELECT ${who}, happened_on, 1 FROM days UNION ALL SELECT d.${who}, d.happened_on, w.length + 1 FROM walk w JOIN days d ON d.${who} = w.${who} AND d.happened_on = date(w.day, '+1 day')) SELECT ${who}, MAX(length) AS longest FROM walk GROUP BY ${who} ORDER BY longest DESC, ${who}`],
        wrong: [answer.replace('SELECT DISTINCT', 'SELECT'), answer.replace('CAST(julianday(happened_on) AS INTEGER)', "CAST(replace(happened_on, '-', '') AS INTEGER)"), answer.replace('MAX(length)', 'SUM(length)')],
      };
    },
  },
  {
    key: 'X-DB-08', title: '状態ごとのクロス集計', topic: '集計',
    themes: [['tickets', 'assignee', '担当者', ['open', 'doing', 'done']], ['deliveries', 'area', '配達の地域', ['waiting', 'moving', 'arrived']], ['inspections', 'line', '検査ライン', ['passed', 'retry', 'failed']]],
    build({ r, theme: [table, group, label, states] }) {
      const data = kind => [`CREATE TABLE ${table} (id INTEGER PRIMARY KEY, ${group} TEXT, state TEXT NOT NULL);`,
        insert(table, kind === 'edge' ? [[1, null, states[0]], [2, null, states[2]], [3, 'Z', 'unknown'], [4, 'A', states[1]], [5, 'A', states[1]]] : r.list(kind === 'sample' ? 12 : 40, i => [i + 1, r.chance(1, 8) ? null : r.pick(PEOPLE.slice(0, 4)), r.pick(states)]))].join('\n');
      const name = `COALESCE(${group}, '未定')`;
      const answer = `SELECT ${name} AS ${group}_name, ${states.map(state => `SUM(CASE WHEN state = '${state}' THEN 1 ELSE 0 END) AS ${state}`).join(', ')}, COUNT(*) AS total FROM ${table} GROUP BY ${name} ORDER BY total DESC, ${group}_name;`;
      return {
        ...query({ data, answer, comments: [fb('縦横の集計', '見本データの結果が一致しません。', `${label}が1行ずつ、状態ごとの件数が列に並ぶ`, '状態ごとの列は、CASE で 1 か 0 にしてから足します。'), fb('当てはまらない値', '未定の行や、3つ以外の状態があるデータで、結果が一致しません。', `${group} が NULL なら「未定」、3つ以外の状態も total には入る。件数がない列は 0`, 'SUM は、対象がないと NULL になることがあります。total は全部の行を数えてください。')] }),
        brief: [`${label}ごとに、状態別の件数を横に並べた表を作ってください。`, '', `・列は ${group}_name、${states.join('、')}、total。total の多い順、同じなら ${group}_name の順に並べます。`, `・${group} が NULL の行は「未定」にまとめます。`, '・件数がない所は 0 にします。', '・total は、3つ以外の状態も含めた全部の件数です。'],
        starter: `SELECT ${group}, state, COUNT(*) AS total\nFROM ${table}\nGROUP BY ${group}, state;`,
        guidance: ['GROUP BY は、行にしたいもの（ここでは' + label + '）だけにします。', `SUM(CASE WHEN state = '${states[0]}' THEN 1 ELSE 0 END) で、その状態だけを数えられます。`, 'NULL は GROUP BY でひとまとまりになります。表示の名前は COALESCE で付けます。'],
        talk: ['npc:team-lead', 'チームの主任', '毎朝の打ち合わせで、ひと目で見られる表にしたいです。'],
        others: [`SELECT ${name} AS ${group}_name, ${states.map(state => `COUNT(*) FILTER (WHERE state = '${state}') AS ${state}`).join(', ')}, COUNT(*) AS total FROM ${table} GROUP BY 1 ORDER BY total DESC, 1`],
        wrong: [answer.replace('COUNT(*) AS total', `${states.map(state => `SUM(state = '${state}')`).join(' + ')} AS total`), answer.replaceAll(' ELSE 0', ''), answer.replaceAll(name, group)],
      };
    },
  },
  {
    key: 'X-DB-09', title: '中央値と平均の比較', topic: '集計',
    themes: [['responses', 'service', 'milliseconds', '応答時間'], ['salaries', 'job', 'yen', '支給額'], ['repairs', 'maker', 'minutes', '修理時間']],
    build({ r, theme: [table, group, value, label] }) {
      const data = kind => [`CREATE TABLE ${table} (id INTEGER PRIMARY KEY, ${group} TEXT NOT NULL, ${value} INTEGER);`,
        insert(table, kind === 'edge' ? [[1, 'one', 7], [2, 'two', 1], [3, 'two', 4], [4, 'same', 5], [5, 'same', 5], [6, 'same', 9], [7, 'same', 5], [8, 'gap', null], [9, 'gap', 3], [10, 'gap', 100], [11, 'gap', 4]]
          : ['A', 'B', 'C'].flatMap((name, n) => r.list((kind === 'sample' ? 4 : 9) + n, () => [name, r.int(1, 60) * 5])).map((row, i) => [i + 1, ...row]))].join('\n');
      const answer = `WITH ordered AS (SELECT ${group}, ${value}, ROW_NUMBER() OVER (PARTITION BY ${group} ORDER BY ${value}) AS position, COUNT(*) OVER (PARTITION BY ${group}) AS size FROM ${table} WHERE ${value} IS NOT NULL)
SELECT ${group}, ROUND(AVG(CASE WHEN position IN ((size + 1) / 2, (size + 2) / 2) THEN ${value} END), 1) AS median, ROUND(AVG(${value}), 1) AS average FROM ordered GROUP BY ${group} ORDER BY ${group};`;
      return {
        ...query({ data, answer, options: { tolerance: 1e-6 }, comments: [fb('中央値', '見本データの結果が一致しません。', '小さい順に並べた真ん中の値', `平均とは別に、${group}ごとに順番を付けて、真ん中を選んでください。`), fb('偶数件と NULL', '件数が偶数のデータや、NULL を含むデータで、結果が一致しません。', '偶数件なら真ん中の2つの平均。NULL は数えない', '件数を n とすると、(n + 1) / 2 番目と (n + 2) / 2 番目の平均で、どちらの場合も求められます。')] }),
        brief: [`${label}の中央値と平均を、${group}ごとに出してください。極端な値に平均が引っ張られていないかを見ます。`, '', `・列は ${group}、median、average。どちらも小数第1位に四捨五入し、${group}の順に並べます。`, '・件数が偶数なら、真ん中の2つの平均を中央値にします。', `・${value} が NULL の行は、計算に含めません。`],
        starter: `SELECT ${group}, AVG(${value}) AS average\nFROM ${table}\nGROUP BY ${group};`,
        guidance: ['SQLite に中央値の関数はありません。順番を付けて、真ん中を選びます。', 'ROW_NUMBER() で順番、COUNT(*) OVER で件数を、行を残したまま付けられます。', '整数どうしの割り算は、端数を切り捨てます。'],
        talk: ['npc:analyst', '分析担当', '平均だけだと、1件の大きな値で印象が変わってしまいます。'],
        others: [`WITH t AS (SELECT ${group}, ${value}, ROW_NUMBER() OVER (PARTITION BY ${group} ORDER BY ${value}, id) AS up, ROW_NUMBER() OVER (PARTITION BY ${group} ORDER BY ${value} DESC, id DESC) AS down FROM ${table} WHERE ${value} IS NOT NULL) SELECT ${group}, ROUND(AVG(CASE WHEN abs(up - down) <= 1 THEN ${value} END), 1) AS median, ROUND(AVG(${value}), 1) AS average FROM t GROUP BY ${group} ORDER BY ${group}`],
        wrong: [answer.replace('IN ((size + 1) / 2, (size + 2) / 2)', '= (size + 1) / 2'), answer.replace(` WHERE ${value} IS NOT NULL`, '')],
      };
    },
  },
  {
    key: 'X-DB-10', title: '前月との比較', topic: '複雑な SQL',
    themes: [['revenues', 'branch', 'amount', '支店の売上'], ['registrations', 'plan', 'members', 'プランの加入者数'], ['shipments', 'factory', 'boxes', '工場の出荷数']],
    build({ r, theme: [table, group, value, label] }) {
      const data = kind => {
        const rows = kind === 'edge' ? [['A', '2025-12', 10], ['A', '2026-01', 30], ['A', '2026-03', 50], ['B', '2026-02', 0], ['B', '2026-03', 8]]
          : ['北', '南', '東'].flatMap(name => range(1, 9).filter(month => month === 3 || month === 5 || r.chance(3, 4)).filter(month => !(name === '北' && month === 4)).map(month => [name, `2026-${pad(month)}`, r.int(2, 40) * 10]));
        return [`CREATE TABLE ${table} (${group} TEXT NOT NULL, month TEXT NOT NULL, ${value} INTEGER NOT NULL, PRIMARY KEY (${group}, month));`, insert(table, r.shuffle(rows))].join('\n');
      };
      const answer = `SELECT n.${group}, n.month, n.${value}, n.${value} - p.${value} AS difference, ROUND(100.0 * (n.${value} - p.${value}) / NULLIF(p.${value}, 0), 1) AS rate
FROM ${table} n LEFT JOIN ${table} p ON p.${group} = n.${group} AND p.month = strftime('%Y-%m', n.month || '-01', '-1 month') ORDER BY n.${group}, n.month;`;
      return {
        ...query({ data, answer, options: { tolerance: 1e-6 }, comments: [fb('前月差', '見本データの結果が一致しません。', '1か月前の記録との差。1か月前の記録がなければ NULL', '1つ前の行が、必ず1か月前とは限りません。'), fb('年の変わり目と 0', '1月のデータや、前月が 0 のデータで、結果が一致しません。', '1月の前月は前の年の12月。前月が 0 なら増減率は NULL', '月の計算は date や strftime に任せ、0 での割り算は NULLIF で避けてください。')] }),
        brief: [`${label}を、前の月と比べる表を作ってください。`, '', `・列は ${group}、month、${value}、difference（前月との差）、rate（前月からの増減率。％、小数第1位）。${group}、month の順に並べます。`, '・記録のない月があります。比べるのは「1つ前の記録」ではなく「1か月前」で、なければ difference と rate は NULL にします。', '・前月が 0 のときも、rate は NULL にします。'],
        starter: `SELECT ${group}, month, ${value},\n  ${value} - LAG(${value}) OVER (PARTITION BY ${group} ORDER BY month) AS difference\nFROM ${table}\nORDER BY ${group}, month;`,
        guidance: ['LAG は1つ前の行を見ます。月が抜けていると、2か月前と比べてしまいます。', '同じ表を LEFT JOIN し、結合の条件を「1か月前の月」にします。', "strftime('%Y-%m', month || '-01', '-1 month') で、1か月前を求められます。"],
        talk: ['npc:sales-manager', '依頼した課長', '休んだ月の次が、急に伸びたように見えるのは困ります。'],
        others: [`SELECT ${group}, month, ${value}, CASE WHEN gap = 1 THEN ${value} - before END AS difference, CASE WHEN gap = 1 AND before <> 0 THEN ROUND((${value} - before) * 100.0 / before, 1) END AS rate FROM (SELECT *, LAG(${value}) OVER w AS before, (substr(month, 1, 4) * 12 + substr(month, 6)) - LAG(substr(month, 1, 4) * 12 + substr(month, 6)) OVER w AS gap FROM ${table} WINDOW w AS (PARTITION BY ${group} ORDER BY month)) ORDER BY ${group}, month`],
        wrong: [answer.replace('LEFT JOIN', 'JOIN'), answer.replace('100.0 *', '100 *'), `SELECT ${group}, month, ${value}, ${value} - LAG(${value}) OVER w AS difference, ROUND(100.0 * (${value} - LAG(${value}) OVER w) / NULLIF(LAG(${value}) OVER w, 0), 1) AS rate FROM ${table} WINDOW w AS (PARTITION BY ${group} ORDER BY month) ORDER BY ${group}, month`],
      };
    },
  },
  {
    key: 'X-DB-11', title: '二重に数える集計の修正', topic: 'SQL の修正',
    themes: [['orders', 'order_items', 'payments', '注文', '明細', '入金'], ['projects', 'tasks', 'invoices', '案件', '作業', '請求'], ['trips', 'stays', 'tickets', '出張', '宿泊', '切符']],
    build({ r, theme: [table, left, right, label, leftLabel, rightLabel] }) {
      const key = `${table.slice(0, -1)}_id`;
      const data = kind => {
        const size = kind === 'sample' ? 4 : 9;
        const child = (list, skip) => list.filter(id => id !== skip).flatMap(id => r.list(r.int(1, 3), () => [id, r.int(1, 20) * 100])).map((row, i) => [i + 1, ...row]);
        const ids = range(1, size);
        const rows = kind === 'edge' ? [[[1, 1, 100], [2, 1, 100], [3, 3, 50]], [[1, 1, 200], [2, 1, 200], [3, 2, 70]]] : [[...child(ids, 2), [91, 1, 300], [92, 1, 300]], [...child(ids, 3), [91, 1, 500], [92, 1, 500]]];
        return [`CREATE TABLE ${table} (id INTEGER PRIMARY KEY, title TEXT NOT NULL); CREATE TABLE ${left} (id INTEGER PRIMARY KEY, ${key} INTEGER NOT NULL REFERENCES ${table} (id), amount INTEGER NOT NULL); CREATE TABLE ${right} (id INTEGER PRIMARY KEY, ${key} INTEGER NOT NULL REFERENCES ${table} (id), amount INTEGER NOT NULL);`,
          insert(table, (kind === 'edge' ? range(1, 4) : ids).map(id => [id, `${label}${id}`])), insert(left, rows[0]), insert(right, rows[1])].join('\n');
      };
      const starter = `SELECT p.id, p.title, SUM(a.amount) AS ${left}_total, SUM(b.amount) AS ${right}_total\nFROM ${table} p\nJOIN ${left} a ON a.${key} = p.id\nJOIN ${right} b ON b.${key} = p.id\nGROUP BY p.id, p.title\nORDER BY p.id;`;
      const answer = `SELECT p.id, p.title, COALESCE(a.total, 0) AS ${left}_total, COALESCE(b.total, 0) AS ${right}_total FROM ${table} p
LEFT JOIN (SELECT ${key}, SUM(amount) AS total FROM ${left} GROUP BY ${key}) a ON a.${key} = p.id LEFT JOIN (SELECT ${key}, SUM(amount) AS total FROM ${right} GROUP BY ${key}) b ON b.${key} = p.id ORDER BY p.id;`;
      return {
        ...query({ data, answer, comments: [fb('合計', `${leftLabel}と${rightLabel}の合計が、実際より大きくなっています。`, 'それぞれの表を1回ずつ足した合計', `${leftLabel}2行と${rightLabel}2行を結合すると 4 行になります。結合する前に集計してください。`), fb('片方がない行', `${leftLabel}か${rightLabel}がないデータや、同じ金額が2行あるデータで、結果が一致しません。`, `すべての${label}が1行ずつ出て、ない側は 0`, 'DISTINCT で消すと、本当に同じ金額の2行まで1行になります。')] }),
        brief: [`${label}ごとの合計を出す SQL に、「金額が多すぎる」という指摘がありました。直してください。`, '', `・列は id、title、${left}_total（${leftLabel}の合計）、${right}_total（${rightLabel}の合計）。id の順に並べます。`, `・${leftLabel}や${rightLabel}が1件もない${label}も、合計を 0 にして出します。`],
        starter,
        guidance: [`まず、合計が多い${label}を1つ選び、GROUP BY を外して結合の結果を見てみましょう。`, '1対多の表を2つ結合すると、組み合わせの数だけ行が増えます。', '表ごとに先に GROUP BY で1行にまとめてから、結合します。'],
        talk: ['npc:accounting', '経理担当', `${rightLabel}が2回に分かれた${label}だけ、金額が倍になっているようです。`],
        others: [`SELECT id, title, (SELECT COALESCE(SUM(amount), 0) FROM ${left} a WHERE a.${key} = p.id) AS ${left}_total, (SELECT TOTAL(amount) FROM ${right} b WHERE b.${key} = p.id) AS ${right}_total FROM ${table} p ORDER BY id`],
        wrong: [starter.replaceAll('SUM(', 'SUM(DISTINCT '), answer.replaceAll('LEFT JOIN', 'JOIN')],
      };
    },
  },
  {
    key: 'X-DB-12', title: '空の値を含む集計の修正', topic: 'SQL の修正',
    themes: [['surveys', 'department', 'score', '満足度の回答', '無回答'], ['measurements', 'sensor', 'value', '測定値', '欠測'], ['reviews', 'item', 'stars', '評価', '未評価']],
    build({ r, theme: [table, group, value, label, missing] }) {
      const data = kind => [`CREATE TABLE ${table} (id INTEGER PRIMARY KEY, ${group} TEXT NOT NULL, ${value} INTEGER);`,
        insert(table, kind === 'edge' ? [[1, 'A', null], [2, 'A', null], [3, 'B', 0], [4, 'B', 5], [5, 'C', 1], [6, 'C', 2], [7, 'C', 2], [8, 'C', null]] : r.list(kind === 'sample' ? 10 : 30, i => [i + 1, r.pick(['第1', '第2', '第3']), r.chance(1, 3) ? null : r.int(1, 5)]).concat([[90, '第1', null], [91, '第1', 4], [92, '第1', 3]]))].join('\n');
      const starter = `SELECT ${group}, COUNT(*) AS answered, SUM(${value}) / COUNT(*) AS average\nFROM ${table}\nWHERE ${value} <> NULL\nGROUP BY ${group}\nORDER BY ${group};`;
      const answer = `SELECT ${group}, COUNT(${value}) AS answered, COUNT(*) - COUNT(${value}) AS missing, ROUND(AVG(${value}), 2) AS average FROM ${table} GROUP BY ${group} ORDER BY ${group};`;
      return {
        ...query({ data, answer, options: { tolerance: 1e-6 }, comments: [fb('件数と平均', '見本データの結果が一致しません。', `${missing}（NULL）を除いた件数と平均`, 'NULL との比較は、= や <> ではなく IS NULL を使います。整数どうしの割り算にも注意してください。'), fb('0 と NULL の区別', `全部が${missing}のデータや、0 を含むデータで、結果が一致しません。`, `0 は値として数え、全部が${missing}なら平均は NULL で、行は残る`, 'NULL を 0 に置き換えると、平均が下がります。')] }),
        brief: [`${label}を${group}ごとに集計する SQL が、1行も返しません。直したうえで、${missing}の件数も出してください。`, '', `・列は ${group}、answered（値のある件数）、missing（${missing}の件数）、average（値のあるものだけの平均。小数第2位に四捨五入）。${group}の順に並べます。`, `・全部が${missing}の${group}も出し、平均は NULL にします。`],
        starter,
        guidance: [`WHERE ${value} <> NULL は、どの行でも真になりません。`, 'COUNT(*) は行数、COUNT(列) は NULL でない件数です。', 'AVG は NULL を除いて計算し、小数で返します。'],
        talk: ['npc:analyst', '分析担当', `${missing}が多い所は、平均だけを見ても判断できないので、件数も知りたいです。`],
        others: [`SELECT ${group}, SUM(${value} IS NOT NULL) AS answered, SUM(${value} IS NULL) AS missing, ROUND(SUM(${value}) * 1.0 / NULLIF(COUNT(${value}), 0), 2) AS average FROM ${table} GROUP BY ${group} ORDER BY ${group}`],
        wrong: [answer.replace(`AVG(${value})`, `AVG(COALESCE(${value}, 0))`), answer.replace(`FROM ${table}`, `FROM ${table} WHERE ${value} IS NOT NULL`), answer.replace(`AVG(${value})`, `SUM(${value}) / COUNT(${value})`)],
      };
    },
  },
  {
    key: 'X-DB-22', title: '取り込みデータの品質調査', topic: 'データ品質',
    themes: [['customers_raw', 'email', 'メールアドレス', '顧客'], ['staff_raw', 'code', '社員番号', '社員'], ['parts_raw', 'serial', '製造番号', '部品']],
    build({ r, theme: [table, unique, uniqueLabel, label] }) {
      const areas = ['富山', '石川', '福井'];
      const data = kind => [`CREATE TABLE areas (name TEXT PRIMARY KEY); CREATE TABLE ${table} (row_no INTEGER PRIMARY KEY, ${unique} TEXT, area TEXT, quantity TEXT);`, insert('areas', areas.map(name => [name])),
        insert(table, kind === 'edge' ? [[1, 'x', '富山', '0'], [2, 'X ', '富山', '5'], [3, ' ', '富山', '5'], [4, '', '富山', '5'], [5, null, null, '5'], [6, 'y', '新潟', '-1'], [7, 'z', '富山', '1.5'], [8, 'w', '富山', ''], [9, 'v', '富山', null], [10, 'x', '石川', '12a']]
          : r.list(kind === 'sample' ? 12 : 40, i => [i + 1, r.chance(1, 6) ? r.pick([null, '', ' ']) : r.pick([`k${r.int(1, 12)}`, `K${r.int(1, 12)}`]), r.chance(1, 5) ? r.pick([null, '不明']) : r.pick(areas), r.chance(1, 5) ? r.pick(['-3', 'abc', '', null]) : String(r.int(0, 90))]))].join('\n');
      const key = `lower(trim(${unique}))`;
      const answer = `SELECT 'missing_${unique}' AS problem, COUNT(*) AS row_count FROM ${table} WHERE COALESCE(trim(${unique}), '') = ''
UNION ALL SELECT 'duplicate_${unique}', COUNT(*) FROM ${table} WHERE trim(${unique}) <> '' AND ${key} IN (SELECT ${key} FROM ${table} GROUP BY ${key} HAVING COUNT(*) > 1)
UNION ALL SELECT 'unknown_area', COUNT(*) FROM ${table} t WHERE NOT EXISTS (SELECT 1 FROM areas a WHERE a.name = t.area)
UNION ALL SELECT 'invalid_quantity', COUNT(*) FROM ${table} WHERE COALESCE(quantity, '') = '' OR quantity GLOB '*[^0-9]*';`;
      return {
        ...query({ data, answer, rowOrder: false, comments: [fb('問題の件数', '見本データの件数が一致しません。', '4種類の問題が1行ずつ、それぞれに当てはまる行の数', `重複は、重なっている行をすべて数えます（2行で1組なら 2）。1つの行が複数の問題に当てはまることもあります。`), fb('空欄と書式', '空白だけの値や、数字以外を含む数量で、件数が一致しません。', 'NULL・空文字・空白だけは未入力。数量は 0 以上の整数だけが正しい', '大文字と小文字、前後の空白をそろえてから比べてください。')] }),
        brief: [`取引先から届いた${label}データ ${table} を取り込む前に、問題のある行が何行あるかを調べてください。データは直しません。`, '', '・列は problem、row_count。次の4行を出します（0 件でも出す。並び順は問いません）。', `・missing_${unique}: ${uniqueLabel}が NULL、空文字、空白だけの行`, `・duplicate_${unique}: ${uniqueLabel}が、ほかの行と重なっている行（前後の空白と大文字・小文字の違いは無視。未入力は除く）`, '・unknown_area: area が areas にない行（NULL も含む）', '・invalid_quantity: quantity が 0 以上の整数でない行（NULL も含む）'],
        starter: `SELECT 'missing_${unique}' AS problem, COUNT(*) AS row_count\nFROM ${table}\nWHERE ${unique} IS NULL;`,
        guidance: ['調べることを1つずつ SELECT で書き、UNION ALL でつなぎます。', `GROUP BY で2件以上ある${uniqueLabel}を見つけ、それに当てはまる行を数えます。`, "GLOB '*[^0-9]*' は「数字以外の文字を1つでも含む」を表します（SQLite の書き方です）。"],
        talk: ['npc:senior-dbe', '先輩エンジニア', '取り込んでから直すより、先に件数を見て、取引先に聞くほうが早いよ。'],
        others: [`WITH rows AS (SELECT *, COUNT(*) OVER (PARTITION BY ${key}) AS same FROM ${table}) SELECT 'missing_${unique}' AS problem, SUM(CASE WHEN ${unique} IS NULL OR trim(${unique}) = '' THEN 1 ELSE 0 END) AS row_count FROM rows UNION SELECT 'duplicate_${unique}', SUM(CASE WHEN trim(${unique}) <> '' AND same > 1 THEN 1 ELSE 0 END) FROM rows UNION SELECT 'unknown_area', (SELECT COUNT(*) FROM ${table} LEFT JOIN areas ON name = area WHERE name IS NULL) UNION SELECT 'invalid_quantity', SUM(CASE WHEN quantity GLOB '[0-9]*' AND quantity NOT GLOB '*[^0-9]*' THEN 0 ELSE 1 END) FROM rows`],
        wrong: [answer.replace(`lower(trim(${unique})) IN`, `${unique} IN`), answer.replace("COALESCE(quantity, '') = '' OR ", ''), answer.replace('NOT EXISTS (SELECT 1 FROM areas a WHERE a.name = t.area)', 'area NOT IN (SELECT name FROM areas)')],
      };
    },
  },
];
