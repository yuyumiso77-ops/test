// 매장 선택 연동 (Railway 사이트 전용)
// 맨 위 '매장' 필터에서 매장을 고르면, 여러 매장을 비교하는 표에서도 그 매장에 맞춰 보여 줍니다.
// - 매장 줄은 강조하고 표 안에서 그 줄로 스크롤, 그 매장의 유통사·담당자 줄도 옅게 강조
// - 부진 매장·현장 점검 탭은 그 매장 줄만 남김 (목록에 없으면 안내)
// - 맨 위에 '선택한 매장' 안내 줄 (유통사·담당자, 유통사 안 순위)
(() => {
  const $ = (t, c, x) => { const e = document.createElement(t); if (c) e.className = c; if (x != null) e.textContent = x; return e; };
  const retOf = (n) => (/롯데/.test(n) ? '롯데' : /현대/.test(n) ? '현대' : /신세계/.test(n) ? '신세계' : /갤러리아/.test(n) ? '갤러리아' : /AK/.test(n) ? 'AK플라자' : '');
  const TN = { 가두점: '대리점' };
  // 다른 매장 줄을 숨기고 이 매장만 남길 표 (매장마다 하나씩 고른 목록)
  const ONLY = ['#visit-table', '#weak-table', '#voice-section table'];
  let last = '', busy = false;

  function info(sc) {
    const D = window.dash; let s = null;
    for (const k of ['hist_store_daily', 'store_daily']) { const d = D.data(k); if (d.status === 'ok') for (const r of d.data) if (r.store_code === sc) s = r; }
    const m = D.data('managers'), mg = m.status === 'ok' ? (m.data.find((r) => r.store_code === sc) || {}).manager : '';
    return s ? { sc, store: s.store, short: s.store.replace(/백화점|프리미엄|아울렛|\(.*?\)/g, ' ').replace(/\s+/g, ' ').trim(), type: s.type, ret: retOf(s.store), mgr: mg || '' } : null;
  }

  function banner(I) {
    let b = document.getElementById('fj-focus-bar');
    if (!I) { if (b) b.remove(); return; }
    const tabs = document.querySelector('.fj-tabs'); if (!tabs) return;
    if (!b) { b = $('div', 'fj-focus-bar'); b.id = 'fj-focus-bar'; tabs.before(b); }
    const g = I.ret && (I.type === '백화점' || I.type === '아울렛') ? `${I.ret} ${I.type}` : (TN[I.type] || I.type);
    const txt = `선택한 매장: ${I.store} · ${g}${I.mgr ? ' · 담당 ' + I.mgr : ''}`;
    if (b.dataset.t === txt) return;
    b.dataset.t = txt; b.replaceChildren();
    b.append($('b', '', txt), $('span', '', ' — 모든 탭이 이 매장 기준입니다. 여러 매장을 비교하는 표에서는 이 매장 줄을 강조하고, 유통사·담당자 줄은 옅게 표시합니다.'));
    const x = $('button', '', '전체 매장으로'); x.type = 'button'; x.onclick = () => window.dash.setParams({ store: '' }); b.append(x);
  }

  function apply() {
    if (busy || !window.dash) return; busy = true;
    try {
      const sc = window.dash.params().store || '', I = sc ? info(sc) : null;
      banner(I);
      // 강조 지우기
      document.querySelectorAll('.fj-focus, .fj-focus-soft').forEach((e) => { const k = e.dataset.key; const keep = I && (k === sc || softKey(e, I)); if (!keep) e.classList.remove('fj-focus', 'fj-focus-soft'); });
      document.querySelectorAll('[data-fhide]').forEach((e) => { if (!I) { e.hidden = false; delete e.dataset.fhide; } });
      document.querySelectorAll('.fj-focus-none, .fj-focus-note, .fj-mprod').forEach((e) => { if (!I) e.remove(); });
      if (!I) { last = ''; return; }
      // 매장 줄
      document.querySelectorAll(`tr[data-key="${CSS.escape(sc)}"]`).forEach((tr) => tr.classList.add('fj-focus'));
      // 매장 이름 단추·꼬리표 (베스트·워스트 카드, 월별 매장 표 등)
      document.querySelectorAll('.fj-tab button.fj-link, .fj-tab .fj-rlist li').forEach((e) => { const t = (e.textContent || '').trim(); if (t && (t === I.store || t.startsWith(I.store + ' ') || t.includes(I.store))) (e.closest('li') || e).classList.add('fj-focus'); });
      // 유통사·담당자 줄 (옅게)
      document.querySelectorAll('tr[data-key]').forEach((tr) => { if (softKey(tr, I)) tr.classList.add('fj-focus-soft'); });
      // 이 매장만 남길 표
      for (const sel of ONLY) document.querySelectorAll(sel).forEach((t) => {
        const rows = [...t.querySelectorAll('tbody tr')]; if (!rows.length) return;
        let hit = 0;
        rows.forEach((tr) => { const tx = tr.textContent || '', mine = tr.dataset.key === sc || tx.includes(I.store) || (I.short.length > 2 && tx.includes(I.short)); if (mine) hit++; if (!mine && !tr.hidden) { tr.hidden = true; tr.dataset.fhide = '1'; } if (mine && tr.dataset.fhide) { tr.hidden = false; delete tr.dataset.fhide; } });
        const note = t.parentElement.querySelector(':scope > .fj-focus-none');
        if (!hit && !note) { const n = $('p', 'fj-focus-none', `${I.store}은(는) 이 목록에 없습니다.`); t.parentElement.insertBefore(n, t); }
        if (hit && note) note.remove();
      });
      // 당월 매출 현황: 그 매장이 속한 유통사만 남김 (유통사별 표·매장별 표·베스트/워스트 카드), 전체 비교용 차트는 숨김
      nowStore(I); monthStore(I); yearStore(I);
      // 현장 점검 카드: 이 매장 담당자 카드만
      document.querySelectorAll('.fj-vgrid > .fj-card').forEach((c) => { const m = (c.querySelector('b') || {}).textContent; const mine = !I.mgr || m === I.mgr; if (!mine && !c.hidden) { c.hidden = true; c.dataset.fhide = '1'; } if (mine && c.dataset.fhide) { c.hidden = false; delete c.dataset.fhide; } });
      // 표 안에서 그 줄로 스크롤 (매장을 바꿨을 때·탭을 바꿨을 때 한 번)
      const tab = [...document.querySelectorAll('.fj-tab')].find((t) => !t.hidden), key = sc + '|' + (tab ? tab.id : '');
      if (key !== last) {
        last = key;
        setTimeout(() => document.querySelectorAll('.fj-tab:not([hidden]) tr.fj-focus').forEach((tr) => { const w = tr.closest('.fj-tablewrap'); if (w && w.scrollHeight > w.clientHeight + 4) w.scrollTop = Math.max(0, tr.offsetTop - w.clientHeight / 3); }), 400);
      }
    } finally { busy = false; }
  }
  const hide = (e, on) => { if (!e) return; if (on && !e.hidden) { e.hidden = true; e.dataset.fhide = '1'; } if (!on && e.dataset.fhide) { e.hidden = false; delete e.dataset.fhide; } };
  function note(sec, text) {
    if (!sec) return; let n = sec.querySelector(':scope > .fj-focus-note');
    if (!n) { n = $('p', 'fj-focus-note'); const t = sec.querySelector('.fj-sec-title'); t ? t.after(n) : sec.prepend(n); }
    if (n.textContent !== text) n.textContent = text;
  }
  function nowStore(I) {
    const tl = TN[I.type] || I.type, rl = I.ret && (I.type === '백화점' || I.type === '아울렛') ? `${I.ret} ${I.type}` : '';
    // 유통사별 매출 현황: 그 유통사 줄 + 그 유통 형태 소계 + 합계
    retailRows(document.getElementById('retailer-mix-table'), I);
    hide(document.getElementById('retailer-mix-chart'), true);
    note(document.getElementById('retailer-mix'), `선택한 매장(${I.store})이 속한 ${rl || tl} 줄과 ${tl} 소계·합계만 보여 줍니다.`);
    // 매장별 표: 같은 유통사 묶음만
    for (const id of ['store-table', 'gender-store-table']) groupRows(document.getElementById(id), tl, rl);
    note(document.getElementById('stores-section'), `선택한 매장이 속한 ${rl || tl} 매장만 보여 줍니다. 순위는 그 안 순위입니다.`);
    // 베스트·워스트 카드: 그 유통사 카드만, 전체 점 그래프는 숨김
    document.querySelectorAll('#retailer-cards > .fj-rcard').forEach((c) => { const h = ((c.querySelector('h3') || {}).textContent || '').trim(); hide(c, !(h === (rl || I.type) || h === tl)); });
    hide(document.getElementById('retailer-strip'), true); const lg = document.querySelector('#retailers [data-draw="strip-legend"]'); hide(lg, true);
    // 유통 형태별 매출(전체 매장 비교)은 숨김
    const ty = document.getElementById('types'); hide(ty && ty.parentElement && ty.parentElement.classList.contains('fj-grid2') ? ty : ty, true);
  }
  // 유통 형태(fj-type)·유통사(fj-group) 머리줄로 묶인 매장 표에서 같은 묶음만 남김
  function groupRows(t, tl, rl) {
    if (!t) return; let ct = '', cr = '';
    t.querySelectorAll('tbody tr').forEach((tr) => {
      const head = (tr.textContent || '').split(' · ')[0].trim();
      if (tr.classList.contains('fj-type')) { ct = head; cr = ''; hide(tr, ct !== tl); return; }
      if (tr.classList.contains('fj-group')) { cr = head; hide(tr, !(ct === tl && cr === rl)); return; }
      hide(tr, !(ct === tl && (rl ? cr === rl : true)));
    });
  }
  // 월별 매출 추이: 유통사 표·유통사 막대·매장 표·매장 월별 표를 그 유통사로, 상품 베스트 20은 그 매장 판매로
  const skuMonth = new Map(); let skuPending = '';
  function monthStore(I) {
    const tl = TN[I.type] || I.type, rl = I.ret && (I.type === '백화점' || I.type === '아울렛') ? `${I.ret} ${I.type}` : '';
    document.querySelectorAll('[data-draw="retailer-month"] tbody tr').forEach((tr) => { const c = ((tr.cells[0] || {}).textContent || '').trim(); hide(tr, !(c === (rl || tl) || c === `${tl} 소계` || c === tl || c === '합계')); });
    note(document.getElementById('retailer-trend'), `선택한 매장(${I.store})이 속한 ${rl || tl}과 ${tl} 소계·합계만 보여 줍니다. 매장 하나의 월별 실적은 아래 월별 실적표에 있습니다.`);
    document.querySelectorAll('[data-draw="mdet-retail"] .fj-hbar').forEach((h) => { const n = ((h.querySelector('.fj-hbar-name') || {}).textContent || '').trim(); hide(h, n !== (rl || tl)); });
    groupRows(document.getElementById('mdet-store-table'), tl, rl);
    // 매장 월별 표: '■ 백화점 합계 (54)' 유통 형태 줄, '롯데 백화점 (28)' 유통사 줄, 그 아래 매장
    let ct = '', cr = '';
    document.querySelectorAll('#store-month tbody tr').forEach((tr) => {
      const c = ((tr.cells[0] || {}).textContent || '').trim();
      if (tr.classList.contains('fj-total') && c.startsWith('■')) { ct = c.replace(/^■\s*/, '').replace(/\s*합계.*$/, ''); cr = ''; hide(tr, ct !== tl); return; }
      if (tr.classList.contains('fj-total')) { cr = c.replace(/\s*\(\d+\)\s*$/, ''); hide(tr, !(ct === tl && cr === rl)); return; }
      const mine = ct === tl && (rl ? cr === rl : true); hide(tr, !mine); if (mine && (c === I.store || c.startsWith(I.store))) tr.classList.add('fj-focus');
    });
    // 상품 베스트 20 → 이 매장의 그 달 상품 순위
    const pt = document.getElementById('mdet-product-table'); if (!pt) return;
    const wrap = pt.closest('.fj-tablewrap') || pt.parentElement, sec = wrap.parentElement, mon = (document.getElementById('mon-select') || {}).value;
    if (!mon) return;
    const d = skuMonth.get(I.sc);
    if (!d) { if (skuPending !== I.sc) { skuPending = I.sc; fetch(window.dash.url('/api/sku?by=month&stores=' + encodeURIComponent(I.sc)), { cache: 'no-store' }).then((r) => r.json()).then((x) => skuMonth.set(I.sc, x.ok ? x : { rows: [] })).catch(() => skuMonth.set(I.sc, { rows: [] })).finally(() => { skuPending = ''; apply(); }); } return; }
    const key = I.sc + '|' + mon; let box = sec.querySelector(':scope > .fj-mprod');
    hide(wrap, true);
    if (box && box.dataset.k === key) return;
    if (!box) { box = $('div', 'fj-tablewrap tall fj-mprod'); wrap.after(box); }
    box.dataset.k = key;
    const rows = (d.rows || []).map((r) => { const v = r.w[mon] || [0, 0, 0]; return { ...r, qty: v[0], net: v[1], tag: v[2] }; }).filter((r) => Math.abs(r.net) >= 1).sort((a, b) => b.net - a.net);
    const tot = rows.reduce((a, r) => a + r.net, 0), won = (v) => (Math.abs(v) >= 1e8 ? (v / 1e8).toFixed(2) + '억원' : Math.round(v / 1e4).toLocaleString('ko-KR') + '만원');
    const t = $('table', 'fj-table'), h = $('tr'); ['순위', '상품', '아이템', '수량', '순매출', '매장 안 비중', '할인율'].forEach((x, i) => h.append($('th', i >= 3 || i === 0 ? 'n' : '', x)));
    const tb = $('tbody');
    rows.slice(0, 20).forEach((r, i) => {
      const tr = $('tr'); const c = $('td'), w = $('div', 'fj-tdph'); if (window.FJPhoto) w.append(window.FJPhoto.img(r.pc, 34)); const tx = $('div'); tx.append($('div', '', r.nm), $('div', 'fj-label', r.pc)); w.append(tx); c.append(w);
      tr.append($('td', 'n', String(i + 1)), c, $('td', '', r.item), $('td', 'n', Math.round(r.qty).toLocaleString('ko-KR')), $('td', 'n', won(r.net)), $('td', 'n', tot ? (r.net / tot * 100).toFixed(1) + '%' : '—'), $('td', 'n', r.tag > 0 ? ((1 - r.net / r.tag) * 100).toFixed(1) + '%' : '—'));
      tb.append(tr);
    });
    if (!rows.length) { const tr = $('tr'); const td = $('td', '', '이 달 판매가 없습니다.'); td.colSpan = 7; tr.append(td); tb.append(tr); }
    t.append($('thead'), tb); t.tHead.append(h); box.replaceChildren($('p', 'fj-focus-note', `${I.store}의 ${+mon.slice(5)}월 상품 순위입니다(전체 매장 베스트 20 대신).`), t);
  }
  // 유통사 표(줄 키 = 유통 형태|유통사): 그 유통사 줄 + 그 형태 소계 + 합계만
  function retailRows(t, I) {
    if (t) t.querySelectorAll('tbody tr').forEach((tr) => { const [ty, r] = (tr.dataset.key || '').split('|'); hide(tr, !(ty === '합계' || (ty === I.type && (r === I.ret || r === '소계' || r === I.type || (!I.ret && r === '기타'))))); });
  }
  // 연간 매출 실적: 유통사별 연간 누계와 매장별 연간 순위를 그 유통사로, 성장·하락 상위(전체 매장)는 숨김
  function yearStore(I) {
    const tl = TN[I.type] || I.type, rl = I.ret && (I.type === '백화점' || I.type === '아울렛') ? `${I.ret} ${I.type}` : '';
    retailRows(document.getElementById('annual-retail-table'), I);
    note(document.getElementById('annual-retail'), `선택한 매장(${I.store})이 속한 ${rl || tl} 줄과 ${tl} 소계·합계만 보여 줍니다.`);
    groupRows(document.getElementById('annual-store-table'), tl, rl);
    hide(document.querySelector('[data-draw="annual-store-movers"]'), true);
    note(document.getElementById('annual-stores'), `선택한 매장이 속한 ${rl || tl} 매장만 보여 줍니다. 순위는 그 안 순위이고, 전체 매장 성장·하락 상위는 숨겼습니다.`);
  }
  function softKey(tr, I) {
    const k = tr.dataset.key || ''; if (!k || !I) return false;
    if (I.mgr && k === I.mgr) return true; // 담당자 줄
    if (k.includes('|')) { const [t, r] = k.split('|'); return t === I.type && (r === I.ret || (!I.ret && (r === I.type || r === TN[I.type] || r === '' || r === '기타'))); } // 유통사 줄 (유통 형태|유통사)
    return false;
  }

  function mount() {
    if (!window.dash) return;
    const st = document.createElement('style');
    st.textContent = `.fj-focus-bar{display:flex;flex-wrap:wrap;align-items:center;gap:6px 10px;margin:8px 0;padding:10px 14px;border-radius:10px;background:color-mix(in srgb,var(--c1,#2f5fd0) 12%,var(--color-panel));border:1px solid color-mix(in srgb,var(--c1,#2f5fd0) 40%,transparent);font-size:14px}
.fj-focus-bar span{color:var(--color-fg-muted);font-size:13px;flex:1 1 300px}
.fj-focus-bar button{appearance:none;font:inherit;font-size:13px;border:1px solid var(--color-border-line);background:var(--color-bg);color:var(--color-fg);border-radius:999px;padding:4px 12px;cursor:pointer}
tr.fj-focus td{background:color-mix(in srgb,var(--c1,#2f5fd0) 22%,var(--color-bg))!important;font-weight:600}
tr.fj-focus td:first-child{box-shadow:inset 4px 0 0 var(--c1,#2f5fd0)}
tr.fj-focus-soft td{background:color-mix(in srgb,var(--c1,#2f5fd0) 9%,var(--color-bg))!important}
li.fj-focus,button.fj-focus{background:color-mix(in srgb,var(--c1,#2f5fd0) 18%,transparent);border-radius:6px;font-weight:600}
.fj-focus-note{margin:0;padding:6px 10px;border-radius:8px;background:color-mix(in srgb,var(--c1,#2f5fd0) 8%,transparent);font-size:13px;color:var(--color-fg-muted)}
.fj-focus-none{margin:4px 0;padding:10px 14px;border-radius:8px;border:1px dashed var(--color-border-line);color:var(--color-fg-muted);font-size:14px}`;
    document.head.append(st);
    let raf = 0; const kick = () => { if (raf) return; raf = requestAnimationFrame(() => { raf = 0; apply(); }); };
    if (window.dash.onData) window.dash.onData(kick);
    new MutationObserver((ms) => { if (busy) return; if (ms.some((m) => !(m.target.closest && m.target.closest('#fj-focus-bar')))) kick(); }).observe(document.body, { childList: true, subtree: true });
    document.addEventListener('click', (e) => { if (e.target.closest('[role=tab]')) setTimeout(kick, 50); });
    kick();
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', mount); else mount();
})();
