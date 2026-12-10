/* bsro 서비스워커
 *
 * GitHub Pages(https://crashedsystem.github.io/bsro/) 와 라즈베리파이(https://indev.asuscomm.com/bsro/)
 * 둘 다 서브패스라 **모든 경로는 상대 경로**만 쓴다. 슬래시로 시작하는 절대 경로를 쓰면 파이에서 루트를 본다.
 *
 * 캐시 전략
 *   - HTML(이동)·JS·CSS·data/meta.json: network-first, 실패하면 캐시 (업데이트가 바로 닿는다)
 *   - 아이콘·초상화 등 이미지: cache-first + 런타임 캐시 (한 번 받으면 다시 안 받는다)
 *   - 다른 출처(초상화 CDN 폴백 등): 손대지 않는다
 *
 * JS/CSS 를 cache-first 로 두면 sw.js 자체가 안 바뀌는 한 영원히 옛 파일이 나간다.
 * 작은 파일이라 network-first 로 두고, 끊겼을 때만 캐시로 떨어진다.
 */
const VERSION = 'bsro-v13';
const SHELL = VERSION + '-shell';
const RUNTIME = VERSION + '-runtime';

const PRECACHE = [
  './',
  './index.html',
  './engine.js',
  './app.js',
  './vendor/jsQR.js',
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
    // cache: 'reload' — GitHub Pages 가 HTML 에 max-age=600 을 주므로, 기본 fetch 는
    // 최대 10분 묵은 HTML 을 돌려준다. 배포가 바로 닿게 HTTP 캐시를 건너뛴다.
    const fresh = await fetch(request, { cache: 'reload' });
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

// JS/CSS: 네트워크 우선(작은 파일이라 비용이 없고, 배포가 바로 반영된다), 실패 시 캐시
async function codeFirst(request) {
  const cache = await caches.open(RUNTIME);
  try {
    const fresh = await fetch(request, { cache: 'reload' });
    if (fresh && fresh.ok) cache.put(request, fresh.clone());
    return fresh;
  } catch (err) {
    const hit = await cache.match(request) || await caches.match(request, { ignoreSearch: true });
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
  if (/\.(js|css|webmanifest)$/.test(url.pathname)) { event.respondWith(codeFirst(request)); return; }
  event.respondWith(cacheFirst(request));
});
