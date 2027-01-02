// 어패럴·골프화 분석 탭 (Railway 사이트 전용)
// 자료: cat_month(매장·분류·상품년도·성별 월 합계, TAG 금액 포함), cat_product(유통 형태·상품 월 합계), 이번 달은 product_store
// 맨 위 유통 형태·담당자·매장 필터가 적용됩니다(품번·아이템 표는 유통 형태만).
(() => {
  const $ = (t, c, x) => { const e = document.createElement(t); if (c) e.className = c; if (x != null) e.textContent = x; return e; };
  const loc = 'ko-KR';
  const won = (v) => (v == null || !isFinite(v) ? '—' : Math.abs(v) >= 1e8 ? (v / 1e8).toFixed(2) + '억' : Math.abs(v) >= 1e4 ? Math.round(v / 1e4).toLocaleString(loc) + '만' : Math.round(v).toLocaleString(loc));
  const wonL = (v) => (v == null || !isFinite(v) ? '—' : Math.round(v).toLocaleString(loc) + '원');
  const pct = (v) => (v == null || !isFinite(v) ? '—' : (v * 100).toFixed(1) + '%');
  const sgn = (v) => (v == null || !isFinite(v) ? '—' : Math.abs(v) < 0.0005 ? '0.0%' : (v >= 0 ? '+' : '') + (v * 100).toFixed(1) + '%');
  const pp = (v) => (v == null || !isFinite(v) ? '—' : Math.abs(v) < 0.0005 ? '0.0%p' : (v >= 0 ? '+' : '') + (v * 100).toFixed(1) + '%p');
  const tone = (v) => (v == null || !isFinite(v) || Math.abs(v) < 0.0005 ? '' : v >= 0 ? 'fj-up' : 'fj-down');
  const int = (v) => (v == null || !isFinite(v) ? '—' : Math.round(v).toLocaleString(loc));
  const CAT = (l) => (l === 'Shoes' || l === 'S(임시)' ? '골프화' : l === 'Glove' ? '장갑' : l === '기타' ? '기타' : '어패럴');
  const CATS = ['어패럴', '골프화', '장갑'];
  const CH = { 백화점: '백화점', 아울렛: '아울렛', 가두점: '대리점', 기타: '기타' }, CHS = ['백화점', '아울렛', '대리점', '기타'];
  const RETS = ['롯데', '현대', '신세계', '갤러리아', 'AK플라자', '기타'];
  const retOf = (n) => (/롯데/.test(n) ? '롯데' : /현대/.test(n) ? '현대' : /신세계/.test(n) ? '신세계' : /갤러리아/.test(n) ? '갤러리아' : /AK/.test(n) ? 'AK플라자' : '기타');
  const AGE = ['신상 (그해 상품)', '1년 전 상품', '2년 전 상품', '3년 이상 상품'];
  const short = (n) => n.replace(/백화점|프리미엄|아울렛|\(.*?\)/g, ' ').replace(/\s+/g, ' ').trim();

  // 합계: 순매출·수량·TAG(있는 줄만)·정상·여성
  const acc = () => ({ net: 0, qty: 0, tn: 0, tag: 0, reg: 0, wom: 0, n: 0 });
  const add = (o, r) => { o.net += r.net; o.qty += r.qty; if (r.tag != null) { o.tn += r.net; o.tag += r.tag; } if (r.reg) o.reg += r.net; if (r.ge === 'Woman') o.wom += r.net; o.n++; return o; };
  const sum = (rs) => rs.reduce(add, acc());
  const disc = (o) => (o && o.tag > 0 ? 1 - o.tn / o.tag : null);
  const asp = (o) => (o && o.qty > 0 ? o.net / o.qty : null);
  const share = (a, b) => (b ? a / b : null);
  const yoy = (a, b) => (b > 0 ? a / b - 1 : null);

  function model() {
    const D = window.dash, P = D.params();
    const need = ['cat_month', 'product_store', 'store_daily', 'hist_store_daily', 'ly_store_daily', 'ly_gender_item_daily', 'managers'].map((k) => [k, D.data(k)]);
    const bad = need.find(([k, x]) => x.status !== 'ok' && !(k === 'managers' && x.status === 'error'));
    if (bad) return { status: bad[1].status };
    const G = Object.fromEntries(need.map(([k, x]) => [k, x.status === 'ok' ? x.data : []]));
    const info = new Map();
    for (const k of ['ly_store_daily', 'hist_store_daily', 'store_daily']) for (const r of G[k]) info.set(r.store_code, { store: r.store, type: r.type });
    const sd = G.store_daily, last = sd.reduce((a, r) => (r.date > a ? r.date : a), ''), cm = last.slice(0, 7), Y = +cm.slice(0, 4), LY = Y - 1;
    const monthEnd = new Date(Date.UTC(Y, +cm.slice(5, 7), 0)).toISOString().slice(0, 10), partial = last < monthEnd;
    const mgr = new Map((G.managers || []).map((r) => [r.store_code, r.manager]));
    const ok = (sc) => {
      const t = (info.get(sc) || {}).type || ({ C: '백화점', D: '아울렛', B: '가두점', A: '기타' })[sc[0]] || '기타';
      return (!P.type || t === P.type) && (!P.mgr || mgr.get(sc) === P.mgr) && (!P.store || sc === P.store);
    };
    const row = (y, m, sc, cat, py, ge, net, qty, tag) => {
      const i = info.get(sc) || {}, t = CH[i.type] || CH[({ C: '백화점', D: '아울렛', B: '가두점' })[sc[0]]] || '기타';
      const pyN = /^\d\d$/.test(py) ? 2000 + +py : null, age = pyN == null ? 3 : Math.max(0, Math.min(3, y - pyN));
      return { y, m, sc, cat, py, pyN, age, ge, net, qty, tag, ch: t, ret: t === '백화점' || t === '아울렛' ? retOf(i.store || '') : '', reg: age === 0 };
    };
    const R = [];
    for (const r of G.cat_month) {
      if (!ok(r.store_code)) continue;
      const q = +r.qty || 0; // ERP 원본의 잘못된 수량(한 줄에 수십만 개, 2025-12·2026-01 기타)은 0으로
      R.push(row(+r.month.slice(0, 4), +r.month.slice(5, 7), r.store_code, r.cat, r.py, r.gender, +r.net || 0, Math.abs(q) > 100000 ? 0 : q, r.tag === '' || r.tag == null ? null : +r.tag));
    }
    const hasTag = G.product_store.columns ? G.product_store.columns.includes('tag') : 'tag' in (G.product_store[0] || {});
    for (const r of G.product_store) {
      if (!ok(r.store_code)) continue;
      R.push(row(Y, +cm.slice(5, 7), r.store_code, CAT(r.line), (r.season || '').slice(0, 2), r.gender, +r.net || 0, +r.qty || 0, hasTag ? +r.tag || 0 : null));
    }
    // 이번 달이 아직 안 끝났으면 작년 같은 날까지(순매출·수량)
    const lyCur = new Map();
    if (partial) {
      const to = LY + last.slice(4);
      for (const r of G.ly_gender_item_daily) {
        if (r.date.slice(0, 7) !== LY + cm.slice(4) || r.date > to || !ok(r.store_code)) continue;
        const k = CAT(r.line) + '|' + r.store_code + '|' + (r.gender === '남성' ? 'Man' : r.gender === '여성' ? 'Woman' : '');
        const o = lyCur.get(k) || { net: 0, qty: 0 }; o.net += +r.net || 0; o.qty += +r.qty || 0; lyCur.set(k, o);
      }
    }
    return { status: 'ok', R, Y, LY, cm, last, partial, info, P, G, ok, lyCur };
  }

  // 기간 안의 올해·작년 줄
  function scope(M, cat) {
    const P = M.P, curM = +M.cm.slice(5, 7), per = P.cper && /^\d{4}-\d\d$/.test(P.cper) ? +P.cper.slice(5, 7) : 0;
    const inM = (m) => (per ? m === per : m <= curM);
    const c = (r) => !cat || r.cat === cat;
    const ty = M.R.filter((r) => r.y === M.Y && inM(r.m) && c(r)), ly = M.R.filter((r) => r.y === M.LY && inM(r.m) && c(r));
    // 작년 순매출(전년 대비용): 이번 달이 안 끝났으면 그 달만 같은 날까지
    const lyNet = (pred) => {
      let s = 0;
      for (const r of ly) if (pred(r) && !(M.partial && r.m === curM)) s += r.net;
      if (M.partial && inM(curM)) for (const [k, o] of M.lyCur) { const [kc, sc, ge] = k.split('|'); if ((!cat || kc === cat) && pred({ sc, ge, ...stInfo(M, sc) })) s += o.net; }
      return s;
    };
    return { ty, ly, lyNet, per, curM };
  }
  function stInfo(M, sc) {
    const i = M.info.get(sc) || {}, t = CH[i.type] || '기타';
    return { ch: t, ret: t === '백화점' || t === '아울렛' ? retOf(i.store || '') : '' };
  }

  // 표 만들기: cols = [이름, 'n'?], rows = [[[글, 클래스], ...], 행 클래스]
  function table(cols, rows, tall) {
    const w = $('div', 'fj-tablewrap' + (tall ? ' tall' : '')), t = $('table', 'fj-table'), h = $('tr');
    cols.forEach(([c, n]) => h.append($('th', n ? 'n' : '', c)));
    const tb = $('tbody');
    rows.forEach(([cells, cls]) => { const tr = $('tr', cls || ''); cells.forEach(([x, k]) => { if (x instanceof Node) { const td = $('td', k || ''); td.append(x); tr.append(td); } else tr.append($('td', k || '', x)); }); tb.append(tr); });
    t.append($('thead'), tb); t.tHead.append(h); w.append(t); return w;
  }
  const sec = (title, note) => { const s = $('section', 'fj-section'), h = $('div', 'fj-sec-title'); h.append($('h2', '', title)); if (note) h.append($('span', 'fj-label', note)); s.append(h); return s; };

  function render(el) {
    const M = model();
    if (M.status !== 'ok') { el.replaceChildren($('p', 'fj-empty', M.status === 'error' ? '자료를 불러오지 못했습니다.' : '자료를 불러오는 중…')); return; }
    const P = M.P, cat = CATS.includes(P.ccat) ? P.ccat : '', CN = cat || '전체(합계)', S = scope(M, cat), A = scope(M, '');
    const curM = S.curM, months = Array.from({ length: curM }, (_, i) => i + 1);
    const perTxt = S.per ? `${S.per}월` + (S.per === curM && M.partial ? `(${+M.last.slice(8)}일까지)` : '') : curM === 1 ? '1월' + (M.partial ? ` (${+M.last.slice(8)}일까지)` : '') : `1–${curM}월` + (M.partial ? ` (${curM}월은 ${+M.last.slice(8)}일까지)` : '');
    const out = [];

    // 머리: 분류·기간 고르기
    const head = sec(cat ? `${cat} 분석` : '어패럴·골프화·장갑 합계 분석', `ERP 판매정보현황 순매출(판매−반품) 기준. 골프화 = 라인 Shoes·S(임시), 장갑 = Glove, 어패럴 = 그 밖 라인(J line·Socks 등). 상품년도 = 시즌코드 앞 두 자리, 정상 = 그해 상품(${M.Y}년은 ${String(M.Y).slice(2)}년 상품, 작년은 ${String(M.LY).slice(2)}·${String(M.Y).slice(2)}년 상품), 이월 = 그 전 상품. 할인율 = 1 − 순매출 ÷ TAG 금액. 전년은 작년 같은 달(이번 달이 진행 중이면 순매출은 같은 날까지, 비율은 그 달 전체). 맨 위 유통 형태·담당자·매장 필터가 적용됩니다.`);
    const ctl = $('div', 'fj-controls');
    const seg = $('div', 'fj-catseg');
    [['', '전체 합계'], ...CATS.map((c) => [c, c])].forEach(([c, t]) => { const b = $('button', c === cat ? 'is-on' : '', t); b.type = 'button'; b.onclick = () => window.dash.setParams({ ccat: c || '전체' }); seg.append(b); });
    const lab = $('label', 'fj-ctl'); lab.append($('span', 'fj-label', '기간'));
    const sel = $('select', 'dash-select'); sel.append(new Option(`올해 누계 (${curM === 1 ? '' : '1–'}${curM}월)`, ''));
    for (let m = curM; m >= 1; m--) sel.append(new Option(`${M.Y}년 ${m}월` + (m === curM && M.partial ? ' (진행 중)' : ''), `${M.Y}-${String(m).padStart(2, '0')}`));
    sel.value = S.per ? P.cper : ''; sel.onchange = () => window.dash.setParams({ cper: sel.value });
    lab.append(sel); ctl.append(seg, lab); head.append(ctl);

    // 핵심 숫자
    const T = sum(S.ty), L = sum(S.ly), all = sum(A.ty), allL = sum(A.ly), lyN = S.lyNet(() => true);
    const kp = $('div', 'fj-kpis');
    const card = (lab2, big, sub, cls) => { const c = $('div', 'fj-card'); c.append($('span', 'fj-label', lab2), $('span', 'fj-big', big)); if (sub) { const s = $('span', 'fj-sub ' + (cls || ''), sub); c.append(s); } kp.append(c); };
    card(`순매출 · ${perTxt}`, won(T.net), `전년 ${won(lyN)} · ${sgn(yoy(T.net, lyN))}`, tone(yoy(T.net, lyN)));
    card('판매 수량', int(T.qty) + (cat === '골프화' ? '족' : '개'), `평균 판매가 ${wonL(asp(T))}`);
    card('할인율', pct(disc(T)), `전년 ${pct(disc(L))} · ${pp(disc(T) != null && disc(L) != null ? disc(T) - disc(L) : null)}`);
    card('정상 비중', pct(share(T.reg, T.net)), `전년 ${pct(share(L.reg, L.net))}`);
    card('여성 비중', pct(share(T.wom, T.net)), `전년 ${pct(share(L.wom, L.net))}`);
    if (cat) card(`FJ 전체 중 ${cat}`, pct(share(T.net, all.net)), `전년 ${pct(share(L.net, allL.net))}`); else card('어패럴 · 골프화 비중', `${pct(share(sum(S.ty.filter((r) => r.cat === '어패럴')).net, T.net))} · ${pct(share(sum(S.ty.filter((r) => r.cat === '골프화')).net, T.net))}`, `전년 ${pct(share(sum(S.ly.filter((r) => r.cat === '어패럴')).net, L.net))} · ${pct(share(sum(S.ly.filter((r) => r.cat === '골프화')).net, L.net))}`);
    head.append(kp);
    const pts = $('ul', 'fj-ul');
    const reg = S.ty.filter((r) => r.reg), regL = S.ly.filter((r) => r.reg), carry = S.ty.filter((r) => !r.reg), carryL = S.ly.filter((r) => !r.reg);
    const gN = yoy(sum(reg).net, sum(regL).net), gC = yoy(sum(carry).net, sum(carryL).net);
    const li = (b, t) => { const x = $('li'); x.append($('b', '', b + ' '), document.createTextNode(t)); pts.append(x); };
    li('정상·이월:', `정상 ${won(sum(reg).net)} (전년 같은 연차 대비 ${sgn(gN)}, 할인율 ${pct(disc(sum(reg)))}), 이월 ${won(sum(carry).net)} (${sgn(gC)}, 할인율 ${pct(disc(sum(carry)))}).`);
    const chs = CHS.map((c) => [c, sum(S.ty.filter((r) => r.ch === c)).net, S.lyNet((r) => r.ch === c)]).filter((x) => x[1] || x[2]);
    li('유통 형태:', chs.map(([c, n, l]) => `${c} ${won(n)} (${sgn(yoy(n, l))})`).join(' · '));
    if (!S.per && T.tag && !sum(S.ly.filter((r) => r.tag != null)).tag) li('참고:', '작년 할인율 자료(TAG가)가 없는 달은 할인율 비교에서 빠집니다.');
    if (S.ly.some((r) => r.tag == null)) li('참고:', `작년 ${[...new Set(S.ly.filter((r) => r.tag == null).map((r) => r.m))].join('·')}월은 원본에 TAG가가 없어 작년 할인율 계산에서 빠집니다.`);
    head.append(pts);
    out.push(head);

    // 유통사별 운영 현황
    {
      const s = sec('유통사별 운영 현황', `${perTxt}. 매장 수 = 이 분류를 판 매장. FJ 중 비중 = 그 유통사 FJ 전체 순매출 중 ${CN}.`);
      const rows = [];
      const line = (label, ty, lyRows, lyn, allN, cls, nst) => {
        const t = sum(ty), l = sum(lyRows), st = nst != null ? nst : new Set(ty.filter((r) => r.net > 0).map((r) => r.sc)).size;
        rows.push([[[label], [int(st), 'n'], [won(t.net), 'n'], [pct(share(t.net, T.net)), 'n'], [won(st ? t.net / st : null), 'n'], [sgn(yoy(t.net, lyn)), 'n ' + tone(yoy(t.net, lyn))],
          [wonL(asp(t)), 'n'], [pct(disc(t)), 'n'], [pct(disc(l)), 'n'], [pct(share(t.reg, t.net)), 'n'], [pct(share(l.reg, l.net)), 'n'], [pct(share(t.wom, t.net)), 'n'], [pct(share(t.net, allN)), 'n']], cls]);
      };
      for (const c of CHS) {
        const ty = S.ty.filter((r) => r.ch === c); if (!ty.length) continue;
        const lyR = S.ly.filter((r) => r.ch === c), allC = A.ty.filter((r) => r.ch === c);
        if (c === '백화점' || c === '아울렛') {
          for (const rt of RETS) {
            const a = ty.filter((r) => r.ret === rt); if (!a.length) continue;
            line(`${c} ${rt}`, a, lyR.filter((r) => r.ret === rt), S.lyNet((r) => r.ch === c && r.ret === rt), sum(allC.filter((r) => r.ret === rt)).net);
          }
          line(`${c} 소계`, ty, lyR, S.lyNet((r) => r.ch === c), sum(allC).net, 'fj-subrow');
        } else line(c, ty, lyR, S.lyNet((r) => r.ch === c), sum(allC).net, 'fj-subrow');
      }
      line('전체', S.ty, S.ly, lyN, all.net, 'fj-subrow fj-grand');
      s.append(table([['유통사'], ['매장', 1], ['순매출', 1], ['비중', 1], ['점당 매출', 1], ['전년 대비', 1], ['평균 판매가', 1], ['할인율', 1], ['전년 할인율', 1], ['정상 비중', 1], ['전년 정상', 1], ['여성 비중', 1], ['FJ 중 비중', 1]], rows));
      // 매장별
      const det = $('details', 'fj-catmore'); det.append($('summary', '', '매장별 보기'));
      const by = d3.group(S.ty, (r) => r.sc), lyBy = d3.group(S.ly, (r) => r.sc), allBy = d3.rollup(A.ty, (v) => d3.sum(v, (r) => r.net), (r) => r.sc);
      const st = [...by].map(([sc, v]) => ({ sc, t: sum(v), l: sum(lyBy.get(sc) || []), lyn: S.lyNet((r) => r.sc === sc), ...stInfo(M, sc) })).filter((o) => o.t.net > 0)
        .sort((a, b) => CHS.indexOf(a.ch) - CHS.indexOf(b.ch) || b.t.net - a.t.net);
      det.append(table([['유통 형태'], ['매장'], ['순매출', 1], ['전년 대비', 1], ['평균 판매가', 1], ['할인율', 1], ['전년 할인율', 1], ['정상 비중', 1], ['여성 비중', 1], ['FJ 중 비중', 1]],
        st.map((o) => [[[o.ch + (o.ret ? ' ' + o.ret : '')], [short((M.info.get(o.sc) || {}).store || o.sc)], [won(o.t.net), 'n'], [sgn(yoy(o.t.net, o.lyn)), 'n ' + tone(yoy(o.t.net, o.lyn))], [wonL(asp(o.t)), 'n'], [pct(disc(o.t)), 'n'], [pct(disc(o.l)), 'n'], [pct(share(o.t.reg, o.t.net)), 'n'], [pct(share(o.t.wom, o.t.net)), 'n'], [pct(share(o.t.net, allBy.get(o.sc))), 'n']]]), true));
      s.append(det); out.push(s);
    }

    // 상품 연차·상품년도
    {
      const s = sec('상품 연차별 (정상·이월)', `같은 "몇 년 된 상품"끼리 작년과 비교합니다. ${perTxt}.`);
      s.append(table([['연차'], ['순매출', 1], ['비중', 1], ['전년 순매출', 1], ['전년 비중', 1], ['전년 대비', 1], ['할인율', 1], ['전년 할인율', 1], ['평균 판매가', 1], ['전년 평균가', 1]],
        [0, 1, 2, 3].map((g) => { const t = sum(S.ty.filter((r) => r.age === g)), l = sum(S.ly.filter((r) => r.age === g)); return [[[AGE[g]], [won(t.net), 'n'], [pct(share(t.net, T.net)), 'n'], [won(l.net), 'n'], [pct(share(l.net, L.net)), 'n'], [sgn(yoy(t.net, l.net)), 'n ' + tone(yoy(t.net, l.net))], [pct(disc(t)), 'n'], [pct(disc(l)), 'n'], [wonL(asp(t)), 'n'], [wonL(asp(l)), 'n']]]; })));
      const ys = [M.Y, M.Y - 1, M.Y - 2], yl = (r) => (ys.includes(r.pyN) ? r.pyN : 0);
      s.append($('span', 'fj-label', '상품년도 × 유통 형태 (올해)'));
      s.append(table([['상품년도'], ...CHS.map((c) => [c, 1]), ['합계', 1], ['비중', 1], ['평균 판매가', 1], ['할인율', 1]],
        [...ys, 0].map((y) => { const v = S.ty.filter((r) => yl(r) === y), t = sum(v); return [[[y ? `${String(y).slice(2)}년 상품` : `${String(M.Y - 3).slice(2)}년 이전`], ...CHS.map((c) => [won(sum(v.filter((r) => r.ch === c)).net), 'n']), [won(t.net), 'n'], [pct(share(t.net, T.net)), 'n'], [wonL(asp(t)), 'n'], [pct(disc(t)), 'n']]]; })));
      out.push(s);
    }

    // 월별 흐름 (기간과 상관없이 올해 전체)
    {
      const s = sec('월별 흐름', `올해 달마다 작년 같은 달과 비교합니다(위 기간 선택과 상관없음).${M.partial ? ` ${curM}월은 ${+M.last.slice(8)}일까지, 전년 순매출도 같은 날까지.` : ''}${curM < 12 ? ' 아직 안 온 달은 작년 실적만 보여 줍니다.' : ''}`);
      const ty = M.R.filter((r) => r.y === M.Y && (!cat || r.cat === cat)), ly = M.R.filter((r) => r.y === M.LY && (!cat || r.cat === cat));
      const bm = (rs, m) => sum(rs.filter((r) => r.m === m));
      const lyn = (m) => (M.partial && m === curM ? [...M.lyCur].filter(([k]) => !cat || k.startsWith(cat + '|')).reduce((a, [, o]) => a + o.net, 0) : bm(ly, m).net);
      const all = Array.from({ length: 12 }, (_, i) => i + 1).filter((m) => m <= curM || ly.some((r) => r.m === m)), now = (f) => (m) => (m > curM ? ['—'] : f(m)); // now: 올해 값
      const mk = (lab2, f, cls) => [[[lab2], ...all.map((m) => { const [x, k] = f(m); return [x, 'n ' + (k || '')]; })], cls];
      s.append(table([['구분'], ...all.map((m) => [`${m}월`, 1])], [
        mk('순매출', now((m) => [won(bm(ty, m).net)])), mk('전년', (m) => [won(lyn(m))]),
        mk('전년 대비', now((m) => { const v = yoy(bm(ty, m).net, lyn(m)); return [sgn(v), tone(v)]; })),
        mk('정상 비중', now((m) => [pct(share(bm(ty, m).reg, bm(ty, m).net))])), mk('전년 정상 비중', (m) => [pct(share(bm(ly, m).reg, bm(ly, m).net))]),
        mk('할인율', now((m) => [pct(disc(bm(ty, m)))])), mk('전년 할인율', (m) => [pct(disc(bm(ly, m)))]),
        mk('평균 판매가', now((m) => [won(asp(bm(ty, m)))]))]));
      out.push(s);
    }

    // 남녀
    {
      const s = sec('남녀별', perTxt + '.');
      s.append(table([['성별'], ['순매출', 1], ['비중', 1], ['전년 대비', 1], ['평균 판매가', 1], ['할인율', 1], ['전년 할인율', 1], ['정상 비중', 1], ['전년 정상', 1]],
        [['Man', '남성'], ['Woman', '여성']].map(([g, n]) => { const t = sum(S.ty.filter((r) => r.ge === g)), l = sum(S.ly.filter((r) => r.ge === g)), ln = S.lyNet((r) => r.ge === g); return [[[n], [won(t.net), 'n'], [pct(share(t.net, T.net)), 'n'], [sgn(yoy(t.net, ln)), 'n ' + tone(yoy(t.net, ln))], [wonL(asp(t)), 'n'], [pct(disc(t)), 'n'], [pct(disc(l)), 'n'], [pct(share(t.reg, t.net)), 'n'], [pct(share(l.reg, l.net)), 'n']]]; })));
      out.push(s);
    }

    // 시즌 분석 (S/S · F/W) — 상품 시즌코드 기준 (cat_product, full season)
    {
      const cp = window.dash.data('cat_product');
      const s = sec('시즌 분석 (S/S · F/W)', `상품 시즌코드 기준 — S/S=봄·여름, F/W=가을·겨울, 공용=연중(ALL·주로 골프화·ACC). 올해 ${perTxt} 순매출. 유통 형태 필터는 적용되고, 매장 필터는 이 표에 적용되지 않습니다.`);
      if (!cp || cp.status !== 'ok') s.append($('p', 'fj-empty', cp && cp.status === 'error' ? '상품 자료를 불러오지 못했습니다.' : '상품 자료를 불러오는 중…'));
      else try {
        const inMp = (m) => (S.per ? m === S.per : m <= curM);
        const half = (se) => { const h = (se || '').slice(2, 4).toUpperCase(); return h === 'SS' ? 'ss' : h === 'FW' ? 'fw' : 'al'; };
        const build = (year) => { const g = new Map(); for (const r of cp.data) { if (+r.month.slice(0, 4) !== year || !inMp(+r.month.slice(5, 7))) continue; if (P.type && (CH[r.type] || '기타') !== P.type) continue; if (cat && r.cat !== cat) continue; const key = cat ? (r.item || '기타') : r.cat; const o = g.get(key) || { ss: 0, fw: 0, al: 0, tot: 0 }; const n = +r.net || 0; o[half(r.season)] += n; o.tot += n; g.set(key, o); } return g; };
        const tyg = build(M.Y);
        const tot = (m) => { const o = { ss: 0, fw: 0, al: 0, tot: 0 }; for (const v of m.values()) { o.ss += v.ss; o.fw += v.fw; o.al += v.al; o.tot += v.tot; } return o; };
        const T2 = tot(tyg);
        const hl = $('p', 'fj-label');
        hl.textContent = `S/S ${won(T2.ss)} (${pct(share(T2.ss, T2.tot))}) · F/W ${won(T2.fw)} (${pct(share(T2.fw, T2.tot))}) · 공용 ${won(T2.al)} (${pct(share(T2.al, T2.tot))})`;
        s.append(hl);
        const keys = [...tyg.keys()].sort((a, b) => tyg.get(b).tot - tyg.get(a).tot);
        const rowsT = keys.map((k) => { const o = tyg.get(k); return [[[k], [won(o.ss), 'n'], [pct(share(o.ss, o.tot)), 'n'], [won(o.fw), 'n'], [pct(share(o.fw, o.tot)), 'n'], [won(o.al), 'n'], [won(o.tot), 'n']]]; });
        rowsT.push([[['합계'], [won(T2.ss), 'n'], [pct(share(T2.ss, T2.tot)), 'n'], [won(T2.fw), 'n'], [pct(share(T2.fw, T2.tot)), 'n'], [won(T2.al), 'n'], [won(T2.tot), 'n']], 'fj-total fj-grand']);
        s.append(table([[cat ? '아이템' : '카테고리'], ['S/S', 1], ['S/S 비중', 1], ['F/W', 1], ['F/W 비중', 1], ['공용', 1], ['합계', 1]], rowsT));
      } catch (e) { s.append($('p', 'fj-empty', '시즌 분석을 표시할 수 없습니다.')); }
      out.push(s);
    }

    // 아이템(유통 형태별)·품번 TOP 30(전체) — 맨 위 필터 적용 안 함
    {
      const cp = window.dash.data('cat_product');
      const stN = P.store && M.info.get(P.store);
      const s = sec(stN ? `${stN.store} · 아이템별 · 품번 TOP` : '아이템별 (유통 형태별) · 품번 TOP 30', stN ? `맨 위에서 고른 매장(${stN.store})의 판매 기준입니다(${perTxt}). 품번 표의 백화점·아울렛·대리점 열은 비교용으로 전체 매장 매출입니다. 유통 형태·성별 등 표 위 필터로 더 좁혀 볼 수 있습니다.` : `올해 ${perTxt}. 아이템은 백화점·아울렛·대리점으로 나눠 보고, 품번 TOP은 전체 유통 기준에 표 위 필터(유통 형태·성별·정상/이월·상품년도·아이템)로 좁혀 봅니다. 비중은 필터로 고른 범위 안 비중, 백화점·아울렛·대리점 열은 그 품번의 유통별 전체 매출입니다. 이 표들에는 맨 위 필터가 적용되지 않습니다. 할인율 = 1 − 순매출 ÷ TAG 금액, 정상 비중 = 그해 상품 매출 비중.`);
      if (cp.status !== 'ok') s.append($('p', 'fj-empty', cp.status === 'error' ? '상품 자료를 불러오지 못했습니다.' : '상품 자료를 불러오는 중…'));
      else {
        const ps = M.G.product_store, hasTag = ps.columns ? ps.columns.includes('tag') : true;
        const inM = (m) => (S.per ? m === S.per : m <= curM), yy = String(M.Y).slice(2);
        let rows = [];
        for (const r of cp.data) { if (+r.month.slice(0, 4) !== M.Y || !inM(+r.month.slice(5, 7)) || (cat && r.cat !== cat)) continue; rows.push({ pc: r.product_code, nm: r.product_name, it: r.item, se: r.season, ge: r.gender, ch: CH[r.type] || '기타', net: +r.net || 0, qty: +r.qty || 0, tag: +r.tag || 0 }); }
        if (inM(curM)) for (const r of ps) { if (cat && CAT(r.line) !== cat) continue; rows.push({ pc: r.product_code, nm: r.product_name, it: r.item, se: r.season, ge: r.gender, ch: CH[(M.info.get(r.store_code) || {}).type] || CH[({ C: '백화점', D: '아울렛', B: '가두점' })[r.store_code[0]]] || '기타', net: +r.net || 0, qty: +r.qty || 0, tag: hasTag ? +r.tag || 0 : 0 }); }
        // 매장을 골랐으면 아이템·품번 TOP은 그 매장 판매(달별, /api/sku)로 — 유통별 열은 전체 매장 기준 그대로
        const G = rows, st = P.store && M.info.get(P.store);
        if (st) {
          const sd = storeMonth.get(P.store);
          if (!sd) { loadStoreMonth(P.store); s.append($('p', 'fj-empty', `${st.store} 상품 자료를 불러오는 중…`)); out.push(s); el.replaceChildren(...out); return; }
          const ch = CH[st.type] || '기타', mos = new Set(); for (let m = 1; m <= curM; m++) if (inM(m)) mos.add(`${M.Y}-${String(m).padStart(2, '0')}`);
          rows = [];
          for (const r of sd.rows || []) { if (cat && CAT(r.line) !== cat) continue; let net = 0, qty = 0, tag = 0; for (const [mo, v] of Object.entries(r.w)) if (mos.has(mo)) { qty += v[0]; net += v[1]; tag += v[2]; } if (net || qty) rows.push({ pc: r.pc, nm: r.nm, it: r.item, se: r.season, ge: r.ge, ch, net, qty, tag }); }
        }
        const ag = (v) => ({ net: d3.sum(v, (r) => r.net), qty: d3.sum(v, (r) => r.qty), tag: d3.sum(v, (r) => r.tag), reg: d3.sum(v.filter((r) => (r.se || '').slice(0, 2) === yy), (r) => r.net) });
        const dsc = (o) => (o.tag > 0 ? 1 - o.net / o.tag : null);
        for (const c of (st ? [CH[st.type] || '기타'] : ['백화점', '아울렛', '대리점'])) {
          const v = rows.filter((r) => r.ch === c), tot = ag(v);
          const items = [...d3.group(v, (r) => r.it)].map(([k, x]) => ({ k, ...ag(x) })).filter((o) => o.net).sort((a, b) => b.net - a.net);
          s.append($('h3', 'fj-cath', `${c} · ${won(tot.net)} · 할인율 ${pct(dsc(tot))} · 정상 ${pct(share(tot.reg, tot.net))}`));
          if (!items.length) { s.append($('p', 'fj-empty', '판매가 없습니다.')); continue; }
          s.append(table([['아이템'], ['순매출', 1], ['비중', 1], ['수량', 1], ['평균 판매가', 1], ['할인율', 1], ['정상 비중', 1]],
            [...items.map((o) => [[[o.k], [won(o.net), 'n'], [pct(share(o.net, tot.net)), 'n'], [int(o.qty), 'n'], [wonL(o.qty ? o.net / o.qty : null), 'n'], [pct(dsc(o)), 'n'], [pct(share(o.reg, o.net)), 'n']]]),
              [[[`${c} 합계`], [won(tot.net), 'n'], ['100.0%', 'n'], [int(tot.qty), 'n'], [wonL(tot.qty ? tot.net / tot.qty : null), 'n'], [pct(dsc(tot)), 'n'], [pct(share(tot.reg, tot.net)), 'n']], 'fj-subrow fj-grand']], items.length > 12));
        }
        const all = ag(rows);
        // 품번 표 필터: 유통 형태·성별·정상/이월·상품년도·아이템·개수
        const pyOf = (r) => (/^\d\d/.test(r.se || '') ? r.se.slice(0, 2) : '—');
        const opt = { tch: ['전체', '백화점', '아울렛', '대리점'], tge: ['전체', '남성', '여성'], tno: ['전체', '정상', '이월'],
          tpy: ['전체', ...[...new Set(rows.map(pyOf))].filter((x) => x !== '—').sort().reverse()], tit: ['전체', ...[...d3.rollup(rows, (v) => d3.sum(v, (r) => r.net), (r) => r.it)].sort((a, b) => b[1] - a[1]).map((x) => x[0])], tn: ['30', '50', '100'] };
        const LAB = { tch: '유통 형태', tge: '성별', tno: '정상/이월', tpy: '상품년도', tit: '아이템', tn: '표시' };
        const F = Object.fromEntries(Object.keys(opt).map((k) => [k, opt[k].includes(P[k]) ? P[k] : opt[k][0]]));
        const fl = $('div', 'fj-controls');
        for (const k of Object.keys(opt)) {
          const l = $('label', 'fj-ctl'); l.append($('span', 'fj-label', LAB[k]));
          const se = $('select', 'dash-select'); opt[k].forEach((v) => se.append(new Option(k === 'tpy' && v !== '전체' ? v + '년' : k === 'tn' ? 'TOP ' + v : v, v)));
          se.value = F[k]; se.onchange = () => window.dash.setParams({ [k]: se.value }); l.append(se); fl.append(l);
        }
        const on = Object.keys(opt).some((k) => k !== 'tn' && F[k] !== '전체');
        if (on) { const b = $('button', 'fj-clear', '필터 지우기'); b.type = 'button'; b.onclick = () => window.dash.setParams({ tch: '', tge: '', tno: '', tpy: '', tit: '' }); fl.append(b); }
        const ok2 = (r) => (F.tch === '전체' || r.ch === F.tch) && (F.tge === '전체' || r.ge === (F.tge === '남성' ? 'Man' : 'Woman')) &&
          (F.tno === '전체' || ((r.se || '').slice(0, 2) === yy) === (F.tno === '정상')) && (F.tpy === '전체' || pyOf(r) === F.tpy) && (F.tit === '전체' || r.it === F.tit);
        const fr = rows.filter(ok2), fa = ag(fr), byAll = d3.rollup(G, (v) => d3.rollup(v, (x) => d3.sum(x, (r) => r.net), (r) => r.ch), (r) => r.pc);
        const N = +F.tn, prods = [...d3.group(fr, (r) => r.pc)].map(([k, v]) => ({ k, nm: v[0].nm, it: v[0].it, se: v[0].se, ge: v[0].ge, ...ag(v), by: byAll.get(k) })).filter((o) => o.net > 0).sort((a, b) => b.net - a.net);
        const cond = Object.keys(opt).filter((k) => k !== 'tn' && F[k] !== '전체').map((k) => (k === 'tpy' ? F[k] + '년 상품' : F[k])).join(' · ');
        s.append($('h3', 'fj-cath', `품번 TOP ${N} · ${cond || (st ? st.store : '전체 유통')} · ${CN} ${won(fa.net)}` + (on ? ` (전체 ${won(all.net)}의 ${pct(share(fa.net, all.net))}, 품번 ${prods.length}개)` : ` · 품번 ${prods.length}개`)));
        s.append(fl);
        s.append(prods.length ? table([['순위', 1], ['품번'], ['상품명'], ['상품년도'], ['성별'], ['아이템'], ['순매출', 1], ['비중', 1], ['수량', 1], ['평균 판매가', 1], ['할인율', 1], ['백화점 (전체)', 1], ['아울렛 (전체)', 1], ['대리점 (전체)', 1]],
          prods.slice(0, N).map((o, i) => [[[String(i + 1), 'n'], [thumb(o.k)], [o.nm], [/^\d\d/.test(o.se || '') ? o.se.slice(0, 2) + '년' + ((o.se || '').slice(0, 2) === yy ? ' (정상)' : ' (이월)') : '—'], [o.ge === 'Man' ? '남성' : o.ge === 'Woman' ? '여성' : '—'], [o.it], [won(o.net), 'n'], [pct(share(o.net, fa.net)), 'n'], [int(o.qty), 'n'], [wonL(o.qty ? o.net / o.qty : null), 'n'], [pct(dsc(o)), 'n'], [won((o.by && o.by.get('백화점')) || 0), 'n'], [won((o.by && o.by.get('아울렛')) || 0), 'n'], [won((o.by && o.by.get('대리점')) || 0), 'n']]]), true) : $('p', 'fj-empty', '조건에 맞는 품번이 없습니다.'));
      }
      out.push(s);
    }
    el.replaceChildren(...out);
  }

  // 제품 사진: photos.js(FJPhoto) — 품번 옆 작은 사진
  function thumb(pc) {
    const w = $('div', 'fj-pcell');
    if (window.FJPhoto) w.append(window.FJPhoto.img(pc, 44));
    w.append($('span', '', pc)); return w;
  }

  // 매장 하나의 상품별 달 판매 (매장을 골랐을 때 품번 TOP용)
  const storeMonth = new Map(); let smPending = '';
  function loadStoreMonth(sc) {
    if (smPending === sc) return; smPending = sc;
    fetch(window.dash.url('/api/sku?by=month&stores=' + encodeURIComponent(sc)), { cache: 'no-store' }).then((r) => r.json()).then((d) => storeMonth.set(sc, d.ok ? d : { rows: [] }))
      .catch(() => storeMonth.set(sc, { rows: [] })).finally(() => { smPending = ''; window.dash.draw(); });
  }

  function mount() {
    const tabs = document.querySelector('.fj-tabs'), after = document.getElementById('tab-comp');
    if (!tabs || !after || document.getElementById('tab-cat')) return;
    const b = $('button', '', '어패럴·골프화 분석'); b.type = 'button'; b.setAttribute('role', 'tab'); b.dataset.tab = 'tab-cat'; b.setAttribute('aria-selected', 'false');
    b.addEventListener('click', () => window.fjShowTab && window.fjShowTab('tab-cat'));
    tabs.append(b);
    const tab = $('section', 'fj-tab'); tab.id = 'tab-cat'; tab.hidden = true;
    const box = $('div', 'fj-catbox'); box.dataset.draw = 'cat-main'; tab.append(box);
    after.after(tab);
    const st = document.createElement('style');
    st.textContent = `.fj-catbox{display:flex;flex-direction:column;gap:var(--cds-gap-xl,28px)}
.fj-catseg{display:flex;gap:0;border:1px solid var(--color-border-line);border-radius:8px;overflow:hidden;align-self:flex-end}
.fj-catseg button{appearance:none;border:0;background:transparent;color:var(--color-fg-muted);font:inherit;padding:7px 16px;cursor:pointer}
.fj-catseg button+button{border-left:1px solid var(--color-border-line)}
.fj-catseg button.is-on{background:var(--color-fg);color:var(--color-bg)}
.fj-table tr.fj-subrow td{font-weight:600;background:var(--color-panel)}
.fj-pcell{display:flex;align-items:center;gap:8px}
.fj-cath{margin:8px 0 0;font-size:15px;font-weight:600}
.fj-catmore summary{cursor:pointer;color:var(--color-fg-muted);font-size:14px;margin-bottom:8px}`;
    document.head.append(st);
    window.dash.draw('cat-main', render); if (window.FJPhoto) window.FJPhoto.ready.then(() => window.dash.draw());
    if (location.hash === '#tab-cat' && window.fjShowTab) window.fjShowTab('tab-cat'); else window.dash.draw();
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', mount); else mount();
})();
