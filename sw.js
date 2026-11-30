/* Giữ sẵn trang web ở máy quầy để mở được cả khi mất mạng (khởi động lại
   máy giữa lúc rớt mạng vẫn vào được trang quét vân tay).

   - Mở trang: hỏi mạng trước (luôn lấy bản mới nhất), không có mạng mới
     dùng bản đã giữ.
   - css / js / biểu tượng: mỗi bản có ?v= riêng, nên giữ theo đúng địa chỉ,
     có rồi thì dùng luôn.
   - Lệnh máy chủ (api/) và chương trình vân tay (127.0.0.1) KHÔNG đi qua
     đây — dữ liệu luôn phải là dữ liệu thật.
   Chỉ máy có đầu đọc mới đăng ký file này (js/vantay.js). */
const KHO = 'vtgym-trang-1';

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', e => e.waitUntil((async () => {
  for (const k of await caches.keys()) if (k !== KHO) await caches.delete(k);
  await self.clients.claim();
})()));

self.addEventListener('fetch', e => {
  const q = e.request;
  if (q.method !== 'GET') return;
  const u = new URL(q.url);
  if (u.origin !== location.origin || u.pathname.includes('/api/')) return;

  if (q.mode === 'navigate'){
    e.respondWith((async () => {
      try{
        const r = await fetch(q);
        if (r.ok){ const c = await caches.open(KHO); await c.put('trang', r.clone()); }
        return r;
      }catch(err){
        const c = await caches.open(KHO);
        return (await c.match('trang')) || Response.error();
      }
    })());
    return;
  }

  if (/\.(css|js|svg|webmanifest)$/.test(u.pathname)){
    e.respondWith((async () => {
      const c = await caches.open(KHO);
      const co = await c.match(q);
      if (co) return co;
      const r = await fetch(q);
      if (r.ok){
        await c.put(q, r.clone());
        /* Bỏ các bản cũ của cùng file (khác ?v=) cho kho khỏi phình. */
        for (const k of await c.keys()){ const ku = new URL(k.url); if (ku.pathname === u.pathname && ku.search !== u.search) await c.delete(k); }
      }
      return r;
    })());
  }
});
