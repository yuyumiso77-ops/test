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
    if (!k) { if (!blank) return null; const s = document.createElement('span'); s.className = 'fj-ph fj-ph-none'; s.style.width = s.style.height = size + 'px'; if (pc) s.dataset.pc = pc; return s; }
    const a = document.createElement('a'); a.className = 'fj-ph'; a.href = 'photos/' + k + '.jpg'; a.target = '_blank'; a.rel = 'noopener'; a.title = pc + ' · ITEM ' + k; a.dataset.pc = pc;
    const i = document.createElement('img'); i.src = 'photos/' + k + '.jpg'; i.alt = pc; i.loading = 'lazy'; i.width = i.height = size; a.append(i);
    return a;
  }
  const st = document.createElement('style');
  st.textContent = `.fj-ph{display:inline-block;flex:none;line-height:0}.fj-ph img{object-fit:contain;background:#fff;border-radius:6px;border:1px solid var(--color-border-line)}
.fj-ph-none{border-radius:6px;border:1px dashed var(--color-border-line);display:inline-block;flex:none}
.fj-ph[data-pc].fjev-has{cursor:help}
#fjev-tip{position:fixed;z-index:9999;max-width:320px;background:var(--cds-surface-popover,var(--color-panel,#fff));color:var(--color-fg,#17191c);border:1px solid var(--color-border-line,#e3e6ea);border-radius:12px;box-shadow:var(--cds-shadow-popover,0 8px 28px rgba(0,0,0,.18));padding:11px 13px;font-size:12.5px;line-height:1.5;pointer-events:none;opacity:0;transition:opacity .1s;display:none}
#fjev-tip.on{opacity:1;display:block}
#fjev-tip .nm{font-weight:700;font-size:13.5px;margin-bottom:2px}#fjev-tip .pc{font-weight:500;color:var(--color-fg-muted);font-size:11.5px;margin-left:4px}
#fjev-tip .score{font-weight:800;font-size:15px}#fjev-tip .s-good{color:var(--color-ok,#138a52)}#fjev-tip .s-bad{color:var(--color-bad,#c8372d)}#fjev-tip .s-mid{color:var(--c2,#e0782b)}
#fjev-tip .ln{margin-top:5px}#fjev-tip .k{color:var(--color-fg-muted)}
#fjev-tip .memo{margin-top:6px;padding-top:6px;border-top:1px solid var(--color-border-line);color:var(--color-fg-muted);font-style:italic}`;
  document.head.append(st);

  // 상품 평가(매장 조사) → 사진 hover 툴팁
  let evMap = null;
  const evReady = fetch('/api/evals', { cache: 'no-store' }).then((r) => (r.ok ? r.json() : null)).then((d) => { evMap = (d && d.map) || {}; markHas(); }).catch(() => { evMap = {}; });
  function markHas() { if (!evMap) return; document.querySelectorAll('.fj-ph[data-pc]').forEach((e) => { if (evMap[e.dataset.pc]) e.classList.add('fjev-has'); }); }
  let tip;
  function tipEl() { if (!tip) { tip = document.createElement('div'); tip.id = 'fjev-tip'; document.body.appendChild(tip); } return tip; }
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  function html(pc, e) {
    const tot = (e.sell.good + e.sell.mid + e.sell.bad) || 1, p = (n) => Math.round(n / tot * 100);
    const scls = e.avg == null ? '' : e.avg >= 3.5 ? 's-good' : e.avg < 3 ? 's-bad' : 's-mid';
    const names = (arr) => (arr || []).map((x) => esc(x[0])).join(', ');
    let h = `<div class="nm">${esc(e.nm || pc)}<span class="pc">${esc(pc)}</span></div>`;
    h += `<div><span class="score ${scls}">${e.avg == null ? '—' : '★ ' + e.avg}</span> <span class="k">/ 5 · ${e.n.toLocaleString('ko-KR')}건 평가</span></div>`;
    if (tot > 1 || e.sell.good + e.sell.mid + e.sell.bad) h += `<div class="ln"><span class="k">판매:</span> 잘팔림 ${p(e.sell.good)}% · 보통 ${p(e.sell.mid)}% · 잘안팔림 ${p(e.sell.bad)}%</div>`;
    if (e.block && e.block.length) h += `<div class="ln"><span class="k">막은 요인:</span> ${names(e.block.slice(0, 2))}</div>`;
    if (e.cons && e.cons.length) h += `<div class="ln"><span class="k">단점:</span> ${names(e.cons.slice(0, 3))}</div>`;
    if (e.memo && e.memo.length) h += `<div class="memo">“${esc(e.memo[0])}”</div>`;
    return h;
  }
  function show(el) {
    if (!evMap) return; const pc = el.dataset.pc, e = pc && evMap[pc]; if (!e) return;
    const t = tipEl(); t.innerHTML = html(pc, e); t.classList.add('on');
    const r = el.getBoundingClientRect(), tr = t.getBoundingClientRect();
    let left = Math.min(Math.max(8, r.left + r.width / 2 - tr.width / 2), innerWidth - tr.width - 8);
    let top = r.top - tr.height - 8; if (top < 8) top = r.bottom + 8; // 위 공간 부족하면 아래로
    t.style.left = left + 'px'; t.style.top = top + 'px';
  }
  function hide() { if (tip) tip.classList.remove('on'); }
  document.addEventListener('mouseover', (ev) => { const el = ev.target.closest && ev.target.closest('.fj-ph[data-pc]'); if (el) show(el); });
  document.addEventListener('mouseout', (ev) => { const el = ev.target.closest && ev.target.closest('.fj-ph[data-pc]'); if (el) hide(); });
  // 태블릿: 사진 탭하면 토글(사진 링크 열기 대신 평가 먼저)
  document.addEventListener('touchstart', (ev) => {
    const el = ev.target.closest && ev.target.closest('.fj-ph[data-pc]');
    if (!el || !evMap || !evMap[el.dataset.pc]) { hide(); return; }
    if (tip && tip.classList.contains('on')) { hide(); return; }
    ev.preventDefault(); show(el);
  }, { passive: false });

  window.FJPhoto = { ready, key, img, count: () => byPc.size, evReady, markHas };
})();
