// 당월 매출 현황 요약 (자동 보고용): 숫자와, 표를 보지 않아도 읽히는 한국어 문장을 함께 만듭니다.
// 신호등은 팀 기준: 전년 같은 요일 대비 0% 이상 초록 / -5~0% 노랑 / -5% 미만 빨강,
//                  목표 진도(마감 예상 ÷ 월 목표) 100% 이상 초록 / 95~100% 노랑 / 95% 미만 빨강
const DOW = '일월화수목금토';
const dow = (d) => DOW[new Date(d + 'T00:00:00Z').getUTCDay()];
const shift = (d, n) => new Date(Date.parse(d + 'T00:00:00Z') + n * 864e5).toISOString().slice(0, 10);
const lyDate = (d) => (+d.slice(0, 4) - 1) + d.slice(4);
const md = (d) => `${+d.slice(5, 7)}월 ${+d.slice(8, 10)}일`;
const won = (v) => { const a = Math.abs(v); return a >= 1e8 ? (v / 1e8).toFixed(1) + '억원' : Math.round(v / 1e4).toLocaleString('ko-KR') + '만원'; };
const signed = (r) => (r >= 0 ? '+' : '') + (r * 100).toFixed(1) + '%';
const growth = (a, b) => (b > 0 ? a / b - 1 : null);
const versus = (r) => (Math.abs(r) < 0.0005 ? '비슷합니다' : `${Math.abs(r * 100).toFixed(1)}% ${r > 0 ? '많습니다' : '적습니다'}`);
const light = (r, green, yellow) => (r == null ? '비교 불가' : r >= green ? '초록' : r >= yellow ? '노랑' : '빨강');
const TYPE_NAME = { 가두점: '대리점' };

function rowsOf(t) {
  if (!t) return [];
  const ix = Object.fromEntries(t.head.map((h, i) => [h, i]));
  return t.rows.map((r) => ({ date: r[ix.date], code: r[ix.store_code], store: r[ix.store], type: r[ix.type], net: +r[ix.net] || 0, sales: +r[ix.sales] || 0, receipts: +r[ix.receipts] || 0 }));
}
const total = (rows, k = 'net') => rows.reduce((a, r) => a + r[k], 0);
function groupNet(rows, key) { const m = new Map(); for (const r of rows) m.set(r[key], (m.get(r[key]) || 0) + r.net); return m; }

// load(name) → {head, rows} 또는 null, targets: Map(매장코드 → {m:[12]}) + .year, today: 한국 날짜(YYYY-MM-DD)
function build(load, targets, today) {
  const cur = rowsOf(load('store_daily.csv'));
  if (!cur.length) return null;
  const dates = [...new Set(cur.map((r) => r.date))].sort(), first = dates[0], last = dates[dates.length - 1], ym = last.slice(0, 7);

  // 전년 자료: 작년 파일이 먼저, 거기 없는 날짜는 지난달까지의 기록에서 (해가 바뀌어도 비교가 이어지게)
  const lyFile = rowsOf(load('ly_store_daily.csv')), lyDates = new Set(lyFile.map((r) => r.date));
  const past = lyFile.concat(rowsOf(load('hist_store_daily.csv')).filter((r) => !lyDates.has(r.date)));
  const between = (a, b) => past.filter((r) => r.date >= a && r.date <= b);
  const lyDay = between(shift(last, -364), shift(last, -364));
  const lyDow = between(shift(first, -364), shift(last, -364)), lyCal = between(lyDate(first), lyDate(last));

  const day = cur.filter((r) => r.date === last), dayNet = total(day), monthNet = total(cur);
  const dayYoy = growth(dayNet, total(lyDay)), dowYoy = growth(monthNet, total(lyDow)), calYoy = growth(monthNet, total(lyCal));

  // 매장별 (당월 누계, 전년 같은 요일)
  const nowBy = groupNet(cur, 'code'), lyBy = groupNet(lyDow, 'code'), name = new Map(cur.map((r) => [r.code, r.store]));
  const stores = [...nowBy].filter(([, n]) => n > 0).map(([code, net]) => { const ly = lyBy.get(code) || 0; return { store: name.get(code), net, ly, diff: net - ly, yoy: growth(net, ly) }; });
  const comparable = stores.filter((s) => s.yoy != null);
  const red = comparable.filter((s) => s.yoy < -0.05), sameYoy = growth(total(comparable), comparable.reduce((a, s) => a + s.ly, 0));
  const up = comparable.filter((s) => s.diff > 0).sort((a, b) => b.diff - a.diff).slice(0, 3);
  const down = comparable.filter((s) => s.diff < 0).sort((a, b) => a.diff - b.diff).slice(0, 3);

  const typeNow = groupNet(cur, 'type'), typeLy = groupNet(lyDow, 'type');
  const channels = [...typeNow].filter(([, n]) => n > 0).sort((a, b) => b[1] - a[1]).map(([t, net]) => ({ name: TYPE_NAME[t] || t, net, share: monthNet ? net / monthNet : null, yoy: growth(net, typeLy.get(t) || 0) }));

  // 객수(영수증)와 객단가: 증감이 어디서 왔는지
  const receipts = total(cur, 'receipts'), lyReceipts = total(lyDow, 'receipts');
  const recYoy = growth(receipts, lyReceipts), aovYoy = receipts && lyReceipts ? growth(total(cur, 'sales') / receipts, total(lyDow, 'sales') / lyReceipts) : null;

  // 마감 예상: 남은 날은 이번 달 같은 요일 평균 (대시보드·매장 리포트와 같은 방식)
  const dayBy = groupNet(cur, 'date'), dim = new Date(Date.UTC(+ym.slice(0, 4), +ym.slice(5, 7), 0)).getUTCDate();
  const byDow = new Map(); for (const d of dates) { const k = dow(d); byDow.set(k, (byDow.get(k) || []).concat(dayBy.get(d))); }
  let projected = monthNet;
  for (let d = +last.slice(8) + 1; d <= dim; d++) { const v = byDow.get(dow(`${ym}-${String(d).padStart(2, '0')}`)); projected += v ? v.reduce((a, b) => a + b, 0) / v.length : monthNet / dates.length; }
  let target = null;
  if (targets && String(targets.year) === ym.slice(0, 4)) { target = 0; for (const t of targets.values()) target += t.m[+ym.slice(5, 7) - 1] || 0; }
  const rate = target ? monthNet / target : null, pace = target ? projected / target : null;

  const lagDays = Math.round((Date.parse(today) - Date.parse(last)) / 864e5), stale = lagDays > 1;
  const signal = light(dowYoy, 0, -0.05), paceSignal = target ? light(pace, 1, 0.95) : '목표 없음';

  const p = [];
  if (stale) p.push(`주의: 어제(${md(shift(today, -1))}) 매출이 아직 대시보드에 올라오지 않아, 가장 최근 자료인 ${md(last)}까지로 정리했습니다.`);
  p.push(`${md(last)}(${dow(last)}) 하루 순매출은 ${won(dayNet)}입니다.` + (dayYoy == null ? '' : ` 작년 같은 요일의 ${won(total(lyDay))}보다 ${versus(dayYoy)}.`));
  p.push(`이번 달 누계는 ${won(monthNet)}입니다.` + (dowYoy == null ? ' 비교할 작년 자료가 없습니다.' : ` 작년 같은 요일 기준으로 ${versus(dowYoy)}(신호등 ${signal}).`)
    + (calYoy == null ? '' : ` 같은 날짜 기준으로는 ${signed(calYoy)}`) + (calYoy == null || sameYoy == null ? (calYoy == null ? '' : '입니다.') : `, 작년에도 있던 매장끼리는 ${signed(sameYoy)}입니다.`));
  if (recYoy != null && aovYoy != null) p.push(`구매 건수(영수증)는 작년보다 ${versus(recYoy).replace('습니다', '고')}, 한 건당 판매금액은 ${Math.abs(aovYoy * 100).toFixed(1)}% ${aovYoy >= 0 ? '높습니다' : '낮습니다'}.`);
  p.push('유통별 누계는 ' + channels.map((c) => `${c.name} ${won(c.net)}(${c.yoy == null ? '작년 비교 없음' : signed(c.yoy)})`).join(', ') + '입니다.');
  if (comparable.length) p.push(`작년과 비교할 수 있는 ${comparable.length}개 매장 중 빨간불(-5% 미만)은 ${red.length}곳입니다.`
    + (up.length ? ` 가장 많이 늘어난 곳은 ${up.map((s) => `${s.store}(+${won(s.diff)})`).join(', ')}입니다.` : '') + (down.length ? ` 가장 많이 줄어든 곳은 ${down.map((s) => `${s.store}(${won(s.diff)})`).join(', ')}입니다.` : ''));
  p.push(`지금 추세라면 이달 마감은 약 ${won(projected)}으로 예상됩니다.` + (target ? ` 월 목표 ${won(target)} 중 ${(rate * 100).toFixed(1)}%를 채웠고, 마감 예상은 목표의 ${(pace * 100).toFixed(1)}%입니다(신호등 ${paceSignal}).` : ''));

  const headline = `${md(last)}까지 누계 ${won(monthNet)}` + (dowYoy == null ? '' : `, 작년 같은 요일 대비 ${signed(dowYoy)}(${signal})`) + (comparable.length ? `, 빨간불 매장 ${red.length}곳` : '');
  return {
    date: last, weekday: dow(last), today, stale, lag_days: lagDays, headline, narrative: p,
    day_net: dayNet, day_yoy: dayYoy, month_net: monthNet, month_yoy: dowYoy, month_yoy_same_date: calYoy, same_store_yoy: sameYoy,
    receipts_yoy: recYoy, aov_yoy: aovYoy, projected: Math.round(projected), target, target_rate: rate, target_pace: pace,
    signal, target_signal: paceSignal, stores: stores.length, compared: comparable.length, red_count: red.length,
    channels, red_stores: red.sort((a, b) => a.diff - b.diff).map(({ store, net, yoy, diff }) => ({ store, net, yoy, diff })),
  };
}

module.exports = { build };
