// 教材の一覧と、ゲームに入れてよい状態か。
//   ready          実装と検証が済み、SQLite または仮想ワークスペースで正しく評価できる
//   simulation     実物を動かさない模擬。完成扱いにするかは Codex の判断待ち
//   needs_postgres PostgreSQL の同梱が決まるまで、ゲームでは動かない
export const CATALOG = [
  ...['CT-01', 'CT-02', 'CT-06', 'CT-08'].map(id => ({ id, status: 'ready' })),
  ...Array.from({ length: 15 }, (_, i) => `DBE-${String(i + 1).padStart(2, '0')}`).map(id => ({
    id, status: { 'DBE-08': 'needs_postgres', 'DBE-11': 'simulation', 'DBE-13': 'simulation' }[id] ?? 'ready',
  })),
];
