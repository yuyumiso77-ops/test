// 매장 공유 링크에 보여 줄 마일리지 신호등(이번 달과 월별). 계산은 public/mileage.js의 '매장 신호등'(당월·월간)과 같아야 합니다.
// 매장에는 색과 건수만 보냅니다. 고객번호와 걸린 이유는 밖으로 내보내지 않습니다.
const POINT = { error: 3, swap: 2, over: 2, return: 1, double: 1, many: 1, late: 1, big: 1 }, RED = 3, YELLOW = 2, HIGH = 2;
const FILES = ['store_daily.csv', 'mileage_daily.csv', 'mileage_customer.csv', 'mileage_alerts.csv', 'month_mileage.csv', 'month_mileage_customer.csv', 'month_mileage_alerts.csv'];
const nextMonth = (m) => (m.slice(5) === '12' ? +m.slice(0, 4) + 1 + '-01' : m.slice(0, 5) + String(+m.slice(5) + 1).padStart(2, '0'));

// load(파일이름) → { head, rows } 또는 null.
// 결과: { cur: 이번 달, months: 자료가 있는 달, by: 매장코드 → Map(달 → { lv: r|y|g, p: 점수, n: 확인할 건수, high: 사용 비중 높음 }) }
function lights(load) {
  const read = (name) => { const t = load(name); return t ? { at: Object.fromEntries(t.head.map((h, i) => [h, i])), rows: t.rows } : { at: {}, rows: [] }; };
  const [sd, md, mc, ma, hm, hc, ha] = FILES.map(read), by = new Map();
  const add = (m, k, v) => m.set(k, (m.get(k) || 0) + (+v || 0));
  let first = '9999'; const net = new Map();
  for (const r of sd.rows) { const d = r[sd.at.date]; if (d < first) first = d; add(net, r[sd.at.store_code], r[sd.at.net]); }
  const cur = first.slice(0, 7);
  // 지난달 기록과 이번 달 자료를 이어 읽습니다. 지난달 기록 중 이번 달과 겹치는 줄은 쓰지 않습니다.
  const each = (old, now, fn) => { for (const r of old.rows) if (r[old.at.month] !== cur) fn(r, old.at, r[old.at.month]); for (const r of now.rows) fn(r, now.at, cur); };

  // 매장·달별 순매출과 사용 금액, 달별 전체 평균 사용 비중
  const have = new Set(), rows = [], sums = new Map(), used = new Map();
  each(hc, mc, (r, at, m) => have.add(m));
  for (const r of hm.rows) if (r[hm.at.month] !== cur) rows.push({ m: r[hm.at.month], code: r[hm.at.store_code], used: +r[hm.at.used] || 0, net: r[hm.at.net] === '' || r[hm.at.net] == null ? null : +r[hm.at.net] });
  for (const r of md.rows) add(used, r[md.at.store_code], r[md.at.used]);
  for (const [code, u] of used) rows.push({ m: cur, code, used: u, net: net.get(code) || 0 });
  for (const r of rows) { const o = sums.get(r.m) || { u: 0, n: 0 }; o.u += r.used; o.n = r.net == null ? NaN : o.n + r.net; sums.set(r.m, o); }

  const point = new Map(), count = new Map(), key = (code, m) => code + '|' + m;
  const hit = (code, m, kind) => { add(point, key(code, m), POINT[kind] || 0); add(count, key(code, m), 1); };
  // 점검 목록. 반품은 남은 적립에서 돌려주지 않은 사용을 빼고, 고객이 손해를 본 건은 세지 않습니다.
  const owed = new Map();
  each(ha, ma, (r, at, m) => {
    const kind = r[at.kind], gap = +r[at.earned] - +r[at.used];
    if (kind === 'return' && gap < 0) add(owed, r[at.cust], -gap);
    if (kind !== 'return' || gap > 0) hit(r[at.store_code], m, kind);
  });

  // 쌓은 것보다 더 쓴 고객: 가입한 달부터 자료가 다 있는 고객만. 가장 많이 쓴 매장의 마지막으로 쓴 달에 셉니다.
  const own = new Map(), end = [...have].sort().pop() || '';
  each(hc, mc, (r, at, m) => {
    const id = r[at.cust], u = +r[at.used] || 0; let o = own.get(id);
    if (!o) own.set(id, o = { used: 0, earned: 0, grant: 0, code: '', top: 0, last: '' });
    o.used += u; o.earned += +r[at.earned] || 0; o.grant = Math.max(o.grant, +r[at.grant] || 0);
    if (u > o.top) { o.top = u; o.code = r[at.store_code]; }
    if (u > 0 && m > o.last) o.last = m;
  });
  for (const [id, o] of own) {
    const gap = o.used - o.earned - (owed.get(id) || 0); if (gap < 500 || !o.last) continue;
    const join = id.slice(1, 5) + '-' + id.slice(5, 7);
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(join) || join > end || (o.grant && gap <= o.grant + 500)) continue;
    let full = true; for (let m = join; m <= end && full; m = nextMonth(m)) full = have.has(m);
    if (full) hit(o.code, o.last, 'over');
  }

  for (const r of rows) {
    if (!have.has(r.m)) continue; // 점검 자료가 있는 달만
    const s = sums.get(r.m), k = key(r.code, r.m), high = r.net > 0 && r.used / r.net > s.u / s.n * HIGH, p = (point.get(k) || 0) + (high ? 1 : 0);
    if (!by.has(r.code)) by.set(r.code, new Map());
    by.get(r.code).set(r.m, { lv: p >= RED ? 'r' : p >= YELLOW ? 'y' : 'g', p, n: count.get(k) || 0, high });
  }
  return { cur, months: [...new Set(rows.map((r) => r.m))].filter((m) => have.has(m)).sort(), by };
}
module.exports = { lights, FILES };
