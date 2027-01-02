// データベースエンジニアの継続業務 15 件（暫定教材）。1件ごとに、src/virtual/jobs/db の生成器を割り当てる。
// WITH RECURSIVE が要る生成器（X-DB-05、X-DB-16）は使わない。自由入力の SQL では、終わらない処理を防ぐために止めてある。
// keys が2つ以上のものは、シードで、依頼の内容（原因・制約・表の形）も変わる。同じ生成器を、2つの業務で使わない。
export const DB_ORDERS = [
  { id: 'CONT-DBE-01', title: '条件に合うデータの抽出', keys: ['X-DB-03', 'X-DB-07'], terms: ['WHERE', 'NOT EXISTS', 'NULL'] },
  { id: 'CONT-DBE-02', title: '予約の重なりの調査', keys: ['X-DB-04'], terms: ['JOIN', '境界値'] },
  { id: 'CONT-DBE-03', title: '定期報告の集計', keys: ['X-DB-01'], terms: ['集計', 'GROUP BY', 'LEFT JOIN'] },
  { id: 'CONT-DBE-04', title: '順位と累計の資料', keys: ['X-DB-02', 'X-DB-06'], terms: ['ウィンドウ関数', 'PARTITION BY', 'OVER'] },
  { id: 'CONT-DBE-05', title: '比較表の作成', keys: ['X-DB-08', 'X-DB-09', 'X-DB-10'], terms: ['集計', 'COALESCE', 'LAG'] },
  { id: 'CONT-DBE-06', title: '集計の誤りの修正', keys: ['X-DB-11', 'X-DB-12'], terms: ['COUNT(DISTINCT 列)', 'NULL', 'ON と WHERE'] },
  { id: 'CONT-DBE-07', title: 'データ品質の問題の解消', keys: ['X-DB-22', 'X-DB-27'], terms: ['データ品質', 'trim と lower', '外部キー'] },
  { id: 'CONT-DBE-08', title: '新しい業務の表の設計', keys: ['X-DB-13', 'X-DB-14'], terms: ['主キー', '外部キー', '制約'] },
  { id: 'CONT-DBE-09', title: '表の分け直し', keys: ['X-DB-15'], terms: ['正規化', '重複', 'スキーマ移行'] },
  { id: 'CONT-DBE-10', title: '取り込みの失敗の対応', keys: ['X-DB-31', 'X-DB-18'], terms: ['制約', '取引（トランザクション）', 'データ品質'] },
  { id: 'CONT-DBE-11', title: '使っている表の変更', keys: ['X-DB-17', 'X-DB-33'], terms: ['スキーマ移行', '広げる（expand）', '埋める（backfill）'] },
  { id: 'CONT-DBE-12', title: '遅い画面の改善', keys: ['X-DB-19', 'X-DB-20'], terms: ['索引（インデックス）', '実行計画', 'SCAN と SEARCH'] },
  { id: 'CONT-DBE-13', title: '取引を使う安全な変更', keys: ['X-DB-21', 'X-DB-32'], terms: ['取引（トランザクション）', '影響行数', 'ROLLBACK'] },
  { id: 'CONT-DBE-14', title: '控えと復旧', keys: ['X-DB-25', 'X-DB-26'], terms: ['バックアップ', '時点復旧', '影響範囲'] },
  { id: 'CONT-DBE-15', title: '個人情報と変更の記録', keys: ['X-DB-24', 'X-DB-28', 'X-DB-29', 'X-DB-30'], terms: ['個人情報', 'マスキング', 'VIEW', '変更の記録'] },
];
