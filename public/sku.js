// 매장 SKU 주간 탭 (Railway 사이트 전용)
// 매장(또는 필터 범위 매장 합계)의 상품코드(SKU)별 주간 판매 추이. 자료는 /api/sku 에서 고른 매장만 받습니다.
(() => {
  const $ = (t, c, x) => { const e = document.createElement(t); if (c) e.className = c; if (x != null) e.textContent = x; return e; };
  const loc = 'ko-KR';
  const won = (v) => (v == null || !isFinite(v) ? '—' : Math.abs(v) >= 1e8 ? (v / 1e8).toFixed(2) + '억' : Math.abs(v) >= 1e4 ? Math.round(v / 1e4).toLocaleString(loc) + '만' : Math.round(v).toLocaleString(loc));
  const int = (v) => (v == null || !isFinite(v) ? '—' : Math.round(v).toLocaleString(loc));
  const pct = (v) => (v == null || !isFinite(v) ? '—' : (v * 100).toFixed(1) + '%');
  const sgn = (v) => (v == null || !isFinite(v) ? '—' : (v >= 0 ? '+' : '') + Math.round(v * 100) + '%');
  const CAT = (l) => (l === 'Shoes' || l === 'S(임시)' ? '골프화' : l === 'Glove' ? '장갑' : l === '기타' ? '기타' : '어패럴');
  const TYPES = ['백화점', '아울렛', '가두점', '기타'], TN = { 가두점: '대리점' };
  const short = (n) => n.replace(/^FJ\s+/, '').replace(/\s+/g, ' ').trim();
  const cache = new Map(); let pending = '';

  function stores(D, P) {
    const info = new Map();
    for (const k of ['hist_store_daily', 'store_daily']) { const d = D.data(k); if (d.status !== 'ok') return null; for (const r of d.data) info.set(r.store_code, { store: r.store, type: r.type }); }
    const m = D.data('managers'), mgr = new Map(m.status === 'ok' ? m.data.map((r) => [r.store_code, r.manager]) : []);
    return [...info].filter(([sc, i]) => (!mgr.size || mgr.has(sc)) && (!P.type || i.type === P.type) && (!P.mgr || mgr.get(sc) === P.mgr) && !/사용중지/.test(i.store))
      .map(([sc, i]) => ({ sc, ...i })).sort((a, b) => TYPES.indexOf(a.type) - TYPES.indexOf(b.type) || a.store.replace(/^\(.*?\)\s*/, '').localeCompare(b.store.replace(/^\(.*?\)\s*/, ''), 'ko'));
  }
  function load(key) {
    if (cache.has(key) || pending === key) return;
    pending = key;
    fetch(window.dash.url('/api/sku?stores=' + encodeURIComponent(key)), { cache: 'no-store' }).then((r) => r.json()).then((d) => { cache.set(key, d); })
      .catch(() => cache.set(key, { ok: false, message: '자료를 불러오지 못했습니다.' })).finally(() => { pending = ''; window.dash.draw(); });
  }

  function spark(vals) {
    const w = 84, h = 22, mx = Math.max(1, ...vals.map((v) => Math.abs(v))), n = vals.length;
    const ns = 'http://www.w3.org/2000/svg', svg = document.createElementNS(ns, 'svg'); svg.setAttribute('width', w); svg.setAttribute('height', h); svg.setAttribute('viewBox', `0 0 ${w} ${h}`);
    const bw = w / Math.max(n, 1);
    vals.forEach((v, i) => { const r = document.createElementNS(ns, 'rect'), bh = Math.max(v > 0 ? 1.5 : 0, (Math.max(v, 0) / mx) * (h - 2)); r.setAttribute('x', i * bw + 0.5); r.setAttribute('y', h - bh); r.setAttribute('width', Math.max(1, bw - 1.5)); r.setAttribute('height', bh); r.setAttribute('fill', i === n - 1 ? 'var(--color-fg)' : 'var(--c1, #2f5fd0)'); r.setAttribute('opacity', i === n - 1 ? 1 : 0.55); svg.append(r); });
    return svg;
  }

  // 매장 상품 진단 (매장 하나를 골랐을 때)
  const recCache = new Map(), recOpen = new Set(); let recPending = '';
  function loadRec(sc, last) {
    const k = sc + '|' + last; if (recCache.has(k) || recPending === k) return;
    recPending = k;
    fetch(`/api/sku-rec?store=${encodeURIComponent(sc)}&last=${last}`, { cache: 'no-store' }).then((r) => r.json()).then((d) => recCache.set(k, d))
      .catch(() => recCache.set(k, { ok: false, message: '진단하지 못했습니다.' })).finally(() => { recPending = ''; window.dash.draw(); });
  }
  const SLAB = (k) => (k === '기타' ? '시즌 미상' : `${k.slice(0, 2)}년 ${({ FW: 'FW', SS: 'SS', ALL: '사계절' })[k.slice(2)] || k.slice(2)}`);
  const md = (d) => `${+d.slice(5, 7)}/${+d.slice(8)}`;
  function recSection(sc, last, P) {
    const box = $('section', 'fj-section fj-rec');
    const d = recCache.get(sc + '|' + last);
    if (!d) { loadRec(sc, last); box.append($('p', 'fj-empty', '매장 상품 진단 중…')); return box; }
    if (!d.ok) { box.append($('p', 'fj-empty', d.message || '진단하지 못했습니다.')); return box; }
    const tt = $('div', 'fj-sec-title');
    tt.append($('h2', '', `매장 상품 진단 · ${short(d.name)}`), $('span', 'fj-label', `최근 4주 = ${md(d.L4[0])}~${md(d.L4[1])}(끝난 주 기준), 직전 4주 = ${md(d.P4[0])}~${md(d.P4[1])}. 비교 매장은 같은 유통 묶음(${d.group})입니다. 재고 자료가 없어 판매 기록으로만 고릅니다 — 이동·반품 전에 실제 재고를 확인해 주세요.`));
    box.append(tt);
    // 네 가지 목록 (이름을 쉽게): ① 잘 팔리는 상품 ② 다른 매장으로 보낼 상품 ③ 반품·정리할 상품 ④ 받아 올 상품
    const G = {
      key: ['① 잘 팔리는 상품', '이 매장에서 잘 팔림 → 재고·사이즈가 떨어지지 않게 유지'],
      move: ['② 다른 매장으로 보낼 상품', '이 매장에선 안 팔리는데 다른 매장에선 팔림 → 잘 파는 매장으로 이동'],
      ret: ['③ 반품·정리할 상품', '이 매장도 다른 매장도 안 팔림 → 반품하거나 행사로 정리'],
      want: ['④ 받아 올 상품', '다른 매장은 잘 파는데 이 매장은 최근 0개 → 재고·사이즈가 없을 수 있음, 입고 요청'],
    };
    const crit = $('ul', 'fj-ul fj-reccrit');
    [[G.key[0], '최근 4주(끝난 주)에 2개 넘게 판 상품. 많이 팔고, 직전 4주보다 늘어난 순서.'],
      [G.move[0], '올해 2개 넘게 팔았고 처음 판 지 6주가 지났는데, 최근 4주·이번 주에 안 팔렸거나 직전 4주보다 크게 줄어 1개 이하인 상품 중, 같은 유통의 다른 매장 2곳 넘게(또는 한 곳에서 4개 넘게) 최근 4주에 팔린 상품. 보낼 매장(최근 4주 판매 수량)을 같이 적습니다.'],
      [G.ret[0], '②와 같은 기준으로 안 팔리는데, 다른 매장에서도 잘 안 팔리는 상품. 지난 시즌·이월이면 반품을 먼저 검토.'],
      [G.want[0], '같은 유통 4곳 넘게에서 최근 4주에 2개 넘게 팔리고 합계 10개 이상인데, 이 매장은 최근 4주·이번 주 판매가 0개인 상품.']]
      .forEach(([b, t]) => { const li = $('li'); li.append($('b', '', b + ': '), document.createTextNode(t)); crit.append(li); });
    const det = $('details', 'fj-catmore'); det.append($('summary', '', '고르는 기준 자세히 보기'), crit); box.append(det);
    if (!d.seasons.length) { box.append($('p', 'fj-empty', '진단할 판매 기록이 없습니다.')); return box; }
    // 분류(위 '분류' 선택)·아이템·성별 필터
    const catF = P.scat && P.scat !== '전체' ? P.scat : '', itF = P.rit || '', geF = P.rge || '';
    const okF = (o) => (!catF || CAT(o.line) === catF) && (!itF || o.item === itF) && (!geF || (geF === '남' ? o.ge === 'Man' : o.ge === 'Woman'));
    const cnt = (x) => ({ key: x.key.filter(okF).length, move: x.move.filter(okF).length, ret: x.ret.filter(okF).length, want: x.want.filter(okF).length });
    const curAuto = (d.seasons.filter((x) => x.current).sort((a, b) => b.l4 - a.l4)[0] || d.seasons[0]).season;
    const cur = d.seasons.some((x) => x.season === P.rseason) ? P.rseason : curAuto;
    const S = d.seasons.find((x) => x.season === cur), C = cnt(S);
    const fbar = $('div', 'fj-skuf');
    const fsel = (label, k, opts, val) => { const c = $('label', 'fj-skufc' + (val ? ' on' : '')); c.append($('span', '', label)); const e = $('select'); e.append(new Option('전체', '')); opts.forEach((o) => e.append(new Option(o, o))); e.value = val; e.onchange = () => window.dash.setParams({ [k]: e.value }); c.append(e); fbar.append(c); };
    const allItems = [...new Set(['key', 'move', 'ret', 'want'].flatMap((k) => S[k]).filter((o) => !catF || CAT(o.line) === catF).map((o) => o.item))].sort();
    const cf = $('label', 'fj-skufc' + (catF ? ' on' : '')); cf.append($('span', '', '분류'), $('b', '', catF || '전체 (위 분류에서 바꿈)')); fbar.append(cf);
    fsel('아이템', 'rit', allItems, allItems.includes(itF) ? itF : ''); fsel('성별', 'rge', ['남', '여'], geF);
    if (itF || geF) { const b = $('button', 'fj-clear', '필터 지우기'); b.type = 'button'; b.onclick = () => window.dash.setParams({ rit: '', rge: '' }); fbar.append(b); }
    box.append(fbar);
    // 시즌 단추
    const chips = $('div', 'fj-rchips');
    const chip = (x) => {
      const b = $('button', 'fj-rchip' + (x.season === cur ? ' on' : '') + (x.current ? ' now' : '')); b.type = 'button';
      b.append($('b', '', SLAB(x.season)), $('span', '', `최근 4주 ${int(x.l4)}개 판매`));
      const k = cnt(x), c = $('span', 'cnt'); [['k', k.key, '①'], ['m', k.move, '②'], ['r', k.ret, '③'], ['w', k.want, '④']].forEach(([kk, n, l]) => { if (n) { const i = $('i', kk, `${l} ${n}`); c.append(i); } }); b.append(c);
      b.onclick = () => window.dash.setParams({ rseason: x.season }); return b;
    };
    d.seasons.filter((x) => x.current).forEach((x) => chips.append(chip(x)));
    const old = d.seasons.filter((x) => !x.current);
    if (old.length) { const o = $('details', 'fj-rold'); o.open = old.some((x) => x.season === cur); o.append($('summary', '', `지난 시즌 ${old.length}개 보기`)); const w = $('div', 'fj-rchips'); old.forEach((x) => w.append(chip(x))); o.append(w); chips.append(o); }
    box.append(chips, $('p', 'fj-label', '시즌 단추의 숫자: ① 잘 팔리는 상품 · ② 다른 매장으로 보낼 상품 · ③ 반품·정리할 상품 · ④ 받아 올 상품 개수'));
    // 고른 시즌: 숫자 타일 4개 (누르면 그 목록으로)
    const tiles = $('div', 'fj-rtiles');
    [['key', C.key], ['move', C.move], ['ret', C.ret], ['want', C.want]].forEach(([k, n]) => { const a = $('a', 'fj-rtile ' + k); a.href = '#rec-' + k; a.append($('span', 't', G[k][0]), $('span', 'n', int(n)), $('span', 's', G[k][1])); a.onclick = (e) => { e.preventDefault(); const tg = box.querySelector('#rec-' + k); if (tg) tg.scrollIntoView({ behavior: 'smooth', block: 'start' }); }; tiles.append(a); });
    box.append($('h3', 'fj-cath', `${SLAB(cur)} · 최근 4주 ${int(S.l4)}개 · ${won(S.l4net)} · 올해 판 SKU ${int(S.skus)}개` + (catF || itF || geF ? ` · 필터: ${[catF, itF, geF].filter(Boolean).join(' · ')}` : '')), tiles);
    // 목록: 한 줄 = 사진 | 이름·품번·보낼 곳 | 오른쪽 큰 숫자
    const img = (pc) => (window.FJPhoto ? window.FJPhoto.img(pc, 48) : $('span'));
    const sex = (o) => (o.ge === 'Man' ? '남' : o.ge === 'Woman' ? '여' : '');
    const stores = (o, cls, lab) => { const w = $('div', 'fj-rst ' + cls); if (lab) w.append($('em', '', lab)); (o.targets || []).forEach((x) => { const c = $('span', '', short(x.store).replace(/백화점|프리미엄\s*아울렛|아울렛/g, '').replace(/\s+/g, ' ').trim() + ' '); c.append($('b', '', x.l4 + '개')); w.append(c); }); return w; };
    const row = (o, big, unit, label, tone, extra) => {
      const li = $('li', 'fj-rrow'); const tx = $('div', 'tx');
      tx.append($('div', 'nm', o.nm), $('div', 'cd', [o.pc, o.item, sex(o)].filter(Boolean).join(' · ')));
      if (extra) tx.append(extra);
      const m = $('div', 'mt ' + tone); const bn = $('b', '', big); bn.append($('small', '', unit)); m.append(bn, $('span', '', label));
      li.append(img(o.pc), tx, m); return li;
    };
    const arrow = (o) => (o.l4 > o.p4 ? `▲ 직전 4주 ${o.p4}개` : o.l4 < o.p4 ? `▼ 직전 4주 ${o.p4}개` : `= 직전 4주 ${o.p4}개`);
    const noSale = (o) => (o.ago > 0 ? [String(o.ago), '주째', '판매 없음'] : [String(o.l4), '개', '최근 4주 판매']);
    const block = (k, rowsAll, f, none) => {
      const rows = rowsAll.filter(okF), open = recOpen.has(k), show = open ? rows : rows.slice(0, 10);
      const c = $('div', 'fj-rblock ' + k); c.id = 'rec-' + k;
      const h = $('div', 'hd'); h.append($('b', '', G[k][0]), $('span', 'n', `${int(rows.length)}개`), $('span', 'g', G[k][1])); c.append(h);
      const ul = $('ul', 'fj-rrows'); show.forEach((o) => ul.append(f(o))); if (!rows.length) ul.append($('li', 'none', none)); c.append(ul);
      if (rows.length > 10) { const m = $('button', 'more', open ? '접기' : `더 보기 (${rows.length - 10}개 더)`); m.type = 'button'; m.onclick = () => { open ? recOpen.delete(k) : recOpen.add(k); window.dash.draw(); }; c.append(m); }
      return c;
    };
    const grid = $('div', 'fj-rgrid');
    grid.append(
      block('key', S.key, (o) => row(o, String(o.l4), '개', '최근 4주 판매', 'up', $('div', 'sub', `${arrow(o)} · 올해 ${o.ytd}개 · 다른 매장 ${o.netStores}곳에서도 ${o.netL4}개`)), '최근 4주 2개 넘게 판 상품이 없습니다.'),
      block('move', S.move, (o) => { const [b, u, l] = noSale(o); return row(o, b, u, l, 'warn', (() => { const w = $('div'); w.append($('div', 'sub', `이 매장 올해 ${o.ytd}개 팔림 · 최근 4주 ${o.l4}개`), stores(o, 'warn', '보낼 곳 (최근 4주 판매)')); return w; })()); }, '해당 없음'),
      block('ret', S.ret, (o) => { const [b, u, l] = noSale(o); return row(o, b, u, l, 'down', $('div', 'sub', `이 매장 올해 ${o.ytd}개 · 다른 매장도 최근 4주 ${o.netL4}개(${o.netStores}곳)뿐`)); }, '해당 없음'),
      block('want', S.want, (o) => row(o, String(o.netL4), '개', `다른 매장 ${o.netStores}곳 판매`, 'info', (() => { const w = $('div'); w.append($('div', 'sub', `이 매장 최근 4주 0개 (올해 ${o.ytd}개)`), stores(o, 'info', '잘 파는 곳')); return w; })()), '해당 없음'));
    box.append(grid);
    // 내려받기 (고른 시즌 네 목록)
    const dl = $('button', 'fj-clear', `${SLAB(cur)} 목록 내려받기 (CSV)`); dl.type = 'button';
    dl.onclick = () => {
      const q = (v) => { const x = String(v ?? ''); return /[",\n]/.test(x) ? '"' + x.replace(/"/g, '""') + '"' : x; };
      const lines = [['구분', '품번', '상품명', '아이템', '시즌', '성별', '최근4주', '직전4주', '올해', '마지막판매주', '같은유통최근4주', '같은유통매장수', '보낼곳/잘파는곳'].join(',')];
      [['① 잘 팔리는 상품', S.key], ['② 다른 매장으로 보낼 상품', S.move], ['③ 반품·정리할 상품', S.ret], ['④ 받아 올 상품', S.want]].forEach(([g, rs]) => rs.filter(okF).forEach((o) => lines.push([g, o.pc, o.nm, o.item, o.season, o.ge, o.l4, o.p4 ?? '', o.ytd, o.lastW, o.netL4, o.netStores, (o.targets || []).map((x) => short(x.store) + ' ' + x.l4).join(' / ')].map(q).join(','))));
      const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob(['﻿' + lines.join('\n')], { type: 'text/csv' })); a.download = `상품진단_${short(d.name)}_${cur}_${last}.csv`; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    };
    box.append(dl);
    return box;
  }

  function render(el) {
    const D = window.dash, P = D.params();
    const list = stores(D, P), sd = D.data('store_daily');
    if (!list || sd.status !== 'ok') { el.replaceChildren($('p', 'fj-empty', '자료를 불러오는 중…')); return; }
    const last = sd.data.reduce((a, r) => (r.date > a ? r.date : a), '');
    const sp = P.skustore && list.some((s) => s.sc === P.skustore) ? P.skustore : ''; // 이 섹션 자체 매장(독립)
    const pick = sp || (P.store && list.some((s) => s.sc === P.store) ? P.store : ''); // 비우면 맨 위 전역 '매장'으로 폴백
    const key = pick || list.map((s) => s.sc).join(',');
    const O = { scat: ['전체', '어패럴', '골프화', '장갑'], sper: ['8', '13', '26', '전체'], sval: ['수량', '순매출'], ssort: ['기간 합계', '최근 주', '늘어난 순', '줄어든 순'], sn: ['50', '100', '300', '전체'] };
    const F = Object.fromEntries(Object.keys(O).map((k) => [k, O[k].includes(P[k]) ? P[k] : O[k][0]]));
    const LAB = { scat: '분류', sper: '기간', sval: '보기', ssort: '정렬', sn: '표시' };
    const VL = { sper: (v) => (v === '전체' ? '올해 전체' : `최근 ${v}주`), sn: (v) => (v === '전체' ? '전체' : `${v}개`) };

    const head = $('section', 'fj-section'), tt = $('div', 'fj-sec-title');
    tt.append($('h2', '', '매장 SKU 주간 판매'), $('span', 'fj-label', `매장의 상품코드(SKU)별 주간 판매 추이입니다. 주는 일요일~토요일, 맨 오른쪽 주는 ${+last.slice(5, 7)}/${+last.slice(8)}까지라 덜 끝난 주일 수 있습니다(*). 매장은 아래 '매장(검색)'에서 고르세요(맨 위 전역 필터도 반영). 고르지 않으면 유통 형태·담당자 필터 범위 매장의 합계입니다. 칸 색이 진할수록 그 SKU의 기간 중 많이 판 주입니다. 변화 = 마지막으로 끝난 주 ÷ 그 앞 4주 평균 − 1(정렬의 '최근 주'·'늘어난 순'·'줄어든 순'도 같은 기준). 0원 사은품·증정품은 뺐습니다.`));
    head.append(tt);
    const ctl = $('div', 'fj-controls');
    // 매장 검색 선택 (이 섹션 독립 · 비우면 전역 매장으로 폴백)
    { const sl = $('label', 'fj-ctl'); sl.append($('span', 'fj-label', '매장 (검색)'));
      const inp = $('input', 'dash-select fj-sku-store'); inp.type = 'search'; inp.placeholder = '매장명 입력·선택'; inp.setAttribute('list', 'sku-store-dl'); inp.setAttribute('autocomplete', 'off'); inp.style.minWidth = '190px';
      inp.value = sp ? ((list.find((s) => s.sc === sp) || {}).store || '') : '';
      const dl = document.createElement('datalist'); dl.id = 'sku-store-dl'; list.forEach((s) => dl.append(new Option(s.store)));
      const n2s = new Map(list.map((s) => [s.store, s.sc]));
      inp.onchange = () => { const v = inp.value.trim(); let sc = n2s.get(v) || ''; if (!sc && v) { const f = list.find((s) => s.store.includes(v)); sc = f ? f.sc : ''; } D.setParams({ skustore: sc }); };
      sl.append(inp, dl); ctl.append(sl); }
    for (const k of Object.keys(O)) {
      const l = $('label', 'fj-ctl'); l.append($('span', 'fj-label', LAB[k]));
      const se = $('select', 'dash-select'); O[k].forEach((v) => se.append(new Option(VL[k] ? VL[k](v) : v, v))); se.value = F[k]; se.onchange = () => D.setParams({ [k]: se.value });
      l.append(se); ctl.append(l);
    }
    head.append(ctl);
    if (pick) head.append(recSection(pick, last, P));
    else head.append($('p', 'fj-skuhint', `위 '매장(검색)'에서 매장을 고르면 그 매장의 SKU 주간 판매와 매장 상품 진단(주력·이동·반품·입고 요청)이 나옵니다.`));

    const data = cache.get(key);
    if (!data) { load(key); head.append($('p', 'fj-empty', '자료를 불러오는 중…')); el.replaceChildren(head); return; }
    if (!data.ok) { head.append($('p', 'fj-empty', data.message || '자료를 불러오지 못했습니다.')); el.replaceChildren(head); return; }
    // 올해 1월 1일이 든 주부터 마지막 판매일이 든 주까지 빠짐없이 (팔지 않은 주도 칸을 둠)
    const wk = (d) => { const x = Date.parse(d + 'T00:00:00Z'); return x - new Date(x).getUTCDay() * 864e5; };
    const allW = []; for (let t = wk(last.slice(0, 4) + '-01-01'); t <= wk(last); t += 7 * 864e5) allW.push(new Date(t).toISOString().slice(0, 10));
    const weeks = F.sper === '전체' ? allW : allW.slice(-+F.sper);
    if (!weeks.length) { head.append($('p', 'fj-empty', '이 매장은 올해 판매 자료가 없습니다.')); el.replaceChildren(head); return; }
    const vi = F.sval === '수량' ? 0 : 1, q = '';
    const curWeekEnd = new Date(Date.parse(weeks[weeks.length - 1] + 'T00:00:00Z') + 6 * 864e5).toISOString().slice(0, 10), partial = curWeekEnd > last;
    // 열 필터: 품번·상품명(글자), 아이템·년도·시즌·성별(고르기). 목록은 분류·검색만 적용한 SKU에서 만듭니다.
    const yrOf = (r) => (/^\d\d/.test(r.season) ? r.season.slice(0, 2) : '—'), seOf = (r) => ({ FW: 'FW', SS: 'SS', ALL: '사계절' })[(r.season || '').slice(2)] || '—', geOf = (r) => (r.ge === 'Man' ? '남' : r.ge === 'Woman' ? '여' : '—');
    const base = data.rows.filter((r) => (F.scat === '전체' || CAT(r.line) === F.scat) && (!q || (r.pc + ' ' + r.nm + ' ' + r.item + ' ' + r.season).toLowerCase().includes(q)) && Math.abs(d3.sum(weeks, (w) => (r.w[w] ? r.w[w][1] : 0))) >= 1);
    const CF = { fpc: P.fpc || '', fnm: P.fnm || '', fit: P.fit || '', fyr: P.fyr || '', fse: P.fse || '', fge: P.fge || '' };
    // 품번 칸은 아이템넘버로도 검색 (item_map: 품번→아이템넘버, 한 품번에 여러 아이템넘버)
    const imap = (() => { const d = D.data('item_map'), m = new Map(); if (d.status === 'ok') for (const r of d.data) { if (!r.product_code) continue; let a = m.get(r.product_code); if (!a) m.set(r.product_code, a = []); if (r.item_no) a.push(String(r.item_no)); } return m; })();
    const fpcL = CF.fpc.toLowerCase();
    const colOk = (r) => (!CF.fpc || r.pc.toLowerCase().includes(fpcL) || (imap.get(r.pc) || []).some((it) => it.toLowerCase().includes(fpcL))) && (!CF.fnm || r.nm.toLowerCase().includes(CF.fnm.toLowerCase())) &&
      (!CF.fit || r.item === CF.fit) && (!CF.fyr || yrOf(r) === CF.fyr) && (!CF.fse || seOf(r) === CF.fse) && (!CF.fge || geOf(r) === CF.fge);
    const rows = base.filter(colOk)
      .map((r) => {
        const vals = weeks.map((w) => (r.w[w] ? r.w[w][vi] : 0)), qty = d3.sum(weeks, (w) => (r.w[w] ? r.w[w][0] : 0)), net = d3.sum(weeks, (w) => (r.w[w] ? r.w[w][1] : 0)), tag = d3.sum(weeks, (w) => (r.w[w] ? r.w[w][2] : 0));
        // 변화: 마지막 '끝난' 주 ÷ 그 앞 4주 평균 (맨 끝 주가 덜 끝났으면 그 앞 주 기준)
        const full = partial ? vals.slice(0, -1) : vals, lastV = full.length ? full[full.length - 1] : 0, prev = full.slice(-5, -1), avg = prev.length ? d3.mean(prev) : null;
        return { ...r, vals, qty, net, tag, sum: vi ? net : qty, lastV, avg: avg || 0, chg: avg > 0 ? lastV / avg - 1 : lastV > 0 ? Infinity : null };
      }).filter((r) => Math.abs(r.net) >= 1); // 0원 사은품·증정품은 뺌
    const S = { '기간 합계': (a, b) => b.sum - a.sum, '최근 주': (a, b) => b.lastV - a.lastV || b.sum - a.sum, '늘어난 순': (a, b) => (b.lastV - b.avg) - (a.lastV - a.avg), '줄어든 순': (a, b) => (a.lastV - a.avg) - (b.lastV - b.avg) };
    rows.sort(S[F.ssort]);
    const N = F.sn === '전체' ? rows.length : +F.sn;
    const totW = weeks.map((_, i) => d3.sum(rows, (r) => r.vals[i])), tq = d3.sum(rows, (r) => r.qty), tn = d3.sum(rows, (r) => r.net), tg = d3.sum(rows, (r) => r.tag);
    const nm = pick ? short((list.find((s) => s.sc === pick) || {}).store || pick) : `필터 범위 ${list.length}개 매장 합계`;
    head.append($('p', 'fj-lede', `${nm} · ${F.scat === '전체' ? '전체 분류' : F.scat} · ${VL.sper(F.sper)} (${+weeks[0].slice(5, 7)}/${+weeks[0].slice(8)}~) · SKU ${int(rows.length)}개 · 수량 ${int(tq)} · 순매출 ${won(tn)} · 할인율 ${pct(tg > 0 ? 1 - tn / tg : null)}`));

    if (Object.values(CF).some(Boolean)) {
      const fb = $('p', 'fj-label'); fb.append(document.createTextNode(`표 필터 적용 중: ${[['품번', 'fpc'], ['상품명', 'fnm'], ['아이템', 'fit'], ['년도', 'fyr'], ['시즌', 'fse'], ['성별', 'fge']].filter(([, k]) => CF[k]).map(([l, k]) => l + ' ' + CF[k]).join(' · ')} (SKU ${int(base.length)}개 중 ${int(rows.length)}개) `));
      const cb = $('button', 'fj-clear', '표 필터 지우기'); cb.type = 'button'; cb.onclick = () => D.setParams({ fpc: '', fnm: '', fit: '', fyr: '', fse: '', fge: '' }); fb.append(cb); head.append(fb);
    }
    // 주별 합계 막대
    const bars = $('div', 'fj-skubars'), mx = Math.max(1, ...totW);
    weeks.forEach((w, i) => { const b = $('div', 'fj-skubar'); b.title = `${w} 주 · ${vi ? won(totW[i]) : int(totW[i])}`; const f = $('i'); f.style.height = Math.max(2, (totW[i] / mx) * 64) + 'px'; if (i === weeks.length - 1) f.style.background = 'var(--color-fg)'; b.append($('span', 'v', vi ? won(totW[i]) : int(totW[i])), f, $('span', 'l', `${+w.slice(5, 7)}/${+w.slice(8)}` + (i === weeks.length - 1 && partial ? '*' : ''))); bars.append(b); });
    head.append(bars);

    // 표
    // 표 필터: 표 위 한 줄 (품번·상품명 글자, 아이템·년도·시즌·성별 고르기)
    const uniq = (f) => [...new Set(base.map(f))].sort((a, b) => (a === '—') - (b === '—') || String(a).localeCompare(String(b), 'ko'));
    const fbar = $('div', 'fj-skuf');
    const fctl = (label, k, opts) => {
      const c = $('label', 'fj-skufc' + (CF[k] ? ' on' : '')); c.append($('span', '', label));
      let e;
      if (opts) { e = $('select'); e.append(new Option('전체', '')); opts.forEach((o) => e.append(new Option(o, o))); e.value = CF[k]; e.onchange = () => D.setParams({ [k]: e.value }); }
      else { e = $('input'); e.type = 'search'; e.placeholder = '포함 글자'; e.value = CF[k]; e.onchange = () => D.setParams({ [k]: e.value.trim() }); }
      c.append(e); fbar.append(c);
    };
    fctl('품번·아이템넘버', 'fpc'); fctl('상품명', 'fnm'); fctl('아이템', 'fit', uniq((r) => r.item)); fctl('년도', 'fyr', uniq(yrOf).sort().reverse()); fctl('시즌', 'fse', uniq(seOf)); fctl('성별', 'fge', uniq(geOf));
    head.append(fbar);
    // 표: 왼쪽 SKU 칸(사진·상품명·품번·아이템·시즌·성별)은 가로로 밀어도 고정, 그 다음 합계·변화·추이, 그 뒤 주별
    const wrap = $('div', 'fj-tablewrap fj-skuw'), t = $('table', 'fj-table fj-skut'), th = $('thead'), hr = $('tr');
    hr.append($('th', 'fj-skuc', 'SKU'));
    [['합계 수량', 'n'], ['순매출', 'n'], ['할인율', 'n'], ['변화', 'n'], ['추이', '']].forEach(([x, c]) => hr.append($('th', c + ' fj-skus', x)));
    weeks.forEach((w, i) => { const c = $('th', 'n fj-skwk', `${+w.slice(5, 7)}/${+w.slice(8)}` + (i === weeks.length - 1 && partial ? '*' : '')); c.title = w + ' 주(일요일 시작)'; hr.append(c); });
    th.append(hr); const tb = $('tbody');
    const tr0 = $('tr', 'fj-subrow fj-grand'); tr0.append($('td', 'fj-skuc', `합계 · SKU ${int(rows.length)}개`));
    tr0.append($('td', 'n', int(tq)), $('td', 'n', won(tn)), $('td', 'n', pct(tg > 0 ? 1 - tn / tg : null)), $('td'), $('td'));
    totW.forEach((v) => tr0.append($('td', 'n', vi ? won(v) : int(v)))); tb.append(tr0);
    for (const r of rows.slice(0, N)) {
      const tr = $('tr'), sc = $('td', 'fj-skuc'), w2 = $('div', 'fj-skucell');
      // 품번·아이템넘버 칸으로 특정 아이템넘버를 검색했으면 그 색상 사진·라벨을 보여줌 (아니면 대표 사진)
      const si = (CF.fpc && !r.pc.toLowerCase().includes(fpcL)) ? (imap.get(r.pc) || []).find((it) => it.toLowerCase().includes(fpcL)) : null;
      const siPhoto = si && window.FJPhoto && window.FJPhoto.hasKey(si) ? si : null;
      if (window.FJPhoto) w2.append(siPhoto ? window.FJPhoto.imgKey(siPhoto, 30, r.pc) : window.FJPhoto.img(r.pc, 30));
      const tx = $('div', 'tx'), nm = $('div', 'nm', r.nm); nm.title = r.nm;
      tx.append(nm, $('div', 'cd', [r.pc, si ? '아이템 ' + si : '', r.item, (yrOf(r) !== '—' ? yrOf(r) : '') + (seOf(r) !== '—' ? seOf(r).replace('사계절', ' 사계절') : ''), geOf(r) !== '—' ? geOf(r) : ''].filter(Boolean).join(' · ')));
      w2.append(tx); sc.append(w2); tr.append(sc);
      const chg = $('td', 'n ' + (r.chg == null ? '' : r.chg >= 0 ? 'fj-up' : 'fj-down'), r.chg === Infinity ? '새로' : sgn(r.chg));
      const sp = $('td'); sp.append(spark(r.vals));
      tr.append($('td', 'n', int(r.qty)), $('td', 'n', won(r.net)), $('td', 'n', pct(r.tag > 0 ? 1 - r.net / r.tag : null)), chg, sp);
      const rm = Math.max(1, ...r.vals);
      r.vals.forEach((v) => { const c = $('td', 'n fj-skwk', v ? (vi ? won(v) : int(v)) : '·'); if (v > 0) c.style.background = `color-mix(in srgb, var(--c1, #2f5fd0) ${Math.round(8 + (v / rm) * 40)}%, var(--color-bg))`; tr.append(c); });
      tb.append(tr);
    }
    t.append(th, tb); wrap.append(t);
    head.append(wrap);
    if (rows.length > N) head.append($('p', 'fj-label', `${int(rows.length)}개 중 ${N}개를 보여 줍니다. 위 '표시'에서 늘릴 수 있습니다.`));
    el.replaceChildren(head);
  }

  function mount() {
    const tabs = document.querySelector('.fj-tabs'), after = document.getElementById('tab-cat') || document.getElementById('tab-comp');
    if (!tabs || !after || document.getElementById('tab-sku')) return;
    const b = $('button', '', '매장 SKU 주간'); b.type = 'button'; b.setAttribute('role', 'tab'); b.dataset.tab = 'tab-sku'; b.setAttribute('aria-selected', 'false');
    b.addEventListener('click', () => window.fjShowTab && window.fjShowTab('tab-sku'));
    tabs.append(b);
    const tab = $('section', 'fj-tab'); tab.id = 'tab-sku'; tab.hidden = true;
    const box = $('div'); box.dataset.draw = 'sku-main'; tab.append(box); after.after(tab);
    const st = document.createElement('style');
    st.textContent = `.fj-skubars{display:flex;gap:4px;align-items:flex-end;overflow-x:auto;padding-bottom:4px}
.fj-skubar{display:flex;flex-direction:column;align-items:center;gap:2px;min-width:44px;flex:1}
.fj-skubar i{display:block;width:70%;background:var(--c1,#2f5fd0);border-radius:3px 3px 0 0;opacity:.75}
.fj-skubar .v{font-size:11px;color:var(--color-fg-muted);white-space:nowrap}.fj-skubar .l{font-size:11px;color:var(--color-fg-muted)}
.fj-skuhint{margin:0;padding:10px 14px;border-radius:10px;background:color-mix(in srgb,var(--c1,#2f5fd0) 8%,var(--color-panel));border:1px solid color-mix(in srgb,var(--c1,#2f5fd0) 30%,transparent);font-size:14px}
.fj-skuw{max-height:calc(100vh - 110px);overflow:auto}
.fj-skut{font-size:13px}.fj-skut td,.fj-skut th{padding:4px 7px}.fj-skut td.fj-skwk,.fj-skut th.fj-skwk{min-width:42px;padding:4px 5px}
.fj-skut .fj-skuc{position:sticky;left:0;z-index:2;background:var(--color-bg);min-width:240px;max-width:280px;border-right:1px solid var(--color-border-line)}
.fj-skut thead th.fj-skuc{z-index:4}.fj-skut thead th{z-index:3}.fj-skut tr.fj-subrow td.fj-skuc{background:var(--color-panel)}
.fj-skut td.fj-skus,.fj-skut th.fj-skus{background:var(--color-bg)}
.fj-skucell{display:flex;gap:8px;align-items:center;min-width:0}.fj-skucell .tx{min-width:0}.fj-skucell .nm{font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:220px}.fj-skucell .cd{font-size:11px;color:var(--color-fg-muted);white-space:nowrap}
.fj-skuf{display:flex;flex-wrap:wrap;gap:6px 10px;align-items:flex-end;padding:8px 10px;border:1px solid var(--color-border-line);border-radius:10px;background:var(--color-panel)}
.fj-skufc{display:flex;flex-direction:column;gap:2px;font-size:12px;color:var(--color-fg-muted)}.fj-skufc.on span{color:var(--c1,#2f5fd0);font-weight:600}
.fj-skufc select,.fj-skufc input{font:inherit;font-size:13px;padding:4px 6px;border:1px solid var(--color-border-line);border-radius:6px;background:var(--color-bg);color:var(--color-fg);min-width:80px;max-width:160px}
@media (max-width:600px){.fj-skut .fj-skuc{min-width:170px;max-width:190px}.fj-skucell .nm{max-width:130px}.fj-skuw{max-height:calc(100vh - 80px)}}
.fj-fth{vertical-align:bottom}.fj-fth div{margin-bottom:4px}.fj-fth div.on{color:var(--c1,#2f5fd0)}.fj-fth select{min-width:88px}
.fj-fth select,.fj-fth input{font:inherit;font-size:12px;width:100%;min-width:64px;max-width:150px;padding:3px 4px;border:1px solid var(--color-border-line);border-radius:6px;background:var(--color-panel);color:var(--color-fg)}
.fj-rchips{display:flex;flex-wrap:wrap;gap:8px;align-items:stretch}
.fj-rchip{appearance:none;font:inherit;text-align:left;border:1px solid var(--color-border-line);background:var(--color-panel);color:var(--color-fg);border-radius:10px;padding:8px 12px;cursor:pointer;display:flex;flex-direction:column;gap:2px;min-width:120px}
.fj-rchip b{font-size:15px}.fj-rchip>span{font-size:12px;color:var(--color-fg-muted)}.fj-rchip.on{border-color:var(--color-fg);box-shadow:inset 0 0 0 1px var(--color-fg)}
.fj-rchip .cnt{display:flex;gap:4px}.fj-rchip .cnt i{font-style:normal;font-size:11px;font-weight:600;padding:0 6px;border-radius:999px;color:#fff}
.cnt i.k,.fj-rtile.key,.fj-rblock.key .hd{--tc:#138a52}.cnt i.m,.fj-rtile.move,.fj-rblock.move .hd{--tc:#c27400}.cnt i.r,.fj-rtile.ret,.fj-rblock.ret .hd{--tc:#c8372d}.cnt i.w,.fj-rtile.want,.fj-rblock.want .hd{--tc:#2f5fd0}
.cnt i{background:var(--tc)}
.fj-rold{width:100%}.fj-rold summary{cursor:pointer;color:var(--color-fg-muted);font-size:13px;margin:4px 0}.fj-rold .fj-rchip{min-width:100px;padding:6px 10px}.fj-rold .fj-rchip b{font-size:13px}
.fj-rtiles{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:10px}
.fj-rtile{display:flex;flex-direction:column;gap:2px;padding:12px 14px;border-radius:12px;text-decoration:none;color:var(--color-fg);background:color-mix(in srgb,var(--tc) 10%,var(--color-panel));border:1px solid color-mix(in srgb,var(--tc) 35%,transparent)}
.fj-rtile .t{font-weight:600;color:var(--tc)}.fj-rtile .n{font-size:30px;font-weight:700;line-height:1.1;color:var(--tc)}.fj-rtile .s{font-size:12px;color:var(--color-fg-muted)}
.fj-rgrid{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,460px),1fr));gap:14px}
.fj-rblock{border:1px solid var(--color-border-line);border-radius:12px;background:var(--color-panel);overflow:hidden;scroll-margin-top:60px}
.fj-rblock .hd{display:flex;align-items:baseline;gap:8px;flex-wrap:wrap;padding:10px 14px;background:color-mix(in srgb,var(--tc) 12%,transparent);border-bottom:3px solid var(--tc)}
.fj-rblock .hd b{font-size:16px;color:var(--tc)}.fj-rblock .hd .n{font-weight:700;color:var(--tc)}.fj-rblock .hd .g{font-size:12px;color:var(--color-fg-muted)}
.fj-rrows{list-style:none;margin:0;padding:4px 0}.fj-rrows li.none{padding:12px 14px;color:var(--color-fg-muted);font-size:13px}
.fj-rrow{display:grid;grid-template-columns:48px minmax(0,1fr) auto;gap:10px;align-items:center;padding:8px 14px;border-bottom:1px solid var(--color-border-line)}
.fj-rrow:last-child{border-bottom:0}.fj-rrow .nm{font-weight:600;font-size:14px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.fj-rrow .cd{font-size:12px;color:var(--color-fg-muted)}.fj-rrow .sub{font-size:12px;color:var(--color-fg-muted);margin-top:2px}
.fj-rrow .mt{text-align:right;min-width:64px}.fj-rrow .mt b{display:block;font-size:22px;line-height:1.1}.fj-rrow .mt b small{font-size:12px;font-weight:500;margin-left:1px}.fj-rrow .mt span{font-size:11px;color:var(--color-fg-muted)}
.fj-rrow .mt.up b{color:#138a52}.fj-rrow .mt.warn b{color:#c27400}.fj-rrow .mt.down b{color:#c8372d}.fj-rrow .mt.info b{color:#2f5fd0}
.fj-rst{display:flex;flex-wrap:wrap;gap:4px;margin-top:4px}.fj-rst span{font-size:12px;padding:1px 8px;border-radius:999px;border:1px solid}.fj-rst.warn span{color:#c27400;border-color:#f0c88a;background:#fff7ea}.fj-rst.info span{color:#2f5fd0;border-color:#b9c9f2;background:#f1f5ff}
.fj-rst b{font-weight:700}.fj-rblock .more{display:block;width:100%;appearance:none;border:0;border-top:1px solid var(--color-border-line);background:transparent;color:var(--c1,#2f5fd0);font:inherit;font-size:13px;font-weight:600;padding:10px 14px;cursor:pointer}
.fj-rst em{font-style:normal;font-size:11px;color:var(--color-fg-muted);margin-right:2px;align-self:center}.fj-skufc b{font-size:13px;padding:4px 0}
@media (prefers-color-scheme: dark){.fj-rst.warn span{background:transparent}.fj-rst.info span{background:transparent}}
.fj-rect tr{cursor:pointer}.fj-rect tr.on td{background:var(--color-panel);font-weight:600}.fj-rect tr:hover td{background:var(--color-panel)}
.fj-reclist{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:8px}
.fj-recli{display:flex;gap:8px;align-items:flex-start;font-size:13px}.fj-recli .tx{min-width:0}.fj-recli .nm{font-weight:600}.fj-recli .cd,.fj-recli .sub{color:var(--color-fg-muted);font-size:12px}
.fj-reclist li.none{color:var(--color-fg-muted);font-size:13px}.fj-warn{color:#b26a00}.fj-warnh{color:#b26a00}
.fj-rec{border:1px solid var(--color-border-line);border-radius:12px;padding:16px;background:var(--color-bg)}
.fj-skut tr.fj-subrow td{font-weight:600;background:var(--color-panel)}`;
    document.head.append(st);
    window.dash.draw('sku-main', render);
    if (location.hash === '#tab-sku' && window.fjShowTab) window.fjShowTab('tab-sku'); else window.dash.draw();
    if (window.FJPhoto) window.FJPhoto.ready.then(() => window.dash.draw());
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', mount); else mount();
})();
