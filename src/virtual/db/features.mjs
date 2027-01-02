// この環境の SQLite で使える機能と、使えない機能の一覧。画面の説明と資料の元になる。
// native の sample は、テストが実際に動かして確かめる。refused の sample は、断ることを確かめる。
const T = 'CREATE TABLE t (id INTEGER PRIMARY KEY, v INTEGER);';

export const FEATURES = [
  { name: '表の作成・変更・削除', support: 'native', sample: `${T} ALTER TABLE t ADD COLUMN w TEXT; ALTER TABLE t RENAME COLUMN w TO x; ALTER TABLE t DROP COLUMN x; DROP TABLE t;`, note: 'ALTER TABLE でできるのは、表と列の改名、列の追加と削除だけです。型や制約の変更は、新しい表へ移し替えます。' },
  { name: 'PRIMARY KEY・UNIQUE・NOT NULL・CHECK', support: 'native', sample: "CREATE TABLE t (id INTEGER PRIMARY KEY, a TEXT NOT NULL UNIQUE, b INTEGER CHECK (b > 0)); INSERT INTO t VALUES (1, 'x', 1);" },
  { name: '外部キー', support: 'native', sample: `${T} CREATE TABLE c (t_id INTEGER REFERENCES t (id) ON DELETE CASCADE); INSERT INTO t VALUES (1, 1); INSERT INTO c VALUES (1); DELETE FROM t;`, note: 'SQLite の既定では検査しませんが、この環境では常に検査します。' },
  { name: '索引・部分索引・式の索引', support: 'native', sample: `${T} CREATE INDEX a ON t (v) WHERE v > 0; CREATE INDEX b ON t (v * 2);` },
  { name: 'VIEW', support: 'native', sample: `${T} CREATE VIEW w AS SELECT v FROM t; SELECT * FROM w;`, note: '読み取り専用です。' },
  { name: 'トリガー', support: 'native', sample: `${T} CREATE TABLE l (v); CREATE TRIGGER g AFTER INSERT ON t BEGIN INSERT INTO l VALUES (new.v); END; INSERT INTO t VALUES (1, 2);`, note: '行ごとのトリガーだけです。PostgreSQL のような関数の呼び出しはありません。' },
  { name: '取引・SAVEPOINT', support: 'native', sample: `${T} BEGIN; SAVEPOINT a; INSERT INTO t VALUES (1, 1); ROLLBACK TO a; RELEASE a; COMMIT;` },
  { name: 'ウィンドウ関数・CTE・再帰', support: 'native', sample: 'WITH RECURSIVE n (i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 3) SELECT i, sum(i) OVER (ORDER BY i) FROM n;' },
  { name: 'INSERT ... ON CONFLICT、RETURNING', support: 'native', sample: `${T} INSERT INTO t VALUES (1, 1) ON CONFLICT (id) DO UPDATE SET v = excluded.v RETURNING v;` },
  { name: '実行計画', support: 'native', sample: `${T} EXPLAIN QUERY PLAN SELECT * FROM t WHERE id = 1;`, note: 'PostgreSQL の EXPLAIN ANALYZE とは形式が違い、推定の行数や実際の時間は出ません。' },
  { name: '整合性の検査', support: 'native', sample: 'PRAGMA integrity_check; PRAGMA foreign_key_check;' },
  { name: '控えと復元、CSV', support: 'tool', note: 'workbench.mjs の機能です。SQLite のファイルや pg_dump とは形式が違います。' },
  { name: '利用者・ロール・GRANT', support: 'refused', sample: 'GRANT SELECT ON t TO x;', code: 'UNSUPPORTED_SQL', note: 'SQLite に利用者の仕組みはありません。DBE-08 は、PostgreSQL の権限の決まりをまねた教材用のモデル（roles.mjs）で確かめます。' },
  { name: '行ロック・デッドロック', support: 'simulated', note: 'locks.mjs の模擬です。SQLite は、書き込む取引を1つずつしか動かしません。' },
  { name: 'MVCC・分離レベル', support: 'refused', sample: 'SET TRANSACTION ISOLATION LEVEL SERIALIZABLE;', code: 'UNSUPPORTED_SQL', note: '接続が1つなので、ほかの取引から見える値の違いは確かめられません。' },
  { name: '時点を指定した復旧（PITR）', support: 'simulated', note: 'DBE-13 は、変更の記録を重ねる考え方だけを扱います。PostgreSQL の WAL は使いません。' },
  { name: 'ほかのファイルを開く', support: 'refused', sample: "ATTACH DATABASE 'x.db' AS x;", code: 'FORBIDDEN_SQL', note: '安全のため断ります。' },
  { name: '拡張・仮想テーブル', support: 'refused', sample: 'CREATE VIRTUAL TABLE v USING fts5 (body);', code: 'FORBIDDEN_SQL', note: '安全のため断ります。' },
];
