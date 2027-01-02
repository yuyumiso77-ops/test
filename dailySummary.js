// 당월 매출 현황 요약 (자동 보고용): 숫자와, 표를 보지 않아도 읽히는 한국어 문장을 함께 만듭니다.
// 신호등은 팀 기준: 전년 같은 요일 대비 0% 이상 초록 / -5~0% 노랑 / -5% 미만 빨강,
const fs = require('fs'), path = require('path'), crypto = require('crypto');
const FC = require('./public/forecast.js');
const DOW = '일월화수목금토';
const dow = (d) => DOW[new Date(d + 'T00:00:00Z').getUTCDay()];
const shift = (d, n) => new Date(Date.parse(d + 'T00:00:00Z') + n * 864e5).toISOString().slice(0, 10);
const md = (d) => `${+d.slice(5, 7)}월 ${+d.slice(8, 10)}일`;
const won = (v) => { const a = Math.abs(v); return a >= 1e8 ? (v / 1e8).toFixed(1) + '억원' : Math.round(v / 1e4).toLocaleString('ko-KR') + '만원'; };
const signed = (r) => Math.abs(r) < 0.0005 ? '0.0%' : (r >= 0 ? '+' : '') + (r * 100).toFixed(1) + '%';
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
  const lyDow = between(shift(first, -364), shift(last, -364));

  const day = cur.filter((r) => r.date === last), dayNet = total(day), monthNet = total(cur);
  const dayYoy = growth(dayNet, total(lyDay)), dowYoy = growth(monthNet, total(lyDow));

  // 매장별 (당월 누계, 전년 같은 요일)
  const nowBy = groupNet(cur, 'code'), lyBy = groupNet(lyDow, 'code'), name = new Map(cur.map((r) => [r.code, r.store]));
  const stores = [...nowBy].filter(([, n]) => n > 0).map(([code, net]) => { const ly = lyBy.get(code) || 0; return { code, store: name.get(code), net, ly, diff: net - ly, yoy: growth(net, ly) }; });
  const comparable = stores.filter((s) => s.yoy != null);
  const red = comparable.filter((s) => s.yoy < -0.05);

  const typeNow = groupNet(cur, 'type'), typeLy = groupNet(lyDow, 'type');
  const channels = [...typeNow].filter(([, n]) => n > 0).sort((a, b) => b[1] - a[1]).map(([t, net]) => ({ name: TYPE_NAME[t] || t, net, yoy: growth(net, typeLy.get(t) || 0) }));

  // 마감 예상: 대시보드·매장 링크와 같은 계산 (public/forecast.js)
  const dim = new Date(Date.UTC(+ym.slice(0, 4), +ym.slice(5, 7), 0)).getUTCDate();
  const hist = rowsOf(load('hist_store_daily.csv')).filter((r) => r.date.slice(0, 7) !== ym);
  const codeRow = (r) => ({ store_code: r.code, date: r.date, net: r.net });
  let projected = 0; for (const r of FC.stores(hist.concat(cur).map(codeRow), past.map(codeRow), last).values()) projected += r.projected;
  let target = null;
  if (targets && String(targets.year) === ym.slice(0, 4)) { target = 0; for (const t of targets.values()) target += t.m[+ym.slice(5, 7) - 1] || 0; }
  const rate = target ? monthNet / target : null, pace = target ? projected / target : null;

  const lagDays = Math.round((Date.parse(today) - Date.parse(last)) / 864e5), stale = lagDays > 1;
  const signal = light(dayYoy, 0, -0.05), isOpen = (n) => !/사용중지|폐점/.test(n || '');

  // 어제 하루: 유통별·매장별 (이번 달에 판 적 있는 매장은 어제 0원이어도 포함)
  const dayType = groupNet(day, 'type'), lyDayType = groupNet(lyDay, 'type'), dayStore = groupNet(day, 'code'), lyDayStore = groupNet(lyDay, 'code');
  const dayChannels = [...dayType].filter(([, n]) => n > 0).sort((a, b) => b[1] - a[1]).map(([t, net]) => ({ name: TYPE_NAME[t] || t, net, yoy: growth(net, lyDayType.get(t) || 0) }));
  const dayStores = [...nowBy.keys()].filter((c) => isOpen(name.get(c)) && lyDayStore.get(c) > 0).map((c) => { const net = dayStore.get(c) || 0; return { store: name.get(c), net, diff: net - lyDayStore.get(c) }; });
  const dayUp = dayStores.filter((x) => x.diff > 0).sort((a, b) => b.diff - a.diff).slice(0, 3), dayDown = dayStores.filter((x) => x.diff < 0).sort((a, b) => a.diff - b.diff).slice(0, 3);
  const dayRec = total(day, 'receipts'), lyDayRec = total(lyDay, 'receipts'), dRec = growth(dayRec, lyDayRec), dAov = dayRec && lyDayRec ? growth(total(day, 'sales') / dayRec, total(lyDay, 'sales') / lyDayRec) : null;
  const list = (xs) => xs.map((x) => `${x.store} ${x.net < 0 ? `반품이 더 많아 ${won(x.net)}` : won(x.net)}(작년보다 ${x.diff > 0 ? '+' : '-'}${won(Math.abs(x.diff))})`).join(', ');
  const chan = (xs) => xs.filter((c) => c.name !== '기타').map((c) => `${c.name} ${won(c.net)}${c.yoy == null ? '' : `(${signed(c.yoy)})`}`).join(', ');
  const watch = red.filter((x) => isOpen(x.store)).sort((a, b) => a.diff - b.diff);

  // 작년의 대량 판매(한 매장 하루 1천만원 이상, 건당 300만원 이상)는 비교를 왜곡하므로 따로 알림
  const isBulk = (r) => r.net >= 1e7 && r.receipts > 0 && r.net / r.receipts >= 3e6;
  const dayBulk = lyDay.filter(isBulk), bulkBy = new Map();
  for (const r of lyDow.filter(isBulk)) if (!bulkBy.has(r.code) || bulkBy.get(r.code).net < r.net) bulkBy.set(r.code, r);
  const bulkNote = (code) => { const b = bulkBy.get(code); return b ? `. 작년 ${md(b.date)} ${won(b.net)} 대량 판매가 있던 매장입니다` : ''; };

  // 영업담당자별: 지금 영업 중인 담당 매장만, 전년비는 작년에도 있던 매장끼리 (대량 판매를 뺀 값도 함께)
  const mt = load('managers.csv'), mgrOf = new Map();
  if (mt && mt.rows.length) { const ci = mt.head.indexOf('store_code'), mi = mt.head.indexOf('manager'); for (const r of mt.rows) if (r[mi] && r[mi].trim()) mgrOf.set(r[ci], r[mi].trim()); }
  const bulkSum = groupNet(lyDow.filter(isBulk), 'code'), mg = new Map();
  if (mgrOf.size) for (const [code, net] of nowBy) {
    if (!isOpen(name.get(code))) continue;
    const m = mgrOf.get(code) || '담당자 미지정', o = mg.get(m) || { manager: m, stores: 0, day_net: 0, day_cmp: 0, day_ly: 0, month_net: 0, cmp: 0, ly: 0, bulk: 0, red: [] };
    const ly = lyBy.get(code) || 0, dn = dayStore.get(code) || 0, dl = lyDayStore.get(code) || 0;
    o.stores++; o.day_net += dn; o.month_net += net;
    if (ly > 0) { o.cmp += net; o.ly += ly; o.day_cmp += dn; o.day_ly += dl; o.bulk += bulkSum.get(code) || 0; if (net / ly - 1 < -0.05) o.red.push({ store: name.get(code), diff: net - ly, yoy: net / ly - 1, bulk: bulkBy.has(code) }); }
    mg.set(m, o);
  }
  const managers = [...mg.values()].sort((a, b) => b.month_net - a.month_net).map((o) => ({ manager: o.manager, stores: o.stores, day_net: o.day_net, day_yoy: growth(o.day_cmp, o.day_ly), month_net: o.month_net,
    month_yoy: growth(o.cmp, o.ly), month_yoy_ex_bulk: o.bulk ? growth(o.cmp, o.ly - o.bulk) : null, red_count: o.red.length, red_stores: o.red.sort((a, b) => a.diff - b.diff).slice(0, 3) }));

  const label = stale ? `${md(last)}` : '어제';
  const s1 = [`${md(last)}(${dow(last)}) 순매출은 ${won(dayNet)}입니다.` + (dayYoy == null ? ' 비교할 작년 자료가 없습니다.' : ` 작년 같은 요일(${won(total(lyDay))})보다 ${versus(dayYoy)}.`)];
  if (dayBulk.length) {
    const b = dayBulk.reduce((a, r) => a + r.net, 0), adj = growth(dayNet, total(lyDay) - b);
    s1.push(`작년 이날에는 ${dayBulk.map((r) => `${r.store.replace(/^\(사용중지\)\s*/, '')} ${won(r.net)}(${r.receipts}건)`).join(', ')} 대량 판매가 있었습니다.` + (adj == null ? '' : ` 이를 빼고 비교하면 ${signed(adj)}입니다.`));
  }
  if (dRec != null && dAov != null) s1.push(`구매 건수는 ${dayRec.toLocaleString('ko-KR')}건으로 작년보다 ${versus(dRec).replace('습니다', '고')}, 한 건당 판매금액은 ${Math.abs(dAov * 100).toFixed(1)}% ${dAov >= 0 ? '높습니다' : '낮습니다'}.`);
  s1.push(`유통별로는 ${chan(dayChannels)}입니다.`);
  if (dayUp.length) s1.push(`작년보다 많이 판 매장: ${list(dayUp)}`);
  if (dayDown.length) s1.push(`작년보다 적게 판 매장: ${list(dayDown)}`);
  const s2 = [`${+last.slice(8) === 1 ? '1일 하루' : `1일부터 ${+last.slice(8)}일까지`} 누계는 ${won(monthNet)}입니다.` + (dowYoy == null ? '' : ` 작년 같은 요일 기준으로 ${versus(dowYoy)}.`),
    `유통별 누계는 ${chan(channels)}입니다.`,
    (+last.slice(8) >= dim ? `${+ym.slice(5)}월은 ${won(monthNet)}으로 마감했습니다.` : `지금 추세라면 ${+ym.slice(5)}월은 약 ${won(projected)}으로 마감할 것으로 보입니다.`) + (target ? ` 목표 ${won(target)}의 ${(pace * 100).toFixed(1)}% 수준입니다(현재 달성률 ${(rate * 100).toFixed(1)}%).` : '')];
  const s3 = watch.length ? [`이번 달 누계가 작년보다 5% 넘게 줄어든 매장은 ${watch.length}곳입니다. 줄어든 금액이 큰 순서입니다.`, ...watch.slice(0, 5).map((x) => `${x.store}: 누계 ${won(x.net)}, 작년보다 ${won(Math.abs(x.diff))} 적음(${signed(x.yoy)})${bulkNote(x.code)}`)] : ['이번 달 누계가 작년보다 5% 넘게 줄어든 매장은 없습니다.'];

  const s4 = managers.map((m) => `${m.manager}(${m.stores}개 매장): 전일 ${won(m.day_net)}${m.day_yoy == null ? '' : `(${signed(m.day_yoy)})`}, 이번 달 ${won(m.month_net)}${m.month_yoy == null ? '' : `(${signed(m.month_yoy)}${m.month_yoy_ex_bulk == null ? '' : `, 작년 대량 판매를 빼면 ${signed(m.month_yoy_ex_bulk)}`})`}, 빨간불 매장 ${m.red_count}곳`);

  const headline = `${label} ${won(dayNet)}` + (dayYoy == null ? '' : `, 작년 같은 요일보다 ${signed(dayYoy)}`) + `. 이번 달 누계 ${won(monthNet)}` + (dowYoy == null ? '' : `(${signed(dowYoy)})`);
  const notice = stale ? `어제(${md(shift(today, -1))}) 매출이 아직 올라오지 않아 ${md(last)} 마감 기준으로 정리했습니다.` : '';
  const sections = [{ title: `${label} 마감 매출`, lines: s1 }, { title: '이번 달 흐름', lines: s2 }, { title: '챙겨볼 매장', lines: s3 }, ...(s4.length ? [{ title: '영업담당자별', lines: s4 }] : [])];
  return { date: last, weekday: dow(last), stale, headline, notice, signal, sections, managers, day_net: dayNet, day_yoy: dayYoy, month_net: monthNet, month_yoy: dowYoy };
}
const toText = (r) => [`${r.date} (${r.weekday}) 매출 리포트`, r.headline, r.notice, ...r.sections.map((s) => `\n[${s.title}]\n` + s.lines.map((l) => '- ' + l).join('\n'))].filter(Boolean).join('\n') + '\n';

// 리포트 링크의 비밀 주소 (저장 공간에만 보관, renew=true면 새로 만들어 옛 링크를 막음)
function linkToken(dataDir, renew) {
  const f = path.join(dataDir, '.report_link_token');
  if (!renew) { try { const t = fs.readFileSync(f, 'utf8').trim(); if (t.length === 43) return t; } catch {} }
  const t = crypto.randomBytes(32).toString('base64url');
  fs.mkdirSync(dataDir, { recursive: true }); fs.writeFileSync(f, t, { mode: 0o600 });
  return t;
}
module.exports = { build, toText, linkToken };
