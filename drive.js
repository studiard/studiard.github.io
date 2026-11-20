// Googleドライブとのやりとり（ブラウザだけで動く）。
// 権限は drive.file：このアプリが作ったファイルだけを読み書きできる。
const SakuraDrive = (() => {
  const SCOPE = 'https://www.googleapis.com/auth/drive.file';
  const API = 'https://www.googleapis.com/drive/v3';
  const UPLOAD = 'https://www.googleapis.com/upload/drive/v3';
  const FOLDER = 'application/vnd.google-apps.folder';
  let tokenClient = null;
  let token = null; // { value, expiresAt }
  let pending = null;

  function loadGis() {
    if (window.google?.accounts?.oauth2) return Promise.resolve();
    return new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = 'https://accounts.google.com/gsi/client';
      s.async = true;
      s.onload = resolve;
      s.onerror = () => reject(new Error('Googleのログイン機能を読み込めませんでした。ネット接続を確認してください。'));
      document.head.appendChild(s);
    });
  }

  async function init(clientId) {
    if (!clientId) throw new Error('config.js に Google のクライアントIDが設定されていません。');
    await loadGis();
    tokenClient = google.accounts.oauth2.initTokenClient({
      client_id: clientId,
      scope: SCOPE,
      callback: (res) => {
        const p = pending; pending = null;
        if (!p) return;
        if (res.error) return p.reject(new Error('ログインできませんでした: ' + res.error));
        token = { value: res.access_token, expiresAt: Date.now() + (Number(res.expires_in) - 60) * 1000 };
        p.resolve(token.value);
      },
      error_callback: (err) => {
        const p = pending; pending = null;
        if (p) p.reject(new Error(err.type === 'popup_closed' ? 'ログイン画面が閉じられました。' : 'ログインできませんでした: ' + (err.message || err.type)));
      },
    });
  }

  // interactive=true のときはボタン操作から呼ぶ（ポップアップがブロックされないように）
  function signIn(interactive = true) {
    if (!tokenClient) return Promise.reject(new Error('先に init() を呼んでください。'));
    return new Promise((resolve, reject) => {
      pending = { resolve, reject };
      tokenClient.requestAccessToken({ prompt: interactive && !token ? 'consent' : '' });
    });
  }

  function signedIn() { return !!token && Date.now() < token.expiresAt; }

  async function accessToken() {
    if (signedIn()) return token.value;
    return signIn(false);
  }

  function signOut() {
    if (token) google.accounts.oauth2.revoke(token.value, () => {});
    token = null;
  }

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  // 混雑(429)・一時的な失敗(5xx)・通信切れは、間をあけて最大5回までやり直す
  async function request(url, opts = {}, attempt = 0) {
    let res;
    try {
      res = await fetch(url, { ...opts, headers: { ...(opts.headers || {}), Authorization: 'Bearer ' + await accessToken() } });
    } catch (err) {
      if (attempt < 5) { await sleep(1000 * 2 ** attempt + Math.random() * 500); return request(url, opts, attempt + 1); }
      throw new Error('ネットに接続できませんでした。Wi-Fiを確認してください。');
    }
    if (res.ok) return res;
    let msg = res.status + ' ' + res.statusText;
    let reason = '';
    try { const j = await res.json(); msg = j.error?.message || msg; reason = j.error?.errors?.[0]?.reason || ''; } catch {}
    const retry = res.status === 429 || res.status >= 500 || (res.status === 403 && /rateLimit|userRateLimit/i.test(reason));
    if (retry && attempt < 5) { await sleep(1000 * 2 ** attempt + Math.random() * 500); return request(url, opts, attempt + 1); }
    if (res.status === 401) token = null;
    const e = new Error(res.status === 401 ? 'ログインの有効期限が切れました。もう一度ログインしてください。' : 'ドライブとの通信に失敗しました: ' + msg);
    e.status = res.status;
    throw e;
  }

  const q = (s) => "'" + String(s).replace(/\\/g, '\\\\').replace(/'/g, "\\'") + "'";

  async function find(name, parentId, mimeType) {
    const parts = [`name = ${q(name)}`, 'trashed = false'];
    if (parentId) parts.push(`${q(parentId)} in parents`);
    if (mimeType) parts.push(`mimeType = ${q(mimeType)}`);
    const url = `${API}/files?q=${encodeURIComponent(parts.join(' and '))}&fields=files(id,name,mimeType,modifiedTime,version,size)&spaces=drive`;
    const data = await (await request(url)).json();
    return data.files[0] || null;
  }

  async function list(parentId) {
    const out = [];
    let pageToken = '';
    do {
      const url = `${API}/files?q=${encodeURIComponent(`${q(parentId)} in parents and trashed = false`)}&fields=nextPageToken,files(id,name,mimeType,modifiedTime,version,size)&pageSize=1000${pageToken ? '&pageToken=' + pageToken : ''}`;
      const data = await (await request(url)).json();
      out.push(...data.files);
      pageToken = data.nextPageToken || '';
    } while (pageToken);
    return out;
  }

  async function folder(name, parentId) {
    const found = await find(name, parentId, FOLDER);
    if (found) return found;
    const body = { name, mimeType: FOLDER, ...(parentId ? { parents: [parentId] } : {}) };
    return (await request(`${API}/files?fields=id,name,mimeType,modifiedTime,version`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    })).json();
  }

  // 新規作成（fileId なし）または上書き（fileId あり）
  async function upload({ name, parentId, data, mimeType = 'application/octet-stream', fileId }) {
    const blob = data instanceof Blob ? data : new Blob([data], { type: mimeType });
    const meta = fileId ? {} : { name, ...(parentId ? { parents: [parentId] } : {}) };
    const form = new FormData();
    form.append('metadata', new Blob([JSON.stringify(meta)], { type: 'application/json' }));
    form.append('file', blob);
    const url = `${UPLOAD}/files${fileId ? '/' + fileId : ''}?uploadType=multipart&fields=id,name,mimeType,modifiedTime,version,size,md5Checksum`;
    return (await request(url, { method: fileId ? 'PATCH' : 'POST', body: form })).json();
  }

  async function copy(fileId, name, parentId) {
    return (await request(`${API}/files/${fileId}/copy?fields=id,name,mimeType,modifiedTime,version,size,md5Checksum`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name, parents: [parentId] }),
    })).json();
  }

  async function meta(fileId) {
    return (await request(`${API}/files/${fileId}?fields=id,name,mimeType,modifiedTime,version,size,md5Checksum`)).json();
  }

  async function readBlob(fileId) { return (await request(`${API}/files/${fileId}?alt=media`)).blob(); }
  async function readText(fileId) { return (await request(`${API}/files/${fileId}?alt=media`)).text(); }

  function tokenInfo() { return token ? { ...token } : null; }

  function minutesLeft() { return token ? Math.max(0, Math.floor((token.expiresAt - Date.now()) / 60000)) : 0; }

  return { init, signIn, signOut, signedIn, minutesLeft, tokenInfo, accessToken, find, list, folder, upload, copy, meta, readBlob, readText };
})();
