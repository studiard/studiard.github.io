// 画面とサービスワーカーの両方から使う、小さな保存場所（IndexedDB）。
// ログインの鍵（1時間で切れる）と、画像ファイルの目録を受け渡すために使う。
const StudiardKV = (() => {
  let dbp = null;
  function db() {
    dbp ||= new Promise((resolve, reject) => {
      const req = indexedDB.open('studiard', 1);
      req.onupgradeneeded = () => req.result.createObjectStore('kv');
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    return dbp;
  }
  async function run(mode, fn) {
    const d = await db();
    return new Promise((resolve, reject) => {
      const tx = d.transaction('kv', mode);
      const req = fn(tx.objectStore('kv'));
      tx.oncomplete = () => resolve(req?.result);
      tx.onerror = () => reject(tx.error);
    });
  }
  return {
    get: (key) => run('readonly', (s) => s.get(key)),
    set: (key, value) => run('readwrite', (s) => s.put(value, key)),
    del: (key) => run('readwrite', (s) => s.delete(key)),
  };
})();
