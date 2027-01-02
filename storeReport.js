// 매장 공유용 당월 실적 리포트
// - 매장마다 추측하기 어려운 링크(/s/<매장코드>/<서명>)를 만들어, 비밀번호 없이 그 매장 자료만 보여 줍니다.
// - 서명은 저장 공간에 둔 비밀 값으로 만듭니다. 비밀 값을 새로 만들면 예전 링크는 모두 막힙니다.
// - 다른 매장 이름, 담당자 이름은 보여 주지 않습니다. 같은 유통사 안 순위(숫자)만 보여 줍니다.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const FC = require('./public/forecast.js');

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const won = (v) => v == null || !isFinite(v) ? '—' : Math.abs(v) >= 1e8 ? (v / 1e8).toFixed(2) + '억원' : Math.abs(v) >= 1e4 ? Math.round(v / 1e4).toLocaleString('ko-KR') + '만원' : Math.round(v).toLocaleString('ko-KR') + '원';
const pct = (v) => v == null || !isFinite(v) ? '—' : (v * 100).toFixed(1) + '%';
const signed = (v) => v == null || !isFinite(v) ? '—' : Math.abs(v) < 0.0005 ? '0.0%' : (v >= 0 ? '+' : '') + (v * 100).toFixed(1) + '%';
const tone = (v) => v == null || !isFinite(v) || Math.abs(v) < 0.0005 ? '' : v >= 0 ? 'up' : 'down';
const DOW = '일월화수목금토';
const dow = (d) => DOW[new Date(d + 'T00:00:00Z').getUTCDay()];
const md = (d) => `${+d.slice(5, 7)}월 ${+d.slice(8, 10)}일`;
const shift = (d, n) => new Date(Date.parse(d + 'T00:00:00Z') + n * 864e5).toISOString().slice(0, 10);
// 자료 신선도: 한국 시각 오늘과 기준일(asof) 차이(일). 2일 이상이면 '오래됨'으로 봄(매일 아침 올리면 보통 1일 전).
const todayKST = () => new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10);
const daysOld = (d) => (/^\d{4}-\d{2}-\d{2}$/.test(d || '') ? Math.round((Date.parse(todayKST() + 'T00:00:00Z') - Date.parse(d + 'T00:00:00Z')) / 864e5) : null);
const STALE_DAYS = 2;
const isStale = (d) => { const n = daysOld(d); return n != null && n >= STALE_DAYS; };
const lyDate = (d) => (+d.slice(0, 4) - 1) + d.slice(4);
const cat = (line) => (line === 'Shoes' || line === 'S(임시)' ? '골프화' : line === 'Glove' ? '장갑' : line === 'J line' || line === 'Socks' ? '어패럴' : '기타');
const retailer = (s) => {
  const n = s.store || '', c = /롯데/.test(n) ? '롯데' : /현대/.test(n) ? '현대' : /신세계/.test(n) ? '신세계' : /갤러리아/.test(n) ? '갤러리아' : /AK/.test(n) ? 'AK플라자' : '';
  if (c && (s.type === '백화점' || s.type === '아울렛')) return `${c} ${s.type}`;
  return s.type === '가두점' ? '대리점' : '기타';
};

function secretFile(dataDir) { return path.join(dataDir, '.store_link_secret'); }
function getSecret(dataDir) {
  if (process.env.STORE_LINK_SECRET) return process.env.STORE_LINK_SECRET;
  const f = secretFile(dataDir);
  try { return fs.readFileSync(f, 'utf8').trim(); } catch {}
  return rotateSecret(dataDir);
}
function rotateSecret(dataDir) {
  const s = crypto.randomBytes(32).toString('hex');
  fs.mkdirSync(dataDir, { recursive: true });
  fs.writeFileSync(secretFile(dataDir), s, { mode: 0o600 });
  return s;
}
const sign = (secret, code) => crypto.createHmac('sha256', secret).update('store:' + code).digest('base64url').slice(0, 22);
function verify(secret, code, sig) {
  const a = Buffer.from(sign(secret, code)), b = Buffer.from(String(sig));
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

// 자료 읽기 (load(name) → {head, rows} 또는 null)
function table(load, name) {
  const t = load(name);
  if (!t) return [];
  return t.rows.map((r) => Object.fromEntries(t.head.map((h, i) => [h, r[i]])));
}

function ly0(load, first, last) {
  const a = lyDate(first), b = lyDate(last);
  return table(load, 'ly_store_daily.csv').filter((r) => r.date >= a && r.date <= b);
}

function storeList(load) {
  const cur = table(load, 'store_daily.csv'), by = new Map();
  for (const r of cur) {
    const o = by.get(r.store_code) || { store_code: r.store_code, store: r.store, type: r.type, net: 0 };
    o.net += +r.net || 0; o.store = r.store; o.type = r.type; by.set(r.store_code, o);
  }
  return [...by.values()].filter((s) => !/사용중지/.test(s.store));
}
// 이번 달에 아직 판 적이 없어도 최근 4주에 판 매장까지 (1월 1일처럼 쉬는 날만 있는 월초에 링크가 사라지지 않게). 순위·비교에는 쓰지 않음
function linkStores(load) {
  const list = storeList(load), last = table(load, 'store_daily.csv').reduce((a, r) => (r.date > a ? r.date : a), ''), have = new Set(table(load, 'store_daily.csv').map((r) => r.store_code)), more = new Map();
  if (last) for (const r of table(load, 'hist_store_daily.csv')) if (!have.has(r.store_code) && r.date > shift(last, -28) && r.date < last && !/사용중지/.test(r.store)) more.set(r.store_code, { store_code: r.store_code, store: r.store, type: r.type, net: 0 });
  return list.concat([...more.values()]);
}

// past: 지난달 다시 보기일 때 { all: 지금 자료를 읽는 load }. 월별 추이는 그해 실제 기록을 모두 씁니다
function report(load, code, meta, targetMap, past) {
  const myT = targetMap && targetMap.get ? targetMap.get(code) : null;
  const cur = table(load, 'store_daily.csv');
  const mine = cur.filter((r) => r.store_code === code);
  if (!mine.length) return null;
  const s = { store: mine[mine.length - 1].store, type: mine[mine.length - 1].type };
  const dates = [...new Set(cur.map((r) => r.date))].sort(), first = dates[0], last = dates[dates.length - 1];
  const ym = last.slice(0, 7), y = +ym.slice(0, 4), m = +ym.slice(5, 7), dim = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const sum = (rows, k) => rows.reduce((a, r) => a + (+r[k] || 0), 0);
  const daily = new Map(); for (const r of mine) daily.set(r.date, (daily.get(r.date) || 0) + (+r.net || 0));
  const ly = table(load, 'ly_store_daily.csv').filter((r) => r.store_code === code);
  const lyDaily = new Map(); for (const r of ly) lyDaily.set(r.date, (lyDaily.get(r.date) || 0) + (+r.net || 0));
  const net = sum(mine, 'net'), sales = sum(mine, 'sales'), returns = sum(mine, 'returns'), receipts = sum(mine, 'receipts');
  const lyRange = ly.filter((r) => r.date >= lyDate(first) && r.date <= lyDate(last)), lyNet = sum(lyRange, 'net');
  const lyMonth = sum(ly.filter((r) => r.date.startsWith(lyDate(ym + '-01').slice(0, 7))), 'net');
  // 마감 예상: 대시보드·아침 리포트와 같은 계산 (public/forecast.js)
  const allDays = []; for (let d = first; d <= last; d = shift(d, 1)) allDays.push(d);
  const byDow = new Map(); for (const d of allDays) { const k = dow(d); const o = byDow.get(k) || []; o.push(daily.get(d) || 0); byDow.set(k, o); }
  const avg = (k) => { const v = byDow.get(k) || []; return v.length ? v.reduce((a, b) => a + b, 0) / v.length : net / allDays.length; };
  const pastAll = table(load, 'hist_store_daily.csv').filter((r) => r.date.slice(0, 7) !== ym), mineF = (r) => r.store_code === code;
  const projected = FC.month({ now: FC.sumBy(pastAll.concat(cur), mineF), ly: lyDaily, allNow: FC.sumBy(pastAll.concat(cur)), allLy: FC.sumBy(table(load, 'ly_store_daily.csv')) }, last).projected;
  // 최근 7일
  const w1 = allDays.slice(-7), w0 = w1.map((d) => shift(d, -7));
  const s7 = w1.reduce((a, d) => a + (daily.get(d) || 0), 0), p7 = w0.reduce((a, d) => a + (daily.get(d) || 0), 0);
  const l7 = w1.reduce((a, d) => a + (lyDaily.get(shift(d, -364)) || 0), 0);
  // 같은 유통사 안 순위
  const list = storeList(load), mine2 = list.find((x) => x.store_code === code), grp = retailer(s);
  const peers = list.filter((x) => retailer(x) === grp).sort((a, b) => b.net - a.net), rank = peers.findIndex((x) => x.store_code === code) + 1;
  // 회원
  const mem = table(load, 'member_daily.csv').filter((r) => r.store_code === code);
  const ms = sum(mem, 'member_sales'), ns = sum(mem, 'nonmember_sales'), newMembers = sum(mem, 'new_members');
  // 상품
  const ps = table(load, 'product_store.csv'), mineP = ps.filter((r) => r.store_code === code);
  const prodMap = new Map();
  for (const r of mineP) { const o = prodMap.get(r.product_code) || { name: r.product_name, item: r.item, cat: cat(r.line), qty: 0, net: 0 }; o.qty += +r.qty || 0; o.net += +r.net || 0; prodMap.set(r.product_code, o); }
  // 상품 사진 연결용 ITEM번호 (품번 하나에 색상 여러 개면 매출 가장 큰 색상)
  const imRows = table(load, 'item_map.csv'), imBest = new Map();
  for (const x of imRows) { const n = +x.net || 0, c = imBest.get(x.product_code); if (!c || n > c.n) imBest.set(x.product_code, { no: x.item_no, n }); }
  const itemNoOf = (pc) => (imBest.get(pc) || {}).no || (/^\d{5}$/.test(pc) ? pc : '');
  const best = [...prodMap.entries()].filter(([, p]) => p.net > 0).sort((a, b) => b[1].net - a[1].net).slice(0, 10).map(([pc, p]) => ({ ...p, itemNo: itemNoOf(pc) }));
  const catMap = new Map(); for (const p of prodMap.values()) catMap.set(p.cat, (catMap.get(p.cat) || 0) + p.net);
  const typeOf = new Map(list.map((x) => [x.store_code, x.type]));
  const co = new Map(); for (const r of ps) if (typeOf.get(r.store_code) === s.type) { const o = co.get(r.product_code) || { name: r.product_name, net: 0 }; o.net += +r.net || 0; co.set(r.product_code, o); }
  const soldHere = new Set(mineP.filter((r) => +r.qty > 0).map((r) => r.product_code));
  const missing = [...co].sort((a, b) => b[1].net - a[1].net).slice(0, 15).filter(([pc]) => !soldHere.has(pc)).map(([pc, o]) => ({ name: o.name.replace(/^KR\s*/, ''), itemNo: itemNoOf(pc) }));
  // ── 더 많은 정보 ──
  const by = (rows, kf, vf = (r) => +r.net || 0) => { const m = new Map(); for (const r of rows) { const k = kf(r); m.set(k, (m.get(k) || 0) + vf(r)); } return m; };
  const tag = sum(mine, 'tag'), confirmed = sum(mine, 'confirmed'), qty = sum(mine, 'qty');
  // 주별 (일~토)
  const wk = (d) => shift(d, -new Date(d + 'T00:00:00Z').getUTCDay());
  const weeks = [...by(allDays.map((d) => ({ d })), (x) => wk(x.d), (x) => daily.get(x.d) || 0)].map(([w, v]) => {
    const ds = allDays.filter((d) => wk(d) === w), l = ds.reduce((a, d) => a + (lyDaily.get(shift(d, -364)) || 0), 0);
    return { from: ds[0], to: ds[ds.length - 1], net: v, ly: l };
  });
  // 월별: 그해 1~12월과 작년 1~12월. 진행 중인 달은 작년 같은 날짜까지와 비교(ly)하고, 막대는 작년 한 달 전체(lyFull)
  const Y0 = String(y - 1), all = past ? past.all : load, curAll = past ? table(all, 'store_daily.csv') : cur, cmAll = curAll.reduce((a, r) => (r.date > a ? r.date : a), '');
  const yearRows = table(all, 'hist_store_daily.csv').filter((r) => r.date.slice(0, 4) === ym.slice(0, 4) && r.date.slice(0, 7) !== cmAll.slice(0, 7)).concat(curAll.filter((r) => r.date.slice(0, 4) === ym.slice(0, 4)));
  const hist = table(load, 'hist_store_daily.csv').filter((r) => r.store_code === code && r.date.slice(0, 4) === ym.slice(0, 4) && r.date.slice(0, 7) !== ym);
  const lyYear = ly.filter((r) => r.date.startsWith(Y0)), mon = by(yearRows.filter((r) => r.store_code === code), (r) => r.date.slice(0, 7)), lyMon = by(lyYear, (r) => r.date.slice(0, 7));
  const yLast = yearRows.reduce((a, r) => (r.date > a ? r.date : a), ''), yPart = +yLast.slice(8) < new Date(Date.UTC(+yLast.slice(0, 4), +yLast.slice(5, 7), 0)).getUTCDate() ? yLast.slice(0, 7) : ''; // 아직 진행 중인 달
  const lyCut = yPart ? lyDate(yLast) : lyDate(yLast.slice(0, 7)) + '-31', lyPart = sum(lyYear.filter((r) => r.date.slice(0, 7) === lyCut.slice(0, 7) && r.date <= lyCut), 'net');
  const months = Array.from({ length: 12 }, (_, i) => String(i + 1).padStart(2, '0')).map((k) => { const mm = `${y}-${k}`, full = lyMon.get(`${Y0}-${k}`) || 0;
    return { m: mm, net: mon.has(mm) ? mon.get(mm) : null, ly: mm === yPart ? lyPart : full, lyFull: full, part: mm === yPart, proj: mm === yPart && mm === ym ? projected : null }; });
  const lyYtd = sum(lyYear.filter((r) => r.date <= lyCut), 'net'), ytd = months.reduce((a, x) => a + (x.net || 0), 0);
  // 요일별 평균, 시간대
  const dowAvg = DOW.split('').map((k) => ({ k, v: avg(k), n: (byDow.get(k) || []).length }));
  const hours = [...by(table(load, 'hour_store.csv').filter((r) => r.store_code === code), (r) => +r.hour)].filter(([, v]) => v > 0).sort((a, b) => a[0] - b[0]);
  // 판매 형태
  const st = table(load, 'saletype_store.csv').filter((r) => r.store_code === code);
  const stypes = [...by(st, (r) => r.sale_type)].filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]);
  // 성별·아이템 (작년 같은 날짜와)
  const inLy = (r) => r.date >= lyDate(first) && r.date <= lyDate(last);
  const gi = table(load, 'gender_item_daily.csv').filter((r) => r.store_code === code), lgi = table(load, 'ly_gender_item_daily.csv').filter((r) => r.store_code === code && inLy(r) && r.est !== '1'); // 추정값은 매장 하나로는 오차가 커서 쓰지 않음
  const gen = by(table(load, 'gender_daily.csv').filter((r) => r.store_code === code), (r) => r.gender), lgen = by(lgi, (r) => r.gender);
  const ik = (r) => `${cat(r.line)}·${r.item}`, items = by(gi, ik), litems = by(lgi, ik);
  const itemRows = [...items].filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]).slice(0, 10).map(([k, v]) => ({ k, v, ly: litems.get(k) || 0 }));
  const moves = [...new Set([...items.keys(), ...litems.keys()])].map((k) => ({ k, v: items.get(k) || 0, ly: litems.get(k) || 0 })).filter((x) => !/기타·|ETC|^·/.test(x.k));
  const itemUp = moves.filter((x) => x.ly >= 2e6 && x.v - x.ly >= 2e6 && x.v / x.ly >= 1.5).sort((a, b) => (b.v - b.ly) - (a.v - a.ly))[0] || null;
  const itemDown = moves.filter((x) => x.ly >= 3e6 && x.ly - x.v >= 2e6 && x.v / x.ly <= 0.6).sort((a, b) => (b.ly - b.v) - (a.ly - a.v))[0] || null;
  // 시즌
  const season = [...by(mineP, (r) => r.season || '--')].filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]).slice(0, 5);
  // 회원·비회원
  const mr = sum(mem, 'member_receipts'), nr = sum(mem, 'nonmember_receipts');
  const memb = { maov: mr ? ms / mr : null, naov: nr ? ns / nr : null, newNet: sum(mem, 'new_member_net') };
  // 경쟁 브랜드 (백화점 동업계 자료의 이 점포)
  const comp = table(load, 'competitors.csv').filter((r) => r.store_code === code);
  let compInfo = null;
  if (comp.length) {
    const cm = comp.map((r) => r.month).sort().pop(), v = comp.filter((r) => r.month === cm);
    const b = [...by(v, (r) => r.brand)].map(([k, n]) => ({ k, n, l: v.filter((r) => r.brand === k).reduce((a, r) => a + (+r.ly_net || 0), 0) })).filter((x) => x.n > 0).sort((a, c) => c.n - a.n);
    const T = b.reduce((a, x) => a + x.n, 0), L = b.reduce((a, x) => a + x.l, 0);
    const tm = by(comp, (r) => r.month), om = by(comp.filter((r) => r.brand === '풋조이'), (r) => r.month);
    compInfo = { month: cm, zone: v[0].zone_store, group: v[0].group, T, L, brands: b, rank: b.findIndex((x) => x.k === '풋조이') + 1,
      trend: [...tm.keys()].sort().map((k) => ({ m: k, sh: tm.get(k) ? (om.get(k) || 0) / tm.get(k) : null })) };
  }
  // ── 순위 (같은 유통사 / 같은 유통 형태 / 전체) ──
  const lyBy = by(ly0(load, first, last), (r) => r.store_code), w7s = new Set(w1);
  const recBy = by(cur, (r) => r.store_code, (r) => +r.receipts || 0), salesBy = by(cur, (r) => r.store_code, (r) => +r.sales || 0);
  const memAll = table(load, 'member_daily.csv'), msBy = by(memAll, (r) => r.store_code, (r) => +r.member_sales || 0), nsBy = by(memAll, (r) => r.store_code, (r) => +r.nonmember_sales || 0);
  const w7By = by(cur.filter((r) => w7s.has(r.date)), (r) => r.store_code);
  const metric = (x) => { const c = x.store_code, l = lyBy.get(c) || 0, rc = recBy.get(c) || 0, t = (msBy.get(c) || 0) + (nsBy.get(c) || 0);
    return { net: x.net, yoy: l >= 1e6 ? x.net / l - 1 : null, w7: w7By.get(c) || 0, aov: rc ? (salesBy.get(c) || 0) / rc : null, mem: t ? (msBy.get(c) || 0) / t : null }; };
  const act = list.filter((x) => x.net > 0).map((x) => ({ ...x, mt: metric(x) })), me = act.find((x) => x.store_code === code);
  const tg = (x) => (x.type === '가두점' ? '대리점' : x.type);
  const scopes = (grp === tg(s) || grp === '기타' ? [] : [[grp, act.filter((x) => retailer(x) === grp)]]).concat([[`${tg(s)} 전체`, act.filter((x) => tg(x) === tg(s))], ['전체', act]]);
  const KEYS = [['net', '이번 달 순매출'], ['yoy', '전년 대비 신장률'], ['w7', '최근 7일 매출'], ['aov', '객단가'], ['mem', '회원 매출 비중']];
  const ranks = me ? KEYS.map(([k, label]) => ({ label, v: me.mt[k], k, by: scopes.map(([sn, pool]) => {
    const v = pool.filter((x) => x.mt[k] != null).sort((a, b) => b.mt[k] - a.mt[k]); const i = v.findIndex((x) => x.store_code === code);
    return { sn, rank: i >= 0 ? i + 1 : null, n: v.length }; }) })) : [];
  // 월별 유통사 내 순위
  const ranking = (src) => { const rankTrend = []; for (const mm of [...new Set(src.map((r) => r.date.slice(0, 7)))].sort()) {
    const rows = src.filter((r) => r.date.startsWith(mm)), tot = new Map(), info = new Map();
    for (const r of rows) { tot.set(r.store_code, (tot.get(r.store_code) || 0) + (+r.net || 0)); info.set(r.store_code, r); }
    if (!tot.get(code)) continue;
    const pool = [...tot].filter(([c, v]) => v > 0 && retailer(info.get(c)) === grp).sort((a, b) => b[1] - a[1]);
    rankTrend.push({ m: mm, rank: pool.findIndex(([c]) => c === code) + 1, n: pool.length });
  } return rankTrend; };
  const rankTrend = ranking(yearRows), rankTrendLy = ranking(table(load, 'ly_store_daily.csv').filter((r) => r.date.startsWith(Y0)));
  const tyMap = new Map(daily); for (const x of hist) tyMap.set(x.date, (tyMap.get(x.date) || 0) + (+x.net || 0));
  const hasHist = new Set(hist.map((x) => x.date.slice(0, 7)));
  const sumDays = (a, b) => { let t = 0, ok = true; for (let x = a; x <= b; x = shift(x, 1)) { if (x.slice(0, 7) !== ym && !hasHist.has(x.slice(0, 7))) ok = false; t += tyMap.get(x) || 0; } return ok ? t : null; };
  const sumLy = (a, b) => { let t = 0; for (let x = a; x <= b; x = shift(x, 1)) t += lyDaily.get(shift(x, -364)) || 0; return t; };
  const pwd = shift(last, -7), pwNet = pwd.slice(0, 7) === ym ? (daily.get(pwd) || 0) : hist.filter((x) => x.date === pwd).reduce((a, x) => a + (+x.net || 0), 0);
  const pwHas = pwd.slice(0, 7) === ym || hist.some((x) => x.date.slice(0, 7) === pwd.slice(0, 7));
  // 전일 상세: 구매 고객 수(영수증), 객단가, 반품, 많이 팔린 아이템
  const dsum = (rows, k, dt) => rows.filter((x) => x.date === dt).reduce((a, x) => a + (+x[k] || 0), 0);
  const lyd = shift(last, -364), gq = new Map(), gm = new Map();
  for (const x of gi) { if (x.date === last) gq.set(ik(x), (gq.get(ik(x)) || 0) + (+x.qty || 0)); else gm.set(ik(x), (gm.get(ik(x)) || 0) + (+x.qty || 0)); }
  const nd = Math.max(1, allDays.length - 1), top = [...gq].filter(([k]) => !/기타·|ETC/.test(k)).map(([k, n]) => ({ k, n, avg: (gm.get(k) || 0) / nd })).sort((a, b) => b.n - a.n)[0];
  const catDay = (dt, c, k) => gi.filter((x) => x.date === dt && cat(x.line) === c).reduce((a, x) => a + (+x[k] || 0), 0);
  const shoeMonthQty = gi.filter((x) => x.date !== last && cat(x.line) === '골프화').reduce((a, x) => a + (+x.qty || 0), 0);
  const itY = new Map(); for (const x of gi) if (x.date === last) { const o = itY.get(ik(x)) || { k: ik(x), n: 0, net: 0 }; o.n += +x.qty || 0; o.net += +x.net || 0; itY.set(ik(x), o); }
  const topItems = [...itY.values()].filter((o) => o.net > 0 && !/기타·|ETC/.test(o.k)).sort((a, b) => b.net - a.net).slice(0, 3);
  const yday = { d: last, topItems, app: catDay(last, '어패럴', 'net'), appQ: catDay(last, '어패럴', 'qty'), shoe: catDay(last, '골프화', 'net'), shoeQ: catDay(last, '골프화', 'qty'), shoeAvg: shoeMonthQty / Math.max(1, allDays.length - 1),
    net: daily.get(last) || 0, rc: dsum(mine, 'receipts', last), sales: dsum(mine, 'sales', last), ret: dsum(mine, 'returns', last), retQ: dsum(mine, 'return_qty', last),
    lyRc: dsum(ly, 'receipts', lyd), lySales: dsum(ly, 'sales', lyd), lyNet: lyDaily.get(lyd) || 0, top: top && top.n >= 3 && top.n >= 2 * top.avg ? top : null };
  // ── 목표 대비 진척 (목표 연도와 데이터 연도가 같을 때만) ──
  const tYear = targetMap && targetMap.year;
  let target = null;
  if (myT && myT.m && myT.m[m - 1] > 0 && (!tYear || y === tYear)) {
    const tMonth = myT.m[m - 1], dayNo = +last.slice(8), restDays = Math.max(0, dim - dayNo);
    const remain = Math.max(0, tMonth - net), dailyNeed = restDays > 0 ? remain / restDays : 0;
    const tYtd = myT.m.slice(0, m).reduce((a, b) => a + b, 0); // 1~당월 목표 누적
    target = { month: tMonth, net, rate: tMonth ? net / tMonth : null, remain, projected,
      paceRate: tMonth ? projected / tMonth : null, restDays, dayNo, dailyNeed,
      annual: myT.annual, ytd, ytdTarget: tYtd, annualRate: myT.annual ? ytd / myT.annual : null, mNo: m };
  }
  // ── 익명 벤치마크 + 채널 질 지표 (2단계) ──
  let bench = null;
  if (target) {
    const tgF = (x) => (x.type === '가두점' ? '대리점' : x.type);
    const chanOf = new Map(list.map((x) => [x.store_code, tgF(x)])), myChan = tgF(s);
    const netByStore = by(cur, (r) => r.store_code, (r) => +r.net || 0);
    const rates = [], yoys = [];
    for (const [sc, ch] of chanOf) {
      if (ch !== myChan) continue;
      const tt = targetMap.get(sc); const nx = netByStore.get(sc) || 0;
      if (tt && tt.m[m - 1] > 0 && nx > 0) rates.push(nx / tt.m[m - 1]);
      const l = lyBy.get(sc) || 0; if (l >= 1e6) yoys.push(nx / l - 1);
    }
    const stAll = table(load, 'saletype_store.csv'), nrm = new Map(), tt2 = new Map();
    for (const x of stAll) { const sc = x.store_code, v = +x.net || 0; tt2.set(sc, (tt2.get(sc) || 0) + v); if (x.sale_type === '정상') nrm.set(sc, (nrm.get(sc) || 0) + v); }
    const normShares = [];
    for (const [sc, ch] of chanOf) { if (ch !== myChan) continue; const t = tt2.get(sc) || 0; if (t > 0) normShares.push((nrm.get(sc) || 0) / t); }
    const mean = (a) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : null);
    const myNormal = (tt2.get(code) || 0) > 0 ? (nrm.get(code) || 0) / tt2.get(code) : null;
    const qtarget = myChan === '백화점' ? 0.88 : myChan === '대리점' ? 0.65 : null;
    bench = { chan: myChan,
      rate: { me: target.rate, avg: mean(rates), n: rates.length },
      yoy: { me: lyNet > 0 ? net / lyNet - 1 : null, avg: mean(yoys), n: yoys.length },
      normal: { me: myNormal, avg: mean(normShares), target: qtarget, n: normShares.length } };
  }
  return { code, ...s, first, last, dim, ym, net, tag, ranks, rankTrend, rankTrendLy, y, yLast, yPart, past: !!past, lyRest: Array.from({ length: dim }, (_, i) => `${ym}-${String(i + 1).padStart(2, '0')}`).filter((d) => d > last).map((d) => ({ d, ly: lyDaily.get(shift(d, -364)) || 0 })), itemUp, itemDown, pwd, sumDays, sumLy, yday, pwNet: pwHas ? pwNet : null, confirmed, qty, weeks, months, ytd, lyYtd, dowAvg, hours, stypes, gen, lgen, itemRows, season, memb, compInfo, sales, returns, receipts, lyNet, lyMonth, projected, s7, p7, l7, rank, peers: peers.length, grp, target, bench,
    aov: receipts ? sales / receipts : null, rr: sales ? returns / sales : null, memberShare: ms + ns ? ms / (ms + ns) : null, newMembers,
    days: allDays.map((d) => ({ d, net: daily.get(d) || 0, ly: lyDaily.get(shift(d, -364)) })), best, cats: [...catMap].filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]), missing, updated: meta && meta.uploaded_at };
}

// ── 지난 실적 고르기 ── 이 매장이 판 적 있는 지난달 목록과, 맨 위에 두는 고르는 칸
function soldMonths(load, code, cur) { return [...new Set(table(load, 'hist_store_daily.csv').filter((r) => r.store_code === code && +r.net !== 0 && r.date.slice(0, 7) !== cur).map((r) => r.date.slice(0, 7)))].sort().reverse(); }
function pickNav({ base, cur, m = '', months = [] }) {
  if (!months.length) return '';
  const nm = (x) => `${x.slice(0, 4)}년 ${+x.slice(5)}월`, years = [...new Set(months.map((x) => x.slice(0, 4)))], same = lyDate((m || cur) + '-01').slice(0, 7);
  return `<nav class="pk" aria-label="지난 실적 보기"><label><span>실적 기간</span><select id="pk"><option value=""${m ? '' : ' selected'}>${nm(cur)} (이번 달)</option>${years.map((y) => `<optgroup label="${y}년">${months.filter((x) => x.startsWith(y)).map((x) => `<option value="${x}"${x === m ? ' selected' : ''}>${nm(x)}</option>`).join('')}</optgroup>`).join('')}</select></label>${m ? `<a href="${esc(base)}">이번 달로</a>` : ''}${months.includes(same) ? `<a href="${esc(base)}?m=${same}">작년 ${+same.slice(5)}월 보기</a>` : ''}
<script>document.getElementById('pk').onchange=function(){location.href=${JSON.stringify(base)}+(this.value?'?m='+this.value:'');};</script></nav>`;
}
const CSS = `:root{--bg:#f4f6f9;--panel:#fff;--panel-2:#f8fafc;--fg:#141821;--muted:#5b6473;--line:#e4e8ee;--line-soft:#eef1f5;--accent:#2f5fd0;--accent-2:#4f82f0;--accent-soft:#e9f0fe;--ly:#c0c7d2;--up:#0f8a52;--up-soft:#e4f5ec;--down:#c8372d;--down-soft:#fcebe9;--warn:#c98a00;--warn-soft:#fbf1dc;--shadow:0 1px 2px rgba(17,24,39,.04),0 2px 6px rgba(17,24,39,.05);--shadow-md:0 6px 20px rgba(17,24,39,.09);--r:16px;color-scheme:light}
.goal{padding:18px;border:1px solid var(--accent);border-top-width:5px;border-radius:var(--r);background:var(--panel);box-shadow:var(--shadow-md);word-break:keep-all}
.goal .gh{display:flex;flex-wrap:wrap;align-items:baseline;justify-content:space-between;gap:2px 8px;margin-bottom:2px}
.goal h2{margin:0;font-size:18px;font-weight:700;color:var(--accent)}.goal h2::before{content:none}.goal .gh .muted{font-size:12.5px}
.gtop{display:flex;flex-wrap:wrap;align-items:baseline;justify-content:space-between;gap:0 14px;font-variant-numeric:tabular-nums}
.gm-val{font-size:clamp(33px,9.4vw,46px);font-weight:800;line-height:1.25;letter-spacing:-.03em;white-space:nowrap}
.grate{font-size:15px;font-weight:600;color:var(--muted);white-space:nowrap}.grate b{font-size:clamp(24px,6.6vw,32px);font-weight:800;letter-spacing:-.02em;margin-right:3px}
.gbar{position:relative;height:18px;background:var(--line-soft);border-radius:999px;overflow:hidden;margin:8px 0 12px}
.gbar i{position:absolute;left:0;top:0;bottom:0;border-radius:999px;background:var(--accent);min-width:3px}
.gbar.ahead i{background:var(--up)}
.gstat{display:grid;grid-template-columns:repeat(auto-fit,minmax(90px,1fr));gap:9px;margin-bottom:11px}
.gstat>div{background:var(--panel-2);border:1px solid var(--line);border-radius:12px;padding:8px 10px}
.gstat span{display:block;font-size:12.5px;color:var(--muted);margin-bottom:2px}
.gstat b{font-size:17px;font-variant-numeric:tabular-nums;white-space:nowrap}
.gpace{padding:10px 12px;border-radius:12px;font-size:14px;line-height:1.55}
.gpace.good{background:var(--up-soft);color:var(--fg)}
.gpace.warn{background:var(--warn-soft);color:var(--fg)}
.gyear{margin-top:10px;font-size:13px}
.bm{margin:12px 0;padding:14px 18px;border:1px solid var(--line);border-radius:var(--r);background:var(--panel);box-shadow:var(--shadow)}
.bm h2{margin:0;font-size:17px}
.bm-row{display:grid;grid-template-columns:1.5fr .9fr 1.4fr auto;align-items:center;gap:8px;padding:10px 0;border-top:1px solid var(--line-soft);font-size:13px}
.bm-row:first-of-type{border-top:0}
.bm-lab{color:var(--muted)}
.bm-me{font-size:16px;font-weight:800;text-align:right}
.bm-vs{color:var(--muted);text-align:right}
.bm-gap{font-weight:700;text-align:right;min-width:50px}
.bm-t{display:inline-block;font-size:10px;font-weight:700;padding:1px 6px;border-radius:999px;background:var(--accent-soft);color:var(--accent);margin-left:3px}
.bm-t.gray{background:var(--line-soft);color:var(--muted)}
@media(max-width:520px){.bm-row{grid-template-columns:1fr auto;row-gap:1px}.bm-lab{grid-column:1;grid-row:1}.bm-me{grid-column:2;grid-row:1}.bm-vs{grid-column:1;grid-row:2;text-align:left;font-size:12px}.bm-gap{grid-column:2;grid-row:2}}
@media (prefers-color-scheme:dark){:root{--bg:#0f1116;--panel:#181b21;--panel-2:#1f232b;--fg:#edeff3;--muted:#99a1ad;--line:#2a2f37;--line-soft:#232830;--accent:#6f97ff;--accent-2:#5f8bff;--accent-soft:#1a2334;--ly:#464d58;--up:#3fc483;--up-soft:#14271e;--down:#ff6f62;--down-soft:#2c1917;--warn:#e0ad4b;--warn-soft:#2c2411;--shadow:0 1px 2px rgba(0,0,0,.3),0 2px 8px rgba(0,0,0,.35);--shadow-md:0 8px 26px rgba(0,0,0,.5);color-scheme:dark}}
*{box-sizing:border-box}html,body{margin:0}body{background:var(--bg);color:var(--fg);font-family:"Pretendard","Apple SD Gothic Neo","Malgun Gothic",system-ui,sans-serif;font-size:15px;line-height:1.55;-webkit-font-smoothing:antialiased;text-rendering:optimizeLegibility}
::selection{background:var(--accent-soft)}
main{max-width:880px;margin:0 auto;padding:24px max(16px,env(safe-area-inset-right)) 56px max(16px,env(safe-area-inset-left));display:flex;flex-direction:column;gap:20px}
.hero{display:flex;flex-direction:column;gap:4px}
.hero-top{display:flex;align-items:center;gap:11px}
.hero-logo{height:30px;width:auto;flex:0 0 auto}
.hero-logo-dark{display:none}
@media(prefers-color-scheme:dark){.hero-logo-light{display:none}.hero-logo-dark{display:inline-block}}
h1{margin:0;font-size:26px;font-weight:800;letter-spacing:-.025em}h2{margin:0 0 12px;font-size:17px;font-weight:700;letter-spacing:-.01em;display:flex;align-items:center}
section>h2::before{content:"";flex:0 0 auto;width:4px;height:17px;border-radius:3px;background:var(--accent);margin-right:9px}
.muted{color:var(--muted);font-size:13px}
.lede{font-size:16.5px;line-height:1.62;margin:0}.lede b{font-weight:700;font-variant-numeric:tabular-nums}
.kpis{display:grid;grid-template-columns:repeat(auto-fit,minmax(156px,1fr));gap:12px}
.card{background:var(--panel);border:1px solid var(--line);border-radius:14px;padding:13px 15px;display:flex;flex-direction:column;gap:3px;box-shadow:var(--shadow);transition:transform .15s,box-shadow .15s}
.card:hover{transform:translateY(-2px);box-shadow:var(--shadow-md)}
.card .v{font-size:21px;font-weight:800;font-variant-numeric:tabular-nums;letter-spacing:-.01em}.card .s{font-size:12px;color:var(--muted)}.card .muted{font-weight:600}.card .s b{font-weight:700}
.up{color:var(--up)}.down{color:var(--down)}
.pk{display:flex;flex-wrap:wrap;align-items:flex-end;gap:8px}.pk label{flex:1 1 170px;display:flex;flex-direction:column;gap:4px;font-size:12px;color:var(--muted)}.pk select{font:inherit;font-size:15px;font-weight:600;color:var(--fg);background:var(--panel);border:1px solid var(--line);border-radius:10px;padding:0 12px;min-height:44px;width:100%}
.pk a{display:inline-flex;align-items:center;min-height:44px;box-sizing:border-box;padding:0 14px;border:1px solid var(--line);border-radius:10px;background:var(--panel);color:var(--accent);font-size:14px;font-weight:700;text-decoration:none}.pk select:focus-visible,.pk a:focus-visible{outline:2px solid var(--accent);outline-offset:2px}
.pnote{margin:0;padding:10px 14px;border:1px solid var(--accent);border-radius:10px;background:var(--accent-soft);font-size:14px;word-break:keep-all}
.mb{display:flex;align-items:flex-end;gap:5px;height:170px;border-bottom:1px solid var(--line)}.mb>div{flex:1;height:100%;display:flex;align-items:flex-end;gap:1px;position:relative}.mb i{flex:1;display:block;border-radius:3px 3px 0 0;background:var(--ly)}.mb i.t{background:var(--accent)}.mb i.t.none{background:none}.mb i.p{position:absolute;right:0;bottom:0;width:calc(50% - .5px);background:var(--accent);opacity:.28}
.mbx{display:flex;gap:5px;font-size:11px;color:var(--muted);margin-top:4px}.mbx span{flex:1;text-align:center;white-space:nowrap}
.mtab{margin-top:12px}.mtab>summary{cursor:pointer;font-size:14px;font-weight:700;color:var(--accent);padding:8px 0}.mtab td,.mtab th{white-space:nowrap}
section{background:var(--panel);border:1px solid var(--line);border-radius:var(--r);padding:18px;box-shadow:var(--shadow)}
.bars{display:flex;align-items:flex-end;gap:3px;height:154px;border-bottom:1px solid var(--line);position:relative;padding-top:6px}
.bar{flex:1;position:relative;height:100%;display:flex;align-items:flex-end}.bar i{display:block;width:100%;min-height:3px;background:linear-gradient(180deg,var(--accent-2),var(--accent));border-radius:4px 4px 0 0;transition:opacity .15s}
.bar.we i{opacity:.5}.bar.last i{box-shadow:0 0 0 2px var(--accent-soft)}.bar b{position:absolute;left:-1px;right:-1px;border-top:2px dashed var(--ly)}
.axis{display:flex;gap:3px;font-size:10px;color:var(--muted);margin-top:4px}.axis span{flex:1;text-align:center}
.legend{display:flex;flex-wrap:wrap;gap:14px;font-size:12px;color:var(--muted);margin-top:10px}.legend i{display:inline-block;width:10px;height:10px;border-radius:3px;margin-right:5px;vertical-align:-1px}
.sigc-sw i{display:inline-block;width:10px;height:10px;border-radius:3px;margin:0 4px 0 6px;vertical-align:-1px}
.sigc-sum{display:flex;flex-wrap:wrap;gap:6px 16px;margin:0 0 12px;font-size:13px;color:var(--muted)}.sigc-sum b{font-variant-numeric:tabular-nums}
.sigc{display:grid;grid-template-columns:repeat(7,1fr);gap:5px}
.sigc-h{font-size:11px;font-weight:700;color:var(--muted);text-align:center;padding:1px 0}.sigc-h.sun{color:var(--down)}.sigc-h.sat{color:var(--accent)}
.sigc-c{min-height:58px;border:1px solid var(--line);border-radius:9px;padding:6px;display:flex;flex-direction:column;background:var(--panel-2)}
.sigc-c.empty{border:0;background:transparent;min-height:0}
.sigc-d{font-size:12px;font-weight:700;line-height:1}.sigc-c.sun .sigc-d{color:var(--down)}.sigc-c.sat .sigc-d{color:var(--accent)}
.sigc-v{font-size:12.5px;font-weight:800;font-variant-numeric:tabular-nums;margin-top:auto}
.sigc-y{font-size:11px;font-variant-numeric:tabular-nums;margin-top:1px;color:var(--muted)}
.s-up{background:var(--up-soft);border-color:color-mix(in srgb,var(--up) 40%,var(--line))}
.s-dn{background:var(--down-soft);border-color:color-mix(in srgb,var(--down) 40%,var(--line))}
.s-flat{background:var(--warn-soft);border-color:color-mix(in srgb,var(--warn) 45%,var(--line))}
.s-none{background:var(--panel-2)}.s-none .sigc-d{color:var(--muted)}
@media(max-width:520px){.sigc{gap:3px}.sigc-c{min-height:48px;padding:4px}.sigc-v{font-size:11px}.sigc-y{display:none}}
.rkm td,.rkm th{word-break:keep-all}.rkm td.n{white-space:nowrap}@media(max-width:520px){.rkm :is(th,td){padding:8px 4px}.rkm th{letter-spacing:0}.rkm td:first-child{min-width:74px;line-height:1.4}}
.rkh{margin:18px 0 8px;font-size:15px;font-weight:700}.rkh .muted{font-size:13px;font-weight:400;margin-left:4px}
.rkt{width:100%;table-layout:fixed;border-collapse:collapse;font-variant-numeric:tabular-nums}.rkt :is(th,td){padding:8px 0;text-align:center;white-space:nowrap}.rkt thead th{font-size:12.5px;font-weight:400;color:var(--muted);letter-spacing:0;padding:4px 0}.rkt th:first-child{width:46px;text-align:left;font-size:12.5px;font-weight:600;color:var(--muted)}.rkt td{font-size:15px;font-weight:700}.rkt tbody tr:last-child th{border-bottom:0}.rkn{margin:8px 0 0;font-size:12.5px}
/* 매장 리포트 첫 화면 강조 3단계 */
.rp{--mid:#946200}.rp .hero h1{font-size:19px;font-weight:700}.rp .hero-logo{height:24px}.rp .hero .muted{font-size:12.5px}
.msg{word-break:keep-all}.msg h2{display:block;margin:0;font-size:clamp(35px,9.6vw,54px);font-weight:500;line-height:1.15;letter-spacing:-.035em;font-variant-numeric:tabular-nums}.msg h2 b{font-weight:800;white-space:nowrap}.msg h2 span{font-size:16px;font-weight:700;letter-spacing:0;vertical-align:middle;white-space:nowrap}
.msg .m-ok{color:var(--up)}.msg .m-mid{color:var(--mid)}.msg .m-bad{color:var(--down)}.msg p{margin:8px 0 0;font-size:16px;line-height:1.55;color:var(--muted)}.msg p b{color:var(--fg);font-weight:700;font-variant-numeric:tabular-nums}
.lv2{display:grid;grid-template-columns:1fr 1fr;gap:14px;background:var(--panel);border:1px solid var(--line);border-radius:14px;padding:14px 16px;word-break:keep-all}
.lv2>div,.lv3>div{display:flex;flex-direction:column;gap:2px;min-width:0}.lv2 span,.lv3 span{font-size:12.5px;color:var(--muted)}.lv2 b{font-size:23px;font-weight:700;line-height:1.25;letter-spacing:-.02em;font-variant-numeric:tabular-nums}.lv2 small,.lv3 small{font-size:12px;line-height:1.45;color:var(--muted)}
.lv3{display:grid;grid-template-columns:repeat(auto-fill,minmax(100px,1fr));gap:14px 12px;padding:0 16px;word-break:keep-all}.lv3 b{font-size:16px;font-weight:600;font-variant-numeric:tabular-nums}.lv3 i{font-style:normal;font-weight:600}
.lt{display:inline-block;width:12px;height:12px;border-radius:50%;margin-right:6px;vertical-align:-1px}.lt-r{background:var(--down)}.lt-y{background:#e5ab00}.lt-g{background:var(--up)}.lt-w{font-style:normal}
.ml-top{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:6px 12px;margin:0 0 12px}.ml-top h2{margin:0}.ml-top h2::before{content:"";flex:0 0 auto;width:4px;height:17px;border-radius:3px;background:var(--accent);margin-right:9px}
.ml-yr{display:flex;flex-wrap:wrap;gap:6px}.ml-yr button{font:inherit;font-size:13px;font-weight:600;padding:6px 13px;border:1px solid var(--line);border-radius:999px;background:var(--panel-2);color:var(--muted);cursor:pointer}.ml-yr button[aria-pressed=true]{border-color:var(--accent);background:var(--accent-soft);color:var(--accent)}.ml-yr button:focus-visible{outline:2px solid var(--accent);outline-offset:2px}
.ml-say{margin:0 0 14px;padding:11px 14px;border-radius:12px;border:1px solid;word-break:keep-all}.ml-say b{display:block;font-size:15px;line-height:1.45}.ml-say p{margin:3px 0 0;font-size:14px;line-height:1.55;color:var(--fg)}
.ml-say-r{background:var(--down-soft);border-color:var(--down)}.ml-say-r b,.lt-w-r{color:var(--down)}.ml-say-y{background:var(--warn-soft);border-color:var(--warn)}.ml-say-y b,.lt-w-y{color:var(--mid)}.ml-say-g{background:var(--up-soft);border-color:transparent}.ml-say-g b,.lt-w-g{color:var(--up)}.lv3 small a{color:var(--accent);font-weight:600}
.ml-g{list-style:none;margin:0;padding:0;display:grid;grid-template-columns:repeat(12,1fr);max-width:640px}.ml-g li{position:relative;display:flex;flex-direction:column;align-items:center;gap:4px;min-width:0;margin:0}.ml-g i{display:flex;align-items:center;justify-content:center;width:23px;height:23px;border-radius:50%;font-style:normal;font-size:12px;font-weight:700;line-height:1;color:#fff;font-variant-numeric:tabular-nums}.ml-g i:not([class*=lt-]){border:1px dashed var(--muted);opacity:.5}.ml-g i.lt-y{color:#221a00}.ml-g span{font-size:11px;color:var(--muted);white-space:nowrap}.ml-sr{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%)}.ml-note{margin:10px 0 0;word-break:keep-all}
@media(prefers-color-scheme:dark){.ml-g i{color:#10130f}}
.tools{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:8px}.tools a{display:flex;flex-direction:column;gap:3px;padding:12px 13px;border:1px solid var(--line);border-radius:12px;background:var(--panel);color:var(--fg);text-decoration:none;word-break:keep-all}.tools a:hover,.tools a:focus-visible{border-color:var(--accent)}.tools b{font-size:14px;font-weight:600;color:var(--accent)}.tools em{font-style:normal;font-size:11px;font-weight:500;color:var(--muted)}.tools span{font-size:11.5px;line-height:1.45;color:var(--muted)}.tools strong{color:var(--down);font-weight:600}
@media(prefers-color-scheme:dark){.rp{--mid:#e3b341}}
.smodal{position:fixed;inset:0;z-index:100;display:none;align-items:center;justify-content:center;padding:20px;background:rgba(10,12,16,.55);-webkit-backdrop-filter:blur(2px);backdrop-filter:blur(2px)}
.smodal.show{display:flex}
.smbox{background:var(--panel);border:1px solid var(--line);border-top:5px solid var(--accent);border-radius:18px;max-width:380px;width:100%;padding:26px 24px;text-align:center;box-shadow:var(--shadow-md)}
.smodal.warn .smbox{border-top-color:var(--down)}.smodal.praise .smbox{border-top-color:var(--up)}
.smicon{font-size:40px;line-height:1;margin-bottom:6px}
.smbox h3{margin:0 0 10px;font-size:19px;font-weight:800;letter-spacing:-.01em}
.smodal.warn .smbox h3{color:var(--down)}.smodal.praise .smbox h3{color:var(--up)}
.smbox p{margin:0 0 18px;font-size:14.5px;line-height:1.62;color:var(--fg)}
.smbox button{appearance:none;border:0;border-radius:11px;padding:12px 22px;width:100%;font:inherit;font-size:15px;font-weight:700;cursor:pointer;color:#fff;background:var(--accent)}
.smodal.warn .smbox button{background:var(--down)}.smodal.praise .smbox button{background:var(--up)}
table{width:100%;border-collapse:collapse;font-size:14px}th,td{padding:8px;border-bottom:1px solid var(--line-soft);text-align:left;vertical-align:middle}th{font-size:11px;color:var(--muted);font-weight:700;letter-spacing:.03em;text-transform:uppercase}td.n,th.n{text-align:right;font-variant-numeric:tabular-nums}
tbody tr{transition:background .12s}tbody tr:hover{background:var(--panel-2)}tbody tr:last-child td{border-bottom:0}
.wrap{overflow-x:auto;margin:0 -2px}ul{margin:0;padding-left:1.2em}li{margin:2px 0}
.two{display:grid;grid-template-columns:repeat(auto-fit,minmax(300px,1fr));gap:18px}.two section{min-width:0;box-shadow:none}
.hb{display:flex;flex-direction:column;gap:7px}.hr{display:grid;grid-template-columns:48px 1fr auto;gap:8px;align-items:center;font-size:13px}.ht{height:10px;background:var(--line-soft);border-radius:999px;overflow:hidden}.ht i{display:block;height:100%;background:linear-gradient(90deg,var(--accent-2),var(--accent));border-radius:999px}.hv{color:var(--muted);font-variant-numeric:tabular-nums;font-size:12px;white-space:nowrap}
tr.me td{font-weight:700;background:var(--accent-soft)}
.qt{font-size:11px;color:var(--accent);font-weight:700;letter-spacing:.04em;text-transform:uppercase}
.qs{display:flex;flex-wrap:wrap;gap:7px}.qs span{display:flex;flex-direction:column;gap:1px;min-width:92px;padding:8px 11px;border-radius:10px;background:var(--panel-2);border:1px solid var(--line)}.qs small{font-size:11px;color:var(--muted)}.qs b{font-size:16px;font-weight:700;font-variant-numeric:tabular-nums}.qs em{font-style:normal;font-size:11px;font-weight:600;color:var(--muted);align-self:flex-start;padding:1px 6px;border-radius:999px;background:var(--line-soft)}.qs em.up{color:var(--up);background:var(--up-soft)}.qs em.down{color:var(--down);background:var(--down-soft)}
.qi{font-size:13px;color:var(--muted)}.qp{font-size:13px;color:var(--muted);padding:7px 11px;background:var(--panel-2);border-radius:9px}.qc{border:1px solid var(--line);border-radius:13px;padding:14px;margin-top:11px;display:flex;flex-direction:column;gap:9px;background:var(--panel);transition:border-color .15s,box-shadow .15s}.qc:focus-within{border-color:var(--accent);box-shadow:0 0 0 3px var(--accent-soft)}.qc.done{background:var(--up-soft);border-color:transparent}.qc.done .qq{opacity:.8}.qq{font-weight:600;line-height:1.55}.qq b{display:inline-flex;align-items:center;justify-content:center;min-width:26px;height:22px;padding:0 6px;margin-right:6px;border-radius:7px;background:var(--accent);color:#fff;font-size:12px;font-weight:700;vertical-align:1px}.qa{color:var(--up);font-size:14px;font-weight:500;white-space:pre-wrap}
.qtheme{font-size:18px;font-weight:800;letter-spacing:-.01em;margin:2px 0 6px;padding:11px 15px;border-radius:12px;background:linear-gradient(100deg,var(--accent-soft),transparent 85%);border:1px solid var(--accent-soft)}
details.q-allfold>summary.q-alldone{list-style:none;cursor:pointer;display:flex;align-items:center;gap:8px;padding:12px 14px;background:var(--up-soft);border:1px solid var(--up);border-radius:12px;color:var(--up);font-weight:800;font-size:15px;-webkit-tap-highlight-color:transparent}
details.q-allfold>summary.q-alldone::-webkit-details-marker{display:none}
details.q-allfold>summary.q-alldone .m{font-weight:500;color:var(--muted);font-size:12.5px}
details.q-allfold>summary.q-alldone::after{content:"▸";margin-left:auto;color:var(--up);transition:transform .15s;display:inline-block}
details.q-allfold[open]>summary.q-alldone::after{transform:rotate(90deg)}
details.q-allfold[open]>summary.q-alldone{margin-bottom:12px}
.q-foldbody{display:flex;flex-direction:column;gap:12px}
details.voice-fold>summary.voice-head{list-style:none;cursor:pointer;display:flex;align-items:center;gap:8px;font-size:18px;font-weight:800;letter-spacing:-.01em;padding:4px 0;-webkit-tap-highlight-color:transparent}
details.voice-fold>summary.voice-head::-webkit-details-marker{display:none}
details.voice-fold>summary.voice-head .m{font-weight:500;font-size:12.5px;color:var(--muted)}
details.voice-fold>summary.voice-head::after{content:"▸";margin-left:auto;color:var(--muted);transition:transform .15s;display:inline-block;font-size:14px}
details.voice-fold[open]>summary.voice-head::after{transform:rotate(90deg)}
details.voice-fold[open]>summary.voice-head{margin-bottom:10px}
.q-edit{margin-top:9px}.q-edit>summary{cursor:pointer;font-size:13px;font-weight:700;color:var(--accent);list-style:none;display:inline-block;padding:6px 12px;border:1px solid var(--accent);border-radius:8px;background:var(--accent-soft)}.q-edit>summary::-webkit-details-marker{display:none}.q-edit>summary::before{content:"✎ "}.q-edit[open]>summary{margin-bottom:4px}.q-edit .qc.edit{border:0;background:transparent;box-shadow:none;padding:7px 0 0;margin:0;gap:7px}.q-edit .qc.edit:focus-within{box-shadow:none}
.chips{display:flex;flex-wrap:wrap;gap:7px}.chips input{position:absolute;opacity:0;pointer-events:none}.chips span{display:inline-block;padding:7px 13px;border:1px solid var(--line);border-radius:999px;font-size:14px;cursor:pointer;background:var(--panel-2);transition:all .12s}.chips span:hover{border-color:var(--accent)}.chips input:checked+span{background:var(--accent);border-color:var(--accent);color:#fff}.chips input:focus-visible+span{outline:2px solid var(--accent);outline-offset:1px}
.qc input[name=message],.qc textarea{font:inherit;font-size:15px;color:var(--fg);background:var(--panel-2);border:1px solid var(--line);border-radius:10px;padding:10px 12px;width:100%;box-sizing:border-box;transition:border-color .15s,box-shadow .15s}.qc input[name=message]:focus,.qc textarea:focus{outline:0;border-color:var(--accent);box-shadow:0 0 0 3px var(--accent-soft);background:var(--panel)}.qc textarea{resize:vertical;min-height:68px;line-height:1.5}.qc button{align-self:flex-start;font:inherit;font-weight:700;color:#fff;background:var(--accent);border:0;border-radius:10px;padding:9px 20px;cursor:pointer;box-shadow:var(--shadow);transition:filter .12s,transform .06s}.qc button:hover{filter:brightness(1.08)}.qc button:active{transform:translateY(1px)}
.vbtn{display:inline-flex;align-items:center;gap:6px;font-size:14px;font-weight:700;color:#fff;background:var(--accent);text-decoration:none;border-radius:999px;padding:9px 18px;box-shadow:var(--shadow-md);transition:filter .12s}.vbtn:hover{filter:brightness(1.08)}
#today-q{scroll-margin-top:14px;border-color:var(--accent-soft)}.qbadge{margin-left:auto;font-size:12px;font-weight:700;color:var(--accent);background:var(--accent-soft);padding:3px 11px;border-radius:999px;white-space:nowrap}
.pcell{display:flex;align-items:center;gap:9px}.pth{width:40px;height:40px;object-fit:cover;border-radius:7px;border:1px solid var(--line);flex:0 0 auto;background:var(--bg)}.pth-empty{border-color:transparent;background:transparent}
.plist{list-style:none;padding:0;margin:0;display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px 14px}.plist .pcell{min-width:0}.plist .pcell span{min-width:0;word-break:break-word}
.vf{display:flex;flex-direction:column;gap:10px}.vf label{display:flex;flex-direction:column;gap:4px;font-size:13px;color:var(--muted)}
.vf select,.vf textarea,.vf input{font:inherit;font-size:15px;color:var(--fg);background:var(--panel-2);border:1px solid var(--line);border-radius:10px;padding:10px 12px}
.vf button{align-self:flex-start;font:inherit;font-weight:700;color:#fff;background:var(--accent);border:0;border-radius:10px;padding:10px 20px;cursor:pointer}
.ok{color:var(--up);font-weight:700;background:var(--up-soft);padding:9px 13px;border-radius:10px;margin:0 0 4px}.bad{color:var(--down);font-weight:700;background:var(--down-soft);padding:9px 13px;border-radius:10px;margin:0 0 4px}
.vl{list-style:none;padding:0;margin:0;display:flex;flex-direction:column;gap:11px}.vi{border:1px solid var(--line);border-radius:12px;padding:12px 14px;background:var(--panel-2)}.vh{font-size:12px;color:var(--muted);display:flex;flex-wrap:wrap;align-items:center;gap:5px}.vm{margin-top:5px;white-space:pre-wrap;line-height:1.5}
.vr{margin-top:8px;padding:9px 12px;background:var(--accent-soft);border-radius:9px;font-size:14px}.vs{padding:2px 9px;border-radius:999px;font-size:11px;font-weight:600;background:var(--line-soft);color:var(--muted)}.vs.done{color:var(--up);background:var(--up-soft)}.vs.new{color:var(--accent);background:var(--accent-soft)}.vs.seen{color:var(--muted);background:var(--line-soft)}

.stock-btn{display:flex;flex-direction:column;gap:3px;margin:0 0 20px;padding:14px 16px;border:1px solid var(--accent);border-radius:14px;background:var(--accent-soft);color:var(--accent);font-weight:700;font-size:15px;text-decoration:none;box-shadow:var(--shadow);word-break:keep-all}.stock-btn span{font-weight:500;font-size:12px;color:var(--muted);line-height:1.45}.stock-row .stock-btn{font-size:13.5px;letter-spacing:-.02em;padding:13px 13px}.stock-row .stock-btn span{font-size:11.5px;letter-spacing:0}.stock-btn:active{transform:scale(.995)}
.count-btn{background:var(--accent);color:#fff;border-color:var(--accent)}.count-btn span:not(.count-chip):not(.count-head){color:rgba(255,255,255,.85)}.count-btn .count-head{display:flex;align-items:center;gap:6px;font-size:15px;font-weight:700;color:#fff}.count-chip{flex:none;font-size:11px;font-weight:700;background:rgba(255,255,255,.22);color:#fff;border-radius:999px;padding:1px 8px}
.stock-row{display:grid;grid-template-columns:repeat(auto-fit,minmax(160px,1fr));gap:10px;margin:0 0 20px}
.stock-row .stock-btn{margin:0;height:100%}
.whtag{display:inline-block;font-size:11px;font-weight:700;padding:1px 7px;border-radius:999px;white-space:nowrap;line-height:1.6}.whtag.on{background:var(--up-soft);color:var(--up)}.whtag.inc{background:var(--accent-soft);color:var(--accent)}
.qwarn{display:none;margin:7px 0 0;padding:8px 11px;background:var(--down-soft);color:var(--down);border-radius:9px;font-size:12.5px;font-weight:600;line-height:1.5}
.cmp{display:inline-block;font-size:10px;font-weight:700;padding:1px 5px;border-radius:5px;background:var(--panel-2);color:var(--muted);margin-left:4px;vertical-align:middle;letter-spacing:-.2px}`;

function signalCal(r) {
  const ym = r.ym, year = +ym.slice(0, 4), mon = +ym.slice(5, 7);
  const daysInMonth = new Date(Date.UTC(year, mon, 0)).getUTCDate();
  const firstDow = new Date(Date.UTC(year, mon - 1, 1)).getUTCDay();
  const netMap = new Map(r.days.map((x) => [x.d, x]));
  const soldDays = r.days.filter((x) => x.net !== 0).map((x) => x.d).sort();
  const lastSales = soldDays.length ? soldDays[soldDays.length - 1] : r.last;
  const short = (v) => Math.abs(v) >= 1e8 ? (v / 1e8).toFixed(1) + '억' : Math.abs(v) >= 1e4 ? Math.round(v / 1e4).toLocaleString('ko-KR') + '만' : Math.round(v).toLocaleString('ko-KR');
  const WD = ['일', '월', '화', '수', '목', '금', '토'];
  let up = 0, flat = 0, dn = 0, cells = '';
  for (let i = 0; i < firstDow; i++) cells += '<div class="sigc-c empty"></div>';
  for (let day = 1; day <= daysInMonth; day++) {
    const date = `${ym}-${String(day).padStart(2, '0')}`;
    const rec = netMap.get(date), net = rec ? rec.net : 0;
    const lyNet = rec && rec.ly != null ? rec.ly : null;
    const dowN = new Date(date + 'T00:00:00Z').getUTCDay();
    const sold = !!rec && net !== 0 && date <= lastSales;
    let cls = 'none', yoy = null;
    if (sold && lyNet != null && lyNet > 0) { yoy = net / lyNet - 1; cls = yoy >= 0.05 ? 'up' : (yoy <= -0.05 ? 'dn' : 'flat'); if (cls === 'up') up++; else if (cls === 'dn') dn++; else flat++; }
    const dayCls = dowN === 0 ? ' sun' : (dowN === 6 ? ' sat' : '');
    const ycls = cls === 'up' ? 'up' : (cls === 'dn' ? 'down' : '');
    const tip = sold ? `${md(date)}(${dow(date)}) ${won(net)}${lyNet != null ? ' · 작년 같은 요일 ' + won(lyNet) + ' · ' + signed(yoy) : ''}` : `${md(date)}(${dow(date)}) 무판매·미마감`;
    cells += `<div class="sigc-c s-${cls}${dayCls}" title="${esc(tip)}"><span class="sigc-d">${day}</span>${sold ? `<span class="sigc-v">${esc(short(net))}</span>${yoy != null ? `<span class="sigc-y ${ycls}">${signed(yoy)}</span>` : ''}` : ''}</div>`;
  }
  const head = WD.map((w, i) => `<div class="sigc-h${i === 0 ? ' sun' : (i === 6 ? ' sat' : '')}">${w}</div>`).join('');
  return `<section><h2>매출 신호등 (${r.past ? `${year}년 ${mon}월` : '당월'})</h2>
<p class="muted" style="margin:0 0 8px">날짜별 순매출을 작년 같은 요일(364일 전)과 비교해 칠합니다. <span class="sigc-sw"><i style="background:var(--up)"></i>신장</span><span class="sigc-sw"><i style="background:var(--warn)"></i>보합(±5%)</span><span class="sigc-sw"><i style="background:var(--down)"></i>역신장</span><span class="sigc-sw"><i style="background:var(--line)"></i>무판매·미마감</span></p>
<div class="sigc-sum"><span>신장 <b class="up">${up}일</b></span><span>보합 <b>${flat}일</b></span><span>역신장 <b class="down">${dn}일</b></span></div>
<div class="sigc">${head}${cells}</div></section>`;
}

function streakInfo(r) {
  const comp = r.days.filter((x) => x.net !== 0 && x.ly != null && x.ly > 0).sort((a, b) => (a.d < b.d ? -1 : 1));
  if (comp.length < 3) return null;
  const dir = (x) => { const y = x.net / x.ly - 1; return y >= 0.05 ? 'up' : (y <= -0.05 ? 'dn' : 'flat'); };
  const d0 = dir(comp[comp.length - 1]);
  if (d0 === 'flat') return null;
  let n = 0;
  for (let i = comp.length - 1; i >= 0; i--) { if (dir(comp[i]) === d0) n++; else break; }
  if (n < 3) return null;
  return { kind: d0 === 'dn' ? 'warn' : 'praise', n, from: comp[comp.length - n].d, to: comp[comp.length - 1].d };
}

function streakModal(r) {
  const s = streakInfo(r);
  if (!s) return '';
  const warn = s.kind === 'warn';
  const key = `fjstreak:${r.code}:${r.last}:${s.kind}:${s.n}`;
  const title = warn ? `최근 영업일 ${s.n}일 연속 역신장` : `최근 영업일 ${s.n}일 연속 신장`;
  const body = warn
    ? `${esc(md(s.from))}부터 ${esc(md(s.to))}까지 <b>${s.n}일 연속</b>으로 작년 같은 요일보다 순매출이 낮습니다.<br>재고·진열·고객 응대와 행사 운영을 함께 점검해 주세요.`
    : `${esc(md(s.from))}부터 ${esc(md(s.to))}까지 <b>${s.n}일 연속</b>으로 작년 같은 요일을 넘었습니다.<br>지금 아주 잘하고 계십니다. 이 좋은 흐름을 계속 이어가 주세요!`;
  const btn = warn ? '확인했습니다' : '고맙습니다 🙌';
  const kj = JSON.stringify(key);
  return `<div class="smodal ${warn ? 'warn' : 'praise'}" id="smodal"><div class="smbox" role="dialog" aria-modal="true" aria-labelledby="smtitle"><div class="smicon">${warn ? '⚠️' : '🎉'}</div><h3 id="smtitle">${title}</h3><p>${body}</p><button type="button" id="smok">${btn}</button></div></div>
<script>(function(){var K=${kj};try{if(localStorage.getItem(K))return;}catch(e){}var m=document.getElementById('smodal');if(!m)return;function close(){m.classList.remove('show');document.body.style.overflow='';try{localStorage.setItem(K,'1');}catch(e){}}m.classList.add('show');document.body.style.overflow='hidden';document.getElementById('smok').onclick=close;m.addEventListener('click',function(e){if(e.target===m)close();});document.addEventListener('keydown',function(e){if(e.key==='Escape')close();});})();</script>`;
}

const hbars = (rows) => { const mx = Math.max(1, ...rows.map((x) => x.v));
  return `<div class="hb">${rows.map((x) => `<div class="hr"><span class="hn">${esc(x.k)}</span><span class="ht"><i style="width:${Math.max(0, x.v / mx * 100).toFixed(1)}%"></i></span><span class="hv">${esc(x.t)}</span></div>`).join('')}</div>`; };
const LEG = '<div class="legend"><span><i style="background:var(--accent)"></i>올해</span><span><i style="background:var(--ly)"></i>작년</span></div>';
// 이번 달 색에 맞춘 안내. '부정'이라는 말은 쓰지 않습니다.
const MILE_SAY = {
  r: ['지금 확인해 주세요', '적립과 사용이 구매하신 고객님 번호로 되었는지 판매 내역을 살펴봐 주세요. 본사에서 판매 확인을 요청드릴 수 있습니다.'],
  y: ['빨강 직전입니다', '반품·교환 때 적립 취소와 사용 마일리지 복구를 확인하고, 고객님 확인 없이 적립하거나 사용하지 말아 주세요.'],
  g: ['지금처럼 부탁드립니다', '구매하신 고객님 번호로 적립하고, 사용할 때는 고객님께 꼭 확인해 주세요.'],
};
// 마일리지 신호등 월별 현황: 한 해를 한 줄로. 동그라미 색은 신호등, 숫자는 확인할 건수입니다.
function mileYears(mile) {
  if (!mile) return '';
  const years = [...new Set(mile.months.map((m) => m.slice(0, 4)))].sort().reverse(); if (!years.length) return '';
  const cell = (m) => { const x = mile.by.get(m), mon = +m.slice(5) + '월', t = `${mon} ${x ? `${LIGHT[x.lv]}, 확인할 건 ${x.n ? x.n + '건' : '없음'}${x.high ? ', 사용 비중 높음' : ''}` : '자료 없음'}`;
    return `<li title="${t}"><i class="${x ? 'lt-' + x.lv : ''}" aria-hidden="true">${x && x.n ? x.n : ''}</i><span aria-hidden="true">${mon}</span><span class="ml-sr">${t}</span></li>`; };
  const x = mile.now, say = x ? `<div class="ml-say ml-say-${x.lv}"><b><i class="lt lt-${x.lv}"></i>${+mile.cur.slice(5)}월 ${LIGHT[x.lv]}${x.n ? ` ${x.n}건` : ''} · ${MILE_SAY[x.lv][0]}</b><p>${MILE_SAY[x.lv][1]}</p></div>` : '';
  const panel = (y, i) => `<div class="ml-y" data-y="${y}"${i ? ' hidden' : ''}>${mile.cur.startsWith(y) ? say : ''}<ul class="ml-g">${Array.from({ length: 12 }, (_, k) => cell(`${y}-${String(k + 1).padStart(2, '0')}`)).join('')}</ul></div>`;
  return `<section id="mile"><div class="ml-top"><h2>마일리지 신호등</h2><div class="ml-yr" role="group" aria-label="연도">${years.map((y, i) => `<button type="button" data-y="${y}" aria-pressed="${!i}">${y}년</button>`).join('')}</div></div>${years.map(panel).join('')}
<p class="muted ml-note">숫자는 확인할 건수 · 본사가 매월 점검합니다</p>
<script>(function(){var s=document.getElementById('mile');s.querySelectorAll('.ml-yr button').forEach(function(b){b.addEventListener('click',function(){var y=b.getAttribute('data-y');s.querySelectorAll('.ml-yr button').forEach(function(x){x.setAttribute('aria-pressed',String(x===b));});s.querySelectorAll('.ml-y').forEach(function(p){p.hidden=p.getAttribute('data-y')!==y;});});});})();</script></section>`;
}
function more(r, mile) {
  const g = (a, b) => (b > 0 ? a / b - 1 : null), out = [];
  const ytdY = g(r.ytd, r.lyYtd), mx = Math.max(1, ...r.months.map((x) => Math.max(x.net || 0, x.lyFull, x.proj || 0))), ph = (v) => Math.max(0, v / mx * 100).toFixed(1), T = r.past ? `${r.y}년` : '올해', L = r.past ? `${r.y - 1}년` : '작년';
  const upTo = r.yPart ? `${esc(md(r.yLast))}까지` : `1–${+r.yLast.slice(5, 7)}월`;
  out.push(`<section><h2>월별 추이 (${T} vs ${L})</h2><p class="muted" style="margin:0 0 12px">${T} 누계(${upTo}) ${esc(won(r.ytd))} · ${L} 같은 기간 ${esc(won(r.lyYtd))} · <b class="${tone(ytdY)}">${signed(ytdY)}</b>.${r.months.some((x) => x.proj) ? ' 옅은 막대는 이번 달 마감 예상입니다.' : ''}</p>
<div class="mb" role="img" aria-label="${T}와 ${L}의 1월부터 12월까지 월별 순매출 막대 차트">${r.months.map((x) => `<div title="${+x.m.slice(5)}월 ${T} ${x.net == null ? '자료 없음' : esc(won(x.net))} · ${L} ${esc(won(x.lyFull))}"><i style="height:${ph(x.lyFull)}%"></i>${x.proj ? `<i class="p" style="height:${ph(x.proj)}%"></i>` : ''}<i class="t${x.net == null ? ' none' : ''}" style="height:${ph(x.net || 0)}%${x.net > 0 ? ';min-height:3px' : ''}"></i></div>`).join('')}</div>
<div class="mbx" aria-hidden="true">${r.months.map((x) => `<span>${+x.m.slice(5)}월</span>`).join('')}</div>
<div class="legend"><span><i style="background:var(--accent)"></i>${T}</span><span><i style="background:var(--ly)"></i>${L}</span></div>
<details class="mtab"${r.past ? ' open' : ''}><summary>월별 금액 보기</summary><div class="wrap"><table><thead><tr><th>월</th><th class="n">${T}</th><th class="n">${L}</th><th class="n">전년 대비</th></tr></thead><tbody>${r.months.map((x) => { const v = x.net == null ? null : g(x.net, x.ly); return `<tr><td>${+x.m.slice(5)}월${x.part ? ' <span class="cmp">진행 중</span>' : ''}</td><td class="n">${x.net == null ? '—' : esc(won(x.net))}</td><td class="n">${x.lyFull ? esc(won(x.lyFull)) : '—'}</td><td class="n ${tone(v)}">${signed(v)}</td></tr>`; }).join('')}</tbody></table></div>${r.yPart ? '<p class="muted" style="margin:8px 0 0">진행 중인 달의 전년 대비는 작년 같은 날짜까지와 비교합니다.</p>' : ''}</details></section>`);
  out.push(`<section><h2>주별 매출</h2><div class="wrap"><table><thead><tr><th>주</th><th class="n">순매출</th><th class="n">작년 같은 요일</th><th class="n">전년 대비<span class="cmp">동요일</span></th></tr></thead><tbody>${r.weeks.map((w) => { const y = g(w.net, w.ly); return `<tr><td>${esc(md(w.from))} ~ ${esc(md(w.to))}</td><td class="n">${esc(won(w.net))}</td><td class="n">${esc(won(w.ly))}</td><td class="n ${tone(y)}">${signed(y)}</td></tr>`; }).join('')}</tbody></table></div></section>`);
  const bestH = r.hours.slice().sort((a, b) => b[1] - a[1]).slice(0, 3).map(([h]) => `${h}시`).join(', ');
  out.push(`<div class="two"><section><h2>요일별 하루 평균</h2>${hbars(r.dowAvg.map((x) => ({ k: x.k, v: x.v, t: `${won(x.v)} (${x.n}일)` })))}</section>
${r.hours.length ? `<section><h2>시간대별 매출</h2><p class="muted" style="margin:0 0 8px">많이 파는 시간: ${esc(bestH || '—')}</p>${hbars(r.hours.map(([h, v]) => ({ k: `${h}시`, v, t: `${won(v)} · ${pct(r.net ? v / r.net : null)}` })))}</section>` : ''}</div>`);
  out.push(`<section><h2>아이템별 매출 상위 10</h2><div class="wrap"><table><thead><tr><th>카테고리·아이템</th><th class="n">순매출</th><th class="n">비중</th><th class="n">작년 같은 기간</th><th class="n">전년 대비<span class="cmp">동기간</span></th></tr></thead><tbody>${r.itemRows.map((x) => { const y = g(x.v, x.ly); return `<tr><td>${esc(x.k)}</td><td class="n">${esc(won(x.v))}</td><td class="n">${pct(r.net ? x.v / r.net : null)}</td><td class="n">${x.ly ? esc(won(x.ly)) : '—'}</td><td class="n ${tone(y)}">${x.ly ? signed(y) : r.lgen.size ? '신규' : '—'}</td></tr>`; }).join('')}</tbody></table></div>${r.lgen.size || !(r.lyNet > 0) ? '' : '<p class="muted">작년 아이템별 자료가 없어 비교하지 않았습니다.</p>'}</section>`);
  const gT = [...r.gen.values()].reduce((a, b) => a + Math.max(0, b), 0), lT = [...r.lgen.values()].reduce((a, b) => a + Math.max(0, b), 0);
  const genL = ['남성', '여성'].map((k) => { const sh = gT ? (r.gen.get(k) || 0) / gT : null, lsh = lT ? (r.lgen.get(k) || 0) / lT : null; return `<li><b>${k}</b> ${esc(won(r.gen.get(k) || 0))} · ${pct(sh)}${lsh != null ? ` (작년 ${pct(lsh)})` : ''}</li>`; }).join('');
  const disc = r.tag ? 1 - r.net / r.tag : null;
  out.push(`<div class="two"><section><h2>성별 · 시즌</h2><ul>${genL}</ul><p class="muted" style="margin:10px 0 4px">시즌(상품 년도) 비중</p><ul>${r.season.map(([k, v]) => `<li>${esc(k)} ${pct(r.net ? v / r.net : null)} · ${esc(won(v))}</li>`).join('')}</ul></section>
<section><h2>판매 형태 · 할인</h2><p class="muted" style="margin:0 0 8px">평균 할인율 ${pct(disc)} (TAG가 대비) ${r.confirmed ? `· 확정금액 ${esc(won(r.confirmed))} ` : ''} · 판매 수량 ${r.qty.toLocaleString('ko-KR')}개</p><ul>${r.stypes.map(([k, v]) => `<li>${esc(k)} ${pct(r.net ? v / r.net : null)} · ${esc(won(v))}</li>`).join('')}</ul></section></div>`);
  out.push(`<section><h2>회원 · 비회원</h2><ul><li>회원 매출 비중 ${pct(r.memberShare)} · 회원 객단가 ${esc(won(r.memb.maov))} · 비회원 객단가 ${esc(won(r.memb.naov))}</li><li>신규 가입 ${r.newMembers.toLocaleString('ko-KR')}명 · 신규 가입 고객 매출 ${esc(won(r.memb.newNet))}</li></ul></section>`);
  out.push(mileYears(mile));
  const c = r.compInfo;
  if (c) {
    const o = c.brands.find((x) => x.k === '풋조이'), sh = o && c.T ? o.n / c.T : null, lsh = o && c.L ? o.l / c.L : null;
    out.push(`<section><h2>경쟁 브랜드 (${esc(c.group)} ${esc(c.zone)} · ${+c.month.slice(5)}월)</h2><p class="muted" style="margin:0 0 8px">백화점 동업계 매출 자료 기준입니다. 풋조이 <b>${c.rank ? `${c.brands.length}개 브랜드 중 ${c.rank}위` : '자료 없음'}</b> · 점유율 ${pct(sh)}${lsh != null ? ` (작년 ${pct(lsh)})` : ''}</p>
<div class="wrap"><table><thead><tr><th class="n">순위</th><th>브랜드</th><th class="n">매출</th><th class="n">점유율</th><th class="n">전년 대비</th></tr></thead><tbody>${c.brands.slice(0, 10).concat(c.rank > 10 ? [o] : []).map((x) => { const y = g(x.n, x.l); return `<tr${x.k === '풋조이' ? ' class="me"' : ''}><td class="n">${c.brands.indexOf(x) + 1}</td><td>${esc(x.k)}</td><td class="n">${esc(won(x.n))}</td><td class="n">${pct(c.T ? x.n / c.T : null)}</td><td class="n ${tone(y)}">${x.l ? signed(y) : '—'}</td></tr>`; }).join('')}</tbody></table></div>
<p class="muted" style="margin:10px 0 4px">풋조이 점유율 월별: ${c.trend.map((x) => `${+x.m.slice(5)}월 ${pct(x.sh)}`).join(' · ')}</p></section>`);
  }
  return out.join('\n');
}

// ── 오늘의 질문: 마지막 마감일 숫자에 맞춰 매장마다 자동으로 (최대 3개) ──
const A = {
  up: ['단체·큰 구매 고객', '행사 효과', '신상품 반응', '날씨·유동 인구', '직원 추천 판매', '기타'],
  down: ['휴무·단축 영업', '방문객 감소', '재고·사이즈 부족', '경쟁사 행사', '인력 부족', '기타'],
  itemUp: ['신상품 디자인', '가격·행사', '진열 위치', '날씨', '직원 추천', '기타'],
  itemDown: ['재고 부족', '시즌 영향', '가격', '진열 위치', '경쟁사', '기타'],
  miss: ['재고 없음', '사이즈 없음', '진열 안 됨', '고객 반응 없음', '이미 팔렸음(자료 늦음)', '기타'],
  ret: ['의류 사이즈', '골프화 사이즈·발볼', '하자·품질', '단순 변심', '교환 대기', '기타'],
  comp: ['할인 행사', '사은품', '신상품', '매장 확장·이동', '잘 모름'],
  any: ['다운·아우터', '니트·스웨터', '팬츠', '골프화', '장갑·용품', '기타'],
  plan: ['진열·VMD 바꾸기', '회원 연락·문자', '재고 요청', '행사 준비', '직원 교육', '기타'],
  size: ['S·M 부족', 'L 부족', 'XL 이상 부족', '컬러 부족', '부족 없음', '기타'],
  member: ['대부분 가입', '절반 정도 가입', '거절이 많음', '권하지 못함', '기타'],
  wish: ['특정 사이즈', '특정 컬러', '골프화', '장갑·용품', '신상품', '없음'],
  compNow: ['할인 행사', '사은품', '신상품 입고', '매장 리뉴얼', '없음', '잘 모름'],
  weekend: ['인력', '재고·사이즈', '행사물·사은품', '없음', '기타'],
  fuStock: ['다운·아우터', '니트·스웨터', '팬츠', '골프화', '장갑·용품', '기타'],
  fuComp: ['10% 이하 할인', '20% 이상 할인', '사은품 증정', '1+1·세트', '기타'],
  fuVisit: ['회원 문자·쿠폰', '행사·사은품', 'POP·진열', '백화점 행사 연계', '기타'],
  fuStaff: ['평일 오전', '평일 오후', '주말', '행사 기간', '기타'],
  fuGood: ['같은 행사 다시', '고객 재방문 연락', '같은 상품 추가 입고', '다른 매장에 공유', '기타'],
  fuReply: ['해결됨', '진행 중', '아직 안 됨', '기타'],
};
// ── 오늘의 질문: 전일 마감 매출로 현황 파악 (모두 어제에 대한 질문, 버튼 하나로 답) ──
A.traffic = ['훨씬 많았음', '조금 많았음', '평소와 비슷', '조금 적었음', '훨씬 적었음'];
A.lost = ['의류 사이즈·컬러 없음', '골프화 사이즈·발볼 없음', '가격 부담', '둘러보기만 함', '경쟁사로 감', '놓친 판매 없음'];
A.shoeZero = ['사이즈·발볼 결품', '시착 권유 못함', '고객이 안 찾음', '가격 부담', '경쟁사 골프화로 감', '기타'];
A.shoeUp = ['신모델 반응', '스파이크리스 인기', '시착·피팅 권유', '행사·사은품', '의류 구매 고객 추가 구매', '기타'];
A.plan = ['행사·사은품', '회원 문자·연락', '골프화 시착·피팅 권유', '아우터 코디 진열', '인력·재고 보강', '특별히 없음'];
A.risk = ['인력 부족', '재고·사이즈 부족', '날씨', '경쟁사 행사', '백화점 행사 없음', '없음'];
A.hope = ['다운·아우터', '니트·스웨터', '팬츠', '골프화 스파이크리스', '골프화 스파이크', '장갑·용품'];
A.focus = ['골프화 시착·피팅 권유', '상·하의 코디 제안', '회원 연락·문자', '진열·VMD 바꾸기', '재고 요청·정리', '기타'];
// 채널별 어제 상황 답 (오른 날 / 내린 날)
const CH = {
  백화점: { up: ['백화점 사은행사·이벤트', 'VIP·단골 방문', '신상품 반응', '골프화 동반 구매', '큰 구매 고객', '기타'], down: ['방문객이 적었음', '사이즈·컬러 결품', '백화점 행사 없음', '경쟁사 행사', '인력 부족', '기타'] },
  아울렛: { up: ['이월상품 가격 반응', '주말·나들이 고객', '행사 매대 효과', '골프화 동반 구매', '큰 구매 고객', '기타'], down: ['방문객이 적었음', '인기 사이즈 결품', '이월 물량 부족', '경쟁사 행사', '인력 부족', '기타'] },
  가두점: { up: ['단골·지인 방문', '연습장·골프장 고객', '라운드 앞둔 구매', '골프화 동반 구매', '행사 효과', '기타'], down: ['방문객이 적었음', '날씨·비시즌', '사이즈·컬러 결품', '경쟁사 행사', '인력 부족', '기타'] },
};
const chOf = (t) => CH[t] || CH['가두점'];
A.done = ['다 했음', '절반쯤 했음', '시작 못 함'];
// 객수(구매 고객)·객단가 4가지 경우별 답
const QUAD = {
  dd: ['방문객 자체가 적었음', '저가 상품 위주 판매', '할인 상품 위주', '재고·사이즈 부족', '기타'],
  du: ['큰 구매 고객이 있었음', '아우터 위주 판매', '방문객이 적었음', '기타'],
  ud: ['행사·할인 효과', '소품·용품 위주', '신규 고객이 많았음', '기타'],
  uu: ['행사 효과', '단골 방문', '단체·큰 구매', '신상품 반응', '기타'],
};
const QTXT = { dd: '구매 고객도 1인당 구매도 줄었어요.', du: '구매 고객은 줄었지만 1인당 구매는 늘었어요.', ud: '구매 고객은 늘었지만 1인당 구매는 줄었어요.', uu: '구매 고객도 1인당 구매도 늘었어요.' };
const itemName = (k) => k.replace('·', ' ');
// 구매율 구간 (매장에 들어온 고객 대비 구매 고객)
const CONV = [['구매율 80% 이상', 1.2], ['구매율 약 50%', 2], ['구매율 약 33%', 3], ['구매율 25% 이하', 4]];

// 질문은 월·목에만(화·수·금·토·일 패스). 월=주말 매출+상품 반응, 목=매출+주말 계획. FJ 매장 단톡방용.
function questions(r, past = []) {
  const d0 = r.days[r.days.length - 1], wd = new Date(shift(d0.d, 1) + 'T00:00:00Z').getUTCDay(); // 답하는 날 요일(0일~6토)
  if (![1, 4].includes(wd)) return []; // 월·목만 질문 (화·수·금·토·일: 질문 없음)
  const y = r.yday, yn = `${dow(y.d)}요일`, qs = [];
  // 전주 동요일(또는 전주 주말) 대비 방향을 문장으로
  const dir = (cur, base) => { if (!(base > 0)) return null; const d = cur / base - 1; return Math.abs(d) < 0.03 ? { near: true } : { w: `${pct(Math.abs(d))} ${d > 0 ? '늘었어요' : '줄었어요'}` }; };
  if (wd === 1) { // 월: Q1 주말 매출 / Q2 상품 반응
    const sun = y.d, sat = shift(sun, -1), we = r.sumDays(sat, sun), wePw = r.sumDays(shift(sat, -7), shift(sun, -7)), dt = dir(we, wePw);
    const q1 = !(we > 0) ? '지난 주말(토·일) 매출 자료가 아직 없어요. 어떤 사정이 있었는지 알려주세요.'
      : `지난 주말(토·일) 순매출은 ${won(we)}으로 ${dt ? (dt.near ? `전주 주말(${won(wePw)})과 비슷해요` : `전주 주말(${won(wePw)})보다 ${dt.w}`) : '집계됐어요'}. 방문객·구매 건수·객단가·단체 구매 중 매출에 가장 크게 영향을 준 요인과 현장 사례를 알려주세요.`;
    qs.push({ key: 'wkSales', theme: '주말 매출과 현장 현황', tag: '매출', cat: '고객 반응', stats: weekendStats(r), q: q1 });
    qs.push({ key: 'wkProduct', tag: '상품 반응', cat: '상품·재고',
      q: '골프화·어패럴에서 구매가 늘어난 상품과, 문의는 많았지만 판매가 부진했던 상품은 무엇인가요? 상품명과 구매·미구매 이유를 각각 알려주세요.' });
  } else { // 목: Q1 전일(수) 매출 / Q2 주말 계획
    const dt = dir(y.net, r.pwNet);
    const q1 = y.net <= 0 ? `어제(${yn}) 순매출이 없었어요. 어떤 사정이 있었는지 알려주세요.`
      : dt ? `어제(${yn}) 순매출은 ${won(y.net)}으로 ${dt.near ? `전주 ${yn}(${won(r.pwNet)})와 비슷해요` : `전주 ${yn}(${won(r.pwNet)})보다 ${dt.w}`}. 매장에서 느낀 가장 큰 이유는 무엇인가요?`
      : `어제(${yn}) 순매출은 ${won(y.net)}입니다. 매장에서 느낀 가장 큰 이유(잘된 점·아쉬운 점)는 무엇인가요?`;
    qs.push({ key: 'daySales', theme: `${yn} 매출과 주말 계획`, tag: '매출', cat: '고객 반응', stats: dayStats(r), q: q1 });
    qs.push({ key: 'wkPlan', tag: '주말 계획', cat: '행사·판촉',
      q: '이번 주말 집중 판매할 상품 1~2개와 상품별 실행 계획을 알려주세요. 전면 진열·코디/세트 제안·고객 재안내 중 무엇을 할지 적고, 금요일까지 필요한 본사 지원이 있으면 가장 시급한 한 가지를 남겨주세요.' });
  }
  return qs.map((x) => ({ ...x, qdate: y.d }));
}
// 지난 주말(토·일) 매출 요약
function weekendStats(r) {
  const sun = r.yday.d, sat = shift(sun, -1);
  const we = r.sumDays(sat, sun), weLy = r.sumLy(sat, sun), wePw = r.sumDays(shift(sat, -7), shift(sun, -7));
  return [['주말(토·일)', we > 0 ? won(we) : '—', weLy > 0 ? `작년 ${signed(we / weLy - 1)}` : ''],
    ['전주 주말', wePw > 0 ? won(wePw) : '—', wePw > 0 && we > 0 ? signed(we / wePw - 1) : '']];
}
// 어제(전일) 매출 요약
function dayStats(r) {
  const y = r.yday, pw = r.pwNet;
  return [['매출', won(y.net), y.lyNet > 0 ? `작년 ${signed(y.net / y.lyNet - 1)}` : ''],
    ['전주 같은 요일', pw > 0 ? won(pw) : '—', pw > 0 ? signed(y.net / pw - 1) : ''],
    ['구매 고객', `${y.rc}명`, y.lyRc > 0 ? `작년 ${y.lyRc}명` : '']];
}


// 다른 매장(같은 유통 형태) 답 분포: 3곳 이상 답했을 때만, 매장 이름 없이
function peerLine(fb, x) {
  const v = (fb.peers || []).filter((p) => p.qkey === x.key);
  if (v.length < 3) return `<div class="qp">다른 ${esc(fb.peerLabel || '매장')} 답은 3곳 이상 답하면 여기 보여 드려요.</div>`;
  const cnt = new Map(); v.forEach((p) => cnt.set(p.choice, (cnt.get(p.choice) || 0) + 1));
  const top = [...cnt].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([c, n]) => `${esc(c)} ${Math.round(n / v.length * 100)}%`).join(' · ');
  return `<div class="qp">다른 ${esc(fb.peerLabel || '매장')} ${v.length}곳 답: ${top}</div>`;
}
function convTrend(fb) {
  const v = fb.list.filter((x) => x.qkey === 'conv' && CONVP[x.choice]).sort((a, b) => a.qdate.localeCompare(b.qdate)).slice(-7);
  if (v.length < 2) return '';
  return `<p class="muted" style="margin:12px 0 0">우리 매장 추정 구매율 (들어온 고객 중 산 고객): ${v.map((x) => `${+x.qdate.slice(5, 7)}/${+x.qdate.slice(8)} 약 ${CONVP[x.choice]}%`).join(' · ')}</p>`;
}
const CONVP = { '구매율 80% 이상': 85, '구매율 약 50%': 50, '구매율 약 33%': 33, '구매율 25% 이하': 20 };
// 대충 입력 soft 경고: 너무 짧음(10자 미만)·"없음/특이사항없음/동일" 류·다른 질문과 같은 답이면 한 번 경고(제출은 다시 누르면 허용)
const QGUARD_JS = "(function(){var fil=/^(없음|특이사항없음|동일|없어요|없습니다|무|해당없음|na|n\\/a|x|\\.|-|·)+$/i;var fs=[].slice.call(document.querySelectorAll('form.qc'));fs.forEach(function(f){var ta=f.querySelector('textarea[name=message]');if(!ta)return;f.addEventListener('submit',function(e){var v=(ta.value||'').trim();if(f.dataset.warned==='1'){return;}var others=fs.filter(function(x){return x!==f;}).map(function(x){var t=x.querySelector('textarea[name=message]');return t?(t.value||'').trim():'';});var dup=v.length>0&&others.indexOf(v)>=0;var comp=v.replace(/\\s/g,'');var thin=comp.length>0&&comp.length<10;var fill=comp.length>0&&fil.test(comp);if(!(thin||fill||dup)){return;}e.preventDefault();f.dataset.warned='1';var w=f.querySelector('.qwarn');if(!w){w=document.createElement('div');w.className='qwarn';ta.parentNode.insertBefore(w,ta.nextSibling);}w.textContent=dup?'다른 질문과 같은 답이에요. 질문에 맞게 구체적으로 적어 주시면 큰 도움이 됩니다. (그래도 등록하려면 다시 눌러 주세요)':'조금만 더 구체적으로 적어 주시면 큰 도움이 됩니다 — 상품명·고객 반응·사유 등. (그래도 등록하려면 다시 눌러 주세요)';w.style.display='block';});ta.addEventListener('input',function(){var w=f.querySelector('.qwarn');if(w)w.style.display='none';});});})();";
function questionSec(fb) {
  const qs = fb.questions || [];
  if (!qs.length) return '';
  const done = new Map(fb.list.filter((x) => x.qkey).map((x) => [`${x.qdate}|${x.qkey}`, x]));
  let qn = 0;
  const total = qs.length, ansN = qs.filter((x) => done.get(`${x.qdate}|${x.key}`)).length;
  const qcards = qs.map((x) => {
    const a = done.get(`${x.qdate}|${x.key}`);
    const st = x.stats ? `<div class="qs">${x.stats.map(([k, v, dd]) => `<span><small>${esc(k)}</small><b>${esc(v)}</b>${dd ? `<em class="${/\+\d/.test(dd) ? 'up' : /-\d/.test(dd) ? 'down' : ''}">${esc(dd)}</em>` : ''}</span>`).join('')}</div>` : '';
    const lead = `<b>Q${++qn}.</b> `;
    if (a) {
      const raw = a.text || a.message || a.choice || '', av = esc(raw);
      const editForm = `<details class="q-edit"><summary>수정하기</summary><form method="post" action="${esc(fb.action)}" class="qc edit"><input type="hidden" name="qkey" value="${esc(x.key)}"><input type="hidden" name="qdate" value="${esc(x.qdate)}"><input type="hidden" name="question" value="${esc(x.q)}"><input type="hidden" name="category" value="${esc(x.cat)}"><textarea name="message" rows="3" maxlength="1000" placeholder="1~2줄로 적어 주세요">${av}</textarea><button type="submit">수정 등록</button></form></details>`;
      return `<div class="qc done"><div class="qt">${esc(x.tag || '')}</div>${st}<div class="qq">${lead}${esc(x.q)}</div><div class="qa">✓ 답변함${av ? ': ' + av : ''}</div>${editForm}</div>`;
    }
    return `<form method="post" action="${esc(fb.action)}" class="qc"><input type="hidden" name="qkey" value="${esc(x.key)}"><input type="hidden" name="qdate" value="${esc(x.qdate)}"><input type="hidden" name="question" value="${esc(x.q)}"><input type="hidden" name="category" value="${esc(x.cat)}">
<div class="qt">${esc(x.tag || '')}</div>${st}<div class="qq">${lead}${esc(x.q)}</div><textarea name="message" rows="3" maxlength="1000" placeholder="1~2줄로 적어 주세요"></textarea><button type="submit">등록</button></form>`;
  }).join('');
  const theme = (qs.find((x) => x.theme) || {}).theme || '';
  const allDone = total > 0 && ansN === total; // 모두 답하면 접어둠 (눌러서 보기·수정)
  const qblock = allDone
    ? `<details class="q-allfold"><summary class="q-alldone">✅ 오늘의 질문 모두 답변 완료 <span class="m">${ansN}/${total} · 눌러서 보기·수정</span></summary><div class="q-foldbody">${qcards}</div></details>`
    : qcards;
  const intro = allDone ? '' : `<p class="muted" style="margin:0 0 10px">질문별로 1~2줄씩 적어 주세요. 상품명과 실제 판매·상담 사례를 중심으로 적으면 됩니다.</p>`;
  return `<section id="today-q"><h2>오늘의 질문 <span class="muted" style="font-weight:400;margin-left:2px">· ${esc(md(qs[0].qdate))} 마감 기준</span><span class="qbadge">${ansN}/${total} 답변</span></h2>${theme ? `<div class="qtheme">${esc(theme)}</div>` : ''}${intro}${fb.sent === 'ok' ? '<p class="ok">✓ 등록되었습니다.</p>' : fb.sent === 'err' ? '<p class="bad">내용을 적은 뒤 다시 눌러 주세요.</p>' : ''}${qblock}${convTrend(fb)}<script>${QGUARD_JS}</script></section>`;
}
function voiceSec(fb) {
  const when = (t) => new Date(t).toLocaleString('ko-KR', { timeZone: 'Asia/Seoul', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });
  const items = fb.list.slice().reverse().slice(0, 10).map((x) => `<li class="vi"><div class="vh"><b>${esc(x.category)}</b> · ${esc(when(x.at))}${x.name ? ' · ' + esc(x.name) : ''} <span class="vs ${esc(x.status)}">${esc(fb.status[x.status] || '')}</span></div>${x.question ? `<div class="vh">Q. ${esc(x.question)}</div>` : ''}<div class="vm">${esc(x.message)}</div>${x.reply ? `<div class="vr"><b>본사 답변</b> ${esc(x.reply)}</div>` : ''}</li>`).join('');
  const n = Math.min(10, fb.list.length);
  return items ? `<section id="voice"><details class="voice-fold"><summary class="voice-head">지난 답변과 본사 답변 <span class="m">· ${n}개 · 눌러서 보기</span></summary><ul class="vl">${items}</ul></details></section>` : '';
}

function rankSec(r) {
  if (!r.ranks.length) return '';
  const fmt = (k, v) => (k === 'yoy' ? signed(v) : k === 'mem' ? pct(v) : won(v));
  const head = r.ranks[0].by.map((b) => `<th class="n">${esc(b.sn)} (${b.n}개)</th>`).join('');
  const rows = r.ranks.map((x) => `<tr><td>${esc(r.past ? x.label.replace('이번 달', '한 달').replace('최근', '마지막') : x.label)}</td><td class="n">${esc(fmt(x.k, x.v))}</td>${x.by.map((b) => `<td class="n">${b.rank ? `<b class="${b.rank <= Math.ceil(b.n / 4) ? 'up' : b.rank > b.n - Math.ceil(b.n / 4) ? 'down' : ''}">${b.rank}위</b>` : '—'}</td>`).join('')}</tr>`).join('');
  // 월별 순위: 한 해에 한 줄, 1~12월 칸을 맞춰 위아래로 비교
  const yrs = [[r.y, r.rankTrend], [r.y - 1, r.rankTrendLy]].filter((x) => x[1].length);
  const line = ([y, v]) => { const by = new Map(v.map((t) => [+t.m.slice(5), t])); return `<tr><th scope="row">${y}년</th>${Array.from({ length: 12 }, (_, i) => { const t = by.get(i + 1), q = t && Math.ceil(t.n / 4); return t ? `<td class="${t.rank <= q ? 'up' : t.rank > t.n - q ? 'down' : ''}" title="${y}년 ${i + 1}월 ${t.n}개 중 ${t.rank}위">${t.rank}</td>` : '<td class="muted">·</td>'; }).join('')}</tr>`; };
  const cnt = ([y, v]) => { const a = Math.min(...v.map((t) => t.n)), b = Math.max(...v.map((t) => t.n)); return `${y}년 ${a === b ? a : `${a}~${b}`}개`; };
  const n = r.ranks[0].by[0];
  return `<section><h2>항목별 순위</h2><p class="muted" style="margin:0 0 8px;word-break:keep-all">${r.past ? '그 달' : '이번 달'} 매출이 있는 FJ 매장끼리 비교합니다. 높을수록 1위이고, 상위 1/4은 초록, 하위 1/4은 빨강입니다. 전년 대비는 작년 같은 기간 매출이 100만원 이상인 매장만 셉니다.</p>
<div class="wrap"><table class="rkm"><thead><tr><th>기준</th><th class="n">우리 매장</th>${head}</tr></thead><tbody>${rows}</tbody></table></div>
${yrs.length ? `<h3 class="rkh">월별 순위 <span class="muted">${esc(n.sn)} 안, 순매출 기준</span></h3><table class="rkt"><thead><tr><th>월</th>${Array.from({ length: 12 }, (_, i) => `<th scope="col">${i + 1}</th>`).join('')}</tr></thead><tbody>${yrs.map(line).join('')}</tbody></table><p class="muted rkn">비교한 매장 수: ${yrs.map(cnt).join(', ')}</p>` : ''}</section>`;
}

function targetSec(r) {
  const t = r.target; if (!t) return '';
  const behind = t.paceRate != null && t.paceRate < 0.98;
  const barPct = Math.min(100, Math.max(2, (t.rate || 0) * 100));
  const stale = isStale(r.last);
  const end = t.restDays > 0
    ? `월말 예상 <b>${esc(won(t.projected))}</b>, 목표의 <b>${pct(t.paceRate)}</b>입니다. ${t.remain <= 0 ? '이번 달 목표를 채웠습니다.' : behind ? `이대로면 <b>${esc(won(t.month - t.projected))}</b> 모자랍니다.` : '지금 속도를 유지해 주세요.'}`
    : (t.rate >= 1 ? '목표를 채웠습니다.' : `목표보다 <b>${esc(won(t.remain))}</b> 적게 마감했습니다.`);
  return `<section class="goal" id="goal">
<div class="gh"><h2>${t.mNo}월 매출 목표</h2><span class="muted">${esc(md(r.last))}까지${stale ? ` <b style="color:var(--down)">⚠ ${daysOld(r.last)}일 전·오래됨</b>` : ''}</span></div>
<div class="gtop"><span class="gm-val">${esc(won(t.month))}</span><span class="grate"><b class="${behind ? 'down' : 'up'}">${pct(t.rate)}</b>달성</span></div>
<div class="gbar ${behind ? 'behind' : 'ahead'}"><i style="width:${barPct.toFixed(1)}%"></i></div>
<div class="gstat"><div><span>${r.past ? '그 달' : '이번 달'} 실적</span><b>${esc(won(t.net))}</b></div><div><span>남은 목표</span><b>${esc(won(Math.max(0, t.remain)))}</b></div>${t.restDays > 0 && t.remain > 0 ? `<div><span>하루 필요 매출</span><b>${esc(won(t.dailyNeed))}</b></div>` : ''}</div>
<div class="gpace ${behind ? 'warn' : 'good'}">${end}</div>
<div class="gyear muted">연 목표 <b>${esc(won(t.annual))}</b> · ${r.past ? '그해' : '올해'} 누적 <b>${esc(won(t.ytd))}</b> (<b>${pct(t.annualRate)}</b> 달성)</div>
</section>`;
}
function benchSec(r) {
  const b = r.bench; if (!b) return '';
  const chanN = b.chan;
  const pp = (me, avg) => (me == null || avg == null) ? null : (me - avg) * 100;
  const ppStr = (v) => v == null ? '—' : (v >= 0 ? '+' : '') + v.toFixed(1) + 'p';
  const ppTone = (v) => v == null ? '' : v >= 0 ? 'up' : 'down';
  const rowP = (lab, me, avg, extra = '') => { const g = pp(me, avg); return `<div class="bm-row"><span class="bm-lab">${lab}${extra}</span><span class="bm-me">${pct(me)}</span><span class="bm-vs">${esc(chanN)} 평균 ${pct(avg)}</span><span class="bm-gap ${ppTone(g)}">${ppStr(g)}</span></div>`; };
  const rowG = (lab, me, avg) => { const g = pp(me, avg); return `<div class="bm-row"><span class="bm-lab">${lab}</span><span class="bm-me ${tone(me)}">${signed(me)}</span><span class="bm-vs">${esc(chanN)} 평균 ${signed(avg)}</span><span class="bm-gap ${ppTone(g)}">${ppStr(g)}</span></div>`; };
  let normRow, note = '';
  if (b.normal.target != null) {
    const meet = b.normal.me != null && b.normal.me >= b.normal.target, g = pp(b.normal.me, b.normal.avg);
    normRow = `<div class="bm-row"><span class="bm-lab">정상가 비중 <span class="bm-t">목표 ${Math.round(b.normal.target * 100)}%+</span></span><span class="bm-me ${meet ? 'up' : 'down'}">${pct(b.normal.me)}</span><span class="bm-vs">${esc(chanN)} 평균 ${pct(b.normal.avg)}</span><span class="bm-gap ${ppTone(g)}">${ppStr(g)}</span></div>`;
  } else {
    normRow = `<div class="bm-row"><span class="bm-lab">정상가 비중 <span class="bm-t gray">세일 채널</span></span><span class="bm-me">${pct(b.normal.me)}</span><span class="bm-vs">${esc(chanN)} 평균 ${pct(b.normal.avg)}</span><span class="bm-gap muted">참고</span></div>`;
    note = '<p class="muted" style="font-size:11.5px;margin:9px 2px 0">아울렛은 세일 채널이라 정상가 비중은 참고용입니다. 이월 소진율 지표는 본사 재고(ATP) 연동 후 제공 예정.</p>';
  }
  return `<section class="bm" id="bench"><div class="gh"><h2>채널 비교 <span class="muted" style="font-size:12px;font-weight:400">· 익명 · ${esc(chanN)} ${b.rate.n}개 매장</span></h2></div>${rowP('목표 달성률', b.rate.me, b.rate.avg)}${rowG('전년 대비 성장', b.yoy.me, b.yoy.avg)}${normRow}${note}</section>`;
}
// 첫 화면: 1단계 작년보다 몇 %(+얼마 차이·할 일) → 2단계 순매출·마감 예상 → 3단계 나머지 지표. 숨기지 않고 크기로만 구분.
// 색은 팀 신호등 기준(0% 이상 초록 · -5%까지 노랑 · 그 아래 빨강) — 대시보드 첫 화면과 같음
// 마일리지 신호등: 색과 건수만. 고객번호와 걸린 이유는 매장 링크에 넣지 않습니다.
const LIGHT = { r: '확인 필요', y: '주의', g: '정상' };
function headline(r, yoy, w7, l7, mile) {
  const mon = `${+r.ym.slice(5)}월`, t = r.target, gap = r.net - r.lyNet, B = (x) => `<b>${esc(x)}</b>`;
  const [cls, word] = yoy == null ? ['', ''] : yoy > -0.0005 ? ['m-ok', '좋음'] : yoy >= -0.05 ? ['m-mid', '주의'] : ['m-bad', '위험'];
  const big = yoy == null ? `<b>${esc(won(r.net))}</b>` : `${Math.abs(yoy) < 0.0005 ? `<b class="${cls}">작년과 같음</b>` : `작년보다 <b class="${cls}">${signed(yoy)}</b>`} <span class="${cls}">${word}</span>`;
  const say = [];
  if (yoy == null) say.push('작년 같은 기간 실적이 없어 비교하지 않았습니다.');
  else if (Math.abs(gap) >= 1e4) say.push(`작년 같은 기간보다 ${B(won(Math.abs(gap)))} ${gap > 0 ? '많습니다' : '적습니다'}.`);
  if (t && t.remain <= 0) say.push('이번 달 목표를 채웠습니다.');
  else if (t && t.restDays > 0) say.push(t.paceRate >= 1 ? '지금 속도면 이번 달 목표를 채웁니다.' : `남은 ${t.restDays}일, 하루 ${B(won(t.dailyNeed))}씩 팔면 목표를 채웁니다.`);
  const st = (k, v, sub) => `<div><span>${k}</span><b>${v}</b><small>${sub}</small></div>`;
  return `<div class="msg"><h2>${big}</h2><p>${say.join(' ')}</p></div>
${targetSec(r)}
<div class="lv2"><div><span>${mon} 순매출</span><b>${esc(won(r.net))}</b><small>작년 같은 기간 ${esc(won(r.lyNet))}</small></div>${r.past ? `<div><span>${r.y - 1}년 ${mon}</span><b>${r.lyMonth > 0 ? esc(won(r.lyMonth)) : '—'}</b><small>한 달 전체</small></div></div>` : `<div><span>${mon} 마감 예상</span><b>${esc(won(r.projected))}</b><small>${r.lyMonth > 0 ? `작년 ${mon} 전체 ${esc(won(r.lyMonth))}` : '남은 날은 최근 4주 같은 요일 평균'}</small></div></div>`}
<div class="lv3">${st(r.past ? '마지막 7일' : '최근 7일', esc(won(r.s7)), `전주보다 <i class="${tone(w7)}">${signed(w7)}</i><br>작년 같은 요일보다 <i class="${tone(l7)}">${signed(l7)}</i>`)}${r.ranks.length ? r.ranks[0].by.map((b) => st(b.sn === '전체' ? '전체 매장' : esc(b.sn), `${b.rank}위`, `순위 · ${b.n}개 중`)).join('') : ''}${st('객단가', esc(won(r.aov)), `영수증 ${r.receipts.toLocaleString('ko-KR')}건`)}${st('반품률', pct(r.rr), `반품 ${esc(won(r.returns))}`)}${st('회원 매출 비중', pct(r.memberShare), `신규 가입 ${r.newMembers.toLocaleString('ko-KR')}명`)}${mile ? st('마일리지', `<em class="lt lt-${mile.lv}"></em><em class="lt-w lt-w-${mile.lv}">${LIGHT[mile.lv]}</em>`, [mile.n || !mile.high ? `${mon} 확인할 건 ${mile.n ? mile.n + '건' : '없음'}` : '', mile.high ? '사용 비중 높음' : '', mile.lv === 'g' ? '' : '<a href="#mile">주의사항 보기</a>'].filter(Boolean).join('<br>')) : ''}</div>`;
}
function page(r, fb = { list: [], cats: [], status: {}, sent: '', action: '' }) {
  const yoy = r.lyNet > 0 ? r.net / r.lyNet - 1 : null, w7 = r.p7 > 0 ? r.s7 / r.p7 - 1 : null, l7 = r.l7 > 0 ? r.s7 / r.l7 - 1 : null;
  const P = r.past, mx = Math.max(1, ...r.days.map((x) => Math.max(x.net, x.ly || 0)), ...r.lyRest.map((x) => x.ly));
  const bars = r.days.map((x, i) => { const w = [0, 6].includes(new Date(x.d + 'T00:00:00Z').getUTCDay()); return `<div class="bar${w ? ' we' : ''}${i === r.days.length - 1 ? ' last' : ''}" title="${esc(md(x.d))}(${dow(x.d)}) ${esc(won(x.net))}${x.ly != null ? ' · 작년 같은 요일 ' + esc(won(x.ly)) : ''}"><i style="height:${Math.max(0, x.net / mx * 100).toFixed(1)}%"></i>${x.ly ? `<b style="bottom:${(x.ly / mx * 100).toFixed(1)}%"></b>` : ''}</div>`; }).join('')
    + r.lyRest.map((x) => `<div class="bar" title="${esc(md(x.d))}(${dow(x.d)}) 작년 같은 요일 ${esc(won(x.ly))}">${x.ly > 0 ? `<b style="bottom:${(x.ly / mx * 100).toFixed(1)}%"></b>` : ''}</div>`).join(''); // 아직 안 온 날은 작년만
  const axis = r.days.concat(r.lyRest).map((x, i) => `<span>${i % 2 ? '' : +x.d.slice(8)}</span>`).join('');
  const dtab = r.days.slice().reverse().map((x) => { const g = x.ly > 0 ? x.net / x.ly - 1 : null; return `<tr><td>${esc(md(x.d))} (${dow(x.d)})</td><td class="n">${esc(won(x.net))}</td><td class="n">${x.ly == null ? '—' : esc(won(x.ly))}</td><td class="n ${tone(g)}">${signed(g)}</td></tr>`; }).join('');
  const photoSet = new Set(r.photos || []);
  const ph = (it) => (it && photoSet.has(it)) ? `<img src="/photos/${esc(it)}.jpg" alt="" loading="lazy" class="pth">` : '<span class="pth pth-empty"></span>';
  const whTag = (it) => { const g = fb.whStock && fb.whStock[it]; if (!g) return ''; if (g.atp > 0) return `<span class="whtag on" title="본사 창고 가용재고">창고 ${g.atp.toLocaleString('ko-KR')}</span>`; if (g.nq > 0) return `<span class="whtag inc" title="본사 창고 입고예정">입고 ${g.nq.toLocaleString('ko-KR')}</span>`; return ''; };
  const hasWh = fb.whStock && Object.keys(fb.whStock).length;
  const whNote = (hasWh && fb.whAsof) ? ` <span class="whtag on" style="font-weight:700">창고</span> 표시는 본사 창고 가용재고(ATP) <b>참고값</b>이에요 (재고 기준 ${esc(md(fb.whAsof))}${isStale(fb.whAsof) ? ` · <b style="color:var(--down)">${daysOld(fb.whAsof)}일 전·오래됨</b>` : ''}). 확정은 물류 확인.` : (hasWh ? ' <b>창고</b> 표시는 본사 창고 가용재고 참고값이에요. 확정은 물류 확인.' : '');
  const bt = r.best.map((p, i) => `<tr><td class="n">${i + 1}</td><td><div class="pcell">${ph(p.itemNo)}<span>${esc(p.name.replace(/^KR\s*/, ''))}</span>${whTag(p.itemNo)}</div></td><td>${esc(p.cat)}</td><td class="n">${p.qty}</td><td class="n">${esc(won(p.net))}</td></tr>`).join('');
  const catT = r.net > 0 ? r.cats.map(([c, v]) => `${esc(c)} ${pct(v / r.net)}`).join(' · ') : '';
  return `<!doctype html><html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"><meta name="robots" content="noindex,nofollow"><link rel="icon" href="/favicon.ico" sizes="any"><link rel="icon" type="image/png" sizes="32x32" href="/favicon-32.png"><link rel="apple-touch-icon" href="/apple-touch-icon.png">
<title>${esc(r.store)} ${P ? r.y + '년 ' : ''}${+r.ym.slice(5)}월 실적</title><link rel="stylesheet" href="https://cdn.jsdelivr.net/gh/orioncactus/pretendard@v1.3.9/dist/web/static/pretendard.min.css"><style>${CSS}</style></head><body><main class="rp">
<header class="hero"><div class="hero-top"><img class="hero-logo hero-logo-light" src="/fj-logo-dark.png" alt="FJ"><img class="hero-logo hero-logo-dark" src="/fj-logo-white.png" alt="" aria-hidden="true"><h1>${esc(r.store)}</h1></div><div class="muted">${esc(r.ym.slice(0, 4))}년 ${+r.ym.slice(5)}월 1일 ~ ${esc(md(r.last))}(${dow(r.last)}) 실적${r.updated ? ' · 자료 갱신 ' + esc(new Date(r.updated).toLocaleString('ko-KR', { timeZone: 'Asia/Seoul', month: 'long', day: 'numeric', hour: '2-digit', minute: '2-digit' })) : ''}</div></header>
${fb.pick || ''}
${P ? `<p class="pnote"><b>${r.y}년 ${+r.ym.slice(5)}월</b> 실적입니다. 이 화면에서 '작년'은 ${r.y - 1}년입니다.</p>` : ''}
${headline(r, yoy, w7, l7, fb.mile && fb.mile.now)}
${(fb.countUrl || fb.displayUrl || fb.stockUrl) ? `<nav class="tools" aria-label="매장 업무">${fb.countUrl ? `<a href="${esc(fb.countUrl)}"><b>재고실사 시트 <em>회계용</em></b><span>품번·사진·전산수량 표 출력 · 로케이션·실사수량은 현장 기입 · 인쇄/PDF 저장</span></a>` : ''}${fb.displayUrl ? `<a href="${esc(fb.displayUrl)}"><b>상품 진열현황</b><span>우리 매장에 진열한 상품 체크·관리${fb.displayN ? ` · 진열 ${fb.displayN}개` : ''}</span></a>` : ''}${fb.stockUrl ? `<a href="${esc(fb.stockUrl)}"><b>본사 창고 재고 확인</b><span>품명·품번으로 가용재고(ATP) 조회 · 참고용${fb.whAsof ? ` · 기준 ${esc(md(fb.whAsof))}` : ''}${isStale(fb.whAsof) ? ` · <strong>${daysOld(fb.whAsof)}일 전·오래됨</strong>` : ''}</span></a>` : ''}</nav>` : ''}
${P ? '' : questionSec(fb)}
${benchSec(r)}
${rankSec(r)}
<section><h2>일별 매출</h2><div class="bars">${bars}</div><div class="axis">${axis}</div>
<div class="legend"><span><i style="background:var(--accent)"></i>올해</span><span><i style="background:var(--ly)"></i>작년 같은 요일</span><span>옅은 막대 = 주말</span></div></section>
${signalCal(r)}
${more(r, fb.mile)}
<section><h2>상품 베스트 10</h2>${catT || whNote ? `<p class="muted" style="margin:0 0 8px">${catT ? `카테고리 비중: ${catT}` : ''}${catT && whNote ? '<br>' : ''}${whNote}</p>` : ''}<div class="wrap"><table><thead><tr><th class="n">순위</th><th>상품</th><th>카테고리</th><th class="n">수량</th><th class="n">순매출</th></tr></thead><tbody>${bt || '<tr><td colspan="5">판매 상품이 없습니다.</td></tr>'}</tbody></table></div></section>
${r.missing.length && !P ? `<section><h2>확인해 볼 상품</h2><p class="muted" style="margin:0 0 8px">같은 유통 형태 매장들의 이번 달 베스트 15 중 우리 매장에서 아직 안 팔린 상품입니다. 재고와 진열을 확인해 주세요.${whNote}</p><ul class="plist">${r.missing.map((m) => `<li><div class="pcell">${ph(m.itemNo)}<span>${esc(m.name)}</span>${whTag(m.itemNo)}</div></li>`).join('')}</ul></section>` : ''}
<section><h2>일별 실적표</h2><div class="wrap"><table><thead><tr><th>날짜</th><th class="n">순매출</th><th class="n">작년 같은 요일</th><th class="n">전년 대비<span class="cmp">동요일</span></th></tr></thead><tbody>${dtab}</tbody></table></div></section>
${P ? '' : voiceSec(fb)}
<p class="muted">순매출 = 판매금액 − 반품금액 (ERP 판매정보현황 기준). 이 링크는 이 매장 전용입니다. 다른 사람에게 전달하지 마세요.</p>
</main>${P ? '' : streakModal(r)}</body></html>`;
}

// 판매 자료가 없는 매장(폐점·사용중지·무판매)도 재고실사·진열현황은 쓸 수 있게 간단 페이지 제공
function toolPage(base, { store, code, countUrl, displayUrl, stockUrl, whAsof, pick = '' }) {
  return `<!doctype html><html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"><meta name="robots" content="noindex,nofollow"><link rel="icon" href="/favicon.ico" sizes="any"><link rel="icon" type="image/png" sizes="32x32" href="/favicon-32.png"><link rel="apple-touch-icon" href="/apple-touch-icon.png">
<title>${esc(store)} · 매장 도구</title><link rel="stylesheet" href="https://cdn.jsdelivr.net/gh/orioncactus/pretendard@v1.3.9/dist/web/static/pretendard.min.css"><style>${CSS}</style></head><body><main>
<header class="hero"><div class="hero-top"><img class="hero-logo hero-logo-light" src="/fj-logo-dark.png" alt="FJ"><img class="hero-logo hero-logo-dark" src="/fj-logo-white.png" alt="" aria-hidden="true"><h1>${esc(store)}</h1></div><div class="muted">이번 달 판매 자료는 아직 없지만, <b>재고실사</b>와 <b>상품 진열현황</b>은 바로 이용할 수 있어요.</div></header>
${pick}
${countUrl ? `<a class="stock-btn count-btn" href="${esc(countUrl)}"><span class="count-head">🧾 재고실사 시트 <span class="count-chip">회계용</span></span><span>품번·사진·전산수량 표를 바로 출력 — 로케이션·실사수량은 현장에서 기입 · 인쇄/PDF 저장</span></a>` : ''}
<div class="stock-row">${displayUrl ? `<a class="stock-btn" href="${esc(displayUrl)}">📋 상품 진열현황<span>전체 SKU 중 우리 매장에 진열한 상품 체크·관리</span></a>` : ''}${stockUrl ? `<a class="stock-btn" href="${esc(stockUrl)}">📦 본사 창고 재고 확인<span>품명·품번으로 가용재고(ATP) 조회 · 참고용${whAsof ? ` · 기준 ${esc(md(whAsof))}` : ''}</span></a>` : ''}</div>
<p class="muted">이 링크는 이 매장 전용입니다. 다른 사람에게 전달하지 마세요.</p>
</main></body></html>`;
}

// 재고실사 시트: 매장 SKU를 품번·상품명·사진과 함께 인쇄용 표로. 로케이션·실사수량은 빈칸(현장 기입)
//  - mode 'stock': store_stock 전산수량 채움 / 'blank': 당월 취급 품번 기준 목록, 전산수량도 빈칸(실사로 확정)
function countSheet(base, { store, code, items = [], asof = '', qtyNote = '', listNote = '' }) {
  const CATS = ['어패럴', '어패럴(용품)', '골프화', '장갑', '기타'], CO = {}; CATS.forEach((c, i) => CO[c] = i);
  const catOf = (x) => CO[x.cat] != null ? x.cat : '기타';
  const yrRank = (y) => { const m = String(y || '').match(/(\d{2})(FW|SS|SP)?/); return m ? (+m[1]) * 10 + (m[2] === 'FW' ? 2 : m[2] ? 1 : 0) : -1; };
  const yrOf = (x) => x.yr || '미상';
  const list = items.slice().sort((a, b) => (CO[catOf(a)] - CO[catOf(b)]) || (yrRank(b.yr) - yrRank(a.yr)) || (a.name || '').localeCompare(b.name || '', 'ko') || (a.code || '').localeCompare(b.code || ''));
  const catN = {}; CATS.forEach((c) => catN[c] = 0); list.forEach((x) => catN[catOf(x)]++);
  const catChips = `<div class="catrow"><button class="catchip on" data-cat="" type="button">전체 <b>${list.length}</b></button>${CATS.filter((c) => catN[c]).map((c) => `<button class="catchip" data-cat="${esc(c)}" type="button">${esc(c)} <b>${catN[c]}</b></button>`).join('')}</div>`;
  const yrs = [...new Set(list.map(yrOf))].sort((a, b) => yrRank(b) - yrRank(a));
  const yrN = {}; list.forEach((x) => { const y = yrOf(x); yrN[y] = (yrN[y] || 0) + 1; });
  const yrSel = yrs.length > 1 ? `<select id="yrSel" class="yrsel" aria-label="년차 필터"><option value="">년차 전체</option>${yrs.map((y) => `<option value="${esc(y)}">${esc(y)} (${yrN[y]})</option>`).join('')}</select>` : '';
  const hasQty = list.some((x) => x.qty != null);
  const totQty = list.reduce((s, x) => s + (x.qty || 0), 0);
  const asofTxt = asof ? esc(md(asof)) : '—';
  const today = new Date().toLocaleDateString('ko-KR', { timeZone: 'Asia/Seoul', year: 'numeric', month: 'long', day: 'numeric' });
  const ref = (x) => esc(x.code) + (x.color ? ` <span class="cs">| ${esc(x.color)}</span>` : '') + (x.size ? ` <span class="cs">| ${esc(x.size)}</span>` : '');
  const skey = (x) => esc(`${x.code} ${x.name || ''} ${x.color || ''} ${x.size || ''}`.toLowerCase());
  const catCls = { '어패럴': 'ap', '어패럴(용품)': 'au', '골프화': 'sh', '장갑': 'gl', '기타': 'et' };
  const body = list.length ? list.map((x, i) => { const rk = esc(`${x.code}#${i}`), ct = catOf(x), yr = yrOf(x); return `<tr data-s="${skey(x)}" data-k="${rk}" data-cat="${esc(ct)}" data-yr="${esc(yr)}" data-sys="${x.qty == null ? '' : x.qty}" data-code="${esc(x.code)}" data-color="${esc(x.color || '')}" data-size="${esc(x.size || '')}" data-name="${esc(x.name || '')}">
<td class="chk"><input type="checkbox" class="fchk" data-c="${rk}" aria-label="찾음"></td>
<td class="n">${i + 1}</td>
<td class="ph">${x.no ? `<img src="/photos/${esc(x.no)}.jpg" alt="" loading="lazy">` : '<span class="noimg"></span>'}</td>
<td class="code">${ref(x)}</td>
<td class="nm">${esc(x.name)}</td>
<td class="cat"><span class="catb ${catCls[ct]}">${esc(ct)}</span></td>
<td class="yr">${esc(yr)}</td>
<td class="u">EA</td>
<td class="loc"><input class="fin" data-f="loc" aria-label="로케이션"></td>
<td class="sys n">${x.qty == null ? '' : x.qty.toLocaleString('ko-KR')}</td>
<td class="cnt"><input class="fin num" data-f="pwc" type="number" inputmode="numeric" aria-label="실사수량"></td>
<td class="df"><span class="dfv"></span></td>
<td class="ev"><input class="fin" data-f="ev" aria-label="차이 평가"></td>
</tr>`; }).join('') : `<tr><td colspan="13" class="empty">표시할 품목이 없습니다. 이 매장은 <b>시점 재고현황(기준재고)</b>이 아직 업로드되지 않았고, 당월 취급·진열 자료도 없습니다.<br>백화점은 시점 재고현황이 반영돼 있고, <b>대리점·아울렛은 재고현황 파일이 올라오면</b> 자동으로 채워집니다.</td></tr>`;
  const css = `*{box-sizing:border-box}
body{margin:0;background:#eef1f4;color:#1b1e1c;font-family:"Pretendard","Apple SD Gothic Neo","Malgun Gothic",system-ui,sans-serif;line-height:1.4}
.sheet{max-width:1040px;margin:0 auto;padding:18px 16px 60px}
.bar{display:flex;flex-wrap:wrap;align-items:center;gap:8px 14px;margin:0 0 12px}
.back{color:#2f7d4f;text-decoration:none;font-size:13px;font-weight:600}
h1{font-size:20px;margin:4px 0 2px;width:100%}
.meta{color:#5c6572;font-size:12.5px;width:100%}
.sum{display:flex;flex-wrap:wrap;gap:8px 10px;margin:12px 0 14px}
.chip{background:#fff;border:1px solid #d9dee4;border-radius:999px;padding:5px 12px;font-size:12.5px}
.chip b{font-variant-numeric:tabular-nums}
.pbtn{font:inherit;font-size:13px;font-weight:600;padding:8px 15px;border:1px solid #2f7d4f;background:#2f7d4f;color:#fff;border-radius:9px;cursor:pointer}
.hint{font-size:12px;color:#5c6572;margin:0 0 12px;word-break:keep-all}
.searchrow{display:flex;align-items:center;gap:10px;margin:0 0 10px}
.qsearch{flex:1;max-width:360px;font:inherit;font-size:14px;padding:9px 13px;border:1px solid #cfd6df;border-radius:10px;background:#fff;color:#1b1e1c}
.qsearch:focus{outline:none;border-color:#2f7d4f;box-shadow:0 0 0 3px rgba(47,125,79,.12)}
.qcount{font-size:12.5px;color:#5c6572}
.catrow{display:flex;flex-wrap:wrap;gap:7px;margin:0 0 12px}
.catchip{font:inherit;font-size:13px;padding:6px 13px;border:1px solid #cfd6df;border-radius:999px;background:#fff;color:#1b1e1c;cursor:pointer}
.catchip b{font-variant-numeric:tabular-nums;color:#5c6572}
.catchip.on{background:#2f7d4f;border-color:#2f7d4f;color:#fff}.catchip.on b{color:#dfeede}
td.cat{white-space:nowrap}
.catb{display:inline-block;font-size:11px;font-weight:700;padding:1px 8px;border-radius:999px}
.catb.ap{background:#e4eefb;color:#1757ac}.catb.au{background:#eae3f7;color:#6c3fb0}.catb.sh{background:#fdebe0;color:#b5541a}.catb.gl{background:#e9f3ea;color:#2a6b2a}.catb.et{background:#eceef1;color:#5c6572}
.yrsel{font:inherit;font-size:13.5px;padding:8px 11px;border:1px solid #cfd6df;border-radius:10px;background:#fff;color:#1b1e1c;cursor:pointer}
.yrsel:focus{outline:none;border-color:#2f7d4f;box-shadow:0 0 0 3px rgba(47,125,79,.12)}
td.yr{text-align:center;font-variant-numeric:tabular-nums;font-size:12px;color:#5c6572;white-space:nowrap}
tbody tr.hide{display:none}
.wrap{overflow-x:auto;background:#fff;border:1px solid #d9dee4;border-radius:12px}
table{width:100%;border-collapse:collapse;font-size:12.5px;min-width:960px}
thead th{background:#3f7d3f;color:#fff;font-weight:600;padding:8px;text-align:left;white-space:nowrap;border-right:1px solid #4e8c4e;vertical-align:bottom}
thead th em{display:block;font-style:normal;font-weight:400;font-size:10px;opacity:.78;margin-top:1px}
thead tr.grp th{text-align:center;font-size:11px;letter-spacing:.03em;padding:5px 8px}
thead th.gco{background:#356b35}thead th.gpwc{background:#b06f20}
thead th.qty{background:#c87f2a;border-right-color:#d59247}
thead th.qty.pw{background:#b7701f}
thead th.n,thead th.qty{text-align:center}
th.sortable{cursor:pointer;user-select:none}
th.sortable:hover{background:#4e8c4e}thead th.qty.sortable:hover{background:#d08b3a}
.srt{display:inline-block;width:0;height:0;margin-left:5px;vertical-align:middle;border-left:4px solid transparent;border-right:4px solid transparent;opacity:0}
th.sortasc .srt{border-bottom:5px solid #fff;opacity:.95}
th.sortdesc .srt{border-top:5px solid #fff;opacity:.95}
td.code .cs{color:#8a93a0;font-weight:500}
tbody td{padding:7px 8px;border-bottom:1px solid #e6e9ed;border-right:1px solid #eef1f4;vertical-align:middle}
tbody tr:nth-child(even){background:#f6f8f6}
.pbtn.ghost{background:#fff;color:#2f7d4f}
.chip-found b{color:#2f7d4f}
th.chk,td.chk{width:40px;text-align:center}
td.chk .fchk{width:18px;height:18px;cursor:pointer;accent-color:#2f7d4f;margin:0}
tbody tr.found{background:#e6f5e6}
tbody tr.found td.code,tbody tr.found td.nm{text-decoration:none}
tbody tr.found td.nm{color:#2a6b2a}
td.n{text-align:center;color:#5c6572;font-variant-numeric:tabular-nums;width:38px}
td.ph{width:52px}td.ph img{width:40px;height:40px;object-fit:contain;background:#fff;border:1px solid #e6e9ed;border-radius:6px;display:block;cursor:zoom-in}
td.ph img:hover{border-color:#2f7d4f}
.lb{position:fixed;inset:0;background:rgba(10,12,14,.84);display:none;align-items:center;justify-content:center;z-index:60;padding:24px;cursor:zoom-out}
.lb.open{display:flex}
.lb figure{margin:0;display:flex;flex-direction:column;align-items:center;gap:12px;max-width:92vw;max-height:92vh}
.lb img{max-width:92vw;max-height:80vh;object-fit:contain;background:#fff;border-radius:12px;box-shadow:0 12px 48px rgba(0,0,0,.55)}
.lb .lbcap{color:#fff;font-size:14px;text-align:center;word-break:keep-all;max-width:92vw}
.lb .lbcap b{font-family:ui-monospace,Menlo,monospace;color:#fff}
.lb .lbx{position:fixed;top:14px;right:20px;color:#fff;font-size:30px;line-height:1;cursor:pointer;background:none;border:0;padding:4px 10px}
td.ph .noimg{display:block;width:40px;height:40px;border:1px dashed #d9dee4;border-radius:6px}
td.code{font-family:ui-monospace,Menlo,monospace;font-size:12px;white-space:nowrap;font-weight:600}
td.nm{word-break:keep-all;min-width:160px}
td.u{text-align:center;color:#5c6572;width:42px}
td.loc{min-width:96px;background:#fffdf4}
td.sys{text-align:right;font-variant-numeric:tabular-nums;font-weight:700;width:70px}
td.cnt{min-width:76px;background:#f3f9f3}
td.df{min-width:60px;background:#fff8f3;text-align:center}
td.ev{min-width:110px;background:#fff8f3}
.fin{width:100%;font:inherit;font-size:12.5px;border:1px solid transparent;border-radius:6px;padding:5px 6px;background:transparent;color:#1b1e1c}
.fin:hover{border-color:#d9dee4;background:#fff}
.fin:focus{outline:none;border-color:#2f7d4f;background:#fff;box-shadow:0 0 0 2px rgba(47,125,79,.14)}
.fin.num{text-align:right;font-variant-numeric:tabular-nums}
.dfv{font-variant-numeric:tabular-nums;font-weight:700;font-size:12.5px}
.dfv.pos{color:#1e7a37}.dfv.neg{color:#c0392b}.dfv.zero{color:#8a93a0;font-weight:500}
.savest{font-size:12px;color:#2f7d4f;align-self:center}
td.empty{text-align:center;color:#5c6572;padding:22px}
.foot{margin-top:14px;color:#8a93a0;font-size:11.5px}
@media print{
  body{background:#fff}.sheet{max-width:none;padding:0}.pbtn,.back,.searchrow,.catrow,.lb{display:none!important}
  .catb{-webkit-print-color-adjust:exact;print-color-adjust:exact}
  thead th{position:static;-webkit-print-color-adjust:exact;print-color-adjust:exact}
  tbody tr:nth-child(even),tbody tr.found,td.loc,td.cnt,td.df,td.ev{-webkit-print-color-adjust:exact;print-color-adjust:exact}
  .wrap{border:0;border-radius:0}table{min-width:0;font-size:11px}
  thead{display:table-header-group}tr{break-inside:avoid}
}`;
  return `<!doctype html><html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex,nofollow"><title>${esc(store)} 재고실사 시트</title><style>${css}</style></head><body>
<div class="sheet">
<div class="bar"><a class="back" href="${esc(base)}">← 매장 리포트로</a>
<h1>${esc(store)} · 재고실사 시트</h1>
<div class="meta">회계 재고실사용 · ${esc(listNote || '매장 취급 품목')}${asof ? ` · 전산 기준일 ${asofTxt}` : ''} · 출력일 ${esc(today)} · 매장코드 ${esc(code)}</div></div>
<div class="sum"><span class="chip">품목 수 <b>${list.length.toLocaleString('ko-KR')}</b></span><span class="chip chip-found">찾음 <b id="foundN">0</b> / ${list.length.toLocaleString('ko-KR')}</span>${hasQty ? `<span class="chip">전산 총수량 <b>${totQty.toLocaleString('ko-KR')}</b></span>` : ''}<button class="pbtn" id="csvBtn" type="button">📥 실사 결과 내보내기(CSV)</button><button class="pbtn ghost" onclick="window.print()">🖨 인쇄 / PDF</button><button class="pbtn ghost" id="resetChk" type="button">입력 초기화</button><span class="savest" id="saveSt"></span></div>
<div class="searchrow"><input id="qSearch" class="qsearch" type="search" placeholder="🔍 품번·상품명 검색…" autocomplete="off">${yrSel}<span class="qcount" id="qCount"></span></div>
${catChips}
<p class="hint">${esc(listNote || '매장 취급 품목')}을 상품명 순으로 정리했습니다. <b>로케이션·실사수량·차이 평가</b>를 칸에 입력하면 <b>차이</b>가 자동 계산되고 입력 내용은 이 기기에 자동 저장됩니다(새로고침해도 유지). 다 세면 <b>실사 결과 내보내기(CSV)</b>로 파일을 받아 보관·제출하세요.${qtyNote ? ` 전산수량은 ${esc(qtyNote)}입니다.` : ''} 확정은 실사 결과 기준입니다.</p>
<div class="wrap"><table>
<thead>
<tr class="grp"><th colspan="10" class="gco">회사 작성 (Company)</th><th colspan="3" class="gpwc">회계법인 실사 (PwC test counts)</th></tr>
<tr><th class="chk sortable" data-sort="found">확인<em>Found</em><i class="srt"></i></th><th class="n sortable" data-sort="no">No<em>Test count no.</em><i class="srt"></i></th><th>사진</th><th class="sortable" data-sort="code">품번·색상·사이즈<em>Item Reference / ID</em><i class="srt"></i></th><th class="sortable" data-sort="name">상품명<em>Item Name</em><i class="srt"></i></th><th class="sortable" data-sort="cat">분류<em>Category</em><i class="srt"></i></th><th class="sortable" data-sort="yr">년차<em>Season</em><i class="srt"></i></th><th>단위<em>Unit</em></th><th>로케이션<em>Location</em></th><th class="qty sortable" data-sort="sys">전산수량<em>Entity Count</em><i class="srt"></i></th><th class="qty pw sortable" data-sort="pwc">실사수량<em>Pwc Count</em><i class="srt"></i></th><th class="qty pw sortable" data-sort="diff">차이<em>Difference ±</em><i class="srt"></i></th><th class="qty pw">차이 평가<em>Evaluation</em></th></tr>
</thead>
<tbody>${body}</tbody>
</table></div>
<div class="foot">FJ Sales · 재고실사 시트 · ${esc(store)} · 생성 ${new Date().toLocaleString('ko-KR', { timeZone: 'Asia/Seoul' })}</div>
</div>
<div class="lb" id="lb" role="dialog" aria-modal="true" aria-label="상품 사진 확대"><button class="lbx" id="lbx" type="button" aria-label="닫기">✕</button><figure><img alt=""><figcaption class="lbcap"></figcaption></figure></div>
<script>(function(){
var CODE=${JSON.stringify(code)},STORE=${JSON.stringify(store)},CATORD=${JSON.stringify(CO)},KEY='fjcount:'+CODE;
var st={found:[],cells:{}};try{var raw=JSON.parse(localStorage.getItem(KEY)||'null');if(Array.isArray(raw))st.found=raw;else if(raw&&typeof raw==='object'){st.found=raw.found||[];st.cells=raw.cells||{};}}catch(e){}
var found=new Set(st.found),cells=st.cells||{};
var sEl=document.getElementById('saveSt'),sT;
function save(){try{localStorage.setItem(KEY,JSON.stringify({found:Array.from(found),cells:cells,at:Date.now()}));}catch(e){}if(sEl){sEl.textContent='✓ 저장됨';clearTimeout(sT);sT=setTimeout(function(){sEl.textContent='';},1500);}}
var rows=[].slice.call(document.querySelectorAll('tbody tr[data-k]')),out=document.getElementById('foundN');
function cnt(){var n=0;rows.forEach(function(tr){if(tr.querySelector('.fchk').checked)n++;});if(out)out.textContent=n;}
function diff(tr){var sys=tr.getAttribute('data-sys'),pw=tr.querySelector('[data-f=pwc]').value,el=tr.querySelector('.dfv');if(sys===''||pw===''||isNaN(+sys)||isNaN(+pw)){el.textContent='';el.className='dfv';return;}var d=(+pw)-(+sys);el.textContent=(d>0?'+':'')+d;el.className='dfv '+(d>0?'pos':d<0?'neg':'zero');}
rows.forEach(function(tr){var k=tr.getAttribute('data-k'),cb=tr.querySelector('.fchk'),c=cells[k]||{};
if(found.has(k)){cb.checked=true;tr.classList.add('found');}
['loc','pwc','ev'].forEach(function(f){var inp=tr.querySelector('[data-f='+f+']');if(c[f]!=null)inp.value=c[f];inp.addEventListener('input',function(){cells[k]=cells[k]||{};cells[k][f]=inp.value;if(f==='pwc')diff(tr);save();});});
cb.addEventListener('change',function(){tr.classList.toggle('found',cb.checked);if(cb.checked)found.add(k);else found['delete'](k);save();cnt();});
diff(tr);});
cnt();
var rst=document.getElementById('resetChk');if(rst)rst.addEventListener('click',function(){if(!confirm('입력한 실사 결과와 체크를 모두 지울까요?'))return;rows.forEach(function(tr){tr.querySelector('.fchk').checked=false;tr.classList.remove('found');['loc','pwc','ev'].forEach(function(f){tr.querySelector('[data-f='+f+']').value='';});diff(tr);});found.clear();cells={};save();cnt();});
var q=document.getElementById('qSearch'),qc=document.getElementById('qCount'),actCat='',actYr='';function filt(){var v=(q?q.value:'').trim().toLowerCase(),n=0;rows.forEach(function(tr){var hit=(!v||tr.getAttribute('data-s').indexOf(v)>=0)&&(!actCat||tr.getAttribute('data-cat')===actCat)&&(!actYr||tr.getAttribute('data-yr')===actYr);tr.classList.toggle('hide',!hit);if(hit)n++;});if(qc)qc.textContent=(v||actCat||actYr)?('표시 '+n+' / '+rows.length):'';}if(q){q.addEventListener('input',filt);q.addEventListener('search',filt);}
var chips=[].slice.call(document.querySelectorAll('.catchip'));chips.forEach(function(ch){ch.addEventListener('click',function(){actCat=ch.getAttribute('data-cat');chips.forEach(function(c){c.classList.toggle('on',c===ch);});filt();});});
var ysel=document.getElementById('yrSel');if(ysel)ysel.addEventListener('change',function(){actYr=ysel.value;filt();});
var tbody=document.querySelector('tbody'),sortKey='',sortDir='';
function yrRankC(y){var m=String(y||'').match(/(\\d{2})(FW|SS|SP)?/);return m?(+m[1])*10+(m[2]==='FW'?2:m[2]?1:0):-1;}
function sval(tr,k){switch(k){case 'no':return +tr.querySelector('td.n').textContent||0;case 'code':return tr.getAttribute('data-code')||'';case 'name':return tr.getAttribute('data-name')||'';case 'cat':return CATORD[tr.getAttribute('data-cat')]!=null?CATORD[tr.getAttribute('data-cat')]:9;case 'yr':return yrRankC(tr.getAttribute('data-yr'));case 'sys':{var s=tr.getAttribute('data-sys');return s===''?-1:+s;}case 'pwc':{var p=tr.querySelector('[data-f=pwc]').value;return p===''?-1:+p;}case 'diff':{var s=tr.getAttribute('data-sys'),p=tr.querySelector('[data-f=pwc]').value;return(s!==''&&p!==''&&!isNaN(+s)&&!isNaN(+p))?((+p)-(+s)):-1e9;}case 'found':return tr.querySelector('.fchk').checked?1:0;}return '';}
function doSort(k){if(sortKey===k)sortDir=sortDir==='asc'?'desc':'asc';else{sortKey=k;sortDir='asc';}var arr=[].slice.call(tbody.querySelectorAll('tr[data-k]'));arr.sort(function(a,b){var va=sval(a,k),vb=sval(b,k),r;if(typeof va==='string')r=va.localeCompare(vb,'ko');else r=va-vb;if(!r)r=(+a.querySelector('td.n').textContent||0)-(+b.querySelector('td.n').textContent||0);return sortDir==='desc'?-r:r;});arr.forEach(function(tr){tbody.appendChild(tr);});[].forEach.call(document.querySelectorAll('th.sortable'),function(th){th.classList.remove('sortasc','sortdesc');if(th.getAttribute('data-sort')===k)th.classList.add(sortDir==='asc'?'sortasc':'sortdesc');});}
[].forEach.call(document.querySelectorAll('th.sortable'),function(th){th.addEventListener('click',function(){doSort(th.getAttribute('data-sort'));});});
var lb=document.getElementById('lb'),lbImg=lb?lb.querySelector('img'):null,lbCap=lb?lb.querySelector('.lbcap'):null;
function closeLb(){if(lb){lb.classList.remove('open');if(lbImg)lbImg.removeAttribute('src');}}
function openLb(src,cc,nm){if(!lb)return;lbImg.src=src;lbCap.textContent='';var bb=document.createElement('b');bb.textContent=cc||'';lbCap.appendChild(bb);if(nm)lbCap.appendChild(document.createTextNode(' '+nm));lb.classList.add('open');}
[].forEach.call(document.querySelectorAll('td.ph img'),function(im){im.addEventListener('click',function(){var tr=im.closest('tr');openLb(im.getAttribute('src'),tr?tr.getAttribute('data-code'):'',tr?tr.getAttribute('data-name'):'');});});
if(lb){lb.addEventListener('click',closeLb);var lbx=document.getElementById('lbx');if(lbx)lbx.addEventListener('click',function(e){e.stopPropagation();closeLb();});}
document.addEventListener('keydown',function(e){if(e.key==='Escape'||e.keyCode===27)closeLb();});
function csvCell(s){s=(s==null?'':''+s);return /[",\\n]/.test(s)?'"'+s.replace(/"/g,'""')+'"':s;}
var csvBtn=document.getElementById('csvBtn');if(csvBtn)csvBtn.addEventListener('click',function(){
var head=['No','품번','색상','사이즈','상품명','분류','년차','단위','로케이션','전산수량','실사수량','차이','차이평가','찾음'];var lines=[head.map(csvCell).join(',')];
[].slice.call(document.querySelectorAll('tbody tr[data-k]')).forEach(function(tr){var sys=tr.getAttribute('data-sys'),pw=tr.querySelector('[data-f=pwc]').value;var d=(sys!==''&&pw!==''&&!isNaN(+sys)&&!isNaN(+pw))?((+pw)-(+sys)):'';
lines.push([tr.querySelector('td.n').textContent,tr.getAttribute('data-code'),tr.getAttribute('data-color'),tr.getAttribute('data-size'),tr.getAttribute('data-name'),tr.getAttribute('data-cat'),tr.getAttribute('data-yr'),'EA',tr.querySelector('[data-f=loc]').value,sys,pw,d,tr.querySelector('[data-f=ev]').value,tr.querySelector('.fchk').checked?'Y':''].map(csvCell).join(','));});
var today=new Date().toISOString().slice(0,10).replace(/-/g,'');
var blob=new Blob(['\\uFEFF'+lines.join('\\r\\n')],{type:'text/csv;charset=utf-8'});var url=URL.createObjectURL(blob);var a=document.createElement('a');a.href=url;a.download='재고실사_'+STORE.replace(/[\\\\/:*?"<>|]/g,'').replace(/\\s+/g,'_')+'_'+today+'.csv';document.body.appendChild(a);a.click();setTimeout(function(){URL.revokeObjectURL(url);a.remove();},1000);});
})();</script>
</body></html>`;
}

// 물류(본사 창고) 재고 검색
const L1_KO = [['신발', 'Footwear'], ['의류', 'Apparel'], ['골프공', 'Golf Balls'], ['장갑', 'Gloves'], ['클럽', 'Clubs'], ['액세서리', 'Accessories']];
const mmdd = (s) => (/^\d{4}-\d{2}-\d{2}$/.test(s || '') ? `${+s.slice(5, 7)}/${+s.slice(8, 10)}` : '');
function stockResults(st) {
  if (st.need) return `<p class="wh-hint">품명이나 품번을 입력해 검색하세요.<br><span class="muted">예: Stratos, HyperFlex, Pro V1, 45017</span></p>`;
  if (!st.total) return `<p class="wh-hint">검색 결과가 없습니다.<br><span class="muted">영문 품명/색상 또는 품번으로 다시 찾아보세요.</span></p>`;
  const sz = (s) => {
    const inc = s.nq > 0 ? `<span class="inc">입고 ${s.nq}${s.nd ? ' ' + mmdd(s.nd) : ''}</span>` : '';
    if (s.atp > 0) return `<span class="sz on"><b>${esc(s.size || '-')}</b><span class="q">가용 <em>${s.atp.toLocaleString('ko-KR')}</em></span>${inc}</span>`;
    return `<span class="sz off"><b>${esc(s.size || '-')}</b>${inc || '<span>재고 없음</span>'}</span>`;
  };
  const cards = st.groups.map((g) => { const sub = [g.ko ? esc(g.name) : '', esc(g.brand), g.l2 ? esc(g.l2) : '', g.plc ? '품번 ' + esc(g.plc) : ''].filter(Boolean).join(' · '); return `<div class="wh-item"><div class="wh-h"><b>${esc(g.ko || g.name)}${g.price ? `<span class="wh-price">${g.price.toLocaleString('ko-KR')}원</span>` : ''}</b><span class="muted">${sub}</span></div><div class="wh-sz">${g.sizes.map(sz).join('')}</div><div class="wh-tot muted">전체 가용 <b class="tot-q">${g.atp.toLocaleString('ko-KR')}</b>${g.nq > 0 ? ` · 입고예정 ${g.nq.toLocaleString('ko-KR')}` : ''}</div></div>`; }).join('');
  const more = st.total > st.groups.length ? `<p class="muted" style="margin:10px 2px 0">상품 ${st.total.toLocaleString('ko-KR')}개 중 상위 ${st.groups.length}개만 표시했습니다. 검색어를 더 좁혀 주세요.</p>` : '';
  return `<p class="muted" style="margin:0 0 10px 2px">${st.matched.toLocaleString('ko-KR')}개 품번 · 상품 ${st.total.toLocaleString('ko-KR')}개</p>${cards}${more}`;
}
function stockPage(base, { st, q = '', l1 = '', asof = '', hasData = true }) {
  const action = base + '/stock';
  const chip = (ko, v) => `<a class="whc${l1 === v ? ' on' : ''}" href="${esc(action)}?q=${encodeURIComponent(q)}${v ? '&c=' + encodeURIComponent(v) : ''}">${esc(ko)}</a>`;
  const chips = [chip('전체', '')].concat(L1_KO.map(([ko, v]) => chip(ko, v))).join('');
  const body = hasData ? stockResults(st) : `<p class="wh-hint">아직 창고 재고 자료가 올라오지 않았습니다.<br><span class="muted">본사에서 ATP(가용재고) 파일을 올리면 조회할 수 있어요.</span></p>`;
  return `<!doctype html><html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"><meta name="robots" content="noindex,nofollow"><link rel="icon" href="/favicon.ico" sizes="any"><link rel="icon" type="image/png" sizes="32x32" href="/favicon-32.png"><link rel="apple-touch-icon" href="/apple-touch-icon.png"><title>본사 창고 재고</title>
<link rel="stylesheet" href="https://cdn.jsdelivr.net/gh/orioncactus/pretendard@v1.3.9/dist/web/static/pretendard.min.css"><style>${CSS}
.wh-top{display:flex;gap:10px;flex-wrap:wrap;margin:0 0 14px}input.whq{flex:1;min-width:0;font:inherit;font-size:16px;padding:12px 14px;border:1px solid var(--line);border-radius:12px;background:var(--panel);color:var(--fg)}input.whq:focus{outline:none;border-color:var(--accent);box-shadow:0 0 0 3px var(--accent-soft)}
.whchips{display:flex;gap:7px;flex-wrap:wrap;margin:0 0 16px}.whc{font-size:13px;padding:6px 12px;border-radius:999px;border:1px solid var(--line);background:var(--panel);color:var(--muted);text-decoration:none}.whc.on{background:var(--accent);border-color:var(--accent);color:#fff}
.wh-item{border:1px solid var(--line);border-radius:14px;padding:13px 15px;margin-bottom:10px;background:var(--panel);box-shadow:var(--shadow)}.wh-h{display:flex;flex-direction:column;gap:2px;margin-bottom:9px}.wh-h b{font-size:15px;display:flex;align-items:baseline;gap:8px;flex-wrap:wrap}.wh-h .wh-price{font-size:13px;font-weight:700;color:var(--accent)}.wh-h .muted{font-size:12.5px}
.wh-sz{display:flex;flex-wrap:wrap;gap:6px}.sz{display:inline-flex;align-items:center;gap:6px;font-size:12.5px;padding:5px 9px;border-radius:9px;border:1px solid var(--line-soft)}.sz b{font-size:13px}.sz.on{background:var(--up-soft);border-color:transparent;color:var(--fg)}.sz.off{background:var(--panel-2);color:var(--muted)}.sz .inc{color:var(--accent);font-weight:600}.sz .q{color:var(--up)}.sz .q em{font-style:normal;font-weight:800;font-size:15px;color:var(--up);margin-left:1px}.wh-tot .tot-q{color:var(--up);font-weight:800;font-size:13px}
.wh-tot{font-size:12px;margin-top:9px}.wh-hint{text-align:center;padding:40px 16px;line-height:1.7;color:var(--fg)}
#whwrap.busy{opacity:.5}.hero .back{display:inline-block;color:var(--muted);text-decoration:none;font-size:13px;margin-bottom:8px}
.ref-chip{font-size:12px;font-weight:700;vertical-align:middle;color:var(--accent);background:var(--accent-soft);border-radius:999px;padding:3px 10px;margin-left:6px}
.wh-caution{display:flex;gap:4px;flex-wrap:wrap;align-items:baseline;background:var(--accent-soft);border:1px solid var(--accent);color:var(--accent);border-radius:12px;padding:10px 13px;font-size:12.5px;line-height:1.55;margin:0 0 14px}.wh-caution b{font-weight:700}
.stale{color:var(--down);font-weight:700;white-space:nowrap}
.wh-stale{background:var(--down-soft);border:1px solid var(--down);color:var(--down);border-radius:12px;padding:10px 13px;font-size:13px;line-height:1.55;margin:0 0 10px;font-weight:500}.wh-stale b{font-weight:800}.hero .back:hover{color:var(--accent)}.wh-top button{font:inherit;font-size:15px;padding:0 18px;border:1px solid var(--accent);background:var(--accent);color:#fff;border-radius:12px;cursor:pointer}</style></head><body><main>
<header class="hero"><a class="back" href="${esc(base)}">← 매장 리포트로</a><h1>본사 창고 재고 <span class="ref-chip">참고용</span></h1><div class="muted">가용재고(ATP) 조회${asof ? ' · 기준 ' + esc(asof) : ''}${isStale(asof) ? ` <span class="stale">⚠ ${daysOld(asof)}일 전 · 오래됨</span>` : ''} · 모든 매장 공통</div></header>
${isStale(asof) ? `<div class="wh-stale">⚠️ 이 재고는 <b>${daysOld(asof)}일 전(${esc(asof)}) 자료</b>예요. 최신 ATP가 아직 안 올라왔으니 <b>지금 수량은 더 믿지 말고</b> 반드시 물류에 확인하세요.</div>` : ''}
<div class="wh-caution">⚠️ 가용수량은 <b>조회 시점 본사 창고 기준 참고값</b>입니다. 고객 약속·판매 확정 전 <b>반드시 물류에 재고를 확인</b>해 주세요. (스냅샷이라 실시간과 다를 수 있어요)</div>
<form class="wh-top" method="get" action="${esc(action)}" id="whform"><input type="hidden" name="c" id="whc" value="${esc(l1)}"><input class="whq" type="search" name="q" id="whq" value="${esc(q)}" placeholder="품명·색상·품번 검색 (예: Stratos, HyperFlex)" autocomplete="off" enterkeyhint="search"><button type="submit">검색</button></form>
<div class="whchips">${chips}</div>
<div id="whwrap">${body}</div>
<p class="muted" style="margin:16px 2px 0;font-size:12px">가용재고(ATP)는 본사 창고 기준 <b>참고값</b>이며 조회·출고 시점에 달라질 수 있습니다. 이동·배정은 반드시 평소 물류 확인 절차대로 진행해 주세요.</p>
<script>
(function(){var q=document.getElementById('whq'),wrap=document.getElementById('whwrap'),hc=document.getElementById('whc'),chips=document.querySelectorAll('.whc');
var action=${JSON.stringify(action)},t,seq=0;
function cur(){var on=document.querySelector('.whc.on');return on?(new URL(on.href)).searchParams.get('c')||'':'';}
function run(){var my=++seq;wrap.classList.add('busy');var u=action+'?j=1&q='+encodeURIComponent(q.value)+'&c='+encodeURIComponent(hc.value);
fetch(u,{headers:{'Accept':'application/json'}}).then(function(r){return r.json();}).then(function(d){if(my!==seq)return;wrap.innerHTML=d.html;wrap.classList.remove('busy');}).catch(function(){wrap.classList.remove('busy');});}
q.addEventListener('input',function(){clearTimeout(t);t=setTimeout(run,250);});
document.getElementById('whform').addEventListener('submit',function(e){e.preventDefault();clearTimeout(t);run();});
chips.forEach(function(c){c.addEventListener('click',function(e){e.preventDefault();chips.forEach(function(x){x.classList.remove('on');});c.classList.add('on');hc.value=(new URL(c.href)).searchParams.get('c')||'';run();});});
hc.value=cur();
})();
</script></main></body></html>`;
}

// ── 상품 진열현황: 전체 SKU 맵 + 매장별 진열 체크 ──────────────────
// 전체 SKU 마스터(products.csv)를 item_map으로 이어 사진 번호·사진 유무를 붙입니다.
function productMap(load, photoSet) {
  const ps = photoSet instanceof Set ? photoSet : new Set(photoSet || []);
  // 한 품번(product_code)에 아이템넘버(item_no)가 여러 개 — 모두 모은다 (색상·사이즈 변형)
  const byCode = new Map();
  table(load, 'item_map.csv').forEach((r) => {
    if (!r.product_code || !r.item_no) return;
    let a = byCode.get(r.product_code); if (!a) byCode.set(r.product_code, (a = []));
    if (a.indexOf(r.item_no) < 0) a.push(r.item_no);
  });
  return table(load, 'products.csv').filter((p) => p.product_code).map((p) => {
    const nos = byCode.get(p.product_code) || [];
    const v = (nos.length ? nos : [p.product_code]).map((no) => ({ no, h: ps.has(no) ? 1 : 0 }));
    return { c: p.product_code, n: p.product_name || p.product_code, l: p.line || '기타', i: p.item || '기타', s: p.season || '--ALL', g: p.gender || '', v };
  });
}
const DISP_CODE = /^[A-Za-z0-9][A-Za-z0-9-]{1,39}$/;
function displayFile(dataDir, code) { return path.join(dataDir, 'display', String(code).toUpperCase().replace(/[^A-Z0-9]/g, '') + '.json'); }
function loadDisplay(dataDir, code) {
  try { const j = JSON.parse(fs.readFileSync(displayFile(dataDir, code), 'utf8')); return { codes: Array.isArray(j.codes) ? j.codes.filter((c) => DISP_CODE.test(c)) : [], updated: j.updated || '' }; }
  catch { return { codes: [], updated: '' }; }
}
function saveDisplay(dataDir, code, data) {
  const cur = loadDisplay(dataDir, code), set = new Set(cur.codes);
  if (data && Array.isArray(data.codes)) { set.clear(); data.codes.forEach((c) => { if (DISP_CODE.test(c) && set.size < 4000) set.add(String(c)); }); }
  else if (data && data.code != null && DISP_CODE.test(data.code)) { if (data.on) { if (set.size < 4000) set.add(String(data.code)); } else set.delete(String(data.code)); }
  const updated = new Date().toISOString(), out = { codes: [...set], updated };
  try { fs.mkdirSync(path.join(dataDir, 'display'), { recursive: true }); fs.writeFileSync(displayFile(dataDir, code), JSON.stringify(out)); } catch (e) { /* 저장 실패는 조용히 무시 */ }
  return { n: out.codes.length, updated };
}
function displayPage(base, { code, store, products, displayed = [], asof = '', weeks = [], sales = {} }) {
  const action = base + '/display';
  const totV = products.reduce((a, p) => a + (p.v ? p.v.length : 0), 0);
  const seasons = [...new Set(products.map((p) => p.s))].filter((s) => s && s !== '--ALL').sort().reverse();
  const asofTxt = asof ? new Date(asof).toLocaleString('ko-KR', { timeZone: 'Asia/Seoul', month: 'long', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : '';
  return `<!doctype html><html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"><meta name="robots" content="noindex,nofollow"><link rel="icon" href="/favicon.ico" sizes="any"><link rel="icon" type="image/png" sizes="32x32" href="/favicon-32.png"><link rel="apple-touch-icon" href="/apple-touch-icon.png"><title>상품 진열현황 · ${esc(store)}</title>
<link rel="stylesheet" href="https://cdn.jsdelivr.net/gh/orioncactus/pretendard@v1.3.9/dist/web/static/pretendard.min.css"><style>${CSS}
.hero .back{display:inline-block;color:var(--muted);text-decoration:none;font-size:13px;margin-bottom:8px}.hero .back:hover{color:var(--accent)}
.dp-note{background:var(--accent-soft);border:1px solid var(--accent);color:var(--accent);border-radius:12px;padding:10px 13px;font-size:12.5px;line-height:1.55;margin:0 0 14px}
.dp-bar{position:sticky;top:0;z-index:6;background:var(--bg);padding:10px 0;margin:0 0 8px;border-bottom:1px solid var(--line)}
.dp-count{font-size:15px;font-weight:600;margin:0 0 9px}.dp-count b{color:var(--accent);font-size:18px}.dp-count .sv{font-size:12.5px;color:var(--up);font-weight:700;margin-left:8px}.dp-count .sv.err{color:var(--down)}
.dp-ctrls{display:flex;gap:8px;flex-wrap:wrap;align-items:center}
.dp-ctrls select,.dp-ctrls input{font:inherit;font-size:14px;padding:9px 11px;border:1px solid var(--line);border-radius:10px;background:var(--panel);color:var(--fg)}
.dp-search{flex:1;min-width:150px}.dp-ctrls select:focus,.dp-ctrls input:focus{outline:none;border-color:var(--accent);box-shadow:0 0 0 3px var(--accent-soft)}
.dp-chips{display:flex;gap:6px}.dp-chip{font-size:13px;padding:8px 13px;border-radius:999px;border:1px solid var(--line);background:var(--panel);color:var(--muted);cursor:pointer;user-select:none}.dp-chip.on{background:var(--accent);border-color:var(--accent);color:#fff}
details.lgrp{border:1px solid var(--line);border-radius:12px;margin:0 0 9px;background:var(--panel);overflow:hidden;box-shadow:var(--shadow)}
details.lgrp>summary{cursor:pointer;padding:13px 15px;font-weight:700;font-size:15px;display:flex;justify-content:space-between;align-items:center;gap:10px;list-style:none}
details.lgrp>summary::-webkit-details-marker{display:none}details.lgrp>summary::after{content:'▾';color:var(--muted);font-size:13px;transition:transform .15s;flex:0 0 auto}details.lgrp[open]>summary::after{transform:rotate(180deg)}
.gc{font-size:13px;font-weight:600;color:var(--muted);white-space:nowrap}.gc b{color:var(--accent)}
.lgrp-body{padding:0 11px 8px}
#dpGroups{display:grid;grid-template-columns:repeat(5,minmax(0,1fr));gap:8px;align-items:start}
#dpGroups .dp-empty{grid-column:1/-1}
details.lgrp{margin:0}
details.lgrp[open]{grid-column:1/-1}
details.lgrp>summary{flex-direction:column;align-items:flex-start;gap:5px;padding:11px 11px;position:relative;font-size:14px;word-break:keep-all;line-height:1.3}
details.lgrp>summary::after{position:absolute;top:11px;right:11px}
details.lgrp>summary .gc{white-space:nowrap;font-size:12.5px}
@media(max-width:600px){#dpGroups{gap:5px}details.lgrp>summary{padding:9px 7px;font-size:12px;gap:4px}details.lgrp>summary::after{top:8px;right:7px;font-size:11px}details.lgrp>summary .gc{font-size:11px}}
details.igrp{border-top:1px solid var(--line-soft)}details.igrp>summary{cursor:pointer;padding:10px 5px;font-size:13.5px;font-weight:600;color:var(--fg);display:flex;justify-content:space-between;align-items:center;gap:10px;list-style:none}details.igrp>summary::-webkit-details-marker{display:none}details.igrp>summary::after{content:'＋';color:var(--muted);font-size:14px;flex:0 0 auto}details.igrp[open]>summary::after{content:'－'}
.dp-rows{padding:0 0 4px}
.dp-row{display:flex;align-items:center;gap:12px;padding:9px 4px;border-top:1px solid var(--line-soft)}
.dp-row input[type=checkbox]{width:26px;height:26px;flex:0 0 auto;accent-color:var(--accent);cursor:pointer}
.dp-thumb{width:48px;height:48px;border-radius:9px;object-fit:cover;background:var(--panel-2);border:1px solid var(--line-soft);flex:0 0 auto}
.dp-info{min-width:0;flex:1}.dp-nm{font-size:14px;font-weight:600;line-height:1.35;word-break:keep-all;overflow-wrap:break-word}
.dp-badges{display:flex;flex-wrap:wrap;gap:5px;margin-top:4px}.dp-b{font-size:11px;color:var(--muted);background:var(--panel-2);border-radius:6px;padding:2px 7px}
.dp-row.on{background:var(--up-soft);border-radius:10px}
.dp-empty{text-align:center;color:var(--muted);padding:34px 10px;line-height:1.6}
.plc{border-top:1px solid var(--line-soft);padding:9px 2px}
.plc-h{display:flex;align-items:center;gap:11px}
.plc-nm{min-width:0;flex:1}.plc-nm b{font-size:14px;font-weight:600;line-height:1.35;word-break:keep-all;overflow-wrap:break-word;display:block}.plc-plc{font-size:11px;color:var(--muted)}
.plc-c{flex:0 0 auto}
.spk{display:inline-flex;align-items:flex-end;gap:2px;height:26px;width:72px;flex:0 0 auto;background:var(--panel-2);border-radius:6px;padding:3px 4px;box-sizing:border-box}
.spk i{flex:1;background:var(--accent);border-radius:1px;min-height:2px;opacity:.85}.spk i:last-child{background:var(--up);opacity:1}
.spk-wrap{display:flex;flex-direction:column;align-items:flex-end;gap:2px;flex:0 0 auto}.spk-t{font-size:10.5px;color:var(--up);font-weight:700}.spk-none{font-size:11px;color:var(--muted);flex:0 0 auto}
.plc-vs{display:flex;flex-direction:column;gap:0;margin:4px 0 0;padding-left:12px}
.dp-row.vrow{padding:7px 4px;gap:10px}.vrow .dp-nm{font-size:13px}
.dp-thumb.sm{width:38px;height:38px;border-radius:7px}
</style></head><body><main>
<header class="hero"><a class="back" href="${esc(base)}">← 매장 리포트로</a><h1>상품 진열현황</h1><div class="muted">${esc(store)} · 전체 SKU 중 <b>우리 매장에 지금 진열한 상품</b>만 체크해서 관리하세요${asofTxt ? ' · 마지막 저장 ' + esc(asofTxt) : ''}</div></header>
<div class="dp-note">체크는 바로 저장됩니다. 시즌·성별·검색으로 좁혀서 보고, 매대·행거에 실제로 걸려 있는 상품만 체크해 주세요. 담당자 대시보드에서 매장별 진열 현황을 확인합니다.</div>
<div class="dp-bar">
<div class="dp-count">진열 중 <b id="dpN">0</b>개 <span class="muted" style="font-size:13px;font-weight:500">아이템넘버 / 전체 품번 ${products.length.toLocaleString('ko-KR')} · 아이템넘버 ${totV.toLocaleString('ko-KR')}</span><span class="sv" id="dpSave"></span></div>
<div class="dp-ctrls">
<select id="dpSeason"><option value="now">현재 시즌(25·26)</option><option value="all">전체 시즌</option>${seasons.map((s) => `<option value="${esc(s)}">${esc(s)}</option>`).join('')}</select>
<select id="dpGender"><option value="">성별 전체</option><option value="Man">남성</option><option value="Woman">여성</option><option value="__none">공용</option></select>
<input id="dpSearch" class="dp-search" type="search" placeholder="품명·품번 검색" autocomplete="off" enterkeyhint="search">
<div class="dp-chips"><span class="dp-chip on" data-st="all">전체</span><span class="dp-chip" data-st="on">진열중</span><span class="dp-chip" data-st="off">미진열</span></div>
</div></div>
<div id="dpGroups"></div>
<script>
(function(){
var P=${JSON.stringify(products)},D=new Set(${JSON.stringify(displayed.filter((c) => DISP_CODE.test(c)))}),SAVE=${JSON.stringify(action)},WK=${JSON.stringify(weeks)},S=${JSON.stringify(sales)};
var LKO={'Shoes':'골프화','S(임시)':'골프화(이관)','J line':'어패럴','Glove':'장갑','Socks':'양말','기타':'기타·액세서리'},LORD=['J line','Shoes','S(임시)','Glove','Socks','기타'];
var season=document.getElementById('dpSeason'),gender=document.getElementById('dpGender'),search=document.getElementById('dpSearch'),groups=document.getElementById('dpGroups'),dpN=document.getElementById('dpN'),dpSave=document.getElementById('dpSave');
var status='all',refs=[],st,saveT;
function esc(s){return String(s==null?'':s).replace(/[&<>"]/g,function(c){return{'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c];});}
function gl(g){return g==='Man'?'남성':g==='Woman'?'여성':'공용';}
function seasonOK(s){var m=season.value;if(m==='all')return true;if(m==='now')return /^(25|26)/.test(s);return s===m;}
function vnos(p){var a=[];for(var i=0;i<p.v.length;i++)a.push(p.v[i].no);return a;}
function anyOn(p){for(var i=0;i<p.v.length;i++)if(D.has(p.v[i].no))return true;return false;}
function pass(p){if(!seasonOK(p.s))return false;var gv=gender.value;if(gv==='__none'){if(p.g)return false;}else if(gv&&p.g!==gv)return false;var on=anyOn(p);if(status==='on'&&!on)return false;if(status==='off'&&on)return false;var q=search.value.trim().toLowerCase();if(q){var hay=(p.n+' '+p.c+' '+vnos(p).join(' ')).toLowerCase();if(hay.indexOf(q)<0)return false;}return true;}
function cnt(nos){var on=0;for(var i=0;i<nos.length;i++)if(D.has(nos[i]))on++;return on;}
function refresh(){dpN.textContent=D.size.toLocaleString('ko-KR');for(var i=0;i<refs.length;i++){var r=refs[i];r.el.innerHTML='진열 <b>'+cnt(r.list)+'</b> / '+r.list.length;}}
function sparkHTML(code){var arr=S[code];if(!arr){return '<span class="spk-none">최근 8주 판매 없음</span>';}var mx=Math.max.apply(null,arr)||1,tot=0;for(var i=0;i<arr.length;i++)tot+=arr[i];if(tot===0){return '<span class="spk-none">최근 8주 판매 없음</span>';}
var bars='';for(var j=0;j<arr.length;j++){var hh=Math.round(arr[j]/mx*100);bars+='<i title="'+esc(WK[j]||'')+' '+arr[j]+'개" style="height:'+(arr[j]>0?Math.max(8,hh):0)+'%"></i>';}
return '<span class="spk-wrap"><span class="spk">'+bars+'</span><span class="spk-t">8주 '+tot+'개</span></span>';}
function thumb(no,h,cls){return h?'<img class="'+cls+'" loading="lazy" src="/photos/'+esc(no)+'.jpg" alt="" onerror="this.style.visibility=\\'hidden\\'">':'<span class="'+cls+'"></span>';}
function vrowHTML(v,p){var on=D.has(v.no);return '<label class="dp-row vrow'+(on?' on':'')+'"><input type="checkbox" value="'+esc(v.no)+'"'+(on?' checked':'')+'>'+thumb(v.no,v.h,'dp-thumb sm')+'<span class="dp-info"><span class="dp-nm">아이템넘버 '+esc(v.no)+'</span><span class="dp-badges"><span class="dp-b">'+esc(p.s)+'</span><span class="dp-b">'+gl(p.g)+'</span></span></span></label>';}
function cardHTML(p){var first=p.v[0];
var img=thumb(first.no,first.h,'dp-thumb');
var nm='<span class="plc-nm"><b>'+esc(p.n.replace(/^KR\\s*/,''))+'</b><span class="plc-plc">품번 '+esc(p.c)+' · 아이템넘버 '+p.v.length+'개</span></span>';
var cc='<span class="gc plc-c" data-cnt></span>';
var vrows='<div class="dp-rows plc-vs">'+p.v.map(function(v){return vrowHTML(v,p);}).join('')+'</div>';
return '<div class="plc"><div class="plc-h">'+img+nm+sparkHTML(p.c)+cc+'</div>'+vrows+'</div>';}
function fillItem(rows){var ilist=rows._list;rows.innerHTML='';ilist.forEach(function(p){var div=document.createElement('div');div.innerHTML=cardHTML(p);var card=div.firstChild;rows.appendChild(card);var cel=card.querySelector('[data-cnt]');if(cel)refs.push({el:cel,list:vnos(p)});});rows._filled=1;}
function build(){var fl=P.filter(pass);refs=[];groups.innerHTML='';
if(!fl.length){groups.innerHTML='<div class="dp-empty">조건에 맞는 상품이 없어요.<br>시즌·성별·검색을 바꿔 보세요.</div>';dpN.textContent=D.size.toLocaleString('ko-KR');return;}
var lmap={};fl.forEach(function(p){var l=lmap[p.l]||(lmap[p.l]=[]);l.push(p);});
var order=LORD.filter(function(l){return lmap[l];}).concat(Object.keys(lmap).filter(function(l){return LORD.indexOf(l)<0;}));
order.forEach(function(l){var list=lmap[l];var lnos=[];list.forEach(function(p){lnos=lnos.concat(vnos(p));});var d=document.createElement('details');d.className='lgrp';
var imap={};list.forEach(function(p){(imap[p.i]||(imap[p.i]=[])).push(p);});var items=Object.keys(imap).sort();
var lc=document.createElement('span');lc.className='gc';
var sm=document.createElement('summary');sm.innerHTML='<span>'+esc(LKO[l]||l)+' <span class="muted" style="font-weight:500;font-size:13px">'+list.length+'품번</span></span>';sm.appendChild(lc);d.appendChild(sm);refs.push({el:lc,list:lnos});
var body=document.createElement('div');body.className='lgrp-body';
items.forEach(function(it){var ilist=imap[it];var inos=[];ilist.forEach(function(p){inos=inos.concat(vnos(p));});var id=document.createElement('details');id.className='igrp';
var ic=document.createElement('span');ic.className='gc';var ism=document.createElement('summary');ism.innerHTML='<span>'+esc(it)+' <span class="muted" style="font-weight:500">'+ilist.length+'품번</span></span>';ism.appendChild(ic);id.appendChild(ism);refs.push({el:ic,list:inos});
var rows=document.createElement('div');rows.className='dp-itembody';rows._list=ilist;rows._filled=0;id.appendChild(rows);body.appendChild(id);});
d.appendChild(body);groups.appendChild(d);});
refresh();}
groups.addEventListener('toggle',function(e){var t=e.target;if(t.classList&&t.classList.contains('igrp')&&t.open){var rows=t.querySelector('.dp-itembody');if(rows&&!rows._filled)fillItem(rows);}},true);
groups.addEventListener('change',function(e){var cb=e.target;if(cb.type!=='checkbox')return;var c=cb.value;if(cb.checked){D.add(c);cb.parentNode.classList.add('on');}else{D.delete(c);cb.parentNode.classList.remove('on');}refresh();scheduleSave();});
function scheduleSave(){clearTimeout(saveT);dpSave.textContent='저장 중…';dpSave.className='sv';saveT=setTimeout(doSave,600);}
function doSave(){fetch(SAVE,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({codes:[].concat.apply([],[Array.from(D)])})}).then(function(r){return r.json();}).then(function(d){if(d&&d.ok){dpSave.textContent='✓ 저장됨';dpSave.className='sv';setTimeout(function(){dpSave.textContent='';},2000);}else throw 0;}).catch(function(){dpSave.textContent='저장 실패 — 잠시 후 다시';dpSave.className='sv err';});}
season.onchange=build;gender.onchange=build;search.addEventListener('input',function(){clearTimeout(st);st=setTimeout(build,220);});
document.querySelectorAll('.dp-chip').forEach(function(c){c.onclick=function(){document.querySelectorAll('.dp-chip').forEach(function(x){x.classList.remove('on');});c.classList.add('on');status=c.dataset.st;build();};});
build();
})();
</script></main></body></html>`;
}

function linksPage(rows, base, managers, visits = {}, reportUrl = '') {
  const order = ['백화점', '아울렛', '대리점', '기타'];
  const grpOf = (s) => (s.type === '가두점' ? '대리점' : order.includes(s.type) ? s.type : '기타');
  rows.sort((a, b) => order.indexOf(grpOf(a)) - order.indexOf(grpOf(b)) || retailer(a).localeCompare(retailer(b), 'ko') || b.net - a.net);
  const mgrs = [...new Set(rows.map((r) => managers.get(r.store_code)).filter(Boolean))].sort();
  const today = todayKST(), kstDate = (iso) => new Date(Date.parse(iso) + 9 * 3600e3).toISOString().slice(0, 10);
  const vstat = (code) => {
    const v = visits[code]; if (!v || !v.last) return { seen: false, r7: 0 };
    const ld = kstDate(v.last), dOld = daysOld(ld);
    const label = dOld <= 0 ? '오늘' : dOld === 1 ? '어제' : `${dOld}일 전`;
    let r7 = 0; for (const [d, c] of Object.entries(v.days || {})) if (d > shift(today, -7)) r7 += c;
    return { seen: true, label, r7, dOld };
  };
  const seen7 = rows.filter((r) => vstat(r.store_code).r7 > 0).length;
  const never = rows.filter((r) => !vstat(r.store_code).seen).length;
  const vzCell = (code) => { const s = vstat(code); if (!s.seen) return '<span class="novz">아직 안 봄</span>'; const stale = s.dOld >= 7; return `<span class="${stale ? 'novz' : ''}">${esc(s.label)}${s.r7 ? ` · 7일 ${s.r7}회` : ''}</span>`; };
  const tr = rows.map((r) => { const mgr = managers.get(r.store_code) || ''; return `<tr data-m="${esc(mgr)}"><td class="t" data-h="형태">${esc(grpOf(r))}</td><td class="st" data-h="매장">${esc(r.store)}</td><td class="mg" data-h="담당자">${esc(mgr)}</td><td class="vz" data-h="열람">${vzCell(r.store_code)}</td><td class="u" data-h="링크"><a href="${esc(r.url)}" target="_blank" rel="noopener">${esc(r.url)}</a></td><td class="c"><button type="button" data-u="${esc(r.url)}" data-n="${esc(r.store)}">복사</button></td></tr>`; }).join('');
  return `<!doctype html><html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex,nofollow"><link rel="icon" href="/favicon.ico" sizes="any"><link rel="icon" type="image/png" sizes="32x32" href="/favicon-32.png"><link rel="apple-touch-icon" href="/apple-touch-icon.png"><title>매장 공유 링크</title>
<link rel="stylesheet" href="https://cdn.jsdelivr.net/gh/orioncactus/pretendard@v1.3.9/dist/web/static/pretendard.min.css"><style>${CSS}
td.u{max-width:300px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:12px}td.u a{color:var(--accent)}button{font:inherit;font-size:13px;border:1px solid var(--line);background:var(--panel);color:var(--fg);border-radius:8px;padding:5px 10px;cursor:pointer}
td.vz{font-size:12.5px;white-space:nowrap}td.vz .novz{color:var(--down)}
.vz-sum{margin:0 0 12px;font-size:13px;color:var(--fg)}.vz-sum b{color:var(--accent)}
@media(max-width:600px){.links thead{display:none}.links,.links tbody{display:block}.links td{display:block;border:none;padding:0}.links tr{display:flex;flex-wrap:wrap;align-items:baseline;border:1px solid var(--line);border-radius:12px;padding:12px 14px;margin-bottom:10px;background:var(--panel)}.links td.st{order:1;width:100%;font-weight:600;font-size:16px;margin-bottom:4px}.links td.t{order:2;color:var(--muted);font-size:13px}.links td.mg{order:3;color:var(--muted);font-size:13px}.links td.mg:empty{display:none}.links td.mg::before{content:'·';margin:0 7px;color:var(--line)}.links td.vz{order:4;width:100%;margin:5px 0 0}.links td.vz::before{content:'열람 ';color:var(--muted)}.links td.u{order:5;width:100%;max-width:100%;font-size:12px;margin:8px 0 10px}.links td.c{order:6;width:100%}.links td.c button{width:100%;padding:10px}}
.bar2{display:flex;gap:10px;flex-wrap:wrap;align-items:center}select{font:inherit;padding:6px 8px;border-radius:8px;border:1px solid var(--line);background:var(--panel);color:var(--fg)}.danger{color:var(--down)}</style></head><body><main>
<div><h1>매장 공유 링크</h1><p class="muted">매장마다 그 매장 실적만 보이는 링크입니다. 비밀번호 없이 열리고, 판매 자료를 올릴 때마다 내용이 바뀝니다. 다른 매장 이름과 담당자 이름은 보이지 않습니다.</p></div>
${reportUrl ? `<section><h2>매일 아침 리포트 링크</h2><p class="muted" style="margin:0 0 10px">전일 마감 매출 요약이 나오는 링크입니다. <b>회사 전체 매출</b>이 로그인 없이 보이니 매장에는 보내지 마세요.</p><div class="bar2"><button type="button" id="rep" data-r="${esc(reportUrl)}">리포트 링크 복사</button><a href="${esc(reportUrl)}" target="_blank" rel="noopener">미리 보기</a><form method="post" action="/links/rotate-report" onsubmit="return confirm('지금 리포트 링크가 막히고 새 링크가 만들어집니다. 계속할까요?')"><button type="submit" class="danger">새 링크로 바꾸기</button></form></div></section>` : ''}
<div class="bar2"><label>담당자 <select id="m"><option value="">전체</option>${mgrs.map((m) => `<option>${esc(m)}</option>`).join('')}</select></label>
<button type="button" id="all">보이는 링크 모두 복사 (매장명 + 링크)</button><a href="/export/feedback.csv">📥 피드백 백업(CSV)</a><a href="/">대시보드로 돌아가기</a></div>
<p class="vz-sum">📈 매장 열람 현황 · 최근 7일 열람 <b>${seen7}</b> / 전체 ${rows.length}개 매장${never ? ` · 한 번도 안 연 매장 <b style="color:var(--down)">${never}곳</b>` : ''}</p>
<div class="wrap"><table class="links"><thead><tr><th>형태</th><th>매장</th><th>담당자</th><th>열람</th><th>링크</th><th></th></tr></thead><tbody>${tr}</tbody></table></div>
<section><h2>링크가 새어 나갔을 때</h2><p class="muted" style="margin:0 0 10px">아래 버튼을 누르면 지금까지 보낸 링크가 모두 막히고 새 링크가 만들어집니다. 새 링크를 다시 보내야 합니다.</p>
<form method="post" action="/links/rotate" onsubmit="return confirm('지금까지 보낸 매장 링크가 모두 막힙니다. 계속할까요?')"><button type="submit" class="danger">모든 링크 새로 만들기</button></form></section>
<script>
const sel=document.getElementById('m');sel.onchange=()=>{document.querySelectorAll('tbody tr').forEach(t=>{t.hidden=!!sel.value&&t.dataset.m!==sel.value;});};
const copy=(t,b)=>navigator.clipboard.writeText(t).then(()=>{const o=b.textContent;b.textContent='복사됨';setTimeout(()=>b.textContent=o,1200);});
document.querySelectorAll('button[data-u]').forEach(b=>b.onclick=()=>copy(b.dataset.n+' '+b.dataset.u,b));
const rep=document.getElementById('rep');if(rep)rep.onclick=()=>copy(rep.dataset.r,rep);
document.getElementById('all').onclick=(e)=>copy([...document.querySelectorAll('tbody tr:not([hidden]) button[data-u]')].map(b=>b.dataset.n+' '+b.dataset.u).join('\\n'),e.target);
</script></main></body></html>`;
}

module.exports = { soldMonths, pickNav, questions, getSecret, rotateSecret, sign, verify, report, page, storeList, linkStores, linksPage, table, stockPage, stockResults, productMap, loadDisplay, saveDisplay, displayPage, countSheet, toolPage };
