// DBE 15業務の業務仕様書。目的、提出物、確認の観点、よくある誤答、実物との違いを、画面に出すためのデータにする。
// 依頼の本文と条件は tasks/*.json が正しい元なので、ここには書き写さない。briefOf() が両方を合わせる。
//
// mistakes の cases は、その誤りをしたときに失敗するケースの ID。評価の後に、考えられる原因を絞るために使う（diagnosis.mjs）。
// 観点の kind: normal（正常系）、abnormal（異常系）、boundary（境界）、volume（量）、procedure（進め方）
import { catalogOf } from '../db/catalog.mjs';
import { createDatabase } from '../db/database.mjs';
import { text } from './evaluate.mjs';

const wrong = (id, title, why, fix, cases) => ({ id, title, why, fix, cases });
const SQL = 'sql_file';
const BRIEFS = {
  'DBE-01': {
    requester: '営業部', purpose: '月次会議で、注文件数と売上の動きを見る。', deliverables: [SQL, 'test_result'],
    points: [['normal', '取り消した注文を除いた件数と金額'], ['boundary', '年をまたぐ月の区別と並び順'], ['abnormal', '明細のない注文、注文が1件もない場合'], ['volume', '4,000件の注文']],
    mistakes: [
      wrong('double-count', '注文が明細の数だけ数えられている', '明細と結合すると、1件の注文が明細の行数に増えます。', 'COUNT(DISTINCT 注文番号) で数えるか、先に注文ごとの金額へまとめてから数えます。', ['sample', 'many-orders']),
      wrong('inner-join', '明細のない注文が消えている', 'JOIN は、相手のない行を捨てます。', 'LEFT JOIN で残し、金額は COALESCE で 0 にします。', ['order-without-items', 'many-orders']),
      wrong('month-only', '年を区別していない', '月だけでまとめると、別の年の同じ月が混ざります。', '年月（YYYY-MM）でまとめ、古い順に並べます。', ['year-boundary']),
      wrong('copied', '見本の値を書き写している', 'データが変わると、答えが合わなくなります。', '表から計算する SQL にします。', ['year-boundary', 'no-orders', 'many-orders']),
    ],
  },
  'DBE-02': {
    requester: '販売促進の担当者', purpose: '1年間買い物のない会員に、案内を送る。', deliverables: [SQL, 'test_result'],
    points: [['normal', '注文のない会員と、取り消しだけの会員'], ['boundary', '1月1日と12月31日の注文'], ['abnormal', '会員番号が NULL の注文、注文が1件もない場合'], ['volume', '会員400人']],
    mistakes: [
      wrong('not-in-null', 'NOT IN の中に NULL がある', 'NOT IN は、相手に NULL が1つでもあると0行になります。', 'NULL を除くか、NOT EXISTS を使います。', ['sample', 'many-customers']),
      wrong('where-filter', '注文の条件を WHERE に書いている', 'LEFT JOIN で残した「注文のない会員」まで、WHERE で消えます。', '注文の条件は ON に書き、WHERE には IS NULL だけを書きます。', ['sample']),
      wrong('any-row', '条件に合わない注文が1件でもあれば出している', '買った会員でも、取り消しや前の年の注文があると一覧に入ります。', '「該当する注文が1件も存在しない」ことを調べます。', ['mixed']),
      wrong('range', '期間の端が抜けている', '1月1日か12月31日が範囲に入っていません。', '両端を含む条件にします。', ['boundaries']),
    ],
  },
  'DBE-03': {
    requester: 'データ移行の担当者', purpose: '取り込む前に、直すべき行を取引先へ伝える。', deliverables: [SQL, 'test_result'],
    points: [['normal', '重複、欠損、異常値'], ['boundary', '0ポイント、作成日と同じ日、誕生日と同じ日'], ['abnormal', 'NULL、空文字、空白だけの値'], ['volume', '1,500行の重複の確認']],
    mistakes: [
      wrong('not-normalized', '空白や大文字をそろえずに数えている', '見た目が同じでも、別の値として数えられます。', 'lower(trim(...)) でそろえてから GROUP BY します。', ['duplicate-sample', 'duplicate-many']),
      wrong('blank-duplicate', '空欄を重複に数えている', '空欄は値がないだけで、同じ人とは言えません。', 'まとめる前に、空欄の行を除きます。', ['duplicate-blank']),
      wrong('null-only', '空欄の一部しか見つけていない', "NULL は = '' で見つからず、空白だけの値は IS NULL で見つかりません。", "coalesce(trim(列), '') = '' でまとめて調べます。", ['missing-sample', 'missing-kinds']),
      wrong('edge', '境目の値を異常としている', '0ポイントや同じ日は正常です。', '「より後」「マイナス」を、等号を含まない比較で書きます。', ['invalid-sample', 'invalid-boundary']),
    ],
  },
  'DBE-04': {
    requester: '開発チーム', purpose: '同じ情報を1か所だけに置き、直し忘れをなくす。', deliverables: [SQL, 'er_diagram', 'table_definition', 'change_diff'],
    points: [['normal', '4つの表を結合すると、元の注文に戻ること'], ['abnormal', '必須、重複禁止、1以上、参照の制約'], ['boundary', '名前が同じ別の顧客と商品'], ['volume', '明細301行の移行']],
    mistakes: [
      wrong('join-by-name', '名前でつないでいる', '同じ名前の別の人や商品に、つながります。', 'メールアドレスと商品コードでつなぎます。', ['same-name', 'many-orders']),
      wrong('no-reference', '外部キーがない', '関係が ER 図に出ず、存在しない商品の明細も入ります。', 'REFERENCES を付けます。', ['er']),
      wrong('weak-columns', '必須・重複禁止・1以上の制約が足りない', '分けた後に、誤ったデータが入ります。', '依頼にある制約を、列ごとに確かめます。', ['constraints']),
      wrong('no-distinct', '重複をまとめずに移している', '同じ顧客や商品が何行もできます。', 'SELECT DISTINCT か GROUP BY でまとめます。', ['sample', 'many-orders']),
    ],
  },
  'DBE-05': {
    requester: '図書室の担当者', purpose: 'アプリに不具合があっても、誤ったデータを入れない。', deliverables: [SQL, 'table_definition', 'er_diagram', 'test_result'],
    points: [['normal', '正しい会員・本・貸出が入ること'], ['abnormal', '必須の空欄、重複、存在しない参照先'], ['boundary', '在庫0、貸出日と同じ日の返却、未返却']],
    mistakes: [
      wrong('too-strict', '正しいデータまで断っている', '在庫0、同じ日の返却、未返却は正しいデータです。', '範囲の端を含め、返却日は空欄を許します。', ['accept-valid']),
      wrong('no-unique', '重複を防いでいない', '同じメールアドレスの会員が2人できます。', '主キーと UNIQUE を付けます。', ['keys']),
      wrong('nullable', '必須の列が空欄になる', 'NOT NULL がない列には、NULL が入ります。', '必須の列すべてに NOT NULL を付けます。', ['required']),
      wrong('no-check', 'ありえない値が入る', '在庫のマイナスや、貸出より前の返却が入ります。', 'CHECK で範囲を決めます。', ['ranges']),
      wrong('cascade', '貸出のある会員や本を消せる', 'CASCADE を付けると、履歴も一緒に消えます。外部キーがないと、履歴の相手がいなくなります。', '外部キーを付け、削除の動作は既定（拒否）のままにします。', ['references']),
    ],
  },
  'DBE-06': {
    requester: '経営企画', purpose: '支店ごとの動きを、順位・累計・前月との差で比べる。', deliverables: [SQL, 'test_result'],
    points: [['normal', '順位、累計、前の記録との差'], ['boundary', '同額の順位、年をまたぐ記録、売上0の月'], ['abnormal', '登録の順がばらばらのデータ、1つしか記録のない支店'], ['volume', '240行']],
    mistakes: [
      wrong('rank-kind', '順位の関数が違う', 'DENSE_RANK は次の順位を飛ばさず、ROW_NUMBER は同額に別の番号を付けます。', 'RANK を使います。', ['sample', 'year-change']),
      wrong('partition', '計算の区切りが違う', '区切りがないと、全支店や全期間で計算します。', '順位は月ごと、累計と差は支店ごとに PARTITION BY します。', ['sample']),
      wrong('no-order', '計算の順を指定していない', 'たまたま並んでいると合いますが、登録の順が変わると結果が変わります。', 'OVER の中で ORDER BY month を指定します。', ['sample', 'unsorted']),
      wrong('null-zero', '最初の月の差を 0 にしている', '比べる相手がないことと、差が 0 であることは別です。', 'LAG の既定値を付けず、NULL のままにします。', ['sample', 'year-change']),
    ],
  },
  'DBE-07': {
    requester: '経理', purpose: '誤って登録された割引額だけを、安全に直す。', deliverables: [SQL, 'procedure', 'rollback', 'change_diff'],
    points: [['normal', '対象の注文だけが直ること'], ['boundary', '12月1日と7日、8日の注文'], ['abnormal', '直す注文がない場合'], ['procedure', '取引、確定の前の確認'], ['volume', '1,000件。似た名前のクーポンを含む']],
    mistakes: [
      wrong('too-many', '対象でない注文も変えている', '条件が1つ抜けると、経理が別に扱う注文まで変わります。', 'クーポン・期間・状態の3つの条件を、先に SELECT で確かめます。', ['sample', 'many-orders']),
      wrong('edge', '期間の端が違う', '12月7日は対象、8日は対象外です。', '両端を含む条件を、日付の比較で書きます。', ['boundaries']),
      wrong('no-transaction', '取引を使っていない', '実行した時点で確定し、誤りに気付いても戻せません。', 'BEGIN で始め、確かめてから COMMIT します。', ['procedure']),
      wrong('not-checked', '確定の前に確かめていない', '更新した行数だけでは、中身の誤りに気付けません。', 'UPDATE の後、COMMIT の前に SELECT で見直します。', ['procedure']),
      wrong('fixed-rows', '注文番号を決め打ちしている', '見本と違うデータでは、直し忘れます。', '条件で対象を選びます。', ['boundaries', 'many-orders']),
    ],
  },
  'DBE-08': {
    requester: '情報セキュリティの担当者', purpose: '管理者での接続をやめ、漏えいや誤操作の被害を小さくする。', deliverables: [SQL, 'procedure', 'rollback'],
    points: [['normal', '業務に必要な操作ができること'], ['abnormal', '必要のない操作と、列の閲覧が断られること'], ['boundary', '表の一部の列だけの閲覧、権限を渡す権利']],
    mistakes: [
      wrong('missing', '必要な権限が足りない', 'アプリや担当者の仕事が止まります。', '業務の操作を1つずつ書き出し、GRANT と突き合わせます。', ['sample']),
      wrong('all', 'ALL を付けている', '削除、表の切り詰め、参照の作成まで許します。', '必要な操作だけを並べます。', ['sample', 'least-privilege']),
      wrong('whole-table', '表の全部の列を見せている', '列ごとの権限を付けても、表への SELECT があると全部の列が読めます。', '表への SELECT を外し、列だけに付けます。', ['sample']),
      wrong('role-option', 'ロールの属性や、付与の権利が余っている', 'CREATEROLE や WITH GRANT OPTION があると、自分や他人の権限を増やせます。', '属性を付けずに作ります。', ['sample', 'least-privilege']),
      wrong('open', '取引を確定していない', 'BEGIN の後に COMMIT がないと、全部取り消されます。', 'COMMIT で終えます。', ['sample']),
    ],
  },
  'DBE-09': {
    requester: '会員サポート', purpose: '退会しても貸出の履歴を残し、同じアドレスで再登録できるようにする。', deliverables: [SQL, 'change_diff', 'table_definition'],
    points: [['normal', '退会の記録、利用中の会員だけの VIEW'], ['abnormal', '利用中の会員どうしの重複'], ['boundary', '同じ名前の別の会員、似たアドレス'], ['volume', '会員500人']],
    mistakes: [
      wrong('deleted', '行を消している', '貸出の履歴が、誰のものか分からなくなります。', '消さずに、退会した日を入れます。', ['sample', 'other-data', 'many-members']),
      wrong('by-id', '会員番号や名前で対象を選んでいる', '別のデータでは、別の人が退会になります。', '依頼にあるメールアドレスと、完全に一致する行だけを選びます。', ['other-data', 'many-members']),
      wrong('old-index', '重複の決まりを変えていない', '退会した人のアドレスも重複とみなされます。', '条件付きの一意索引に替えます。', ['register-again']),
      wrong('view-all', 'VIEW が全員を見せている', '退会した人が画面に出ます。', 'WHERE deleted_at IS NULL を付けます。', ['sample']),
    ],
  },
  'DBE-10': {
    requester: '注文システムの運用担当', purpose: '注文画面と月次の集計を、待たずに使えるようにする。', deliverables: [SQL, 'test_result', 'change_diff'],
    points: [['normal', '画面の検索が索引だけで済むこと'], ['boundary', '10月1日と31日、別の年の10月'], ['volume', '注文6,000件での処理量'], ['abnormal', '余分な索引、データの変更']],
    mistakes: [
      wrong('no-sort', '並べ替えの列が索引にない', '絞った後に、並べ替えが残ります。', '「等号で絞る列、並べ替える列」の順に索引を作ります。', ['screen']),
      wrong('column-order', '索引の列の順が逆', '索引は左の列から使われるので、絞り込みに使えません。', '等号で絞る customer_id を左に置きます。', ['screen']),
      wrong('function', '列を関数に入れている', '関数に入れた列の索引は使えません。', '「以上・未満」で、列をそのまま比べます。', ['report']),
      wrong('edge', '月の最後の日が抜けている', '10月31日の注文が集計に入りません。', "ordered_on < '2026-11-01' とします。", ['report', 'month-edge']),
      wrong('too-many', '索引が多すぎる', '登録のたびに、全部の索引を書き換えます。', '使わない索引と、ほかで代用できる索引を消します。', ['screen']),
    ],
  },
  'DBE-11': {
    requester: '送金システムの運用担当', purpose: '送金がときどき失敗する原因を調べ、起きない書き方にする。', deliverables: [SQL, 'incident_report', 'test_result'],
    points: [['normal', '送金の後の残高'], ['abnormal', 'どの順で進んでも待ち合いにならないこと'], ['boundary', '別の残高、逆の順での実行'], ['procedure', '1つの送金を1つの取引で行うこと']],
    mistakes: [
      wrong('cross-order', '2つの取引がロックする順が逆', '互いに相手の行を待ち、どちらも進めなくなります。', '両方の取引で、口座番号の小さい順にロックします。', ['a-then-b']),
      wrong('split', '送金を2つの取引に分けている', '途中で止まると、お金が消えるか増えます。', '引く更新と足す更新を、1つの取引に入れます。', ['a-then-b']),
      wrong('fixed-balance', '残高を決め打ちしている', '別の残高では、金額が合いません。', 'balance = balance - 3000 のように、今の値から計算します。', ['other-balance', 'b-then-a']),
      wrong('open', '確定していない', 'COMMIT がないと、ロックが残り、変更も取り消されます。', 'COMMIT で終えます。', ['a-then-b']),
    ],
  },
  'DBE-12': {
    requester: '商品管理の開発チーム', purpose: 'サービスを止めずに、価格を計算できる列へ移す。', deliverables: [SQL, 'procedure', 'rollback', 'change_diff', 'table_definition'],
    points: [['normal', '3段階の移行と、各段階でのアプリの登録'], ['boundary', '「,」が2つある価格、0円'], ['abnormal', '表示用の文字が入った価格、途中でやり直した場合'], ['volume', '商品900件']],
    mistakes: [
      wrong('not-null-first', '最初から必須にしている', '新しい列を知らない旧アプリが、登録できなくなります。', '広げる段階では空欄を許し、縮める段階で必須にします。', ['expand']),
      wrong('overwrite', '入力済みの値を上書きしている', '新アプリが書いた正しい値を壊します。', 'WHERE price_yen IS NULL を付けます。', ['backfill', 'many-products']),
      wrong('cast', '「,」や「円」を除いていない', '「12,800円」は 12 になります。', '文字を全部除いてから数値にします。', ['backfill', 'other-prices', 'many-products']),
      wrong('no-constraint', '縮めた後に制約がない', '空欄やマイナスの価格が入ります。', 'NOT NULL と CHECK を付けた表に移します。', ['contract']),
      wrong('lost-rows', '移した行が足りない', '条件を付けて移すと、行が消えます。', '移す前と後で、件数と合計を比べます。', ['contract', 'many-products']),
    ],
  },
  'DBE-13': {
    requester: '注文システムの責任者', purpose: '誤った一括削除の直前の注文を取り戻し、後の正しい注文も残す。', deliverables: [SQL, 'incident_report', 'procedure', 'rollback', 'test_result'],
    points: [['normal', '控えと記録から、14:05:00 の直前を再現すること'], ['boundary', '14:04:59 と 14:05:00 の記録、同じ時刻の記録の順'], ['abnormal', '記録のない注文、削除の後の再登録'], ['volume', '変更の記録 1,400件'], ['procedure', '本番の表を上書きしないこと']],
    mistakes: [
      wrong('backup-only', '控えだけに戻している', '控えの後の、正しい変更まで失われます。', '控えに、変更の記録を順に重ねます。', ['restore']),
      wrong('includes-accident', '14:05:00 の記録まで重ねている', '誤った削除も、もう一度実行することになります。', '14:05:00 より前（等号を含まない）の記録だけを使います。', ['restore', 'other-log', 'long-log']),
      wrong('not-last', '最後の変更を使っていない', '途中の値に戻ります。', '注文ごとに、seq が最大の記録だけを見ます。', ['restore', 'long-log']),
      wrong('deleted-alive', '削除された注文を残している', '最後の記録が D なら、その注文はありません。', '削除が最後の注文を除きます。', ['restore', 'other-log']),
      wrong('overwrote', '今の orders を変えている', '事故の後に入った、正しい注文が消えます。', '別の表に復旧し、確かめてから戻します。', ['restore']),
      wrong('not-lost', '失われた注文だけを選んでいない', '今もある注文まで、戻す一覧に入ります。', '今の orders にない注文だけを出します。', ['lost', 'other-log']),
    ],
  },
  'DBE-14': {
    requester: '分析の担当者', purpose: '個人を特定できない形で、顧客のデータを分析に使う。', deliverables: [SQL, 'table_definition', 'test_result'],
    points: [['normal', 'メールアドレス・電話番号・生年月日を隠すこと'], ['abnormal', '一部だけが空欄の顧客'], ['boundary', '1文字だけのアドレス、短い電話番号'], ['procedure', '後から増えた顧客も見えること']],
    mistakes: [
      wrong('copied-table', '表にコピーしている', '後から増えた顧客が見えず、元を消しても控えが残ります。', 'TABLE ではなく VIEW にします。', ['new-customer']),
      wrong('fixed-position', '文字の位置を決め打ちしている', '長さの違うアドレスや電話番号で、隠す所がずれます。', '「@」の位置と、末尾からの位置で切り出します。', ['sample', 'new-customer', 'partly-empty']),
      wrong('null-filled', '空欄を別の値に変えている', '「値がない」ことが分からなくなります。', 'NULL のまま残します。', ['sample', 'partly-empty']),
      wrong('leak', '個人情報の列を出している', '名前や元のアドレスが見えると、隠したことになりません。', '頼まれた5列だけを出します。', ['sample']),
    ],
  },
  'DBE-15': {
    requester: '問い合わせ窓口', purpose: '遅くなった画面を、原因をまとめて直す。', deliverables: [SQL, 'incident_report', 'change_diff', 'test_result'],
    points: [['normal', '2つの画面が索引で済むこと'], ['boundary', '12月1日と31日、コメントのない問い合わせ'], ['volume', '問い合わせとコメントが多いときの処理量'], ['abnormal', '使わない索引、重複した索引']],
    mistakes: [
      wrong('unused-index', '使わない索引を残している', '登録が遅いままです。', '重複した索引と、使われない索引を消します。', ['detail']),
      wrong('sort', 'コメントの並べ替えが残っている', '問い合わせで絞った後に、並べ替えています。', 'ticket_id と posted_at の順に索引を作ります。', ['detail']),
      wrong('function', '列を関数に入れている', 'lower や substr に入れた列の索引は使えません。', '値をそのまま比べます。', ['list']),
      wrong('inner-join', 'コメントのない問い合わせが消えている', 'JOIN は、相手のない行を捨てます。', 'LEFT JOIN を使い、count には相手の列を指定します。', ['list', 'month-edge']),
    ],
  },
};

const KINDS = { normal: '正常系', abnormal: '異常系', boundary: '境界', volume: '量', procedure: '進め方' };
export const DELIVERABLES = {
  sql_file: 'SQL ファイル', table_definition: 'テーブル定義書', er_diagram: 'ER 図', test_result: 'テスト結果',
  change_diff: '変更差分', incident_report: '障害報告書', procedure: '作業手順書', rollback: '切り戻し手順書',
};
export const mistakesOf = id => structuredClone(BRIEFS[id]?.mistakes ?? []);

// 業務仕様書。engine を渡すと、初期環境の表と行数も入る（PostgreSQL 専用の DBE-08 を除く）。
export function briefOf(task, { engine = null, fidelity = null } = {}) {
  const brief = BRIEFS[task.id];
  if (!brief) return null;
  const lines = text(task.instructions).split('\n');
  let environment = null;
  if (engine && task.starter.engine !== 'postgresql' && task.starter.setup?.length) {
    const database = createDatabase(engine);
    try {
      if (database.execute(text(task.starter.setup)).code === 'OK') environment = catalogOf(database).tables.map(({ name, rowCount, columns }) => ({ name, rowCount, columns: columns.map(column => column.name) }));
    } finally { database.close(); }
  }
  return {
    id: task.id, title: task.title, requester: brief.requester, purpose: brief.purpose,
    request: text(task.instructions), conditions: lines.filter(line => /^・/.test(line)).map(line => line.slice(1)),
    steps: (task.steps ?? []).map(({ id, title, prompt }) => ({ id, title, prompt })),
    deliverables: brief.deliverables.map(kind => ({ kind, title: DELIVERABLES[kind] })),
    points: brief.points.map(([kind, label]) => ({ kind, title: KINDS[kind], label })),
    hints: task.guidance.length, environment, fidelity,
  };
}
