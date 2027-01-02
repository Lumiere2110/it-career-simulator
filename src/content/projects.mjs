// 職種間連携 PJ-01〜03（暫定教材）。プレイヤーは自分の職種だけを担当し、ほかの職種の成果物は NPC から受け取る。
//   documents 受け取る資料  code プログラマーの業務  sql DB エンジニアの業務  consult 担当者への確認  mail 届くメール
// スキーマ、検索、API の応答がつながることは、test/projects.test.mjs が実際に動かして確かめる。
const js = (strings, ...values) => String.raw({ raw: strings }, ...values).replace(/^\n/, '').trimEnd() + '\n';
export const PEOPLE = { planner: '小川（営業・依頼者）', programmer: '青木（プログラマー）', 'database-engineer': '井上（DB エンジニア）', 'network-engineer': '上田（ネットワークエンジニア）', qa: '江口（品質保証）', lead: '佐藤（上司）' };
const state = (sql, columns, rows, feedback, options = {}) => ({ type: 'state', sql, columns, rows, options, feedback });
const result = (columns, rows, feedback) => ({ type: 'result', columns, rows, options: { rowOrder: true }, feedback });
const probes = (feedback, ...list) => ({ type: 'probes', feedback, probes: list.map(([id, sql, ...expect]) => ({ id, sql, expect: expect.length ? expect : ['OK'] })) });

const SALES = `CREATE TABLE products (
  product_id INTEGER PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  category TEXT NOT NULL,
  price_yen INTEGER NOT NULL CHECK (price_yen >= 0),
  discontinued_on TEXT
);
CREATE TABLE stock (
  product_id INTEGER NOT NULL REFERENCES products (product_id),
  warehouse TEXT NOT NULL,
  quantity INTEGER NOT NULL CHECK (quantity >= 0),
  PRIMARY KEY (product_id, warehouse)
);`;
const SALES_DATA = `INSERT INTO products VALUES (1, 'P-01', 'ノート', '文具', 195, NULL), (2, 'P-02', 'ペン', '文具', 120, NULL), (3, 'P-03', '本棚', '家具', 12800, NULL), (4, 'P-04', '旧型の机', '家具', 30000, '2026-10-01');
INSERT INTO stock VALUES (1, '東京', 30), (1, '大阪', 12), (2, '東京', 0), (4, '東京', 2);`;
const SALES_MORE = `INSERT INTO products VALUES (1, 'P-20', 'はさみ', '文具', 480, NULL), (2, 'P-10', '棚', '家具', 9000, NULL), (3, 'P-15', '封筒', '文具', 80, '2026-01-01');
INSERT INTO stock VALUES (2, '東京', 5), (2, '大阪', 5), (2, '福岡', 5), (3, '大阪', 9);`;

const LEAVE = `CREATE TABLE employees (
  employee_id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  manager_id INTEGER REFERENCES employees (employee_id)
);
CREATE TABLE leave_requests (
  request_id INTEGER PRIMARY KEY,
  employee_id INTEGER NOT NULL REFERENCES employees (employee_id),
  from_on TEXT NOT NULL,
  to_on TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('requested', 'approved', 'rejected', 'cancelled')),
  CHECK (to_on >= from_on)
);`;
const LEAVE_DATA = `INSERT INTO employees VALUES (1, '高田', NULL), (2, '土屋', 1), (3, '中西', 1), (4, '野口', 2), (5, '橋本', 2);
INSERT INTO leave_requests VALUES (101, 4, '2027-01-12', '2027-01-13', 'requested'), (102, 5, '2027-01-20', '2027-01-20', 'requested'), (103, 5, '2026-12-28', '2026-12-28', 'approved'), (104, 2, '2027-02-01', '2027-02-02', 'cancelled');`;
const LEAVE_MORE = `INSERT INTO employees VALUES (7, '木村', NULL), (8, '工藤', 7), (9, '清水', 8);
INSERT INTO leave_requests VALUES (1, 8, '2027-03-01', '2027-03-01', 'requested'), (2, 7, '2027-03-02', '2027-03-02', 'requested'), (3, 9, '2027-03-03', '2027-03-04', 'rejected');`;

const CRM = `CREATE TABLE customers (
  customer_id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  phone TEXT,
  email TEXT,
  branch_id INTEGER NOT NULL,
  withdrawn_on TEXT
);
CREATE TABLE contacts (
  contact_id INTEGER PRIMARY KEY,
  customer_id INTEGER NOT NULL REFERENCES customers (customer_id),
  contacted_on TEXT NOT NULL,
  note TEXT NOT NULL
);`;
const CRM_DATA = `INSERT INTO customers VALUES (1, '青山商店', '03-5555-0101', 'aoyama@example.test', 10, NULL), (2, '青山商店 本店', '0355550101', NULL, 10, NULL), (3, '海野工業', '06-5555-0202', 'unno@example.test', 20, NULL), (4, '川辺食品', NULL, 'kawabe@example.test', 20, NULL), (5, '旧山田電機', '03-5555-0303', NULL, 10, '2026-06-30');
INSERT INTO contacts VALUES (1, 1, '2026-10-01', '見積もり'), (2, 1, '2026-12-10', '契約の更新'), (3, 3, '2026-11-05', '訪問'), (4, 5, '2026-05-01', '退会の相談');`;
const CRM_MORE = `INSERT INTO customers VALUES (1, '北川', '011-555-1111', NULL, 30, NULL), (2, '北川', '0115551111', NULL, 30, '2026-01-01'), (3, '南', '092-555-2222', NULL, 40, NULL), (4, '南', '0925552222', NULL, 40, NULL), (5, '南', '092-5552222', NULL, 40, NULL);
INSERT INTO contacts VALUES (1, 3, '2026-02-01', 'a'), (2, 3, '2026-01-01', 'b'), (3, 3, '2026-03-01', 'c');`;

export const PROJECTS = [
  {
    id: 'PJ-01', title: '商品販売管理システム', schema: SALES, seed: SALES_DATA,
    documents: {
      spec: ['planner', '業務仕様書', `商品販売管理システム 業務仕様書（第2版）

目的: 店舗の端末から、売っている商品と、在庫の数を調べられるようにする。

1. 販売を終えた商品は、一覧に出さない。
2. 画面に出す価格は、消費税 10% を含めた金額（1円未満は切り捨て）。
3. 在庫は、東京倉庫の数を出す。
4. 商品の種類と、在庫の有無で絞り込める。

メモ: 3 は第1版のまま。大阪倉庫ができる前に書いた文です。`],
      api: ['programmer', 'API 仕様書', `GET /products

受け取る条件
  category  商品の種類。省略できる。
  inStock   1 なら在庫のある商品だけ、0 なら在庫のない商品だけ。省略できる。それ以外は 400。

応答 200
  { "items": [ { "code": "P-01", "name": "ノート", "price": 214, "stock": 42, "soldOut": false } ] }
  price は税込みの整数円。stock は、全部の倉庫の合計。在庫の登録がない商品は 0。

応答 400
  { "error": "inStock" }`],
      check: ['qa', '試験仕様書', `結合試験の項目
  T1 在庫の登録がない商品が、0 と表示される
  T2 倉庫が2つある商品が、1行だけ表示される
  T3 販売を終えた商品が、表示されない
  T4 inStock に 2 を渡すと、400 が返る
  T5 税込みの価格に、小数が出ない`],
      net: ['network-engineer', '接続情報', `名前    sales-api.pj01.local → 10.201.20.10
許可    店舗端末 → API  TCP/443
許可    API → DB        TCP/5432
遮断    店舗端末 → DB   TCP/5432
DB へは API だけが接続できます。店舗端末から直接はつながりません。`],
    },
    mail: [
      ['planner', '商品一覧の開発をお願いします', '店舗から「商品の在庫を電話で聞くのが大変」と相談を受けています。資料を送りますので、担当の部分をお願いします。'],
      ['planner', '【変更依頼】売り切れの扱い', '作業中にすみません。店舗との打ち合わせで、変更が決まりました。\n\n・予約の入っている数を引いて、「今すぐ売れる数」を在庫として出したい。\n・売り切れの商品には、印を付けたい。\n\nDB では予約済みの数を持ち、API では soldOut を返す形で、担当どうしの合意が取れています。詳しくは業務の説明にあります。', 'started'],
      ['qa', '結合試験の結果', 'T1 から T5 まで、すべて合格しました。予約の数を引いた在庫と、売り切れの印も確かめています。お疲れさまでした。', 'approved'],
    ],
    consult: [
      ['planner', '在庫は、東京倉庫だけの数ですか', 'いいえ、すべての倉庫の合計です。業務仕様書の 3 が古いままでした。API 仕様書の方が正しいです。次の版で直します。'],
      ['qa', '予約の数が在庫より多いときは、どうなりますか', '入荷の遅れで、差がマイナスになることがあります。DB はそのままの数を渡し、API が 0 に直して「売り切れ」にする、と決まっています。'],
      ['database-engineer', 'price_yen は、税込みですか', '税抜きです。税の計算は API の担当で、1円未満は切り捨てです。', 'programmer'],
      ['programmer', '検索の列の名前は、自由に決めてよいですか', 'API のコードが列の名前で読むので、code、name、category、price_yen、stock のままにしてください。', 'database-engineer'],
    ],
    code: {
      file: 'list-products.js', entry: 'listProducts', branch: 'feature/product-list', title: '商品販売管理システム・商品一覧 API',
      instructions: '商品一覧の API のうち、DB の検索結果から応答を作る関数 listProducts を書いてください。受け取った資料（社内メール）を読み、食い違いがあれば担当者に確かめます。\n\n入力\n・input.rows — DB 担当の VIEW の行 { code, name, category, price_yen, stock }。順番はそのまま使う。\n・input.query — { category, inStock }。どちらも、ないことがある。\n\n応答（{ status, body } を返す）\n・inStock が「1」「0」以外の値なら、status 400、body { error: \'inStock\' }。\n・正しければ status 200、body { items: [...] }。項目は API 仕様書のとおり。\n\n変更依頼の分\n・stock がマイナスなら 0 にする。\n・0 なら soldOut を true、それ以外は false にする。inStock の絞り込みも、直した後の数で判断する。',
      starter: js`
function listProducts(input) {
  const items = input.rows.map(row => ({
    code: row.code,
    name: row.name,
    price: row.price_yen,
    stock: row.stock,
  }));
  return { status: 200, body: { items } };
}`,
      hints: ['API 仕様書の応答の例と、テストの「実際」を見比べて、足りない項目を探します。', '税込みは Math.floor(row.price_yen * 110 / 100)、在庫は Math.max(0, row.stock) です。', 'inStock は文字の "1" と "0" です。項目を作ってから、filter で絞り込みます。'],
      cases: [
        ['sample', true, { rows: [{ code: 'P-01', name: 'ノート', category: '文具', price_yen: 195, stock: 42 }, { code: 'P-02', name: 'ペン', category: '文具', price_yen: 120, stock: 0 }], query: {} }, { status: 200, body: { items: [{ code: 'P-01', name: 'ノート', price: 214, stock: 42, soldOut: false }, { code: 'P-02', name: 'ペン', price: 132, stock: 0, soldOut: true }] } }, '価格は税込みで、項目は API 仕様書のとおりです。'],
        ['bad-filter', true, { rows: [], query: { inStock: '2' } }, { status: 400, body: { error: 'inStock' } }, 'inStock に使えない値が来たときの応答が違います。'],
        ['category', false, { rows: [{ code: 'A', name: 'a', category: '家具', price_yen: 10, stock: 1 }, { code: 'B', name: 'b', category: '文具', price_yen: 10, stock: 1 }], query: { category: '家具' } }, { status: 200, body: { items: [{ code: 'A', name: 'a', price: 11, stock: 1, soldOut: false }] } }, '種類での絞り込みが、仕様と違います。'],
        ['in-stock', false, { rows: [{ code: 'A', name: 'a', category: '家具', price_yen: 99, stock: 3 }, { code: 'B', name: 'b', category: '家具', price_yen: 10, stock: -2 }], query: { inStock: '1' } }, { status: 200, body: { items: [{ code: 'A', name: 'a', price: 108, stock: 3, soldOut: false }] } }, '在庫のある商品だけに絞るときの結果が違います。マイナスの在庫は 0 です。'],
        ['sold-out', false, { rows: [{ code: 'A', name: 'a', category: '家具', price_yen: 99, stock: 3 }, { code: 'B', name: 'b', category: '家具', price_yen: 10, stock: -2 }], query: { inStock: '0', category: '家具' } }, { status: 200, body: { items: [{ code: 'B', name: 'b', price: 11, stock: 0, soldOut: true }] } }, '在庫のない商品だけに絞るときの結果が違います。'],
        ['empty-filter', false, { rows: [], query: { inStock: '' } }, { status: 400, body: { error: 'inStock' } }, '空の文字も、「1」「0」以外の値です。省略とは区別してください。'],
      ],
    },
    sql: {
      title: '商品販売管理システム・商品一覧の DB',
      instructions: ['API が読む、商品一覧の検索を作ります。受け取った資料（社内メール）を読み、食い違いがあれば担当者に確かめてください。'],
      steps: [
        { id: 'list', title: '一覧の検索', prompt: '販売中の商品を code の順に出してください。列は code、name、category、price_yen、stock です。在庫の登録がない商品は 0 にします。' },
        { id: 'change', title: '変更依頼', prompt: 'stock に、予約済みの数 reserved（整数・必須・0 以上・初期値 0）を足してください。今の在庫の登録（product_id、warehouse、quantity だけを入れる）は、そのまま動くようにします。次に、VIEW sellable_products を作ってください。列は「一覧の検索」と同じで、stock は quantity から reserved を引いた数の合計です。' },
      ],
      editor: { list: ['SELECT code, name, category, price_yen', 'FROM products;'], change: ['ALTER TABLE stock ADD COLUMN ;', '', 'CREATE VIEW sellable_products AS', 'SELECT ;'] },
      hints: ['在庫は、どの倉庫の数でしょう。業務仕様書と API 仕様書を見比べてください。', '在庫の行がない商品も残すので、products から LEFT JOIN します。販売中は discontinued_on IS NULL です。', '合計は COALESCE(SUM(s.quantity), 0) です。変更の後は、SUM(s.quantity - s.reserved) にします。'],
      approved: 'プログラマーの API と、そのままつながりました。変更の後も、今の在庫登録が止まっていません。',
      cases: [
        { id: 'list', visible: true, step: 'list', setup: [SALES, SALES_DATA], checks: [result(['code', 'name', 'category', 'price_yen', 'stock'], [['P-01', 'ノート', '文具', 195, 42], ['P-02', 'ペン', '文具', 120, 0], ['P-03', '本棚', '家具', 12800, 0]], '一覧が仕様と違います。在庫は全部の倉庫の合計で、登録のない商品は 0、販売を終えた商品は出しません。')] },
        { id: 'list-more', visible: false, step: 'list', setup: [SALES, SALES_MORE], checks: [result(['code', 'name', 'category', 'price_yen', 'stock'], [['P-10', '棚', '家具', 9000, 15], ['P-20', 'はさみ', '文具', 480, 0]], '別のデータでは、一覧が仕様と違います。行の数、在庫の合計、並び順を確かめてください。')] },
        { id: 'change', visible: true, sequence: [{ step: 'change' }, { sql: "INSERT INTO stock (product_id, warehouse, quantity) VALUES (3, '大阪', 4); UPDATE stock SET reserved = 5 WHERE product_id = 1 AND warehouse = '大阪'; UPDATE stock SET reserved = 2 WHERE product_id = 2", feedback: '変更の後、今の在庫登録か、予約の数の更新ができませんでした。' }], setup: [SALES, SALES_DATA], checks: [
          state('SELECT * FROM sellable_products ORDER BY code', ['code', 'name', 'category', 'price_yen', 'stock'], [['P-01', 'ノート', '文具', 195, 37], ['P-02', 'ペン', '文具', 120, -2], ['P-03', '本棚', '家具', 12800, 4]], 'sellable_products の結果が違います。予約の数を引き、マイナスはそのまま渡します。'),
          probes('reserved に、マイナスや空欄が入ります。', ['minus', 'UPDATE stock SET reserved = -1', 'CHECK_VIOLATION'], ['empty', 'UPDATE stock SET reserved = NULL', 'NOT_NULL_VIOLATION']),
          state('SELECT product_id, warehouse, quantity FROM stock WHERE product_id IN (1, 4)', ['product_id', 'warehouse', 'quantity'], [[1, '東京', 30], [1, '大阪', 12], [4, '東京', 2]], '前からある在庫のデータが変わっています。')] },
      ],
    },
  },
  {
    id: 'PJ-02', title: '社内業務管理システム', schema: LEAVE, seed: LEAVE_DATA,
    documents: {
      spec: ['planner', '業務仕様書', `社内業務管理システム 休暇の申請と承認

1. 社員が休暇を申請し、直属の上司が承認か却下をする。
2. 一度決めた申請は、もう一度決められない。
3. 直属の上司以外は、決められない。
4. 状態は「承認待ち」「承認」「却下」「取り消し」の4つ。`],
      api: ['programmer', 'API 仕様書', `POST /leave-requests/{id}/decision

受け取る値
  decision  approved か rejected
  reason    理由

応答 200  { "id": 101, "status": "approved", "decidedBy": 2, "reason": null }
応答 400  { "error": "decision" } または { "error": "reason" }
応答 403  { "error": "forbidden" }   直属の上司ではない
応答 409  { "error": "decided" }     承認待ちではない

承認待ちの申請は、status が pending です。`],
      check: ['qa', '試験仕様書', `結合試験の項目
  T1 直属の上司が承認すると、200 が返る
  T2 上司の上司が承認しようとすると、403 が返る
  T3 同じ申請を2度承認しようとすると、2度目は 409 が返る
  T4 承認待ちが 0 件の上司も、件数の一覧に出る
  T5 取り消された申請を、件数に入れない`],
      net: ['network-engineer', '接続情報', `名前    ops.pj02.internal → 10.202.20.10
許可    社員の VLAN 10 → 業務システム  TCP/8080
遮断    来客の VLAN 99 → 業務システム
来客用の無線からは、画面を開けません。`],
    },
    mail: [
      ['planner', '休暇の承認を、画面でできるようにしてください', '紙の申請書が、上司の机で止まってしまいます。資料を送りますので、担当の部分をお願いします。'],
      ['planner', '【変更依頼】却下の理由', '人事部から、却下するときは必ず理由を残してほしいと言われました。空白だけの理由も、だめです。\n\n承認のときの理由は、あってもなくても構いません。', 'started'],
      ['qa', '結合試験の結果', 'T1 から T5 まで、すべて合格しました。理由のない却下が断られることも、API と DB の両方で確かめています。お疲れさまでした。', 'approved'],
    ],
    consult: [
      ['database-engineer', '承認待ちは、pending と requested のどちらですか', 'DB に入っている値は requested です。API 仕様書の pending は、画面に見せるときの名前でした。DB から来る値を調べるときは requested を使ってください。', 'programmer'],
      ['programmer', '承認待ちは、pending と requested のどちらですか', 'DB の値は requested のままにしてください。pending は、画面に見せるときの名前です。', 'database-engineer'],
      ['planner', '社長の申請は、だれが承認しますか', '今回は対象外です。上司のいない人の申請は、だれも決められないままで構いません。'],
      ['qa', '誤りがいくつもあるときは、どれを返しますか', '400、403、409 の順に調べて、最初に見つかった1つを返します。', 'programmer'],
    ],
    code: {
      file: 'decide-leave.js', entry: 'decideLeave', branch: 'feature/leave-decision', title: '社内業務管理システム・休暇の承認 API',
      instructions: '休暇の申請を承認・却下する API のうち、受け付けてよいかを判断する関数 decideLeave を書いてください。受け取った資料（社内メール）を読み、食い違いがあれば担当者に確かめます。\n\n入力\n・input.request — DB の申請 { id, status }\n・input.managerId — 申請した社員の、直属の上司の番号。いなければ null\n・input.actorId — 操作している人の番号\n・input.decision、input.reason — 受け取った値。ないことがある。\n\n応答（{ status, body } を返す）\n・API 仕様書のとおり。400、403、409 の順に調べる。\n\n変更依頼の分\n・却下（rejected）のときは、理由が必要。空白だけの理由も 400 { error: \'reason\' }。\n・理由は、前後の空白を除いて返す。なければ null。',
      starter: js`
function decideLeave(input) {
  const { request, managerId, actorId, decision } = input;
  if (request.status !== 'pending') {
    return { status: 409, body: { error: 'decided' } };
  }
  return { status: 200, body: { id: request.id, status: decision, decidedBy: actorId } };
}`,
      hints: ['DB から来る status の値は何でしょう。スキーマと API 仕様書を見比べてください。', "理由は (input.reason ?? '').trim() で、ないときも空白だけのときも、空の文字になります。", '調べる順番は、decision、reason、上司かどうか、承認待ちかどうか、です。'],
      cases: [
        ['approve', true, { request: { id: 101, status: 'requested' }, managerId: 2, actorId: 2, decision: 'approved' }, { status: 200, body: { id: 101, status: 'approved', decidedBy: 2, reason: null } }, null],
        ['not-manager', true, { request: { id: 101, status: 'requested' }, managerId: 2, actorId: 1, decision: 'approved' }, { status: 403, body: { error: 'forbidden' } }, '直属の上司だけが決められます。'],
        ['twice', true, { request: { id: 103, status: 'approved' }, managerId: 2, actorId: 2, decision: 'approved' }, { status: 409, body: { error: 'decided' } }, null],
        ['no-reason', false, { request: { id: 101, status: 'requested' }, managerId: 2, actorId: 2, decision: 'rejected', reason: '  ' }, { status: 400, body: { error: 'reason' } }, '却下のときは、空白ではない理由が必要です（変更依頼）。'],
        ['reason', false, { request: { id: 102, status: 'requested' }, managerId: 2, actorId: 2, decision: 'rejected', reason: ' 人手が足りないため ' }, { status: 200, body: { id: 102, status: 'rejected', decidedBy: 2, reason: '人手が足りないため' } }, '理由の返し方が違います。'],
        ['bad-decision', false, { request: { id: 103, status: 'approved' }, managerId: 2, actorId: 9, decision: 'requested' }, { status: 400, body: { error: 'decision' } }, '誤りがいくつもあるときに返す順番か、decision の確かめ方が違います。'],
        ['order', false, { request: { id: 103, status: 'approved' }, managerId: 2, actorId: 9, decision: 'approved' }, { status: 403, body: { error: 'forbidden' } }, '403 と 409 の両方に当てはまるときは、403 を返します。'],
        ['no-manager', false, { request: { id: 105, status: 'requested' }, managerId: null, actorId: 1, decision: 'approved', reason: '' }, { status: 403, body: { error: 'forbidden' } }, '上司のいない人の申請は、だれも決められません。'],
      ],
    },
    sql: {
      title: '社内業務管理システム・休暇の承認の DB',
      instructions: ['休暇の承認に使う検索と、決定を残す表を作ります。受け取った資料（社内メール）を読み、食い違いがあれば担当者に確かめてください。'],
      steps: [
        { id: 'waiting', title: '承認待ちの件数', prompt: '部下のいる人ごとに、承認待ちの件数を出してください。列は manager_id、manager_name、waiting、順番は manager_id です。数えるのは直属の部下の申請だけで、0 件の人も出します。' },
        { id: 'decisions', title: '決定の記録', prompt: '表 leave_decisions を作ってください。request_id（1つの申請に1行だけ・実在する申請）、decided_by（必須・実在する社員）、decision（必須・approved か rejected）、reason（文字列）。変更依頼のとおり、却下のときは空白ではない理由がないと、入らないようにします。' },
      ],
      editor: { waiting: ['SELECT m.employee_id AS manager_id, m.name AS manager_name', 'FROM employees m;'], decisions: ['CREATE TABLE leave_decisions (', '  request_id INTEGER PRIMARY KEY', ');'] },
      hints: ['employees を2回使います。1回目は上司（m）、2回目は部下（e）で、ON e.manager_id = m.employee_id です。', '0 件の人を残すには、申請を LEFT JOIN し、状態の条件も ON に書きます。', "2つの列にまたがる条件は、CHECK (decision <> 'rejected' OR (reason IS NOT NULL AND trim(reason) <> '')) のように書けます。"],
      approved: 'API が見落としても、DB が誤った決定を断ってくれます。二重の守りになりました。',
      cases: [
        { id: 'waiting', visible: true, step: 'waiting', setup: [LEAVE, LEAVE_DATA], checks: [result(['manager_id', 'manager_name', 'waiting'], [[1, '高田', 0], [2, '土屋', 2]], '承認待ちの件数が違います。0 件の上司も出し、取り消しや承認済みは数えません。')] },
        { id: 'waiting-more', visible: false, step: 'waiting', setup: [LEAVE, LEAVE_MORE], checks: [result(['manager_id', 'manager_name', 'waiting'], [[7, '木村', 1], [8, '工藤', 0]], '別のデータでは、件数が違います。自分の申請ではなく、直属の部下の申請を数えます。')] },
        { id: 'decisions', visible: true, step: 'decisions', setup: [LEAVE, LEAVE_DATA], checks: [
          probes('正しい決定が入りません。', ['approve', "INSERT INTO leave_decisions (request_id, decided_by, decision) VALUES (101, 2, 'approved')"], ['reject', "INSERT INTO leave_decisions (request_id, decided_by, decision, reason) VALUES (102, 2, 'rejected', '人手が足りないため')"]),
          probes('決められない値が入ります。', ['decision', "INSERT INTO leave_decisions (request_id, decided_by, decision) VALUES (101, 2, 'maybe')", 'CHECK_VIOLATION'], ['no-decision', 'INSERT INTO leave_decisions (request_id, decided_by, decision) VALUES (101, 2, NULL)', 'NOT_NULL_VIOLATION'], ['no-person', "INSERT INTO leave_decisions (request_id, decided_by, decision) VALUES (101, NULL, 'approved')", 'NOT_NULL_VIOLATION']),
          probes('実在しない申請か社員の決定が入ります。', ['request', "INSERT INTO leave_decisions (request_id, decided_by, decision) VALUES (999, 2, 'approved')", 'FOREIGN_KEY_VIOLATION'], ['person', "INSERT INTO leave_decisions (request_id, decided_by, decision) VALUES (101, 99, 'approved')", 'FOREIGN_KEY_VIOLATION']),
          probes('理由のない却下が入ります（変更依頼）。', ['null', "INSERT INTO leave_decisions (request_id, decided_by, decision) VALUES (101, 2, 'rejected')", 'CHECK_VIOLATION'], ['blank', "INSERT INTO leave_decisions (request_id, decided_by, decision, reason) VALUES (101, 2, 'rejected', '  ')", 'CHECK_VIOLATION'])] },
        { id: 'once', visible: false, sequence: [{ step: 'decisions' }, { sql: "INSERT INTO leave_decisions (request_id, decided_by, decision) VALUES (101, 2, 'approved')", feedback: '正しい決定が入りません。' }], setup: [LEAVE, LEAVE_DATA], checks: [probes('同じ申請を、2度決められます。', ['twice', "INSERT INTO leave_decisions (request_id, decided_by, decision) VALUES (101, 2, 'approved')", 'UNIQUE_VIOLATION'])] },
      ],
    },
  },
  {
    id: 'PJ-03', title: '顧客管理システム', schema: CRM, seed: CRM_DATA,
    documents: {
      spec: ['planner', '業務仕様書', `顧客管理システム 顧客の検索

1. 支社の営業が、自分の支社のお客さまを、名前か電話番号の下4桁で探せる。
2. 本社の担当者は、全部の支社のお客さまを探せる。
3. 画面には、名前、電話番号、最後に連絡した日を出す。
4. 退会したお客さまは出さない。`],
      api: ['programmer', 'API 仕様書', `GET /customers?q=青山

受け取る値
  q  2文字以上。前後の空白は除く。名前に含まれるか、電話番号の下4桁と同じものを探す。

応答 200
  { "items": [ { "id": 1, "name": "青山商店", "phoneLast4": "0101", "lastContactedOn": "2026-12-10" } ], "more": false }
応答 400  { "error": "q" }

個人情報の取り決めにより、電話番号は下4桁だけを扱い、メールアドレスは扱わない。`],
      check: ['qa', '試験仕様書', `結合試験の項目
  T1 支社の利用者に、ほかの支社のお客さまが出ない
  T2 連絡の記録が何件あっても、お客さまは1行だけ出る
  T3 応答に、電話番号の全体とメールアドレスが含まれない
  T4 q が1文字のとき、400 が返る
  T5 退会したお客さまが出ない`],
      net: ['network-engineer', '接続情報', `支社と本社の間は、VPN（拠点どうしをつなぐ、暗号化した通り道）でつなぎます。
許可    支社の端末 → 顧客管理システム  TCP/443
遮断    支社の端末 → 顧客 DB への直接の接続`],
    },
    mail: [
      ['planner', '支社から、お客さまを検索できるようにしてください', '支社の営業が、外出先で電話番号を探すのに困っています。個人情報なので、見せる範囲に気を付けてください。資料を送ります。'],
      ['planner', '【障害の連絡】同じお客さまが2件出る', '試しに使ってもらった支社から、「青山商店が2件出る」と連絡がありました。画面の不具合か、データの問題か、まだ分かりません。\n\nあわせて変更のお願いです。検索の結果が多いと画面が固まるので、20件までにして、続きがあることが分かるようにしてください。', 'started'],
      ['qa', '結合試験の結果', 'T1 から T5 まで、すべて合格しました。2件出ていた原因は、電話番号の書き方が違うまま、同じお客さまを2度登録していたことでした。営業で、どちらを残すか確かめます。お疲れさまでした。', 'approved'],
    ],
    consult: [
      ['planner', '画面に出す電話番号は、全体ですか', '下4桁だけです。業務仕様書の 3 は、個人情報の取り決めの前に書いたものでした。API 仕様書に合わせてください。'],
      ['database-engineer', '2件出る原因は、DB の検索ですか', '検索では1人1行になっていました。調べたところ、電話番号に「-」があるものとないもので、同じお客さまが2度登録されていました。API の側で、まとめたり消したりしないでください。', 'programmer'],
      ['programmer', '2件出る原因は、画面ですか', 'API は、受け取った行をそのまま返しています。登録されているデータに、書き方の違う同じ電話番号がないか、調べてもらえますか。', 'database-engineer'],
      ['qa', '連絡の記録がないお客さまは、どうなりますか', '検索には出します。最後に連絡した日は、空（null）にしてください。'],
    ],
    code: {
      file: 'search-customers.js', entry: 'searchCustomers', branch: 'feature/customer-search', title: '顧客管理システム・顧客検索 API',
      instructions: '顧客検索の API のうち、DB の結果から、その人に見せてよい分だけを選んで応答を作る関数 searchCustomers を書いてください。受け取った資料（社内メール）を読み、食い違いがあれば担当者に確かめます。\n\n入力\n・input.rows — DB 担当の VIEW の行 { customer_id, name, phone_last4, branch_id, last_contacted_on }。順番はそのまま使う。\n・input.user — { role, branchId }。role が hq なら本社、それ以外は支社。\n・input.q — 受け取った文字。ないことがある。\n\n応答（{ status, body } を返す）\n・API 仕様書のとおり。\n・支社の利用者には、自分の支社のお客さまだけを返す。\n\n変更依頼の分\n・items は先頭の 20 件まで。21 件以上あるときは、more を true にする。\n・同じ名前のお客さまが2件あっても、まとめない（原因の調査は DB の担当）。',
      starter: js`
function searchCustomers(input) {
  const items = input.rows.filter(row => row.name.includes(input.q));
  return { status: 200, body: { items, more: false } };
}`,
      hints: ['今のコードは、DB の行をそのまま返しています。API 仕様書の項目だけを、作り直して返します。', "q は (input.q ?? '').trim() で整えてから、長さを調べます。", '見せてよいかは、input.user.role === "hq" || row.branch_id === input.user.branchId です。全部を絞り込んでから、slice(0, 20) で切ります。'],
      cases: [
        ['sample', true, { rows: [{ customer_id: 1, name: '青山商店', phone_last4: '0101', branch_id: 10, last_contacted_on: '2026-12-10' }, { customer_id: 2, name: '青山商店 本店', phone_last4: '0101', branch_id: 10, last_contacted_on: null }, { customer_id: 3, name: '海野工業', phone_last4: '0202', branch_id: 20, last_contacted_on: '2026-11-05' }], user: { role: 'branch', branchId: 10 }, q: ' 青山 ' }, { status: 200, body: { items: [{ id: 1, name: '青山商店', phoneLast4: '0101', lastContactedOn: '2026-12-10' }, { id: 2, name: '青山商店 本店', phoneLast4: '0101', lastContactedOn: null }], more: false } }, '項目の名前と、q の空白の扱いを、API 仕様書と見比べてください。'],
        ['short', true, { rows: [], user: { role: 'hq', branchId: 1 }, q: ' 青 ' }, { status: 400, body: { error: 'q' } }, 'q は、空白を除いて2文字以上です。'],
        ['other-branch', false, { rows: [{ customer_id: 3, name: '海野工業', phone_last4: '0202', branch_id: 20, last_contacted_on: null }], user: { role: 'branch', branchId: 10 }, q: '0202' }, { status: 200, body: { items: [], more: false } }, 'ほかの支社のお客さまが見えています。電話番号で探したときも、範囲は同じです。'],
        ['headquarters', false, { rows: [{ customer_id: 3, name: '海野工業', phone_last4: '0202', branch_id: 20, last_contacted_on: null }, { customer_id: 4, name: '川辺食品', phone_last4: null, branch_id: 20, last_contacted_on: null }], user: { role: 'hq', branchId: 1 }, q: '0202' }, { status: 200, body: { items: [{ id: 3, name: '海野工業', phoneLast4: '0202', lastContactedOn: null }], more: false } }, '本社の利用者は全部の支社を探せます。電話番号の下4桁でも探せるようにしてください。'],
        ['missing', false, { rows: [], user: { role: 'hq', branchId: 1 } }, { status: 400, body: { error: 'q' } }, 'q がないときも、400 です。'],
        ['many', false, { rows: Array.from({ length: 22 }, (_, i) => ({ customer_id: i + 1, name: `支店${i + 1}`, phone_last4: null, branch_id: i === 0 ? 2 : 1, last_contacted_on: null })), user: { role: 'branch', branchId: 1 }, q: '支店' }, { status: 200, body: { items: Array.from({ length: 20 }, (_, i) => ({ id: i + 2, name: `支店${i + 2}`, phoneLast4: null, lastContactedOn: null })), more: true } }, '20 件を超えるときの返し方が違います。見せてよいものに絞ってから数えます。'],
        ['just-twenty', false, { rows: Array.from({ length: 20 }, (_, i) => ({ customer_id: i + 1, name: `支店${i + 1}`, phone_last4: null, branch_id: 1, last_contacted_on: null })), user: { role: 'branch', branchId: 1 }, q: '支店' }, { status: 200, body: { items: Array.from({ length: 20 }, (_, i) => ({ id: i + 1, name: `支店${i + 1}`, phoneLast4: null, lastContactedOn: null })), more: false } }, 'ちょうど 20 件のときは、続きはありません。'],
      ],
    },
    sql: {
      title: '顧客管理システム・顧客検索の DB',
      instructions: ['顧客検索に使う VIEW を作り、「同じお客さまが2件出る」原因を調べます。受け取った資料（社内メール）を読み、食い違いがあれば担当者に確かめてください。'],
      steps: [
        { id: 'view', title: '検索用の VIEW', prompt: 'VIEW customer_search を作ってください。列は customer_id、name、phone_last4（電話番号の下4桁）、branch_id、last_contacted_on（最後に連絡した日）です。退会した人は除き、1人を1行にします。電話番号や連絡の記録がなければ NULL です。' },
        { id: 'cause', title: '障害の切り分け', prompt: '退会していないお客さまの中から、2人以上で使われている電話番号を探してください。「-」は除いて比べます。列は phone（「-」を除いた番号）と customer_count、順番は phone です。データは直しません。' },
      ],
      editor: { view: ['CREATE VIEW customer_search AS', 'SELECT c.customer_id, c.name, c.phone', 'FROM customers c', 'JOIN contacts t ON t.customer_id = c.customer_id;'], cause: ['SELECT phone', 'FROM customers;'] },
      hints: ['画面に出す電話番号は、全体でしょうか。業務仕様書と API 仕様書を見比べてください。', '連絡の記録は何件もあるので、LEFT JOIN して GROUP BY でまとめ、max(t.contacted_on) を使います。', "「-」は replace(phone, '-', '') で除けます。まとめた後の件数は HAVING count(*) > 1 で絞ります。"],
      approved: '見せる範囲を狭くしたまま、原因も切り分けられました。データは、営業の確認を待ってから直します。',
      cases: [
        { id: 'view', visible: true, step: 'view', setup: [CRM, CRM_DATA], checks: [state('SELECT * FROM customer_search ORDER BY customer_id', ['customer_id', 'name', 'phone_last4', 'branch_id', 'last_contacted_on'], [[1, '青山商店', '0101', 10, '2026-12-10'], [2, '青山商店 本店', '0101', 10, null], [3, '海野工業', '0202', 20, '2026-11-05'], [4, '川辺食品', null, 20, null]], 'customer_search の内容が違います。1人1行で、退会した人を除き、連絡の記録がない人も残します。'), { type: 'unchanged', feedback: '元の表のデータが変わっています。' }] },
        { id: 'view-later', visible: false, sequence: [{ step: 'view' }, { sql: "INSERT INTO contacts VALUES (9, 2, '2026-12-25', '電話'); UPDATE customers SET withdrawn_on = '2026-12-26' WHERE customer_id = 3", feedback: 'VIEW を作った後、データを変えられなくなりました。' }], setup: [CRM, CRM_DATA], checks: [state('SELECT customer_id, last_contacted_on FROM customer_search ORDER BY customer_id', ['customer_id', 'last_contacted_on'], [[1, '2026-12-10'], [2, '2026-12-25'], [4, null]], '後から変わったデータが、VIEW に表れていません。')] },
        { id: 'cause', visible: true, step: 'cause', setup: [CRM, CRM_DATA], checks: [result(['phone', 'customer_count'], [['0355550101', 2]], '2人以上で使われている電話番号が違います。「-」を除いて比べ、退会した人は数えません。'), { type: 'unchanged', feedback: '調査の段階では、データを変えないでください。' }] },
        { id: 'cause-more', visible: false, step: 'cause', setup: [CRM, CRM_MORE], checks: [result(['phone', 'customer_count'], [['0925552222', 3]], '別のデータでは、結果が違います。退会した人と、電話番号のない人の扱いを確かめてください。')] },
      ],
    },
  },
];
