// Mac版 → ブラウザ版の移行（migrate.html から使う。テストからも呼べるように分けてある）
const Migrate = (() => {
  const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
  const EXCELS = ['学習実績.xlsx', '学習計画.xlsx', 'しおり.xlsx'];
  const clone = (x) => JSON.parse(JSON.stringify(x));
// ---- 合わせ方（Mac版の記録を正とし、ブラウザ版だけにある記録を足す） ----
  const api = {
  plan(mac, drive, setupTime) {
    const out = clone(mac);
    const macIds = (list) => new Set((list || []).map((x) => x.id));
    const onlyIn = (list, ids) => (list || []).filter((x) => !ids.has(x.id));
    // ブラウザ版の記録は、Mac版の Excel にはまだ無いので「Excelへ未反映」に戻す（移行後にアプリが書き足す）
    const browserAttempts = onlyIn(drive.attempts, macIds(mac.attempts)).map((a) => { const b = { ...a }; delete b.excelRow; return b; });
    const browserSessions = onlyIn(drive.sessions, macIds(mac.sessions));
    const browserChanges = onlyIn(drive.changes, macIds(mac.changes));
    out.attempts = [...(mac.attempts || []), ...browserAttempts];
    out.sessions = [...(mac.sessions || []), ...browserSessions];
    out.changes = [...(mac.changes || []), ...browserChanges];
    // しおり：Mac版のもの＋初期設定のあとにブラウザ版で新しく挟んだもの
    const browserBookmarks = Object.fromEntries(Object.entries(drive.bookmarks || {}).filter(([k, b]) => !(k in (mac.bookmarks || {})) && String(b.at || '') > String(setupTime || '')));
    out.bookmarks = { ...(mac.bookmarks || {}), ...browserBookmarks };
    out.revision = Math.max(mac.revision || 0, drive.revision || 0) + 1;
    return { state: out, browserAttempts, browserSessions, browserBookmarks };
  },
  };


async function runMigration({ drive, setup, setupId, mergedState, files, stamp }) {
  const backup = await drive.folder('バックアップ', setup.folders.root);
  const dir = await drive.folder('移行前_' + stamp, backup.id);
  for (const name of ['state.json', ...EXCELS]) if (setup.files[name]) await drive.copy(setup.files[name], name, dir.id);
  for (const name of EXCELS) {
    if (!files[name]) continue;
    const res = await drive.upload({ name, parentId: setup.folders.root, fileId: setup.files[name], data: files[name], mimeType: XLSX_MIME });
    setup.files[name] = res.id;
  }
  const body = JSON.stringify({ format: 'studiard-state', version: 1, savedAt: new Date().toISOString(), source: 'migration', state: mergedState });
  await drive.upload({ fileId: setup.files['state.json'], data: body, mimeType: 'application/json' });
  setup.migratedAt = new Date().toISOString();
  await drive.upload({ fileId: setupId, data: JSON.stringify(setup, null, 1), mimeType: 'application/json' });
  return dir;
}

  api.run = runMigration;
  api.EXCELS = EXCELS;
  return api;
})();
