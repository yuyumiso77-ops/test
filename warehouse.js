// 물류(본사 창고) 재고: ATP(가용재고) 엑셀을 가볍게 가공해 매장 공유 링크에서 품명·품번으로 검색합니다.
// 저장: 저장 공간(dataDir)/warehouse.csv — 가용(ATP>0) 또는 입고예정(Next PO/DO>0) 있는 품목만 추립니다.
const ExcelJS = require('exceljs');

const HEAD = ['brand', 'l1', 'l2', 'name', 'size', 'item', 'ohb', 'atp', 'nq', 'nd', 'app'];
const cellStr = (v) => { if (v == null) return ''; if (typeof v === 'object') return String(v.text ?? v.result ?? (v.richText ? v.richText.map((t) => t.text).join('') : '') ?? '').trim(); return String(v).trim(); };
const cellNum = (v) => { if (v == null) return 0; if (typeof v === 'number') return v; if (typeof v === 'object' && v.result != null) return Number(v.result) || 0; const n = Number(String(v).replace(/,/g, '')); return Number.isFinite(n) ? n : 0; };
const san = (s) => String(s ?? '').replace(/[,\r\n]+/g, ' ').trim();

// 품번에서 사이즈 토큰 분리: "45002 M010"→["45002","M010"], "23852-M"→["23852","M"], "45325XW060"→["45325","XW060"], "FGPT20WT-22"→["FGPT20WT","22"]
function splitSize(item) {
  const it = String(item || '').trim();
  let m;
  if ((m = it.match(/^(.*\S)[\s-]([A-Za-z0-9]{1,6})$/))) return [m[1].trim(), m[2]];
  if ((m = it.match(/^(\d{3,6})([A-Za-z].*)$/))) return [m[1], m[2]];
  return [it, ''];
}

// ATP 엑셀(스트리밍) → { rows, asof }
async function parseWarehouse(file) {
  const wb = new ExcelJS.stream.xlsx.WorkbookReader(file, { worksheets: 'emit', sharedStrings: 'cache', styles: 'ignore', hyperlinks: 'ignore' });
  const rows = []; let col = null, asof = '';
  for await (const ws of wb) {
    for await (const row of ws) {
      const v = row.values; // 1-indexed
      if (!col) {
        const j = v.map(cellStr);
        const item = j.findIndex((s) => /item\s*number/i.test(s));
        if (item > 0) {
          const find = (re) => j.findIndex((s) => re.test(s));
          col = { ba: find(/business area/i), l1: find(/level 1/i), l2: find(/level 2/i), item, name: j.findIndex((s) => /^name$/i.test(s)), ohb: find(/^ohb$/i), atp: find(/^atp$/i), nd: find(/next po\/do date/i), nq: find(/next po\/do qty/i), app: find(/atp\s*\+\s*next/i) };
        } else {
          for (const s of j) { const d = String(s).match(/\d{4}-\d{2}-\d{2}/); if (d) asof = d[0]; }
        }
        continue;
      }
      const item = cellStr(v[col.item]);
      if (!item) continue;
      const atp = cellNum(v[col.atp]), nq = col.nq > 0 ? cellNum(v[col.nq]) : 0;
      if (!(atp > 0 || nq > 0)) continue; // 가용도 입고예정도 없으면 제외
      const [, size] = splitSize(item);
      let nd = '';
      if (col.nd > 0) { const dv = v[col.nd]; if (dv instanceof Date) nd = dv.toISOString().slice(0, 10); else { const dm = cellStr(dv).match(/\d{4}-\d{2}-\d{2}/); if (dm) nd = dm[0]; } }
      rows.push({ brand: san(cellStr(v[col.ba])), l1: san(cellStr(v[col.l1])), l2: san(cellStr(v[col.l2])), name: san(cellStr(v[col.name])), size: san(size), item: san(item), ohb: cellNum(v[col.ohb]), atp, nq, nd, app: col.app > 0 ? cellNum(v[col.app]) : atp + nq });
    }
  }
  if (!col) throw new Error('창고 재고 파일에서 "Item number" 열을 찾지 못했습니다.');
  return { rows, asof };
}

function toCsv(rows, asof) {
  const lines = [asof ? '#' + san(asof) : '#', HEAD.join(',')];
  for (const r of rows) lines.push(HEAD.map((k) => (typeof r[k] === 'number' ? r[k] : san(r[k]))).join(','));
  return lines.join('\n') + '\n';
}

function parseCsv(text) {
  const lines = String(text).split('\n');
  let asof = '', i = 0;
  if (lines[0] && lines[0][0] === '#') { asof = lines[0].slice(1).trim(); i = 1; }
  const head = (lines[i] || '').split(','); i++;
  const ix = Object.fromEntries(HEAD.map((k) => [k, head.indexOf(k)]));
  const rows = [];
  for (; i < lines.length; i++) {
    const l = lines[i]; if (!l) continue;
    const c = l.split(',');
    rows.push({ brand: c[ix.brand] || '', l1: c[ix.l1] || '', l2: c[ix.l2] || '', name: c[ix.name] || '', size: c[ix.size] || '', item: c[ix.item] || '', ohb: +c[ix.ohb] || 0, atp: +c[ix.atp] || 0, nq: +c[ix.nq] || 0, nd: c[ix.nd] || '', app: +c[ix.app] || 0 });
  }
  return { rows, asof };
}

const L1_KO = [['신발', 'Footwear'], ['의류', 'Apparel'], ['골프공', 'Golf Balls'], ['장갑', 'Gloves'], ['클럽', 'Clubs'], ['액세서리', 'Accessories']];

// 검색: 품명+품번에 토큰이 모두 포함. 품명으로 묶어 사이즈별로 보여줌.
function search(rows, { q = '', l1 = '', limit = 80, master = null } = {}) {
  const ql = String(q).trim().toLowerCase();
  const toks = ql ? ql.split(/\s+/).filter(Boolean) : [];
  if (!toks.length) return { groups: [], total: 0, matched: 0, need: true };
  const mByPlc = master && master.byPlc, mByName = master && master.byName;
  const f = [];
  for (const r of rows) {
    if (l1 && r.l1 !== l1) continue;
    const art = splitSize(r.item)[0];
    const m = mByPlc && mByPlc.get(art);
    const hay = (r.name + ' ' + r.item + (m ? ' ' + m.name : '')).toLowerCase();
    if (toks.every((t) => hay.includes(t))) { r._art = art; f.push(r); }
  }
  const gm = new Map();
  for (const r of f) {
    let g = gm.get(r.name);
    if (!g) { g = { name: r.name, brand: r.brand, l1: r.l1, l2: r.l2, plc: r._art || '', sz: new Map(), atp: 0, nq: 0 }; gm.set(r.name, g); }
    const key = r.size || '-';
    let s = g.sz.get(key);
    if (!s) { s = { size: r.size, atp: 0, nq: 0, nd: '' }; g.sz.set(key, s); }
    s.atp += r.atp; s.nq += r.nq; if (r.nd && (!s.nd || r.nd < s.nd)) s.nd = r.nd;
    g.atp += r.atp; g.nq += r.nq;
  }
  const arr = [...gm.values()].sort((a, b) => b.atp - a.atp || b.nq - a.nq || a.name.localeCompare(b.name));
  for (const g of arr) {
    g.sizes = [...g.sz.values()].sort((a, b) => a.size.localeCompare(b.size, undefined, { numeric: true })); delete g.sz;
    const m = mByPlc && mByPlc.get(g.plc);
    if (m) { g.ko = m.name; g.price = m.price; g.season = m.season; }
  }
  return { groups: arr.slice(0, limit), total: arr.length, matched: f.length, need: false };
}

// 품번(앞자리 article)별 가용 합계 인덱스 — 매장 상품(ITEM번호)과 바로 연결하는 데 씀
function articleIndex(rows) {
  const m = new Map();
  for (const r of rows) {
    const [art] = splitSize(r.item);
    if (!art) continue;
    let g = m.get(art);
    if (!g) { g = { atp: 0, nq: 0, name: r.name }; m.set(art, g); }
    g.atp += r.atp; g.nq += r.nq;
  }
  return m;
}

module.exports = { HEAD, parseWarehouse, toCsv, parseCsv, search, splitSize, L1_KO, articleIndex };
