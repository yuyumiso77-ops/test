// 고객 마일리지 적립·사용 현황 (당월 매출 현황 > 고객)
// 자료: mileage_daily(매장·일자), mileage_customer(고객번호·매장, 이번 달만), mileage_alerts(이상 감지, 이번 달만), month_mileage(월·매장)
// 고객번호가 들어 있으므로 로그인한 대시보드에서만 씁니다. 매장 공유 링크에는 넣지 않습니다.
(() => {
  const D = window.dash, FJ = window.FJ, after = document.getElementById('members-section');
  if (!D || !FJ || !after) return;
  const $ = (t, c, x) => { const e = document.createElement(t); if (c) e.className = c; if (x != null) e.textContent = x; return e; };
  const sum = (v, k) => d3.sum(v, (r) => +r[k]);
  const won = (v) => Math.round(v).toLocaleString('ko-KR') + '원';
  const TN = { 가두점: '대리점' };
  const STEP = 20;
  let sort = 'used', query = '', shown = STEP;
  const openKinds = new Set();
  // 이상 감지 유형. 기준값은 aggregate.js의 MILE_RULE과 같아야 합니다.
  const KINDS = [
    { k: 'swap', title: '취소한 뒤 다른 고객번호로 다시 등록', by: (r) => r.earned + r.used,
      why: '한 고객의 구매를 취소하고, 30분 안에 같은 상품을 다른 고객번호로 다시 판 건입니다. 번호를 잘못 넣어 고친 것일 수도 있고, 마일리지를 다른 번호로 옮긴 것일 수도 있습니다.',
      cols: [['새 번호 적립', 'earned'], ['새 번호 사용', 'used'], ['구매금액', 'amount', 'mg-opt']] },
    { k: 'return', title: '반품했는데 마일리지가 덜 정리됨', by: (r) => r.earned + r.used,
      why: '적립이 일부만 취소됐거나, 고객이 쓴 마일리지를 돌려준 기록이 없는 반품입니다. 30분 안에 다시 산 교환과 지난달에 산 상품의 반품은 뺐습니다.',
      cols: [['덜 취소된 적립', 'earned'], ['안 돌려준 사용', 'used'], ['반품금액', 'amount', 'mg-opt']] },
    { k: 'many', title: '한 고객번호로 구매가 유난히 많음', by: (r) => r.receipts, person: true,
      why: '한 매장에서 한 달 5건 이상이거나 하루 3건 이상인 번호입니다. 단골일 수도 있고, 여러 사람의 구매를 한 번호로 모은 것일 수도 있습니다.',
      cols: [['구매', 'receipts', '', '건'], ['하루 최대', 'max_day', '', '건'], ['적립', 'earned'], ['사용', 'used', 'mg-opt'], ['구매금액', 'amount', 'mg-opt']] },
    { k: 'late', title: '비회원 구매를 며칠 뒤 회원 적립으로 바꿈', by: (r) => r.earned + r.used,
      why: '번호 없이 판 상품을 다른 날 취소하고, 회원번호로 다시 등록한 건입니다. 실제 구매한 고객의 번호인지 확인해 보세요.',
      cols: [['적립', 'earned'], ['사용', 'used'], ['구매금액', 'amount', 'mg-opt']] },
    { k: 'big', title: '한 번에 30만원 이상 사용', by: (r) => r.used,
      why: '한 구매에서 마일리지를 30만원 이상 쓴 건입니다. 본인 확인을 했는지 매장에 물어보세요.',
      cols: [['사용', 'used'], ['구매금액', 'amount'], ['적립', 'earned', 'mg-opt']] },
    { k: 'error', title: '금액이 맞지 않음', by: (r) => r.used + r.earned,
      why: '구매금액보다 많이 썼거나, 구매금액의 20%를 넘게 쌓인 건입니다. 입력 오류일 수 있습니다.',
      cols: [['사용', 'used'], ['적립', 'earned'], ['구매금액', 'amount']] },
  ];

  const sec = $('section', 'fj-section'); sec.id = 'mileage-section';
  sec.innerHTML = `
    <div class="fj-sec-title"><h2>고객 마일리지 적립·사용</h2><span class="fj-label">정상 판매에서만 쌓이고 쓸 수 있습니다. 아울렛은 마일리지가 없습니다. 반품으로 취소된 금액은 뺐습니다.</span></div>
    <p class="mg-msg" data-draw="mg-msg"></p>
    <div data-draw="mg-body"></div>`;
  after.after(sec);

  const st = document.createElement('style');
  st.textContent = `.mg-msg{margin:0;font-size:18px;line-height:1.5;word-break:keep-all;font-weight:var(--cds-font-weight-medium)}
.mg-msg small{display:block;font-size:14px;font-weight:400;color:var(--color-fg-muted)}
#mileage-section>[data-draw="mg-body"]{display:flex;flex-direction:column;gap:22px;min-width:0}
.mg-h{margin:0 0 6px;font-size:16px;font-weight:var(--cds-font-weight-medium)}
.mg-h+.fj-label{display:block;margin:-4px 0 8px;word-break:keep-all}
.mg-bar{display:flex;flex-wrap:wrap;gap:8px;margin-bottom:8px}
.mg-bar input,.mg-bar select{font:inherit;font-size:14px;padding:7px 10px;border:1px solid var(--color-border-line);border-radius:8px;background:var(--color-bg);color:var(--color-fg);min-width:0}
.mg-bar input{flex:1 1 180px;max-width:280px}
.mg-more{align-self:flex-start;margin-top:10px}
.mg-al{border:1px solid var(--color-border-line);border-radius:12px;background:var(--color-panel);margin-top:8px;overflow:hidden}
.mg-al>summary{list-style:none;cursor:pointer;display:flex;align-items:center;gap:10px;padding:13px 16px;word-break:keep-all}
.mg-al>summary::-webkit-details-marker{display:none}
.mg-al>summary:focus-visible{outline:2px solid var(--color-fg);outline-offset:-2px;border-radius:12px}
.mg-al>summary b{font-weight:var(--cds-font-weight-medium);flex:1 1 auto;min-width:0}
.mg-al>summary span{font-variant-numeric:tabular-nums;white-space:nowrap;text-align:right}
.mg-al>summary::after{content:"▾";opacity:.45;transition:transform .15s}
.mg-al[open]>summary::after{transform:rotate(180deg)}
.mg-al>div{padding:0 16px 14px}
.mg-top{margin:0;font-size:14px;word-break:keep-all}
.mg-al p{margin:0 0 8px;word-break:keep-all}
#mileage-section .mg-al :is(th,td){background:var(--color-panel)}
.mg-al td small{display:block;color:var(--color-fg-muted);font-size:12px;font-variant-numeric:tabular-nums}
.mg-al td:first-child{white-space:normal;word-break:keep-all}
.mg-id{font-variant-numeric:tabular-nums}
@media (max-width:560px){.mg-opt{display:none}#mileage-section .fj-table td,#mileage-section .fj-table th{padding-left:6px;padding-right:6px}#mileage-section .mg-st td:first-child{white-space:normal;word-break:keep-all}}`;
  document.head.append(st);

  // 유통 형태·매장 필터를 적용한 이번 달 합계
  D.calc('mileage', {
    inputs: ['mileage_daily', 'mileage_customer', 'member_daily', 'store_daily'],
    title: '고객 마일리지', description: '선택한 유통 형태·매장의 마일리지 적립·사용 합계, 주별·매장별 합계, 고객번호별 합계',
    fn: (md, mc, mem, sd) => {
      const codes = FJ.pick(sd, D.params()), rows = md.filter((r) => codes.has(r.store_code)), cust = mc.filter((r) => codes.has(r.store_code));
      const name = new Map(sd.map((r) => [r.store_code, r])), active = new Set(rows.map((r) => r.store_code));
      const earned = sum(rows, 'earned'), used = sum(rows, 'used');
      // 객단가 비교: 마일리지가 있는 매장의 회원 영수증만
      const ms = mem.filter((r) => active.has(r.store_code)), ur = sum(rows, 'use_receipts'), us = sum(rows, 'use_sales');
      const nr = sum(ms, 'member_receipts') - ur, ns = sum(ms, 'member_sales') - us;
      const people = Array.from(d3.group(cust, (r) => r.cust), ([id, v]) => {
        const top = v.reduce((a, b) => (+b.net > +a.net ? b : a));
        return { id, store: (name.get(top.store_code) || {}).store || top.store_code, stores: v.length, receipts: sum(v, 'receipts'), net: sum(v, 'net'), earned: sum(v, 'earned'), used: sum(v, 'used'), last: d3.max(v, (r) => r.last_date) };
      });
      const netBy = d3.rollup(sd.filter((r) => active.has(r.store_code)), (v) => sum(v, 'net'), (r) => r.store_code);
      const cu = d3.rollup(cust.filter((r) => +r.used > 0), (v) => new Set(v.map((r) => r.cust)).size, (r) => r.store_code);
      const stores = Array.from(d3.group(rows, (r) => r.store_code), ([code, v]) => ({ code, store: (name.get(code) || {}).store || code, type: (name.get(code) || {}).type || '기타', earned: sum(v, 'earned'), used: sum(v, 'used'), net: netBy.get(code) || 0, users: cu.get(code) || 0 }))
        .sort((a, b) => d3.descending(a.used, b.used));
      const weeks = Array.from(d3.group(rows, (r) => FJ.weekStart(r.date)), ([w, v]) => ({ w, a: sum(v, 'earned'), b: sum(v, 'used') })).sort((a, b) => d3.ascending(a.w, b.w));
      const all = sd.map((r) => r.date).sort();
      weeks.forEach((r) => { const e = FJ.shiftDays(r.w, 6), f = r.w < all[0] ? all[0] : r.w, l = e > all[all.length - 1] ? all[all.length - 1] : e; r.label = `${+f.slice(5, 7)}/${+f.slice(8)}~${+l.slice(8)}`; });
      return [{ has: md.length > 0, any: rows.length > 0, month: all.length ? all[0].slice(0, 7) : '', earned, used, event: sum(rows, 'event_earned'), rate: earned > 0 ? used / earned : null,
        net: d3.sum(netBy.values()), earners: people.filter((p) => p.earned > 0).length, users: people.filter((p) => p.used > 0).length, ur,
        aov: ur ? us / ur : null, naov: nr > 0 ? ns / nr : null, people, stores, weeks }];
    },
  });

  D.calc('mileage_month', {
    inputs: ['month_mileage', 'mileage', 'hist_store_daily', 'store_daily'],
    title: '월별 마일리지', description: '월별 적립·사용 마일리지 합계 (최근 13개월)',
    fn: (mm, cur, hist, sd) => {
      const p = D.params(), c = cur[0], codes = FJ.pick(sd.concat(hist), p);
      const rows = mm.filter((r) => r.month !== c.month && (!p.type || r.type === p.type) && (!p.store || codes.has(r.store_code)));
      const out = Array.from(d3.group(rows, (r) => r.month), ([m, v]) => ({ m, a: sum(v, 'earned'), b: sum(v, 'used') }));
      if (c.any) out.push({ m: c.month, a: c.earned, b: c.used });
      return out.sort((a, b) => d3.ascending(a.m, b.m)).slice(-13).map((r, i, l) => ({ ...r, label: (i === 0 || r.m.slice(5) === '01' ? r.m.slice(2, 4) + '년 ' : '') + +r.m.slice(5) + '월' }));
    },
  });

  D.calc('mileage_alert', {
    inputs: ['mileage_alerts', 'store_daily'],
    title: '마일리지 확인이 필요한 건', description: '선택한 유통 형태·매장에서 번호를 바꾼 재등록, 반품 정리 누락, 구매가 많은 고객번호, 큰 금액 사용, 금액 오류',
    fn: (al, sd) => {
      const codes = FJ.pick(sd, D.params()), name = new Map(sd.map((r) => [r.store_code, r.store]));
      return al.filter((r) => codes.has(r.store_code)).map((r) => ({ ...r, store: name.get(r.store_code) || r.store_code, amount: +r.amount, earned: +r.earned, used: +r.used, receipts: +r.receipts, max_day: +r.max_day }));
    },
  });

  // 확인이 필요한 건: 유형마다 접어 두고, 누르면 매장·고객번호가 나옵니다
  function alertBlock() {
    const d = D.data('mileage_alert');
    if (d.status !== 'ok') return null;
    const b = block('부정 적립·사용 점검', d.data.length ? '평소와 다른 건만 골랐습니다. 부정이라는 뜻은 아니니 매장에 먼저 확인해 보세요.' : '');
    if (!d.data.length) { b.append($('p', 'fj-note', '평소와 다른 건이 없습니다.')); return b; }
    const many = d3.rollups(d.data, (v) => v.length, (r) => r.store).filter((r) => r[1] >= 3).sort((x, y) => d3.descending(x[1], y[1]));
    if (many.length > 1) b.append($('p', 'mg-top', '확인할 건이 많은 매장: ' + many.slice(0, 5).map(([n, c]) => `${n} ${c}건`).join(', ') + (many.length > 5 ? ` 외 ${many.length - 5}곳` : '')));
    KINDS.forEach((K) => {
      const rows = d.data.filter((r) => r.kind === K.k).sort((x, y) => d3.descending(K.by(x), K.by(y)));
      if (!rows.length) return;
      const x = $('details', 'mg-al'), s = $('summary'), body = $('div'), [w, t] = table(), tb = $('tbody');
      s.append($('b', '', K.title), $('span', '', rows.length + (K.person ? '명' : '건')));
      t.append(head([['매장 · 고객번호'], ...K.cols.map(([n, , c]) => [n, 'n ' + (c || '')])]));
      rows.forEach((r) => {
        const tr = $('tr'), c = $('td', '', r.store);
        const md = FJ.md(r.date), ref = r.ref_date && r.ref_date !== r.date ? ` (${FJ.md(r.ref_date)} 구매)` : '';
        c.append($('small', '', K.k === 'swap' ? `${r.other} → ${r.cust}` : r.cust));
        if (!K.person) c.append($('small', '', md + (K.k === 'return' ? ' 반품' : K.k === 'swap' || K.k === 'late' ? ' 다시 등록' : '') + ref));
        tr.append(c, ...K.cols.map(([, k, cls, unit]) => FJ.td(unit ? r[k] + unit : r[k] ? won(r[k]) : '—', 'n ' + (cls || ''))));
        tb.append(tr);
      });
      t.append(tb); body.append($('p', 'fj-note', K.why), w); x.append(s, body);
      x.open = openKinds.has(K.k); x.addEventListener('toggle', () => openKinds[x.open ? 'add' : 'delete'](K.k));
      b.append(x);
    });
    return b;
  }

  // 적립·사용 나란한 막대 + 막대 위 금액
  function pairs(el, rows, aria) {
    const W = el.clientWidth || 340, step = W / rows.length, big = step >= 104, sub = !big && step >= 62; // big: 막대 위 금액, sub: 좁은 화면은 아래 두 줄
    const H = sub ? 236 : 210, m = { t: 20, b: sub ? 54 : 24 };
    const svg = d3.select(el).append('svg').attr('width', '100%').attr('height', H).attr('viewBox', `0 0 ${W} ${H}`).attr('role', 'img').attr('aria-label', aria);
    const y = d3.scaleLinear().domain([0, d3.max(rows, (r) => Math.max(r.a, r.b)) || 1]).range([H - m.b, m.t]);
    const x = d3.scaleBand().domain(rows.map((r, i) => i)).range([0, W]).paddingInner(0.1).paddingOuter(0.05);
    const bw = Math.min(50, x.bandwidth() / 2 - (big ? 1 : 5));
    rows.forEach((r, i) => {
      const cx = x(i) + x.bandwidth() / 2;
      [[r.a, cx - bw - 1, 0, '적립'], [r.b, cx + 1, 1, '사용']].forEach(([v, px, c, n]) => {
        const h = Math.max(0, y(0) - y(Math.max(0, v)));
        svg.append('rect').attr('x', px).attr('width', bw).attr('y', y(0) - h).attr('height', h).attr('rx', Math.min(3, bw / 4)).style('fill', D.colors[c]).append('title').text(`${r.label} ${n} ${won(v)}`);
        if (big) svg.append('text').attr('class', 'fj-axis').attr('x', px + bw / 2).attr('y', y(0) - h - 5).attr('text-anchor', 'middle').text(FJ.wonShort(v));
      });
      [r.label, ...(sub ? ['적립 ' + FJ.wonShort(r.a), '사용 ' + FJ.wonShort(r.b)] : [])].forEach((t, k) => svg.append('text').attr('class', 'fj-axis').attr('x', cx).attr('y', H - m.b + 18 + k * 15)
        .attr('text-anchor', 'middle').style('font-size', sub ? '11px' : null).style('font-weight', k || !sub ? null : 600).text(t));
    });
    svg.append('line').attr('class', 'fj-base').attr('x1', 0).attr('x2', W).attr('y1', y(0)).attr('y2', y(0));
  }
  const legend = () => { const l = $('div', 'fj-legend'); ['적립', '사용'].forEach((n, i) => { const s = $('span'), sw = $('i', 'fj-sw'); sw.style.background = D.colors[i]; s.append(sw, document.createTextNode(n)); l.append(s); }); return l; };
  const card = (label, big, ...sub) => { const c = $('div', 'fj-card'); c.append($('span', 'fj-label', label), $('span', 'fj-big', big)); sub.filter(Boolean).forEach((s) => c.append($('span', 'fj-sub', s))); return c; };
  const head = (cols) => { const h = $('thead'), tr = $('tr'); cols.forEach(([n, c]) => tr.append($('th', c, n))); h.append(tr); return h; };
  const table = (cls) => { const w = $('div', 'fj-tablewrap' + (cls || '')), t = $('table', 'fj-table'); w.append(t); return [w, t]; };
  const block = (title, note) => { const b = $('div'); b.append($('h3', 'mg-h', title)); if (note) b.append($('span', 'fj-label', note)); return b; };

  D.draw('mg-msg', (el) => {
    const d = D.data('mileage');
    if (d.status !== 'ok') { el.textContent = d.status === 'error' ? '마일리지 자료를 불러오지 못했습니다.' : '불러오는 중…'; return; }
    const v = d.data[0];
    if (!v.has) return el.replaceChildren('아직 마일리지 자료가 없습니다.', $('small', '', '자료 올리기에서 판매정보현황 엑셀을 다시 올리면 바로 나옵니다.'));
    if (!v.any) return el.replaceChildren('이 조건에는 적립하거나 사용한 마일리지가 없습니다.');
    const g = v.used - v.earned, m = +v.month.slice(5) + '월';
    el.replaceChildren(`${m}에 ${FJ.won(v.earned)} 쌓이고 ${FJ.won(v.used)} 썼습니다. ` + (Math.abs(g) < Math.max(v.earned, v.used) * 0.03 ? '쌓은 만큼 쓰고 있습니다.' : g > 0 ? `쓴 금액이 ${FJ.won(g)} 더 많습니다.` : `쌓인 금액이 ${FJ.won(-g)} 더 많습니다.`));
    if (v.event > 0) el.append($('small', '', `적립액의 ${Math.round(v.event / v.earned * 100)}%(${FJ.won(v.event)})는 마일리지 추가 적립 행사 상품에서 나왔습니다.`));
  });

  D.draw('mg-body', (el) => {
    const d = D.data('mileage');
    if (d.status !== 'ok' || !d.data[0].any) return el.replaceChildren();
    const v = d.data[0], keep = document.activeElement && document.activeElement.id === 'mg-q';
    el.replaceChildren();
    const k = $('div', 'fj-kpis');
    k.append(card('적립', FJ.won(v.earned), `적립 고객 ${FJ.int(v.earners)}명`),
      card('사용', FJ.won(v.used), `적립 대비 ${FJ.pct(v.rate)} · 순매출의 ${FJ.pct(v.net > 0 ? v.used / v.net : null)}`),
      card('마일리지 쓴 고객', FJ.int(v.users) + '명', `한 명당 ${v.users ? FJ.won(v.used / v.users) : '—'} · 구매 ${FJ.int(v.ur)}건`),
      card('쓴 구매의 객단가', FJ.won(v.aov), `안 쓴 회원 구매 ${FJ.won(v.naov)}`));
    el.append(k);
    const al = alertBlock(); if (al) el.append(al);

    const g = $('div', 'fj-grid2'), wb = block('주별 적립·사용'), mb = block('월별 적립·사용'), wc = $('div', 'fj-chart short'), mc = $('div', 'fj-chart short');
    wb.append(legend(), wc); g.append(wb, mb); el.append(g);
    pairs(wc, v.weeks, '주별 마일리지 적립·사용 막대 차트');
    const md = D.data('mileage_month');
    if (md.status === 'ok' && md.data.length > 1) { mb.append(legend(), mc); pairs(mc, md.data, '월별 마일리지 적립·사용 막대 차트'); }
    else mb.append($('p', 'fj-empty', md.status === 'loading' ? '불러오는 중…' : '아직 이번 달 자료만 있습니다. 자료 올리기의 "지난달 마일리지 채우기"에 지난 판매 엑셀을 올리면 비교할 수 있습니다.'));

    if (v.stores.length > 1) {
      const b = block('매장별', '많이 쓴 순서입니다. 적립 대비가 100%를 넘으면 이번 달에 쌓인 것보다 더 많이 쓴 매장입니다.'), [w, t] = table(' tall'); t.classList.add('mg-st');
      t.append(head([['매장'], ['유통', 'mg-opt'], ['적립', 'n'], ['사용', 'n'], ['적립 대비', 'n'], ['순매출의', 'n mg-opt'], ['쓴 고객', 'n mg-opt']]));
      const tb = $('tbody');
      v.stores.forEach((r) => { const tr = $('tr'); tr.dataset.key = r.code;
        tr.append(FJ.td(r.store), FJ.td(TN[r.type] || r.type, 'm mg-opt'), FJ.td(FJ.won(r.earned), 'n'), FJ.td(FJ.won(r.used), 'n'), FJ.td(r.earned > 0 ? FJ.pct(r.used / r.earned) : '—', 'n'), FJ.td(r.net > 0 ? FJ.pct(r.used / r.net) : '—', 'n mg-opt'), FJ.td(FJ.int(r.users) + '명', 'n mg-opt')); tb.append(tr); });
      t.append(tb); b.append(w); el.append(b);
    }

    const b = block('고객번호별 적립·사용', '이번 달에 마일리지를 쌓거나 쓴 고객입니다. 남은 잔액은 판매 자료에 없어 나오지 않습니다.');
    const bar = $('div', 'mg-bar'), q = $('input'), s = $('select');
    q.id = 'mg-q'; q.type = 'search'; q.placeholder = '고객번호 검색'; q.value = query; q.setAttribute('aria-label', '고객번호 검색'); q.autocomplete = 'off';
    s.setAttribute('aria-label', '정렬'); [['used', '많이 쓴 순'], ['earned', '많이 쌓은 순'], ['net', '구매금액 많은 순'], ['last', '최근 구매 순']].forEach(([val, n]) => { const o = $('option', '', n); o.value = val; o.selected = val === sort; s.append(o); });
    bar.append(q, s); b.append(bar);
    const [w, t] = table(), tb = $('tbody'), more = $('button', 'fj-clear mg-more'), cnt = $('p', 'fj-note'); more.type = 'button';
    t.append(head([['고객번호'], ['적립', 'n'], ['사용', 'n'], ['구매금액', 'n mg-opt'], ['구매', 'n mg-opt'], ['최근 구매', 'mg-opt'], ['주 구매 매장', 'mg-opt']]), tb);
    const list = () => {
      const f = query.trim().toUpperCase(), rows = v.people.filter((p) => !f || p.id.includes(f)).sort((x, y) => d3.descending(x[sort], y[sort]) || d3.ascending(x.id, y.id));
      tb.replaceChildren(...rows.slice(0, shown).map((p) => { const tr = $('tr');
        tr.append(FJ.td(p.id, 'mg-id'), FJ.td(won(p.earned), 'n'), FJ.td(won(p.used), 'n'), FJ.td(FJ.won(p.net), 'n mg-opt'), FJ.td(p.receipts + '건', 'n mg-opt'), FJ.td(p.last ? FJ.md(p.last) : '반품만', 'm mg-opt'), FJ.td(p.store + (p.stores > 1 ? ` 외 ${p.stores - 1}곳` : ''), 'm mg-opt')); return tr; }));
      if (!rows.length) FJ.rowsMsg(tb, 7, '이 번호로 찾은 고객이 없습니다.');
      cnt.textContent = `고객 ${rows.length.toLocaleString('ko-KR')}명 중 ${Math.min(shown, rows.length).toLocaleString('ko-KR')}명`;
      more.hidden = rows.length <= shown; more.textContent = `${Math.min(50, rows.length - shown)}명 더 보기`;
    };
    q.oninput = () => { query = q.value; shown = STEP; list(); };
    s.onchange = () => { sort = s.value; shown = STEP; list(); };
    more.onclick = () => { shown += 50; list(); };
    b.append(cnt, w, more); el.append(b); list();
    if (keep) { q.focus(); q.setSelectionRange(q.value.length, q.value.length); }
  });
  D.draw();
})();
