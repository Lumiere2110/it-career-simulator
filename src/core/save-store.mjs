// セーブの置き場所（IndexedDB）。前の版と同じ名前・同じ形で読み書きする。
//   '1'〜'3' 手動の保存   'auto' 自動保存   'previous:1' 1つ前の保存   'before:1' 教材や形式を移す前の控え
//   'career-layout:1' 窓の配置   'info:1' 一覧に出す情報
const layoutKey = key => 'career-layout:' + key;

export function createSaveStore(name = 'it-career-simulator') {
  const opened = new Promise((resolve, reject) => {
    const request = indexedDB.open(name, 1);
    request.onupgradeneeded = () => request.result.createObjectStore('slots');
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  opened.catch(() => {});
  async function within(mode, work) {
    const db = await opened;
    return new Promise((resolve, reject) => {
      const transaction = db.transaction('slots', mode);
      const result = work(transaction.objectStore('slots'));
      transaction.oncomplete = () => resolve(typeof result === 'function' ? result() : undefined);
      transaction.onerror = () => reject(transaction.error);
      transaction.onabort = () => reject(transaction.error);
    });
  }
  const read = keys => within('readonly', slots => {
    const requests = keys.map(key => slots.get(key));
    return () => requests.map(request => request.result);
  });
  return {
    async load(key) { const [data, layout] = await read([key, layoutKey(key)]); return { data, layout }; },
    // 手動の保存は、上書きする前の内容を1つ残す。書き込みは1つのまとまりなので、途中で止まっても片方だけが変わることはない。
    save: (key, data, layout, info) => within('readwrite', slots => {
      if (key !== 'auto') {
        const old = slots.get(key);
        old.onsuccess = () => { if (old.result !== undefined && old.result !== data) slots.put(old.result, 'previous:' + key); slots.put(data, key); };
      } else slots.put(data, key);
      slots.put(layout, layoutKey(key));
      slots.put(info, 'info:' + key);
    }),
    // 移行の前の控えは、最初の1回だけ取る。後の版の内容で上書きしない。
    keepBefore: (key, data) => within('readwrite', slots => { const old = slots.get('before:' + key); old.onsuccess = () => { if (old.result === undefined) slots.put(data, 'before:' + key); }; }),
    async list(keys) {
      const values = await read(keys.flatMap(key => [key, 'info:' + key, 'previous:' + key, 'before:' + key]));
      return new Map(keys.map((key, i) => [key, { used: values[i * 4] !== undefined, info: values[i * 4 + 1], previous: values[i * 4 + 2] !== undefined, before: values[i * 4 + 3] !== undefined }]));
    },
  };
}
