// 매장 공유용 당월 실적 리포트
// - 매장마다 추측하기 어려운 링크(/s/<매장코드>/<서명>)를 만들어, 비밀번호 없이 그 매장 자료만 보여 줍니다.
// - 서명은 저장 공간에 둔 비밀 값으로 만듭니다. 비밀 값을 새로 만들면 예전 링크는 모두 막힙니다.
// - 다른 매장 이름, 담당자 이름은 보여 주지 않습니다. 같은 유통사 안 순위(숫자)만 보여 줍니다.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const won = (v) => v == null || !isFinite(v) ? '—' : Math.abs(v) >= 1e8 ? (v / 1e8).toFixed(2) + '억원' : Math.abs(v) >= 1e4 ? Math.round(v / 1e4).toLocaleString('ko-KR') + '만원' : Math.round(v).toLocaleString('ko-KR') + '원';
const pct = (v) => v == null || !isFinite(v) ? '—' : (v * 100).toFixed(1) + '%';
const signed = (v) => v == null || !isFinite(v) ? '—' : (v >= 0 ? '+' : '') + (v * 100).toFixed(1) + '%';
const tone = (v) => v == null || !isFinite(v) ? '' : v >= 0 ? 'up' : 'down';
const DOW = '일월화수목금토';
const dow = (d) => DOW[new Date(d + 'T00:00:00Z').getUTCDay()];
const md = (d) => `${+d.slice(5, 7)}월 ${+d.slice(8, 10)}일`;
const shift = (d, n) => new Date(Date.parse(d + 'T00:00:00Z') + n * 864e5).toISOString().slice(0, 10);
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

function report(load, code, meta) {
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
  // 마감 예상: 남은 날을 이번 달 같은 요일 평균으로 채움
  const allDays = []; for (let d = first; d <= last; d = shift(d, 1)) allDays.push(d);
  const byDow = new Map(); for (const d of allDays) { const k = dow(d); const o = byDow.get(k) || []; o.push(daily.get(d) || 0); byDow.set(k, o); }
  const avg = (k) => { const v = byDow.get(k) || []; return v.length ? v.reduce((a, b) => a + b, 0) / v.length : net / allDays.length; };
  let rest = 0; for (let d = shift(last, 1); d.slice(0, 7) === ym; d = shift(d, 1)) rest += avg(dow(d));
  const projected = net + rest;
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
  // 월별 (올해 1월~이번 달, 작년 같은 달)
  const hist = table(load, 'hist_store_daily.csv').filter((r) => r.store_code === code && r.date.slice(0, 4) === ym.slice(0, 4) && r.date.slice(0, 7) !== ym);
  const mon = by(hist.concat(mine), (r) => r.date.slice(0, 7)), lyMon = by(ly, (r) => r.date.slice(0, 7));
  const months = [...mon.keys()].sort().map((k) => ({ m: k, net: mon.get(k), ly: k === ym ? lyNet : lyMon.get(lyDate(k + '-01').slice(0, 7)) || 0 }));
  const lyYtd = ly.filter((r) => r.date <= lyDate(last)).reduce((a, r) => a + (+r.net || 0), 0), ytd = months.reduce((a, x) => a + x.net, 0);
  // 요일별 평균, 시간대
  const dowAvg = DOW.split('').map((k) => ({ k, v: avg(k), n: (byDow.get(k) || []).length }));
  const hours = [...by(table(load, 'hour_store.csv').filter((r) => r.store_code === code), (r) => +r.hour)].filter(([, v]) => v > 0).sort((a, b) => a[0] - b[0]);
  // 판매 형태
  const st = table(load, 'saletype_store.csv').filter((r) => r.store_code === code);
  const stypes = [...by(st, (r) => r.sale_type)].filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]);
  // 성별·아이템 (작년 같은 날짜와)
  const inLy = (r) => r.date >= lyDate(first) && r.date <= lyDate(last);
  const gi = table(load, 'gender_item_daily.csv').filter((r) => r.store_code === code), lgi = table(load, 'ly_gender_item_daily.csv').filter((r) => r.store_code === code && inLy(r));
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
  const histAll = table(load, 'hist_store_daily.csv').filter((r) => r.date.slice(0, 4) === ym.slice(0, 4) && r.date.slice(0, 7) !== ym);
  const rankTrend = [];
  for (const mm of [...new Set(histAll.map((r) => r.date.slice(0, 7)))].sort().concat([ym])) {
    const rows = mm === ym ? cur : histAll.filter((r) => r.date.startsWith(mm)), tot = new Map(), info = new Map();
    for (const r of rows) { tot.set(r.store_code, (tot.get(r.store_code) || 0) + (+r.net || 0)); info.set(r.store_code, r); }
    if (!tot.get(code)) continue;
    const pool = [...tot].filter(([c, v]) => v > 0 && retailer(info.get(c)) === grp).sort((a, b) => b[1] - a[1]);
    rankTrend.push({ m: mm, rank: pool.findIndex(([c]) => c === code) + 1, n: pool.length });
  }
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
  return { code, ...s, first, last, dim, ym, net, tag, ranks, rankTrend, itemUp, itemDown, pwd, sumDays, sumLy, yday, pwNet: pwHas ? pwNet : null, confirmed, qty, weeks, months, ytd, lyYtd, dowAvg, hours, stypes, gen, lgen, itemRows, season, memb, compInfo, sales, returns, receipts, lyNet, lyMonth, projected, s7, p7, l7, rank, peers: peers.length, grp,
    aov: receipts ? sales / receipts : null, rr: sales ? returns / sales : null, memberShare: ms + ns ? ms / (ms + ns) : null, newMembers,
    days: allDays.map((d) => ({ d, net: daily.get(d) || 0, ly: lyDaily.get(shift(d, -364)) })), best, cats: [...catMap].filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]), missing, updated: meta && meta.uploaded_at };
}

const CSS = `:root{--bg:#f6f7f9;--panel:#fff;--fg:#17191c;--muted:#646b75;--line:#e3e6ea;--accent:#2f5fd0;--ly:#b5bcc6;--up:#138a52;--down:#c8372d;color-scheme:light}
@media (prefers-color-scheme:dark){:root{--bg:#111317;--panel:#1a1d22;--fg:#eceef1;--muted:#9aa1ab;--line:#2b2f36;--accent:#6f97ff;--ly:#4a505a;--up:#3fc483;--down:#ff6b5e;color-scheme:dark}}
*{box-sizing:border-box}html,body{margin:0}body{background:var(--bg);color:var(--fg);font-family:"Pretendard","Apple SD Gothic Neo","Malgun Gothic",system-ui,sans-serif;font-size:15px;line-height:1.55}
main{max-width:860px;margin:0 auto;padding:28px max(16px,env(safe-area-inset-right)) 48px max(16px,env(safe-area-inset-left));display:flex;flex-direction:column;gap:22px}
h1{margin:0;font-size:24px;letter-spacing:-.02em}h2{margin:0 0 10px;font-size:17px}.muted{color:var(--muted);font-size:13px}
.lede{font-size:17px;margin:0}.lede b{font-variant-numeric:tabular-nums}
.kpis{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:10px}
.card{background:var(--panel);border:1px solid var(--line);border-radius:12px;padding:12px 14px;display:flex;flex-direction:column;gap:2px}
.card .v{font-size:20px;font-weight:700;font-variant-numeric:tabular-nums}.card .s{font-size:12px;color:var(--muted)}
.up{color:var(--up)}.down{color:var(--down)}
section{background:var(--panel);border:1px solid var(--line);border-radius:12px;padding:16px}
.bars{display:flex;align-items:flex-end;gap:3px;height:150px;border-bottom:1px solid var(--line);position:relative}
.bar{flex:1;position:relative;height:100%;display:flex;align-items:flex-end}.bar i{display:block;width:100%;background:var(--accent);border-radius:2px 2px 0 0}
.bar.we i{opacity:.65}.bar b{position:absolute;left:-1px;right:-1px;border-top:2px solid var(--ly)}
.axis{display:flex;gap:3px;font-size:10px;color:var(--muted)}.axis span{flex:1;text-align:center}
.legend{display:flex;gap:14px;font-size:12px;color:var(--muted);margin-top:6px}.legend i{display:inline-block;width:10px;height:10px;border-radius:2px;margin-right:4px;vertical-align:-1px}
table{width:100%;border-collapse:collapse;font-size:14px}th,td{padding:7px 6px;border-bottom:1px solid var(--line);text-align:left;vertical-align:middle}th{font-size:12px;color:var(--muted);font-weight:600}td.n,th.n{text-align:right;font-variant-numeric:tabular-nums}
.wrap{overflow-x:auto}ul{margin:0;padding-left:1.2em}li{margin:2px 0}
.two{display:grid;grid-template-columns:repeat(auto-fit,minmax(300px,1fr));gap:22px}.two section{min-width:0}
.hb{display:flex;flex-direction:column;gap:6px}.hr{display:grid;grid-template-columns:44px 1fr auto;gap:8px;align-items:center;font-size:13px}.ht{height:10px;background:var(--line);border-radius:3px;overflow:hidden}.ht i{display:block;height:100%;background:var(--accent)}.hv{color:var(--muted);font-variant-numeric:tabular-nums;font-size:12px;white-space:nowrap}
tr.me td{font-weight:700}
.qt{font-size:12px;color:var(--accent);font-weight:600}
.qs{display:flex;flex-wrap:wrap;gap:6px}.qs span{display:flex;flex-direction:column;min-width:88px;padding:6px 10px;border-radius:8px;background:var(--bg);border:1px solid var(--line)}.qs small{font-size:11px;color:var(--muted)}.qs b{font-size:16px;font-variant-numeric:tabular-nums}.qs em{font-style:normal;font-size:12px;color:var(--muted)}.qs em.up{color:var(--up)}.qs em.down{color:var(--down)}
.qi{font-size:13px;color:var(--muted)}.qp{font-size:13px;color:var(--muted);padding:6px 10px;background:var(--bg);border-radius:8px}.qc{border:1px solid var(--line);border-radius:10px;padding:12px;margin-top:10px;display:flex;flex-direction:column;gap:8px}.qc.done .qq{opacity:.75}.qq{font-weight:600}.qa{color:var(--up);font-size:14px}
.chips{display:flex;flex-wrap:wrap;gap:6px}.chips input{position:absolute;opacity:0;pointer-events:none}.chips span{display:inline-block;padding:6px 12px;border:1px solid var(--line);border-radius:999px;font-size:14px;cursor:pointer;background:var(--bg)}.chips input:checked+span{background:var(--accent);border-color:var(--accent);color:#fff}.chips input:focus-visible+span{outline:2px solid var(--accent)}
.qc input[name=message]{font:inherit;font-size:15px;color:var(--fg);background:var(--bg);border:1px solid var(--line);border-radius:8px;padding:8px 10px}.qc button{align-self:flex-start;font:inherit;font-weight:600;color:#fff;background:var(--accent);border:0;border-radius:8px;padding:8px 16px;cursor:pointer}
.vbtn{display:inline-block;font-size:13px;font-weight:600;color:var(--accent);text-decoration:none;border:1px solid var(--accent);border-radius:999px;padding:5px 12px;cursor:pointer}
#today-q{display:none}#today-q:target{display:block;scroll-margin-top:12px}
.pcell{display:flex;align-items:center;gap:9px}.pth{width:40px;height:40px;object-fit:cover;border-radius:7px;border:1px solid var(--line);flex:0 0 auto;background:var(--bg)}.pth-empty{border-color:transparent;background:transparent}
.plist{list-style:none;padding:0;margin:0;display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px 14px}.plist .pcell{min-width:0}.plist .pcell span{min-width:0;word-break:break-word}
.vf{display:flex;flex-direction:column;gap:10px}.vf label{display:flex;flex-direction:column;gap:4px;font-size:13px;color:var(--muted)}
.vf select,.vf textarea,.vf input{font:inherit;font-size:15px;color:var(--fg);background:var(--bg);border:1px solid var(--line);border-radius:8px;padding:8px 10px}
.vf button{align-self:flex-start;font:inherit;font-weight:600;color:#fff;background:var(--accent);border:0;border-radius:8px;padding:10px 18px;cursor:pointer}
.ok{color:var(--up);font-weight:600}.bad{color:var(--down);font-weight:600}
.vl{list-style:none;padding:0;display:flex;flex-direction:column;gap:10px}.vi{border:1px solid var(--line);border-radius:10px;padding:10px 12px}.vh{font-size:12px;color:var(--muted)}.vm{margin-top:4px;white-space:pre-wrap}
.vr{margin-top:6px;padding:6px 10px;background:var(--bg);border-radius:8px;font-size:14px}.vs{margin-left:4px;padding:1px 8px;border-radius:999px;border:1px solid var(--line);font-size:11px}.vs.done{color:var(--up);border-color:var(--up)}.vs.new{color:var(--accent);border-color:var(--accent)}
.rks{display:flex;flex-wrap:wrap;gap:6px}.rk{display:flex;flex-direction:column;align-items:center;min-width:54px;padding:6px 4px;border:1px solid var(--line);border-radius:8px;font-variant-numeric:tabular-nums}.rk small{font-size:11px;color:var(--muted)}`;

const vbars = (rows) => { const mx = Math.max(1, ...rows.map((x) => Math.max(x.v, x.ly || 0)));
  return `<div class="bars">${rows.map((x) => `<div class="bar${x.we ? ' we' : ''}" title="${esc(x.t)}"><i style="height:${Math.max(0, x.v / mx * 100).toFixed(1)}%"></i>${x.ly ? `<b style="bottom:${(x.ly / mx * 100).toFixed(1)}%"></b>` : ''}</div>`).join('')}</div><div class="axis">${rows.map((x) => `<span>${esc(x.a)}</span>`).join('')}</div>`; };
const hbars = (rows) => { const mx = Math.max(1, ...rows.map((x) => x.v));
  return `<div class="hb">${rows.map((x) => `<div class="hr"><span class="hn">${esc(x.k)}</span><span class="ht"><i style="width:${Math.max(0, x.v / mx * 100).toFixed(1)}%"></i></span><span class="hv">${esc(x.t)}</span></div>`).join('')}</div>`; };
const LEG = '<div class="legend"><span><i style="background:var(--accent)"></i>올해</span><span><i style="background:var(--ly)"></i>작년</span></div>';
function more(r) {
  const g = (a, b) => (b > 0 ? a / b - 1 : null), out = [];
  const ytdY = g(r.ytd, r.lyYtd);
  out.push(`<section><h2>월별 추이 (올해 vs 작년)</h2><p class="muted" style="margin:0 0 8px">올해 누계 ${esc(won(r.ytd))} · 작년 같은 기간 ${esc(won(r.lyYtd))} · <b class="${tone(ytdY)}">${signed(ytdY)}</b>. 이번 달 막대는 ${esc(md(r.last))}까지, 회색 선은 작년 같은 기간입니다.</p>
${vbars(r.months.map((x) => ({ v: x.net, ly: x.ly, a: `${+x.m.slice(5)}월`, t: `${+x.m.slice(5)}월 ${won(x.net)} · 작년 ${won(x.ly)} · ${signed(g(x.net, x.ly))}` })))}${LEG}</section>`);
  out.push(`<section><h2>주별 매출</h2><div class="wrap"><table><thead><tr><th>주</th><th class="n">순매출</th><th class="n">작년 같은 요일</th><th class="n">전년 대비</th></tr></thead><tbody>${r.weeks.map((w) => { const y = g(w.net, w.ly); return `<tr><td>${esc(md(w.from))} ~ ${esc(md(w.to))}</td><td class="n">${esc(won(w.net))}</td><td class="n">${esc(won(w.ly))}</td><td class="n ${tone(y)}">${signed(y)}</td></tr>`; }).join('')}</tbody></table></div></section>`);
  const bestH = r.hours.slice().sort((a, b) => b[1] - a[1]).slice(0, 3).map(([h]) => `${h}시`).join(', ');
  out.push(`<div class="two"><section><h2>요일별 하루 평균</h2>${hbars(r.dowAvg.map((x) => ({ k: x.k, v: x.v, t: `${won(x.v)} (${x.n}일)` })))}</section>
<section><h2>시간대별 매출</h2><p class="muted" style="margin:0 0 8px">많이 파는 시간: ${esc(bestH || '—')}</p>${hbars(r.hours.map(([h, v]) => ({ k: `${h}시`, v, t: `${won(v)} · ${pct(r.net ? v / r.net : null)}` })))}</section></div>`);
  out.push(`<section><h2>아이템별 매출 상위 10</h2><div class="wrap"><table><thead><tr><th>카테고리·아이템</th><th class="n">순매출</th><th class="n">비중</th><th class="n">작년 같은 기간</th><th class="n">전년 대비</th></tr></thead><tbody>${r.itemRows.map((x) => { const y = g(x.v, x.ly); return `<tr><td>${esc(x.k)}</td><td class="n">${esc(won(x.v))}</td><td class="n">${pct(r.net ? x.v / r.net : null)}</td><td class="n">${x.ly ? esc(won(x.ly)) : '—'}</td><td class="n ${tone(y)}">${x.ly ? signed(y) : '신규'}</td></tr>`; }).join('')}</tbody></table></div></section>`);
  const gT = [...r.gen.values()].reduce((a, b) => a + Math.max(0, b), 0), lT = [...r.lgen.values()].reduce((a, b) => a + Math.max(0, b), 0);
  const genL = ['남성', '여성'].map((k) => { const sh = gT ? (r.gen.get(k) || 0) / gT : null, lsh = lT ? (r.lgen.get(k) || 0) / lT : null; return `<li><b>${k}</b> ${esc(won(r.gen.get(k) || 0))} · ${pct(sh)}${lsh != null ? ` (작년 ${pct(lsh)})` : ''}</li>`; }).join('');
  const disc = r.tag ? 1 - r.net / r.tag : null;
  out.push(`<div class="two"><section><h2>성별 · 시즌</h2><ul>${genL}</ul><p class="muted" style="margin:10px 0 4px">시즌(상품 년도) 비중</p><ul>${r.season.map(([k, v]) => `<li>${esc(k)} ${pct(r.net ? v / r.net : null)} · ${esc(won(v))}</li>`).join('')}</ul></section>
<section><h2>판매 형태 · 할인</h2><p class="muted" style="margin:0 0 8px">평균 할인율 ${pct(disc)} (TAG가 대비) · 확정금액 ${esc(won(r.confirmed))} · 판매 수량 ${r.qty.toLocaleString('ko-KR')}개</p><ul>${r.stypes.map(([k, v]) => `<li>${esc(k)} ${pct(r.net ? v / r.net : null)} · ${esc(won(v))}</li>`).join('')}</ul></section></div>`);
  out.push(`<section><h2>회원 · 비회원</h2><ul><li>회원 매출 비중 ${pct(r.memberShare)} · 회원 객단가 ${esc(won(r.memb.maov))} · 비회원 객단가 ${esc(won(r.memb.naov))}</li><li>신규 가입 ${r.newMembers.toLocaleString('ko-KR')}명 · 신규 가입 고객 매출 ${esc(won(r.memb.newNet))}</li></ul></section>`);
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
  백화점: { up: ['백화점 사은행사·이벤트', 'VIP·단골 방문', '26FW 신상품 반응', '골프화 동반 구매', '큰 구매 고객', '기타'], down: ['방문객이 적었음', '사이즈·컬러 결품', '백화점 행사 없음', '경쟁사 행사', '인력 부족', '기타'] },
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

function questions(r, past = []) {
  const d0 = r.days[r.days.length - 1], wd = new Date(shift(d0.d, 1) + 'T00:00:00Z').getUTCDay(); // 답하는 날 요일
  return dailyQ(r, wd === 1);
}
const rng = (a, b) => `${md(a)}(${dow(a)})~${md(b)}(${dow(b)})`;
const vs = (cur, ly, pw) => [ly > 0 ? `작년 같은 요일 대비 ${signed(cur / ly - 1)}` : '', pw > 0 ? `전주 대비 ${signed(cur / pw - 1)}` : ''].filter(Boolean).join(', ');
const upOf = (cur, ly, pw) => { const v = [ly > 0 ? cur / ly - 1 : null, pw > 0 ? cur / pw - 1 : null].filter((x) => x != null); return v.length ? v.reduce((a, b) => a + b, 0) / v.length >= 0 : null; };

// 화~목(·주말): 어제를 객수·객단가로 나눠 묻고, 방문 대비 구매, 상품·반품
function dailyQ(r, monday) {
  const y = r.yday, md2 = `${md(y.d)}(${dow(y.d)})`, q = [], ch = chOf(r.type);
  if (y.net <= 0) {
    q.push({ key: 'day', tag: `어제 매출 · ${md2}`, cat: '인력·운영', q: `${md2} 매출이 없었어요${y.lyNet > 0 ? ` (작년 같은 요일 ${won(y.lyNet)})` : ''}. 어떤 사정이 있었나요?`, short: '어제 매출이 없었어요. 어떤 사정이 있었나요?', a: A.down,
      stats: [['매출', '0원', y.lyNet > 0 ? `작년 ${won(y.lyNet)}` : '']] });
    return q.map((x) => ({ ...x, qdate: y.d }));
  }
  // 판매 정보
  const aov = y.rc ? y.sales / y.rc : null, lyAov = y.lyRc ? y.lySales / y.lyRc : null, pw = r.pwNet;
  const stats = [['매출', won(y.net), y.lyNet > 0 ? `작년 ${signed(y.net / y.lyNet - 1)}` : ''], ['전주 같은 요일', pw > 0 ? won(pw) : '—', pw > 0 ? signed(y.net / pw - 1) : ''],
    ['구매 고객', `${y.rc}명`, y.lyRc > 0 ? `작년 ${y.lyRc}명` : ''], ['객단가', won(aov), aov && lyAov ? `작년 ${signed(aov / lyAov - 1)}` : ''],
    ['어패럴', won(y.app), `${y.appQ}개`], ['골프화', won(y.shoe), `${y.shoeQ}족`]];
  if (monday) { const sat = shift(y.d, -1), we = r.sumDays(sat, y.d), weLy = r.sumLy(sat, y.d); stats.unshift(['주말(토·일)', won(we), weLy > 0 ? `작년 ${signed(we / weLy - 1)}` : '']); }
  const info = y.topItems.length ? `어제 많이 팔린 아이템: ${y.topItems.map((o) => `${itemName(o.k)} ${o.n}개`).join(' · ')}` : '';
  const up = upOf(y.net, y.lyNet, pw);
  let txt = '';
  if (y.lyRc > 0 && aov && lyAov) txt = y.rc === y.lyRc ? `구매 고객 수는 작년과 같고, 1인당 구매는 ${aov >= lyAov ? '늘었어요' : '줄었어요'}.` : QTXT[(y.rc >= y.lyRc ? 'u' : 'd') + (aov >= lyAov ? 'u' : 'd')];
  q.push({ key: 'day', tag: `어제 매출 · ${md2}${monday ? ' · 주말 포함' : ''}`, cat: '고객 반응', stats, info,
    q: `${md2} 매출 ${won(y.net)}${y.lyNet > 0 ? `(작년 같은 요일 대비 ${signed(y.net / y.lyNet - 1)})` : ''}. ${txt} 매장에서 본 가장 큰 이유는?`,
    short: `${txt ? txt + ' ' : ''}어제 매출, 매장에서 본 가장 큰 이유는?`, a: up === false ? ch.down : ch.up });
  // 판매 정보에 따른 추가 질문 (눈에 띄는 것이 있을 때만 1개)
  if (y.retQ >= 2 || y.ret >= 3e5) q.push({ key: 'ret1', tag: '추가 질문 · 반품', cat: '상품·재고', q: `어제 반품이 ${y.retQ}건(${won(y.ret)}) 있었어요. 주된 사유는 무엇인가요?`, short: `어제 반품이 ${y.retQ}건(${won(y.ret)}) 있었어요. 주된 사유는?`, a: A.ret });
  else if (y.shoeQ === 0 && y.shoeAvg >= 0.5) q.push({ key: 'shoe', tag: '추가 질문 · 골프화', cat: '상품·재고', q: `어제 골프화 판매가 없었어요 (이번 달 하루 평균 ${y.shoeAvg.toFixed(1)}족). 이유는 무엇인가요?`, short: `평소 하루 ${y.shoeAvg.toFixed(1)}족 팔리던 골프화가 어제 0족이었어요. 이유는?`, a: A.shoeZero });
  else if (y.shoeQ >= Math.max(3, 2 * y.shoeAvg)) q.push({ key: 'shoe', tag: '추가 질문 · 골프화', cat: '상품·재고', q: `어제 골프화가 ${y.shoeQ}족 팔렸어요 (이번 달 하루 평균 ${y.shoeAvg.toFixed(1)}족). 잘 팔린 이유는?`, short: `골프화가 ${y.shoeQ}족 팔렸어요 (평소 하루 ${y.shoeAvg.toFixed(1)}족). 잘 팔린 이유는?`, a: A.shoeUp });
  else if (y.top) q.push({ key: 'item', tag: '추가 질문 · 아이템', cat: '상품·재고', q: `어제 ${itemName(y.top.k)} 판매 수량은 ${y.top.n}개예요 (이번 달 하루 평균 ${y.top.avg.toFixed(1)}개). 많이 팔린 이유는?`, short: `어제 ${itemName(y.top.k)} ${y.top.n}개 판매 (평소 하루 ${y.top.avg.toFixed(1)}개). 많이 팔린 이유는?`, a: /^골프화/.test(y.top.k) ? A.shoeUp : A.itemUp });
  return q.map((x) => ({ ...x, qdate: y.d }));
}
// 월: 주말·주간 동향과 이번 주 집중할 일 (금요일에 스스로 점검)
function weekQ(r) {
  const e = r.days[r.days.length - 1].d, sat = shift(e, -1), mon = shift(e, -6);
  const we = r.sumDays(sat, e), weLy = r.sumLy(sat, e), wePw = r.sumDays(shift(sat, -7), shift(e, -7));
  const wk = r.sumDays(mon, e), wkLy = r.sumLy(mon, e), wkPw = r.sumDays(shift(mon, -7), shift(e, -7));
  const q = [], u1 = upOf(we || 0, weLy, wePw), u2 = upOf(wk || 0, wkLy, wkPw);
  q.push({ key: 'wkend', tag: '주말 동향', cat: '고객 반응', q: `지난 주말 ${rng(sat, e)} 매출은 ${won(we)}${vs(we, weLy, wePw) ? `으로 ${vs(we, weLy, wePw)}예요` : '이에요'}. ${u1 === false ? '이유가 무엇인가요?' : '무엇이 잘됐나요?'}`, a: u1 === false ? A.down : A.up,
    short: u1 === false ? '주말 매출이 줄어든 이유는?' : '주말에 무엇이 잘됐나요?', stats: [['지난 주말', won(we), ''], ['작년 같은 요일', weLy > 0 ? signed(we / weLy - 1) : '—', ''], ['전주 주말', wePw > 0 ? signed(we / wePw - 1) : '—', '']] });
  q.push({ key: 'week', tag: '주간 동향', cat: '고객 반응', q: `지난주 ${rng(mon, e)} 매출은 ${won(wk)}${vs(wk, wkLy, wkPw) ? `으로 ${vs(wk, wkLy, wkPw)}예요` : '이에요'}. 한 주를 가장 크게 좌우한 것은?`, a: u2 === false ? A.down : A.up,
    short: '한 주를 가장 크게 좌우한 것은?', stats: [['지난주', won(wk), ''], ['작년 같은 요일', wkLy > 0 ? signed(wk / wkLy - 1) : '—', ''], ['전주', wkPw > 0 ? signed(wk / wkPw - 1) : '—', '']] });
  q.push({ key: 'focus', tag: '이번 주 집중', cat: '행사·판촉', q: '이번 주 매출을 위해 가장 집중할 일 하나를 골라 주세요. 금요일에 얼마나 했는지 여쭤볼게요.', a: A.focus });
  return q.map((x) => ({ ...x, qdate: e }));
}
// 금: 월요일에 고른 일 점검, 주말 준비, 걸림돌
function friQ(r, past) {
  const e = r.days[r.days.length - 1].d, sat = shift(e, -5), sun = shift(e, -4);
  const we = r.sumDays(sat, sun), weLy = r.sumLy(sat, sun), q = [];
  const f = past.filter((x) => x.qkey === 'focus' && x.qdate >= shift(e, -6) && x.qdate < e).sort((a, b) => b.at.localeCompare(a.at))[0];
  if (f) q.push({ key: 'focusChk', tag: '이번 주 집중 점검', cat: '행사·판촉', q: `월요일에 고른 이번 주 집중할 일: '${f.choice}'. 얼마나 했나요?`, a: A.done });
  q.push({ key: 'plan', tag: '주말 준비', cat: '행사·판촉', q: `지난 주말 ${rng(sat, sun)} 매출은 ${won(we)}${weLy > 0 ? `(작년 같은 요일 대비 ${signed(we / weLy - 1)})` : ''}이었어요. 이번 주말 매출을 올리려고 준비한 것은?`, a: A.plan,
    short: '이번 주말 매출을 올리려고 준비한 것은?', stats: [['지난 주말', won(we), weLy > 0 ? `작년 대비 ${signed(we / weLy - 1)}` : '']] });
  q.push({ key: 'risk', tag: '주말 걸림돌', cat: '인력·운영', q: '이번 주말 매출에 가장 걸림돌이 될 것 같은 것은?', a: ['인력 부족', '의류 사이즈 결품', '골프화 사이즈 결품', '날씨', '경쟁사 행사', r.type === '백화점' ? '백화점 행사 없음' : r.type === '아울렛' ? '이월 물량 부족' : '라운드 비시즌', '없음'] });
  if (!f) q.push({ key: 'hope', tag: '주말 기대 상품', cat: '상품·재고', q: '이번 주말에 가장 많이 팔 것 같은 상품군은?', a: A.hope });
  return q.slice(0, 3).map((x) => ({ ...x, qdate: e }));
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
function voice(fb) {
  const when = (t) => new Date(t).toLocaleString('ko-KR', { timeZone: 'Asia/Seoul', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });
  const items = fb.list.slice().reverse().slice(0, 10).map((x) => `<li class="vi"><div class="vh"><b>${esc(x.category)}</b> · ${esc(when(x.at))}${x.name ? ' · ' + esc(x.name) : ''} <span class="vs ${esc(x.status)}">${esc(fb.status[x.status] || '')}</span></div>${x.question ? `<div class="vh">Q. ${esc(x.question)}</div>` : ''}<div class="vm">${esc(x.message)}</div>${x.reply ? `<div class="vr"><b>본사 답변</b> ${esc(x.reply)}</div>` : ''}</li>`).join('');
  const qs = fb.questions || [], done = new Map(fb.list.filter((x) => x.qkey).map((x) => [`${x.qdate}|${x.qkey}`, x]));
  const qcards = qs.map((x, i) => {
    const a = done.get(`${x.qdate}|${x.key}`);
    const st = x.stats ? `<div class="qs">${x.stats.map(([k, v, dd]) => `<span><small>${esc(k)}</small><b>${esc(v)}</b>${dd ? `<em class="${/\+\d/.test(dd) ? 'up' : /-\d/.test(dd) ? 'down' : ''}">${esc(dd)}</em>` : ''}</span>`).join('')}</div>` : '';
    if (a) return `<div class="qc done"><div class="qt">${esc(x.tag || '')}</div>${st}${x.info ? `<div class="qi">${esc(x.info)}</div>` : ''}<div class="qq">${esc(x.short || x.q)}</div><div class="qa">✓ 답변함: ${esc(a.choice || '')}${a.text ? ' · ' + esc(a.text) : ''}</div>${peerLine(fb, x)}</div>`;
    return `<form method="post" action="${esc(fb.action)}" class="qc"><input type="hidden" name="qkey" value="${esc(x.key)}"><input type="hidden" name="qdate" value="${esc(x.qdate)}"><input type="hidden" name="question" value="${esc(x.q)}"><input type="hidden" name="category" value="${esc(x.cat)}">${x.ref ? `<input type="hidden" name="ref" value="${esc(x.ref)}">` : ''}
<div class="qt">${esc(x.tag || '')}</div>${st}${x.info ? `<div class="qi">${esc(x.info)}</div>` : ''}<div class="qq"><b>Q${i + 1}.</b> ${esc(x.short || x.q)}</div><div class="chips">${x.a.map((c) => `<label><input type="radio" name="choice" value="${esc(c.v || c)}"><span>${esc(c.l || c)}</span></label>`).join('')}</div>
<input name="message" maxlength="500" placeholder="한 줄 덧붙이기 (선택)"><button type="submit">답하기</button></form>`;
  }).join('');
  const qsec = qs.length ? `<section id="today-q"><h2>오늘의 질문 <span class="muted" style="font-weight:400">· ${esc(md(qs[0].qdate))} 마감 기준</span></h2><p class="muted" style="margin:0 0 10px">${esc(md(qs[0].qdate))} 마감 판매 정보입니다. 어제 매출에 대한 매장 의견을 하나 골라 주세요.</p>${fb.sent === 'ok' ? '<p class="ok">답변이 등록되었습니다.</p>' : fb.sent === 'err' ? '<p class="bad">답을 하나 고른 뒤 다시 눌러 주세요.</p>' : ''}${qcards}${convTrend(fb)}</section>` : '';
  return `${qsec}${items ? `<section id="voice"><h2>지난 답변과 본사 답변</h2><ul class="vl">${items}</ul></section>` : ''}`;
}

function rankSec(r) {
  if (!r.ranks.length) return '';
  const fmt = (k, v) => (k === 'yoy' ? signed(v) : k === 'mem' ? pct(v) : won(v));
  const head = r.ranks[0].by.map((b) => `<th class="n">${esc(b.sn)} (${b.n}개)</th>`).join('');
  const rows = r.ranks.map((x) => `<tr><td>${esc(x.label)}</td><td class="n">${esc(fmt(x.k, x.v))}</td>${x.by.map((b) => `<td class="n">${b.rank ? `<b class="${b.rank <= Math.ceil(b.n / 4) ? 'up' : b.rank > b.n - Math.ceil(b.n / 4) ? 'down' : ''}">${b.rank}위</b> / ${b.n}` : '—'}</td>`).join('')}</tr>`).join('');
  const tr = r.rankTrend.map((t) => `<span class="rk"><small>${+t.m.slice(5)}월</small><b>${t.rank}위</b><small>/ ${t.n}</small></span>`).join('');
  const n = r.ranks[0].by[0];
  return `<section><h2>순위 · ${r.ranks[0].by.slice(0, 2).map((b) => `${esc(b.sn)} ${b.n}개 중 ${b.rank}위`).join(' · ')}</h2><p class="muted" style="margin:0 0 8px">이번 달 매출이 있는 FJ 매장끼리 비교합니다. 높을수록 1위이고, 상위 1/4은 초록, 하위 1/4은 빨강입니다. 전년 대비는 작년 같은 기간 매출이 100만원 이상인 매장만 셉니다.</p>
<div class="wrap"><table><thead><tr><th>기준</th><th class="n">우리 매장</th>${head}</tr></thead><tbody>${rows}</tbody></table></div>
${tr ? `<p class="muted" style="margin:12px 0 6px">월별 ${esc(n.sn)} 안 순위 (순매출)</p><div class="rks">${tr}</div>` : ''}</section>`;
}

function page(r, fb = { list: [], cats: [], status: {}, sent: '', action: '' }) {
  const yoy = r.lyNet > 0 ? r.net / r.lyNet - 1 : null, w7 = r.p7 > 0 ? r.s7 / r.p7 - 1 : null, l7 = r.l7 > 0 ? r.s7 / r.l7 - 1 : null;
  const mx = Math.max(1, ...r.days.map((x) => Math.max(x.net, x.ly || 0)));
  const bars = r.days.map((x) => { const w = [0, 6].includes(new Date(x.d + 'T00:00:00Z').getUTCDay()); return `<div class="bar${w ? ' we' : ''}" title="${esc(md(x.d))}(${dow(x.d)}) ${esc(won(x.net))}${x.ly != null ? ' · 작년 같은 요일 ' + esc(won(x.ly)) : ''}"><i style="height:${Math.max(0, x.net / mx * 100).toFixed(1)}%"></i>${x.ly ? `<b style="bottom:${(x.ly / mx * 100).toFixed(1)}%"></b>` : ''}</div>`; }).join('');
  const axis = r.days.map((x) => `<span>${+x.d.slice(8)}</span>`).join('');
  const dtab = r.days.slice().reverse().map((x) => { const g = x.ly > 0 ? x.net / x.ly - 1 : null; return `<tr><td>${esc(md(x.d))} (${dow(x.d)})</td><td class="n">${esc(won(x.net))}</td><td class="n">${x.ly == null ? '—' : esc(won(x.ly))}</td><td class="n ${tone(g)}">${signed(g)}</td></tr>`; }).join('');
  const photoSet = new Set(r.photos || []);
  const ph = (it) => (it && photoSet.has(it)) ? `<img src="/photos/${esc(it)}.jpg" alt="" loading="lazy" class="pth">` : '<span class="pth pth-empty"></span>';
  const bt = r.best.map((p, i) => `<tr><td class="n">${i + 1}</td><td><div class="pcell">${ph(p.itemNo)}<span>${esc(p.name.replace(/^KR\s*/, ''))}</span></div></td><td>${esc(p.cat)}</td><td class="n">${p.qty}</td><td class="n">${esc(won(p.net))}</td></tr>`).join('');
  const catT = r.net > 0 ? r.cats.map(([c, v]) => `${esc(c)} ${pct(v / r.net)}`).join(' · ') : '';
  return `<!doctype html><html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"><meta name="robots" content="noindex,nofollow"><link rel="icon" href="/favicon.ico" sizes="any"><link rel="icon" type="image/png" sizes="32x32" href="/favicon-32.png"><link rel="apple-touch-icon" href="/apple-touch-icon.png">
<title>${esc(r.store)} ${+r.ym.slice(5)}월 실적</title><link rel="stylesheet" href="https://cdn.jsdelivr.net/gh/orioncactus/pretendard@v1.3.9/dist/web/static/pretendard.min.css"><style>${CSS}</style></head><body><main>
<div><h1>${esc(r.store)}</h1><div class="muted">${esc(r.ym.slice(0, 4))}년 ${+r.ym.slice(5)}월 1일 ~ ${esc(md(r.last))}(${dow(r.last)}) 실적${r.updated ? ' · 자료 갱신 ' + esc(new Date(r.updated).toLocaleString('ko-KR', { timeZone: 'Asia/Seoul', month: 'long', day: 'numeric', hour: '2-digit', minute: '2-digit' })) : ''}</div></div>
${fb.questions && fb.questions.length ? '<p style="margin:0"><a class="vbtn" href="#today-q">오늘의 질문 답하기 ↓</a></p>' : ''}
<p class="lede">이번 달 순매출은 <b>${esc(won(r.net))}</b>이고, 작년 같은 기간 대비 <b class="${tone(yoy)}">${signed(yoy)}</b>입니다. 지금 추세라면 ${+r.ym.slice(5)}월 마감은 약 <b>${esc(won(r.projected))}</b>${r.lyMonth > 0 ? ` (작년 ${+r.ym.slice(5)}월 전체 ${esc(won(r.lyMonth))})` : ''}입니다.${r.ranks.length ? ' 순매출 순위는 ' + r.ranks[0].by.map((b) => `${esc(b.sn)} ${b.n}개 매장 중 <b>${b.rank}위</b>`).join(', ') + '입니다.' : ''}</p>
<div class="kpis">
${r.ranks.length ? r.ranks[0].by.slice(0, 2).map((b) => `<div class="card"><span class="muted">${esc(b.sn)} 순위</span><span class="v">${b.rank}위 <small style="font-size:14px;font-weight:500">/ ${b.n}개</small></span><span class="s">이번 달 순매출 기준</span></div>`).join('') : ''}
<div class="card"><span class="muted">순매출</span><span class="v">${esc(won(r.net))}</span><span class="s">작년 같은 기간 ${esc(won(r.lyNet))}</span></div>
<div class="card"><span class="muted">최근 7일</span><span class="v">${esc(won(r.s7))}</span><span class="s">전주 대비 <b class="${tone(w7)}">${signed(w7)}</b> · 작년 같은 요일 <b class="${tone(l7)}">${signed(l7)}</b></span></div>
<div class="card"><span class="muted">마감 예상</span><span class="v">${esc(won(r.projected))}</span><span class="s">남은 날은 이번 달 같은 요일 평균</span></div>
<div class="card"><span class="muted">객단가</span><span class="v">${esc(won(r.aov))}</span><span class="s">영수증 ${r.receipts.toLocaleString('ko-KR')}건</span></div>
<div class="card"><span class="muted">반품률</span><span class="v">${pct(r.rr)}</span><span class="s">반품 ${esc(won(r.returns))}</span></div>
<div class="card"><span class="muted">회원 매출 비중</span><span class="v">${pct(r.memberShare)}</span><span class="s">신규 가입 ${r.newMembers.toLocaleString('ko-KR')}명</span></div>
</div>
${rankSec(r)}
<section><h2>일별 매출</h2><div class="bars">${bars}</div><div class="axis">${axis}</div>
<div class="legend"><span><i style="background:var(--accent)"></i>올해</span><span><i style="background:var(--ly)"></i>작년 같은 요일</span><span>옅은 막대 = 주말</span></div></section>
${more(r)}
<section><h2>상품 베스트 10</h2>${catT ? `<p class="muted" style="margin:0 0 8px">카테고리 비중: ${catT}</p>` : ''}<div class="wrap"><table><thead><tr><th class="n">순위</th><th>상품</th><th>카테고리</th><th class="n">수량</th><th class="n">순매출</th></tr></thead><tbody>${bt || '<tr><td colspan="5">판매 상품이 없습니다.</td></tr>'}</tbody></table></div></section>
${r.missing.length ? `<section><h2>확인해 볼 상품</h2><p class="muted" style="margin:0 0 8px">같은 유통 형태 매장들의 이번 달 베스트 15 중 우리 매장에서 아직 안 팔린 상품입니다. 재고와 진열을 확인해 주세요.</p><ul class="plist">${r.missing.map((m) => `<li><div class="pcell">${ph(m.itemNo)}<span>${esc(m.name)}</span></div></li>`).join('')}</ul></section>` : ''}
<section><h2>일별 실적표</h2><div class="wrap"><table><thead><tr><th>날짜</th><th class="n">순매출</th><th class="n">작년 같은 요일</th><th class="n">전년 대비</th></tr></thead><tbody>${dtab}</tbody></table></div></section>
${voice(fb)}
<p class="muted">순매출 = 판매금액 − 반품금액 (ERP 판매정보현황 기준). 이 링크는 이 매장 전용입니다. 다른 사람에게 전달하지 마세요.</p>
</main></body></html>`;
}

function linksPage(rows, base, managers, recoUrl) {
  const order = ['백화점', '아울렛', '대리점', '기타'];
  const grpOf = (s) => (s.type === '가두점' ? '대리점' : order.includes(s.type) ? s.type : '기타');
  rows.sort((a, b) => order.indexOf(grpOf(a)) - order.indexOf(grpOf(b)) || retailer(a).localeCompare(retailer(b), 'ko') || b.net - a.net);
  const mgrs = [...new Set(rows.map((r) => managers.get(r.store_code)).filter(Boolean))].sort();
  const tr = rows.map((r) => `<tr data-m="${esc(managers.get(r.store_code) || '')}"><td>${esc(grpOf(r))}</td><td>${esc(r.store)}</td><td>${esc(managers.get(r.store_code) || '')}</td><td class="u"><a href="${esc(r.url)}" target="_blank" rel="noopener">${esc(r.url)}</a></td><td><button type="button" data-u="${esc(r.url)}" data-n="${esc(r.store)}">복사</button></td></tr>`).join('');
  return `<!doctype html><html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex,nofollow"><link rel="icon" href="/favicon.ico" sizes="any"><link rel="icon" type="image/png" sizes="32x32" href="/favicon-32.png"><link rel="apple-touch-icon" href="/apple-touch-icon.png"><title>매장 공유 링크</title>
<link rel="stylesheet" href="https://cdn.jsdelivr.net/gh/orioncactus/pretendard@v1.3.9/dist/web/static/pretendard.min.css"><style>${CSS}
td.u{max-width:340px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:12px}td.u a{color:var(--accent)}button{font:inherit;font-size:13px;border:1px solid var(--line);background:var(--panel);color:var(--fg);border-radius:8px;padding:5px 10px;cursor:pointer}
.bar2{display:flex;gap:10px;flex-wrap:wrap;align-items:center}select{font:inherit;padding:6px 8px;border-radius:8px;border:1px solid var(--line);background:var(--panel);color:var(--fg)}.danger{color:var(--down)}</style></head><body><main>
<div><h1>매장 공유 링크</h1><p class="muted">매장마다 그 매장 실적만 보이는 링크입니다. 비밀번호 없이 열리고, 판매 자료를 올릴 때마다 내용이 바뀝니다. 다른 매장 이름과 담당자 이름은 보이지 않습니다.</p></div>
${recoUrl ? `<section><h2>이달의 추천 · 밀 상품 (전 매장 공통)</h2><p class="muted" style="margin:0 0 8px">어패럴 복종·시즌별 "지금 밀 상품"을 비밀번호 없이 보여 주는 한 장짜리 시트입니다. 모든 매장에 같은 링크를 보내면 됩니다. (뒤에 <code>?n=12</code>처럼 붙이면 복종별 상품 개수를 바꿀 수 있어요)</p><div class="bar2"><a class="u" href="${esc(recoUrl)}" target="_blank" rel="noopener" style="color:var(--accent)">${esc(recoUrl)}</a><button type="button" id="rcopy" data-u="${esc(recoUrl)}">복사</button></div></section>` : ''}
<div class="bar2"><label>담당자 <select id="m"><option value="">전체</option>${mgrs.map((m) => `<option>${esc(m)}</option>`).join('')}</select></label>
<button type="button" id="all">보이는 링크 모두 복사 (매장명 + 링크)</button><a href="/">대시보드로 돌아가기</a></div>
<div class="wrap"><table><thead><tr><th>형태</th><th>매장</th><th>담당자</th><th>링크</th><th></th></tr></thead><tbody>${tr}</tbody></table></div>
<section><h2>링크가 새어 나갔을 때</h2><p class="muted" style="margin:0 0 10px">아래 버튼을 누르면 지금까지 보낸 링크가 모두 막히고 새 링크가 만들어집니다. 새 링크를 다시 보내야 합니다.</p>
<form method="post" action="/links/rotate" onsubmit="return confirm('지금까지 보낸 매장 링크가 모두 막힙니다. 계속할까요?')"><button type="submit" class="danger">모든 링크 새로 만들기</button></form></section>
<script>
const sel=document.getElementById('m');sel.onchange=()=>{document.querySelectorAll('tbody tr').forEach(t=>{t.hidden=!!sel.value&&t.dataset.m!==sel.value;});};
const copy=(t,b)=>navigator.clipboard.writeText(t).then(()=>{const o=b.textContent;b.textContent='복사됨';setTimeout(()=>b.textContent=o,1200);});
document.querySelectorAll('button[data-u]').forEach(b=>b.onclick=()=>copy((b.dataset.n?b.dataset.n+' ':'')+b.dataset.u,b));
document.getElementById('all').onclick=(e)=>copy([...document.querySelectorAll('tbody tr:not([hidden]) button[data-u]')].map(b=>b.dataset.n+' '+b.dataset.u).join('\\n'),e.target);
</script></main></body></html>`;
}

// ── 매장 공유용 "이달의 추천" 시트 (어패럴 복종·시즌별 밀 상품, 전사·성별 무관) ──
const RECO_KO = { DOWN: '다운', COAT: '코트·스커트', KNIT: '니트', 'WIND BREAKER': '바람막이·자켓', 'T-SHIRTS L': '긴팔 티', 'T-SHIRTS S': '반팔 티', PANTS: '팬츠', 'RAIN WEAR': '우의', ACC: '액세서리', Socks: '양말', 'H(임시)': '기타' };
const RECO_ITEMS = ['DOWN', 'KNIT', 'PANTS', 'WIND BREAKER', 'T-SHIRTS L', 'COAT', 'ACC', 'T-SHIRTS S', 'RAIN WEAR', 'Socks', 'H(임시)'];
const seasonLab = (se) => (!se || se.length < 4) ? (se || '') : '20' + se.slice(0, 2) + ' ' + (se.slice(2) === 'FW' ? 'FW' : se.slice(2) === 'SS' ? 'SS' : 'ALL');

function recoData(load) {
  const rows = table(load, 'cat_product.csv').filter((r) => r.cat === '어패럴');
  if (!rows.length) return null;
  const imRows = table(load, 'item_map.csv'), imBest = new Map();
  for (const x of imRows) { const n = +x.net || 0, c = imBest.get(x.product_code); if (!c || n > c.n) imBest.set(x.product_code, { no: x.item_no, n }); }
  const itemNoOf = (pc) => (imBest.get(pc) || {}).no || (/^\d{5}$/.test(pc) ? pc : '');

  const months = [...new Set(rows.map((r) => r.month))].sort();
  const recent = months.slice(-3), recentSet = new Set(recent);
  const lastM = months[months.length - 1], prevM = months[months.length - 2];

  const now = new Date(), curMM = String(now.getMonth() + 1).padStart(2, '0');
  const lyTargetM = (now.getFullYear() - 1) + '-' + curMM;
  const seasonIdx = {}, byItem = {};
  for (const r of table(load, 'ly_month_item.csv')) {
    const it = r.item; if (!RECO_ITEMS.includes(it)) continue;
    const o = byItem[it] || (byItem[it] = { m: {}, tot: 0 });
    const net = +r.net || 0; o.m[r.month] = (o.m[r.month] || 0) + net; o.tot += net;
  }
  for (const [it, o] of Object.entries(byItem)) { const mm = Object.keys(o.m).length || 1, avg = o.tot / mm; seasonIdx[it] = avg > 0 ? (o.m[lyTargetM] || 0) / avg : null; }

  const agg = {};
  for (const r of rows) {
    const it = r.item; if (!RECO_ITEMS.includes(it)) continue;
    const net = +r.net || 0, qty = +r.qty || 0;
    const o = agg[it] || (agg[it] = { recent: 0, last: 0, prev: 0, prod: new Map() });
    if (recentSet.has(r.month)) {
      o.recent += net;
      const pm = o.prod.get(r.product_code) || { net: 0, qty: 0, name: r.product_name, season: r.season };
      pm.net += net; pm.qty += qty; if (r.month === lastM) pm.season = r.season; o.prod.set(r.product_code, pm);
    }
    if (r.month === lastM) o.last += net;
    if (r.month === prevM) o.prev += net;
  }
  let list = RECO_ITEMS.filter((it) => agg[it] && agg[it].recent > 0).map((it) => { const o = agg[it]; return { it, recent: o.recent, last: o.last, mom: o.prev > 0 ? o.last / o.prev - 1 : null, sidx: seasonIdx[it], prod: o.prod }; });
  const volRank = new Map([...list].sort((a, b) => b.recent - a.recent).map((x, i) => [x.it, i]));
  for (const x of list) {
    const s = x.sidx, r = volRank.get(x.it);
    if (s != null) x.status = (s >= 1.15 || (r < 3 && s >= 0.5)) ? 'push' : s <= 0.4 ? 'cut' : 'keep';
    else x.status = x.mom != null && x.mom > 0.05 ? 'push' : x.mom != null && x.mom < -0.3 ? 'cut' : 'keep';
  }
  const sOrder = { push: 0, keep: 1, cut: 2 };
  list.sort((a, b) => sOrder[a.status] - sOrder[b.status] || b.recent - a.recent);
  list.forEach((x) => { x.top = [...x.prod.entries()].map(([pc, v]) => ({ pc, itemNo: itemNoOf(pc), ...v })).filter((v) => v.net > 0).sort((a, b) => b.net - a.net); });
  return { list, recent, lastM, curMM: +curMM };
}

function recoSheet(load, photos, meta, nShow) {
  const d = recoData(load);
  const head = (title) => `<!doctype html><html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex,nofollow"><link rel="icon" href="/favicon.ico" sizes="any"><title>${title}</title><link rel="stylesheet" href="https://cdn.jsdelivr.net/gh/orioncactus/pretendard@v1.3.9/dist/web/static/pretendard.min.css"><style>${CSS}
.rbadge{display:inline-block;padding:2px 9px;border-radius:999px;font-size:13px;font-weight:600}.rb-push{background:#1f7a3f;color:#fff}.rb-keep{background:var(--panel);border:1px solid var(--line)}.rb-cut{background:var(--panel);color:var(--muted);border:1px dashed var(--line)}
.rcards{display:grid;grid-template-columns:repeat(auto-fill,minmax(260px,1fr));gap:14px}
.rcard{border:1px solid var(--line);border-radius:12px;padding:14px;background:var(--panel)}
.rcard-h{display:flex;align-items:baseline;justify-content:space-between;gap:8px;margin-bottom:10px}.rcard-h b{font-size:16px}
.rlist{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:9px}
.rlist li{display:flex;align-items:center;gap:9px}.rrk{flex:0 0 auto;width:18px;text-align:right;color:var(--muted);font-size:12px}
.rt{display:flex;flex-direction:column;min-width:0}.rt .nm{font-size:14px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.rt .sub{font-size:12px;color:var(--muted)}</style></head><body><main>`;
  if (!d) return head('이달의 추천') + '<p style="padding:24px">아직 어패럴 판매 자료가 없습니다.</p></main></body></html>';

  const N = Math.max(3, Math.min(20, +nShow || 8));
  const photoSet = new Set((photos || []).map((x) => String(x).toUpperCase()));
  const ph = (it) => (it && photoSet.has(String(it).toUpperCase())) ? `<img src="/photos/${esc(it)}.jpg" alt="" loading="lazy" class="pth">` : '<span class="pth pth-empty"></span>';
  const push = d.list.filter((x) => x.status === 'push'), cut = d.list.filter((x) => x.status === 'cut');
  const period = `${+d.recent[0].slice(5, 7)}월~${+d.lastM.slice(5, 7)}월`;
  const badge = (s) => s === 'push' ? '<span class="rbadge rb-push">집중</span>' : s === 'cut' ? '<span class="rbadge rb-cut">축소</span>' : '<span class="rbadge rb-keep">유지</span>';

  const tbl = d.list.map((x) => `<tr><td>${esc(RECO_KO[x.it] || x.it)}</td><td class="n">${won(x.recent)}</td><td>${badge(x.status)}</td></tr>`).join('');
  const cards = push.map((x) => `<div class="rcard"><div class="rcard-h"><b>${esc(RECO_KO[x.it] || x.it)}</b><span class="muted">최근 3개월 ${won(x.recent)}</span></div><ul class="rlist">${x.top.slice(0, N).map((t, i) => `<li><span class="rrk">${i + 1}</span>${ph(t.itemNo)}<span class="rt"><span class="nm">${esc(t.name.replace(/^KR\s*/, ''))}</span><span class="sub">${esc(seasonLab(t.season))} · ${Math.round(t.qty).toLocaleString('ko-KR')}개</span></span></li>`).join('')}</ul></div>`).join('');
  const upd = meta && meta.last ? ` · 자료 ${esc(meta.last)} 기준` : '';

  return head('이달의 추천 · 밀 상품') +
    `<div><h1>이달의 추천 · 밀 상품 (어패럴)</h1><p class="muted">최근 3개월(${period}) 실적과 ${d.curMM}월 시즌성으로 고른 "지금 밀 복종"입니다. 전사 기준이며 비밀번호 없이 열립니다${upd}.</p></div>
<p class="muted" style="margin:0 0 6px">지금 집중할 복종: <b style="color:var(--fg)">${push.map((x) => esc(RECO_KO[x.it] || x.it)).join(' · ') || '—'}</b></p>
<div class="wrap"><table><thead><tr><th>복종</th><th class="n">최근 3개월</th><th>추천</th></tr></thead><tbody>${tbl}</tbody></table></div>
<section><h2>집중 복종 · 밀 상품 (사진)</h2><div class="rcards">${cards || '<p class="muted">집중 복종이 없습니다.</p>'}</div></section>
${cut.length ? `<p class="muted">지금은 비수기라 매대 비중을 줄일 복종: ${cut.map((x) => esc(RECO_KO[x.it] || x.it)).join(' · ')}. 재고 소진 위주로 운영하세요.</p>` : ''}
<p class="muted" style="margin-top:18px">신상(올해 FW)으로 마진, 이월(지난 시즌)로 물량을 함께 가져가세요. · 매달 판매 자료를 올리면 자동으로 바뀝니다.</p>
</main></body></html>`;
}

module.exports = { questions, getSecret, rotateSecret, sign, verify, report, page, storeList, linksPage, table, recoSheet };
