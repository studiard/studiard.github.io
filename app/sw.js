// サービスワーカー：ブラウザの中で動く「画像サーバー」。
// 画面が /book-assets/〇〇.jpg や /assets/〇〇.jpg を読もうとしたら、
// Googleドライブから取ってきて返す。一度取った画像は端末に保存して、次からはすぐ出す。
importScripts('kv.js');

const CACHE = 'studiard-images-v1';
const ROUTES = [
  { prefix: '/book-assets/', table: 'bookAssets' },
  { prefix: '/assets/', table: 'appAssets' },
];

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));

self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);
  if (url.origin !== self.location.origin || event.request.method !== 'GET') return;
  const route = ROUTES.find((r) => url.pathname.includes(r.prefix));
  if (!route) return;
  const name = decodeURIComponent(url.pathname.slice(url.pathname.lastIndexOf(route.prefix) + route.prefix.length));
  event.respondWith(serveImage(route, name));
});

const notFound = (msg) => new Response(msg, { status: 404, headers: { 'Content-Type': 'text/plain; charset=utf-8' } });

async function serveImage(route, name) {
  const key = new Request(`${self.registration.scope}__img__/${route.table}/${encodeURIComponent(name)}`);
  const cache = await caches.open(CACHE);
  const hit = await cache.match(key);
  if (hit) return hit;

  const source = await StudiardKV.get('source');
  if (source?.kind === 'local') {
    // 開発用（このMacの localhost だけ）：手元のファイルをそのまま返す
    const res = await fetch(`${source.base}/${route.table === 'bookAssets' ? 'book-assets' : 'app-assets'}/${encodeURIComponent(name)}`);
    return res.ok ? res : notFound('画像が見つかりません');
  }

  const setup = await StudiardKV.get('setup');
  const id = setup?.[route.table]?.[name];
  if (!id) return notFound('画像が見つかりません: ' + name);
  const token = await StudiardKV.get('token');
  if (!token || Date.now() > token.expiresAt) {
    tellPages({ type: 'token-expired' });
    return new Response('ログインの有効期限が切れました', { status: 401 });
  }
  let res;
  try {
    res = await fetch(`https://www.googleapis.com/drive/v3/files/${id}?alt=media`, { headers: { Authorization: 'Bearer ' + token.value } });
  } catch {
    return new Response('ネットに接続できません', { status: 503 });
  }
  if (res.status === 401) { tellPages({ type: 'token-expired' }); return new Response('ログインの有効期限が切れました', { status: 401 }); }
  if (!res.ok) return notFound('画像を読み込めませんでした');
  const blob = await res.blob();
  const type = /\.png$/i.test(name) ? 'image/png' : /\.webp$/i.test(name) ? 'image/webp' : 'image/jpeg';
  const out = new Response(blob, { headers: { 'Content-Type': type, 'Cache-Control': 'no-cache' } });
  await cache.put(key, out.clone());
  return out;
}

async function tellPages(msg) {
  for (const c of await self.clients.matchAll({ type: 'window' })) c.postMessage(msg);
}
