// 차트로 보기 (당월 매출 현황 맨 위 묶음): 게이지 · 워터폴 · 도넛 · 퍼널 · 누적 막대 · 히트맵, 그리고 KPI 카드의 스파크라인
// 모두 위 필터(유통 형태·담당자·매장)를 따릅니다. 유통 형태나 매장을 고르면 구성은 상품 카테고리로 바뀝니다.
// now.js보다 먼저 실행되어야 합니다(섹션 #viz-sec를 묶음에 넣음).
(() => {
  const D = window.dash, FJ = window.FJ, tab = document.getElementById('tab-now'); if (!D || !FJ || !tab) return;
  const $ = (t, c, x) => { const e = document.createElement(t); if (c) e.className = c; if (x != null) e.textContent = x; return e; };
  const sum = (v, k) => d3.sum(v, (r) => +r[k]), won = FJ.won, GRAY = 'var(--cds-chart-muted)';
  const CH = ['백화점', '아울렛', '대리점', '기타'], CATS = FJ.CAT_ORDER, chOf = (r) => { const g = FJ.groupOf(r); return g === '가두점' ? '대리점' : g; };
  const color = (k) => { const i = CH.includes(k) ? CH.indexOf(k) : CATS.indexOf(k); return i >= 0 && i < 3 && k !== '기타' ? D.colors[i] : GRAY; }; // 이름마다 색 고정
  const byCat = (p) => !!(p.type || p.store), lyMonth = (m) => (+m.slice(0, 4) - 1) + m.slice(4);
  const label = (m) => `${m.slice(2, 4)}년 ${+m.slice(5)}월`;
  const back = (m, n) => d3.range(n).reduce((a) => FJ.prevMonth(a), m);
  const steps = (a, parts, b, end) => [{ name: '작년', total: true, from: 0, to: a }, ...parts.map(([name, v], i) => { const from = a + d3.sum(parts.slice(0, i), (r) => r[1]); return { name, from, to: from + v, diff: v }; }), { name: end, total: true, from: 0, to: b }]; // 워터폴 칸
  const typeOf = (...lists) => { const m = new Map(); lists.forEach((l) => l.forEach((r) => m.set(r.store_code, r))); return (code, ch) => m.get(code) || { store_code: code, store: code, type: ch === '대리점' ? '가두점' : ch }; };
  const until = (cur) => { const dc = FJ.dayCut(cur, FJ.curMonthOf(cur)); return (r) => r.date.slice(8) <= dc; };

  // ── 자료 ──
  D.calc('viz_days', {
    inputs: ['hist_store_daily', 'store_daily', 'ly_store_daily'],
    title: '최근 30일 지표', description: '스파크라인: 마지막 판매일까지 30일의 날짜별 순매출·객단가·수량·할인율·반품률·확정금액',
    fn: (hist, cur, ly) => {
      if (!cur.length) return [];
      const p = D.params(), last = d3.max(cur, (r) => r.date), from = FJ.shiftDays(last, -29), all = FJ.allDaily(hist, cur), hm = d3.min(all, (r) => r.date);
      const by = d3.group(all.concat(ly.filter((r) => r.date < hm)).filter((r) => r.date >= from && r.date <= last && FJ.mf(r, p)), (r) => r.date);
      return d3.range(30).map((i) => { const date = FJ.shiftDays(from, i), v = by.get(date); if (!v) return { date };
        const s = (k) => sum(v, k), rc = s('receipts'), sales = s('sales'), tag = s('tag'), qty = d3.sum(v, (r) => (Math.abs(+r.qty) > 1e5 ? 0 : +r.qty));
        return { date, net: s('net'), aov: rc ? sales / rc : null, qty, discount: tag > 0 ? 1 - s('net') / tag : null, returns: sales ? s('returns') / sales : null, confirmed: s('confirmed') }; });
    },
  });
  D.calc('viz_gauge', {
    inputs: ['target_progress', 'yoy', 'forecast', 'kpi'],
    title: '이번 달 달성률', description: '이번 달 순매출 ÷ 월 목표. 목표가 없는 달은 작년 같은 달 순매출과 비교',
    fn: (tp, yoy, fc, kpi) => {
      const t = tp[0], y = yoy[0], f = fc[0], k = kpi[0]; if (!k) return [];
      const base = t ? t.target : y && y.ly_month; if (!(base > 0)) return [];
      const last = k.last, dim = FJ.monthDays(last.slice(0, 7)).length;
      return [{ target: !!t, base, net: k.net, rate: k.net / base, proj: f && !D.asOf ? f.projected / base : null, projNet: f ? f.projected : null, day: +last.slice(8), dim }];
    },
  });
  D.calc('viz_bridge', {
    inputs: ['hist_store_daily', 'store_daily', 'ly_store_daily'],
    title: '작년 → 올해 순매출', description: '이번 달을 작년 같은 날짜까지와 비교한 증감을 유통 형태(유통 형태를 고르면 유통사, 매장을 고르면 구매 건수·객단가·반품)로 나눈 것',
    fn: (hist, cur, ly) => {
      if (!cur.length) return [];
      const p = D.params(), m = FJ.curMonthOf(cur), ok = until(cur), a = ly.filter((r) => r.date.startsWith(lyMonth(m)) && ok(r) && FJ.mf(r, p)), b = cur.filter((r) => FJ.mf(r, p));
      const na = sum(a, 'net'), nb = sum(b, 'net'); if (!a.length || !b.length) return [];
      let parts;
      if (p.store) {
        const q = (v) => { const rc = sum(v, 'receipts'), s = sum(v, 'sales'); return { rc, aov: rc ? s / rc : 0, ret: sum(v, 'returns') }; }, x = q(a), y = q(b);
        parts = [['구매 건수', (y.rc - x.rc) * x.aov], ['객단가', y.rc * (y.aov - x.aov)], ['반품', x.ret - y.ret]];
        const rest = nb - na - d3.sum(parts, (r) => r[1]); if (Math.abs(rest) >= 1e4) parts.push(['그 밖', rest]);
      } else {
        const key = p.type ? (r) => FJ.groupName(r) : chOf, g = (v) => d3.rollup(v, (q) => sum(q, 'net'), key), x = g(a), y = g(b);
        parts = [...new Set([...x.keys(), ...y.keys()])].map((k) => [k === '가두점' ? '대리점' : k, (y.get(k) || 0) - (x.get(k) || 0)]);
        parts.sort((u, v) => Math.abs(v[1]) - Math.abs(u[1]));
        if (parts.length > 5) parts = parts.slice(0, 4).concat([['그 밖', d3.sum(parts.slice(4), (r) => r[1])]]);
      }
      return steps(na, parts, nb, '올해');
    },
  });
  D.calc('viz_mix', {
    inputs: ['store_daily', 'gender_item_daily'],
    title: '이번 달 순매출 구성', description: '유통 형태별 순매출(유통 형태나 매장을 고르면 상품 카테고리별)',
    fn: (cur, gid) => {
      const p = D.params(), cat = byCat(p), codes = FJ.pick(cur, p);
      const g = cat ? d3.rollup(gid.filter((r) => codes.has(r.store_code)), (v) => sum(v, 'net'), (r) => FJ.cat(r.line)) : d3.rollup(cur, (v) => sum(v, 'net'), chOf);
      return (cat ? CATS : CH).map((k) => ({ key: k, net: g.get(k) || 0 })).filter((r) => r.net > 0);
    },
  });
  D.calc('viz_funnel', {
    inputs: ['member_daily', 'store_daily'],
    title: '구매 → 회원 → 신규 가입', description: '이번 달 전체 구매 건수, 그중 회원 구매 건수, 그중 새로 가입한 회원 수',
    fn: (md, cur) => { const codes = FJ.pick(cur, D.params()), v = md.filter((r) => codes.has(r.store_code)), a = sum(v, 'member_receipts'), b = sum(v, 'nonmember_receipts');
      return a + b > 0 ? [{ name: '전체 구매', n: a + b, unit: '건' }, { name: '회원 구매', n: a, unit: '건' }, { name: '신규 가입', n: sum(v, 'new_members'), unit: '명' }] : []; },
  });
  D.calc('viz_stack', {
    inputs: ['hist_store_daily', 'store_daily', 'ly_store_daily', 'month_item', 'ly_month_item', 'gender_item_daily'],
    title: '최근 12개월 순매출 구성', description: '이번 달까지 12개월의 월별 순매출을 유통 형태(유통 형태나 매장을 고르면 상품 카테고리)로 쌓은 것',
    fn: (hist, cur, ly, mi, lyMi, gid) => {
      if (!cur.length) return [];
      const p = D.params(), cm = FJ.curMonthOf(cur), from = back(cm, 11), cat = byCat(p), f = (r) => FJ.mf(r, p), codes = FJ.pick(cur, p);
      const join = (now, a, b, mo) => { const have = new Set(a.map(mo)); have.add(cm); return now.concat(a.filter((r) => mo(r) !== cm), b.filter((r) => !have.has(mo(r)))); };
      const rows = cat ? join(gid.filter((r) => codes.has(r.store_code)).map((r) => ({ ...r, month: cm })), mi, lyMi, (r) => r.month).filter((r) => r.month === cm || f(r)) : join(cur, hist, ly, (r) => r.date.slice(0, 7));
      const g = d3.rollup(rows.filter((r) => { const m = r.month || r.date.slice(0, 7); return m >= from && m <= cm; }), (v) => sum(v, 'net'), (r) => r.month || r.date.slice(0, 7), cat ? (r) => FJ.cat(r.line) : chOf);
      return d3.range(12).map((i) => back(cm, 11 - i)).filter((m) => g.has(m)).map((m) => ({ month: m, partial: m === cm && FJ.dayCut(cur, cm) !== '31', v: (cat ? CATS : CH).map((k) => ({ key: k, net: Math.max(0, g.get(m).get(k) || 0) })), net: d3.sum(g.get(m).values()) }));
    },
  });
  D.calc('viz_heat', {
    inputs: ['hist_store_daily', 'store_daily', 'ly_store_daily'],
    title: '월 × 요일 하루 평균 순매출', description: '다 끝난 최근 12개월의 요일별 하루 평균 순매출',
    fn: (hist, cur, ly) => {
      if (!cur.length) return [];
      const p = D.params(), cm = FJ.curMonthOf(cur), end = FJ.dayCut(cur, cm) === '31' ? cm : FJ.prevMonth(cm), from = back(end, 11), all = FJ.allDaily(hist, cur), have = new Set(all.map((r) => r.date.slice(0, 7)));
      const rows = all.concat(ly.filter((r) => !have.has(r.date.slice(0, 7)))).filter((r) => { const m = r.date.slice(0, 7); return m >= from && m <= end && FJ.mf(r, p); }), dow = (d) => new Date(d + 'T00:00:00Z').getUTCDay();
      const g = d3.rollup(rows, (v) => sum(v, 'net'), (r) => r.date.slice(0, 7), (r) => dow(r.date));
      return Array.from(g.keys()).sort().flatMap((m) => { const n = d3.rollup(FJ.monthDays(m), (v) => v.length, dow); return d3.range(7).map((k) => ({ month: m, dow: k, avg: (g.get(m).get(k) || 0) / n.get(k) })); });
    },
  });

  // ── 화면 틀 ──
  const sec = $('section', 'fj-section'); sec.id = 'viz-sec';
  const grid = $('div', 'viz-grid'); sec.append(grid);
  const tile = (name, title, src, wide, into) => { const c = $('div', 'fj-rcard viz-t' + (wide ? ' wide' : '')); c.id = name; const n = $('span', 'fj-label'), b = $('div', 'viz-b'); n.dataset.note = ''; b.dataset.draw = name; b.dataset.source = src; c.append($('h3', '', title), n, b); (into || grid).append(c); };
  tile('viz-gauge', '이번 달 달성률', 'viz_gauge');
  tile('viz-bridge', '작년에서 올해까지', 'viz_bridge');
  tile('viz-mix', '이번 달 매출 구성', 'viz_mix');
  tile('viz-funnel', '구매에서 회원 가입까지', 'viz_funnel');
  tile('viz-stack', '최근 12개월 매출 구성', 'viz_stack', true);
  tile('viz-heat', '잘 팔리는 달과 요일', 'viz_heat', true);
  (document.getElementById('cause-sec') || tab.lastElementChild).before(sec);

  const st = $('style');
  st.textContent = `.viz-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:var(--cds-gap-md)}
.viz-t{word-break:keep-all}.viz-t .viz-b{position:relative;min-width:0}.viz-t.wide{grid-column:1/-1}
#viz-year-sec .viz-grid{align-items:start}
@media(max-width:760px){.viz-grid{grid-template-columns:minmax(0,1fr)}}
.viz-t svg{display:block;width:100%}.viz-t .fj-legend{margin-bottom:6px}
.viz-v{fill:var(--color-fg);font-weight:600;font-variant-numeric:tabular-nums}
.viz-mix{display:flex;align-items:center;gap:18px}.viz-mix svg{flex:0 0 auto;width:min(44%,190px)}
.viz-l{flex:1;min-width:0;display:grid;grid-template-columns:auto 1fr auto;gap:8px 8px;align-items:center;font-size:13px;font-variant-numeric:tabular-nums}
.viz-l b{font-weight:600;text-align:right}.viz-l small{display:block;font-size:12px;font-weight:400;color:var(--color-fg-muted)}
.viz-f{display:grid;grid-template-columns:auto minmax(0,1fr) auto;gap:4px 12px;align-items:center;font-size:13px;font-variant-numeric:tabular-nums}
.viz-f i{display:block;height:44px;margin:0 auto;border-radius:4px;background:var(--c1)}
.viz-f b{font-weight:600;text-align:right}.viz-f small{display:block;font-size:12px;font-weight:400;color:var(--color-fg-muted)}
.viz-sp{position:relative;display:block;margin-top:4px;max-width:260px}.viz-sp svg{display:block;width:100%;height:34px}.viz-sp small{display:block;font-size:11px;color:var(--color-fg-muted)}
.viz-g{display:grid;grid-template-columns:auto minmax(0,1fr) auto;gap:10px 12px;align-items:center;font-size:13px;font-variant-numeric:tabular-nums}
.viz-g b{font-weight:600;text-align:right}.viz-g small{display:block;font-size:12px;font-weight:400}.viz-g>button{text-align:left}
.viz-gt{position:relative;height:16px;border-radius:4px;background:var(--color-border-line)}
.viz-gt i{position:absolute;left:0;top:0;bottom:0;border-radius:4px;background:var(--c1)}.viz-gt i.p{opacity:.28}.viz-gt i.m{width:2px;top:-3px;bottom:-3px;border-radius:0;background:var(--color-fg)}
.viz-ts svg{display:block;margin-top:4px}.viz-ts small{font-size:11px;color:var(--color-fg-muted);white-space:nowrap}
.viz-ramp{display:inline-block;width:90px;height:10px;border-radius:2px;background:linear-gradient(90deg,color-mix(in srgb,var(--c1) 6%,var(--color-panel)),var(--c1))}`;
  document.head.append(st);

  // ── 그리기 도구 ──
  const draw = (name, src, fn) => D.draw(name, (el) => {
    const d = D.data(src), note = el.parentElement.querySelector('[data-note]');
    if (FJ.notOk(el, d)) return;
    if (!d.data.length) { note.textContent = ''; return FJ.empty(el, '이 조건에 맞는 자료가 없습니다.'); }
    el.replaceChildren(); fn(el, d.data, (t) => { note.textContent = t; });
  });
  const svgIn = (el, W, H, aria) => d3.select(el).append('svg').attr('viewBox', `0 0 ${W} ${H}`).attr('role', 'img').attr('aria-label', aria);
  // 누르거나 올리면 설명: lines = [[제목], [이름, 값]...]
  const hover = (el, sel, lines, at) => {
    const t = $('div', 'fj-tip'); t.hidden = true; el.append(t);
    sel.style('cursor', 'default').on('pointerenter pointerdown', function (ev, r) {
      const [x, y] = at ? at(r) : d3.pointer(ev, el);
      t.replaceChildren(...lines(r).map(([a, b], i) => { const e = $('div'); if (!i) e.append($('b', '', a)); else e.append($('span', '', a + ' '), b); return e; }));
      t.hidden = false; const w = t.offsetWidth, W = el.clientWidth; let l = x + 12; if (l + w > W) l = x - 12 - w;
      t.style.left = Math.max(0, l) + 'px'; t.style.top = Math.max(0, y - 20) + 'px';
    }).on('pointerleave', () => { t.hidden = true; });
  };
  const legend = (el, keys) => { const l = $('div', 'fj-legend'); keys.forEach((k) => { const s = $('span'), i = $('i', 'fj-sw'); i.style.background = color(k); s.append(i, k); l.append(s); }); el.append(l); };
  const text = (g, x, y, s, a, c) => g.append('text').attr('class', c || 'fj-axis').attr('x', x).attr('y', y).attr('text-anchor', a || 'middle').text(s);
  const mk = (v) => (v > 0 ? '+' : v < 0 ? '−' : '') + FJ.compact(Math.abs(v));

  // ── 게이지 ── r: { rate, proj, net }, foot: 아래 줄에 넣을 것들
  const gauge = (el, r, foot) => {
    const W = 300, H = 190, cx = W / 2, cy = 148, R = 118, w = 22, max = Math.max(1, Math.ceil(Math.max(r.rate, r.proj || 0) * 10) / 10), a = (v) => -Math.PI / 2 + Math.PI * Math.max(0, Math.min(1, v / max));
    const arc = d3.arc().innerRadius(R - w).outerRadius(R).cornerRadius(4), s = svgIn(el, W, H, `달성률 ${FJ.pct(r.rate)}`); s.style('max-width', '340px').style('margin', '0 auto');
    const g = s.append('g').attr('transform', `translate(${cx},${cy})`);
    g.append('path').attr('d', arc({ startAngle: a(0), endAngle: a(max) })).style('fill', 'var(--color-border-line)');
    if (r.proj > r.rate) g.append('path').attr('d', arc({ startAngle: a(0), endAngle: a(r.proj) })).style('fill', D.colors[0]).style('opacity', 0.28);
    if (r.rate > 0) g.append('path').attr('d', arc({ startAngle: a(0), endAngle: Math.max(a(r.rate), a(0) + 0.03) })).style('fill', D.colors[0]);
    if (max > 1) { const q = a(1), p = (k) => [Math.sin(q) * k, -Math.cos(q) * k], [x1, y1] = p(R - w - 3), [x2, y2] = p(R + 4); g.append('line').attr('x1', x1).attr('y1', y1).attr('x2', x2).attr('y2', y2).style('stroke', 'var(--color-fg)').style('stroke-width', 2); const [tx, ty] = p(R + 14); text(g, tx, ty, '100%'); }
    text(g, 0, -26, FJ.pct(r.rate), 'middle', 'viz-v').style('font-size', '34px');
    text(g, 0, -4, won(r.net)).style('font-size', '13px');
    text(g, -(R - w / 2), 18, '0%'); text(g, R - w / 2, 18, `${Math.round(max * 100)}%`);
    if (r.proj != null) { const c = $('div', 'fj-sub'); c.style.textAlign = 'center'; c.append('옅은 부분은 예상 ', $('b', '', FJ.pct(r.proj)), ...(foot || [])); el.append(c); }
  };
  draw('viz-gauge', 'viz_gauge', (el, [r], note) => {
    note(`${r.target ? '월 목표' : '작년 같은 달'} ${won(r.base)} 대비${r.target ? '' : ' (이 달은 등록된 목표가 없음)'}`);
    el.parentElement.querySelector('h3').textContent = r.target ? '이번 달 달성률' : '작년 같은 달 대비';
    gauge(el, r, [` · ${r.dim}일 중 ${r.day}일 지남`]);
  });

  // ── 워터폴 ──
  const waterfall = (el, rows, aria) => {
    const W = el.clientWidth || 340, H = 220, m = { t: 20, b: 26 }, s = svgIn(el, W, H, aria);
    const y = d3.scaleLinear().domain([Math.min(0, d3.min(rows, (r) => Math.min(r.from, r.to))), d3.max(rows, (r) => Math.max(r.from, r.to)) || 1]).range([H - m.b, m.t]);
    const x = d3.scaleBand().domain(d3.range(rows.length)).range([0, W]).padding(0.24), top = (r) => y(Math.max(r.from, r.to));
    const big = d3.max(rows, (r) => Math.abs(r.to)) >= 1e10, dl = (v) => (big ? (v > 0 ? '+' : v < 0 ? '−' : '') + (Math.abs(v) / 1e8).toFixed(1) + '억' : mk(v)); // 큰 금액은 모두 억으로
    rows.forEach((r, i) => {
      if (i < rows.length - 1) s.append('line').attr('x1', x(i) + x.bandwidth()).attr('x2', x(i + 1)).attr('y1', y(r.to)).attr('y2', y(r.to)).style('stroke', 'var(--cds-chart-reference)');
      text(s, x(i) + x.bandwidth() / 2, top(r) - 6, r.total ? FJ.compact(r.to) : dl(r.diff), 'middle', 'viz-v').style('font-size', W < 420 ? '11px' : '12px');
      text(s, x(i) + x.bandwidth() / 2, H - 8, r.name);
    });
    const bars = s.append('g').selectAll('rect').data(rows).join('rect').attr('x', (r, i) => x(i)).attr('width', x.bandwidth()).attr('y', top).attr('height', (r) => Math.max(2, Math.abs(y(r.from) - y(r.to)))).attr('rx', 3)
      .style('fill', (r) => (r.total ? (r.name === '작년' ? GRAY : D.colors[0]) : r.diff >= 0 ? 'var(--color-ok)' : 'var(--color-bad)'));
    s.append('line').attr('class', 'fj-base').attr('x1', 0).attr('x2', W).attr('y1', y(0)).attr('y2', y(0));
    hover(el, bars, (r) => (r.total ? [[r.name], ['순매출', won(r.to)]] : [[r.name], ['증감', `${r.diff > 0 ? '+' : ''}${won(r.diff)}`]]));
  };
  draw('viz-bridge', 'viz_bridge', (el, rows, note) => {
    const p = D.params(), a = rows[0].to, b = rows[rows.length - 1].to;
    note(`${Math.abs(b - a) < 1e4 ? '작년 같은 날짜까지와 거의 같습니다' : `작년 같은 날짜까지와 비교해 ${won(Math.abs(b - a))} ${b >= a ? '늘었습니다' : '줄었습니다'}`}. ${p.store ? '이유별' : p.type ? '유통사별' : '유통 형태별'} 증감입니다.`);
    waterfall(el, rows, '작년 대비 순매출 증감 워터폴 차트');
  });

  // ── 도넛 ──
  draw('viz-mix', 'viz_mix', (el, rows, note) => {
    note(byCat(D.params()) ? '상품 카테고리별 순매출' : '유통 형태별 순매출');
    const tot = sum(rows, 'net'), box = $('div', 'viz-mix'); el.append(box);
    const s = svgIn(box, 200, 200, '순매출 구성 도넛 차트: ' + rows.map((r) => `${r.key} ${FJ.pct(r.net / tot)}`).join(', ')), g = s.append('g').attr('transform', 'translate(100,100)');
    const arc = d3.arc().innerRadius(62).outerRadius(96), pie = d3.pie().sort(null).value((r) => r.net)(rows);
    const seg = g.selectAll('path').data(pie).join('path').attr('d', arc).style('fill', (q) => color(q.data.key)).style('stroke', 'var(--color-panel)').style('stroke-width', rows.length > 1 ? 3 : 0);
    text(g, 0, 2, FJ.compact(tot), 'middle', 'viz-v').style('font-size', '24px'); text(g, 0, 22, '순매출').style('font-size', '13px');
    const l = $('div', 'viz-l');
    rows.forEach((r) => { const i = $('i', 'fj-sw'), b = $('b', '', FJ.pct(r.net / tot)); i.style.background = color(r.key); b.append($('small', '', won(r.net))); l.append(i, $('span', '', r.key), b); });
    box.append(l);
    hover(el, seg, (q) => [[q.data.key], ['순매출', won(q.data.net)], ['비중', FJ.pct(q.data.net / tot)]]);
  });

  // ── 퍼널 ──
  draw('viz-funnel', 'viz_funnel', (el, rows, note) => {
    note('이번 달 구매 건수 기준입니다. 매장 방문자 수 자료가 없어 구매부터 시작합니다.');
    const f = $('div', 'viz-f'), top = rows[0].n;
    rows.forEach((r, i) => { const t = $('div'), bar = $('i'), b = $('b', '', FJ.int(r.n) + r.unit); bar.style.width = Math.max(1, r.n / top * 100).toFixed(1) + '%'; bar.style.opacity = [1, 0.72, 0.5][i]; t.append(bar);
      b.append($('small', '', i ? `전체의 ${FJ.pct(r.n / top)}` : '100%')); f.append($('span', '', r.name), t, b); });
    el.append(f);
    if (rows[1].n > 0) { const c = $('p', 'fj-sub'); c.style.margin = '10px 0 0'; c.append('회원 구매 100건당 신규 가입 ', $('b', '', `${(rows[2].n / rows[1].n * 100).toFixed(1)}명`)); el.append(c); }
  });

  // ── 누적 막대 ──
  draw('viz-stack', 'viz_stack', (el, rows, note) => {
    const keys = rows[0].v.map((v) => v.key).filter((k) => rows.some((r) => r.v.some((v) => v.key === k && v.net > 0))), cur = rows[rows.length - 1];
    note(`${byCat(D.params()) ? '상품 카테고리별' : '유통 형태별'} 월 순매출입니다.${cur.partial ? ` ${label(cur.month)}은 지금까지 실적입니다.` : ''}`);
    legend(el, keys);
    const box = $('div'); box.style.position = 'relative'; el.append(box);
    const W = el.clientWidth || 340, H = 250, m = { t: 20, r: 4, b: 38, l: 40 }, s = svgIn(box, W, H, '최근 12개월 월별 순매출 누적 막대 차트');
    const tot = (r) => d3.sum(r.v, (v) => v.net), y = d3.scaleLinear().domain([0, d3.max(rows, tot) || 1]).nice().range([H - m.b, m.t]), tk = y.ticks(4);
    const tl = s.append('g').attr('class', 'fj-axis').selectAll('text').data(tk).join('text').text(FJ.wonShort).attr('y', (v) => y(v)).attr('dy', '0.32em').attr('text-anchor', 'end');
    m.l = Math.ceil(d3.max(tl.nodes(), (n) => n.getComputedTextLength()) || 30) + 10; tl.attr('x', m.l - 8);
    s.append('g').attr('class', 'fj-grid').selectAll('line').data(tk.filter((t) => t > 0)).join('line').attr('x1', m.l).attr('x2', W - m.r).attr('y1', (v) => y(v)).attr('y2', (v) => y(v));
    const x = d3.scaleBand().domain(rows.map((r) => r.month)).range([m.l, W - m.r]).padding(0.28), best = d3.greatest(rows, tot);
    rows.forEach((r, i) => {
      let acc = 0; const c = x(r.month) + x.bandwidth() / 2;
      r.v.forEach((v) => { const a = y(acc), b = y(acc + v.net), h = a - b - (acc ? 2 : 0); acc += v.net; if (h > 0) s.append('rect').attr('x', x(r.month)).attr('width', x.bandwidth()).attr('y', b).attr('height', h).style('fill', color(v.key)); });
      if (r === best || (r === cur && W > 560)) text(s, Math.min(c, W - 20), y(acc) - 6, FJ.compact(tot(r)), 'middle', 'viz-v').style('font-size', '12px');
      text(s, c, H - 22, String(+r.month.slice(5)) + (W > 560 ? '월' : '')); if (!i || r.month.endsWith('-01')) text(s, c, H - 7, r.month.slice(2, 4) + '년');
    });
    s.append('line').attr('class', 'fj-base').attr('x1', m.l).attr('x2', W - m.r).attr('y1', y(0)).attr('y2', y(0));
    const hit = s.append('g').selectAll('rect').data(rows).join('rect').attr('x', (r) => x(r.month) - x.step() * 0.14).attr('width', x.step()).attr('y', m.t).attr('height', H - m.t - m.b).style('fill', 'transparent');
    hover(box, hit, (r) => [[label(r.month) + (r.partial ? ' (지금까지)' : '')], ...r.v.filter((v) => keys.includes(v.key)).map((v) => [v.key, `${won(v.net)} · ${FJ.pct(tot(r) ? v.net / tot(r) : null)}`]), ['합계', won(tot(r))]], (r) => [x(r.month) + x.bandwidth() / 2, m.t + 20]);
  });

  // ── 히트맵 ──
  draw('viz-heat', 'viz_heat', (el, rows, note) => {
    const best = d3.greatest(rows, (r) => r.avg), DN = ['일', '월', '화', '수', '목', '금', '토'];
    note(`다 끝난 최근 12개월의 요일별 하루 평균 순매출입니다. 가장 많이 판 때는 ${label(best.month)} ${DN[best.dow]}요일로 하루 평균 ${won(best.avg)}입니다.`);
    const lg = $('div', 'fj-legend'), sp = $('span'); sp.append('적음', $('i', 'viz-ramp'), '많음'); lg.append(sp); el.append(lg);
    const box = $('div'); box.style.position = 'relative'; el.append(box);
    const months = Array.from(new Set(rows.map((r) => r.month))), W = el.clientWidth || 340, l = 24, ch = 28, H = 7 * ch + 36, s = svgIn(box, W, H, '월과 요일별 하루 평균 순매출 히트맵');
    const x = d3.scaleBand().domain(months).range([l, W]), order = [1, 2, 3, 4, 5, 6, 0], yy = (k) => order.indexOf(k) * ch, show = x.bandwidth() >= 56, q = (r) => (best.avg > 0 ? Math.max(0, r.avg) / best.avg : 0);
    order.forEach((k) => text(s, 0, yy(k) + ch / 2 + 4, DN[k], 'start'));
    months.forEach((mo, i) => { const c = x(mo) + x.bandwidth() / 2; text(s, c, H - 20, String(+mo.slice(5)) + (W > 560 ? '월' : '')); if (!i || mo.endsWith('-01')) text(s, c, H - 5, mo.slice(2, 4) + '년'); });
    const cell = s.append('g').selectAll('rect').data(rows).join('rect').attr('x', (r) => x(r.month) + 1).attr('width', x.bandwidth() - 2).attr('y', (r) => yy(r.dow) + 1).attr('height', ch - 2).attr('rx', 3)
      .style('fill', (r) => `color-mix(in srgb, var(--c1) ${Math.round(6 + q(r) * 94)}%, var(--color-panel))`);
    if (show) s.append('g').style('pointer-events', 'none').selectAll('text').data(rows).join('text').attr('x', (r) => x(r.month) + x.bandwidth() / 2).attr('y', (r) => yy(r.dow) + ch / 2 + 4).attr('text-anchor', 'middle').style('font-size', '11px').style('fill', (r) => (q(r) > 0.75 ? '#fff' : 'var(--color-fg)')).text((r) => FJ.compact(r.avg));
    hover(box, cell, (r) => [[`${label(r.month)} ${DN[r.dow]}요일`], ['하루 평균', won(r.avg)]], (r) => [x(r.month) + x.bandwidth() / 2, yy(r.dow) + 20]);
  });

  // ── KPI 카드 스파크라인 ──
  const SP = { 'kpi-net': ['net', won], 'kpi-aov': ['aov', won], 'kpi-qty': ['qty', (v) => FJ.int(v) + '개'], 'kpi-discount': ['discount', FJ.pct], 'kpi-returns': ['returns', FJ.pct, '반품률 '], 'kpi-confirmed': ['confirmed', won],
    'kpi-member': ['share', FJ.pct, '', 1], 'kpi-newmem': ['new_members', (v) => FJ.int(v) + '명', '', 1] };
  for (const [id, [k, , pre, month]] of Object.entries(SP)) { const c = document.getElementById(id); if (!c) continue; const w = $('span', 'viz-sp'), b = $('span'); b.dataset.draw = 'viz-sp'; b.dataset.k = id; b.dataset.source = month ? 'viz_members' : 'viz_days'; w.append(b, $('small', '', (pre || '') + (month ? '지난달까지 12개월' : '최근 30일'))); c.append(w); }
  D.calc('viz_members', {
    inputs: ['month_member', 'ly_month_member', 'store_daily'],
    title: '최근 12개월 회원 지표', description: '스파크라인: 지난달까지 12개월의 월별 회원 매출 비중과 신규 가입',
    fn: (mm, ly, cur) => { const p = D.params(), cm = FJ.curMonthOf(cur), end = FJ.prevMonth(cm), from = back(end, 11), have = new Set(mm.map((r) => r.month));
      return d3.groups(mm.concat(ly.filter((r) => !have.has(r.month))).filter((r) => r.month >= from && r.month <= end && FJ.mf(r, p)), (r) => r.month).sort((a, b) => d3.ascending(a[0], b[0])).map(([month, v]) => { const a = sum(v, 'member_sales'), b = sum(v, 'nonmember_sales'); return { month, share: a + b ? a / (a + b) : null, new_members: sum(v, 'new_members') }; }); },
  });
  D.draw('viz-sp', (el) => {
    const [k, fmt, , month] = SP[el.dataset.k], d = D.data(month ? 'viz_members' : 'viz_days'), rows = d.status === 'ok' ? d.data : [], ok = rows.filter((r) => r[k] != null && isFinite(r[k]));
    el.parentElement.style.display = ok.length > 1 ? '' : 'none'; el.replaceChildren(); el.style.cssText = 'display:block;position:relative'; if (ok.length < 2) return;
    const W = el.clientWidth || 160, H = 34, x = d3.scaleLinear().domain([0, rows.length - 1]).range([3, W - 5]), y = d3.scaleLinear().domain(d3.extent(ok, (r) => r[k])).range([H - 5, 5]), at = (r) => [x(rows.indexOf(r)), y(r[k])];
    const s = svgIn(el, W, H, `${month ? '최근 12개월' : '최근 30일'} 흐름`), z = ok[ok.length - 1];
    s.append('path').datum(ok).attr('d', d3.line().x((r) => at(r)[0]).y((r) => at(r)[1])).style('fill', 'none').style('stroke', 'var(--cds-chart-muted)').style('stroke-width', 2).style('stroke-linejoin', 'round');
    const dot = s.append('circle').attr('r', 4).attr('cx', at(z)[0]).attr('cy', at(z)[1]).style('fill', D.colors[0]).style('stroke', 'var(--color-panel)').style('stroke-width', 2);
    const t = $('div', 'fj-tip'); t.hidden = true; el.append(t);
    s.on('pointermove pointerdown', (ev) => { const px = d3.pointer(ev)[0], r = d3.least(ok, (q) => Math.abs(at(q)[0] - px)), [cx, cy] = at(r); dot.attr('cx', cx).attr('cy', cy);
      t.replaceChildren($('b', '', month ? label(r.month) : `${FJ.md(r.date)} (${FJ.dow(r.date)})`), $('div', '', fmt(r[k]))); t.hidden = false; t.style.left = Math.max(0, Math.min(W - t.offsetWidth, cx - t.offsetWidth / 2)) + 'px'; t.style.top = '36px'; })
      .on('pointerleave', () => { t.hidden = true; dot.attr('cx', at(z)[0]).attr('cy', at(z)[1]); });
  });

  // ════ 매출 추이 › 연간: 연간 목표 게이지와 작년 → 올해 예상 워터폴 ════
  D.calc('viz_year', {
    inputs: ['ytd', 'quarters', 'hist_store_daily', 'store_daily', 'ly_store_daily', 'store_month_target'],
    title: '연간 목표와 작년 대비', description: '연간 예상(올해 실적 + 이번 달 마감 예상 + 남은 달은 작년 × 최근 추세)을 연간 목표·작년 연간과 유통 형태별로 비교. 유통 형태별 남은 달은 각자의 추세로 나눈 뒤 전체 예상에 맞춤',
    fn: (ytd, quarters, hist, cur, ly, targets) => {
      const y = ytd[0]; if (!y || y.year_forecast == null || !cur.length) return [];
      const p = D.params(), last = d3.max(cur, (r) => r.date), cm = last.slice(0, 7), Y = cm.slice(0, 4), L = String(+Y - 1), of = typeOf(ly, hist, cur), f = (r) => FJ.mf(r, p);
      const key = p.type ? (r) => { const k = FJ.groupName(r); return k === '가두점' ? '대리점' : k; } : chOf, by = (v, fn) => d3.rollup(v, (q) => d3.sum(q, fn || ((r) => +r.net)), key);
      const lyR = ly.filter((r) => r.date.startsWith(L) && f(r)), all = FJ.allDaily(hist, cur).filter((r) => r.date.startsWith(Y) && f(r)), part = !D.asOf && FJ.dayCut(cur, cm) !== '31';
      const t = targets.filter((r) => r.year === Y && +r.annual > 0).map((r) => ({ ...of(r.store_code, r.channel), net: +r.annual })).filter(f), T = by(t), tot = sum(t, 'net');
      const base = tot || y.ly_year; if (!(base > 0)) return [];
      // 유통 형태별 예상: 끝난 달 실적 + 이번 달 마감 예상 + 남은 달
      const codes = new Set(hist.concat(cur).map((r) => r.store_code)); // 담당자를 고르면 담당 매장만
      const done = by(all.filter((r) => !part || r.date.slice(0, 7) !== cm)), sf = part ? FJ.storeFc() : new Map(), now = new Map();
      if (part) sf.forEach((v, code) => { const o = of(code); if (f(o) && codes.has(code)) now.set(key(o), (now.get(key(o)) || 0) + (v.projected || 0)); });
      const restM = lyMonth(cm), rest = by(lyR.filter((r) => r.date.slice(0, 7) > restM)), lyAll = by(lyR), cut = FJ.sameDateLY(last), c1 = by(all), c0 = by(lyR.filter((r) => r.date <= cut));
      const trend = (k) => (last.slice(5) < '04-01' ? FJForecast.rate(FJ.fcInput(cur, hist, ly, (r) => f(r) && key(r) === k), last, 90) : c0.get(k) > 0 ? (c1.get(k) || 0) / c0.get(k) : null) ?? y.ratio ?? 1; // ytd와 같은 방식
      const keys = [...new Set([...lyAll.keys(), ...done.keys(), ...now.keys(), ...T.keys()])], raw = new Map(keys.map((k) => [k, (rest.get(k) || 0) * trend(k)]));
      const fixed = d3.sum(keys, (k) => (done.get(k) || 0) + (now.get(k) || 0)), rawSum = d3.sum(raw.values()), fit = rawSum > 0 ? (y.year_forecast - fixed) / rawSum : 0;
      const rows = keys.map((k) => ({ key: k, fc: (done.get(k) || 0) + (now.get(k) || 0) + raw.get(k) * fit, net: d3.sum(all.filter((r) => key(r) === k), (r) => +r.net), ly: lyAll.get(k) || 0, target: T.get(k) || 0 })).filter((r) => r.ly || r.fc || r.target);
      const end = part || cm.slice(5) !== '12' ? '올해 예상' : '올해'; let parts;
      if (p.store) parts = quarters.filter((q) => /분기$/.test(q.period)).map((q) => [q.period, (q.forecast || 0) - (q.ly_full || 0)]);
      else { parts = rows.map((r) => [r.key, r.fc - r.ly]).sort((u, v) => Math.abs(v[1]) - Math.abs(u[1])); if (parts.length > 5) parts = parts.slice(0, 4).concat([['그 밖', d3.sum(parts.slice(4), (r) => r[1])]]); }
      return [{ target: !!tot, base, net: y.ytd, rate: y.ytd / base, proj: end === '올해' ? null : y.year_forecast / base, fc: y.year_forecast, end, rows: p.store ? [] : rows.sort((a, b) => b.target - a.target || b.fc - a.fc), steps: y.ly_year ? steps(y.ly_year, parts, y.year_forecast, end) : [], lyYear: y.ly_year }];
    },
  });
  // 한 줄 게이지: rows [{name, rate, proj, text, sub, onPick, on}] — 진한 막대 실적, 옅은 막대 예상, 세로선 100%
  const lines = (el, rows) => {
    const max = Math.min(1.3, Math.max(1, d3.max(rows, (r) => Math.max(r.rate || 0, r.proj || 0)) || 1)) * 1.02, w = $('div', 'viz-g'), pc = (v) => (Math.max(0, Math.min(1, v / max)) * 100).toFixed(2) + '%';
    rows.forEach((r) => {
      const n = r.onPick ? $('button', 'fj-link' + (r.on ? ' is-on' : ''), r.name) : $('span', '', r.name), t = $('div', 'viz-gt'), a = $('i', 'p'), b = $('i', 'a'), l = $('i', 'm'), v = $('b', '', r.text);
      if (r.onPick) { n.type = 'button'; n.onclick = r.onPick; }
      t.setAttribute('role', 'img'); t.setAttribute('aria-label', `${r.name} 실적 ${FJ.pct(r.rate)}${r.proj != null ? `, 예상 ${FJ.pct(r.proj)}` : ''}`);
      a.style.width = pc(r.proj || 0); b.style.width = pc(r.rate || 0); l.style.left = pc(1); t.append(a, b, l); v.append($('small', r.bad ? 'fj-down' : '', r.sub)); w.append(n, t, v);
    });
    el.append(w);
  };
  const ys = document.getElementById('year-summary');
  if (ys) {
    const sc = $('section', 'fj-section'), g = $('div', 'viz-grid'); sc.id = 'viz-year-sec'; sc.append(g); ys.after(sc);
    tile('viz-year-gauge', '연간 목표 달성률', 'viz_year', false, g); tile('viz-year-bridge', '작년 연간에서 올해까지', 'viz_year', false, g);
  }
  draw('viz-year-gauge', 'viz_year', (el, [r], note) => {
    note(`${r.target ? '연간 목표' : '작년 연간'} ${won(r.base)} 대비${r.target ? '' : ' (등록된 목표가 없는 해)'}`);
    el.parentElement.querySelector('h3').textContent = r.target ? '연간 목표 달성률' : '작년 연간 대비';
    const gap = r.fc - r.base; gauge(el, r, r.target ? [` · 목표보다 ${won(Math.abs(gap))} ${gap < 0 ? '모자람' : '많음'}`] : []);
    const rows = r.rows.filter((x) => (r.target ? x.target : x.ly) > 0).slice(0, 6); if (!rows.length) return;
    const h = $('div', 'fj-label', `${D.params().type ? '유통사별' : '유통 형태별'} ${r.target ? (r.proj == null ? '달성률' : '예상 달성률') : r.proj == null ? '작년 대비' : '작년 대비 예상'}`); h.style.margin = '12px 0 6px'; el.append(h);
    lines(el, rows.map((x) => { const b = r.target ? x.target : x.ly, d = x.fc - b; return { name: x.key, rate: x.net / b, proj: r.proj == null ? null : x.fc / b, text: FJ.pct(x.fc / b), sub: `${d < 0 ? '−' : '+'}${FJ.compact(Math.abs(d))}`, bad: d < 0 }; }));
  });
  draw('viz-year-bridge', 'viz_year', (el, [r], note) => {
    if (!r.steps.length) { note(''); return FJ.empty(el, '작년 자료가 없습니다.'); }
    const d = r.fc - r.lyYear, p = D.params();
    note(`${r.end === '올해' ? '올해는' : '올해 예상은'} 작년보다 ${won(Math.abs(d))} ${d >= 0 ? '많습니다' : '적습니다'}. ${p.store ? '분기별' : p.type ? '유통사별' : '유통 형태별'} 증감입니다.`);
    waterfall(el, r.steps, '작년 연간에서 올해 연간까지 증감 워터폴 차트');
  });

  // ════ 매장 관리 › 담당자 성과: 담당자별 목표 달성률 ════
  D.calc('viz_mgr', {
    inputs: ['managers', 'store_daily', 'hist_store_daily', 'ly_store_daily', 'store_month_target'],
    title: '담당자별 목표 달성률', description: '담당 매장의 이번 달 순매출과 마감 예상 ÷ 월 목표의 합. 목표가 없는 달은 작년 같은 달 순매출과 비교',
    fn: (managers, cur, hist, ly, targets) => {
      const mm = FJ.mgrMap(managers); if (!mm.size || !cur.length) return [];
      const { type = '' } = D.params(), cm = FJ.curMonthOf(cur), of = typeOf(ly, hist, cur), ok = (o) => mm.has(o.store_code) && (!type || o.type === type), col = 'm' + cm.slice(5), part = !D.asOf && FJ.dayCut(cur, cm) !== '31', sf = part ? FJ.storeFc() : new Map();
      const t = targets.filter((r) => r.year === cm.slice(0, 4) && +r[col] > 0), has = t.length > 0, g = new Map(), at = (code) => { const k = mm.get(code); if (!g.has(k)) g.set(k, { manager: k, base: 0, net: 0, fc: 0 }); return g.get(k); };
      if (has) t.forEach((r) => { if (ok(of(r.store_code, r.channel))) at(r.store_code).base += +r[col]; });
      else ly.forEach((r) => { if (r.date.startsWith(lyMonth(cm)) && ok(r)) at(r.store_code).base += +r.net; });
      cur.forEach((r) => { if (ok(r)) at(r.store_code).net += +r.net; });
      sf.forEach((v, code) => { if (ok(of(code))) at(code).fc += v.projected || 0; });
      return [...g.values()].filter((r) => r.base > 0).map((r) => ({ ...r, target: has, rate: r.net / r.base, proj: part ? r.fc / r.base : null })).sort((a, b) => (b.proj ?? b.rate) - (a.proj ?? a.rate));
    },
  });
  const mt = document.getElementById('mgr-table');
  if (mt) { const h = $('div'); mt.closest('.fj-tablewrap').before(h); tile('viz-mgr', '담당자별 목표 달성률', 'viz_mgr', false, h); }
  draw('viz-mgr', 'viz_mgr', (el, rows, note) => {
    const pj = rows[0].proj != null, pk = D.params().mgr || '', low = rows.filter((r) => (pj ? r.proj : r.rate) < 1).length, nm = rows[0].target ? '월 목표' : '작년 같은 달';
    el.parentElement.querySelector('h3').textContent = rows[0].target ? '담당자별 목표 달성률' : '담당자별 작년 같은 달 대비';
    note(`진한 막대는 ${pj ? '지금까지 ' : ''}실적${pj ? ', 옅은 막대는 마감 예상' : ''}, 세로선은 ${nm} 100%입니다. ${pj ? '예상대로면 ' : ''}${rows.length}명 중 ${low}명이 ${nm}에 못 미칩니다.`);
    lines(el, rows.map((r) => { const d = (pj ? r.fc : r.net) - r.base; return { name: r.manager, rate: r.rate, proj: r.proj, text: FJ.pct(pj ? r.proj : r.rate), sub: `${d < 0 ? '−' : '+'}${FJ.compact(Math.abs(d))}`, bad: d < 0, on: r.manager === pk, onPick: () => D.setParams({ mgr: r.manager === pk ? '' : r.manager, store: '' }) }; }));
  });

  // ════ 매장 관리 › 점검·부진 매장: 매장 이름 아래 30일 흐름 (index.html의 visit-rows·weak-rows가 부름) ════
  D.calc('viz_store_days', {
    inputs: ['hist_store_daily', 'store_daily', 'ly_store_daily'],
    title: '매장별 하루 순매출', description: '매장별 날짜별 순매출 (30일 흐름선은 7일 평균)',
    fn: (hist, cur, ly) => { const all = FJ.allDaily(hist, cur), m = d3.min(all, (r) => r.date); return { by: d3.rollup(all.concat(ly.filter((r) => r.date < m)), (v) => sum(v, 'net'), (r) => r.store_code, (r) => r.date), last: d3.max(cur, (r) => r.date) || '', lastOf: (mo) => d3.max(all.filter((r) => r.date.startsWith(mo)), (r) => r.date) || '' }; },
  });
  let ends = {}; D.onData(() => { ends = {}; });
  window.FJTrend = (code, mo) => {
    const d = D.data('viz_store_days'), box = $('div', 'viz-ts'); if (d.status !== 'ok' || !d.data) return box;
    const last = mo ? (ends[mo] = ends[mo] || d.data.lastOf(mo)) : d.data.last, v = d.data.by.get(code); if (!v || !last) return box;
    const avg = (date) => d3.sum(d3.range(7), (i) => v.get(FJ.shiftDays(date, -i)) || 0) / 7, days = d3.range(30).map((i) => FJ.shiftDays(last, i - 29));
    const a = days.map(avg), b = days.map((x) => avg(FJ.sameDayLY(x))), had = b.some((x) => x !== 0), W = 150, H = 30, top = d3.max(a.concat(had ? b : [])) || 1, x = d3.scaleLinear().domain([0, 29]).range([2, W - 5]), y = d3.scaleLinear().domain([Math.min(0, d3.min(a.concat(b))), top]).range([H - 3, 4]), ln = d3.line().x((q, i) => x(i)).y((q) => y(q));
    const s = d3.select(box).append('svg').attr('viewBox', `0 0 ${W} ${H}`).attr('width', W).attr('height', H).attr('role', 'img').attr('aria-label', '최근 30일 흐름, 7일 평균');
    if (had) s.append('path').attr('d', ln(b)).style('fill', 'none').style('stroke', GRAY).style('stroke-width', 2);
    s.append('path').attr('d', ln(a)).style('fill', 'none').style('stroke', D.colors[0]).style('stroke-width', 2);
    s.append('circle').attr('cx', x(29)).attr('cy', y(a[29])).attr('r', 3.5).style('fill', D.colors[0]).style('stroke', 'var(--color-panel)').style('stroke-width', 1.5);
    box.append($('small', '', `하루 평균 ${FJ.compact(a[29])}${had ? ` · 작년 ${FJ.compact(b[29])}` : ''}`)); return box;
  };
})();
