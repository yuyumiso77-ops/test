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
    return [...info].filter(([sc, i]) => (!P.type || i.type === P.type) && (!P.mgr || mgr.get(sc) === P.mgr) && !/사용중지/.test(i.store))
      .map(([sc, i]) => ({ sc, ...i })).sort((a, b) => TYPES.indexOf(a.type) - TYPES.indexOf(b.type) || a.store.replace(/^\(.*?\)\s*/, '').localeCompare(b.store.replace(/^\(.*?\)\s*/, ''), 'ko'));
  }
  function load(key) {
    if (cache.has(key) || pending === key) return;
    pending = key;
    fetch('/api/sku?stores=' + encodeURIComponent(key), { cache: 'no-store' }).then((r) => r.json()).then((d) => { cache.set(key, d); })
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
  const recCache = new Map(); let recPending = '';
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
    const crit = $('ul', 'fj-ul fj-reccrit');
    [['주력 상품', '최근 4주 2개 넘게 판 상품. 최근 4주 판매가 많고 직전 4주보다 늘어난 순.'],
      ['이동 추천', '올해 2개 넘게 팔았고 처음 판 지 6주가 지났는데 최근 4주에 안 팔리거나(이번 주도 0개) 직전 4주보다 크게 줄어 1개 이하인 상품 중, 같은 유통 다른 매장 2곳 이상에서 최근 4주 2개 넘게(또는 한 곳에서 4개 넘게) 팔리는 상품 → 잘 파는 매장으로 보내기.'],
      ['반품 후보', '위 저조 기준에 들지만 다른 매장에서도 잘 안 팔리는 상품. 이월·지난 시즌이면 반품 우선.'],
      ['입고 요청', '같은 유통 4곳 이상에서 최근 4주 2개 넘게 팔리고 합계 10개 이상인데 이 매장은 최근 4주(이번 주 포함) 판매가 없는 상품 — 재고·사이즈가 있는지 확인하고 없으면 입고 요청.']]
      .forEach(([b, t]) => { const li = $('li'); li.append($('b', '', b + ': '), document.createTextNode(t)); crit.append(li); });
    const det = $('details', 'fj-catmore'); det.append($('summary', '', '고르는 기준 보기'), crit); box.append(det);
    if (!d.seasons.length) { box.append($('p', 'fj-empty', '진단할 판매 기록이 없습니다.')); return box; }
    const cur = d.seasons.some((x) => x.season === P.rseason) ? P.rseason : (d.seasons.filter((x) => x.current).sort((a, b) => b.l4 - a.l4)[0] || d.seasons[0]).season;
    // 시즌 요약 (누르면 그 시즌)
    const wrap = $('div', 'fj-tablewrap'), t = $('table', 'fj-table fj-rect'), h = $('tr');
    [['시즌'], ['최근 4주 수량', 1], ['최근 4주 순매출', 1], ['올해 판 SKU', 1], ['주력', 1], ['이동 추천', 1], ['반품 후보', 1], ['입고 요청', 1]].forEach(([x, n]) => h.append($('th', n ? 'n' : '', x)));
    const tb = $('tbody');
    for (const x of d.seasons) {
      const tr = $('tr', x.season === cur ? 'on' : ''); tr.tabIndex = 0; tr.title = '눌러서 이 시즌 보기';
      tr.onclick = () => window.dash.setParams({ rseason: x.season }); tr.onkeydown = (e) => { if (e.key === 'Enter') tr.onclick(); };
      tr.append($('td', '', SLAB(x.season) + (x.season === cur ? ' ◀' : '')), $('td', 'n', int(x.l4)), $('td', 'n', won(x.l4net)), $('td', 'n', int(x.skus)),
        $('td', 'n fj-up', x.counts.key || '·'), $('td', 'n fj-warn', x.counts.move || '·'), $('td', 'n fj-down', x.counts.ret || '·'), $('td', 'n', x.counts.want || '·'));
      tb.append(tr);
    }
    t.append($('thead'), tb); t.tHead.append(h); wrap.append(t); box.append(wrap);
    // 고른 시즌 카드 4개
    const S = d.seasons.find((x) => x.season === cur);
    const img = (pc) => (window.FJPhoto ? window.FJPhoto.img(pc, 38) : $('span'));
    const item = (o, lines) => { const li = $('li', 'fj-recli'); const tx = $('div', 'tx'); tx.append($('div', 'nm', o.nm), $('div', 'cd', `${o.pc} · ${o.item}${o.ge === 'Man' ? ' · 남' : o.ge === 'Woman' ? ' · 여' : ''}`)); lines.forEach((l) => tx.append($('div', 'sub', l))); li.append(img(o.pc), tx); return li; };
    const agoT = (o) => (o.lastW ? (o.ago <= 0 ? '이번 달 판매' : `마지막 판매 ${o.ago}주 전`) : '올해 판매 없음');
    const tgt = (o) => (o.targets && o.targets.length ? '→ ' + o.targets.map((x) => `${short(x.store)} ${x.l4}개`).join(', ') : '');
    const card = (title, cls, rows, n, f, none) => {
      const c = $('div', 'fj-rcard'), hh = $('h3', cls, `${title} · ${n}개`); c.append(hh);
      const ul = $('ul', 'fj-reclist'); rows.forEach((o) => ul.append(f(o))); if (!rows.length) ul.append($('li', 'none', none));
      c.append(ul); if (n > rows.length) c.append($('div', 'fj-label', `상위 ${rows.length}개만 보여 줍니다.`)); return c;
    };
    const grid = $('div', 'fj-rcards');
    grid.append(
      card('주력 상품', 'fj-best', S.key, S.counts.key, (o) => item(o, [`최근 4주 ${o.l4}개 (직전 4주 ${o.p4}개) · 올해 ${o.ytd}개`, `같은 유통 ${o.netStores}곳에서도 최근 4주 ${o.netL4}개`]), '최근 4주 2개 넘게 판 상품이 없습니다.'),
      card('이동 추천', 'fj-warnh', S.move, S.counts.move, (o) => item(o, [`올해 ${o.ytd}개 · 최근 4주 ${o.l4}개 · ${agoT(o)}`, tgt(o)]), '해당 없음'),
      card('반품 후보', 'fj-worst', S.ret, S.counts.ret, (o) => item(o, [`올해 ${o.ytd}개 · 최근 4주 ${o.l4}개 · ${agoT(o)}`, `같은 유통 최근 4주 ${o.netL4}개 (${o.netStores}곳)`]), '해당 없음'),
      card('입고 요청 후보', '', S.want, S.counts.want, (o) => item(o, [`같은 유통 ${o.netStores}곳 최근 4주 ${o.netL4}개 · 이 매장 0개 (올해 ${o.ytd}개)`, tgt(o).replace('→ ', '잘 파는 곳: ')]), '해당 없음'));
    box.append($('h3', 'fj-cath', `${SLAB(cur)} · 최근 4주 ${int(S.l4)}개 · ${won(S.l4net)}`), grid);
    // 내려받기 (고른 시즌 네 목록)
    const dl = $('button', 'fj-clear', `${SLAB(cur)} 목록 내려받기 (CSV)`); dl.type = 'button';
    dl.onclick = () => {
      const q = (v) => { const x = String(v ?? ''); return /[",\n]/.test(x) ? '"' + x.replace(/"/g, '""') + '"' : x; };
      const lines = [['구분', '품번', '상품명', '아이템', '시즌', '성별', '최근4주', '직전4주', '올해', '마지막판매주', '같은유통최근4주', '같은유통매장수', '보낼곳/잘파는곳'].join(',')];
      [['주력', S.key], ['이동 추천', S.move], ['반품 후보', S.ret], ['입고 요청', S.want]].forEach(([g, rs]) => rs.forEach((o) => lines.push([g, o.pc, o.nm, o.item, o.season, o.ge, o.l4, o.p4 ?? '', o.ytd, o.lastW, o.netL4, o.netStores, (o.targets || []).map((x) => short(x.store) + ' ' + x.l4).join(' / ')].map(q).join(','))));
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
    const pick = P.store && list.some((s) => s.sc === P.store) ? P.store : (list.some((s) => s.sc === P.sstore) ? P.sstore : '');
    const key = pick || list.map((s) => s.sc).join(',');
    const O = { scat: ['전체', '어패럴', '골프화', '장갑'], sper: ['8', '13', '26', '전체'], sval: ['수량', '순매출'], ssort: ['기간 합계', '최근 주', '늘어난 순', '줄어든 순'], sn: ['50', '100', '300', '전체'] };
    const F = Object.fromEntries(Object.keys(O).map((k) => [k, O[k].includes(P[k]) ? P[k] : O[k][0]]));
    const LAB = { scat: '분류', sper: '기간', sval: '보기', ssort: '정렬', sn: '표시' };
    const VL = { sper: (v) => (v === '전체' ? '올해 전체' : `최근 ${v}주`), sn: (v) => (v === '전체' ? '전체' : `${v}개`) };

    const head = $('section', 'fj-section'), tt = $('div', 'fj-sec-title');
    tt.append($('h2', '', '매장 SKU 주간 판매'), $('span', 'fj-label', `매장의 상품코드(SKU)별 주간 판매 추이입니다. 주는 일요일~토요일, 맨 오른쪽 주는 ${+last.slice(5, 7)}/${+last.slice(8)}까지라 덜 끝난 주일 수 있습니다(*). 매장을 고르지 않으면 맨 위 유통 형태·담당자 필터 범위 매장의 합계입니다. 칸 색이 진할수록 그 SKU의 기간 중 많이 판 주입니다. 변화 = 마지막으로 끝난 주 ÷ 그 앞 4주 평균 − 1(정렬의 '최근 주'·'늘어난 순'·'줄어든 순'도 같은 기준). 0원 사은품·증정품은 뺐습니다.`));
    head.append(tt);
    const ctl = $('div', 'fj-controls');
    const sl = $('label', 'fj-ctl'); sl.append($('span', 'fj-label', '매장'));
    const ss = $('select', 'dash-select'); ss.append(new Option(`필터 범위 전체 (${list.length}개 매장 합계)`, ''));
    let lastT = '', og = null;
    for (const s of list) { if (s.type !== lastT) { og = document.createElement('optgroup'); og.label = TN[s.type] || s.type; ss.append(og); lastT = s.type; } og.append(new Option(short(s.store), s.sc)); }
    ss.value = pick; ss.onchange = () => D.setParams(P.store ? { store: ss.value, sstore: ss.value } : { sstore: ss.value });
    sl.append(ss); ctl.append(sl);
    for (const k of Object.keys(O)) {
      const l = $('label', 'fj-ctl'); l.append($('span', 'fj-label', LAB[k]));
      const se = $('select', 'dash-select'); O[k].forEach((v) => se.append(new Option(VL[k] ? VL[k](v) : v, v))); se.value = F[k]; se.onchange = () => D.setParams({ [k]: se.value });
      l.append(se); ctl.append(l);
    }
    const ql = $('label', 'fj-ctl'); ql.append($('span', 'fj-label', '검색 (품번·상품명·아이템·시즌)'));
    const qi = $('input', 'dash-select'); qi.type = 'search'; qi.value = P.sq || ''; qi.placeholder = '예: ProSL, PANTS, 26FW'; qi.onchange = () => D.setParams({ sq: qi.value.trim() });
    ql.append(qi); ctl.append(ql);
    head.append(ctl);
    if (pick) head.append(recSection(pick, last, P));

    const data = cache.get(key);
    if (!data) { load(key); head.append($('p', 'fj-empty', '자료를 불러오는 중…')); el.replaceChildren(head); return; }
    if (!data.ok) { head.append($('p', 'fj-empty', data.message || '자료를 불러오지 못했습니다.')); el.replaceChildren(head); return; }
    // 올해 1월 1일이 든 주부터 마지막 판매일이 든 주까지 빠짐없이 (팔지 않은 주도 칸을 둠)
    const wk = (d) => { const x = Date.parse(d + 'T00:00:00Z'); return x - new Date(x).getUTCDay() * 864e5; };
    const allW = []; for (let t = wk(last.slice(0, 4) + '-01-01'); t <= wk(last); t += 7 * 864e5) allW.push(new Date(t).toISOString().slice(0, 10));
    const weeks = F.sper === '전체' ? allW : allW.slice(-+F.sper);
    if (!weeks.length) { head.append($('p', 'fj-empty', '이 매장은 올해 판매 자료가 없습니다.')); el.replaceChildren(head); return; }
    const vi = F.sval === '수량' ? 0 : 1, q = (P.sq || '').toLowerCase();
    const curWeekEnd = new Date(Date.parse(weeks[weeks.length - 1] + 'T00:00:00Z') + 6 * 864e5).toISOString().slice(0, 10), partial = curWeekEnd > last;
    // 열 필터: 품번·상품명(글자), 아이템·년도·시즌·성별(고르기). 목록은 분류·검색만 적용한 SKU에서 만듭니다.
    const yrOf = (r) => (/^\d\d/.test(r.season) ? r.season.slice(0, 2) : '—'), seOf = (r) => ({ FW: 'FW', SS: 'SS', ALL: '사계절' })[(r.season || '').slice(2)] || '—', geOf = (r) => (r.ge === 'Man' ? '남' : r.ge === 'Woman' ? '여' : '—');
    const base = data.rows.filter((r) => (F.scat === '전체' || CAT(r.line) === F.scat) && (!q || (r.pc + ' ' + r.nm + ' ' + r.item + ' ' + r.season).toLowerCase().includes(q)) && Math.abs(d3.sum(weeks, (w) => (r.w[w] ? r.w[w][1] : 0))) >= 1);
    const CF = { fpc: P.fpc || '', fnm: P.fnm || '', fit: P.fit || '', fyr: P.fyr || '', fse: P.fse || '', fge: P.fge || '' };
    const colOk = (r) => (!CF.fpc || r.pc.toLowerCase().includes(CF.fpc.toLowerCase())) && (!CF.fnm || r.nm.toLowerCase().includes(CF.fnm.toLowerCase())) &&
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
    const wrap = $('div', 'fj-tablewrap tall'), t = $('table', 'fj-table fj-skut'), th = $('thead'), hr = $('tr');
    const uniq = (f) => [...new Set(base.map(f))].sort((a, b) => (a === '—') - (b === '—') || String(a).localeCompare(String(b), 'ko'));
    const fth = (label, k, opts) => {
      const c = $('th', 'fj-fth'), lb = $('div', CF[k] ? 'on' : '', label + (CF[k] ? ' ●' : '')); c.append(lb);
      let e;
      if (opts) { e = $('select'); e.append(new Option('전체', '')); opts.forEach((o) => e.append(new Option(o, o))); e.value = CF[k]; e.onchange = () => D.setParams({ [k]: e.value }); }
      else { e = $('input'); e.type = 'search'; e.placeholder = '포함 글자'; e.value = CF[k]; e.onchange = () => D.setParams({ [k]: e.value.trim() }); }
      e.setAttribute('aria-label', label + ' 필터'); c.append(e); return c;
    };
    hr.append(fth('품번', 'fpc'), fth('상품명', 'fnm'), fth('아이템', 'fit', uniq((r) => r.item)), fth('년도', 'fyr', uniq(yrOf).sort().reverse()), fth('시즌', 'fse', uniq(seOf)), fth('성별', 'fge', uniq(geOf)));
    weeks.forEach((w, i) => { const c = $('th', 'n', `${+w.slice(5, 7)}/${+w.slice(8)}` + (i === weeks.length - 1 && partial ? '*' : '')); c.title = w + ' 주(일요일 시작)'; hr.append(c); });
    ['합계 수량', '순매출', '할인율', '변화', '추이'].forEach((x) => hr.append($('th', x === '추이' ? '' : 'n', x)));
    th.append(hr); const tb = $('tbody');
    const tr0 = $('tr', 'fj-subrow'); tr0.append($('td', '', '합계'), $('td', '', `SKU ${int(rows.length)}개`), $('td'), $('td'), $('td'), $('td'));
    totW.forEach((v) => tr0.append($('td', 'n', vi ? won(v) : int(v))));
    tr0.append($('td', 'n', int(tq)), $('td', 'n', won(tn)), $('td', 'n', pct(tg > 0 ? 1 - tn / tg : null)), $('td'), $('td')); tb.append(tr0);
    for (const r of rows.slice(0, N)) {
      const tr = $('tr'), pcCell = $('td'), w2 = $('div', 'fj-tdph');
      if (window.FJPhoto) w2.append(window.FJPhoto.img(r.pc, 34)); w2.append($('span', '', r.pc)); pcCell.append(w2);
      tr.append(pcCell, $('td', 'fj-skunm', r.nm), $('td', '', r.item), $('td', '', /^\d\d/.test(r.season) ? r.season.slice(0, 2) : '—'), $('td', '', ({ FW: 'FW', SS: 'SS', ALL: '사계절' })[(r.season || '').slice(2)] || '—'), $('td', '', r.ge === 'Man' ? '남' : r.ge === 'Woman' ? '여' : '—'));
      const rm = Math.max(1, ...r.vals);
      r.vals.forEach((v) => { const c = $('td', 'n', v ? (vi ? won(v) : int(v)) : '·'); if (v > 0) c.style.background = `color-mix(in srgb, var(--c1, #2f5fd0) ${Math.round(8 + (v / rm) * 40)}%, transparent)`; tr.append(c); });
      const chg = $('td', 'n ' + (r.chg == null ? '' : r.chg >= 0 ? 'fj-up' : 'fj-down'), r.chg === Infinity ? '새로 팔림' : sgn(r.chg));
      const sp = $('td'); sp.append(spark(r.vals));
      tr.append($('td', 'n', int(r.qty)), $('td', 'n', won(r.net)), $('td', 'n', pct(r.tag > 0 ? 1 - r.net / r.tag : null)), chg, sp);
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
.fj-skut td{padding:5px 8px}.fj-skut .fj-skunm{white-space:normal;min-width:160px;max-width:240px}
.fj-fth{vertical-align:bottom}.fj-fth div{margin-bottom:4px}.fj-fth div.on{color:var(--c1,#2f5fd0)}.fj-fth select{min-width:88px}
.fj-fth select,.fj-fth input{font:inherit;font-size:12px;width:100%;min-width:64px;max-width:150px;padding:3px 4px;border:1px solid var(--color-border-line);border-radius:6px;background:var(--color-panel);color:var(--color-fg)}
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
