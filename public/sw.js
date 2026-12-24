/* Gia phả họ Nguyễn Hữu - Nguyễn Xuân — service worker (cài như app, xem offline).
   - Điều hướng/HTML: network-first (bản deploy mới không bị kẹt bản cũ),
     mất mạng thì dùng bản đã lưu.
   - File /assets/ có mã băm: cache-first (tên file đổi khi có bản mới).
   - Ảnh/font/static còn lại: stale-while-revalidate.
   - Không đụng Supabase API/realtime; dữ liệu gia phả offline do app tự
     lưu trong localStorage sau khi đăng nhập tải thành công. */
const CACHE_NAME = 'gia-pha-ho-nguyen-v3';
const APP_SHELL = [
  '/',
  '/index.html',
  '/manifest.json',
  '/icon-192.png',
  '/icon-512.png',
  '/images/nha-tho-ho.jpg',
  '/images/ui-title-banner.png',
];

async function precache() {
  const cache = await caches.open(CACHE_NAME);
  await Promise.allSettled(APP_SHELL.map((url) => cache.add(url)));
  // Lưu luôn JS/CSS có mã băm mà index.html đang dùng, để mở offline được
  // ngay cả khi các file đó chưa kịp chạy qua service worker.
  try {
    const res = await fetch('/index.html', { cache: 'no-cache' });
    if (res.ok) {
      const html = await res.clone().text();
      await cache.put('/index.html', res);
      const assets = [...html.matchAll(/(?:src|href)="(\/assets\/[^"]+)"/g)].map((m) => m[1]);
      await Promise.allSettled(assets.map((url) => cache.add(url)));
    }
  } catch {
    /* offline lúc cài: các file sẽ được lưu dần khi có mạng */
  }
}

self.addEventListener('install', (event) => {
  event.waitUntil(precache());
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k))),
      )
      .then(() => self.clients.claim()),
  );
});

function putInCache(request, response) {
  if (!response || !response.ok) return;
  const clone = response.clone();
  caches.open(CACHE_NAME).then((cache) => cache.put(request, clone)).catch(() => {});
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);

  // Supabase API / realtime: luôn đi thẳng mạng, không lưu cache.
  if (url.hostname.includes('supabase')) return;

  // Mở trang: ưu tiên mạng để nhận bản mới, mất mạng dùng bản đã lưu.
  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request)
        .then((res) => {
          putInCache('/index.html', res);
          return res;
        })
        .catch(async () => (await caches.match('/index.html')) || caches.match('/')),
    );
    return;
  }

  // JS/CSS có mã băm trong tên: không bao giờ đổi nội dung -> cache-first.
  if (url.origin === self.location.origin && url.pathname.startsWith('/assets/')) {
    event.respondWith(
      caches.match(request).then(
        (cached) =>
          cached ||
          fetch(request).then((res) => {
            putInCache(request, res);
            return res;
          }),
      ),
    );
    return;
  }

  // Static cùng trang (ảnh, icon, manifest) và font Google:
  // hiện bản đã lưu ngay, đồng thời tải bản mới về cho lần sau.
  const isFont =
    url.hostname === 'fonts.googleapis.com' || url.hostname === 'fonts.gstatic.com';
  if (url.origin === self.location.origin || isFont) {
    event.respondWith(
      caches.match(request).then((cached) => {
        const fetched = fetch(request)
          .then((res) => {
            putInCache(request, res);
            return res;
          })
          .catch(() => cached);
        return cached || fetched;
      }),
    );
  }
});
