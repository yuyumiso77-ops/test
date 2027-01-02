// 판매정보현황 엑셀을 대시보드용 합계 CSV로 바꿉니다 (scripts/*.py와 같은 규칙).
// 매장·일자·상품 단위 합계만 만듭니다. 고객번호는 마일리지 고객별 표(mileage_customer.csv, mileage_alerts.csv)에만 남깁니다 — 저장 공간에만 두고 저장소에는 올리지 않습니다.
const ExcelJS = require('exceljs');

const TYPES = { C: '백화점', D: '아울렛', B: '가두점', A: '기타' };

function text(v) {
  if (v == null) return '';
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  if (typeof v === 'object') {
    if (v.richText) return v.richText.map((t) => t.text).join('');
    if (v.text != null) return String(v.text);
    if (v.result != null) return text(v.result);
    return '';
  }
  return String(v);
}
function num(v) {
  const n = Number(text(v).replace(/,/g, ''));
  return Number.isFinite(n) ? n : 0;
}
function dateText(v) {
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  const s = text(v).trim();
  const m = s.match(/^(\d{4})[-./]?(\d{1,2})[-./]?(\d{1,2})/);
  return m ? `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}` : '';
}

// 엑셀 첫 시트를 읽어 판매 줄 배열을 돌려줍니다. '전체' 파일에는 타이틀리스트도 들어 있어, 브랜드 열이 있으면 FJ만 읽습니다.
const OTHER_BRAND = (v) => { const b = text(v).trim(); return b !== '' && !/^foot\s*joy$|^FJ$/i.test(b); };
async function readRows(file) {
  const reader = new ExcelJS.stream.xlsx.WorkbookReader(file, { sharedStrings: 'cache', hyperlinks: 'ignore', styles: 'ignore', worksheets: 'emit' });
  for await (const sheet of reader) {
    let header = null, brandAt = -1, skipped = 0;
    const rows = [];
    for await (const row of sheet) {
      const vals = row.values; // 1부터 시작
      if (!header) { header = vals.map((v) => text(v).trim()); brandAt = header.indexOf('브랜드'); continue; }
      if (brandAt > 0 && OTHER_BRAND(vals[brandAt])) { skipped += 1; continue; }
      const r = {};
      header.forEach((h, i) => { if (USED.has(h)) r[h] = vals[i]; }); // 쓰는 열만 담아 메모리를 아낍니다
      rows.push(r);
    }
    return { header: header || [], rows, skipped };
  }
  return { header: [], rows: [], skipped: 0 };
}

const NEED = ['판매일자', '판매시간', '판매번호', '매장코드', '매장명', '상품코드', '상품명', '판매구분', '판매형태', '고객번호',
  'TAG가', '판매수량', '판매금액', '확정금액', '년도', '라인', '성별', '아이템', '시즌'];

const USED = new Set([...NEED, '색상명', '규격', 'ITEM번호', '적립마일리지', '사용마일리지', '프로모션명']);

const MILE_HEAD = ['date', 'store_code', 'earned', 'used', 'event_earned', 'use_receipts', 'use_sales'];
const MILE_CUST_HEAD = ['month', 'cust', 'store_code', 'receipts', 'net', 'earned', 'used', 'last_date', 'grant', 'buys', 'days', 'shoes', 'wear']; // buys·days: 반품을 빼고 남은 구매 건수·구매한 날 수, shoes: 성별+사이즈별 신발 수량(판매-반품) 'M55:1|W30:2', wear: 옷은 종류(T 윗옷·B 바지·치마)+성별-사이즈 'TM-XL:1|BW-26:2'
// 행사로 따로 준 것으로 보이는 마일리지 (판매 자료에는 지급 기록이 없음). 2026년 자료에서 추정: 이 기간 구매 고객만 5만원까지 더 썼습니다.
const MILE_GRANTS = [{ from: '2026-05-28', to: '2026-06-14', min: 200000, amount: 50000 }];
const MILE_ALERT_HEAD = ['kind', 'date', 'store_code', 'cust', 'amount', 'earned', 'used', 'receipts', 'max_day', 'ref_date', 'other'];

// 부정 적립·사용 점검. 규칙에 걸린 건을 고를 뿐, 부정이라고 판정하지는 않습니다. 기준을 바꾸려면 여기만 고칩니다 (public/mileage.js의 설명 글도 함께).
const MILE_RULE = { exchangeMin: 30, monthReceipts: 5, dayReceipts: 3, bigUse: 300000, maxRate: 0.2 };
// 신발·옷 사이즈: 여러 사람이 쓰는 번호를 찾는 데 씁니다. 용품·모자처럼 사이즈가 없는 상품과, S·M·L로 나온 바지·치마는 빼고 셉니다.
function sizeKey(productCode, size) {
  const m = /^F[A-Z]([SJ])([MW])([A-Z]?)/.exec(productCode); if (!m) return null;
  if (m[1] === 'S') { const n = size.replace(/\D/g, ''); return n ? ['shoe', m[2] + n] : null; }
  const waist = /^W(\d\d)$/.exec(size);
  if (waist) return ['wear', 'B' + m[2] + '-' + waist[1]];
  const s = size.replace(/^0+/, '').replace('2XL', 'XXL').replace('XXXL', '3XL');
  return !'APC'.includes(m[3]) && /^(XS|S|M|L|XL|XXL|3XL)$/.test(s) ? ['wear', 'T' + m[2] + '-' + s] : null;
}
function mileageAlerts(rows) {
  const min = (t) => { const m = /^(\d{1,2}):(\d{2})/.exec(t); return m ? +m[1] * 60 + +m[2] : NaN; };
  // 시각을 모르면 같은 날이면 가까운 것으로 봅니다 (정상 교환을 이상으로 잡지 않도록)
  const near = (a, b) => a.date === b.date && !(Math.abs(min(a.time) - min(b.time)) > MILE_RULE.exchangeMin);
  const alerts = [], people = new Map();
  for (const r of rows) if (/^F\d+$/.test(r.cust)) bump(people, r.cust + '\u0001' + r.storeCode, () => []).push(r);
  for (const list of people.values()) {
    list.sort((a, b) => cmp(a.date, b.date) || cmp(a.time, b.time) || cmp(a.receipt, b.receipt));
    const base = { store_code: list[0].storeCode, cust: list[0].cust };
    const sales = new Map(), returns = new Map(), pool = [];
    for (const r of list) {
      if (r.sale) {
        const s = bump(sales, r.receipt, () => ({ receipt: r.receipt, date: r.date, time: r.time, amount: 0, earned: 0, used: 0, open: 0 }));
        s.amount += r.amt; s.earned += r.earned; s.used += r.used;
        if (r.amt > 0) { s.open++; pool.push(r); }
        continue;
      }
      // 같은 상품·색상·규격·금액의 앞선 판매를 찾아, 그때 쌓고 쓴 마일리지가 반품에서 되돌려졌는지 봅니다
      const x = bump(returns, r.receipt, () => ({ date: r.date, time: r.time, amount: 0, earned: 0, used: 0, ref: '', back: 0, cut: 0, from: new Set() }));
      const gap = (s) => Math.abs(s.earned + r.earned) + Math.abs(s.used + r.used);
      const found = pool.filter((s) => s.productCode === r.productCode && s.option === r.option && s.amt === -r.amt);
      if (!found.length) continue; // 지난달에 산 상품 등
      const s = found.reduce((a, b) => (gap(b) < gap(a) ? b : a));
      pool.splice(pool.indexOf(s), 1); sales.get(s.receipt).open--;
      x.back += s.amt; x.cut -= r.earned; x.from.add(s.receipt);
      x.amount += s.amt; x.earned += s.earned + r.earned; x.used += s.used + r.used; x.ref = s.date;
    }
    const all = [...sales.values()], back = [...returns.values()];
    // 1) 반품했는데 적립이 덜 취소됐거나 쓴 마일리지를 돌려준 기록이 없는 건. 바로 다시 산 교환은 뺍니다.
    const left = { earned: Math.max(0, list.reduce((s, r) => s + r.earned, 0)), used: Math.max(0, list.reduce((s, r) => s + r.used, 0)) };
    for (const x of back) {
      const e = Math.min(Math.max(0, x.earned), left.earned), u = Math.min(Math.max(0, x.used), left.used);
      if (!(e || u)) continue;
      const again = all.filter((s) => s.amount > 0 && near(s, x) && !x.from.has(s.receipt)); // 취소한 원래 영수증은 새 구매가 아님
      if (again.reduce((a, s) => a + s.amount, 0) >= x.back / 2 && again.length) { // 교환: 추가 적립이 새 구매에도 다시 붙었을 때만 (취소된 적립률보다 새 구매의 적립률이 뚜렷이 높음)
        const amt = again.reduce((a, s) => a + s.amount, 0), rate = again.reduce((a, s) => a + s.earned, 0) / amt;
        if (e > u && x.back > 0 && rate - x.cut / x.back > 0.035) { left.earned -= e; alerts.push({ ...base, kind: 'double', date: x.date, amount: x.amount, earned: e - u, used: 0, ref_date: x.ref }); }
        continue;
      }
      left.earned -= e; left.used -= u;
      alerts.push({ ...base, kind: 'return', date: x.date, amount: x.amount, earned: e, used: u, ref_date: x.ref });
    }
    // 2) 한 고객번호로 구매가 유난히 많은 경우. 전부 반품한 영수증과 교환 영수증은 세지 않습니다.
    const byMonth = new Map();
    for (const s of all) if (s.open > 0 && !back.some((x) => near(s, x))) bump(byMonth, s.date.slice(0, 7), () => []).push(s);
    for (const live of byMonth.values()) {
      const day = new Map();
      for (const s of live) day.set(s.date, (day.get(s.date) || 0) + 1);
      const top = Math.max(0, ...day.values()), tot = (k) => live.reduce((a, s) => a + s[k], 0);
      if ((tot('earned') || tot('used')) && (live.length >= MILE_RULE.monthReceipts || top >= MILE_RULE.dayReceipts)) {
        alerts.push({ ...base, kind: 'many', date: live[live.length - 1].date, amount: tot('amount'), earned: tot('earned'), used: tot('used'), receipts: live.length, max_day: top });
      }
    }
    for (const s of all) {
      // 3) 한 번에 많이 쓴 구매  4) 있을 수 없는 값 (구매금액보다 많이 씀, 적립률이 너무 높음)
      if (s.used >= MILE_RULE.bigUse) alerts.push({ ...base, kind: 'big', date: s.date, amount: s.amount, earned: s.earned, used: s.used });
      if (s.used > Math.max(0, s.amount) || s.earned > Math.max(0, s.amount) * MILE_RULE.maxRate) alerts.push({ ...base, kind: 'error', date: s.date, amount: s.amount, earned: s.earned, used: s.used });
    }
  }
  // 5) 취소하고 같은 상품을 다른 번호로 다시 등록한 경우 (번호 바꿔 적립)
  //    회원 → 다른 회원(swap)은 모두, 비회원 → 회원(late)은 산 날이 지난 뒤에 바꾼 것만 봅니다.
  const same = (r) => [r.storeCode, r.productCode, r.option, Math.abs(r.amt)].join('\u0001'), sold = new Map(), moved = new Map(), taken = new Set();
  for (const r of rows) if (r.sale && r.amt > 0) bump(sold, same(r), () => []).push(r);
  for (const r of rows) {
    if (r.sale || !r.amt) continue;
    const list = sold.get(same(r)) || [], before = (s) => s.date < r.date || (s.date === r.date && s.time <= r.time);
    if (list.some((s) => s.cust === r.cust && r.cust && near(s, r) && s.time >= r.time)) continue; // 같은 고객이 바로 다시 삼
    const from = list.filter((s) => s.cust === r.cust && before(s)).pop();
    const to = from && list.find((s) => !taken.has(s) && s.cust !== r.cust && /^F\d+$/.test(s.cust) && near(s, r) && (s.earned || s.used));
    if (!to || (!r.cust && from.date >= to.date)) continue;
    taken.add(to);
    const o = bump(moved, to.receipt + '\u0001' + r.cust, () => ({ kind: r.cust ? 'swap' : 'late', date: to.date, store_code: to.storeCode, cust: to.cust, amount: 0, earned: 0, used: 0, ref_date: from.date, other: r.cust }));
    o.amount += to.amt; o.earned += to.earned; o.used += to.used;
  }
  alerts.push(...moved.values());
  return alerts.sort((a, b) => cmp(a.kind, b.kind) || cmp(a.date, b.date) || cmp(a.cust, b.cust));
}

function csv(columns, rows) {
  const esc = (v) => { const s = v == null ? '' : String(v); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  return [columns.join(','), ...rows.map((r) => columns.map((c) => esc(r[c])).join(','))].join('\n') + '\n';
}
function cmp(a, b) { return a < b ? -1 : a > b ? 1 : 0; }
function bump(map, key, init) { let o = map.get(key); if (!o) { o = init(); map.set(key, o); } return o; }

async function aggregate(file) {
  let header, raw, skipped;
  try { ({ header, rows: raw, skipped } = await readRows(file)); } catch (e) {
    throw new Error('엑셀(.xlsx) 파일을 읽지 못했습니다. ERP에서 내려받은 판매정보현황 엑셀이 맞는지 확인해 주세요.');
  }
  const missing = NEED.filter((c) => !header.includes(c));
  if (missing.length) throw new Error(`엑셀에 이 열이 없습니다: ${missing.join(', ')}. 판매정보현황 엑셀이 맞는지 확인해 주세요.`);

  const rows = [];
  for (const r of raw) {
    const date = dateText(r['판매일자']);
    if (!date) continue; // 합계 줄 등
    const storeCode = text(r['매장코드']).trim();
    const sale = text(r['판매구분']).trim() === '판매';
    const q0 = num(r['판매수량']), qty = Math.abs(q0) > 1e4 ? 0 : q0, amt = num(r['판매금액']); // 수량 칸에 상품 번호가 들어간 줄은 0개로
    const cust = text(r['고객번호']).trim();
    const genderRaw = text(r['성별']).trim();
    rows.push({
      date, storeCode, sale, qty, amt,
      confirmed: num(r['확정금액']), tag: num(r['TAG가']) * qty,
      store: text(r['매장명']).replace(/^FJ\s+/, '').trim(),
      type: TYPES[storeCode.charAt(0)] || '기타',
      receipt: date + storeCode + text(r['판매번호']).trim(),
      time: text(r['판매시간']).trim(),
      hour: text(r['판매시간']).trim().slice(0, 2),
      saleType: text(r['판매형태']).trim(),
      productCode: text(r['상품코드']).trim(), option: text(r['색상명']).trim() + '/' + text(r['규격']).trim(),
      itemNo: (() => { const it = text(r['ITEM번호']).trim(); return (it.match(/^(\d{5})/) || [])[1] || it.split(/\s+/)[0] || ''; })(),
      productName: text(r['상품명']).trim(),
      line: text(r['라인']).trim() || '기타',
      item: text(r['아이템']).trim() || '기타',
      genderRaw,
      gender: genderRaw === 'Man' ? '남성' : genderRaw === 'Woman' ? '여성' : '구분 없음',
      year: text(r['년도']).trim(), season: text(r['시즌']).trim(),
      cust, member: cust !== '',
      earned: num(r['적립마일리지']), used: num(r['사용마일리지']), promo: text(r['프로모션명']).trim(),
    });
  }
  if (!rows.length && skipped) throw new Error('이 엑셀에는 FOOTJOY 판매가 없습니다. 브랜드를 확인해 주세요.');
  if (!rows.length) throw new Error('판매 줄을 하나도 찾지 못했습니다. 판매일자 열을 확인해 주세요.');

  const out = {};
  const dates = rows.map((r) => r.date).sort();
  const first = dates[0], last = dates[dates.length - 1];

  // store_daily
  {
    const m = new Map();
    for (const r of rows) {
      const o = bump(m, [r.date, r.storeCode, r.store, r.type].join('\u0001'), () => ({ date: r.date, store_code: r.storeCode, store: r.store, type: r.type,
        sales: 0, returns: 0, net: 0, confirmed: 0, qty: 0, return_qty: 0, tag: 0, rec: new Set() }));
      if (r.sale) { o.sales += r.amt; o.rec.add(r.receipt); } else { o.returns -= r.amt; o.return_qty -= r.qty; }
      o.net += r.amt; o.confirmed += r.confirmed; o.qty += r.qty; o.tag += r.tag;
    }
    const list = [...m.values()].map((o) => ({ ...o, receipts: o.rec.size }))
      .sort((a, b) => cmp(a.date, b.date) || cmp(a.store_code, b.store_code) || cmp(a.store, b.store));
    out['store_daily.csv'] = csv(['date', 'store_code', 'store', 'type', 'sales', 'returns', 'net', 'confirmed', 'qty', 'return_qty', 'tag', 'receipts'], list);
  }

  // product_store (상품명은 가장 많이 쓰인 이름, 시즌 = 년도 끝 두 자리 + FW/SS/ALL)
  {
    const names = new Map(), seasons = new Map();
    for (const r of rows) {
      const c = bump(names, r.productCode, () => new Map());
      c.set(r.productName, (c.get(r.productName) || 0) + 1);
      if (!seasons.has(r.productCode)) {
        const tag = /Fall|Winter/.test(r.season) ? 'FW' : /Spring|Summer/.test(r.season) ? 'SS' : 'ALL';
        const yy = r.year.slice(-2);
        seasons.set(r.productCode, (/^\d\d$/.test(yy) ? yy : '--') + tag); // 년도가 없으면 --
      }
    }
    const nameOf = (code) => [...names.get(code)].sort((a, b) => b[1] - a[1] || cmp(a[0], b[0]))[0][0];
    const m = new Map();
    for (const r of rows) {
      const o = bump(m, [r.storeCode, r.line, r.item, r.genderRaw, r.productCode].join('\u0001'), () => ({ store_code: r.storeCode, line: r.line, item: r.item,
        gender: r.genderRaw, product_code: r.productCode, qty: 0, net: 0, confirmed: 0, tag: 0 }));
      o.qty += r.qty; o.net += r.amt; o.confirmed += r.confirmed; o.tag += r.tag;
    }
    const list = [...m.values()].map((o) => ({ ...o, product_name: nameOf(o.product_code), season: seasons.get(o.product_code) }))
      .sort((a, b) => cmp(a.store_code, b.store_code) || cmp(a.line, b.line) || cmp(a.item, b.item) || cmp(a.gender, b.gender) || cmp(a.product_code, b.product_code));
    out['product_store.csv'] = csv(['store_code', 'line', 'item', 'gender', 'product_code', 'product_name', 'season', 'qty', 'net', 'confirmed', 'tag'], list);
  }

  // sku_week: 월·주(일요일 시작)·매장·상품코드별 수량·순매출·TAG 금액 (매장 SKU 주간 탭)
  {
    const wk = (d) => { const x = Date.parse(d + 'T00:00:00Z'); return new Date(x - new Date(x).getUTCDay() * 864e5).toISOString().slice(0, 10); };
    const m = new Map();
    for (const r of rows) {
      if (!r.productCode) continue;
      const k = [r.date.slice(0, 7), wk(r.date), r.storeCode, r.productCode].join('\u0001');
      const o = bump(m, k, () => ({ qty: 0, net: 0, tag: 0 })); o.qty += r.qty; o.net += r.amt; o.tag += r.tag;
    }
    out['sku_week.csv'] = csv(['month', 'week', 'store_code', 'product_code', 'qty', 'net', 'tag'], [...m].filter(([, o]) => o.qty || o.net)
      .map(([k, o]) => { const [month, week, store_code, product_code] = k.split('\u0001'); return { month, week, store_code, product_code, qty: Math.round(o.qty), net: Math.round(o.net), tag: Math.round(o.tag) }; }));
  }

  // item_map: 상품코드 ↔ ITEM번호(스타일 번호, 사진 연결용)
  {
    const m = new Map();
    for (const r of rows) { if (!r.productCode || !r.itemNo) continue; const k = r.productCode + '\u0001' + r.itemNo; m.set(k, (m.get(k) || 0) + r.amt); }
    out['item_map.csv'] = csv(['product_code', 'item_no', 'net'], [...m].map(([k, net]) => { const [product_code, item_no] = k.split('\u0001'); return { product_code, item_no, net: Math.round(net) }; }));
  }

  // saletype_store
  {
    const m = new Map();
    for (const r of rows) {
      const o = bump(m, r.storeCode + '\u0001' + r.saleType, () => ({ store_code: r.storeCode, sale_type: r.saleType, net: 0, qty: 0, tag: 0 }));
      o.net += r.amt; o.qty += r.qty; o.tag += r.tag;
    }
    const list = [...m.values()].sort((a, b) => cmp(a.store_code, b.store_code) || cmp(a.sale_type, b.sale_type));
    out['saletype_store.csv'] = csv(['store_code', 'sale_type', 'net', 'qty', 'tag'], list);
  }

  // hour_store
  {
    const m = new Map();
    for (const r of rows) {
      const o = bump(m, r.storeCode + '\u0001' + r.hour, () => ({ store_code: r.storeCode, hour: r.hour, net: 0, rec: new Set() }));
      o.net += r.amt; if (r.sale) o.rec.add(r.receipt);
    }
    const list = [...m.values()].map((o) => ({ ...o, receipts: o.rec.size })).sort((a, b) => cmp(a.store_code, b.store_code) || cmp(a.hour, b.hour));
    out['hour_store.csv'] = csv(['store_code', 'hour', 'net', 'receipts'], list);
  }

  // member_daily (신규 가입 = 자료 마지막 달 번호 F+YYYYMM, 처음 구매한 날·매장에 한 번)
  {
    const recMember = new Map();
    for (const r of rows) if (r.member) recMember.set(r.receipt, true);
    const month = last.slice(0, 7).replace('-', '');
    const isNew = (c) => new RegExp(`^F${month}\\d+$`).test(c);
    const firstSeen = new Map();
    [...rows].filter((r) => isNew(r.cust)).sort((a, b) => cmp(a.date, b.date) || cmp(a.time, b.time))
      .forEach((r) => { if (!firstSeen.has(r.cust)) firstSeen.set(r.cust, r.date + '\u0001' + r.storeCode); });
    const m = new Map();
    const z = (r) => ({ date: r.date, store_code: r.storeCode, member_net: 0, nonmember_net: 0, member_sales: 0, nonmember_sales: 0,
      mrec: new Set(), nrec: new Set(), new_members: 0, new_member_net: 0 });
    for (const r of rows) {
      const o = bump(m, r.date + '\u0001' + r.storeCode, () => z(r));
      if (r.member) o.member_net += r.amt; else o.nonmember_net += r.amt;
      if (r.sale) {
        if (recMember.get(r.receipt)) { o.member_sales += r.amt; o.mrec.add(r.receipt); } else { o.nonmember_sales += r.amt; o.nrec.add(r.receipt); }
      }
      if (isNew(r.cust)) o.new_member_net += r.amt;
    }
    for (const v of firstSeen.values()) { const o = m.get(v); if (o) o.new_members += 1; }
    const list = [...m.values()].map((o) => ({ ...o, member_receipts: o.mrec.size, nonmember_receipts: o.nrec.size }))
      .sort((a, b) => cmp(a.date, b.date) || cmp(a.store_code, b.store_code));
    out['member_daily.csv'] = csv(['date', 'store_code', 'member_net', 'nonmember_net', 'member_sales', 'nonmember_sales', 'member_receipts', 'nonmember_receipts', 'new_members', 'new_member_net'], list);
  }

  // mileage_daily, mileage_customer (적립·사용마일리지 열이 없는 엑셀이면 머리글만 만듭니다)
  // 반품 줄의 마일리지는 음수라, 합계는 적립·사용 취소를 뺀 값입니다. event_earned = '마일리지' 행사가 붙은 판매의 적립액
  {
    const recUse = new Set();
    for (const r of rows) if (r.sale && r.used > 0) recUse.add(r.receipt);
    const m = new Map(), c = new Map(), sizeText = (q) => [...q].filter(([, n]) => n).sort((a, b) => cmp(a[0], b[0])).map(([k, n]) => k + ':' + n).join('|');
    for (const r of rows) {
      const useSale = r.sale && recUse.has(r.receipt);
      if (r.earned || r.used || useSale) {
        const o = bump(m, r.date + '\u0001' + r.storeCode, () => ({ date: r.date, store_code: r.storeCode, earned: 0, used: 0, event_earned: 0, use_sales: 0, rec: new Set() }));
        o.earned += r.earned; o.used += r.used;
        if (r.promo.includes('마일리지')) o.event_earned += r.earned;
        if (useSale) { o.use_sales += r.amt; o.rec.add(r.receipt); }
      }
      if (/^F\d+$/.test(r.cust)) { // 회원번호 형식만 남깁니다
        const o = bump(c, r.date.slice(0, 7) + r.cust + '\u0001' + r.storeCode, () => ({ month: r.date.slice(0, 7), cust: r.cust, store_code: r.storeCode, net: 0, earned: 0, used: 0, last_date: '', rec: new Set(), day: new Map(), buy: new Map(), shoe: new Map(), wear: new Map() }));
        o.net += r.amt; o.earned += r.earned; o.used += r.used;
        if (r.sale) { o.rec.add(r.receipt); if (r.date > o.last_date) o.last_date = r.date; }
        if (r.earned || r.used) o.mile = true;
        o.buy.set(r.receipt, (o.buy.get(r.receipt) || 0) + r.amt);
        const size = sizeKey(r.productCode, r.option.split('/').pop());
        if (size) o[size[0]].set(size[1], (o[size[0]].get(size[1]) || 0) + (r.sale ? 1 : -1));
        if (MILE_GRANTS.some((g) => r.date >= g.from && r.date <= g.to)) o.day.set(r.date, (o.day.get(r.date) || 0) + (r.saleType === '정상' ? r.amt : 0));
      }
    }
    out['mileage_daily.csv'] = csv(MILE_HEAD, [...m.values()].map((o) => ({ ...o, use_receipts: o.rec.size }))
      .sort((a, b) => cmp(a.date, b.date) || cmp(a.store_code, b.store_code)));
    out['mileage_alerts.csv'] = csv(MILE_ALERT_HEAD, mileageAlerts(rows));
    out['mileage_customer.csv'] = csv(MILE_CUST_HEAD, [...c.values()].filter((o) => o.mile).map((o) => ({ ...o, receipts: o.rec.size, grant: Math.max(0, ...MILE_GRANTS.map((g) => ([...o.day].some(([d, a]) => d >= g.from && d <= g.to && a >= g.min) ? g.amount : 0))) || '',
      ...(() => { const live = [...o.buy].filter(([, a]) => a > 0); return { buys: live.length, days: new Set(live.map(([k]) => k.slice(0, 10))).size }; })(),
      shoes: sizeText(o.shoe), wear: sizeText(o.wear) }))
      .sort((a, b) => cmp(a.month, b.month) || cmp(a.cust, b.cust) || cmp(a.store_code, b.store_code)));
  }

  // gender_daily, gender_item_daily
  {
    const g = new Map(), gi = new Map();
    for (const r of rows) {
      const o = bump(g, [r.date, r.storeCode, r.gender].join('\u0001'), () => ({ date: r.date, store_code: r.storeCode, gender: r.gender, net: 0, qty: 0 }));
      o.net += r.amt; o.qty += r.qty;
      const p = bump(gi, [r.date, r.storeCode, r.gender, r.item, r.line].join('\u0001'), () => ({ date: r.date, store_code: r.storeCode, gender: r.gender, item: r.item, line: r.line, net: 0, qty: 0 }));
      p.net += r.amt; p.qty += r.qty;
    }
    out['gender_daily.csv'] = csv(['date', 'store_code', 'gender', 'net', 'qty'],
      [...g.values()].sort((a, b) => cmp(a.date, b.date) || cmp(a.store_code, b.store_code) || cmp(a.gender, b.gender)));
    out['gender_item_daily.csv'] = csv(['date', 'store_code', 'gender', 'item', 'line', 'net', 'qty'],
      [...gi.values()].sort((a, b) => cmp(a.date, b.date) || cmp(a.store_code, b.store_code) || cmp(a.gender, b.gender) || cmp(a.item, b.item) || cmp(a.line, b.line)));
  }

  const net = rows.reduce((s, r) => s + r.amt, 0);
  const meta = { mileage: header.includes('적립마일리지') && header.includes('사용마일리지'), first, last, rows: rows.length, stores: new Set(rows.map((r) => r.storeCode)).size, net };
  return { files: out, meta };
}

module.exports = { aggregate, TYPES, MILE_HEAD, MILE_CUST_HEAD, MILE_ALERT_HEAD };

if (require.main === module) {
  // 명령줄: node aggregate.js 판매정보현황.xlsx 출력폴더
  const fs = require('fs'), path = require('path');
  aggregate(process.argv[2]).then(({ files, meta }) => {
    const dir = process.argv[3] || '.';
    fs.mkdirSync(dir, { recursive: true });
    for (const [name, body] of Object.entries(files)) fs.writeFileSync(path.join(dir, name), body);
    console.log(JSON.stringify(meta));
  }).catch((e) => { console.error(e.message); process.exit(1); });
}
