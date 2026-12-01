// 앱 설치용 서비스 워커: 자료는 늘 서버에서 새로 받습니다(저장해 두지 않음). 인터넷이 끊기면 안내 화면만 보여 줍니다.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));
self.addEventListener('fetch', (e) => {
  if (e.request.mode !== 'navigate') return;
  e.respondWith(fetch(e.request).catch(() => new Response('<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>FJ 매출</title><p style="font-family:sans-serif;padding:32px;line-height:1.6">인터넷에 연결되어 있지 않습니다.<br>연결된 뒤 다시 열어 주세요.</p>', { headers: { 'Content-Type': 'text/html; charset=utf-8' } })));
});
