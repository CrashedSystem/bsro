/* bsro 서비스워커
 *
 * GitHub Pages(https://crashedsystem.github.io/bsro/) 와 라즈베리파이(https://indev.asuscomm.com/bsro/)
 * 둘 다 서브패스라 **모든 경로는 상대 경로**만 쓴다. 슬래시로 시작하는 절대 경로를 쓰면 파이에서 루트를 본다.
 *
 * 캐시 전략
 *   - 앱 셸(index·engine·app·manifest·아이콘): 프리캐시 + cache-first (오프라인에서도 뜬다)
 *   - data/meta.json: network-first, 실패하면 캐시 (밴픽 데이터는 최신이 우선, 끊기면 마지막 값)
 *   - 초상화 등 나머지 동일 출처 GET: cache-first + 런타임 캐시
 *   - 다른 출처(초상화 CDN 폴백 등): 손대지 않는다
 */
const VERSION = 'bsro-v1';
const SHELL = VERSION + '-shell';
const RUNTIME = VERSION + '-runtime';

const PRECACHE = [
  './',
  './index.html',
  './engine.js',
  './app.js',
  './manifest.webmanifest',
  './assets/icon-192.png',
  './assets/icon-512.png'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(SHELL)
      // 하나가 404 여도 셸 전체가 날아가지 않게 개별로 담는다.
      .then((cache) => Promise.all(PRECACHE.map((url) =>
        cache.add(new Request(url, { cache: 'reload' })).catch(() => null))))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys
        .filter((k) => k !== SHELL && k !== RUNTIME)
        .map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

function isMeta(url) {
  return url.pathname.endsWith('/data/meta.json');
}

async function networkFirst(request) {
  const cache = await caches.open(RUNTIME);
  try {
    const fresh = await fetch(request, { cache: 'no-store' });
    if (fresh && fresh.ok) cache.put(request, fresh.clone());
    return fresh;
  } catch (err) {
    const hit = await cache.match(request) || await caches.match(request, { ignoreSearch: true });
    if (hit) return hit;
    throw err;
  }
}

async function navigationFirst(request) {
  try {
    const fresh = await fetch(request);
    if (fresh && fresh.ok) {
      const cache = await caches.open(SHELL);
      cache.put('./index.html', fresh.clone());
    }
    return fresh;
  } catch (err) {
    const shell = await caches.open(SHELL);
    const hit = (await shell.match('./index.html')) || (await shell.match('./'));
    if (hit) return hit;
    throw err;
  }
}

async function cacheFirst(request) {
  const hit = await caches.match(request);
  if (hit) return hit;
  const fresh = await fetch(request);
  if (fresh && (fresh.ok || fresh.type === 'opaque')) {
    const cache = await caches.open(RUNTIME);
    cache.put(request, fresh.clone());
  }
  return fresh;
}

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;          // 외부(CDN)는 그대로 통과
  if (url.pathname.endsWith('/sw.js')) return;              // 워커 자신은 캐시하지 않는다

  if (isMeta(url)) { event.respondWith(networkFirst(request)); return; }
  if (request.mode === 'navigate') { event.respondWith(navigationFirst(request)); return; }
  event.respondWith(cacheFirst(request));
});
