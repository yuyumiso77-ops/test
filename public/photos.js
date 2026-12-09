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
  const hasKey = (itemNo) => !!(itemNo && photos.has(String(itemNo).toUpperCase()));
  // 특정 아이템넘버(색상)의 사진을 직접 렌더 (pc는 평가 툴팁용)
  function imgKey(itemNo, size = 40, pc = '', blank = true) {
    const k = hasKey(itemNo) ? String(itemNo).toUpperCase() : null;
    if (!k) { if (!blank) return null; const s = document.createElement('span'); s.className = 'fj-ph fj-ph-none'; s.style.width = s.style.height = size + 'px'; if (pc) s.dataset.pc = pc; return s; }
    const a = document.createElement('a'); a.className = 'fj-ph'; a.href = 'photos/' + k + '.jpg'; a.target = '_blank'; a.rel = 'noopener'; a.title = (pc ? pc + ' · ' : '') + 'ITEM ' + k; if (pc) a.dataset.pc = pc;
    const i = document.createElement('img'); i.src = 'photos/' + k + '.jpg'; i.alt = pc || k; i.loading = 'lazy'; i.width = i.height = size; a.append(i);
    return a;
  }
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
#fjev-tip .memo{margin-top:6px;padding-top:6px;border-top:1px solid var(--color-border-line);color:var(--color-fg-muted);font-style:italic}
#fjev-tip .more{margin-top:5px;color:var(--c1,#2f5fd0);font-weight:600;font-size:11.5px}
#fjev-modal{position:fixed;inset:0;z-index:10000;background:rgba(0,0,0,.45);display:none;align-items:center;justify-content:center;padding:16px}
#fjev-modal.on{display:flex}
#fjev-modal .m-card{position:relative;width:min(560px,100%);max-height:86vh;overflow:auto;background:var(--cds-surface-popover,var(--color-panel,#fff));color:var(--color-fg,#17191c);border:1px solid var(--color-border-line,#e3e6ea);border-radius:16px;box-shadow:0 16px 48px rgba(0,0,0,.4);padding:18px 20px}
#fjev-modal .m-x{position:absolute;top:12px;right:12px;width:30px;height:30px;border-radius:8px;border:1px solid var(--color-border-line);background:transparent;color:var(--color-fg-muted);font-size:14px;cursor:pointer;line-height:1}
#fjev-modal .m-nm{font-weight:700;font-size:16px;padding-right:34px}#fjev-modal .m-pc{font-weight:500;color:var(--color-fg-muted);font-size:12px;margin-left:6px}
#fjev-modal .score{font-weight:800}#fjev-modal .s-good{color:var(--color-ok,#138a52)}#fjev-modal .s-bad{color:var(--color-bad,#c8372d)}#fjev-modal .s-mid{color:var(--c2,#e0782b)}
#fjev-modal .m-stat{margin-top:6px;font-size:13px}#fjev-modal .k{color:var(--color-fg-muted)}
#fjev-modal .m-sec{margin:14px 0 7px;font-weight:700;font-size:13px;padding-bottom:4px;border-bottom:1px solid var(--color-border-line)}
#fjev-modal .m-sec.bad{color:var(--color-bad,#c8372d)}#fjev-modal .m-sec.good{color:var(--color-ok,#138a52)}
#fjev-modal .m-cm{display:flex;gap:8px;align-items:baseline;padding:5px 0;font-size:13px;line-height:1.5;border-bottom:1px solid var(--cds-chart-grid,#eef1f5)}
#fjev-modal .m-store{flex:none;min-width:84px;color:var(--color-fg-muted);font-size:12px}#fjev-modal .m-t{flex:1}
#fjev-modal .m-none{margin-top:14px;color:var(--color-fg-muted)}
#fjev-modal .m-foot{margin-top:16px;font-size:12.5px}#fjev-modal .m-foot a{color:var(--c1,#2f5fd0)}`;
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
    const cm = e.cm || [];
    if (cm.length) { h += `<div class="memo">“${esc(cm[0].t)}”</div>`; h += `<div class="more">💬 매장 코멘트 ${cm.length}개 · 눌러서 전체 보기</div>`; }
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
  // 사진 클릭/탭 → 그 상품 전체 코멘트 모달 (사진 원본은 모달 안 링크로)
  document.addEventListener('click', (ev) => {
    const el = ev.target.closest && ev.target.closest('.fj-ph[data-pc]');
    if (!el || !evMap || !evMap[el.dataset.pc]) return;
    ev.preventDefault(); hide(); openModal(el.dataset.pc, el.getAttribute('href') || '');
  });

  // 전체 코멘트 모달
  let modal;
  function modalEl() {
    if (modal) return modal;
    modal = document.createElement('div'); modal.id = 'fjev-modal';
    modal.innerHTML = '<div class="m-card" role="dialog" aria-modal="true"><button class="m-x" aria-label="닫기">✕</button><div class="m-body"></div></div>';
    document.body.appendChild(modal);
    modal.addEventListener('click', (e) => { if (e.target === modal || e.target.classList.contains('m-x')) closeModal(); });
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeModal(); });
    return modal;
  }
  function closeModal() { if (modal) modal.classList.remove('on'); }
  function openModal(pc, href) {
    const e = evMap[pc]; if (!e) return;
    const m = modalEl(), body = m.querySelector('.m-body');
    const tot = (e.sell.good + e.sell.mid + e.sell.bad) || 1, p = (n) => Math.round(n / tot * 100);
    const scls = e.avg == null ? '' : e.avg >= 3.5 ? 's-good' : e.avg < 3 ? 's-bad' : 's-mid';
    const names = (arr) => (arr || []).map((x) => esc(x[0])).join(', ');
    const cm = e.cm || [], cons = cm.filter((c) => c.k === '단'), pros = cm.filter((c) => c.k === '장');
    const cmHtml = (list) => list.map((c) => `<div class="m-cm">${c.s ? `<span class="m-store">${esc(c.s)}</span>` : ''}<span class="m-t">${esc(c.t)}</span></div>`).join('');
    let h = `<div class="m-nm">${esc(e.nm || pc)}<span class="m-pc">${esc(pc)}</span></div>`;
    h += `<div class="m-stat"><span class="score ${scls}">${e.avg == null ? '—' : '★ ' + e.avg}</span> <span class="k">/ 5 · ${e.n.toLocaleString('ko-KR')}건 평가 · 잘팔림 ${p(e.sell.good)}% · 보통 ${p(e.sell.mid)}% · 잘안팔림 ${p(e.sell.bad)}%</span></div>`;
    if (e.block && e.block.length) h += `<div class="m-stat k">막은 요인: ${names(e.block)}</div>`;
    if (e.cons && e.cons.length) h += `<div class="m-stat k">단점: ${names(e.cons)}${e.pros && e.pros.length ? ' · 장점: ' + names(e.pros) : ''}</div>`;
    if (cons.length) h += `<div class="m-sec bad">아쉬운 점 · 단점 (${cons.length})</div>` + cmHtml(cons);
    if (pros.length) h += `<div class="m-sec good">좋았던 점 · 장점 (${pros.length})</div>` + cmHtml(pros);
    if (!cm.length) h += `<div class="m-none">남겨진 코멘트가 없습니다.</div>`;
    if (href) h += `<div class="m-foot"><a href="${esc(href)}" target="_blank" rel="noopener">상품 사진 원본 보기 ↗</a></div>`;
    body.innerHTML = h; body.scrollTop = 0; m.classList.add('on');
  }

  window.FJPhoto = { ready, key, hasKey, img, imgKey, count: () => byPc.size, evReady, markHas };
})();
