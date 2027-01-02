// 고객 마일리지 적립·사용 현황 (상단 '마일리지' 탭 — nav.js가 탭으로 옮깁니다)
// 기간: 당월(mileage_daily·mileage_customer·mileage_alerts) / 월간·연간(month_mileage·month_mileage_customer·month_mileage_alerts + 당월)
// 고객번호가 들어 있으므로 로그인한 대시보드에서만 씁니다. 매장 공유 링크에는 넣지 않습니다.
(() => {
  const D = window.dash, FJ = window.FJ, after = document.getElementById('members-section');
  if (!D || !FJ || !after) return;
  const $ = (t, c, x) => { const e = document.createElement(t); if (c) e.className = c; if (x != null) e.textContent = x; return e; };
  const sum = (v, k) => d3.sum(v, (r) => +r[k]);
  const won = (v) => Math.round(v).toLocaleString('ko-KR') + '원';
  const TN = { 가두점: '대리점' };
  const STEP = 20;
  let sort = 'used', query = '', shown = STEP;
  let mode = D.asOf ? 'month' : 'now', pickM = D.asOf || '', pickY = D.asOf.slice(0, 4); // now 당월 · month 월간 · year 연간
  // 매장 신호등: 한 달 점수. 3점 이상 빨강, 2점 노랑. 월간·연간도 같은 기준이고 연간은 한 달 평균 점수로 봅니다.
  const POINT = { error: 3, swap: 2, over: 2, return: 1, double: 1, many: 1, late: 1, big: 1 }, RED = 3, YELLOW = 2, HIGH = 2; // HIGH: 순매출 중 사용 비중이 전체 평균의 몇 배면 1점
  const SHORT = { error: '금액 오류', swap: '번호 바꿔 재등록', over: '쌓은 것보다 더 씀', return: '반품 적립 덜 취소', double: '추가 적립 두 번', many: '잦은 구매', late: '뒤늦은 적립', big: '30만원 이상 사용' };
  const LIGHT = { r: '위험', y: '주의', g: '정상' };
  const openKinds = new Set();
  // 이상 감지 유형. 기준값은 aggregate.js의 MILE_RULE과 같아야 합니다.
  const KINDS = [
    { k: 'swap', title: '취소한 뒤 다른 고객번호로 다시 등록', by: (r) => r.earned + r.used,
      why: '한 고객의 구매를 취소하고, 30분 안에 같은 상품을 다른 고객번호로 다시 판 건입니다. 번호를 잘못 넣어 고친 것일 수도 있고, 마일리지를 다른 번호로 옮긴 것일 수도 있습니다.',
      cols: [['새 번호 적립', 'earned'], ['새 번호 사용', 'used'], ['구매금액', 'amount', 'mg-opt']] },
    { k: 'many', title: '한 고객번호로 구매가 유난히 많음', by: (r) => r.receipts, person: true,
      why: '한 매장에서 한 달 5건 이상이거나 하루 3건 이상인 번호입니다. 단골일 수도 있고, 여러 사람의 구매를 한 번호로 모은 것일 수도 있습니다.',
      cols: [['구매', 'receipts', '', '건'], ['하루 최대', 'max_day', '', '건'], ['적립', 'earned'], ['사용', 'used', 'mg-opt'], ['구매금액', 'amount', 'mg-opt']] },
    { k: 'late', title: '비회원 구매를 며칠 뒤 회원 적립으로 바꿈', by: (r) => r.earned + r.used,
      why: '번호 없이 판 상품을 다른 날 취소하고, 회원번호로 다시 등록한 건입니다. 실제 구매한 고객의 번호인지 확인해 보세요.',
      cols: [['적립', 'earned'], ['사용', 'used'], ['구매금액', 'amount', 'mg-opt']] },
    { k: 'big', title: '한 번에 30만원 이상 사용', by: (r) => r.used,
      why: '한 구매에서 마일리지를 30만원 이상 쓴 건입니다. 본인 확인을 했는지 매장에 물어보세요.',
      cols: [['사용', 'used'], ['구매금액', 'amount'], ['적립', 'earned', 'mg-opt']] },
    { k: 'error', title: '금액이 맞지 않음', by: (r) => r.used + r.earned,
      why: '구매금액보다 많이 썼거나, 구매금액의 20%를 넘게 쌓인 건입니다. 입력 오류일 수 있습니다.',
      cols: [['사용', 'used'], ['적립', 'earned'], ['구매금액', 'amount']] },
    { k: 'owed', title: '고객이 돌려받지 못한 마일리지', by: (r) => r.gap,
      why: '반품했는데 쓴 마일리지를 돌려준 기록이 없어 고객이 손해를 본 건입니다. 남은 적립을 뺀 금액이고, 신호등 점수에는 넣지 않습니다.',
      cols: [['못 받은 금액', 'gap'], ['반품금액', 'amount']] },
  ];
  // 여러 사람이 쓰는 것으로 보이는 번호: 최근 12개월에 같은 성별 신발을 sizes가지 이상 사이즈로 사고(반품 제외) 구매가 buys건 이상
  const SHARE = { sizes: 4, tops: 4, bottoms: 5, buys: 10, months: 12 }; // 같은 성별로 산 사이즈 가짓수: 신발·윗옷·바지(치마)
  // 계속 걸리는 번호: 최근 12개월 중 점검에 걸린 달이 months개월 이상. often개월부터 위로 올리고, 둘째 매장에서도 both건 이상 사면 '두 매장' 표시
  const REPEAT = { months: 3, often: 6, both: 10 };
  const TOP_SIZES = ['XS', 'S', 'M', 'L', 'XL', 'XXL', '3XL'];
  // 구매와 맞지 않는 마일리지: 이유
  const GAP = { over: '쌓은 것보다 더 많이 씀', return: '반품했는데 적립이 일부만 취소됨', double: '교환하면서 추가 적립이 두 번 붙음' };
  const MAXRATE = (code) => (code[0] === 'B' ? 0.17 : 0.15), RECENT = 3; // 가장 높은 적립률(기본+추가+행사), 최근 가입으로 보는 개월 수

  const sec = $('section', 'fj-section'); sec.id = 'mileage-section';
  sec.innerHTML = `
    <div class="fj-sec-title"><h2>고객 마일리지 적립·사용</h2><span class="fj-label">정상 판매에서만 쌓이고 쓸 수 있습니다. 아울렛은 마일리지가 없습니다. 반품으로 취소된 금액은 뺐습니다.</span></div>
    <div class="mg-per" data-draw="mg-per"></div>
    <p class="mg-msg" data-draw="mg-msg"></p>
    <div data-draw="mg-body"></div>`;
  after.after(sec);

  const st = document.createElement('style');
  st.textContent = `.mg-per{display:flex;flex-wrap:wrap;gap:8px;align-items:center}
.mg-seg{display:inline-flex;border:1px solid var(--color-border-line);border-radius:10px;overflow:hidden}
.mg-seg button{appearance:none;border:0;background:transparent;color:var(--color-fg-muted);font:inherit;font-size:15px;padding:8px 18px;cursor:pointer}
.mg-seg button+button{border-left:1px solid var(--color-border-line)}
.mg-seg button[aria-pressed="true"]{background:var(--color-fg);color:var(--color-bg);font-weight:600}
.mg-seg button:focus-visible{outline:2px solid var(--color-fg);outline-offset:-4px}
.mg-per select{font:inherit;font-size:15px;padding:8px 10px;border:1px solid var(--color-border-line);border-radius:10px;background:var(--color-bg);color:var(--color-fg)}
.mg-msg{margin:0;font-size:18px;line-height:1.5;word-break:keep-all;font-weight:var(--cds-font-weight-medium)}
.mg-msg small{display:block;font-size:14px;font-weight:400;color:var(--color-fg-muted)}
#mileage-section>[data-draw="mg-body"]{display:flex;flex-direction:column;gap:22px;min-width:0}
.mg-h{margin:0 0 6px;font-size:16px;font-weight:var(--cds-font-weight-medium)}
.mg-h+.fj-label{display:block;margin:-4px 0 8px;word-break:keep-all}
.mg-bar{display:flex;flex-wrap:wrap;gap:8px;margin-bottom:8px}
.mg-bar input,.mg-bar select{font:inherit;font-size:14px;padding:7px 10px;border:1px solid var(--color-border-line);border-radius:8px;background:var(--color-bg);color:var(--color-fg);min-width:0}
.mg-bar input{flex:1 1 180px;max-width:280px}
.mg-more{align-self:flex-start;margin-top:10px}
.mg-al{border:1px solid var(--color-border-line);border-radius:12px;background:var(--color-panel);margin-top:8px;overflow:hidden}
.mg-al>summary{list-style:none;cursor:pointer;display:flex;align-items:center;gap:10px;padding:13px 16px;word-break:keep-all}
.mg-al>summary::-webkit-details-marker{display:none}
.mg-al>summary:focus-visible{outline:2px solid var(--color-fg);outline-offset:-2px;border-radius:12px}
.mg-al>summary b{font-weight:var(--cds-font-weight-medium);flex:1 1 auto;min-width:0}
.mg-al td small.mg-both{color:var(--color-fg);font-weight:600}
.mg-group td{padding-top:14px;font-weight:var(--cds-font-weight-medium);color:var(--color-fg)}.mg-group td span span{margin-left:8px;font-variant-numeric:tabular-nums}
.mg-al>summary span{font-variant-numeric:tabular-nums;white-space:nowrap;text-align:right}
.mg-al>summary::after{content:"▾";opacity:.45;transition:transform .15s}
.mg-al[open]>summary::after{transform:rotate(180deg)}
.mg-al>div{padding:0 16px 14px}
.mg-dot{display:inline-block;width:12px;height:12px;border-radius:50%;flex:none;margin-right:6px;vertical-align:-1px}
.mg-r{background:var(--color-bad)}.mg-y{background:#e5ab00}.mg-g{background:var(--color-ok)}
.mg-lsum{display:flex;flex-wrap:wrap;gap:6px 20px;font-size:16px}
.mg-lsum b{font-variant-numeric:tabular-nums}
.mg-llist{list-style:none;margin:8px 0 0;padding:0;border-top:1px solid var(--color-border-line)}
.mg-llist li{display:flex;align-items:baseline;gap:4px;padding:10px 0;border-bottom:1px solid var(--color-border-line)}
.mg-llist li>div{flex:1 1 auto;min-width:0;display:flex;flex-wrap:wrap;gap:2px 14px;align-items:baseline;word-break:keep-all}
.mg-llist button,.mg-st button{appearance:none;border:0;background:none;padding:0;font:inherit;color:var(--color-fg);cursor:pointer;text-align:left;text-decoration:underline;text-decoration-color:var(--color-border-line);text-underline-offset:4px}
.mg-llist button{font-weight:600}
.mg-llist button:hover{text-decoration-color:currentColor}
.mg-why{color:var(--color-fg-muted);font-size:14px}
.mg-pt{font-variant-numeric:tabular-nums;white-space:nowrap;padding-left:10px}
.mg-hist{display:flex;flex-wrap:wrap;gap:2px 8px;flex-basis:100%;font-size:12px;color:var(--color-fg-muted)}
.mg-hist .mg-dot{width:9px;height:9px;margin-right:2px;vertical-align:0}
.mg-al p{margin:0 0 8px;word-break:keep-all}
#mileage-section .mg-al :is(th,td){background:var(--color-panel)}
.mg-al td small{display:block;color:var(--color-fg-muted);font-size:12px;font-variant-numeric:tabular-nums}
.mg-al td:first-child{white-space:normal;word-break:keep-all}
.mg-strong{font-weight:600}
.mg-ment{appearance:none;font:inherit;font-size:13px;line-height:1;padding:8px 12px;margin-top:6px;border:1px solid var(--color-border-line);border-radius:8px;background:var(--color-bg);color:var(--color-fg);cursor:pointer}
.mg-ment:hover{border-color:var(--color-fg-muted)}
.mg-ment:focus-visible,.mg-dlg button:focus-visible,.mg-dlg textarea:focus-visible{outline:2px solid var(--color-fg);outline-offset:2px}
.mg-dlg{width:min(520px,calc(100vw - 24px));max-height:calc(100dvh - 24px);box-sizing:border-box;padding:20px;border:1px solid var(--color-border-line);border-radius:14px;background:var(--color-panel);color:var(--color-fg);word-break:keep-all}
.mg-dlg::backdrop{background:rgba(0,0,0,.5)}
.mg-dlg h3{margin:0 0 12px;font-size:17px;font-weight:600}
.mg-dlg textarea{display:block;width:100%;box-sizing:border-box;height:min(400px,46dvh);min-height:150px;margin:10px 0;padding:12px;font:inherit;font-size:16px;line-height:1.55;border:1px solid var(--color-border-line);border-radius:10px;background:var(--color-bg);color:var(--color-fg);resize:vertical}
.mg-dlg p{margin:0 0 8px;font-size:14px;line-height:1.5;color:var(--color-fg-muted)}
.mg-dlg p b{color:var(--color-fg);font-weight:600}
.mg-dbtn{display:flex;gap:8px;margin-top:14px}
.mg-dbtn button{appearance:none;font:inherit;font-size:15px;padding:12px 16px;border:1px solid var(--color-border-line);border-radius:10px;background:var(--color-bg);color:var(--color-fg);cursor:pointer}
.mg-dbtn button:first-child{flex:1;background:var(--color-fg);color:var(--color-bg);border-color:var(--color-fg);font-weight:600}
.mg-id{font-variant-numeric:tabular-nums}
@media (max-width:560px){.mg-opt{display:none}#mileage-section .fj-table td,#mileage-section .fj-table th{padding-left:6px;padding-right:6px}#mileage-section .mg-st td:first-child{white-space:normal;word-break:keep-all}}`;
  document.head.append(st);

  // 유통 형태·매장 필터를 적용한 월별 자료: rows(월·매장), cust(월·고객번호·매장), alerts, weeks(당월만)
  D.calc('mileage', {
    inputs: ['mileage_daily', 'mileage_customer', 'mileage_alerts', 'month_mileage', 'month_mileage_customer', 'month_mileage_alerts', 'now_member_daily', 'now_store_daily', 'now_hist_store_daily'], // 기준 달 대신 이 탭 안에서 달을 고릅니다
    title: '고객 마일리지', description: '선택한 유통 형태·매장의 월별 마일리지 적립·사용, 고객번호별 합계, 확인이 필요한 건',
    fn: (md, mc, ma, hm, hc, ha, mem, sd, hist) => {
      const p = D.params(), codes = FJ.pick(sd.concat(hist), p), typeOf = new Map(hm.map((r) => [r.store_code, r.type])), name = new Map();
      hist.concat(sd).forEach((r) => { name.set(r.store_code, r.store); typeOf.set(r.store_code, r.type); });
      const ok = (r) => (!p.type && !p.store) || codes.has(r.store_code) || (!p.store && typeOf.get(r.store_code) === p.type);
      const days = sd.map((r) => r.date).sort(), first = days[0] || '', last = days[days.length - 1] || '', cur = first.slice(0, 7);
      const n = (v) => (v == null || v === '' ? null : +v);
      const F = ['earned', 'used', 'event_earned', 'use_receipts', 'use_sales'];
      // 이번 달: 매장별 합계
      const by = (rows, k) => d3.rollup(rows, (v) => sum(v, k), (r) => r.store_code), daily = md.filter(ok);
      const net = by(sd, 'net'), mr = by(mem, 'member_receipts'), ms = by(mem, 'member_sales');
      const now = Array.from(d3.group(daily, (r) => r.store_code), ([code, v]) => ({ month: cur, code, ...Object.fromEntries(F.map((k) => [k, sum(v, k)])), net: net.get(code) || 0, mr: mr.get(code) || 0, ms: ms.get(code) || 0 }));
      // 지난달들. 이번 달과 겹치는 기록은 쓰지 않습니다.
      const past = hm.filter((r) => r.month !== cur && ok(r)).map((r) => ({ month: r.month, code: r.store_code, ...Object.fromEntries(F.map((k) => [k, +r[k]])), net: n(r.net), mr: n(r.member_receipts), ms: n(r.member_sales) }));
      const cu = (rows, m) => rows.filter(ok).map((r) => ({ month: m || r.month, id: r.cust, code: r.store_code, receipts: +r.receipts, net: +r.net, earned: +r.earned, used: +r.used, last: r.last_date }));
      const al = (rows, m) => rows.filter(ok).map((r) => ({ ...r, month: m || r.month, store: name.get(r.store_code) || r.store_code, amount: +r.amount, earned: +r.earned, used: +r.used, receipts: +r.receipts, max_day: +r.max_day }));
      const old = (rows) => rows.filter((r) => r.month !== cur);
      // 반품에서 남은 적립과 돌려주지 않은 사용을 서로 뺍니다. 남으면 return(고객 이득), 모자라면 owed(고객 손해).
      const net2 = (r) => { if (r.kind !== 'return') return { ...r, gap: r.earned }; const g = r.earned - r.used; return { ...r, kind: g > 0 ? 'return' : 'owed', gap: Math.abs(g) }; };
      const alerts = al(old(ha)).concat(al(ma, cur)).map(net2).filter((r) => r.kind !== 'owed' || r.gap > 0);
      const weeks = Array.from(d3.group(daily, (r) => FJ.weekStart(r.date)), ([w, v]) => ({ w, a: sum(v, 'earned'), b: sum(v, 'used') })).sort((x, y) => d3.ascending(x.w, y.w));
      weeks.forEach((r) => { const e = FJ.shiftDays(r.w, 6), f = r.w < first ? first : r.w, l = e > last ? last : e; r.label = `${+f.slice(5, 7)}/${+f.slice(8)}${f === l ? '' : '~' + +l.slice(8)}`; });
      // 가입한 달부터 지금까지 자료가 다 있는 고객은 쌓은 것보다 더 쓸 수 없습니다. 매장 필터와 상관없이 전체 구매로 계산합니다.
      const G = (() => {
        const have = new Set([...(mc.length ? [cur] : []), ...hc.map((r) => r.month)]), end = [...have].sort().pop() || '', over = [], pending = [], event = [];
        const next = (m) => FJ.shiftDays(m + '-28', 5).slice(0, 7), recent = d3.range(RECENT).reduce((m) => FJ.shiftDays(m + '-01', -1).slice(0, 7), end || '2000-01');
        const owed = d3.rollup(old(ha).concat(ma).filter((r) => r.kind === 'return' && +r.used > +r.earned), (v) => sum(v, 'used') - sum(v, 'earned'), (r) => r.cust);
        d3.group(old(hc).concat(mc.map((r) => ({ ...r, month: cur }))), (r) => r.cust).forEach((v, id) => {
          const join = id.slice(1, 5) + '-' + id.slice(5, 7), used = sum(v, 'used'), earned = sum(v, 'earned'), gap = used - earned - (owed.get(id) || 0);
          if (gap < 500 || !/-(0[1-9]|1[0-2])$/.test(join) || join > end) return; // 500원 미만은 끝자리 차이
          const miss = []; for (let m = join; m <= end && miss.length < 30; m = next(m)) if (!have.has(m)) miss.push(m);
          if (miss.length && join < recent) return;
          const by = v.filter((r) => +r.used > 0), code = (by.length ? by : v).reduce((a, b) => (+b.used > +a.used ? b : a)).store_code;
          const row = { kind: 'over', cust: id, store_code: code, store: name.get(code) || code, month: d3.max(by, (r) => r.month) || end, date: d3.max(v, (r) => r.last_date) || '', amount: sum(v, 'net'), earned, used, gap, join, miss };
          const grant = d3.max(v, (r) => +r.grant || 0) || 0; // 행사로 따로 받은 것으로 보이는 마일리지
          if (grant && gap <= grant + 500) event.push(row);
          else if (miss.length) pending.push({ ...row, gap: gap - grant, need: (gap - grant) / MAXRATE(code) });
          else over.push({ ...row, gap: gap - grant, grant });
        });
        return { over: over.filter(ok), pending: pending.filter(ok).sort((a, b) => d3.descending(a.gap, b.gap)), event: event.filter(ok).sort((a, b) => d3.descending(a.gap, b.gap)), end };
      })();
      const shared = (() => {
        const all = old(hc).concat(mc.map((r) => ({ ...r, month: cur }))), end = d3.max(all, (r) => r.month) || '', from = d3.range(SHARE.months - 1).reduce((m) => FJ.shiftDays(m + '-01', -1).slice(0, 7), end || '2000-01');
        const use = all.filter((r) => r.month >= from), known = (k) => new Set(use.filter((r) => r[k]).map((r) => r.month)), list = [];
        d3.group(use, (r) => r.cust).forEach((v, id) => {
          const buys = sum(v, 'buys'); if (!(buys >= SHARE.buys)) return;
          const count = (col) => { const q = new Map(); v.forEach((r) => (r[col] || '').split('|').forEach((x) => { const [k, c] = x.split(':'); if (c) q.set(k, (q.get(k) || 0) + +c); })); return [...q].filter(([, c]) => c > 0).map(([k]) => k); };
          const shoes = count('shoes'), wear = count('wear'), pick = (l, p) => l.filter((k) => k.startsWith(p)).map((k) => k.slice(p.length)).sort(d3.ascending);
          const tops = (g) => pick(wear, 'T' + g + '-').sort((a, b) => TOP_SIZES.indexOf(a) - TOP_SIZES.indexOf(b));
          const kinds = [['신발', SHARE.sizes, ...['M', 'W'].map((g) => pick(shoes, g).map((s) => s + 'W'))], ['윗옷', SHARE.tops, tops('M'), tops('W')], ['바지·치마', SHARE.bottoms, pick(wear, 'BM-'), pick(wear, 'BW-')]]
            .map(([k, min, M, W]) => ({ k, M, W, hit: Math.max(M.length, W.length) >= min })), hits = kinds.filter((x) => x.hit).length;
          if (!hits) return;
          const code = d3.greatest(d3.rollups(v, (x) => sum(x, 'buys'), (r) => r.store_code), (x) => x[1])[0];
          list.push({ cust: id, store_code: code, store: name.get(code) || code, buys, days: sum(v, 'days'), kinds, hits, used: sum(v, 'used'), earned: sum(v, 'earned'), net: sum(v, 'net'), months: new Set(v.filter((r) => +r.earned || +r.used).map((r) => r.month)) });
        });
        return { use, from, ids: new Set(list.map((r) => r.cust)), list: list.filter(ok).sort((a, b) => d3.descending(a.hits > 1, b.hits > 1) || d3.descending(a.used, b.used) || d3.descending(a.buys, b.buys)), missing: [...new Set(use.map((r) => r.month))].filter((m) => !known('days').has(m) || !known('wear').has(m)).sort() };
      })();
      // 걸린 달은 매장 필터와 상관없이 세고, 산 매장 중 하나라도 필터에 맞으면 보여 줍니다. 고객이 손해 본 건(owed)은 세지 않습니다.
      const repeat = (() => {
        const own = d3.group(shared.use, (r) => r.cust), list = [];
        d3.group(old(ha).concat(ma.map((r) => ({ ...r, month: cur }))).filter((r) => r.month >= shared.from).map((r) => net2({ ...r, earned: +r.earned, used: +r.used })).filter((r) => r.kind !== 'owed'), (r) => r.cust).forEach((v, id) => {
          const months = [...new Set(v.map((r) => r.month))].sort(); if (months.length < REPEAT.months) return;
          const c = own.get(id) || [], shops = d3.groups(c, (r) => r.store_code).map(([code, x]) => { const m = x.filter((r) => +r.buys > 0).map((r) => r.month).sort(); return { code, buys: sum(x, 'buys'), store: name.get(code) || code, from: m[0] || '', to: m[m.length - 1] || '' }; }).sort((a, b) => d3.descending(a.buys, b.buys));
          if (!shops.length) shops.push({ code: v[0].store_code, buys: 0, store: name.get(v[0].store_code) || v[0].store_code });
          if (!shops.some((x) => ok({ store_code: x.code }))) return;
          list.push({ cust: id, store_code: shops[0].code, store: shops[0].store, shops, both: shops.length > 1 && shops[1].buys >= REPEAT.both, months, many: new Set(v.filter((r) => r.kind === 'many' && r.store_code === shops[0].code).map((r) => r.month)).size, // 가장 많이 산 매장 기준 (멘트용)
           
            why: Object.keys(POINT).map((k) => [SHORT[k], v.filter((r) => r.kind === k).length]).filter((x) => x[1]), share: shared.ids.has(id), buys: sum(c, 'buys'), used: sum(c, 'used'), earned: sum(c, 'earned'), net: sum(c, 'net') });
        });
        return list.sort((a, b) => d3.descending(a.months.length, b.months.length) || d3.descending(a.used, b.used));
      })();
      // 신호등의 사용 비중 기준은 필터와 상관없이 전체 매장 평균
      const active = new Set(md.map((r) => r.store_code)), avg = new Map([[cur, sum(md, 'used') / d3.sum(active, (c) => net.get(c) || 0)]]);
      d3.group(old(hm), (r) => r.month).forEach((v, m) => { if (v.every((r) => n(r.net) != null)) avg.set(m, sum(v, 'used') / sum(v, 'net')); });
      return [{ avg, cur, last, done: !!last && FJ.shiftDays(last, 1).slice(0, 7) !== cur, has: md.length > 0,
        months: [...new Set([...(md.length ? [cur] : []), ...old(hm).map((r) => r.month)])].sort(),
        custMonths: new Set([...(mc.length ? [cur] : []), ...hc.map((r) => r.month)]),
        rows: past.concat(now), cust: cu(old(hc)).concat(cu(mc, cur)), alerts: alerts.concat(G.over), pending: G.pending, event: G.event, shared, repeat, end: G.end, weeks, name, typeOf }];
    },
  });

  // 고른 기간의 달 목록과 이름
  const mName = (m, year) => (year ? m.slice(0, 4) + '년 ' : '') + +m.slice(5) + '월';
  function period(d) {
    const years = [...new Set(d.months.map((m) => m.slice(0, 4)))];
    if (!d.months.includes(pickM)) pickM = d.months.filter((m) => m !== d.cur).pop() || d.months[d.months.length - 1] || '';
    if (!years.includes(pickY)) pickY = years[years.length - 1] || '';
    if (mode === 'month') return { years, months: [pickM], name: mName(pickM, true) };
    if (mode === 'year') return { years, months: d.months.filter((m) => m.startsWith(pickY)), name: pickY + '년' };
    return { years, months: [d.cur], name: mName(d.cur || '0000-01') };
  }
  // 달 묶음의 합계
  function total(d, months) {
    const set = new Set(months), rows = d.rows.filter((r) => set.has(r.month)), cust = d.cust.filter((r) => set.has(r.month));
    const all = (k) => (rows.length && rows.every((r) => r[k] != null) ? sum(rows, k) : null); // 예전 기록에 없는 값이면 계산하지 않음
    const earned = sum(rows, 'earned'), used = sum(rows, 'used'), ur = sum(rows, 'use_receipts'), us = sum(rows, 'use_sales'), mr = all('mr'), ms = all('ms');
    const people = Array.from(d3.group(cust, (r) => r.id), ([id, v]) => {
      const shop = d3.rollups(v, (x) => sum(x, 'net'), (r) => r.code).sort((a, b) => d3.descending(a[1], b[1]));
      return { id, store: d.name.get(shop[0][0]) || shop[0][0], stores: shop.length, receipts: sum(v, 'receipts'), net: sum(v, 'net'), earned: sum(v, 'earned'), used: sum(v, 'used'), last: d3.max(v, (r) => r.last) };
    });
    const cu = d3.rollup(d3.rollups(cust, (v) => sum(v, 'used'), (r) => r.code, (r) => r.id).flatMap(([code, v]) => v.filter((x) => x[1] > 0).map(() => code)), (v) => v.length, (c) => c);
    const stores = Array.from(d3.group(rows, (r) => r.code), ([code, v]) => ({ code, store: d.name.get(code) || code, type: d.typeOf.get(code) || '기타', earned: sum(v, 'earned'), used: sum(v, 'used'), net: v.every((r) => r.net != null) ? sum(v, 'net') : 0, users: cu.get(code) || 0 }))
      .sort((a, b) => d3.descending(a.used, b.used));
    return { any: rows.length > 0, earned, used, event: sum(rows, 'event_earned'), rate: earned > 0 ? used / earned : null, net: all('net'), ur, aov: ur ? us / ur : null, naov: mr != null && mr > ur ? (ms - us) / (mr - ur) : null,
      people, stores, earners: people.filter((p) => p.earned > 0).length, users: people.filter((p) => p.used > 0).length };
  }
  // 비교 문구: 양쪽 다 끝난 달끼리만. 연간은 두 해에 모두 자료가 있는 달만 더합니다.
  function compare(d, P) {
    const full = (m) => d.months.includes(m) && (m !== d.cur || d.done), amt = (ms, k) => sum(d.rows.filter((r) => ms.includes(r.month)), k);
    const ly = (m) => +m.slice(0, 4) - 1 + m.slice(4), out = [];
    if (mode === 'month' && full(P.months[0])) {
      const m = P.months[0], pm = FJ.shiftDays(m + '-01', -1).slice(0, 7);
      if (full(pm)) out.push(['전월보다', [m], [pm]]);
      if (full(ly(m))) out.push(['작년보다', [m], [ly(m)]]);
    } else if (mode === 'year') {
      const ms = P.months.filter((m) => full(m) && full(ly(m)));
      if (ms.length) out.push([`작년 같은 ${ms.length}개월보다`, ms, ms.map(ly)]);
    }
    return (k) => out.map(([t, a, b]) => { const y = amt(b, k); return y > 0 ? `${t} ${FJ.signed(amt(a, k) / y - 1)}` : null; });
  }

  // 매장별 신호등. 점검 자료가 있는 달만 봅니다.
  function lights(d, months) {
    const ms = months.filter((m) => d.custMonths.has(m)), by = d3.group(d.alerts, (r) => r.store_code, (r) => r.month), out = new Map();
    const lv = (p) => (p >= RED ? 'r' : p >= YELLOW ? 'y' : 'g');
    d3.group(d.rows.filter((r) => ms.includes(r.month)), (r) => r.code).forEach((v, code) => {
      const count = {}, hist = v.slice().sort((a, b) => d3.ascending(a.month, b.month)).map((r) => {
        const al = (by.get(code) && by.get(code).get(r.month)) || [], high = r.net > 0 && r.used / r.net > d.avg.get(r.month) * HIGH;
        al.forEach((x) => { count[x.kind] = (count[x.kind] || 0) + 1; });
        const p = d3.sum(al, (x) => POINT[x.kind] || 0) + (high ? 1 : 0);
        return { m: r.month, p, high, lv: lv(p) };
      });
      const p = d3.mean(hist, (h) => h.p), why = Object.keys(POINT).filter((k) => count[k]).map((k) => `${SHORT[k]} ${count[k]}건`);
      const hi = hist.filter((h) => h.high).length;
      if (hi) why.push('사용 비중 높음' + (ms.length > 1 ? ` ${hi}개월` : ` ${FJ.pct(sum(v, 'used') / sum(v, 'net'))}`));
      out.set(code, { code, store: d.name.get(code) || code, p, lv: lv(p), why, hist, used: sum(v, 'used') });
    });
    return out;
  }
  const dot = (k) => { const i = $('i', 'mg-dot mg-' + k); i.setAttribute('aria-hidden', 'true'); return i; };
  function lightBlock(L) {
    const all = [...L.values()].sort((a, b) => d3.descending(a.p, b.p) || d3.descending(a.used, b.used)), year = mode === 'year';
    const b = block('매장 신호등', '점검에 걸린 건과 마일리지 사용 비중으로 매긴 점수입니다. 빨강은 부정이라는 뜻이 아니라 먼저 확인할 매장입니다.'); b.id = 'mg-light';
    const sumRow = $('div', 'mg-lsum');
    ['r', 'y', 'g'].forEach((k) => { const s = $('span'); s.append(dot(k), document.createTextNode(LIGHT[k] + ' '), $('b', '', all.filter((x) => x.lv === k).length + '곳')); sumRow.append(s); });
    b.append(sumRow);
    const list = (k) => { const ul = $('ul', 'mg-llist'); all.filter((x) => x.lv === k).forEach((x) => {
      const li = $('li'), go = $('button', '', x.store), w = $('span', 'mg-why', x.why.join(' · ')); go.type = 'button'; go.title = x.store + '만 보기'; go.onclick = () => D.setParams({ store: x.code });
      const mid = $('div'); mid.append(go, w);
      if (year && x.hist.length > 1) { const h = $('span', 'mg-hist'); x.hist.forEach((m) => { const c = $('span'); c.title = `${mName(m.m)} ${LIGHT[m.lv]} (${m.p}점)`; c.append(dot(m.lv), document.createTextNode(String(+m.m.slice(5)))); h.append(c); }); mid.append(h); }
      li.append(dot(k), mid, $('span', 'mg-pt', (Number.isInteger(x.p) ? x.p : x.p.toFixed(1)) + '점')); ul.append(li); }); return ul; };
    if (all.some((x) => x.lv === 'r')) b.append(list('r')); else b.append($('p', 'fj-note', '빨강 매장이 없습니다.'));
    const fold = (key, title, body) => { const x = $('details', 'mg-al'), s = $('summary'), in_ = $('div'); s.append($('b', '', title)); in_.append(body); x.append(s, in_); x.open = openKinds.has(key); x.addEventListener('toggle', () => openKinds[x.open ? 'add' : 'delete'](key)); b.append(x); };
    if (all.some((x) => x.lv === 'y')) fold('yellow', `주의 매장 ${all.filter((x) => x.lv === 'y').length}곳`, list('y'));
    fold('rule', '점수 기준', $('p', 'fj-note', `한 건마다 금액 오류 ${POINT.error}점, 번호 바꿔 재등록·쌓은 것보다 더 씀 ${POINT.swap}점, 반품 적립 덜 취소·추가 적립 두 번·잦은 구매·뒤늦은 적립·30만원 이상 사용은 1점입니다. 순매출 중 마일리지 사용 비중이 전체 평균의 ${HIGH}배를 넘으면 1점을 더합니다. ${RED}점 이상은 빨강, ${YELLOW}점은 노랑입니다.` + (year ? ' 연간은 한 달 평균 점수입니다.' : '')));
    return b;
  }

  // 매장 확인 멘트: 유형마다 [사실 줄, 물어볼 것, 답을 볼 때 참고]. '부정'이라는 말은 쓰지 않습니다.
  const kd = (d) => `${d.slice(0, 4) === String(new Date().getFullYear()) ? '' : d.slice(0, 4) + '년 '}${+d.slice(5, 7)}월 ${+d.slice(8, 10)}일`;
  const bought = (r) => (r.ref_date && r.ref_date !== r.date ? ` (${kd(r.ref_date)} 구매)` : '');
  const shopText = (r) => r.shops.filter((x) => x.buys > 0).sort((a, b) => d3.ascending(a.from, b.from)).map((x) => `${x.store} ${x.buys}건 (${x.from === x.to ? mName(x.from) : `${+x.from.slice(5)}~${mName(x.to)}`})`).join(' → '); // 먼저 산 매장부터
  const MENT = {
    shared: (r) => [[`최근 1년 구매 ${r.buys}건 (${r.days}일)`, `${r.kinds.filter((x) => x.hit).map((x) => x.k).join(', ')} 사이즈가 여러 가지`],
      ['어떤 고객님이신가요? (가족, 동호회, 단체 구매 등)', '최근 구매 3건은 어느 분이 사 가셨나요?'], '본사에서 가입자 이름과 가입 매장을 먼저 확인한 뒤에 보내세요. "단골이에요"로 끝나면 최근 구매 3건을 다시 물어보세요.'],
    repeat: (r) => [[`최근 1년 이 매장 구매 ${r.shops[0].buys}건`, ...(r.many ? [`한 달 5건 또는 하루 3건 이상 구매한 달 ${r.many}개월`] : [])],
      ['어떤 고객님이신가요? (가족, 동호회, 단체 구매 등)', '매번 직접 오시나요, 대신 결제하시는 분이 있나요?'],
      '본사에서 가입자 이름과 가입 매장을 먼저 확인한 뒤에 보내세요.' + (r.both ? ' 다른 매장에서도 자주 쓰인 번호이니 직원 이동·지원 근무 기록도 같이 보세요. 다른 매장 구매는 이 글에 넣지 않았습니다.' : '')],
    swap: (r) => [[`${kd(r.date)}, 판매 취소 뒤 같은 상품을 다른 번호로 다시 등록`, `처음 번호 ${r.other}`, `바뀐 번호 ${r.cust}`],
      ['번호를 바꾼 이유가 무엇인가요?', '실제 구매하신 고객님은 어느 번호인가요?', '두 판매 내역을 사진으로 보내 주세요.'], '바뀐 번호가 다른 건에도 되풀이해서 나오는지 보세요.'],
    many: (r) => [[`${mName(r.month)} 구매 ${r.receipts}건 (하루 최대 ${r.max_day}건)`],
      ['한 분이 모두 구매하신 건가요, 나눠 결제하신 건가요?', '결제 카드가 모두 같은가요?'], '건마다 결제 카드가 다르면 여러 손님의 구매를 모았을 수 있습니다.'],
    late: (r) => [[`${kd(r.date)}, 비회원 판매를 취소하고 회원번호로 다시 등록${bought(r)}`],
      ['고객님이 직접 요청하셨나요?', '영수증은 확인하셨나요?', '처음 판매 내역과 다시 등록한 판매 내역을 사진으로 보내 주세요.'], '고객이 요청한 기록이나 영수증이 없으면 한 번 더 확인하세요.'],
    big: (r) => [[`${kd(r.date)} 마일리지 ${won(r.used)} 사용`],
      ['고객님이 직접 오셨나요?', '본인 확인은 어떻게 하셨나요?', '판매 내역을 사진으로 보내 주세요.'], '"전화로 요청했다"거나 "대신 써 드렸다"고 하면 고객에게 직접 확인해야 합니다.'],
    error: (r) => [[`${kd(r.date)} 구매금액 ${won(r.amount)}`, `적립 ${won(r.earned)}, 사용 ${won(r.used)}`],
      ['금액이 맞지 않는데, 입력이 잘못된 건가요?', '판매 내역을 사진으로 보내 주세요.'], '입력 오류라면 전산을 고쳤는지까지 확인하세요.'],
    owed: (r) => [[`${kd(r.date)} 반품${bought(r)}`, `고객님이 돌려받지 못한 것으로 보이는 마일리지 ${won(r.gap)}`],
      ['반품할 때 쓰신 마일리지를 돌려드렸나요?', '아직이면 복구 요청을 부탁드립니다.', '고객님께 안내하셨는지도 알려 주세요.'], '고객이 손해를 본 건입니다. 따지기보다 복구를 부탁하는 건으로 보내세요.'],
    over: (r) => [[`${mName(r.month)}까지 쌓은 것보다 ${won(r.gap)} 더 사용`],
      ['행사나 본사에서 따로 받은 마일리지가 있나요?', '번호를 합치거나 옮긴 적이 있나요?'], '매장이 모르겠다고 하면 본사에 지급 기록을 확인하세요.'],
    return: (r) => [[`${kd(r.date)} 반품${bought(r)}`, `반품 뒤에도 남아 있는 마일리지 ${won(r.gap)}`],
      ['반품할 때 적립 취소가 빠졌나요?', '빠졌다면 정정을 부탁드립니다.', '반품 내역을 사진으로 보내 주세요.'], '한 매장에서 여러 건이면 반품 처리 방법을 함께 안내하세요.'],
    double: (r) => [[`${kd(r.date)} 교환${bought(r)}`, `추가 적립이 두 번 된 것으로 보이는 마일리지 ${won(r.gap)}`],
      ['교환할 때 처음 추가 적립을 취소하셨나요?', '빠졌다면 정정을 부탁드립니다.', '교환 내역을 사진으로 보내 주세요.'], '한 매장에서 여러 건이면 교환 처리 방법을 함께 안내하세요.'],
  };
  function mentBtn(kind, r) {
    const btn = $('button', 'mg-ment', '확인 멘트'); btn.type = 'button'; btn.setAttribute('aria-label', `${r.store} ${r.cust} 확인 멘트`);
    btn.onclick = () => openMent(kind, r); return btn;
  }
  function openMent(kind, r) {
    const [facts, asks, tip] = MENT[kind](r), top = [`■ ${r.store}`, ...(kind === 'swap' ? [] : [`■ 고객번호 ${r.cust}`]), ...facts.map((t) => '■ ' + t)].join('\n');
    const first = `매니저님, 안녕하세요. 마일리지 정기 점검 중 확인 부탁드릴 건이 있습니다.\n\n${top}\n\n${asks.map((t, i) => `${i + 1}) ${t}`).join('\n')}\n\n확인되시면 회신 부탁드립니다. 감사합니다.`;
    const again = `매니저님, 안녕하세요. 지난번 문의드린 마일리지 건을 다시 한번 확인 부탁드립니다.\n\n${top}\n\n${asks.map((t, i) => `${i + 1}) ${t}`).join('\n')}\n\n회신 주시면 점검을 마무리하겠습니다. 감사합니다.`;
    const x = $('dialog', 'mg-dlg'), h = $('h3', '', '매장 확인 멘트'), seg = $('div', 'mg-seg'), ta = $('textarea'), p1 = $('p'), p2 = $('p', '', '고객번호가 들어 있으니 단체방 말고 매장 담당자에게 1:1로 보내세요.'), bar = $('div', 'mg-dbtn'), copy = $('button', '', '복사하기'), close = $('button', '', '닫기');
    h.id = 'mg-dlg-h'; x.setAttribute('aria-labelledby', h.id); ta.setAttribute('aria-label', '보낼 멘트 (고칠 수 있음)'); ta.value = first; p1.append($('b', '', '참고 '), document.createTextNode(tip)); copy.type = close.type = 'button';
    [['첫 문의', first], ['다시 묻기', again]].forEach(([t, v], i, l) => { const b = $('button', '', t); b.type = 'button'; b.setAttribute('aria-pressed', String(i === 0)); b.onclick = () => { ta.value = v; copy.textContent = '복사하기'; [...seg.children].forEach((c) => c.setAttribute('aria-pressed', String(c === b))); }; seg.append(b); });
    copy.onclick = async () => {
      let ok = true;
      try { await navigator.clipboard.writeText(ta.value); } catch (e) { ta.focus(); ta.select(); ok = document.execCommand('copy'); } // 복사 권한이 막힌 브라우저
      copy.textContent = ok ? '✓ 복사됐습니다' : '글을 길게 눌러 복사해 주세요';
    };
    ta.oninput = () => { copy.textContent = '복사하기'; };
    close.onclick = () => x.close(); x.onclick = (e) => { if (e.target === x) { const b = x.getBoundingClientRect(); if (e.clientX < b.left || e.clientX > b.right || e.clientY < b.top || e.clientY > b.bottom) x.close(); } }; x.addEventListener('close', () => x.remove());
    bar.append(copy, close); x.append(h, seg, ta, p1, p2, bar); document.body.append(x); x.showModal(); copy.focus();
  }
  function saveCsv(name, rows) {
    const q = (v) => `"${String(v == null ? '' : v).replace(/"/g, '""')}"`, a = $('a');
    a.href = URL.createObjectURL(new Blob(['\ufeff' + rows.map((r) => r.map(q).join(',')).join('\r\n')], { type: 'text/csv' })); a.download = name + '.csv'; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  }
  // 구매와 마일리지가 맞지 않는 고객: 명단은 접어 두고, 엑셀용 파일로 받을 수 있습니다
  function gapBlock(D0, P) {
    const set = new Set(P.months), rows = D0.alerts.filter((r) => GAP[r.kind] && set.has(r.month)).sort((a, b) => d3.descending(a.gap, b.gap));
    const pend = set.has(D0.end) ? D0.pending : [], ev = D0.event.filter((r) => set.has(r.month)), b = block('구매와 마일리지가 맞지 않는 고객', '산 금액으로 설명되지 않는 마일리지입니다. 전산 처리나 판매 자료에 없는 지급(온라인·본사 지급 등) 때문일 수도 있으니 먼저 확인해 보세요.'); b.id = 'mg-gap';
    const fold = (key, title, val, body) => { const x = $('details', 'mg-al'), s = $('summary'), in_ = $('div'); s.append($('b', '', title), $('span', '', val)); in_.append(...body); x.append(s, in_); x.open = openKinds.has(key); x.addEventListener('toggle', () => openKinds[x.open ? 'add' : 'delete'](key)); b.append(x); };
    const people = (l) => FJ.int(new Set(l.map((r) => r.cust)).size) + '명';
    const cell = (r, ...lines) => { const c = $('td', '', r.store); lines.filter(Boolean).forEach((t) => c.append(typeof t === 'string' ? $('small', '', t) : t)); return c; };
    const tbl = (cols, rs, make) => { const [w, t] = table(), tb = $('tbody'); t.append(head(cols)); rs.forEach((r) => { const tr = $('tr'); tr.append(...make(r)); tb.append(tr); }); t.append(tb); return w; };
    const when = (r) => (r.kind === 'over' ? '' : ` · ${FJ.md(r.date)}` + (r.ref_date && r.ref_date !== r.date ? ` (${FJ.md(r.ref_date)} 구매)` : ''));
    if (rows.length) fold('gap', '구매보다 마일리지가 많은 고객', `${people(rows)} · ${won(d3.sum(rows, (r) => r.gap))}`, [tbl([['매장 · 고객번호'], ['안 맞는 금액', 'n'], ['적립', 'n mg-opt'], ['사용', 'n mg-opt']], rows, (r) =>
      [cell(r, r.cust, GAP[r.kind] + when(r) + (r.grant ? ` · 행사 지급 ${won(r.grant)}은 뺌` : ''), mentBtn(r.kind, r)), FJ.td(won(r.gap), 'n mg-strong'), FJ.td(r.kind === 'over' ? won(r.earned) : '—', 'n mg-opt'), FJ.td(r.kind === 'over' ? won(r.used) : '—', 'n mg-opt')])]);
    else b.append($('p', 'fj-note', '구매보다 마일리지가 많은 고객이 없습니다.'));
    if (pend.length) {
      const miss = [...new Set(pend.flatMap((r) => r.miss))].sort(), all = $('p', 'fj-note', `최근 가입했는데 쌓은 것보다 더 쓴 고객입니다. ${miss.map((m) => mName(m)).join('·')} 판매 엑셀을 "지난달 자료 채우기"에 올리면 맞는지 자동으로 가려집니다. 필요한 구매금액은 가장 높은 적립률로 쌓았다고 쳐도 그만큼은 샀어야 한다는 뜻입니다.`);
      fold('pend', '지난달 자료가 있어야 판단되는 고객', people(pend), [all, tbl([['매장 · 고객번호'], ['더 쓴 금액', 'n'], ['필요한 지난 구매', 'n']], pend, (r) => [cell(r, r.cust, mName(r.join, true) + ' 가입'), FJ.td(won(r.gap), 'n mg-strong'), FJ.td(FJ.won(r.need), 'n')])]);
    }
    if (ev.length) fold('event', '행사로 받은 마일리지로 보이는 고객', people(ev), [$('p', 'fj-note', '쌓은 것보다 더 썼지만 문제로 보지 않습니다. 2026년 5월 28일~6월 14일에 20만원 이상 산 고객들이 똑같이 5만원까지만 더 썼습니다. 판매 자료에 지급 기록이 없어 추정한 것이니, 그때 5만원 지급 행사가 있었는지 확인해 주세요. 신호등 점수에는 넣지 않습니다.'),
      tbl([['매장 · 고객번호'], ['더 쓴 금액', 'n'], ['적립', 'n mg-opt'], ['사용', 'n mg-opt']], ev, (r) => [cell(r, r.cust), FJ.td(won(r.gap), 'n'), FJ.td(won(r.earned), 'n mg-opt'), FJ.td(won(r.used), 'n mg-opt')])]);
    if (rows.length || pend.length || ev.length) {
      const btn = $('button', 'fj-clear mg-more', '엑셀용 파일 받기'); btn.type = 'button';
      btn.onclick = () => {
        const out = [(['구분', '고객번호', '매장', '이유', '맞지 않는 금액', '날짜', '구매한 날짜', '적립', '사용', '필요한 지난 구매금액']),
          ...rows.map((r) => (['맞지 않음', r.cust, r.store, GAP[r.kind], r.gap, r.date, r.ref_date, r.kind === 'over' ? r.earned : '', r.kind === 'over' ? r.used : '', ''])),
          ...pend.map((r) => (['지난달 자료 필요', r.cust, r.store, '최근 가입인데 쌓은 것보다 더 씀', r.gap, r.date, '', r.earned, r.used, Math.round(r.need)])),
          ...ev.map((r) => (['행사 지급으로 보임', r.cust, r.store, '행사 기간 구매 고객, 5만원까지 더 씀', r.gap, r.date, '', r.earned, r.used, '']))];
        saveCsv(`마일리지_안맞는고객_${P.name.replace(/ /g, '')}`, out);
      };
      b.append(btn);
    }
    return b;
  }

  // 확인이 필요한 건: 유형마다 접어 두고, 누르면 매장·고객번호가 나옵니다
  function alertBlock(data, D0, P) {
    const d = { data }, share = D0.shared.list.filter((r) => P.months.some((m) => r.months.has(m))), rep = D0.repeat.filter((r) => P.months.some((m) => r.months.includes(m)));
    const b = block('부정 적립·사용 점검', d.data.length || share.length || rep.length ? '평소와 다른 건만 골랐습니다. 부정이라는 뜻은 아니니 먼저 확인해 보세요. "확인 멘트"를 누르면 매장에 보낼 글이 나옵니다.' : '');
    if (D0.shared.missing.length) b.append($('p', 'fj-note', `${D0.shared.missing.map((m) => mName(m)).join('·')} 자료에는 옷(또는 신발) 사이즈가 없어 '여러 사람이 쓰는 번호' 점검에 다 들어가지 못했습니다. 그 달 판매 엑셀을 다시 올리면 들어갑니다.`));
    if (!d.data.length && !share.length && !rep.length) { b.append($('p', 'fj-note', '평소와 다른 건이 없습니다.')); return b; }
    if (rep.length) {
      const x = $('details', 'mg-al'), s = $('summary'), body = $('div'), [w, t] = table(), tb = $('tbody'), key = 'repeat'; x.id = 'mg-repeat';
      s.append($('b', '', '계속 걸리는 고객번호'), $('span', '', FJ.int(rep.length) + '명'));
      t.append(head([['매장 · 고객번호'], ['걸린 달', 'n'], ['1년 사용', 'n'], ['1년 구매', 'n mg-opt'], ['구매금액', 'n mg-opt']]));
      const mText = (l) => [...d3.group(l, (m) => m.slice(0, 4))].map(([y, v], i, a) => (a.length > 1 ? y + '년 ' : '') + v.map((m) => +m.slice(5)).join('·') + '월').join(', ');
      const often = rep.filter((r) => r.months.length >= REPEAT.often).length, group = (label, c) => { const tr = $('tr', 'mg-group'), td = $('td'); td.colSpan = 5; td.append(FJ.stick(label, $('span', '', FJ.int(c) + '명'))); tr.append(td); tb.append(tr); };
      rep.forEach((r, i) => {
        if (i === 0 && often) group(`${REPEAT.often}개월 이상 · 먼저 보세요`, often);
        if (i === often && often < rep.length) group(`${REPEAT.months}~${REPEAT.often - 1}개월`, rep.length - often);
        const tr = $('tr'), c = $('td', '', r.store); c.append($('small', '', r.cust));
        if (r.both) c.append($('small', 'mg-both', '매장을 옮겨 가며 자주 삼: ' + shopText(r)));
        c.append($('small', '', mText(r.months)), $('small', '', r.why.map(([k, n]) => `${k} ${n}건`).join(' · ')));
        if (r.share) c.append($('small', '', '여러 사람이 쓰는 것으로 보이는 번호에도 있음'));
        c.append(mentBtn('repeat', r));
        tr.append(c, FJ.td(r.months.length + '개월', 'n mg-strong'), FJ.td(won(r.used), 'n'), FJ.td(r.buys + '건', 'n mg-opt'), FJ.td(FJ.won(r.net), 'n mg-opt')); tb.append(tr);
      });
      const btn = $('button', 'fj-clear mg-more', '엑셀용 파일 받기'); btn.type = 'button';
      btn.onclick = () => saveCsv('마일리지_계속걸리는번호', [['고객번호', '많이 산 매장', '걸린 달 수', '걸린 달', '이유', '매장별 구매', '매장을 옮겨 가며 자주 삼', '여러 사람이 쓰는 번호', '1년 구매 건수', '구매금액', '적립', '사용'], ...rep.map((r) => [r.cust, r.store, r.months.length, r.months.join(' '), r.why.map(([k, n]) => `${k} ${n}건`).join(', '), shopText(r), r.both ? 'O' : '', r.share ? 'O' : '', r.buys, r.net, r.earned, r.used])]);
      t.append(tb); body.append($('p', 'fj-note', `최근 1년 중 ${REPEAT.months}개월 이상 아래 점검에 걸린 번호입니다. 자주 오는 단골이나 구매대행일 수도 있으니 본사에서 가입자를 먼저 확인해 보세요. 고객이 손해를 본 건은 세지 않습니다. 금액은 최근 1년 합계이고, 신호등 점수에 따로 더하지 않습니다.`), w, btn); x.append(s, body);
      x.open = openKinds.has(key); x.addEventListener('toggle', () => openKinds[x.open ? 'add' : 'delete'](key)); b.append(x);
    }
    if (share.length) {
      const x = $('details', 'mg-al'), s = $('summary'), body = $('div'), [w, t] = table(), tb = $('tbody'), key = 'shared'; x.id = 'mg-share';
      s.append($('b', '', '여러 사람이 쓰는 것으로 보이는 번호'), $('span', '', FJ.int(share.length) + '명'));
      t.append(head([['매장 · 고객번호'], ['구매', 'n'], ['1년 사용', 'n'], ['1년 적립', 'n mg-opt'], ['구매금액', 'n mg-opt']]));
      const sizes = (r) => r.kinds.filter((x) => x.hit).map((x) => x.k + ' ' + [['남', x.M], ['여', x.W]].filter(([, l]) => l.length).map(([g, l]) => `${g} ${l.length}가지 (${l.join(', ')})`).join(' · '));
      const two = share.filter((r) => r.hits > 1).length, group = (label, c) => { const tr = $('tr', 'mg-group'), td = $('td'); td.colSpan = 5; td.append(FJ.stick(label, $('span', '', FJ.int(c) + '명'))); tr.append(td); tb.append(tr); };
      share.forEach((r, i) => {
        if (i === 0 && two) group('두 가지 이상에서 걸림 · 먼저 보세요', two);
        if (i === two && two < share.length) group('한 가지에서만 걸림', share.length - two);
        const tr = $('tr'), c = $('td', '', r.store); c.append($('small', '', r.cust), ...sizes(r).map((v) => $('small', '', v)), mentBtn('shared', r));
        const n1 = FJ.td(r.buys + '건', 'n'); n1.append($('small', '', r.days + '일'));
        tr.append(c, n1, FJ.td(won(r.used), 'n mg-strong'), FJ.td(won(r.earned), 'n mg-opt'), FJ.td(FJ.won(r.net), 'n mg-opt')); tb.append(tr);
      });
      const btn = $('button', 'fj-clear mg-more', '엑셀용 파일 받기'); btn.type = 'button';
      btn.onclick = () => saveCsv('마일리지_여러사람번호', [['고객번호', '매장', '구매 건수', '구매한 날 수', '구매금액', '적립', '사용', '걸린 항목', ...['신발', '윗옷', '바지·치마'].flatMap((k) => ['남자', '여자'].flatMap((g) => [`${g} ${k} 사이즈 수`, `${g} ${k} 사이즈`]))], ...share.map((r) => [r.cust, r.store, r.buys, r.days, r.net, r.earned, r.used, r.kinds.filter((x) => x.hit).map((x) => x.k).join(' '), ...r.kinds.flatMap((x) => [x.M, x.W].flatMap((l) => [l.length, l.join(' ')]))])]);
      t.append(tb); body.append($('p', 'fj-note', `최근 1년 동안 ${SHARE.buys}건 이상 사면서, 같은 성별로 신발 ${SHARE.sizes}가지·윗옷 ${SHARE.tops}가지·바지(치마) ${SHARE.bottoms}가지 이상 사이즈를 산 번호입니다(반품 제외). 하나만 넘어도 나옵니다. 다른 손님 구매를 한 번호에 적립한 것일 수도 있고, 가족·동호회·선물 구매일 수도 있습니다. 옷은 선물이 많아 옷에서만 걸리면 더 약한 신호입니다. 신발은 발볼(W·X)을 나누지 않고 모두 W로 적었습니다. 금액은 최근 1년 합계이고, 신호등 점수에는 넣지 않습니다.`), w, btn); x.append(s, body);
      x.open = openKinds.has(key); x.addEventListener('toggle', () => openKinds[x.open ? 'add' : 'delete'](key)); b.append(x);
    }
    KINDS.forEach((K) => {
      const rows = d.data.filter((r) => r.kind === K.k).sort((x, y) => d3.descending(K.by(x), K.by(y)));
      if (!rows.length) return;
      const x = $('details', 'mg-al'), s = $('summary'), body = $('div'), [w, t] = table(), tb = $('tbody');
      s.append($('b', '', K.title), $('span', '', rows.length + (K.person && mode !== 'year' ? '명' : '건')));
      t.append(head([['매장 · 고객번호'], ...K.cols.map(([n, , c]) => [n, 'n ' + (c || '')])]));
      rows.forEach((r) => {
        const tr = $('tr'), c = $('td', '', r.store);
        const md = FJ.md(r.date), ref = r.ref_date && r.ref_date !== r.date ? ` (${FJ.md(r.ref_date)} 구매)` : '';
        c.append($('small', '', K.k === 'swap' ? `${r.other} → ${r.cust}` : r.cust));
        if (K.person && mode === 'year') c.append($('small', '', mName(r.month)));
        if (!K.person) c.append($('small', '', md + (K.k === 'owed' ? ' 반품' : K.k === 'swap' || K.k === 'late' ? ' 다시 등록' : '') + ref));
        c.append(mentBtn(K.k, r));
        tr.append(c, ...K.cols.map(([, k, cls, unit]) => FJ.td(unit ? r[k] + unit : r[k] ? won(r[k]) : '—', 'n ' + (cls || ''))));
        tb.append(tr);
      });
      t.append(tb); body.append($('p', 'fj-note', K.why), w); x.append(s, body);
      x.open = openKinds.has(K.k); x.addEventListener('toggle', () => openKinds[x.open ? 'add' : 'delete'](K.k));
      b.append(x);
    });
    return b;
  }

  // 적립·사용 나란한 막대 + 막대 위 금액
  function pairs(el, rows, aria) {
    const W = el.clientWidth || 340, step = W / rows.length, big = step >= 104, sub = !big && step >= 62; // big: 막대 위 금액, sub: 좁은 화면은 아래 두 줄
    const yr = rows.some((r) => r.year), H = (sub ? 236 : 210) + (yr ? 15 : 0), m = { t: 20, b: (sub ? 54 : 24) + (yr ? 15 : 0) };
    const svg = d3.select(el).append('svg').attr('width', '100%').attr('height', H).attr('viewBox', `0 0 ${W} ${H}`).attr('role', 'img').attr('aria-label', aria);
    const y = d3.scaleLinear().domain([0, d3.max(rows, (r) => Math.max(r.a, r.b)) || 1]).range([H - m.b, m.t]);
    const x = d3.scaleBand().domain(rows.map((r, i) => i)).range([0, W]).paddingInner(0.1).paddingOuter(0.05);
    const bw = Math.min(50, x.bandwidth() / 2 - (big ? 1 : 5));
    rows.forEach((r, i) => {
      const cx = x(i) + x.bandwidth() / 2;
      [[r.a, cx - bw - 1, 0, '적립'], [r.b, cx + 1, 1, '사용']].forEach(([v, px, c, n]) => {
        const h = Math.max(0, y(0) - y(Math.max(0, v)));
        svg.append('rect').attr('x', px).attr('width', bw).attr('y', y(0) - h).attr('height', h).attr('rx', Math.min(3, bw / 4)).style('fill', D.colors[c]).append('title').text(`${r.label} ${n} ${won(v)}`);
        if (big) svg.append('text').attr('class', 'fj-axis').attr('x', px + bw / 2).attr('y', y(0) - h - 5).attr('text-anchor', 'middle').text(FJ.wonShort(v));
      });
      [r.label, ...(yr ? [r.year || ''] : []), ...(sub ? ['적립 ' + FJ.wonShort(r.a), '사용 ' + FJ.wonShort(r.b)] : [])].forEach((t, k) => svg.append('text').attr('class', 'fj-axis').attr('x', cx).attr('y', H - m.b + 18 + k * 15)
        .attr('text-anchor', 'middle').style('font-size', sub ? '11px' : null).style('font-weight', k || !sub ? null : 600).text(t));
    });
    svg.append('line').attr('class', 'fj-base').attr('x1', 0).attr('x2', W).attr('y1', y(0)).attr('y2', y(0));
  }
  const legend = () => { const l = $('div', 'fj-legend'); ['적립', '사용'].forEach((n, i) => { const s = $('span'), sw = $('i', 'fj-sw'); sw.style.background = D.colors[i]; s.append(sw, document.createTextNode(n)); l.append(s); }); return l; };
  const card = (label, big, ...sub) => { const c = $('div', 'fj-card'); c.append($('span', 'fj-label', label), $('span', 'fj-big', big)); sub.filter(Boolean).forEach((s) => c.append($('span', 'fj-sub', s))); return c; };
  const head = (cols) => { const h = $('thead'), tr = $('tr'); cols.forEach(([n, c]) => tr.append($('th', c, n))); h.append(tr); return h; };
  const table = (cls) => { const w = $('div', 'fj-tablewrap' + (cls || '')), t = $('table', 'fj-table'); w.append(t); return [w, t]; };
  const block = (title, note) => { const b = $('div'); b.append($('h3', 'mg-h', title)); if (note) b.append($('span', 'fj-label', note)); return b; };

  D.draw('mg-per', (el) => {
    const d = D.data('mileage');
    if (d.status !== 'ok' || !d.data[0].months.length) return el.replaceChildren();
    const v = d.data[0], P = period(v), seg = $('div', 'mg-seg'), focus = el.contains(document.activeElement) ? document.activeElement.dataset.k : '';
    seg.setAttribute('role', 'group'); seg.setAttribute('aria-label', '기간');
    [['now', '당월'], ['month', '월간'], ['year', '연간']].forEach(([k, n]) => { const b = $('button', '', n); b.type = 'button'; b.dataset.k = k; b.setAttribute('aria-pressed', String(mode === k)); b.onclick = () => { mode = k; shown = STEP; D.draw(); }; seg.append(b); });
    el.replaceChildren(seg);
    if (mode !== 'now') {
      const s = $('select'), yr = mode === 'year'; s.dataset.k = 'sel'; s.setAttribute('aria-label', yr ? '연도' : '월');
      (yr ? P.years : v.months).slice().reverse().forEach((x) => { const o = $('option', '', yr ? x + '년' : mName(x, true)); o.value = x; o.selected = x === (yr ? pickY : pickM); s.append(o); });
      s.onchange = () => { if (yr) pickY = s.value; else pickM = s.value; shown = STEP; D.draw(); };
      el.append(s);
    }
    const f = focus && el.querySelector(`[data-k="${focus}"]`); if (f) f.focus();
  });

  D.draw('mg-msg', (el) => {
    const d = D.data('mileage');
    if (d.status !== 'ok') { el.textContent = d.status === 'error' ? '마일리지 자료를 불러오지 못했습니다.' : '불러오는 중…'; return; }
    const D0 = d.data[0], P = period(D0);
    if (!D0.months.length || (mode === 'now' && !D0.has)) return el.replaceChildren(D0.months.length ? '이번 달 마일리지 자료가 없습니다.' : '아직 마일리지 자료가 없습니다.', $('small', '', '자료 올리기에서 판매정보현황 엑셀을 다시 올리면 바로 나옵니다.'));
    const v = total(D0, P.months);
    if (!v.any) return el.replaceChildren('이 조건에는 적립하거나 사용한 마일리지가 없습니다.');
    const g = v.used - v.earned;
    el.replaceChildren(`${P.name}에 ${FJ.won(v.earned)} 쌓이고 ${FJ.won(v.used)} 썼습니다. ` + (Math.abs(g) < Math.max(v.earned, v.used) * 0.03 ? '쌓은 만큼 쓰고 있습니다.' : g > 0 ? `쓴 금액이 ${FJ.won(g)} 더 많습니다.` : `쌓인 금액이 ${FJ.won(-g)} 더 많습니다.`));
    // 자료가 빠진 달, 아직 끝나지 않은 달을 알려 줍니다
    const note = [];
    if (mode === 'year') {
      const end = P.months[P.months.length - 1], miss = d3.range(1, +end.slice(5) + 1).filter((i) => !P.months.includes(`${pickY}-${String(i).padStart(2, '0')}`));
      if (miss.length) note.push(`${P.months.map((m) => +m.slice(5)).join('·')}월 자료만 더한 값입니다.`);
    }
    if (mode !== 'now' && P.months.includes(D0.cur) && !D0.done) note.push(`${FJ.md(D0.last)}까지의 자료입니다.`);
    if (v.event > 0) note.push(`적립액의 ${Math.round(v.event / v.earned * 100)}%(${FJ.won(v.event)})는 마일리지 추가 적립 행사 상품에서 나왔습니다.`);
    if (note.length) el.append($('small', '', note.join(' ')));
  });

  D.draw('mg-body', (el) => {
    const d = D.data('mileage');
    if (d.status !== 'ok') return el.replaceChildren();
    const D0 = d.data[0], P = period(D0), v = total(D0, P.months), keep = document.activeElement && document.activeElement.id === 'mg-q';
    if (!v.any) return el.replaceChildren();
    const cmp = compare(D0, P), noCust = P.months.filter((m) => !D0.custMonths.has(m)), known = noCust.length < P.months.length;
    el.replaceChildren();
    const L = lights(D0, P.months), k = $('div', 'fj-kpis');
    k.append(card('적립', FJ.won(v.earned), known && `적립 고객 ${FJ.int(v.earners)}명`, ...cmp('earned')),
      card('사용', FJ.won(v.used), `적립 대비 ${FJ.pct(v.rate)}` + (v.net > 0 ? ` · 순매출의 ${FJ.pct(v.used / v.net)}` : ''), ...cmp('used')),
      card('마일리지 쓴 고객', known ? FJ.int(v.users) + '명' : '—', (known && !noCust.length && v.users ? `한 명당 ${FJ.won(v.used / v.users)} · ` : '') + `구매 ${FJ.int(v.ur)}건`),
      card('쓴 구매의 객단가', FJ.won(v.aov), v.naov != null && `안 쓴 회원 구매 ${FJ.won(v.naov)}`));
    el.append(k);
    // 고객번호 기록은 올해와 작년만 보관합니다 (server.js writeMonthMileage)
    const keepFrom = `${+D0.months[D0.months.length - 1].slice(0, 4) - 1}-01`, gone = noCust.every((m) => m < keepFrom);
    const re = (what) => gone ? `${what} 올해와 작년 것만 보관합니다.` : `${noCust.map((m) => mName(m)).join('·')}은 ${what} 없습니다. 자료 올리기의 "지난달 자료 채우기"에 그 달 판매 엑셀을 다시 올리면 나옵니다.`;
    if (known) { const set = new Set(P.months); el.append(lightBlock(L), gapBlock(D0, P), alertBlock(D0.alerts.filter((r) => !GAP[r.kind] && set.has(r.month)), D0, P)); }

    // 차트: 당월은 주별+월별, 월간은 최근 13개월, 연간은 그해 월별+연도별
    const month = (m) => { const r = D0.rows.filter((x) => x.month === m); return { a: sum(r, 'earned'), b: sum(r, 'used') }; };
    const g = $('div', 'fj-grid2'), charts = [];
    const chart = (title, rows, empty) => { const b = block(title), c = $('div', 'fj-chart short'); g.append(b); if (rows.length) { b.append(legend(), c); charts.push([c, rows, title + ' 막대 차트']); } else b.append($('p', 'fj-empty', empty)); };
    const more1 = '아직 한 달 자료만 있습니다. 자료 올리기의 "지난달 자료 채우기"에 지난 판매 엑셀을 올리면 비교할 수 있습니다.';
    const mrows = (ms) => (ms.length > 1 ? ms.map((m, i) => ({ ...month(m), label: mName(m), year: i === 0 || m.slice(5) === '01' ? m.slice(2, 4) + '년' : '' })) : []);
    if (mode === 'now') chart('주별 적립·사용', D0.weeks, '');
    if (mode !== 'year') chart('월별 적립·사용', mrows(D0.months.slice(-13)), more1);
    else {
      chart(`${P.name} 월별 적립·사용`, P.months.map((m) => ({ ...month(m), label: mName(m) })), more1);
      if (P.years.length > 1) chart('연도별 적립·사용', P.years.slice(-5).map((y) => { const t = D0.months.filter((m) => m.startsWith(y)); return { a: d3.sum(t, (m) => month(m).a), b: d3.sum(t, (m) => month(m).b), label: `${y}년` + (t.length < 12 ? ` (${t.length}개월)` : '') }; }), '');
    }
    el.append(g); charts.forEach((c) => pairs(...c));

    if (v.stores.length > 1) {
      const b = block('매장별', '많이 쓴 순서입니다. 적립 대비가 100%를 넘으면 이 기간에 쌓인 것보다 더 많이 쓴 매장입니다.'), [w, t] = table(' tall'); t.classList.add('mg-st');
      t.append(head([['매장'], ['유통', 'mg-opt'], ['적립', 'n'], ['사용', 'n'], ['적립 대비', 'n'], ['순매출의', 'n mg-opt'], ['쓴 고객', 'n mg-opt']]));
      const tb = $('tbody');
      v.stores.forEach((r) => { const tr = $('tr'); tr.dataset.key = r.code;
        const c0 = FJ.td(r.store), x = L.get(r.code); if (x) { const i = dot(x.lv); i.title = LIGHT[x.lv]; c0.prepend(i); }
        tr.append(c0, FJ.td(TN[r.type] || r.type, 'm mg-opt'), FJ.td(FJ.won(r.earned), 'n'), FJ.td(FJ.won(r.used), 'n'), FJ.td(r.earned > 0 ? FJ.pct(r.used / r.earned) : '—', 'n'), FJ.td(r.net > 0 ? FJ.pct(r.used / r.net) : '—', 'n mg-opt'), FJ.td(known ? FJ.int(r.users) + '명' : '—', 'n mg-opt')); tb.append(tr); });
      t.append(tb); b.append(w); el.append(b);
    }

    const b = block('고객번호별 적립·사용', `${P.name}에 마일리지를 쌓거나 쓴 고객입니다. 남은 잔액은 판매 자료에 없어 나오지 않습니다.`);
    el.append(b);
    if (noCust.length) b.append($('p', 'fj-note', re(gone ? '고객번호별 자료와 점검 목록은' : '고객번호별 자료와 점검 목록이')));
    if (!known) return;
    const bar = $('div', 'mg-bar'), q = $('input'), s = $('select');
    q.id = 'mg-q'; q.type = 'search'; q.placeholder = '고객번호 검색'; q.value = query; q.setAttribute('aria-label', '고객번호 검색'); q.autocomplete = 'off';
    s.setAttribute('aria-label', '정렬'); [['used', '많이 쓴 순'], ['earned', '많이 쌓은 순'], ['net', '구매금액 많은 순'], ['last', '최근 구매 순']].forEach(([val, n]) => { const o = $('option', '', n); o.value = val; o.selected = val === sort; s.append(o); });
    bar.append(q, s); b.append(bar);
    const [w, t] = table(), tb = $('tbody'), more = $('button', 'fj-clear mg-more'), cnt = $('p', 'fj-note'); more.type = 'button';
    t.append(head([['고객번호'], ['적립', 'n'], ['사용', 'n'], ['구매금액', 'n mg-opt'], ['구매', 'n mg-opt'], ['최근 구매', 'mg-opt'], ['주 구매 매장', 'mg-opt']]), tb);
    const list = () => {
      const f = query.trim().toUpperCase(), rows = v.people.filter((p) => !f || p.id.includes(f)).sort((x, y) => d3.descending(x[sort], y[sort]) || d3.ascending(x.id, y.id));
      tb.replaceChildren(...rows.slice(0, shown).map((p) => { const tr = $('tr');
        tr.append(FJ.td(p.id, 'mg-id'), FJ.td(won(p.earned), 'n'), FJ.td(won(p.used), 'n'), FJ.td(FJ.won(p.net), 'n mg-opt'), FJ.td(p.receipts + '건', 'n mg-opt'), FJ.td(p.last ? FJ.md(p.last) : '반품만', 'm mg-opt'), FJ.td(p.store + (p.stores > 1 ? ` 외 ${p.stores - 1}곳` : ''), 'm mg-opt')); return tr; }));
      if (!rows.length) FJ.rowsMsg(tb, 7, '이 번호로 찾은 고객이 없습니다.');
      cnt.textContent = `고객 ${rows.length.toLocaleString('ko-KR')}명 중 ${Math.min(shown, rows.length).toLocaleString('ko-KR')}명`;
      more.hidden = rows.length <= shown; more.textContent = `${Math.min(50, rows.length - shown)}명 더 보기`;
    };
    q.oninput = () => { query = q.value; shown = STEP; list(); };
    s.onchange = () => { sort = s.value; shown = STEP; list(); };
    more.onclick = () => { shown += 50; list(); };
    b.append(cnt, w, more); list();
    if (keep) { q.focus(); q.setSelectionRange(q.value.length, q.value.length); }
  });
  D.draw();
})();
