// 상품 마스터(시즌 발주·입고 엑셀): PLC(품번)별 한글 상품명·판매가를 뽑아 창고 재고에 붙입니다.
// 저장: 저장 공간(dataDir)/master.csv — 시즌 파일을 올릴 때마다 같은 PLC는 갱신하고 나머지는 쌓아 둡니다.
const ExcelJS = require('exceljs');

const HEAD = ['plc', 'style', 'name', 'price', 'color', 'season', 'gender', 'item1'];
const cellStr = (v) => { if (v == null) return ''; if (typeof v === 'object') return String(v.text ?? v.result ?? (v.richText ? v.richText.map((t) => t.text).join('') : '') ?? '').trim(); return String(v).trim(); };
const cellNum = (v) => { if (v == null) return 0; if (typeof v === 'number') return Math.round(v); if (typeof v === 'object' && v.result != null) return Math.round(Number(v.result)) || 0; const n = Number(String(v).replace(/[,\s]/g, '')); return Number.isFinite(n) ? Math.round(n) : 0; };
const san = (s) => String(s ?? '').replace(/[,\r\n]+/g, ' ').trim();
const cleanName = (s) => san(s).replace(/^KR\s+/i, '').trim();

// 시즌 발주 엑셀(스트리밍) → PLC별 rows (한 파일 안에서 같은 PLC는 뒤 값이 이김)
async function parseMaster(file) {
  const wb = new ExcelJS.stream.xlsx.WorkbookReader(file, { worksheets: 'emit', sharedStrings: 'cache', styles: 'ignore', hyperlinks: 'ignore' });
  const byPlc = new Map();
  for await (const ws of wb) {
    let col = null;
    for await (const row of ws) {
      const v = row.values;
      if (!col) {
        const j = v.map(cellStr);
        if (j.findIndex((s) => /^PLC$/i.test(s)) > 0 && j.findIndex((s) => /style\s*no/i.test(s)) > 0) {
          const find = (re) => j.findIndex((s) => re.test(s));
          col = { plc: find(/^PLC$/i), style: find(/style\s*no/i), name: find(/description/i), price: find(/판매가/), color: find(/^color$/i), season: find(/^season$/i), gender: find(/^gender$/i), item1: find(/^item1$/i) };
        }
        continue;
      }
      const plc = cellStr(v[col.plc]);
      if (!/^\d{3,6}$/.test(plc)) continue;
      byPlc.set(plc, { plc, style: san(cellStr(v[col.style])), name: cleanName(cellStr(v[col.name])), price: col.price > 0 ? cellNum(v[col.price]) : 0, color: san(cellStr(v[col.color])), season: san(cellStr(v[col.season])), gender: san(cellStr(v[col.gender])), item1: col.item1 > 0 ? san(cellStr(v[col.item1])) : '' });
    }
  }
  return [...byPlc.values()];
}

function toCsv(rows) {
  const lines = [HEAD.join(',')];
  for (const r of rows) lines.push(HEAD.map((k) => (typeof r[k] === 'number' ? r[k] : san(r[k]))).join(','));
  return lines.join('\n') + '\n';
}

function parseCsv(text) {
  const lines = String(text).split('\n');
  const head = (lines[0] || '').split(',');
  const ix = Object.fromEntries(HEAD.map((k) => [k, head.indexOf(k)]));
  const rows = [];
  for (let i = 1; i < lines.length; i++) {
    const l = lines[i]; if (!l) continue; const c = l.split(',');
    rows.push({ plc: c[ix.plc] || '', style: c[ix.style] || '', name: c[ix.name] || '', price: +c[ix.price] || 0, color: c[ix.color] || '', season: c[ix.season] || '', gender: c[ix.gender] || '', item1: c[ix.item1] || '' });
  }
  return rows;
}

// PLC(품번) → {name, price, style, season}, Style NO. → 대표(최신) 1건 (매장 상품코드 매칭용)
function index(rows) {
  const byPlc = new Map(), byStyle = new Map();
  for (const r of rows) {
    byPlc.set(r.plc, r);
    const s = byStyle.get(r.style);
    if (!s || (r.price && !s.price)) byStyle.set(r.style, r);
  }
  return { byPlc, byStyle };
}

module.exports = { HEAD, parseMaster, toCsv, parseCsv, index };
