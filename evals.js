// 상품 평가(매장 조사 앱) 집계: 평가 원본 엑셀 → 품번(상품코드)별 요약. 대시보드 상품 사진 hover에 보여줍니다.
// 저장: 저장 공간(dataDir)/evals.json — 품번별 {평균 반응, 건수, 판매반응 분포, 막은 요인·단점 top, 대표 메모}.
const ExcelJS = require('exceljs');

const cellStr = (v) => { if (v == null) return ''; if (typeof v === 'object') return String(v.text ?? v.result ?? (v.richText ? v.richText.map((t) => t.text).join('') : '') ?? '').trim(); return String(v).trim(); };
const clip = (s, n) => { s = String(s || '').replace(/\s+/g, ' ').trim(); return s.length > n ? s.slice(0, n) + '…' : s; };
const topN = (counter, n) => [...counter.entries()].sort((a, b) => b[1] - a[1]).slice(0, n).map(([k, v]) => [k, v]);
const SELL = { '잘 팔림': 'good', '보통': 'mid', '잘 안 팔림': 'bad' };

// 평가 원본 엑셀(스트리밍) → 품번별 집계 맵
async function parseEvals(file) {
  const wb = new ExcelJS.stream.xlsx.WorkbookReader(file, { worksheets: 'emit', sharedStrings: 'cache', styles: 'ignore', hyperlinks: 'ignore' });
  let col = null, asof = '';
  const agg = new Map();
  for await (const ws of wb) {
    for await (const row of ws) {
      const v = row.values;
      if (!col) {
        const j = v.map(cellStr);
        const find = (re) => j.findIndex((s) => re.test(s));
        const pc = find(/^품번$/);
        if (pc > 0) col = { pc, store: find(/^매장명$/), name: find(/^상품$/), bok: find(/^복종$/), score: find(/고객\s*반응/), sell: find(/^판매\s*반응$/), help: find(/판매를\s*도운/), block: find(/판매를\s*막은/), pros: find(/^장점$/), cons: find(/^단점$/), prosMemo: find(/장점\s*메모/), consMemo: find(/단점\s*메모/), at: find(/수정\s*일시|일시|날짜/) };
        continue;
      }
      const pc = cellStr(v[col.pc]);
      if (!/^F[A-Za-z0-9]{5,}/.test(pc)) continue;
      let a = agg.get(pc);
      if (!a) { a = { n: 0, sum: 0, scored: 0, name: '', bok: '', sell: { good: 0, mid: 0, bad: 0 }, block: new Map(), cons: new Map(), pros: new Map(), help: new Map(), cm: [] }; agg.set(pc, a); }
      a.n++;
      if (!a.name) a.name = cellStr(v[col.name]);
      if (!a.bok) a.bok = cellStr(v[col.bok]);
      const sc = parseFloat(cellStr(v[col.score]));
      if (sc >= 1 && sc <= 5) { a.sum += sc; a.scored++; }
      const sr = SELL[cellStr(v[col.sell])]; if (sr) a.sell[sr]++;
      const bump = (m, s) => { if (s) for (const t of String(s).split(',')) { const x = t.trim(); if (x) m.set(x, (m.get(x) || 0) + 1); } };
      bump(a.block, cellStr(v[col.block])); bump(a.cons, cellStr(v[col.cons])); bump(a.pros, cellStr(v[col.pros])); bump(a.help, cellStr(v[col.help]));
      const store = col.store >= 0 ? cellStr(v[col.store]).replace(/^FJ\s*/, '') : '';
      for (const [c, k] of [[col.consMemo, '단'], [col.prosMemo, '장']]) { const mm = clip(cellStr(v[c]), 140); if (mm && a.cm.length < 60) a.cm.push({ s: store, k, t: mm }); }
      if (col.at >= 0) { const d = cellStr(v[col.at]).match(/\d{4}-\d{2}-\d{2}/); if (d && d[0] > asof) asof = d[0]; }
    }
  }
  if (!col) throw new Error('평가 파일에서 "품번" 열을 찾지 못했습니다.');
  const out = {};
  for (const [pc, a] of agg) out[pc] = { nm: a.name, bok: a.bok, n: a.n, avg: a.scored ? Math.round(a.sum / a.scored * 10) / 10 : null, sell: a.sell, block: topN(a.block, 3), cons: topN(a.cons, 3), pros: topN(a.pros, 3), help: topN(a.help, 2), cm: a.cm };
  return { map: out, asof, count: agg.size };
}

module.exports = { parseEvals };
