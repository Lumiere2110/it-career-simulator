// 教材の一覧と、ゲームに入れてよい状態か。
//   ready          実装と検証が済み、SQLite または仮想ワークスペースで正しく評価できる
//   simulation     実物を動かさない模擬。完成扱いにするかは Codex の判断待ち
// 何が本物の機能で、何が模擬かを、画面に出せる形で分ける。
//   real       本物のエンジンが動く部分
//   simulated  教材用に作った模擬。本物の動きとは限らない
//   missing    扱っていない部分
export const FIDELITY = {
  'DBE-08': {
    engine: '教材用の権限モデル',
    real: [], simulated: ['ロール、所属、GRANT、REVOKE、列ごとの権限の判定（PGlite と比べ、違いがないことを確かめた範囲）'],
    missing: ['接続元の制限、パスワード認証、複数の接続', '行単位の権限（RLS）、既定の権限、ビューと関数の権限'],
  },
  'DBE-11': {
    engine: 'SQLite + 行ロックの模擬',
    real: ['UPDATE の結果、CHECK 制約、取引の確定'], simulated: ['2つの取引の同時実行、行ロック、デッドロックの検出'],
    missing: ['SERIALIZABLE、SAVEPOINT、SKIP LOCKED、ロックの待ち時間、失敗した取引の自動の再実行', 'READ COMMITTED と REPEATABLE READ の見え方は、練習用の環境（practice-labs.mjs）だけで、評価には使わない'],
  },
  'DBE-13': {
    engine: 'SQLite',
    real: ['控えの表と変更の記録を重ねる SQL、復旧した表の確認'], simulated: ['変更の記録（change_log は教材が用意した表）', '時点を指定した復旧、時系列、記録の保管（練習用の環境だけ）'],
    missing: ['本物の WAL、ベースバックアップ、recovery_target_time を使う PITR の操作'],
  },
};

export const CATALOG = [
  ...['CT-01', 'CT-02', 'CT-06', 'CT-08'].map(id => ({ id, status: 'ready' })),
  ...Array.from({ length: 15 }, (_, i) => `DBE-${String(i + 1).padStart(2, '0')}`).map(id => ({
    id, status: { 'DBE-08': 'simulation', 'DBE-11': 'simulation', 'DBE-13': 'simulation' }[id] ?? 'ready',
  })),
];
