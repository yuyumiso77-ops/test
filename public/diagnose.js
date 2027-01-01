// 매장 진단 (Railway 사이트 전용): 매장 하나를 고르면 왜 늘고 줄었는지, 무엇을 확인할지 정리합니다.
// - AI나 외부 서비스를 쓰지 않고 화면에 이미 있는 자료로만 계산합니다.
// - 작년 같은 날짜와 비교합니다(매장별 표와 같은 기준). 작년·올해 대량 판매(BULK)는 따로 떼어 봅니다.
// - 담당자 필터가 비교 대상까지 줄이지 않도록 dash.calc가 아니라 dash.data의 원자료를 씁니다.
(() => {
  const D = window.dash, F = window.FJ; if (!D || !F) return;
  const $ = (t, c, x) => { const e = document.createElement(t); if (c) e.className = c; if (x != null) e.textContent = x; return e; };
  const TN = { 가두점: '대리점' }, TYPES = ['백화점', '아울렛', '가두점', '기타'], CLOSED = /사용중지|폐점/;
  const BULK = (r) => +r.net >= 1e7 && +r.receipts > 0 && +r.net / +r.receipts >= 3e6; // dailySummary.js와 같은 기준
  const MUST = ['store_daily', 'hist_store_daily', 'ly_store_daily'];
  const MORE = ['managers', 'member_daily', 'month_member', 'ly_month_member', 'gender_item_daily', 'ly_gender_item_daily', 'month_item', 'ly_month_item', 'product_store', 'store_stock'];
  const man = (v) => { const n = Math.round(Math.abs(v) / 1e4); return n ? n.toLocaleString('ko-KR') + '만원' : '0원'; };
  const sman = (v) => (Math.round(v / 1e4) > 0 ? '+' : Math.round(v / 1e4) < 0 ? '−' : '') + man(v);
  const sg = (v) => F.signed(v).replace('-', '−');
  const ratio = (a, b) => (b > 0 ? a / b - 1 : null);
  const iga = (w) => w + (/(골프화|기타)$/.test(w) ? '가' : '이');
  const sum = (rs, k) => d3.sum(rs, (r) => +r[k]);
  const monthEnd = (m) => new Date(Date.UTC(+m.slice(0, 4), +m.slice(5, 7), 0)).toISOString().slice(0, 10);
  const lyMonth = (m) => (+m.slice(0, 4) - 1) + m.slice(4);

  function source() {
    const s = {}; let wait = false;
    for (const k of MUST.concat(MORE)) {
      const d = D.data(k);
      if (d.status === 'ok') s[k] = d.data;
      else if (d.status === 'loading') wait = true;
      else if (MUST.includes(k)) return { error: true };
      else s[k] = [];
    }
    return wait ? { wait } : { s };
  }

  // 진단할 수 있는 달: 작년 자료가 있는 달 (최근 12개월, 최신 순)
  function months(s) {
    const ly = new Set(s.ly_store_daily.map((r) => r.date.slice(0, 7)));
    return Array.from(new Set(s.hist_store_daily.concat(s.store_daily).map((r) => r.date.slice(0, 7)))).filter((m) => ly.has(lyMonth(m))).sort().reverse().slice(0, 12);
  }
  // 이번 달이 7일이 안 됐으면 지난달을 먼저 보여 줌
  function firstMonth(s, ms) {
    const last = d3.max(s.store_daily, (r) => r.date) || '';
    return ms[0] && last.startsWith(ms[0]) && +last.slice(8) < 7 && ms[1] ? ms[1] : ms[0];
  }

  const agg = (rs) => {
    const o = { net: sum(rs, 'net'), sales: sum(rs, 'sales'), returns: sum(rs, 'returns'), receipts: sum(rs, 'receipts'), units: d3.sum(rs, (r) => +r.qty + +r.return_qty), days: new Set(rs.filter((r) => +r.receipts > 0).map((r) => r.date)).size };
    o.aov = o.receipts ? o.sales / o.receipts : null; o.rr = o.sales ? o.returns / o.sales : 0;
    // 수량이 수백만 개로 잘못 들어간 달이 있어, 말이 안 되는 값이면 수량은 쓰지 않음
    o.upt = o.receipts && o.units > 0 && o.units / o.receipts < 20 ? o.units / o.receipts : null;
    return o;
  };

  // 한 달 전체 매장의 올해·작년 합계
  function base(s, m) {
    const cur = F.allDaily(s.hist_store_daily, s.store_daily).filter((r) => r.date.startsWith(m));
    const last = d3.max(cur, (r) => r.date), a = F.sameDateLY(m + '-01'), b = F.sameDateLY(last);
    const ly = s.ly_store_daily.filter((r) => r.date >= a && r.date <= b), L = d3.group(ly, (r) => r.store_code);
    const mg = new Map(s.managers.map((r) => [r.store_code, r.manager])), stores = new Map();
    for (const [code, v] of d3.group(cur, (r) => r.store_code)) {
      const l = L.get(code) || [], store = v[v.length - 1].store;
      stores.set(code, { code, store, type: v[0].type, mgr: mg.get(code) || '', closed: CLOSED.test(store), c: agg(v), l: agg(l), cr: v, lr: l });
    }
    return { m, last, lyA: a, lyB: b, days: +last.slice(8), full: last === monthEnd(m), isCur: m === F.curMonthOf(s.store_daily), stores };
  }

  function diagnose(s, B, code) {
    const x = B.stores.get(code); if (!x) return null;
    const { c, l } = x, tl = TN[x.type] || x.type, out = { x, B, c, l, gap: c.net - l.net, yoy: l.net > 0 ? c.net / l.net - 1 : null, notes: [], eff: [], todo: [] };
    const fresh = !(l.net > 0 && l.receipts > 0);
    // 대량 판매를 떼고 본 평소 판매
    const cb = x.cr.filter(BULK), lb = x.lr.filter(BULK), cn = cb.length ? agg(x.cr.filter((r) => !BULK(r))) : c, ln = lb.length ? agg(x.lr.filter((r) => !BULK(r))) : l;
    const bulkText = (rs) => rs.map((r) => `${F.md(r.date)} ${man(r.net)}`).join(', ');
    const adj = !fresh && (cb.length || lb.length) ? ratio(cn.net, ln.net) : null;
    if (!fresh && l.days < c.days * 0.6) out.notes.push(`작년에는 ${l.days}일만 판매가 있어(올해 ${c.days}일) 증감률이 정확하지 않습니다.`);
    if (B.days < 7) out.notes.push(`아직 ${B.days}일치 자료라 흐름만 참고해 주세요.`);
    out.fresh = fresh; out.adj = adj;

    // 비슷한 매장 = 같은 유통 형태, 작년에도 영업한 매장
    const peers = Array.from(B.stores.values()).filter((p) => p.type === x.type && p.code !== code && !p.closed && p.c.net > 0 && p.l.net > 0 && p.l.days >= p.c.days * 0.6);
    if (peers.length >= 3) {
      const pc = agg(peers.flatMap((p) => p.cr.filter((r) => !BULK(r)))), pl = agg(peers.flatMap((p) => p.lr.filter((r) => !BULK(r))));
      out.peer = { n: peers.length, label: tl, net: ratio(pc.net, pl.net), rc: ratio(pc.receipts, pl.receipts), aov: ratio(pc.aov, pl.aov), c: pc };
    }
    const P = out.peer, rest = adj == null || (P && P.net != null) ? '' : ` 대량 판매를 빼면 ${sg(adj)}입니다.`; // 비교 대상이 있으면 위 문장에 이미 나옴
    if (cb.length) out.notes.unshift(`올해 ${bulkText(cb)} 대량 판매가 들어 있습니다.${lb.length ? '' : rest}`);
    if (lb.length) out.notes.unshift(`작년 ${bulkText(lb)} 대량 판매가 있던 매장입니다.${rest}`);

    // 회원·비회원 구매 건수 (달이 안 끝났으면 작년은 그 달 회원 비중으로 어림)
    const mc = (B.isCur ? s.member_daily : s.month_member.filter((r) => r.month === B.m)).filter((r) => r.store_code === code), ml = s.ly_month_member.filter((r) => r.month === lyMonth(B.m) && r.store_code === code);
    const M = { c: sum(mc, 'member_receipts'), cn: sum(mc, 'nonmember_receipts'), l: sum(ml, 'member_receipts'), ln: sum(ml, 'nonmember_receipts'), joins: sum(mc, 'new_members'), jl: sum(ml, 'new_members') };
    if (M.c + M.cn > 0) {
      M.share = M.c / (M.c + M.cn);
      if (M.l + M.ln > 0 && !fresh) { M.ls = M.l / (M.l + M.ln); if (!B.full) { M.est = true; M.l = l.receipts * M.ls; M.ln = l.receipts * (1 - M.ls); M.jl = null; } }
      out.mem = M;
    }

    // 주중·주말 하루 평균 (작년과 주말 날짜 수가 달라 평균으로 비교)
    if (!fresh) {
      const avg = (rs, a, days, we) => { let n = 0; for (let i = 0; i < days; i++) if (F.isWeekend(F.shiftDays(a, i)) === we) n++; return n ? d3.sum(rs.filter((r) => !BULK(r) && F.isWeekend(r.date) === we), (r) => +r.net) / n : null; };
      out.week = [['주중', false], ['주말', true]].map(([n, we]) => ({ n, c: avg(x.cr, B.m + '-01', B.days, we), l: avg(x.lr, B.lyA, B.days, we) })).filter((w) => w.c != null && w.l != null);
    }

    // 상품: 카테고리와 아이템 증감
    const ic = B.isCur ? s.gender_item_daily.filter((r) => r.store_code === code) : s.month_item.filter((r) => r.store_code === code && r.month === B.m);
    let il = [], k = 1;
    if (!fresh) {
      const day = s.ly_gender_item_daily.filter((r) => r.store_code === code && r.date >= B.lyA && r.date <= B.lyB);
      if (B.full || !day.length) { il = s.ly_month_item.filter((r) => r.store_code === code && r.month === lyMonth(B.m)); if (!B.full) { k = l.net / (sum(il, 'net') || 1); out.itemEst = il.length > 0; } } else il = day;
    }
    const roll = (key) => { const a = d3.rollup(ic, (v) => sum(v, 'net'), key), b = d3.rollup(il, (v) => sum(v, 'net') * k, key); return Array.from(new Set([...a.keys(), ...b.keys()]), (n) => ({ n, c: a.get(n) || 0, l: b.get(n) || 0, d: (a.get(n) || 0) - (b.get(n) || 0) })); };
    if (ic.length && il.length) { out.cats = roll((r) => F.cat(r.line)).sort((a, b) => F.catRank(a.n) - F.catRank(b.n)); out.items = roll(F.ik).filter((i) => i.n.startsWith('어패럴·')).sort((a, b) => a.d - b.d); out.itemBulk = lb.length > 0 || cb.length > 0; } // 골프화는 ERP 아이템 이름이 맞지 않아 묶음으로만 봄

    // 비슷한 매장에서 많이 팔리는데 이 매장은 이번 달에 못 판 상품 (이번 달만)
    if (B.isCur && B.days >= 14 && P && s.product_store.length) {
      const pc = new Map(peers.map((p) => [p.code, 1])), sold = new Set(s.product_store.filter((r) => r.store_code === code && +r.qty > 0).map((r) => r.product_code));
      const top = Array.from(d3.rollup(s.product_store.filter((r) => pc.has(r.store_code)), (v) => ({ net: sum(v, 'net'), name: v[0].product_name.replace(/^KR\s*/, ''), cat: F.cat(v[0].line), n: new Set(v.filter((r) => +r.qty > 0).map((r) => r.store_code)).size }), (r) => r.product_code), ([pc2, o]) => ({ code: pc2, ...o, avg: o.net / peers.length }))
        .sort((a, b) => b.net - a.net).slice(0, 20).filter((o) => !sold.has(o.code) && o.n >= peers.length * 0.3);
      const st = s.store_stock.filter((r) => r.store_code === code), stock = new Map(st.map((r) => [r.product_code, +r.stock]));
      out.miss = top.map((o) => ({ ...o, stock: st.length ? Math.max(0, stock.get(o.code) || 0) : null }));
    }

    // ── 증감을 구매 건수·한 건당 금액·반품으로 나눔 (합하면 전체 증감과 같음) ──
    const todo = [];
    if (!fresh) {
      // 반품은 반품률이 달라진 만큼만 셈 (판매가 줄어 반품 금액이 준 것은 좋아진 것으로 보지 않음)
      const keep = 1 - ln.rr, rcE = (cn.receipts - ln.receipts) * (ln.aov || 0) * keep, aoE = (cn.sales - cn.receipts * (ln.aov || 0)) * keep, reE = -cn.sales * (cn.rr - ln.rr);
      const rcY = ratio(cn.receipts, ln.receipts), aoY = ratio(cn.aov, ln.aov), N = (v) => Math.round(v).toLocaleString('ko-KR');
      out.eff = [{ k: 'rc', n: '구매 건수', t: `${N(ln.receipts)}건 → ${N(cn.receipts)}건`, y: rcY, v: rcE }, { k: 'ao', n: '한 건당 금액', t: `${F.won(ln.aov)} → ${F.won(cn.aov)}`, y: aoY, v: aoE }, { k: 're', n: '반품', t: `반품률 ${F.pct(ln.rr)} → ${F.pct(cn.rr)}`, v: reE }];
      if (lb.length || cb.length) out.eff.push({ k: 'bk', n: '대량 판매', t: `${man(sum(lb, 'net'))} → ${man(sum(cb, 'net'))}`, v: sum(cb, 'net') - sum(lb, 'net') });
      out.rcY = rcY; out.aoY = aoY;
      const min = Math.max(5e5, ln.net * 0.03), up = out.gap >= 0;
      // 무엇이 줄었는지에 따라 확인할 일을 고름
      if (rcE <= -min) {
        const alone = P && P.rc != null && rcY - P.rc <= -0.1, mk = out.mem && M.ls != null && M.c + M.cn > 0 ? { m: M.c - M.l, n: M.cn - M.ln } : null, loyal = mk && mk.m < 0 && mk.m < mk.n;
        const wk = out.week && out.week.length === 2 ? out.week.map((w) => ({ ...w, y: ratio(w.c, w.l) })) : [], worst = wk.length && wk.every((w) => w.y != null) && Math.abs(wk[0].y - wk[1].y) >= 0.1 ? wk.reduce((a, b) => (a.y < b.y ? a : b)) : null;
        const why = [P && P.rc != null ? (alone ? `비슷한 매장(${sg(P.rc)})보다 더 많이 줄었습니다.` : `비슷한 매장도 ${sg(P.rc)}입니다.`) : '', worst && worst.y < 0 ? `특히 ${worst.n}이 하루 평균 ${sg(worst.y)}입니다.` : ''];
        const act = alone ? '근무 인원과 영업 시간, 매장 앞 공사나 위치, 옆 매장 행사가 작년과 달라졌는지 매니저에게 물어보세요.'
          : loyal ? '회원 구매가 더 줄었습니다. 최근 몇 달 안 오신 회원에게 문자나 전화를 드렸는지 확인하세요.'
            : mk && mk.n < 0 ? '비회원 구매가 더 줄었습니다. 입구 진열과 행사대가 지나가는 고객 눈에 띄는지 보세요.' : '입구 진열과 행사 안내, 회원 문자 발송 여부를 확인하세요.';
        todo.push({ w: -rcE, h: `구매 건수가 줄어든 이유 찾기 (${sg(rcY)})`, why, act: act + (alone && loyal ? ' 회원 구매가 특히 줄었으니 회원 연락도 함께 챙기세요.' : '') });
      }
      if (aoE <= -min) {
        const upY = ratio(cn.upt, ln.upt), asp = cn.upt && ln.upt ? ratio(cn.aov / cn.upt, ln.aov / ln.upt) : null, few = upY != null && asp != null && upY < asp;
        todo.push({ w: -aoE, h: `한 건당 금액 올리기 (${sg(aoY)})`, why: [upY == null ? '' : few ? `한 번에 사는 개수가 ${ln.upt.toFixed(1)}개 → ${cn.upt.toFixed(1)}개로 줄었습니다.` : `한 개당 가격이 ${F.won(ln.aov / ln.upt)} → ${F.won(cn.aov / cn.upt)}으로 낮아졌습니다.`, P && P.aov != null ? `비슷한 매장은 ${sg(P.aov)}입니다.` : ''],
          act: upY == null || few ? '상·하의와 장갑·모자를 함께 권하고 있는지 보세요.' : '할인 상품 위주로 팔리는지, 아우터와 골프화가 정면에 있는지 보세요.' });
      }
      if (reE <= -min && cn.rr - ln.rr >= 0.03) todo.push({ w: -reE, h: `반품 이유 확인 (반품률 ${F.pct(cn.rr)})`, why: [`작년 ${F.pct(ln.rr)}보다 높습니다.`], act: '최근 반품 10건을 사이즈, 하자, 단순 변심으로 나눠 보세요.' });
      if (out.cats && !lb.length) { // 작년 대량 판매가 섞이면 상품 증감으로 판단하지 않음
        const w = out.cats.filter((q) => q.n !== '기타' && q.d <= -Math.max(1e6, l.net * 0.05)).sort((a, b) => a.d - b.d)[0];
        if (w) { const it = out.items.filter((i) => i.n.startsWith(w.n + '·') && i.d < 0).slice(0, 2).map((i) => `${i.n.split('·').slice(1).join('·')}(${sman(i.d)})`);
          const lead = d3.max(todo, (q) => q.w); // 가장 큰 원인이 늘 1번에 오도록
          todo.push({ w: lead ? Math.min(-w.d * 0.8, lead * 0.99) : -w.d * 0.8, h: `${w.n} 재고와 진열 확인 (${sman(w.d)})`, why: [`${iga(w.n)} 작년보다 ${w.l > 0 ? sg(w.c / w.l - 1) : '줄었습니다'}${w.l > 0 ? '입니다.' : '.'}`, it.length ? `가장 많이 준 것은 ${it.join(', ')}입니다.` : ''], act: '잘 나가던 사이즈가 빠지지 않았는지, 눈에 띄는 자리에 있는지 보세요.' }); }
      }
      const idle = (B.days - c.days) - (B.days - l.days);
      if (idle >= 3) todo.push({ w: idle * ln.net / Math.max(1, ln.days), h: `판매가 없던 날 확인 (${B.days - c.days}일)`, why: [`작년에는 ${B.days - l.days}일이었습니다.`], act: '휴무인지, 인력이나 POS 문제였는지 물어보세요.' });
      if (up) { const g = P && P.net != null && (adj ?? out.yoy) < P.net - 0.05 ? null : out.eff.filter((e) => e.k !== 'bk' && e.v > 0).sort((a, b) => b.v - a.v)[0]; if (g) out.good = `${g.n}${g.k === 're' ? '이 줄어든' : g.k === 'rc' ? '가 늘어난' : '이 오른'} 것이 가장 큰 힘입니다(${sman(g.v)}). 방법을 물어 담당 매장에 나눠 주세요.`; }
    }
    if (out.miss && out.miss.length >= 2) {
      const ms = out.miss, has = ms.filter((o) => o.stock > 0), none = ms.filter((o) => o.stock === 0), nm = (v) => v.slice(0, 2).map((o) => o.name).join(', ') + (v.length > 2 ? ` 등 ${v.length}개` : '');
      todo.push({ w: d3.sum(ms, (o) => o.avg), h: `인기 상품 ${ms.length}개 챙기기`, why: [`비슷한 매장에서 많이 팔린 상품인데 이번 달 판매가 없습니다.`],
        act: ((has.length ? `재고가 있는 ${nm(has)}: 진열을 앞으로 옮기세요. ` : '') + (none.length ? `재고가 없는 ${nm(none)}: 입고나 매장 이동을 요청하세요.` : '') || `${nm(ms)}: 재고와 진열을 확인하세요.`).trim() });
    }
    out.todo = todo.sort((a, b) => b.w - a.w).slice(0, 3);
    return out;
  }

  // ── 화면 ──
  let dlg = null, sel = '', mon = '', back = null;
  const opt = (v, t) => { const o = $('option', '', t); o.value = v; return o; };
  const color = (v) => (v > 0 ? 'fj-up' : v < 0 ? 'fj-down' : '');
  const fold = (title, side, body) => { const d = $('details', 'dx-f'), h = $('summary'); h.append($('b', '', title), $('span', '', side)); const w = $('div'); w.append(...body.filter(Boolean)); d.append(h, w); return d; };
  const table = (head, rows) => { const t = $('table', 'dx-t'), h = $('tr'); head.forEach((x, i) => { const e = $('th', i ? 'n' : '', x); e.scope = 'col'; h.append(e); }); const th = $('thead'); th.append(h); const b = $('tbody'); rows.forEach((r) => { const tr = $('tr'); r.forEach((v, i) => { const c = $('td', i ? 'n' : ''); if (v && v.t != null) { c.textContent = v.t; if (v.c) c.classList.add(v.c); } else c.textContent = v; tr.append(c); }); b.append(tr); }); t.append(th, b); return t; };
  const Y = (v) => ({ t: sg(v), c: F.tone(v) }), G = (v) => ({ t: sman(v), c: color(Math.round(v / 1e4)) });

  function report(R) {
    const { x, B, c, l, peer: P } = R, el = $('div', 'dx-rep'), when = `${B.isCur && !B.full ? `${F.monthName(B.m)} 1~${B.days}일` : F.monthName(B.m)}`;
    const v = $('p', 'dx-v');
    if (R.fresh) v.append(`${when} 매출은 `, $('b', '', F.won(c.net)), '입니다. 작년 같은 기간 판매가 없어 증감은 볼 수 없습니다.');
    else if (Math.abs(R.gap) < 5000) v.append(`${when} 매출은 `, $('b', '', F.won(c.net)), '으로 작년과 같습니다.');
    else v.append(`${when} 매출은 `, $('b', '', F.won(c.net)), '으로 작년보다 ', $('b', color(R.gap), `${man(R.gap)} ${R.gap < 0 ? '적습니다' : '많습니다'} (${sg(R.yoy)})`), '.');
    el.append(v);
    const big = R.eff.filter((e) => (R.gap < 0 ? e.v < 0 : e.v > 0)).sort((a, b) => Math.abs(b.v) - Math.abs(a.v))[0], say = [];
    if (big && R.gap < 0) say.push(big.k === 'bk' ? '작년 대량 판매가 빠진 영향이 가장 큽니다.' : big.k === 're' ? '반품이 늘어난 영향이 가장 큽니다.' : `${big.n}${big.k === 'rc' ? '가' : '이'} 줄어든 영향이 가장 큽니다.`);
    if (R.good) say.push(R.good);
    if (P && P.net != null && !R.fresh) { const mine = R.adj ?? R.yoy, d = mine - P.net; say.push(Math.abs(d) < 0.05 ? `비슷한 매장(${P.label} ${P.n}곳, ${sg(P.net)})과 흐름이 같습니다.` : `${R.adj != null ? '대량 판매를 빼고 보면 ' : ''}비슷한 매장(${P.label} ${P.n}곳)은 ${sg(P.net)}, 이 매장은 ${sg(mine)}로 ${d >= 0 ? '이 매장이 더 좋습니다' : mine >= 0 ? '이 매장이 덜 늘었습니다' : '이 매장이 더 부진합니다'}.`); }
    if (say.length) el.append($('p', 'dx-say', say.join(' ')));
    R.notes.forEach((t) => { const n = $('p', 'dx-note'); n.append($('b', '', '참고 '), t); el.append(n); });

    el.append($('h4', '', '확인할 일'));
    if (R.todo.length) { const ol = $('ol', 'dx-todo'); R.todo.forEach((t) => { const li = $('li'), w = t.why.filter(Boolean).join(' '); li.append($('b', '', t.h)); if (w) li.append($('span', 'dx-why', w)); li.append($('span', '', t.act)); ol.append(li); }); el.append(ol); }
    else el.append($('p', 'dx-say', R.fresh ? '작년 자료가 쌓이면 줄어든 이유까지 찾아 드립니다.' : R.gap < 0 ? '한 가지로 짚을 만큼 크게 줄어든 항목은 없습니다.' : '크게 줄어든 항목이 없습니다. 지금처럼 유지해 주세요.'));

    if (R.eff.length) {
      el.append($('h4', '', R.gap < 0 ? '무엇 때문에 줄었나' : '무엇 때문에 늘었나'));
      const mx = d3.max(R.eff, (e) => Math.abs(e.v)) || 1, ul = $('ul', 'dx-eff');
      R.eff.forEach((e) => { const li = $('li'), n = $('div', 'dx-en'), bar = $('div', 'dx-bar'), f = $('i', e.v < 0 ? 'neg' : 'pos'); n.append($('b', '', e.n), $('span', '', e.t)); f.style.width = (Math.abs(e.v) / mx * 50).toFixed(1) + '%'; bar.append(f); li.append(n, bar, $('span', 'dx-ev ' + color(Math.round(e.v / 1e4)), sman(e.v))); ul.append(li); });
      el.append(ul, $('p', 'dx-cap', `모두 더하면 작년과의 차이 ${sman(R.gap)}이 됩니다.`));
    }

    el.append($('h4', '', '자세한 근거'));
    if (P) el.append(R.fresh ? fold('비슷한 매장과 비교', `한 건당 ${F.won(c.aov)}`, [table(['', '이 매장', `${P.label} ${P.n}곳`], [['한 건당 금액', F.won(c.aov), F.won(P.c.aov)], ['반품률', F.pct(c.rr), F.pct(P.c.rr)]])])
      : fold('비슷한 매장과 비교', `이 매장 ${sg(R.adj ?? R.yoy)} · 비슷한 매장 ${sg(P.net)}`, [table(['작년 대비', '이 매장', `${P.label} ${P.n}곳`], [['순매출', Y(R.adj ?? R.yoy), Y(P.net)], ['구매 건수', Y(R.rcY), Y(P.rc)], ['한 건당 금액', Y(R.aoY), Y(P.aov)]]), $('p', 'dx-cap', '같은 유통 형태에서 작년에도 영업한 매장을 모두 더해 비교했고, 대량 판매는 뺐습니다.')]));
    if (R.cats) {
      const dn = R.items.filter((i) => i.d < -5e5).slice(0, 3), upi = R.items.filter((i) => i.d > 5e5).slice(-3).reverse(), nm = (i) => i.n.replace('·', ' · ');
      el.append(fold('상품별 증감', R.cats.filter((q) => q.n !== '기타').map((q) => `${q.n} ${sman(q.d)}`).join(' · '), [table(['분류', '올해', '작년', '차이'], R.cats.filter((q) => q.c || q.l).map((q) => [q.n, F.won(q.c), F.won(q.l), G(q.d)])),
        dn.length || upi.length ? table(['어패럴 아이템', '올해', '작년', '차이'], dn.concat(upi).map((i) => [nm(i), F.won(i.c), F.won(i.l), G(i.d)])) : null,
        R.itemBulk ? $('p', 'dx-cap', '대량 판매가 들어 있는 값입니다.') : null,
        R.itemEst ? $('p', 'dx-cap', '작년 상품 자료가 달별로만 있어, 작년 값은 그 달 비중으로 어림한 값입니다.') : null]));
    }
    if (R.miss && R.miss.length) el.append(fold('판매가 없는 인기 상품', `${R.miss.length}개`, [table(['상품', '이 매장 재고', '비슷한 매장 평균'], R.miss.map((o) => [`${o.name} (${o.code})`, o.stock == null ? '자료 없음' : o.stock ? `${o.stock}개` : '없음', man(o.avg)])), $('p', 'dx-cap', '비슷한 매장에서 이번 달 가장 많이 팔린 20개 중 이 매장 판매가 없는 상품입니다. 재고는 마지막으로 올린 재고 자료 기준입니다.')]));
    if (R.mem && (R.mem.c || R.mem.l)) { const M = R.mem, N = (v) => Math.round(v).toLocaleString('ko-KR') + '건'; el.append(fold('회원 · 비회원', `회원 비중 ${F.pct(M.share)}${M.ls != null ? ` (작년 ${F.pct(M.ls)})` : ''}`, [M.ls != null ? table(['구매 건수', '올해', '작년', '증감'], [['회원', N(M.c), N(M.l), M.l ? Y(M.c / M.l - 1) : '—'], ['비회원', N(M.cn), N(M.ln), M.ln ? Y(M.cn / M.ln - 1) : '—']]) : table(['구매 건수', '올해'], [['회원', N(M.c)], ['비회원', N(M.cn)]]), $('p', 'dx-cap', `신규 가입 ${Math.round(M.joins)}명${M.jl != null && M.ls != null ? ` (작년 ${Math.round(M.jl)}명)` : ''}.${M.est ? ' 작년 건수는 그 달 회원 비중으로 어림한 값입니다.' : ''}`)])); }
    if (R.week && R.week.length === 2) el.append(fold('주중 · 주말', R.week.map((w) => `${w.n} ${sg(ratio(w.c, w.l))}`).join(' · '), [table(['하루 평균', '올해', '작년', '증감'], R.week.map((w) => [w.n, F.won(w.c), F.won(w.l), Y(ratio(w.c, w.l))]))]));
    el.append($('p', 'dx-cap', `${F.md(B.m + '-01')}부터 ${+B.last.slice(8)}일까지를 작년 같은 날짜와 비교했습니다. 숫자로 찾은 단서이니 이유는 매장에서 확인해 주세요.`));
    return el;
  }

  function render() {
    if (!dlg || !dlg.open) return;
    const body = dlg.querySelector('.dx-body'), S = source();
    if (S.error) return body.replaceChildren($('p', 'dx-say', '매출 자료를 불러오지 못했습니다. 잠시 뒤 다시 열어 주세요.'));
    if (S.wait) return body.replaceChildren($('p', 'dx-say', '자료를 불러오는 중입니다…'));
    const s = S.s, ms = months(s);
    if (!s.store_daily.length || !ms.length) return body.replaceChildren($('p', 'dx-say', '비교할 매출 자료가 없습니다.'));
    if (!ms.includes(mon)) mon = firstMonth(s, ms);
    const B = base(s, mon), { mgr = '', type = '' } = D.params();
    const ss = dlg.querySelector('#dx-store'), sm = dlg.querySelector('#dx-month');
    const live = Array.from(B.stores.values()).filter((x) => !x.closed && x.c.sales > 0), mine = live.filter((x) => (!mgr || x.mgr === mgr) && (!type || x.type === type));
    const list = mine.length ? mine : live; if (sel && !list.some((x) => x.code === sel) && live.some((x) => x.code === sel)) list.push(B.stores.get(sel));
    ss.replaceChildren(opt('', '매장을 고르세요'), ...TYPES.map((t) => { const g = $('optgroup'); g.label = TN[t] || t; g.append(...list.filter((x) => (TYPES.includes(x.type) ? x.type : '기타') === t).sort((a, b) => d3.ascending(a.store, b.store)).map((x) => opt(x.code, x.store))); return g; }).filter((g) => g.children.length));
    sm.replaceChildren(...ms.map((m) => opt(m, `${m.slice(0, 4)}년 ${F.monthName(m)}`))); ss.value = list.some((x) => x.code === sel) ? sel : ''; sm.value = mon;
    const R = ss.value ? diagnose(s, B, ss.value) : null;
    if (R) return body.replaceChildren(report(R));
    const usual = (rs) => d3.sum(rs, (r) => (BULK(r) ? 0 : +r.net)); // 대량 판매 때문에만 줄어든 매장이 앞에 오지 않게
    const top = list.map((x) => ({ code: x.code, store: x.store, c: usual(x.cr), l: usual(x.lr) })).filter((x) => x.l >= 1e7 * B.days / 31 && x.c < x.l).sort((a, b) => (a.c - a.l) - (b.c - b.l)).slice(0, 5), out = [];
    if (sel && !ss.value) out.push($('p', 'dx-say', '고른 매장은 이 달에 판매가 없습니다.'));
    if (top.length) { const ul = $('ul', 'dx-pick'); top.forEach((x) => { const li = $('li'), b = $('button'); b.type = 'button'; b.append($('b', '', x.store), $('span', 'fj-down', `${sman(x.c - x.l)} (${sg(x.c / x.l - 1)})`)); b.onclick = () => { sel = x.code; render(); ss.focus(); }; li.append(b); ul.append(li); }); out.push($('h4', '', `먼저 볼 매장${mgr ? ` · ${mgr}` : ''}`), $('p', 'dx-cap', `${F.monthName(B.m)}에 작년보다 줄어든 금액이 큰 순서입니다. 대량 판매는 뺐습니다.`), ul); }
    else out.push($('p', 'dx-say', '위에서 매장을 고르면 진단이 나옵니다.'));
    body.replaceChildren(...out);
  }

  function open(code, m) {
    back = document.activeElement; sel = code || ''; mon = m || ''; // 달을 정하지 않고 열면 늘 기본 달
    if (!dlg) {
      dlg = $('dialog', 'dx-dlg'); dlg.setAttribute('aria-labelledby', 'dx-h');
      const top = $('div', 'dx-top'), h = $('h3', '', '매장 진단'), x = $('button', 'dx-x', '닫기'), bar = $('div', 'dx-sel'), ss = $('select'), sm = $('select'); h.id = 'dx-h'; x.type = 'button'; ss.id = 'dx-store'; sm.id = 'dx-month'; ss.setAttribute('aria-label', '매장'); sm.setAttribute('aria-label', '달');
      x.onclick = () => dlg.close(); ss.onchange = () => { sel = ss.value; render(); dlg.scrollTop = 0; }; sm.onchange = () => { mon = sm.value; render(); };
      dlg.addEventListener('click', (e) => { if (e.target === dlg) { const r = dlg.getBoundingClientRect(); if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) dlg.close(); } });
      dlg.addEventListener('close', () => { if (back && back.isConnected) back.focus(); });
      top.append(h, x); bar.append(ss, sm); const head = $('div', 'dx-head'); head.append(top, bar); dlg.append(head, $('div', 'dx-body')); document.body.append(dlg);
    }
    dlg.showModal(); dlg.scrollTop = 0; render();
  }

  // 자료가 다 들어오거나 필터가 바뀌면 다시 그림 (닫혀 있으면 아무것도 읽지 않음)
  D.onData(() => { if (dlg && dlg.open) requestAnimationFrame(render); });

  // 단추: 맨 위 필터 옆 + 현장 점검·부진 매장 표의 매장 이름 아래
  const clear = document.getElementById('clear-filters');
  if (clear) { const b = $('button', 'fj-clear dx-btn', '매장 진단'); b.type = 'button'; b.id = 'dx-open'; b.setAttribute('aria-haspopup', 'dialog'); b.onclick = () => open(D.params().store, ''); clear.before(b); }
  const inRows = (id, month) => {
    const tb = document.querySelector(`#${id} tbody`); if (!tb) return;
    const put = () => tb.querySelectorAll('tr[data-key]').forEach((tr) => { const td = tr.children[2]; if (!td || td.querySelector('.dx-row')) return; const name = td.firstChild ? td.firstChild.textContent : '', b = $('button', 'dx-row', '진단'); b.type = 'button'; b.setAttribute('aria-label', `${name} 진단`); b.onclick = (e) => { e.stopPropagation(); open(tr.dataset.key, month()); }; td.append(b); });
    new MutationObserver(put).observe(tb, { childList: true }); put();
  };
  const curM = () => { const c = D.data('store_daily'); return c.status === 'ok' && c.data.length ? F.curMonthOf(c.data) : ''; };
  inRows('visit-table', curM);
  inRows('weak-table', () => { const h = D.data('hist_store_daily'), c = D.data('store_daily'); return h.status === 'ok' && c.status === 'ok' && c.data.length ? F.weakMonth(h.data, c.data) : ''; });
  window.FJDiag = { open, source, months, base, diagnose };

  const st = document.createElement('style');
  st.textContent = `.fj-clear.dx-btn{background:var(--color-fg);color:var(--color-bg);border-color:var(--color-fg);font-weight:600;white-space:nowrap}
.dx-row{display:block;appearance:none;font:inherit;font-size:13px;line-height:1;padding:7px 12px;margin-top:6px;border:1px solid var(--color-border-line);border-radius:8px;background:var(--color-bg);color:var(--color-fg);cursor:pointer}
.dx-row:hover{border-color:var(--color-fg-muted)}
.dx-row:focus-visible,.dx-dlg :is(button,select,summary):focus-visible{outline:2px solid var(--color-fg);outline-offset:2px}
.dx-dlg{width:min(640px,calc(100vw - 24px));max-height:calc(100dvh - 24px);box-sizing:border-box;padding:0;border:1px solid var(--color-border-line);border-radius:14px;background:var(--color-panel);color:var(--color-fg);word-break:keep-all;overflow-y:auto}
.dx-dlg::backdrop{background:rgba(0,0,0,.5)}
.dx-head{position:sticky;top:0;z-index:1;background:var(--color-panel);padding:16px 20px 12px;border-bottom:1px solid var(--color-border-line)}
.dx-top{display:flex;align-items:center;justify-content:space-between;margin-bottom:10px}
.dx-top h3{margin:0;font-size:18px;font-weight:600}
.dx-x{appearance:none;font:inherit;font-size:14px;padding:8px 14px;border:1px solid var(--color-border-line);border-radius:8px;background:transparent;color:var(--color-fg);cursor:pointer}
.dx-sel{display:flex;gap:8px}
.dx-sel select{font:inherit;font-size:16px;padding:9px 10px;border:1px solid var(--color-border-line);border-radius:10px;background:var(--color-bg);color:var(--color-fg);min-width:0}
.dx-sel #dx-store{flex:1 1 auto}.dx-sel #dx-month{flex:0 0 auto}
.dx-body{padding:16px 20px 20px}
.dx-body h4{margin:22px 0 8px;font-size:16px;font-weight:600}.dx-body>h4:first-child{margin-top:0}
.dx-v{margin:0;font-size:20px;line-height:1.45}.dx-v b{font-weight:600}
.dx-say{margin:8px 0 0;font-size:15px;line-height:1.55}
.dx-note{margin:10px 0 0;padding:10px 12px;border:1px solid var(--color-border-line);border-radius:10px;font-size:14px;line-height:1.5;color:var(--color-fg-muted)}.dx-note b{color:var(--color-fg);font-weight:600}
.dx-todo{list-style:none;counter-reset:dx;margin:0;padding:0;display:flex;flex-direction:column;gap:8px}
.dx-todo li{counter-increment:dx;position:relative;padding:12px 14px 12px 44px;border:1px solid var(--color-border-line);border-radius:12px;background:var(--color-bg);display:flex;flex-direction:column;gap:3px;line-height:1.5}
.dx-todo li::before{content:counter(dx);position:absolute;left:14px;top:13px;width:20px;height:20px;border-radius:50%;background:var(--color-fg);color:var(--color-bg);font-size:12px;font-weight:600;line-height:20px;text-align:center}
.dx-todo b{font-weight:600}.dx-why{color:var(--color-fg-muted);font-size:14px}
.dx-eff{list-style:none;margin:0;padding:0}
.dx-eff li{display:grid;grid-template-columns:minmax(0,1.5fr) minmax(70px,1fr) 92px;gap:12px;align-items:center;padding:9px 0;border-bottom:1px solid var(--color-border-line)}
.dx-en b{display:block;font-weight:600}.dx-en span{font-size:13px;color:var(--color-fg-muted);font-variant-numeric:tabular-nums}
.dx-bar{position:relative;height:12px}.dx-bar::before{content:"";position:absolute;left:50%;top:-4px;bottom:-4px;width:1px;background:var(--color-border-line)}
.dx-bar i{position:absolute;top:0;bottom:0;border-radius:3px}.dx-bar .neg{right:50%;background:var(--color-bad)}.dx-bar .pos{left:50%;background:var(--color-ok)}
.dx-ev{text-align:right;font-variant-numeric:tabular-nums;font-weight:600;white-space:nowrap}
.dx-cap{margin:8px 0 0;font-size:13px;line-height:1.5;color:var(--color-fg-muted)}
.dx-f{border-top:1px solid var(--color-border-line)}.dx-f:last-of-type{border-bottom:1px solid var(--color-border-line)}
.dx-f summary{list-style:none;cursor:pointer;display:flex;align-items:baseline;gap:4px 10px;padding:12px 0}
.dx-f summary::-webkit-details-marker{display:none}
.dx-f summary b{font-weight:600;flex:none}.dx-f summary span{flex:1;text-align:right;font-size:13px;color:var(--color-fg-muted);font-variant-numeric:tabular-nums}
.dx-f summary::after{content:"▾";opacity:.45;transition:transform .15s}.dx-f[open] summary::after{transform:rotate(180deg)}
.dx-f>div{padding:0 0 14px}
.dx-t{width:100%;border-collapse:collapse;font-size:14px}.dx-t+.dx-t{margin-top:14px}
.dx-t :is(th,td){padding:7px 0 7px 10px;text-align:left;border-bottom:1px solid var(--color-border-line);font-weight:400;vertical-align:top}.dx-t :is(th,td):first-child{padding-left:0}
.dx-t th{font-size:13px;color:var(--color-fg-muted)}.dx-t .n{text-align:right;font-variant-numeric:tabular-nums;white-space:nowrap}.dx-t td:first-child{overflow-wrap:anywhere}
.dx-pick{list-style:none;margin:10px 0 0;padding:0;display:flex;flex-direction:column;gap:8px}
.dx-pick button{appearance:none;width:100%;display:flex;flex-wrap:wrap;justify-content:space-between;gap:2px 12px;padding:13px 14px;font:inherit;text-align:left;border:1px solid var(--color-border-line);border-radius:12px;background:var(--color-bg);color:var(--color-fg);cursor:pointer}
.dx-pick button:hover{border-color:var(--color-fg-muted)}.dx-pick b{font-weight:600}.dx-pick span{font-variant-numeric:tabular-nums}
@media (max-width:640px){.dx-btn{flex:1 0 100%;padding:10px 12px}}
@media (max-width:480px){.dx-head{padding:14px 16px 10px}.dx-body{padding:14px 16px 18px}.dx-v{font-size:18px}.dx-f summary{flex-wrap:wrap;position:relative;padding-right:22px}.dx-f summary span{flex-basis:100%;text-align:left}.dx-f summary::after{position:absolute;right:0;top:12px}.dx-eff li{grid-template-columns:minmax(0,1fr) 60px 84px;gap:8px}.dx-t{font-size:13px}.dx-t :is(th,td){padding-left:6px}}`;
  document.head.append(st);
})();
