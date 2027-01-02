// 기준 달: 맨 위에서 지난달을 고르면 대시보드 전체가 그 달 기준으로 바뀝니다 (주소의 ?m=YYYY-MM, 자료는 서버의 pastMonth.js가 만듦)
(() => {
  const D = window.dash, bar = document.getElementById('filters'); if (!D || !bar) return;
  const $ = (t, c, x) => { const e = document.createElement(t); if (c) e.className = c; if (x != null) e.textContent = x; return e; };
  const KEY = 'fj-past', m = D.asOf, name = (x) => `${x.slice(0, 4)}년 ${+x.slice(5)}월`;
  const keep = (o) => { try { sessionStorage.setItem(KEY, JSON.stringify(o)); } catch { /* 저장을 막아 둔 브라우저 */ } };
  // 달을 바꿀 때 보던 탭과 고른 유통·담당자·매장은 그대로 둡니다
  const go = (to, tab, year) => { const p = D.params(), on = document.querySelector('.fj-tabs .is-on'); keep({ type: p.type, store: p.store, mgr: p.mgr, tab: tab || (on && on.dataset.tab), year }); location.href = location.pathname + (to ? '?m=' + to : ''); };
  const btn = (text, fn) => { const b = $('button', 'fj-past-b', text); b.type = 'button'; b.onclick = fn; return b; };

  const st = $('style');
  st.textContent = `@media(max-width:640px){#filters{display:grid;grid-template-columns:1fr 1fr;gap:8px}#filters>.fj-ctl,#filters .dash-select{min-width:0;width:100%}#filters>button{grid-column:1/-1}#filters>#clear-filters:not([hidden]){grid-column:2}#filters:has(#clear-filters:not([hidden]))>#dx-open{grid-column:1}}
#month-pick.is-past{border-color:var(--c1);box-shadow:inset 0 0 0 1px var(--c1);font-weight:600}
.fj-past{display:flex;flex-wrap:wrap;align-items:center;gap:6px 14px;padding:10px 14px;border:1px solid var(--c1);border-radius:10px;background:var(--color-panel);font-size:14px;word-break:keep-all}
.fj-past>span{flex:1 1 260px}
.fj-past-b{appearance:none;border:1px solid var(--color-border-line);border-radius:8px;background:transparent;color:var(--color-fg);font:inherit;font-size:13px;padding:5px 12px;min-height:32px;cursor:pointer}
.fj-past-b:hover{border-color:var(--color-fg-muted)}.fj-past-b:focus-visible{outline:2px solid var(--color-fg);outline-offset:2px}
.fj-past-y{display:flex;flex-wrap:wrap;align-items:center;gap:6px 12px;font-size:13px;color:var(--color-fg-muted)}
.past-no-mday #member-chart,.past-no-mday [data-draw="member-legend"],.past-no-mday .fj-tablewrap:has(#member-week-table),
.past-no-gday #kpi-man-week,.past-no-gday #kpi-woman-week,.past-no-gday [data-draw="gender-legend"],.past-no-gday #gender-week-chart,.past-no-gday .fj-tablewrap:has(#gender-week-table),
.past-no-gday #gender-item-weeks,.past-no-gday .fj-controls:has(#gsel-select),.past-no-gday .fj-sec-title:has(+.fj-controls #gsel-select),
.past #tab-store-g3,.past .fj-past-gone{display:none!important}`;
  document.head.append(st);

  // ── 고르는 칸 ──
  const lab = $('label', 'fj-ctl'), sel = $('select', 'dash-select'); sel.id = 'month-pick'; sel.setAttribute('aria-label', '기준 달');
  if (m) sel.classList.add('is-past');
  sel.append(new Option(m ? name(m) : '이번 달', m)); lab.append(sel); bar.prepend(lab);
  sel.onchange = () => go(sel.value);
  fetch('/api/months', { cache: 'no-store' }).then((r) => (r.ok ? r.json() : null)).then((d) => {
    if (!d || !d.cur) return;
    if (m && !d.months.includes(m)) return go(''); // 없는 달이거나 이번 달이면 지금 화면으로
    sel.replaceChildren(new Option(`${name(d.cur)} (이번 달)`, ''));
    for (const y of [...new Set(d.months.map((x) => x.slice(0, 4)))]) { const g = $('optgroup'); g.label = y + '년'; d.months.filter((x) => x.startsWith(y)).forEach((x) => g.append(new Option(name(x), x))); sel.append(g); }
    sel.value = m;
    yearLine(d);
  }).catch(() => {});

  // ── 연간: 지난해 1년을 다 보는 길 ──
  function yearLine(d) {
    const at = document.querySelector('#year-summary .fj-sec-title'); if (!at) return;
    const y = (m || d.cur).slice(0, 4), of = (yy) => d.months.filter((x) => x.startsWith(yy))[0], row = $('div', 'fj-past-y');
    const full = of(y), whole = m && full !== m;
    if (whole) { // 한 해가 이미 더 지났으면 그때의 연간 예상 대신 실제 연간으로 보냅니다
      row.append($('span', '', `연간은 한 해를 모아서 봅니다. 지금은 ${name(m)} 기준이라 여기에는 표시하지 않습니다.`), btn(`${y}년 연간 보기 (1–${+full.slice(5)}월)`, () => go(full, 'tab-trend', true)));
      document.querySelectorAll('#tab-trend-g1 .fj-section').forEach((x) => { if (x.id !== 'year-summary') x.classList.add('fj-past-gone'); });
      [...document.getElementById('year-summary').children].forEach((x) => { if (!x.classList.contains('fj-sec-title')) x.classList.add('fj-past-gone'); });
      at.querySelectorAll('.fj-label,.fj-legend').forEach((x) => x.classList.add('fj-past-gone'));
    }
    const p = String(+y - 1); if (!whole && of(p)) row.append(btn(`${p}년 연간 보기`, () => go(of(p), 'tab-trend', true)));
    if (row.childNodes.length) at.append(row);
  }

  // ── 지난번 필터 되살리기 ──
  let back = null; try { back = JSON.parse(sessionStorage.getItem(KEY)); sessionStorage.removeItem(KEY); } catch { /* 저장을 막아 둔 브라우저 */ }
  if (back) {
    D.setParams({ type: back.type || '', store: back.store || '', mgr: back.mgr || '' });
    if (back.tab && document.getElementById(back.tab)) window.fjShowTab(back.tab);
    if (back.year) { const g = document.getElementById('tab-trend-g1'); if (g) { g.open = true; } }
    if (back.store) { // 그 달에 판매가 없던 매장이면 전체로
      let done = false; D.onData(() => { const s = D.data('store_daily'); if (done || s.status !== 'ok') return; done = true; if (!s.data.some((r) => r.store_code === back.store)) setTimeout(() => D.setParams({ store: '' })); });
    }
  }
  if (!m) return;

  // ── 지난달을 보는 동안 ──
  document.body.classList.add('past');
  const box = $('div', 'fj-past'); box.setAttribute('role', 'status');
  box.append($('span', '', `${name(m)} 기준으로 보고 있습니다. 화면의 "이번 달"은 ${name(m)}, "작년"은 ${+m.slice(0, 4) - 1}년입니다.`), btn('이번 달로 돌아가기', () => go('')));
  const top = bar.closest('.fj-top') || bar; top.after(box);
  const tab = document.querySelector('[data-tab="tab-now"]'); if (tab) tab.textContent = `${name(m)} 매출 현황`;
  document.querySelectorAll('#tab-store .fj-gnav button').forEach((b) => { if (b.textContent === '재고 로테이션') b.classList.add('fj-past-gone'); });

  // 다 끝난 달에는 '예상'과 '어제'라는 말을 쓰지 않습니다
  const q = (s) => document.querySelector(s), gone = (...a) => a.forEach((e) => e && e.classList.add('fj-past-gone'));
  const fk = q('#kpi-forecast'); // 마감 예상 자리에는 작년 같은 달 금액을 (순매출과 같은 숫자가 두 번 나오지 않게)
  if (fk) { const v = $('span', 'fj-big', '—'), b = $('b', '', '—'), t = $('span', 'fj-sub', '작년보다 '); v.dataset.draw = 'y-ly_month'; b.dataset.draw = 'y-yoy'; t.append(b); fk.replaceChildren($('span', 'fj-label', `작년 같은 달 (${name(`${+m.slice(0, 4) - 1}${m.slice(4)}`)})`), v, t); }
  const fh = q('#forecast h2'); if (fh) fh.textContent = '월 누적 매출'; gone(q('#forecast .fj-sec-title .fj-label'), q('#forecast > p.fj-sub'));
  const yk = q('#kpi-year .fj-label'); if (yk) yk.lastChild.textContent = '년 연간'; gone(q('#kpi-ytd .fj-sub:last-child'));
  const bh = q('#brief h2'); if (bh) bh.firstChild.textContent = '마지막 날 실적 · ';

  // 날짜별 기록이 없는 달은 주별·하루 비교를 빼고 이유를 한 줄로 알립니다
  const why = (id, what) => { const at = document.querySelector(`#${id} .fj-sec-title`), n = $('span', 'fj-label', `이 달은 한 달 합계만 남아 있어 ${what}를 볼 수 없습니다. 자료 올리기의 "지난달 자료 채우기"에 이 달 판매 엑셀을 올리면 나옵니다.`); n.hidden = true; if (at) at.append(n); return n; };
  const N = { member_daily: ['past-no-mday', why('members-section', '주별 회원 비교')], gender_item_daily: ['past-no-gday', why('gender-section', '주별 남녀 비교')] };
  D.onData(() => {
    for (const [id, [cls, note]] of Object.entries(N)) { const d = D.data(id), on = d.status === 'ok' && d.data.length > 0 && d.data[0].est === '1'; document.body.classList.toggle(cls, on); note.hidden = !on; }
  });
})();
