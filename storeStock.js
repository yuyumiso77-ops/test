// 매장시점재고현황 엑셀 → 주간 로테이션(RT)
//  - store_stock.csv : 매장×품번(상품코드) 요약(재고·이월 + 최근 4주 판매) — RT 커버리지/상태용
//  - rt_moves.csv    : 색상(ITEM번호)·사이즈(규격)별 재고 이동 추천 (품번 주판매를 사이즈 인기도로 배분)
const ExcelJS = require('exceljs');
const fs = require('fs');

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
function num(v) { const n = Number(text(v).replace(/,/g, '')); return Number.isFinite(n) ? n : 0; }
function mtype(s) { if (s.includes('백화점')) return '백화점'; if (s.includes('아울렛')) return '아울렛'; if (s.includes('대리점') || s.includes('가두')) return '대리점'; return '기타'; }

// 엑셀을 스트리밍으로 읽어 (매장,품번,ITEM번호,규격)별 재고·이월·판매를 합칩니다.
async function parseSku(file) {
  const reader = new ExcelJS.stream.xlsx.WorkbookReader(file, { sharedStrings: 'cache', hyperlinks: 'ignore', styles: 'ignore', worksheets: 'emit' });
  const sku = new Map();
  for await (const sheet of reader) {
    let H = null;
    for await (const row of sheet) {
      const vals = row.values;
      if (!H) { H = {}; vals.forEach((v, i) => { const t = text(v).trim(); if (t && !(t in H)) H[t] = i; }); continue; }
      const g = (name) => { const i = H[name]; return i != null ? vals[i] : undefined; };
      const sc = text(g('매장코드')).trim(), pc = text(g('상품코드')).trim();
      if (!sc || !pc) continue;
      const it = text(g('ITEM번호')).trim(), sz = text(g('규격')).trim();
      const k = sc + '\u0001' + pc + '\u0001' + it + '\u0001' + sz;
      let a = sku.get(k);
      if (!a) { a = { sc, pc, it, sz, store: text(g('매장명')).trim(), type: mtype(text(g('매장구분'))), name: text(g('상품명')).trim(), color: text(g('색상명')).trim(), stock: 0, carry: 0, sold: 0 }; sku.set(k, a); }
      a.stock += num(g('재고수량')); a.carry += num(g('이월수량')); a.sold += num(g('판매수량'));
    }
    break;
  }
  if (!sku.size) throw new Error('매장별 재고 파일에서 매장코드·상품코드·재고수량 열을 찾지 못했습니다. (매장시점재고현황 엑셀이 맞는지 확인해 주세요)');
  return [...sku.values()];
}

// sku_week + hist_sku_week에서 최근 4주 (매장,품번)별 주평균 판매
function recentWeekVel(swFile, hwFile) {
  const parse = (p) => {
    try {
      if (!p || !fs.existsSync(p)) return [];
      const L = fs.readFileSync(p, 'utf8').trim().split('\n');
      const h = L[0].split(','), wi = h.indexOf('week'), si = h.indexOf('store_code'), pi = h.indexOf('product_code'), qi = h.indexOf('qty');
      if (wi < 0 || si < 0 || pi < 0) return [];
      return L.slice(1).map((l) => { const c = l.split(','); return { w: c[wi], s: c[si], p: c[pi], q: Number(c[qi]) || 0 }; });
    } catch { return []; }
  };
  const all = parse(swFile).concat(parse(hwFile));
  const weeks = [...new Set(all.map((r) => r.w).filter(Boolean))].sort().slice(-4);
  const wset = new Set(weeks), sum = new Map();
  for (const r of all) if (wset.has(r.w)) { const k = r.s + '\u0001' + r.p; sum.set(k, (sum.get(k) || 0) + r.q); }
  const vel = new Map(); for (const [k, q] of sum) vel.set(k, q / 4);
  return { weeks, vel };
}

// 색상·사이즈(SKU)별 이동 추천: 품번 주판매(vel)를 사이즈 판매 비중으로 배분해 받을 매장의 부족분 산출
// products.csv에서 품번 → 분류(어패럴/골프화/장갑)·아이템·시즌
function loadCatMap(productsFile) {
  const map = new Map();
  try {
    if (!productsFile || !fs.existsSync(productsFile)) return map;
    const L = fs.readFileSync(productsFile, 'utf8').trim().split('\n');
    const h = L[0].split(','), pi = h.indexOf('product_code'), li = h.indexOf('line'), ii = h.indexOf('item'), si = h.indexOf('season');
    if (pi < 0) return map;
    const catOf = (line) => (line === 'Shoes' || line === 'S(임시)' ? '골프화' : line === 'Glove' ? '장갑' : '어패럴');
    for (let k = 1; k < L.length; k++) { const c = L[k].split(','); const pc = c[pi]; if (!pc || map.has(pc)) continue; map.set(pc, { cat: catOf((c[li] || '').trim()), item: (c[ii] || '').trim(), season: si >= 0 ? (c[si] || '').trim() : '' }); }
  } catch { /* 무시 */ }
  return map;
}

function buildMoves(skuRows, vel, catMap = new Map(), TARGET = 2) {
  const sName = new Map(), sType = new Map();
  for (const a of skuRows) { if (a.store) sName.set(a.sc, a.store); if (a.type) sType.set(a.sc, a.type); }
  const isClosed = (sc) => /폐점|사용중지/.test(sName.get(sc) || '');   // Q10: 폐점·사용중지 = 보내기만
  const isDept = (t) => t === '백화점' || t === '아울렛';
  const KEEP_WK = 4, OVER_WK = 6;                                        // Q7: 과잉=6주치 초과, 사이즈당 1개는 남김
  const byPc = new Map();
  for (const a of skuRows) { let l = byPc.get(a.pc); if (!l) byPc.set(a.pc, (l = [])); l.push(a); }
  const moves = [];
  for (const [pc, lst] of byPc) {
    const netSku = new Map(), netStock = new Map(), stockTot = new Map(), stk = new Map();
    let netPc = 0; const stores = new Set(), sizes = new Set();
    for (const a of lst) {
      const k = a.it + '\u0001' + a.sz, st = Math.max(0, a.stock);
      netSku.set(k, (netSku.get(k) || 0) + a.sold); netPc += a.sold;
      netStock.set(k, (netStock.get(k) || 0) + st);
      stockTot.set(a.sc, (stockTot.get(a.sc) || 0) + st);
      stk.set(a.sc + '\u0001' + k, a); stores.add(a.sc); sizes.add(k);
    }
    if (netPc <= 0) continue; // 판매 전혀 없는 품번은 로테이션 대상 아님
    // Q6: 사이즈 수요 = 판매수량 우선. 안 팔린 사이즈는 전사 재고 비중으로 '소량(품번 판매의 5%)'만 보완(핵심 사이즈 품절 포착)
    let neverStock = 0; for (const k of sizes) if ((netSku.get(k) || 0) <= 0) neverStock += (netStock.get(k) || 0);
    const FB = netPc * 0.05;
    const weight = new Map(); let wsum = 0;
    for (const k of sizes) { const s = netSku.get(k) || 0; const w = s > 0 ? s : (neverStock > 0 ? FB * ((netStock.get(k) || 0) / neverStock) : 0); weight.set(k, w); wsum += w; }
    if (wsum <= 0) continue;
    const ci = catMap.get(pc) || {}, name = lst[0].name;
    for (const k of sizes) {
      const w = weight.get(k); if (w <= 0) continue;
      const share = w / wsum, [it, sz] = k.split('\u0001');
      const recv = [];
      for (const sc of stores) {
        if (isClosed(sc)) continue;
        const wkv = vel.get(sc + '\u0001' + pc) || 0; if (wkv <= 0) continue;
        const cur = (stk.get(sc + '\u0001' + k) || {}).stock || 0;
        const need = Math.ceil(TARGET * wkv * share) - Math.max(0, cur);
        if (need > 0) recv.push({ sc, need, wkv, cur, type: sType.get(sc) || '' });
      }
      if (!recv.length) continue;
      recv.sort((a, b) => b.wkv - a.wkv);
      const donors = [];
      for (const sc of stores) {
        const cur = (stk.get(sc + '\u0001' + k) || {}).stock || 0; if (cur <= 0) continue;
        const wkv = vel.get(sc + '\u0001' + pc) || 0; let surplus = 0;
        if (wkv <= 0) surplus = cur;                                      // 데드: 전량
        else if ((stockTot.get(sc) || 0) > OVER_WK * wkv) surplus = Math.max(0, cur - 1); // 과잉: 사이즈당 1 남김
        if (surplus > 0) donors.push({ sc, surplus, type: sType.get(sc) || '' });
      }
      if (!donors.length) continue;
      for (const rc of recv) {
        // Q8: 같은 채널·대리점 우선, 백화점↔아울렛 교차는 뒤로
        const rank = (d) => (d.type === rc.type ? 0 : (d.type === '대리점' || rc.type === '대리점') ? 1 : 2);
        const ds = donors.slice().sort((a, b) => rank(a) - rank(b) || b.surplus - a.surplus);
        let need = rc.need;
        for (const dn of ds) {
          if (need <= 0) break;
          if (dn.surplus <= 0 || dn.sc === rc.sc) continue;
          const q = Math.min(need, dn.surplus); if (q <= 0) continue;
          const cross = isDept(dn.type) && isDept(rc.type) && dn.type !== rc.type ? 1 : 0;
          const da = stk.get(dn.sc + '\u0001' + k) || {}, ra = stk.get(rc.sc + '\u0001' + k) || {};
          moves.push({ product_code: pc, name, cat: ci.cat || '어패럴', item: ci.item || '', season: ci.season || '', item_no: it, color: da.color || ra.color || '', size: sz, cross, from_sc: dn.sc, from_store: sName.get(dn.sc) || dn.sc, from_type: dn.type, from_stock: dn.surplus, to_sc: rc.sc, to_store: sName.get(rc.sc) || rc.sc, to_type: rc.type, to_stock: Math.max(0, rc.cur), to_wk: Math.round(rc.wkv * 100) / 100, qty: q });
          dn.surplus -= q; need -= q;
        }
      }
    }
  }
  moves.sort((a, b) => (b.to_wk * b.qty) - (a.to_wk * a.qty));
  return moves;
}

// (매장,품번)별 최근 N주 주간 판매 시계열 — RT 리스트 판매추이 스파크라인용
function weeklySeries(swFile, hwFile, N = 8) {
  const parse = (p) => {
    try {
      if (!p || !fs.existsSync(p)) return [];
      const L = fs.readFileSync(p, 'utf8').trim().split('\n');
      const h = L[0].split(','), wi = h.indexOf('week'), si = h.indexOf('store_code'), pi = h.indexOf('product_code'), qi = h.indexOf('qty');
      if (wi < 0 || si < 0 || pi < 0) return [];
      return L.slice(1).map((l) => { const c = l.split(','); return { w: c[wi], s: c[si], p: c[pi], q: Number(c[qi]) || 0 }; });
    } catch { return []; }
  };
  const all = parse(swFile).concat(parse(hwFile));
  const weeks = [...new Set(all.map((r) => r.w).filter(Boolean))].sort().slice(-N);
  const wIdx = new Map(weeks.map((w, i) => [w, i]));
  const series = new Map();
  for (const r of all) { const i = wIdx.get(r.w); if (i == null) continue; const k = r.s + '\u0001' + r.p; let a = series.get(k); if (!a) series.set(k, (a = new Array(weeks.length).fill(0))); a[i] += r.q; }
  return { weeks, series };
}
function toSalesCsv(moves, weeks, series) {
  const need = new Set();
  for (const m of moves) { need.add(m.from_sc + '\u0001' + m.product_code); need.add(m.to_sc + '\u0001' + m.product_code); }
  const head = ['store_code', 'product_code', ...weeks.map((_, i) => 'w' + i)];
  const lines = [head.join(',')];
  for (const k of need) { const [sc, pc] = k.split('\u0001'); const a = series.get(k) || new Array(weeks.length).fill(0); lines.push([sc, pc, ...a].join(',')); }
  return lines.join('\n') + '\n';
}

function csvEsc(v) { const s = v == null ? '' : String(v); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; }

// 매장×품번 요약 CSV (커버리지/상태)
function toStockCsv(skuRows, vel) {
  const prod = new Map();
  for (const a of skuRows) {
    const k = a.sc + '\u0001' + a.pc;
    let p = prod.get(k);
    if (!p) prod.set(k, (p = { sc: a.sc, pc: a.pc, store: a.store, type: a.type, name: a.name, stock: 0, carry: 0 }));
    p.stock += a.stock; p.carry += a.carry;
  }
  const head = ['store_code', 'store', 'type', 'product_code', 'name', 'stock', 'carry', 'wk_avg'];
  const lines = [head.join(',')]; let rows = 0;
  for (const p of prod.values()) {
    const w = vel.get(p.sc + '\u0001' + p.pc) || 0;
    if (p.stock <= 0 && w <= 0) continue;
    lines.push([p.sc, csvEsc(p.store), p.type, p.pc, csvEsc(p.name), p.stock, p.carry, Math.round(w * 100) / 100].join(','));
    rows++;
  }
  return { csv: lines.join('\n') + '\n', rows, stores: new Set(skuRows.map((a) => a.sc)).size };
}

function toMovesCsv(moves) {
  const head = ['product_code', 'name', 'cat', 'item', 'season', 'item_no', 'color', 'size', 'cross', 'from_sc', 'from_store', 'from_type', 'from_stock', 'to_sc', 'to_store', 'to_type', 'to_stock', 'to_wk', 'qty'];
  const lines = [head.join(',')];
  for (const m of moves) lines.push(head.map((h) => csvEsc(m[h])).join(','));
  return lines.join('\n') + '\n';
}

module.exports = { parseSku, recentWeekVel, loadCatMap, buildMoves, toStockCsv, toMovesCsv, weeklySeries, toSalesCsv };
