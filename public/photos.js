// 제품 사진 공용 도구 (Railway 사이트 전용)
// 사진: 저장 공간 photos/<ITEM번호>.jpg, 품번 ↔ ITEM번호: data/item_map.csv
// 품번마다 매출이 가장 큰 ITEM번호 중 사진이 있는 것을 씁니다.
(() => {
  const byPc = new Map();
  let photos = new Set();
  const ready = Promise.all([
    fetch('/api/photos', { cache: 'no-store' }).then((r) => (r.ok ? r.json() : { items: [] })).catch(() => ({ items: [] })),
    fetch('data/item_map.csv', { cache: 'no-cache' }).then((r) => (r.ok ? r.text() : '')).catch(() => ''),
  ]).then(([p, t]) => {
    photos = new Set((p.items || []).map((x) => String(x).toUpperCase()));
    const rows = t ? d3.csvParse(t.replace(/^﻿/, '')) : [];
    for (const r of rows) {
      const k = String(r.item_no || '').toUpperCase();
      if (!photos.has(k)) continue;
      const o = byPc.get(r.product_code);
      if (!o || (+r.net || 0) > o.net) byPc.set(r.product_code, { k, net: +r.net || 0 });
    }
  });
  const key = (pc) => (byPc.get(pc) || {}).k || null;
  // 작은 사진(누르면 큰 사진). 사진이 없으면 빈 칸(같은 너비) 또는 null
  function img(pc, size = 40, blank = true) {
    const k = key(pc);
    if (!k) { if (!blank) return null; const s = document.createElement('span'); s.className = 'fj-ph fj-ph-none'; s.style.width = s.style.height = size + 'px'; return s; }
    const a = document.createElement('a'); a.className = 'fj-ph'; a.href = 'photos/' + k + '.jpg'; a.target = '_blank'; a.rel = 'noopener'; a.title = pc + ' · ITEM ' + k;
    const i = document.createElement('img'); i.src = 'photos/' + k + '.jpg'; i.alt = pc; i.loading = 'lazy'; i.width = i.height = size; a.append(i);
    return a;
  }
  const st = document.createElement('style');
  st.textContent = `.fj-ph{display:inline-block;flex:none;line-height:0}.fj-ph img{object-fit:contain;background:#fff;border-radius:6px;border:1px solid var(--color-border-line)}
.fj-ph-none{border-radius:6px;border:1px dashed var(--color-border-line);display:inline-block;flex:none}`;
  document.head.append(st);
  window.FJPhoto = { ready, key, img, count: () => byPc.size };
})();
