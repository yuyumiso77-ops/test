// 지난달 다시 보기: 대시보드에서 '기준 달'을 고르면(?m=YYYY-MM) 그 달이 '이번 달'이던 때의 자료를 월별 기록에서 다시 만듭니다.
// 파일은 고치지 않습니다. 날짜별 기록이 없는 달(회원·아이템)은 한 달 합계 한 줄로 주고 est = 1을 붙입니다 → 화면에서 주별·하루 비교를 뺍니다.
const CACHE_MONTHS = 3;
// 그 달보다 앞선 줄만 두면 되는 기록
const BEFORE = new Set(['hist_store_daily.csv', 'month_item.csv', 'month_member.csv', 'month_saletype.csv', 'month_product.csv', 'month_product_store.csv', 'cat_month.csv', 'cat_product.csv']);
// 그해보다 앞선 줄만 두면 되는 전년 자료
const LAST_YEAR = new Set(['ly_store_daily.csv', 'ly_month_item.csv', 'ly_month_member.csv', 'ly_month_saletype.csv']);
const MEMBER = ['member_net', 'nonmember_net', 'member_sales', 'nonmember_sales', 'member_receipts', 'nonmember_receipts', 'new_members', 'new_member_net'];

// load(파일 이름) → {head, rows} | null (해가 바뀐 뒤의 전년 자료 이어 붙이기까지 끝난 표)
// sku() → 매장별 주간 품번 줄 [month, week, store_code, product_code, qty, net, tag]
// stamp() → 자료가 바뀌면 달라지는 글자, lyItems(마지막 날) → 작년 같은 달 아이템별 자료, fixNames(표) → 예전 아이템 이름 맞추기
module.exports = function pastMonth({ load, sku, stamp, lyItems, fixNames }) {
  const cache = new Map(); let ver = '', list = null;
  const col = (t, h) => t.head.indexOf(h);
  const pick = (t, test) => (t ? { head: t.head, rows: t.rows.filter((r) => test(r[0])) } : null);
  const fresh = () => { const v = stamp(); if (v !== ver) { ver = v; cache.clear(); list = null; } };

  function months() {
    fresh();
    if (list) return list;
    const of = (name, test = () => true) => { const t = load(name); return new Set(t ? t.rows.map((r) => r[0].slice(0, 7)).filter((m) => /^\d{4}-\d\d$/.test(m) && test(m)) : []); };
    const cur = [...of('store_daily.csv')].sort().pop() || '';
    list = { cur, months: [...of('hist_store_daily.csv', (m) => m < cur)].sort().reverse() };
    return list;
  }

  const build = {
    'store_daily.csv': (m) => pick(load('hist_store_daily.csv'), (d) => d.slice(0, 7) === m),
    'hour_store.csv': (m) => { const t = load('month_hour.csv'); return { head: ['store_code', 'hour', 'net', 'receipts'], rows: t ? t.rows.filter((r) => r[0] === m).map((r) => r.slice(1)) : [] }; },
    'saletype_store.csv': (m) => { const t = load('month_saletype.csv'), h = ['store_code', 'sale_type', 'net', 'qty', 'tag'], ix = h.map((c) => (t ? col(t, c) : -1)); return { head: h, rows: t ? t.rows.filter((r) => r[0] === m).map((r) => ix.map((i) => r[i])) : [] }; },
    'member_daily.csv': (m) => {
      const head = ['date', 'store_code', ...MEMBER], d = pick(load('hist_member_daily.csv'), (x) => x.slice(0, 7) === m);
      if (d && d.rows.length) return d;
      const t = load('month_member.csv'), end = lastDay(m);
      const ix = t && ['store_code', ...MEMBER].map((c) => col(t, c));
      return { head: [...head, 'est'], rows: t ? t.rows.filter((r) => r[0] === m).map((r) => [end, ...ix.map((i) => r[i]), '1']) : [] };
    },
    'gender_item_daily.csv': (m) => {
      const d = pick(load('hist_gender_item_daily.csv'), (x) => x.slice(0, 7) === m);
      if (d && d.rows.length) return fixNames(d);
      const t = load('month_item.csv'), end = lastDay(m), h = ['store_code', 'gender', 'item', 'line', 'net', 'qty'], ix = t && h.map((c) => col(t, c));
      return { head: ['date', ...h, 'est'], rows: t ? t.rows.filter((r) => r[0] === m).map((r) => [end, ...ix.map((i) => r[i]), '1']) : [] };
    },
    'gender_daily.csv': (m) => {
      const t = table('gender_item_daily.csv', m), ix = ['date', 'store_code', 'gender', 'net', 'qty'].map((c) => col(t, c)), e = col(t, 'est'), by = new Map();
      for (const r of t.rows) { const k = ix.slice(0, 3).map((i) => r[i]).join('\u0001'), o = by.get(k) || [0, 0]; o[0] += +r[ix[3]] || 0; o[1] += +r[ix[4]] || 0; by.set(k, o); }
      return { head: ['date', 'store_code', 'gender', 'net', 'qty', 'est'], rows: [...by].map(([k, o]) => [...k.split('\u0001'), String(o[0]), String(o[1]), e >= 0 ? '1' : '']) };
    },
    'ly_gender_item_daily.csv': (m) => lyItems(lastDay(m)),
    // 매장·상품별 한 달 합계는 주간 품번 기록에서 (이름·아이템은 상품 목록에서). 확정금액은 남아 있지 않아 뺍니다.
    'product_store.csv': (m) => {
      const p = load('products.csv'), by = new Map(), info = new Map(p ? p.rows.map((r) => [r[0], r]) : []);
      const c = p ? ['line', 'item', 'gender', 'product_name', 'season'].map((h) => col(p, h)) : [];
      for (const rows of sku().values()) for (const r of rows) {
        if (r[0] !== m) continue;
        const k = r[2] + '\u0001' + r[3], o = by.get(k) || [0, 0, 0]; o[0] += +r[4] || 0; o[1] += +r[5] || 0; o[2] += +r[6] || 0; by.set(k, o);
      }
      const rows = [];
      for (const [k, o] of by) { if (!o[0] && !o[1]) continue; const [sc, pc] = k.split('\u0001'), x = info.get(pc), g = (i) => (x ? x[c[i]] : ''); rows.push([sc, g(0) || '기타', g(1) || '기타', g(2), pc, g(3) || pc, g(4), String(o[0]), String(o[1]), '', String(o[2])]); }
      return fixNames({ head: ['store_code', 'line', 'item', 'gender', 'product_code', 'product_name', 'season', 'qty', 'net', 'confirmed', 'tag'], rows });
    },
    // 재고와 이동 추천은 지금 것만 있어 지난달에는 비웁니다
    ...Object.fromEntries(['store_stock.csv', 'rt_moves.csv', 'rt_sales.csv'].map((n) => [n, () => { const t = load(n); return { head: t ? t.head : ['store_code'], rows: [] }; }])),
    'competitors.csv': (m) => pick(load('competitors.csv'), (x) => x <= m),
  };
  // 그 달의 마지막 판매일 (전체 매장 기준)
  const lastDay = (m) => table('store_daily.csv', m).rows.reduce((a, r) => (r[0] > a ? r[0] : a), '');

  // 그 달 기준 표. 바꿀 것이 없는 자료면 null → 지금 자료를 그대로 씁니다.
  function table(name, m) {
    fresh();
    const fn = BEFORE.has(name) ? () => pick(load(name), (d) => d.slice(0, 7) < m) : LAST_YEAR.has(name) ? () => pick(load(name), (d) => d.slice(0, 4) < m.slice(0, 4)) : Object.hasOwn(build, name) ? () => build[name](m) : null;
    if (!fn) return null;
    let c = cache.get(m);
    if (c) { cache.delete(m); } else c = new Map();
    cache.set(m, c); while (cache.size > CACHE_MONTHS) cache.delete(cache.keys().next().value); // 최근에 본 몇 달만 기억
    if (!c.has(name)) c.set(name, fn());
    return c.get(name);
  }
  return { months, table, has: (m) => months().months.includes(m) };
};
