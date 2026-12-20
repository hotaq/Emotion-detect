// Service worker แบบเบา: เก็บเฉพาะไฟล์หน้าเว็บ (shell) ไว้เปิดเร็ว/ติดตั้งได้
// ไม่แตะคำขอไป Gemini (คนละโดเมน) และไม่แตะ POST ใด ๆ -> ผ่านเน็ตตรงเสมอ
const CACHE = "henjai-shell-v1";
const SHELL = ["/", "/app.js", "/gemini.js", "/manifest.webmanifest", "/icon-192.png", "/icon-512.png", "/apple-touch-icon.png"];

self.addEventListener("install", e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", e => {
  e.waitUntil(caches.keys()
    .then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});

// network-first: ได้เวอร์ชันใหม่เสมอเมื่อมีเน็ต ออฟไลน์ค่อยใช้ของที่เก็บไว้
self.addEventListener("fetch", e => {
  const r = e.request, u = new URL(r.url);
  if (r.method !== "GET" || u.origin !== location.origin || !SHELL.includes(u.pathname)) return;
  e.respondWith(fetch(r).then(res => {
    if (res.ok) { const copy = res.clone(); caches.open(CACHE).then(c => c.put(r, copy)); }
    return res;
  }).catch(() => caches.match(r)));
});
