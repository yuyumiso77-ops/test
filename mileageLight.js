// 매장 공유 링크에 보여 줄 이번 달 마일리지 신호등. 계산은 public/mileage.js의 '매장 신호등'(당월)과 같아야 합니다.
// 매장에는 색과 건수만 보냅니다. 고객번호와 걸린 이유는 밖으로 내보내지 않습니다.
const POINT = { error: 3, swap: 2, over: 2, return: 1, double: 1, many: 1, late: 1, big: 1 }, RED = 3, YELLOW = 2, HIGH = 2;
const FILES = ['store_daily.csv', 'mileage_daily.csv', 'mileage_customer.csv', 'mileage_alerts.csv', 'month_mileage_customer.csv', 'month_mileage_alerts.csv'];
const nextMonth = (m) => (m.slice(5) === '12' ? +m.slice(0, 4) + 1 + '-01' : m.slice(0, 5) + String(+m.slice(5) + 1).padStart(2, '0'));

// load(파일이름) → { head, rows } 또는 null. 결과: 매장코드 → { lv: r|y|g, p: 점수, n: 확인할 건수, high: 사용 비중 높음 }
function lights(load) {
  const read = (name) => { const t = load(name); return t ? { at: Object.fromEntries(t.head.map((h, i) => [h, i])), rows: t.rows } : { at: {}, rows: [] }; };
  const [sd, md, mc, ma, hc, ha] = FILES.map(read), out = new Map();
  if (!sd.rows.length || !md.rows.length || !mc.rows.length) return out;
  const add = (m, k, v) => m.set(k, (m.get(k) || 0) + (+v || 0));
  let first = '9999'; const net = new Map();
  for (const r of sd.rows) { const d = r[sd.at.date]; if (d < first) first = d; add(net, r[sd.at.store_code], r[sd.at.net]); }
  const cur = first.slice(0, 7), used = new Map();
  for (const r of md.rows) add(used, r[md.at.store_code], r[md.at.used]);
  let tu = 0, tn = 0; for (const [c, u] of used) { tu += u; tn += net.get(c) || 0; }
  const avg = tn > 0 ? tu / tn : Infinity, point = new Map(), count = new Map();
  const hit = (code, kind) => { add(point, code, POINT[kind] || 0); add(count, code, 1); };

  // 점검 목록. 반품은 남은 적립에서 돌려주지 않은 사용을 빼고, 고객이 손해를 본 건은 세지 않습니다.
  const owed = new Map();
  const scan = (t, now) => { for (const r of t.rows) {
    if (!now && r[t.at.month] === cur) continue;
    const kind = r[t.at.kind], gap = +r[t.at.earned] - +r[t.at.used];
    if (kind === 'return' && gap < 0) add(owed, r[t.at.cust], -gap);
    if (now && (kind !== 'return' || gap > 0)) hit(r[t.at.store_code], kind);
  } };
  scan(ha, false); scan(ma, true);

  // 쌓은 것보다 더 쓴 고객: 가입한 달부터 자료가 다 있고, 마지막으로 쓴 달이 이번 달인 고객만
  const have = new Set([cur]), users = new Set(), own = new Map();
  for (const r of hc.rows) have.add(r[hc.at.month]);
  for (const r of mc.rows) if (+r[mc.at.used] > 0) users.add(r[mc.at.cust]);
  const collect = (t, now) => { for (const r of t.rows) {
    const id = r[t.at.cust]; if (!users.has(id) || (!now && r[t.at.month] === cur)) continue;
    const o = own.get(id) || { used: 0, earned: 0, grant: 0, code: '', top: 0 }, u = +r[t.at.used] || 0;
    o.used += u; o.earned += +r[t.at.earned] || 0; o.grant = Math.max(o.grant, +r[t.at.grant] || 0);
    if (u > o.top) { o.top = u; o.code = r[t.at.store_code]; } own.set(id, o);
  } };
  collect(hc, false); collect(mc, true);
  const end = [...have].sort().pop();
  for (const [id, o] of own) {
    const join = id.slice(1, 5) + '-' + id.slice(5, 7), gap = o.used - o.earned - (owed.get(id) || 0);
    if (gap < 500 || !/^\d{4}-(0[1-9]|1[0-2])$/.test(join) || join > end || (o.grant && gap <= o.grant + 500)) continue;
    let full = true; for (let m = join; m <= end && full; m = nextMonth(m)) full = have.has(m);
    if (full) hit(o.code, 'over');
  }

  for (const [code, u] of used) {
    const n = net.get(code) || 0, high = n > 0 && u / n > avg * HIGH, p = (point.get(code) || 0) + (high ? 1 : 0);
    out.set(code, { lv: p >= RED ? 'r' : p >= YELLOW ? 'y' : 'g', p, n: count.get(code) || 0, high });
  }
  return out;
}
module.exports = { lights, FILES };
