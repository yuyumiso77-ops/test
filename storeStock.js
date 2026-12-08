// 매장시점재고현황 엑셀 → 주간 로테이션(RT)용 store_stock.csv
// 매장×품번(상품코드) 단위로 재고수량·이월수량을 합치고, 최근 4주 판매(sku_week+hist)를 붙입니다.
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

// 엑셀을 스트리밍으로 읽어 (매장코드,상품코드)별로 재고·이월을 합칩니다.
async function parseStoreStock(file) {
  const reader = new ExcelJS.stream.xlsx.WorkbookReader(file, { sharedStrings: 'cache', hyperlinks: 'ignore', styles: 'ignore', worksheets: 'emit' });
  const agg = new Map();
  for await (const sheet of reader) {
    let H = null;
    for await (const row of sheet) {
      const vals = row.values; // 1부터 시작
      if (!H) { H = {}; vals.forEach((v, i) => { const t = text(v).trim(); if (t && !(t in H)) H[t] = i; }); continue; }
      const g = (name) => { const i = H[name]; return i != null ? vals[i] : undefined; };
      const sc = text(g('매장코드')).trim(), pc = text(g('상품코드')).trim();
      if (!sc || !pc) continue;
      const k = sc + '\u0001' + pc;
      let a = agg.get(k);
      if (!a) { a = { sc, pc, store: text(g('매장명')).trim(), type: mtype(text(g('매장구분'))), region: text(g('지역구분')).trim(), name: text(g('상품명')).trim(), stock: 0, carry: 0 }; agg.set(k, a); }
      a.stock += num(g('재고수량')); a.carry += num(g('이월수량'));
    }
    break; // 첫 시트만
  }
  if (!agg.size) throw new Error('매장별 재고 파일에서 매장코드·상품코드·재고수량 열을 찾지 못했습니다. (매장시점재고현황 엑셀이 맞는지 확인해 주세요)');
  return agg;
}

// sku_week + hist_sku_week에서 최근 4주 (매장,품번)별 판매수량 합계
function recentWeekSales(swFile, hwFile) {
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
  const wset = new Set(weeks), map = new Map();
  for (const r of all) if (wset.has(r.w)) { const k = r.s + '\u0001' + r.p; map.set(k, (map.get(k) || 0) + r.q); }
  return { weeks, map };
}

function toCsv(agg, sales) {
  const esc = (v) => { const s = v == null ? '' : String(v); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  const head = ['store_code', 'store', 'type', 'region', 'product_code', 'name', 'stock', 'carry', 'wk4', 'wk_avg'];
  const lines = [head.join(',')];
  let rows = 0;
  for (const a of agg.values()) {
    const s4 = sales.get(a.sc + '\u0001' + a.pc) || 0;
    if (a.stock <= 0 && s4 <= 0) continue;
    lines.push([a.sc, esc(a.store), a.type, esc(a.region), a.pc, esc(a.name), a.stock, a.carry, s4, Math.round(s4 / 4 * 100) / 100].join(','));
    rows++;
  }
  return { csv: lines.join('\n') + '\n', rows };
}

module.exports = { parseStoreStock, recentWeekSales, toCsv };
