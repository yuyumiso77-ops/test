// FJ 매출 현황 대시보드 서버: public/ 폴더를 서비스합니다.
// 처음 접속하면 비밀번호 화면이 나오고, 맞는 비밀번호를 넣어야 대시보드와 데이터가 열립니다.
// 비밀번호는 DASHBOARD_PASSWORD 환경 변수로 바꿀 수 있습니다 (없으면 기본값 사용).
// /upload 화면이나 POST /api/upload로 판매정보현황 엑셀을 올리면 합계 CSV를 새로 만들어 대시보드가 바뀝니다.
//   - 합계 파일은 DATA_DIR(없으면 Railway Volume 경로 RAILWAY_VOLUME_MOUNT_PATH)에 저장합니다.
//   - 자동 전송용으로 UPLOAD_KEY 환경 변수를 넣으면, X-Upload-Key 헤더에 그 값을 보낸 요청은 로그인 없이 올릴 수 있습니다.
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const zlib = require('zlib');
const { aggregate, TYPES, MILE_HEAD, MILE_CUST_HEAD, MILE_ALERT_HEAD } = require('./aggregate');

// 정적 파일 gzip 압축 캐시 (CSV·JSON 등 텍스트 전송량을 크게 줄임)
const COMPRESSIBLE = new Set(['.csv', '.json', '.js', '.css', '.svg', '.html', '.txt', '.webmanifest', '.map']);
const gzCache = new Map(); // file → { len, buf }  (원본 길이가 바뀌면 재압축)
function maybeGzip(file, body, acceptEnc) {
  if (!/\bgzip\b/.test(acceptEnc || '') || !COMPRESSIBLE.has(path.extname(file).toLowerCase())) return null;
  if (body.length < 1024) return null; // 작은 파일은 압축 이득 없음
  const hit = gzCache.get(file);
  if (hit && hit.len === body.length) return hit.buf;
  const buf = zlib.gzipSync(body, { level: 6 });
  gzCache.set(file, { len: body.length, buf });
  return buf;
}
const ExcelJS = require('exceljs');
const { parseCompetitors, HEAD: COMP_HEAD } = require('./competitors');
const SR = require('./storeReport');
const ML = require('./mileageLight');
const FB = require('./feedback');
const DS = require('./dailySummary');
const WH = require('./warehouse');
const MST = require('./master');
const EV = require('./evals');

// 매장 링크 접속(열람) 현황: /s/<매장코드> 열람 때마다 기록. dataDir/visits.json에 매장별 {last, days:{YYYY-MM-DD:n}} (최근 21일)
let visits = null; // 지연 로딩: dataDir가 아래에서 정의되므로 모듈 로드 시 읽지 않음
let visitsDirty = false, visitsTimer = null;
function ensureVisits() { if (!visits) { try { visits = JSON.parse(fs.readFileSync(path.join(dataDir, 'visits.json'), 'utf8')) || {}; } catch { visits = {}; } } return visits; }
const kstDay = () => new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10);
function recordVisit(code) {
  const V = ensureVisits();
  const d = kstDay(), v = V[code] || (V[code] = { last: '', days: {} });
  v.last = new Date().toISOString(); v.days[d] = (v.days[d] || 0) + 1;
  const cut = new Date(Date.now() - 21 * 864e5).toISOString().slice(0, 10);
  for (const k of Object.keys(v.days)) if (k < cut) delete v.days[k];
  visitsDirty = true; if (!visitsTimer) visitsTimer = setTimeout(flushVisits, 5000);
}
function flushVisits() {
  visitsTimer = null; if (!visitsDirty) return; visitsDirty = false;
  try { fs.mkdirSync(dataDir, { recursive: true }); const t = path.join(dataDir, '.visits-' + Date.now() + '.json'); fs.writeFileSync(t, JSON.stringify(visits)); fs.renameSync(t, path.join(dataDir, 'visits.json')); } catch (e) { console.error('접속 기록 저장 실패:', e.message); }
}
process.on('SIGTERM', flushVisits); process.on('SIGINT', () => { flushVisits(); process.exit(0); });

// 상품 평가(매장 조사): evals.json을 캐시 — 품번별 요약을 /api/evals로 내려 대시보드 사진 hover에 씀
let evCache = { mtime: -1, map: {}, asof: '' };
function loadEvals() {
  const p = path.join(dataDir, 'evals.json');
  let st; try { st = fs.statSync(p); } catch { evCache = { mtime: -1, map: {}, asof: '' }; return evCache; }
  if (evCache.mtime === st.mtimeMs) return evCache;
  try { const j = JSON.parse(fs.readFileSync(p, 'utf8')); evCache = { mtime: st.mtimeMs, map: j.map || {}, asof: j.asof || '' }; } catch (e) { console.error('상품 평가 읽기 실패:', e.message); evCache = { mtime: st.mtimeMs, map: {}, asof: '' }; }
  return evCache;
}

// 물류 재고: warehouse.csv를 메모리에 캐시(파일 수정 시각 기준)해 검색에 사용
let whCache = { mtime: -1, rows: [], asof: '', idx: new Map() };
function loadWarehouse() {
  const p = path.join(dataDir, 'warehouse.csv');
  let st; try { st = fs.statSync(p); } catch { whCache = { mtime: -1, rows: [], asof: '', idx: new Map() }; return whCache; }
  if (whCache.mtime === st.mtimeMs) return whCache;
  try { const { rows, asof } = WH.parseCsv(fs.readFileSync(p, 'utf8')); whCache = { mtime: st.mtimeMs, rows, asof, idx: WH.articleIndex(rows) }; } catch (e) { console.error('창고 재고 읽기 실패:', e.message); whCache = { mtime: st.mtimeMs, rows: [], asof: '', idx: new Map() }; }
  return whCache;
}
const hasWarehouse = () => { try { return fs.statSync(path.join(dataDir, 'warehouse.csv')).size > 0; } catch { return false; } };

// 상품 마스터(시즌 발주): master.csv를 캐시 — PLC/Style 인덱스로 창고 재고에 한글명·판매가를 붙임
let mstCache = { mtime: -1, rows: [], idx: { byPlc: new Map(), byStyle: new Map() } };
function loadMaster() {
  const p = path.join(dataDir, 'master.csv');
  let st; try { st = fs.statSync(p); } catch { mstCache = { mtime: -1, rows: [], idx: { byPlc: new Map(), byStyle: new Map() } }; return mstCache; }
  if (mstCache.mtime === st.mtimeMs) return mstCache;
  try { const rows = MST.parseCsv(fs.readFileSync(p, 'utf8')); mstCache = { mtime: st.mtimeMs, rows, idx: MST.index(rows) }; } catch (e) { console.error('상품 마스터 읽기 실패:', e.message); mstCache = { mtime: st.mtimeMs, rows: [], idx: { byPlc: new Map(), byStyle: new Map() } }; }
  return mstCache;
}

// 매장별 재고실사용: store_stock.csv를 매장코드별로 묶어 캐시(mtime). 로케이션·실사수량은 시트에서 빈칸으로 둠
let stockCache = { mtime: -1, byStore: null, asof: '' };
function loadStoreStock(code) {
  const p = currentFile('store_stock.csv');
  if (!p) return { rows: [], asof: '' };
  let st; try { st = fs.statSync(p); } catch { return { rows: [], asof: '' }; }
  if (st.mtimeMs !== stockCache.mtime || !stockCache.byStore) {
    const byStore = new Map();
    try {
      const t = parseCsv(fs.readFileSync(p, 'utf8')), ix = (h) => t.head.indexOf(h);
      const sc = ix('store_code'), pc = ix('product_code'), nm = ix('name'), sk = ix('stock');
      for (const r of t.rows) { const c = r[sc]; if (!c) continue; let a = byStore.get(c); if (!a) byStore.set(c, (a = [])); a.push({ product_code: r[pc], name: r[nm], stock: r[sk] }); }
    } catch (e) { console.error('매장 재고 읽기 실패:', e.message); }
    stockCache = { mtime: st.mtimeMs, byStore, asof: new Date(st.mtimeMs).toISOString().slice(0, 10) };
  }
  return { rows: stockCache.byStore.get(code) || [], asof: stockCache.asof };
}
const hasStoreStock = (code) => loadStoreStock(code).rows.length > 0;

const root = path.join(__dirname, 'public');
const port = Number(process.env.PORT) || 3000;
const password = process.env.DASHBOARD_PASSWORD || '2428'; // 비상용(계정 미설정 시 admin 비번)
const uploadKey = process.env.UPLOAD_KEY || '';
const volumeDir = process.env.DATA_DIR || process.env.RAILWAY_VOLUME_MOUNT_PATH || '';
const dataDir = volumeDir || path.join(__dirname, 'uploaded'); // Volume이 없으면 재배포 때 지워지는 임시 폴더

// ── 사용자 계정 (아이디 + 비밀번호) ──
// 우선순위: FJ_ACCOUNTS 환경변수 → dataDir/accounts.json → (둘 다 없으면) 비상용 단일 비번(admin)
// 비밀번호는 저장소(git)에 올리지 않습니다. 환경변수(Railway)나 Volume의 accounts.json에만 둡니다.
function parseAccountsText(s) { // "아이디:비번" 을 줄바꿈/콤마/세미콜론으로 구분
  const map = new Map();
  String(s || '').split(/[\n,;]+/).forEach((line) => {
    const t = line.trim(); if (!t || t.startsWith('#')) return;
    const i = t.indexOf(':'); if (i < 0) return;
    const id = t.slice(0, i).trim(), pw = t.slice(i + 1).trim();
    if (id && pw) map.set(id, pw);
  });
  return map;
}
function loadAccounts() {
  if (process.env.FJ_ACCOUNTS) { const m = parseAccountsText(process.env.FJ_ACCOUNTS); if (m.size) return m; }
  try {
    const j = JSON.parse(fs.readFileSync(path.join(dataDir, 'accounts.json'), 'utf8'));
    const m = new Map();
    if (Array.isArray(j)) j.forEach((o) => { if (o && o.id) m.set(String(o.id), String(o.pw)); });
    else Object.entries(j).forEach(([k, v]) => m.set(String(k), String(v)));
    if (m.size) return m;
  } catch {}
  return new Map();
}
let accounts = loadAccounts();
try { console.log(`로그인 계정 ${accounts.size}개 로드${accounts.size ? '' : ' (없음 → 비상용 admin)'}`); } catch {}
// 쿠키 서명 키: FJ_AUTH_SECRET 있으면 사용, 없으면 계정+비상비번으로 안정적으로 유도(계정 바뀌면 재로그인)
const authSecret = process.env.FJ_AUTH_SECRET
  || crypto.createHash('sha256').update('fj-auth:' + [...accounts.entries()].map(([k, v]) => k + ':' + v).join('|') + ':' + password).digest('hex');
function sigFor(id) { return crypto.createHmac('sha256', authSecret).update('uid:' + id).digest('hex'); }
function makeCookieVal(id) { return Buffer.from(String(id)).toString('base64url') + '.' + sigFor(id); }
function checkCredentials(id, pw) {
  if (accounts.size === 0) return id === 'admin' && same(pw, password); // 비상용
  return accounts.has(id) && same(pw, accounts.get(id));
}
const MAX_UPLOAD = 60 * 1024 * 1024;
let uploading = false;
const COOKIE = 'fj_auth';
const MAX_AGE = 60 * 60 * 24 * 30; // 30일 동안 로그인 유지

const types = {
  '.html': 'text/html; charset=utf-8',
  '.csv': 'text/csv; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
};

// 같은 주소에서 비밀번호를 계속 틀리면 잠시 막습니다 (10분에 10번).
const failures = new Map();
const WINDOW = 10 * 60 * 1000, LIMIT = 10;
function clientIp(req) {
  return (req.headers['x-forwarded-for'] || '').split(',')[0].trim() || req.socket.remoteAddress || '';
}
function blocked(ip) {
  const f = failures.get(ip);
  if (!f) return false;
  if (Date.now() - f.since > WINDOW) { failures.delete(ip); return false; }
  return f.count >= LIMIT;
}
function recordFailure(ip) {
  const f = failures.get(ip);
  if (!f || Date.now() - f.since > WINDOW) failures.set(ip, { count: 1, since: Date.now() });
  else f.count += 1;
}

function same(a, b) {
  const x = Buffer.from(String(a)), y = Buffer.from(String(b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}
function userFromCookie(req) {
  const m = (req.headers.cookie || '').match(new RegExp(`(?:^|;\\s*)${COOKIE}=([^;]+)`));
  if (!m) return null;
  const parts = decodeURIComponent(m[1]).split('.');
  if (parts.length !== 2) return null;
  let id; try { id = Buffer.from(parts[0], 'base64url').toString('utf8'); } catch { return null; }
  if (!id || !same(parts[1], sigFor(id))) return null;
  if (accounts.has(id)) return id;
  if (accounts.size === 0 && id === 'admin') return id; // 비상용
  return null;
}
function loggedIn(req) { return !!userFromCookie(req); }
function isHttps(req) {
  return (req.headers['x-forwarded-proto'] || '').split(',')[0].trim() === 'https';
}

function loginPage(message) {
  const msg = message ? `<p class="msg" role="alert">${message}</p>` : '';
  return `<!doctype html>
<html lang="ko">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover"><link rel="icon" href="/favicon.ico" sizes="any"><link rel="icon" type="image/png" sizes="32x32" href="/favicon-32.png"><link rel="apple-touch-icon" href="/apple-touch-icon.png"><link rel="manifest" href="/manifest.webmanifest"><meta name="theme-color" content="#ffffff"><meta name="apple-mobile-web-app-capable" content="yes"><meta name="mobile-web-app-capable" content="yes"><meta name="apple-mobile-web-app-title" content="FJ 매출">
<title>FJ Sales team</title>
<link rel="stylesheet" href="https://cdn.jsdelivr.net/gh/orioncactus/pretendard@v1.3.9/dist/web/static/pretendard.min.css">
<style>
:root { --bg: #f6f7f9; --panel: #ffffff; --fg: #17191c; --muted: #646b75; --line: #e3e6ea; --accent: #2f5fd0; --bad: #c8372d; color-scheme: light; }
@media (prefers-color-scheme: dark) { :root { --bg: #111317; --panel: #1a1d22; --fg: #eceef1; --muted: #9aa1ab; --line: #2b2f36; --accent: #6f97ff; --bad: #ff6b5e; color-scheme: dark; } }
* { box-sizing: border-box; }
html, body { margin: 0; height: 100%; }
body { background: #0c0e12; color: #eceef1; font-family: "Pretendard", "Apple SD Gothic Neo", "Malgun Gothic", system-ui, sans-serif; position: relative; min-height: 100%; overflow: hidden; }
.bg { position: fixed; inset: 0; display: flex; z-index: 0; }
.bg img { flex: 1; min-width: 0; height: 100%; object-fit: cover; filter: brightness(0.62) saturate(0.95); }
.bg::after { content: ""; position: absolute; inset: 0; background: radial-gradient(120% 90% at 50% 38%, rgba(10,12,16,0.35) 0%, rgba(10,12,16,0.72) 62%, rgba(8,10,14,0.9) 100%); }
.wrap { position: relative; z-index: 1; min-height: 100vh; min-height: 100dvh; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 22px; padding: 24px max(16px, env(safe-area-inset-left, 0px)) calc(24px + env(safe-area-inset-bottom, 0px)); box-sizing: border-box; }
.fjlogo { width: 76px; height: auto; filter: drop-shadow(0 2px 14px rgba(0,0,0,0.55)); }
form { width: 100%; max-width: 348px; background: rgba(22,25,30,0.72); -webkit-backdrop-filter: blur(16px); backdrop-filter: blur(16px); border: 1px solid rgba(255,255,255,0.14); border-radius: 16px; padding: 28px 24px; display: flex; flex-direction: column; gap: 14px; box-shadow: 0 18px 50px rgba(0,0,0,0.5); }
h1 { margin: 0; font-size: 22px; font-weight: 700; letter-spacing: 0.01em; color: #fff; }
p { margin: 0; color: #bcc2cc; font-size: 14px; line-height: 1.45; }
label { display: flex; flex-direction: column; gap: 6px; font-size: 13px; color: #aab0ba; }
input { font: inherit; font-size: 18px; letter-spacing: 0.1em; color: #fff; background: rgba(255,255,255,0.08); border: 1px solid rgba(255,255,255,0.18); border-radius: 8px; padding: 10px 12px; }
input::placeholder { color: rgba(255,255,255,0.4); }
input:focus-visible, button:focus-visible { outline: 2px solid #6f97ff; outline-offset: 2px; }
button { font: inherit; font-size: 15px; font-weight: 600; color: #fff; background: #3f6fe0; border: 0; border-radius: 8px; padding: 12px; cursor: pointer; margin-top: 4px; }
button:hover { background: #4b7af0; }
.msg { color: #ff6b5e; }
</style>
</head>
<body>
<div class="bg" aria-hidden="true">
  <img src="/login-bg1.jpg" alt="">
  <img src="/login-bg2.jpg" alt="">
</div>
<main class="wrap">
<img class="fjlogo" src="/fj-logo-white.png" alt="FJ">
<form method="post" action="/login">
  <h1>FJ Sales team</h1>
  <p>팀원 전용 페이지입니다. 아이디와 비밀번호를 입력해 주세요.</p>
  ${msg}
  <label for="userid">아이디
    <input id="userid" name="id" type="text" autocomplete="username" autocapitalize="off" autocorrect="off" autofocus required>
  </label>
  <label for="password">비밀번호
    <input id="password" name="password" type="password" inputmode="numeric" autocomplete="current-password" required>
  </label>
  <button type="submit">들어가기</button>
</form>
</main>
</body>
</html>`;
}

function send(res, status, body, headers = {}) {
  res.writeHead(status, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', ...headers });
  res.end(body);
}

function handleLogin(req, res) {
  const ip = clientIp(req);
  if (blocked(ip)) return send(res, 429, loginPage('비밀번호를 여러 번 틀렸습니다. 10분 뒤에 다시 시도해 주세요.'));
  let body = '';
  req.on('data', (chunk) => {
    body += chunk;
    if (body.length > 2048) req.destroy();
  });
  req.on('end', () => {
    const q = new URLSearchParams(body);
    const id = (q.get('id') || '').trim(), given = q.get('password') || '';
    if (!checkCredentials(id, given)) {
      recordFailure(ip);
      return send(res, 401, loginPage('아이디 또는 비밀번호가 맞지 않습니다. 다시 입력해 주세요.'));
    }
    failures.delete(ip);
    const cookie = `${COOKIE}=${makeCookieVal(id)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${MAX_AGE}${isHttps(req) ? '; Secure' : ''}`;
    res.writeHead(303, { 'Set-Cookie': cookie, Location: '/', 'Cache-Control': 'no-store' });
    res.end();
  });
}

function json(res, status, obj) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(obj));
}

function readMeta() {
  try { return JSON.parse(fs.readFileSync(path.join(dataDir, 'meta.json'), 'utf8')); } catch { return null; }
}

// CSV 읽기/쓰기 (따옴표 처리 포함)
function parseCsv(text) {
  const rows = []; let row = [], cell = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += c; }
    else if (c === '"') q = true;
    else if (c === ',') { row.push(cell); cell = ''; }
    else if (c === '\n') { row.push(cell); rows.push(row); row = []; cell = ''; }
    else if (c !== '\r') cell += c;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  const [head, ...body] = rows, out = body.filter((r) => r.length === head.length);
  (head || []).forEach((h, i) => { if (h === 'qty' || h === 'return_qty') for (const r of out) if (Math.abs(r[i]) > 1e5) r[i] = String(realQty(+r[i])); });
  return { head, rows: out };
}
// 판매 엑셀의 수량 칸에 상품 번호가 들어간 줄 바로잡기: 2025-12-31 +1,989,291개, 2026-01-02 −1,989,292개(0원). 그래도 말이 안 되면 0. public/index.html의 realQty와 같아야 함
function realQty(v) { const x = v > 0 ? v - 1989291 : v + 1989292; return Math.abs(x) > 1e4 ? 0 : x; }
function toCsv(head, rows) {
  const esc = (v) => (/[",\n]/.test(v) ? `"${String(v).replace(/"/g, '""')}"` : v);
  return [head.join(','), ...rows.map((r) => r.map(esc).join(','))].join('\n') + '\n';
}
// 매장 리포트용: 자료 파일을 읽어 {head, rows}로 (managers.csv는 저장 공간에만 있음)
function loadCsv(name) {
  const ly = servedTable(name); if (ly) return ly.table;
  const p = name === 'managers.csv' ? path.join(dataDir, name) : currentFile(name);
  return p && fs.existsSync(p) ? parseCsv(fs.readFileSync(p, 'utf8')) : null;
}
// 매장 링크의 마일리지 신호등 (자료 파일이 바뀔 때만 다시 계산). 실패해도 매장 페이지는 열립니다.
const ML_NONE = { cur: '', months: [], by: new Map() };
let mlCache = { key: '', data: ML_NONE };
function mileLights() {
  const key = ML.FILES.map((n) => { const f = currentFile(n); return f ? fs.statSync(f).mtimeMs : '-'; }).join('|');
  if (key !== mlCache.key) { let data = ML_NONE; try { data = ML.lights(loadCsv); } catch (e) { console.error('마일리지 신호등 계산 실패:', e.message); } mlCache = { key, data }; }
  return mlCache.data;
}
// 한 매장의 신호등: now 이번 달, by 달마다, months 자료가 있는 달. 마일리지 기록이 없는 매장은 null
function storeMile(code) { const d = mileLights(), by = d.by.get(code); return by ? { cur: d.cur, now: by.get(d.cur), by, months: d.months } : null; }
// 매장별 2027 월 목표 (고정 자료). dataDir 우선, 없으면 저장소 기본. mtime 캐시.
let tgtCache = { mtime: -1, map: null };
function loadTargets(code) {
  const p = currentFile('store_month_target.csv');
  if (!p) return null;
  let st; try { st = fs.statSync(p); } catch { return null; }
  if (st.mtimeMs !== tgtCache.mtime || !tgtCache.map) {
    const map = new Map();
    try {
      const t = parseCsv(fs.readFileSync(p, 'utf8')), ix = (h) => t.head.indexOf(h);
      const mi = []; for (let i = 1; i <= 12; i++) mi.push(ix('m' + String(i).padStart(2, '0')));
      const ai = ix('annual'), sci = ix('store_code') < 0 ? 0 : ix('store_code'), yi = ix('year');
      for (const r of t.rows) { const c = r[sci]; if (!c) continue; map.set(c, { m: mi.map((i) => +r[i] || 0), annual: +r[ai] || 0 }); if (yi >= 0 && !map.year) map.year = +r[yi] || null; }
    } catch (e) { console.error('매장 목표 읽기 실패:', e.message); }
    tgtCache = { mtime: st.mtimeMs, map };
  }
  return code ? (tgtCache.map.get(code) || null) : tgtCache.map;
}
// 지금 쓰는 자료 파일 (올린 것이 있으면 그것, 없으면 저장소 기본 자료)
function currentFile(name) {
  const up = path.join(dataDir, name);
  if (fs.existsSync(up)) return up;
  const base = path.join(root, 'data', name);
  return fs.existsSync(base) ? base : null;
}
// 해가 바뀌면 지난해 기록(hist_store_daily, month_*)을 전년 자료(ly_*)에 이어 붙여 읽습니다. 파일은 고치지 않습니다.
// 이어 붙일 것이 없으면(올해 안) null → 원래 파일을 그대로 씁니다.
const LY_PAIR = { 'ly_store_daily.csv': 'hist_store_daily.csv', 'ly_month_item.csv': 'month_item.csv', 'ly_month_member.csv': 'month_member.csv', 'ly_month_saletype.csv': 'month_saletype.csv' };
const lyCache = new Map();
function curYear() {
  const f = currentFile('store_daily.csv'); if (!f) return '';
  const fd = fs.openSync(f, 'r'), b = Buffer.alloc(2048); let n = 0;
  try { n = fs.readSync(fd, b, 0, 2048, 0); } finally { fs.closeSync(fd); }
  const m = b.toString('utf8', 0, n).match(/\n(\d{4})-\d{2}-\d{2},/); return m ? m[1] : '';
}
function mergedLy(name) {
  if (!Object.hasOwn(LY_PAIR, name)) return null;
  const lf = currentFile(name), pf = currentFile(LY_PAIR[name]), year = curYear();
  if (!lf || !pf || !year) return null;
  const key = [year, lf, fs.statSync(lf).mtimeMs, pf, fs.statSync(pf).mtimeMs].join('|'), c = lyCache.get(name);
  if (c && c.key === key) return c.val;
  const past = parseCsv(fs.readFileSync(pf, 'utf8')), older = past.rows.filter((r) => r[0].slice(0, 4) < year);
  let val = null;
  if (older.length) {
    const ly = parseCsv(fs.readFileSync(lf, 'utf8')), have = new Set(ly.rows.map((r) => r[0].slice(0, 7))), order = ly.head.map((h) => past.head.indexOf(h));
    const add = older.filter((r) => !have.has(r[0].slice(0, 7))).map((r) => order.map((i) => (i >= 0 ? r[i] : '')));
    if (add.length) { const rows = ly.rows.concat(add), text = toCsv(ly.head, rows); val = { table: { head: ly.head, rows }, text, gz: zlib.gzipSync(text) }; }
  }
  lyCache.set(name, { key, val });
  return val;
}
// 2026년 5월까지의 ERP 자료는 골프화·장갑·양말의 라인·아이템이 임시 이름으로 들어 있어, 지금 이름으로 맞춰 읽습니다 (2026년 1월 엑셀로 금액까지 같은 것을 확인).
const ERP_NAME = { 'S(임시)': ['Shoes', { 'I(이관)': 'Spikeless/Boa', 'E(임시)': 'Spike/Lace', 'L(임시)': 'Spikeless/Lace' }], Glove: ['Glove', { 'G(임시)': 'Glove' }], Socks: ['Socks', { 'H(임시)': 'Socks' }] };
function fixNames(t) {
  const li = t.head.indexOf('line'), ii = t.head.indexOf('item');
  return { head: t.head, rows: t.rows.map((r) => { const x = ERP_NAME[r[li]]; if (!x) return r; const o = r.slice(); o[li] = x[0]; o[ii] = x[1][r[ii]] || r[ii]; return o; }) };
}
// 작년 같은 달의 아이템별 자료 (ly_gender_item_daily). 차례대로: 작년 파일 → 지난 엑셀로 채운 기록 → 월 합계에서 추정.
// 추정 = 매장별 월 합계 × (작년 같은 날짜까지 매출 ÷ 그 달 매출). 추정한 줄은 est = 1이고, 날짜는 모두 비교 마지막 날입니다.
function lyItems(asOf) { // asOf: 지난달 다시 보기에서 그 달의 마지막 판매일. 없으면 지금 자료의 마지막 판매일
  let last = asOf || '';
  if (!last) {
    const sf = currentFile('store_daily.csv'); if (!sf) return null;
    const sd = parseCsv(fs.readFileSync(sf, 'utf8')), di = sd.head.indexOf('date');
    for (const r of sd.rows) if (r[di] > last) last = r[di];
  }
  if (!last) return null;
  const cut = (+last.slice(0, 4) - 1) + last.slice(4), lyM = cut.slice(0, 7);
  for (const n of ['ly_gender_item_daily.csv', 'hist_gender_item_daily.csv']) {
    const f = currentFile(n), t = f && parseCsv(fs.readFileSync(f, 'utf8')), rows = t ? t.rows.filter((r) => r[0].slice(0, 7) === lyM) : [];
    if (rows.length) return fixNames({ head: t.head, rows });
  }
  const mi = loadCsv('ly_month_item.csv'), ly = loadCsv('ly_store_daily.csv'); if (!mi || !ly) return null;
  const ld = ly.head.indexOf('date'), lc = ly.head.indexOf('store_code'), ln = ly.head.indexOf('net'), full = new Map(), part = new Map();
  for (const r of ly.rows) if (r[ld].slice(0, 7) === lyM) { full.set(r[lc], (full.get(r[lc]) || 0) + +r[ln]); if (r[ld] <= cut) part.set(r[lc], (part.get(r[lc]) || 0) + +r[ln]); }
  const ix = (h) => mi.head.indexOf(h), c = ['month', 'store_code', 'gender', 'item', 'line', 'net', 'qty'].map(ix), rows = [];
  // 한 달이 다 끝났으면 월 합계 그대로라 추정이 아닙니다
  const whole = ly.rows.every((r) => r[ld].slice(0, 7) !== lyM || r[ld] <= cut);
  for (const r of mi.rows) {
    if (r[c[0]] !== lyM) continue;
    const a = full.get(r[c[1]]) || 0, k = a > 0 ? (part.get(r[c[1]]) || 0) / a : 0;
    if (k) rows.push([cut, r[c[1]], r[c[2]], r[c[3]], r[c[4]], String(Math.round(+r[c[5]] * k)), String(Math.round(+r[c[6]] * k * 10) / 10), whole ? '' : '1']);
  }
  return { head: ['date', 'store_code', 'gender', 'item', 'line', 'net', 'qty', 'est'], rows };
}
// 읽을 때 손보는 자료 (파일은 고치지 않음). 손볼 것이 없는 이름은 null → 파일을 그대로 씁니다.
const servedCache = new Map();
function servedTable(name) {
  if (!['month_item.csv', 'ly_month_item.csv', 'ly_gender_item_daily.csv'].includes(name)) return mergedLy(name);
  const key = ['store_daily', 'ly_store_daily', 'hist_store_daily', 'month_item', 'ly_month_item', 'ly_gender_item_daily', 'hist_gender_item_daily']
    .map((n) => { const f = currentFile(n + '.csv'); return f ? f + fs.statSync(f).mtimeMs : '-'; }).join('|'), c = servedCache.get(name);
  if (c && c.key === key) return c.val;
  let table = null;
  if (name === 'ly_gender_item_daily.csv') table = lyItems();
  else { const m = mergedLy(name), f = currentFile(name); table = m ? m.table : f ? parseCsv(fs.readFileSync(f, 'utf8')) : null; if (table) table = fixNames(table); }
  const text = table && toCsv(table.head, table.rows), val = table && { table, text, gz: zlib.gzipSync(text) };
  servedCache.set(name, { key, val });
  return val;
}
// 지난달 다시 보기 (?m=YYYY-MM)
const PAST_SRC = ['store_daily', 'hist_store_daily', 'ly_store_daily', 'month_item', 'ly_month_item', 'month_member', 'ly_month_member', 'month_saletype', 'ly_month_saletype', 'month_product', 'month_product_store',
  'cat_month', 'cat_product', 'hist_sku_week', 'products', 'hist_gender_item_daily', 'ly_gender_item_daily', 'hist_member_daily', 'month_hour', 'competitors', 'store_stock', 'rt_moves', 'rt_sales'];
const PM = require('./pastMonth')({
  load: (name) => loadCsv(name), sku: () => skuData().byStore, lyItems, fixNames,
  stamp: () => PAST_SRC.map((n) => { const f = currentFile(n + '.csv'); return f ? f + fs.statSync(f).mtimeMs : '-'; }).join('|'),
});
const pastText = new Map(); // 표 → 보낼 글 (표가 버려지면 함께 바뀜)
function pastServed(name, m) {
  const t = PM.table(name, m); if (!t) return null;
  const k = name + m, c = pastText.get(k); if (c && c.t === t) return c;
  const text = toCsv(t.head, t.rows), val = { t, text, gz: zlib.gzipSync(text) };
  pastText.delete(k); pastText.set(k, val); while (pastText.size > 60) pastText.delete(pastText.keys().next().value);
  return val;
}
// 회원(날짜별)과 시간대(한 달 합계)도 지난달 다시 보기용으로 남겨 둡니다. 같은 달은 바꾸고, 올해와 작년만 둡니다.
const MEM_DAY_HEAD = ['date', 'store_code', 'member_net', 'nonmember_net', 'member_sales', 'nonmember_sales', 'member_receipts', 'nonmember_receipts', 'new_members', 'new_member_net'];
const MONTH_HOUR_HEAD = ['month', 'store_code', 'hour', 'net', 'receipts'];
function keepMonths(dir, name, head, rows, latest) {
  const f = currentFile(name), old = f ? parseCsv(fs.readFileSync(f, 'utf8')).rows : [], months = new Set(rows.map((r) => r[0].slice(0, 7))), from = String(+latest.slice(0, 4) - 1);
  if (months.size) fs.writeFileSync(path.join(dir, name), toCsv(head, old.filter((r) => !months.has(r[0].slice(0, 7))).concat(rows).filter((r) => r[0].slice(0, 4) >= from)));
}
const memRows = (t, test) => { const o = MEM_DAY_HEAD.map((h) => t.head.indexOf(h)); return t.rows.filter((r) => test(r[o[0]])).map((r) => o.map((i) => r[i])); };
const hourRows = (t, month) => { const o = MONTH_HOUR_HEAD.slice(1).map((h) => t.head.indexOf(h)); return t.rows.map((r) => [month, ...o.map((i) => r[i])]); };
// 날짜·매장·아이템별 자료를 내년 비교용으로 남겨 둡니다. 같은 달은 바꾸고, 올해와 작년만 둡니다.
const GID_HEAD = ['date', 'store_code', 'gender', 'item', 'line', 'net', 'qty'];
function keepItems(dir, src, latest) {
  const f = currentFile('hist_gender_item_daily.csv'), old = f ? parseCsv(fs.readFileSync(f, 'utf8')) : { rows: [] };
  const o = GID_HEAD.map((h) => src.head.indexOf(h)), months = new Set(src.rows.map((r) => r[o[0]].slice(0, 7))), from = String(+latest.slice(0, 4) - 1);
  const rows = old.rows.filter((r) => !months.has(r[0].slice(0, 7))).concat(src.rows.map((r) => o.map((i) => r[i]))).filter((r) => r[0].slice(0, 4) >= from);
  fs.writeFileSync(path.join(dir, 'hist_gender_item_daily.csv'), toCsv(GID_HEAD, rows));
}
// 이번 달 자료(srcName)를 한 달 합계로 바꿔 월별 기록(destName)에 붙입니다. 같은 달 줄이 있으면 바꿉니다.
function appendMonthly(stage, srcName, destName, month, toRows) {
  const src = currentFile(srcName);
  if (!src) return;
  const add = toRows(parseCsv(fs.readFileSync(src, 'utf8')));
  const destFile = currentFile(destName);
  const dest = destFile ? parseCsv(fs.readFileSync(destFile, 'utf8')) : { head: add.head, rows: [] };
  const order = dest.head.map((h) => add.head.indexOf(h));
  const keep = dest.rows.filter((r) => r[0] !== month);
  fs.writeFileSync(path.join(stage, destName), toCsv(dest.head, keep.concat(add.rows.map((r) => order.map((i) => (i >= 0 ? r[i] : ''))))));
}
// 마일리지 월별 기록: 매장 합계(month_mileage), 고객번호별(month_mileage_customer), 점검 목록(month_mileage_alerts)
const MONTH_MILE_HEAD = ['month', 'store_code', 'type', 'earned', 'used', 'event_earned', 'use_receipts', 'use_sales', 'net', 'member_receipts', 'member_sales'];
const MONTH_MILE_CUST_HEAD = MILE_CUST_HEAD, MONTH_MILE_ALERT_HEAD = ['month', ...MILE_ALERT_HEAD];
// read(파일 이름) → {head, rows} | null. 월별 기록에 넣을 줄을 만듭니다.
function monthlyMileage(read) {
  const by = new Map(), at = MONTH_MILE_HEAD;
  const add = (t, cols, make) => {
    if (!t) return;
    const ix = (h) => t.head.indexOf(h);
    for (const r of t.rows) {
      const k = r[ix('date')].slice(0, 7) + '\u0001' + r[ix('store_code')];
      if (make && !by.has(k)) by.set(k, at.slice(3).map(() => 0));
      const o = by.get(k); if (o) cols.forEach((c) => { o[at.indexOf(c) - 3] += Number(r[ix(c)]) || 0; });
    }
  };
  add(read('mileage_daily.csv'), at.slice(3, 8), true);
  add(read('store_daily.csv'), ['net'], false);
  add(read('member_daily.csv'), ['member_receipts', 'member_sales'], false);
  const total = [...by].map(([k, o]) => { const [m, code] = k.split('\u0001'); return [m, code, TYPES[code.charAt(0)] || '기타', ...o.map(String)]; });
  const months = [...new Set(total.map((r) => r[0]))].sort();
  const c = read('mileage_customer.csv'), al = read('mileage_alerts.csv');
  const pickCols = (t, head, month) => t.rows.map((r) => head.map((h) => { const i = t.head.indexOf(h); return h === 'month' ? (i >= 0 ? r[i] : month(r)) : i >= 0 ? r[i] : ''; }));
  return {
    total,
    cust: c ? pickCols(c, MONTH_MILE_CUST_HEAD, () => months[0] || '') : [], // 예전 형식에는 month 열이 없음 (한 달짜리)
    alerts: al ? pickCols(al, MONTH_MILE_ALERT_HEAD, (r) => r[al.head.indexOf('date')].slice(0, 7)) : [],
  };
}
// 고객번호가 있는 기록은 자료 기준 올해와 작년 것만 남깁니다.
function writeMonthMileage(dir, rec, months, latest) {
  const from = `${Number(latest.slice(0, 4)) - 1}-01`, put = (name, head, rows, limit) => {
    const f = currentFile(name), old = f ? parseCsv(fs.readFileSync(f, 'utf8')) : null;
    const keep = old ? old.rows.map((r) => head.map((h) => { const i = old.head.indexOf(h); return i >= 0 ? r[i] : ''; })).filter((r) => !months.has(r[0])) : [];
    const all = keep.concat(rows.filter((r) => months.has(r[0]))).filter((r) => !limit || r[0] >= from).sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
    const t = path.join(dir, `.${name}-${Date.now()}`);
    fs.writeFileSync(t, toCsv(head, all)); fs.renameSync(t, path.join(dir, name));
  };
  put('month_mileage.csv', MONTH_MILE_HEAD, rec.total, false);
  put('month_mileage_customer.csv', MONTH_MILE_CUST_HEAD, rec.cust, true);
  put('month_mileage_alerts.csv', MONTH_MILE_ALERT_HEAD, rec.alerts, true);
}
// 새 자료가 다른 달이면, 지금 달 자료를 월별 기록(hist_store_daily, month_item)에 붙여 둡니다
function rollMonth(stage, newFirst) {
  const sdFile = currentFile('store_daily.csv');
  if (!sdFile) return null;
  const sd = parseCsv(fs.readFileSync(sdFile, 'utf8'));
  const di = sd.head.indexOf('date');
  const oldMonth = sd.rows.length ? sd.rows[0][di].slice(0, 7) : '';
  if (!oldMonth || oldMonth === newFirst.slice(0, 7)) return null;
  const histFile = currentFile('hist_store_daily.csv');
  const hist = histFile ? parseCsv(fs.readFileSync(histFile, 'utf8')) : { head: sd.head, rows: [] };
  const hdi = hist.head.indexOf('date');
  const keep = hist.rows.filter((r) => r[hdi].slice(0, 7) !== oldMonth);
  const order = hist.head.map((h) => sd.head.indexOf(h));
  fs.writeFileSync(path.join(stage, 'hist_store_daily.csv'), toCsv(hist.head, keep.concat(sd.rows.map((r) => order.map((i) => r[i])))));
  const giFile = currentFile('gender_item_daily.csv'), miFile = currentFile('month_item.csv');
  if (giFile) {
    const gi = parseCsv(fs.readFileSync(giFile, 'utf8'));
    keepItems(stage, gi, newFirst);
    const types = new Map(sd.rows.map((r) => [r[sd.head.indexOf('store_code')], r[sd.head.indexOf('type')]]));
    const ix = (h) => gi.head.indexOf(h);
    const agg = new Map();
    for (const r of gi.rows) {
      const k = [oldMonth, r[ix('store_code')], r[ix('gender')], r[ix('item')], r[ix('line')]].join('\u0001');
      const o = agg.get(k) || { net: 0, qty: 0 };
      o.net += Number(r[ix('net')]) || 0; o.qty += Number(r[ix('qty')]) || 0; agg.set(k, o);
    }
    const head = ['month', 'store_code', 'type', 'gender', 'item', 'line', 'net', 'qty'];
    const mi = miFile ? parseCsv(fs.readFileSync(miFile, 'utf8')) : { head, rows: [] };
    const rows = mi.rows.filter((r) => r[0] !== oldMonth);
    for (const [k, o] of agg) { const [m, code, g, item, line] = k.split('\u0001'); rows.push([m, code, types.get(code) || '기타', g, item, line, String(o.net), String(o.qty)]); }
    fs.writeFileSync(path.join(stage, 'month_item.csv'), toCsv(head, rows));
  }
  const typeOf = new Map(sd.rows.map((r) => [r[sd.head.indexOf('store_code')], r[sd.head.indexOf('type')]]));
  // 회원: 매장별 한 달 합계
  appendMonthly(stage, 'member_daily.csv', 'month_member.csv', oldMonth, (src) => {
    const cols = ['member_net', 'nonmember_net', 'member_sales', 'nonmember_sales', 'member_receipts', 'nonmember_receipts', 'new_members', 'new_member_net'];
    const by = new Map();
    for (const r of src.rows) { const code = r[src.head.indexOf('store_code')]; const o = by.get(code) || cols.map(() => 0); cols.forEach((c, i) => { o[i] += Number(r[src.head.indexOf(c)]) || 0; }); by.set(code, o); }
    return { head: ['month', 'store_code', 'type', ...cols], rows: [...by].map(([code, o]) => [oldMonth, code, typeOf.get(code) || '기타', ...o.map(String)]) };
  });
  { // 회원 날짜별 · 시간대 합계: 지난달 다시 보기용
    const read = (n) => { const f = currentFile(n); return f ? parseCsv(fs.readFileSync(f, 'utf8')) : null; }, md = read('member_daily.csv'), hs = read('hour_store.csv');
    if (md) keepMonths(stage, 'hist_member_daily.csv', MEM_DAY_HEAD, memRows(md, (d) => d.slice(0, 7) === oldMonth), newFirst);
    if (hs) keepMonths(stage, 'month_hour.csv', MONTH_HOUR_HEAD, hourRows(hs, oldMonth), newFirst);
  }
  // 마일리지: 매장 합계 · 고객번호별 · 점검 목록
  const mile = monthlyMileage((name) => { const f = currentFile(name); return f ? parseCsv(fs.readFileSync(f, 'utf8')) : null; });
  if (mile.total.some((r) => r[0] === oldMonth)) writeMonthMileage(stage, mile, new Set([oldMonth]), newFirst.slice(0, 7));
  // 판매형태: 매장·판매형태 합계 (원래 한 달 합계)
  appendMonthly(stage, 'saletype_store.csv', 'month_saletype.csv', oldMonth, (src) => ({
    head: ['month', 'store_code', 'type', ...src.head.slice(1)],
    rows: src.rows.map((r) => [oldMonth, r[0], typeOf.get(r[0]) || '기타', ...r.slice(1)]) }));
  // 상품: 유통 형태별 상위 60개
  appendMonthly(stage, 'product_store.csv', 'month_product.csv', oldMonth, (src) => {
    const ix = (h) => src.head.indexOf(h);
    const by = new Map();
    for (const r of src.rows) {
      const t = typeOf.get(r[ix('store_code')]) || '기타', k = t + '\u0001' + r[ix('product_code')];
      const o = by.get(k) || { t, code: r[ix('product_code')], name: r[ix('product_name')], line: r[ix('line')], item: r[ix('item')], season: r[ix('season')], qty: 0, net: 0 };
      o.qty += Number(r[ix('qty')]) || 0; o.net += Number(r[ix('net')]) || 0; by.set(k, o);
    }
    const rows = [];
    for (const t of new Set([...by.values()].map((o) => o.t))) {
      [...by.values()].filter((o) => o.t === t).sort((a, b) => b.net - a.net).slice(0, 60)
        .forEach((o) => rows.push([oldMonth, t, o.code, o.name, o.line, o.item, o.season, String(o.qty), String(o.net)]));
    }
    return { head: ['month', 'type', 'product_code', 'product_name', 'line', 'item', 'season', 'qty', 'net'], rows };
  });
  // 상품별 많이 판 매장 상위 10개 (위 상품 상위 목록에 든 상품만)
  const storeName = new Map(sd.rows.map((r) => [r[sd.head.indexOf('store_code')], r[sd.head.indexOf('store')]]));
  appendMonthly(stage, 'product_store.csv', 'month_product_store.csv', oldMonth, (src) => {
    const ix = (h) => src.head.indexOf(h);
    const tot = new Map(), per = new Map();
    for (const r of src.rows) {
      const pc = r[ix('product_code')], sc = r[ix('store_code')], t = typeOf.get(sc) || '기타';
      const k = t + '\u0001' + pc; tot.set(k, (tot.get(k) || 0) + (Number(r[ix('net')]) || 0));
      const k2 = pc + '\u0001' + sc; const o = per.get(k2) || { pc, sc, qty: 0, net: 0 };
      o.qty += Number(r[ix('qty')]) || 0; o.net += Number(r[ix('net')]) || 0; per.set(k2, o);
    }
    const keep = new Set();
    for (const t of new Set([...tot.keys()].map((k) => k.split('\u0001')[0]))) {
      [...tot].filter(([k]) => k.startsWith(t + '\u0001')).sort((a, b) => b[1] - a[1]).slice(0, 60).forEach(([k]) => keep.add(k.split('\u0001')[1]));
    }
    const byP = new Map();
    for (const o of per.values()) if (keep.has(o.pc) && o.net > 0) { if (!byP.has(o.pc)) byP.set(o.pc, []); byP.get(o.pc).push(o); }
    const rows = [];
    for (const [pc, list] of byP) list.sort((a, b) => b.net - a.net).slice(0, 10).forEach((o, i) => rows.push([oldMonth, pc, o.sc, storeName.get(o.sc) || o.sc, String(o.qty), String(o.net), String(i + 1)]));
    return { head: ['month', 'product_code', 'store_code', 'store', 'qty', 'net', 'rank'], rows };
  });
  // 어패럴·골프화 분석: 매장·분류·상품년도·성별 합계와 유통 형태·상품별 합계 (TAG 금액 포함)
  const CAT = (l) => (l === 'Shoes' || l === 'S(임시)' ? '골프화' : l === 'Glove' ? '장갑' : l === '기타' ? '기타' : '어패럴');
  const catAgg = (src, keyOf, init) => {
    const ix = (h) => src.head.indexOf(h), hasTag = ix('tag') >= 0, by = new Map();
    for (const r of src.rows) {
      const g = (h) => r[ix(h)] || '', k = keyOf(g); let o = by.get(k);
      if (!o) { o = { ...init(g), net: 0, qty: 0, tag: hasTag ? 0 : null }; by.set(k, o); }
      o.net += Number(g('net')) || 0; o.qty += Number(g('qty')) || 0; if (hasTag) o.tag += Number(g('tag')) || 0;
    }
    return [...by.values()].filter((o) => o.net || o.qty);
  };
  appendMonthly(stage, 'product_store.csv', 'cat_month.csv', oldMonth, (src) => ({
    head: ['month', 'store_code', 'cat', 'py', 'gender', 'net', 'qty', 'tag'],
    rows: catAgg(src, (g) => [g('store_code'), CAT(g('line')), g('season').slice(0, 2), g('gender')].join('\u0001'),
      (g) => ({ sc: g('store_code'), c: CAT(g('line')), py: g('season').slice(0, 2), ge: g('gender') }))
      .map((o) => [oldMonth, o.sc, o.c, o.py, o.ge, String(o.net), String(o.qty), o.tag == null ? '' : String(o.tag)]) }));
  appendMonthly(stage, 'product_store.csv', 'cat_product.csv', oldMonth, (src) => ({
    head: ['month', 'type', 'product_code', 'product_name', 'cat', 'item', 'season', 'gender', 'net', 'qty', 'tag'],
    rows: catAgg(src, (g) => [typeOf.get(g('store_code')) || '기타', g('product_code'), g('item'), g('gender')].join('\u0001'),
      (g) => ({ t: typeOf.get(g('store_code')) || '기타', pc: g('product_code'), nm: g('product_name'), c: CAT(g('line')), it: g('item'), se: g('season'), ge: g('gender') }))
      .map((o) => [oldMonth, o.t, o.pc, o.nm, o.c, o.it, o.se, o.ge, String(o.net), String(o.qty), o.tag == null ? '' : String(o.tag)]) }));
  // 매장 SKU 주간: 이번 달 주별 자료를 기록(hist_sku_week)에 붙임
  appendMonthly(stage, 'sku_week.csv', 'hist_sku_week.csv', oldMonth, (src) => ({ head: src.head, rows: src.rows }));
  return oldMonth;
}

// 상품코드 ↔ ITEM번호 목록은 지우지 않고 계속 모읍니다(제품 사진 연결용). 같은 짝은 큰 매출을 남깁니다.
function mergeItemMap(stage) {
  const add = path.join(stage, 'item_map.csv'); if (!fs.existsSync(add)) return;
  const old = currentFile('item_map.csv'), m = new Map();
  for (const f of [old, add]) {
    if (!f) continue;
    for (const r of parseCsv(fs.readFileSync(f, 'utf8')).rows) { if (!r[0] || !r[1]) continue; const k = r[0] + '\u0001' + r[1]; m.set(k, Math.max(m.get(k) || 0, Number(r[2]) || 0)); }
  }
  fs.writeFileSync(add, toCsv(['product_code', 'item_no', 'net'], [...m].map(([k, n]) => [...k.split('\u0001'), String(n)])));
}
// 상품 목록(products.csv): 상품코드별 이름·라인·아이템·시즌·성별을 계속 모읍니다(새 자료가 우선)
function mergeProducts(stage) {
  const ps = path.join(stage, 'product_store.csv'); if (!fs.existsSync(ps)) return;
  const head = ['product_code', 'product_name', 'line', 'item', 'season', 'gender'], m = new Map();
  const old = currentFile('products.csv');
  if (old) { const t = parseCsv(fs.readFileSync(old, 'utf8')); const ix = head.map((h) => t.head.indexOf(h)); for (const r of t.rows) if (r[ix[0]]) m.set(r[ix[0]], ix.map((i) => r[i] || '')); }
  const t = parseCsv(fs.readFileSync(ps, 'utf8')), ix = head.map((h) => t.head.indexOf(h));
  for (const r of t.rows) if (r[ix[0]]) m.set(r[ix[0]], ix.map((i) => r[i] || ''));
  fs.writeFileSync(path.join(stage, 'products.csv'), toCsv(head, [...m.values()]));
}
// 매장 SKU 주간 자료: 기록(hist_sku_week) + 이번 달(sku_week)을 매장별 줄 묶음으로 메모리에 둡니다(파일이 바뀌면 다시 읽음)
const skuCache = { key: '', byStore: new Map(), prod: new Map() };
function skuData() {
  const files = ['hist_sku_week.csv', 'sku_week.csv', 'products.csv'].map((n) => currentFile(n));
  const key = files.map((f) => (f ? f + ':' + fs.statSync(f).mtimeMs : '-')).join('|');
  if (key === skuCache.key) return skuCache;
  const byStore = new Map(), curMonths = new Set();
  const cur = files[1] ? fs.readFileSync(files[1], 'utf8').split('\n').slice(1).filter(Boolean) : [];
  cur.forEach((l) => curMonths.add(l.slice(0, 7)));
  const take = (lines, skip) => { for (const l of lines) { if (!l || (skip && curMonths.has(l.slice(0, 7)))) continue; const c = l.split(','), sc = c[2]; if (!byStore.has(sc)) byStore.set(sc, []); byStore.get(sc).push(c); } };
  if (files[0]) take(fs.readFileSync(files[0], 'utf8').split('\n').slice(1), true);
  take(cur, false);
  const prod = new Map();
  if (files[2]) { const t = parseCsv(fs.readFileSync(files[2], 'utf8')); for (const r of t.rows) prod.set(r[0], r.slice(1)); }
  Object.assign(skuCache, { key, byStore, prod });
  return skuCache;
}

// 지난달 다시 보기: 그 달까지의 줄만 (달이 없거나 마지막 달이면 그대로)
let skuPast = { key: '', m: '', val: null };
function skuUpTo(m) {
  const D = skuData(); if (!m) return D;
  if (skuPast.key === D.key && skuPast.m === m) return skuPast.val;
  let cut = false; const byStore = new Map();
  for (const [sc, rows] of D.byStore) { const keep = rows.filter((c) => c[0] <= m); if (keep.length !== rows.length) cut = true; if (keep.length) byStore.set(sc, keep); }
  skuPast = { key: D.key, m, val: cut ? { ...D, byStore } : D };
  return skuPast.val;
}

// 매장 상품 진단 (재고 자료가 없어 판매 기록으로만 고릅니다)
// L4 = 마지막으로 끝난 4주, P4 = 그 앞 4주. 같은 유통 묶음(아울렛 / 백화점·대리점)끼리 비교합니다.
function skuRec(store, last) {
  const D = skuUpTo(last.slice(0, 7)), DAY = 864e5, wk = (d) => { const x = Date.parse(d + 'T00:00:00Z'); return x - new Date(x).getUTCDay() * DAY; };
  let end = wk(last); if (end + 6 * DAY > Date.parse(last + 'T00:00:00Z')) end -= 7 * DAY; // 덜 끝난 주는 뺌
  const iso = (t) => new Date(t).toISOString().slice(0, 10), L4 = [0, 1, 2, 3].map((i) => iso(end - i * 7 * DAY)), P4 = [4, 5, 6, 7].map((i) => iso(end - i * 7 * DAY));
  const inL = new Set(L4), inP = new Set(P4), year = last.slice(0, 4);
  const grp = (c) => (c[0] === 'D' ? 'outlet' : 'main'), myG = grp(store);
  const names = new Map(SR.linkStores(loadCsv).map((x) => [x.store_code, x.store.replace(/^FJ\s+/, '')]));
  const closed = (c) => /사용중지|폐점/.test(names.get(c) || '');
  // 이 매장: SKU별 L4·P4·올해 수량, 마지막 판매 주, 처음 판매 주
  const me = new Map();
  for (const c of D.byStore.get(store) || []) {
    const [, w, , pc] = c, q = +c[4] || 0, n = +c[5] || 0;
    let o = me.get(pc); if (!o) { o = { l4: 0, p4: 0, ytd: 0, net: 0, l4net: 0, first: '9', lastW: '', now: 0 }; me.set(pc, o); }
    if (inL.has(w)) { o.l4 += q; o.l4net += n; } if (inP.has(w)) o.p4 += q; if (w > L4[0]) o.now += q; // now = 덜 끝난 이번 주 판매
    if (w >= (+year - 1) + '-12-26') { o.ytd += q; o.net += n; }
    if (q > 0) { if (w < o.first) o.first = w; if (w > o.lastW) o.lastW = w; }
  }
  // 같은 유통 묶음 다른 매장: SKU별 매장별 L4 수량
  const net = new Map();
  for (const [s2, rows] of D.byStore) {
    if (s2 === store || grp(s2) !== myG || closed(s2)) continue;
    for (const c of rows) { if (!inL.has(c[1])) continue; const q = +c[4] || 0; if (!q) continue; let m = net.get(c[3]); if (!m) { m = new Map(); net.set(c[3], m); } m.set(s2, (m.get(s2) || 0) + q); }
  }
  const nstat = (pc) => { const m = net.get(pc); if (!m) return { stores: 0, qty: 0, good: 0, best: 0, top: [] }; const a = [...m].filter(([, q]) => q > 0).sort((x, y) => y[1] - x[1]), g = a.filter(([, q]) => q >= 2); return { stores: a.length, qty: a.reduce((t, x) => t + x[1], 0), good: g.length, best: a.length ? a[0][1] : 0, top: g.slice(0, 3).map(([c, q]) => ({ sc: c, store: names.get(c) || c, l4: q })) }; };
  const prod = (pc) => { const p = D.prod.get(pc) || []; return { pc, nm: p[0] || '', line: p[1] || '', item: p[2] || '', season: p[3] || '', ge: p[4] || '' }; };
  const seasonKey = (s) => (/^\d\d(FW|SS|ALL)$/.test(s) ? s : '기타');
  const yy = year.slice(2), weeksAgo = (w) => (w ? Math.round((end - Date.parse(w + 'T00:00:00Z')) / (7 * DAY)) : null);
  const bySeason = new Map(), sea = (k) => { if (!bySeason.has(k)) bySeason.set(k, { key: [], move: [], ret: [], want: [], l4: 0, l4net: 0, ytd: 0, skus: 0 }); return bySeason.get(k); }, add = (k, list, o) => sea(k)[list].push(o);
  const stat = (k, o) => { const b = sea(k); b.l4 += o.l4; b.l4net += o.l4net; b.ytd += o.ytd; if (o.ytd > 0) b.skus++; };
  for (const [pc, o] of me) {
    const p = prod(pc); if (Math.abs(o.net) < 1 || p.line === '기타') continue;
    const k = seasonKey(p.season), ns = nstat(pc); stat(k, o);
    const base = { ...p, l4: o.l4, p4: o.p4, ytd: o.ytd, lastW: o.lastW, ago: weeksAgo(o.lastW), netStores: ns.stores, netL4: ns.qty };
    if (o.l4 >= 2) add(k, 'key', { ...base, score: o.l4 + 0.5 * Math.max(0, o.l4 - o.p4) });
    // 저조: 올해 2개 넘게 팔았고 처음 판 지 6주가 지났는데 최근 4주 0개, 또는 직전 4주보다 크게 줄어 1개 이하
    const slow = o.ytd >= 2 && o.now <= 0 && weeksAgo(o.first) >= 6 && (o.l4 <= 0 || (o.l4 <= 1 && o.p4 >= 4));
    if (!slow) continue;
    if (ns.good >= 2 || ns.best >= 4) add(k, 'move', { ...base, targets: ns.top });
    else add(k, 'ret', base);
  }
  // 입고 요청 후보: 같은 유통 묶음에서 최근 4주 잘 팔리는데(5곳 이상, 10개 이상) 이 매장은 최근 4주 판매가 없음
  for (const [pc, m] of net) {
    const o = me.get(pc); if (o && (o.l4 > 0 || o.now > 0)) continue;
    const ns = nstat(pc); if (ns.good < 4 || ns.qty < 10) continue;
    const p = prod(pc); if (p.line === '기타') continue;
    add(seasonKey(p.season), 'want', { ...p, l4: 0, ytd: o ? o.ytd : 0, lastW: o ? o.lastW : '', ago: o ? weeksAgo(o.lastW) : null, netStores: ns.stores, netL4: ns.qty, targets: ns.top });
  }
  const order = (k) => (k === '기타' ? 9999 : (+yy - +k.slice(0, 2)) * 10 + ['FW', 'SS', 'ALL'].indexOf(k.slice(2)));
  const seasons = [...bySeason].map(([k, v]) => ({
    season: k, current: k.slice(0, 2) === yy,
    key: v.key.sort((a, b) => b.score - a.score).slice(0, 200),
    move: v.move.sort((a, b) => b.ytd - a.ytd).slice(0, 200),
    ret: v.ret.sort((a, b) => b.ytd - a.ytd).slice(0, 200),
    want: v.want.sort((a, b) => b.netL4 - a.netL4).slice(0, 100),
    counts: { key: v.key.length, move: v.move.length, ret: v.ret.length, want: v.want.length }, l4: v.l4, l4net: v.l4net, ytd: v.ytd, skus: v.skus,
  })).filter((x) => x.key.length || x.move.length || x.ret.length || x.want.length).sort((a, b) => order(a.season) - order(b.season));
  return { ok: true, store, name: names.get(store) || store, group: myG === 'outlet' ? '아울렛' : '백화점·대리점', L4: [L4[3], iso(end + 6 * DAY)], P4: [P4[3], iso(Date.parse(P4[0] + 'T00:00:00Z') + 6 * DAY)], seasons };
}

// 제품 사진: 저장 공간(dataDir)/photos/<ITEM번호>.jpg — 브라우저에서 줄인 JPEG만 받습니다
const photoDir = () => path.join(dataDir, 'photos');
const PHOTO_KEY = /^[A-Za-z0-9-]{3,30}$/;
function listPhotos() { try { return fs.readdirSync(photoDir()).filter((f) => f.endsWith('.jpg')).map((f) => f.slice(0, -4)); } catch { return []; } }
// 상품 진열현황용: 매장별 최근 8주 판매량(qty) 집계. hist_sku_week가 커서 mtime 캐시.
let weekCache = null;
function weeklyStoreSales() {
  try {
    const cp = currentFile('sku_week.csv'), hp = currentFile('hist_sku_week.csv');
    const mt = (p) => { try { return p && fs.existsSync(p) ? fs.statSync(p).mtimeMs : 0; } catch { return 0; } };
    const sig = mt(cp) + '|' + mt(hp);
    if (weekCache && weekCache.sig === sig) return weekCache;
    const rowsOf = (t) => { if (!t || !t.rows) return []; const w = t.head.indexOf('week'), s = t.head.indexOf('store_code'), p = t.head.indexOf('product_code'), q = t.head.indexOf('qty'); if (w < 0 || s < 0 || p < 0) return []; return t.rows.map((r) => ({ w: r[w], s: r[s], p: r[p], q: Number(r[q]) || 0 })); };
    const all = rowsOf(loadCsv('sku_week.csv')).concat(rowsOf(loadCsv('hist_sku_week.csv')));
    const weeks = [...new Set(all.map((r) => r.w))].filter(Boolean).sort().slice(-8);
    const wIdx = new Map(weeks.map((w, i) => [w, i]));
    const byStore = new Map();
    for (const r of all) { const i = wIdx.get(r.w); if (i == null) continue; let m = byStore.get(r.s); if (!m) byStore.set(r.s, (m = new Map())); let a = m.get(r.p); if (!a) m.set(r.p, (a = new Array(weeks.length).fill(0))); a[i] += r.q; }
    weekCache = { sig, weeks, byStore };
    return weekCache;
  } catch (e) { console.error('주간 판매 집계 실패:', e.message); return { sig: '', weeks: [], byStore: new Map() }; }
}

// 담당자 파일: 매장코드·매장명·유통사·담당자 열이 있는 엑셀 → managers.csv (저장소가 아니라 저장 공간에만 둡니다)
const MANAGER_HEAD = ['store_code', 'store_name', 'channel', 'manager'];
async function parseManagers(file) {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.readFile(file);
  const cell = (c) => { const v = c && c.value; if (v == null) return ''; if (typeof v === 'object') return String(v.text ?? v.result ?? (v.richText ? v.richText.map((t) => t.text).join('') : '')).trim(); return String(v).trim(); };
  for (const ws of wb.worksheets) {
    let hdr = 0, col = null;
    for (let i = 1; i <= Math.min(ws.rowCount, 20) && !col; i++) {
      const vals = []; ws.getRow(i).eachCell({ includeEmpty: true }, (c, n) => { vals[n] = cell(c).replace(/\s/g, ''); });
      const f = (re) => vals.findIndex((v) => v && re.test(v));
      const code = f(/^매장코드$/), mgr = f(/^담당자$/);
      if (code > 0 && mgr > 0) { hdr = i; col = { code, mgr, name: f(/^매장명$/), ch: f(/^(유통사|유통|채널|유통형태)$/) }; }
    }
    if (!col) continue;
    const rows = [];
    for (let i = hdr + 1; i <= ws.rowCount; i++) {
      const r = ws.getRow(i), g = (n) => (n > 0 ? cell(r.getCell(n)) : '');
      const code = g(col.code), mgr = g(col.mgr);
      if (code && mgr) rows.push([code, g(col.name), g(col.ch), mgr]);
    }
    if (rows.length) return rows;
  }
  throw new Error('담당자 파일에서 "매장코드"와 "담당자" 열을 찾지 못했습니다.');
}

function handleUpload(req, res, by, kind = 'sales') {
  if (uploading) return json(res, 409, { ok: false, message: '다른 자료를 처리하는 중입니다. 1분 뒤에 다시 올려 주세요.' });
  const declared = Number(req.headers['content-length'] || 0);
  if (declared > MAX_UPLOAD) return json(res, 413, { ok: false, message: '파일이 너무 큽니다 (60MB까지).' });
  uploading = true;
  const tmp = path.join(os.tmpdir(), `upload-${Date.now()}-${crypto.randomBytes(4).toString('hex')}.xlsx`);
  const out = fs.createWriteStream(tmp);
  let size = 0, failed = false;
  const done = (status, body) => { uploading = false; fs.rm(tmp, { force: true }, () => {}); json(res, status, body); };
  req.on('data', (chunk) => {
    size += chunk.length;
    if (size > MAX_UPLOAD && !failed) { failed = true; req.destroy(); out.destroy(); done(413, { ok: false, message: '파일이 너무 큽니다 (60MB까지).' }); }
  });
  req.pipe(out);
  out.on('error', () => { if (!failed) { failed = true; done(500, { ok: false, message: '파일을 받는 중 문제가 생겼습니다. 다시 올려 주세요.' }); } });
  out.on('finish', async () => {
    if (failed) return;
    if (!size) return done(400, { ok: false, message: '파일이 비어 있습니다.' });
    try {
      if (kind === 'managers') {
        const rows = await parseManagers(tmp);
        fs.mkdirSync(dataDir, { recursive: true });
        const t = path.join(dataDir, `.managers-${Date.now()}.csv`);
        fs.writeFileSync(t, toCsv(MANAGER_HEAD, rows)); fs.renameSync(t, path.join(dataDir, 'managers.csv'));
        const mgrs = new Set(rows.map((r) => r[3]));
        console.log(`담당자 자료 갱신: 매장 ${rows.length}곳, 담당자 ${mgrs.size}명 (${by})`);
        return done(200, { ok: true, kind, stores: rows.length, managers: mgrs.size, persistent: !!volumeDir });
      }
      if (kind === 'competitors') {
        // 우리 매장 목록(매장코드 맞추기용)
        const stores = new Map();
        for (const f of ['hist_store_daily.csv', 'store_daily.csv']) {
          const p = currentFile(f); if (!p) continue;
          const t = parseCsv(fs.readFileSync(p, 'utf8')), ix = (h) => t.head.indexOf(h);
          for (const r of t.rows) stores.set(r[ix('store_code')], { store_code: r[ix('store_code')], store: r[ix('store')], type: r[ix('type')] });
        }
        // 월(period): 롯데 기간별 매출 원본은 파일에 월이 없어 여기서 정합니다. 헤더로 지정 가능, 아니면 매장 자료의 최신 달.
        let period = String(req.headers['x-period'] || '').trim();
        if (!/^\d{4}-\d{2}$/.test(period)) {
          const sp = currentFile('store_daily.csv'); let mx = '';
          if (sp) for (const r of parseCsv(fs.readFileSync(sp, 'utf8')).rows) { if (r[0] > mx) mx = r[0]; }
          period = mx ? mx.slice(0, 7) : new Date().toISOString().slice(0, 7);
        }
        const add = await parseCompetitors(tmp, [...stores.values()], { period });
        // 새 파일에 든 (월, 유통사, 브랜드)만 바꾸고 나머지 브랜드·달은 그대로 (브랜드별 파일을 쌓아 올릴 수 있게)
        const keys = new Set(add.map((r) => r[0] + '|' + r[1] + '|' + r[4]));
        const dest = path.join(dataDir, 'competitors.csv');
        const old = fs.existsSync(dest) ? parseCsv(fs.readFileSync(dest, 'utf8')).rows.filter((r) => !keys.has(r[0] + '|' + r[1] + '|' + r[4])) : [];
        fs.mkdirSync(dataDir, { recursive: true });
        const t = path.join(dataDir, `.competitors-${Date.now()}.csv`);
        fs.writeFileSync(t, toCsv(COMP_HEAD, old.concat(add))); fs.renameSync(t, dest);
        const months = [...new Set(add.map((r) => r[0]))].sort(), groups = [...new Set(add.map((r) => r[1]))], brands = [...new Set(add.map((r) => r[4]))];
        console.log(`경쟁 브랜드 자료 갱신: ${groups.join('·')} ${months.join(',')} 브랜드 ${brands.length}개, ${add.length}줄 (${by})`);
        return done(200, { ok: true, kind, rows: add.length, groups, months, brands, matched: new Set(add.filter((r) => r[3]).map((r) => r[3])).size, persistent: !!volumeDir });
      }
      if (kind === 'evals') {
        const { map, asof, count } = await EV.parseEvals(tmp);
        if (!count) throw new Error('평가 파일에서 품번별 데이터를 찾지 못했습니다.');
        fs.mkdirSync(dataDir, { recursive: true });
        const dest = path.join(dataDir, 'evals.json');
        const t = path.join(dataDir, `.evals-${Date.now()}.json`);
        fs.writeFileSync(t, JSON.stringify({ map, asof, uploaded_at: new Date().toISOString() })); fs.renameSync(t, dest);
        evCache = { mtime: -1, map: {}, asof: '' };
        console.log(`상품 평가 갱신: ${count}품번 (기준 ${asof || '미상'}) (${by})`);
        return done(200, { ok: true, kind, items: count, asof, persistent: !!volumeDir });
      }
      if (kind === 'master') {
        const add = await MST.parseMaster(tmp);
        if (!add.length) throw new Error('상품 마스터에서 PLC(품번)·판매가 열을 찾지 못했습니다. 발주·입고 엑셀이 맞는지 확인해 주세요.');
        fs.mkdirSync(dataDir, { recursive: true });
        const dest = path.join(dataDir, 'master.csv');
        const byPlc = new Map();
        if (fs.existsSync(dest)) for (const r of MST.parseCsv(fs.readFileSync(dest, 'utf8'))) byPlc.set(r.plc, r);
        for (const r of add) byPlc.set(r.plc, r); // 같은 PLC는 새 파일로 갱신, 나머지는 유지
        const t = path.join(dataDir, `.master-${Date.now()}.csv`);
        fs.writeFileSync(t, MST.toCsv([...byPlc.values()])); fs.renameSync(t, dest);
        mstCache = { mtime: -1, rows: [], idx: { byPlc: new Map(), byStyle: new Map() } };
        const seasons = [...new Set(add.map((r) => r.season))].filter(Boolean);
        console.log(`상품 마스터 갱신: 새 ${add.length}품번(${seasons.join('·')}), 전체 ${byPlc.size}품번 (${by})`);
        return done(200, { ok: true, kind, added: add.length, total: byPlc.size, seasons, persistent: !!volumeDir });
      }
      if (kind === 'warehouse') {
        const { rows, asof } = await WH.parseWarehouse(tmp);
        if (!rows.length) throw new Error('가용재고(ATP) 또는 입고예정이 있는 품목이 없습니다. 파일을 확인해 주세요.');
        fs.mkdirSync(dataDir, { recursive: true });
        const dest = path.join(dataDir, 'warehouse.csv');
        const t = path.join(dataDir, `.warehouse-${Date.now()}.csv`);
        fs.writeFileSync(t, WH.toCsv(rows, asof)); fs.renameSync(t, dest);
        whCache = { mtime: -1, rows: [], asof: '' }; // 다음 조회 때 새로 읽기
        const brands = [...new Set(rows.map((r) => r.brand))].filter(Boolean);
        console.log(`창고 재고 갱신: ${rows.length}품번 (기준 ${asof || '미상'}, ${brands.join('·')}) (${by})`);
        return done(200, { ok: true, kind, items: rows.length, asof, brands, persistent: !!volumeDir });
      }
      if (kind === 'stock') {
        const SS = require('./storeStock');
        const sku = await SS.parseSku(tmp);
        const { weeks, vel } = SS.recentWeekVel(currentFile('sku_week.csv'), currentFile('hist_sku_week.csv'));
        const { csv, rows, stores } = SS.toStockCsv(sku, vel);
        const moves = SS.buildMoves(sku, vel, SS.loadCatMap(currentFile('products.csv')));
        fs.mkdirSync(dataDir, { recursive: true });
        const writeAtomic = (name, body) => { const t = path.join(dataDir, `.${name}-${Date.now()}.csv`); fs.writeFileSync(t, body); fs.renameSync(t, path.join(dataDir, name + '.csv')); };
        writeAtomic('store_stock', csv);
        writeAtomic('rt_moves', SS.toMovesCsv(moves));
        const ws = SS.weeklySeries(currentFile('sku_week.csv'), currentFile('hist_sku_week.csv'), 8);
        writeAtomic('rt_sales', SS.toSalesCsv(moves, ws.weeks, ws.series));
        console.log(`매장별 재고 갱신: ${rows}줄 · 매장 ${stores}곳 · 이동추천 ${moves.length}건 (최근주 ${weeks.join('·')}) (${by})`);
        return done(200, { ok: true, kind, items: rows, stores, moves: moves.length, weeks, uploaded_at: new Date().toISOString(), persistent: !!volumeDir });
      }
      if (kind === 'mileage') { // 지난 판매 엑셀에서 마일리지와 아이템별 하루 매출만 가져옵니다 (매출 합계는 건드리지 않음)
        const { files, meta } = await aggregate(tmp);
        if (!meta.mileage) throw new Error('엑셀에 적립마일리지·사용마일리지 열이 없습니다. 판매정보현황 엑셀이 맞는지 확인해 주세요.');
        const sf = currentFile('store_daily.csv'), st = sf ? parseCsv(fs.readFileSync(sf, 'utf8')) : { head: [], rows: [] };
        const cur = st.rows.length ? st.rows[0][st.head.indexOf('date')].slice(0, 7) : '';
        const rec = monthlyMileage((name) => (files[name] ? parseCsv(files[name]) : null)), rows = rec.total.filter((r) => r[0] !== cur);
        if (!rows.length) throw new Error(meta.first.slice(0, 7) === cur ? '이번 달 자료입니다. 맨 위 판매정보현황 칸에 올려 주세요.' : '이 엑셀에는 적립하거나 사용한 마일리지가 없습니다.');
        fs.mkdirSync(dataDir, { recursive: true });
        const months = [...new Set(rows.map((r) => r[0]))].sort();
        writeMonthMileage(dataDir, rec, new Set(months), [cur, ...months].sort().pop());
        // 같은 엑셀로 아이템별 작년 비교도 채웁니다 (이번 달 자료는 빼고)
        const gi = parseCsv(files['gender_item_daily.csv']), past = gi.rows.filter((r) => r[0].slice(0, 7) !== cur);
        if (past.length) keepItems(dataDir, { head: gi.head, rows: past }, [cur, ...months].sort().pop());
        // 회원 날짜별, 시간대별도 (시간대는 달 구분이 없는 합계라 한 달짜리 엑셀일 때만)
        const latest = [cur, ...months].sort().pop(), md = files['member_daily.csv'], hs = files['hour_store.csv'], one = meta.first.slice(0, 7);
        if (md) keepMonths(dataDir, 'hist_member_daily.csv', MEM_DAY_HEAD, memRows(parseCsv(md), (d) => d.slice(0, 7) !== cur), latest);
        if (hs && one === meta.last.slice(0, 7) && one !== cur) keepMonths(dataDir, 'month_hour.csv', MONTH_HOUR_HEAD, hourRows(parseCsv(hs), one), latest);
        const sum = (i) => rows.reduce((s, r) => s + Number(r[i]), 0);
        console.log(`지난달 마일리지 추가: ${months.join('·')} (${by})`);
        return done(200, { ok: true, kind, months, earned: sum(3), used: sum(4), persistent: !!volumeDir });
      }
      const { files, meta } = await aggregate(tmp);
      fs.mkdirSync(dataDir, { recursive: true });
      const stage = fs.mkdtempSync(path.join(dataDir, '.incoming-'));
      for (const [name, body] of Object.entries(files)) fs.writeFileSync(path.join(stage, name), body);
      mergeItemMap(stage); mergeProducts(stage);
      const rolled = rollMonth(stage, meta.first);
      const name = decodeURIComponent(String(req.headers['x-file-name'] || '')).slice(0, 200);
      const full = { ...meta, uploaded_at: new Date().toISOString(), file_name: name, by, persistent: !!volumeDir, rolled_month: rolled };
      fs.writeFileSync(path.join(stage, 'meta.json'), JSON.stringify(full));
      for (const f of fs.readdirSync(stage)) fs.renameSync(path.join(stage, f), path.join(dataDir, f));
      fs.rmSync(stage, { recursive: true, force: true });
      console.log(`자료 갱신: ${meta.first}~${meta.last}, ${meta.rows}줄 (${by})${rolled ? `, ${rolled} 자료를 월별 기록에 추가` : ''}`);
      done(200, { ok: true, ...full });
    } catch (e) {
      console.error('자료 처리 실패:', e.message);
      done(422, { ok: false, message: e.message || '엑셀을 읽지 못했습니다.' });
    }
  });
}

function uploadPage() {
  return `<!doctype html>
<html lang="ko">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover"><link rel="icon" href="/favicon.ico" sizes="any"><link rel="icon" type="image/png" sizes="32x32" href="/favicon-32.png"><link rel="apple-touch-icon" href="/apple-touch-icon.png"><link rel="manifest" href="/manifest.webmanifest"><meta name="theme-color" content="#ffffff"><meta name="apple-mobile-web-app-capable" content="yes"><meta name="mobile-web-app-capable" content="yes"><meta name="apple-mobile-web-app-title" content="FJ 매출">
<title>자료 올리기 · FJ 매출 현황</title>
<link rel="stylesheet" href="https://cdn.jsdelivr.net/gh/orioncactus/pretendard@v1.3.9/dist/web/static/pretendard.min.css">
<style>
:root { --bg: #f6f7f9; --panel: #ffffff; --fg: #17191c; --muted: #646b75; --line: #e3e6ea; --accent: #2f5fd0; --ok: #138a52; --bad: #c8372d; color-scheme: light; }
@media (prefers-color-scheme: dark) { :root { --bg: #111317; --panel: #1a1d22; --fg: #eceef1; --muted: #9aa1ab; --line: #2b2f36; --accent: #6f97ff; --ok: #3fc483; --bad: #ff6b5e; color-scheme: dark; } }
* { box-sizing: border-box; }
[hidden] { display: none !important; }
html, body { margin: 0; }
body { background: var(--bg); color: var(--fg); font-family: "Pretendard", "Apple SD Gothic Neo", "Malgun Gothic", system-ui, sans-serif; font-size: 15px; line-height: 1.55; }
main { max-width: 640px; margin: 0 auto; padding-block: 40px; padding-left: max(16px, env(safe-area-inset-left, 0px)); padding-right: max(16px, env(safe-area-inset-right, 0px)); display: flex; flex-direction: column; gap: 18px; }
h1 { margin: 0; font-size: 24px; font-weight: 700; letter-spacing: -0.02em; }
p { margin: 0; }
.muted { color: var(--muted); font-size: 14px; }
.drop { border: 2px dashed var(--line); border-radius: 12px; background: var(--panel); padding: 36px 20px; text-align: center; cursor: pointer; display: flex; flex-direction: column; gap: 8px; align-items: center; }
.drop.over { border-color: var(--accent); }
.drop:focus-within { outline: 2px solid var(--accent); outline-offset: 2px; }
.drop b { font-size: 16px; }
button { font: inherit; font-weight: 600; color: #fff; background: var(--accent); border: 0; border-radius: 8px; padding: 11px 18px; cursor: pointer; }
button:disabled { opacity: 0.5; cursor: default; }
.box { background: var(--panel); border: 1px solid var(--line); border-radius: 12px; padding: 16px 18px; display: flex; flex-direction: column; gap: 6px; }
.ok { color: var(--ok); font-weight: 600; } .bad { color: var(--bad); font-weight: 600; }
a { color: var(--accent); }
ol { margin: 0; padding-left: 1.3em; }
</style>
</head>
<body>
<main>
  <h1>자료 올리기</h1>
  <p class="muted">ERP에서 내려받은 <b>판매정보현황 엑셀(이번 달 1일부터 어제까지)</b>을 올리면 대시보드가 바로 바뀝니다. 원본 엑셀은 저장하지 않고 합계만 남깁니다. 마일리지를 쌓거나 쓴 고객은 <b>고객번호별 월 합계</b>를 올해와 작년 것만 저장하고, 로그인한 사람만 볼 수 있습니다.</p>
  <details class="box" id="todo" open>
    <summary style="cursor:pointer;font-weight:700;list-style:none">📋 업로드 체크리스트 — 뭘 언제 올리나</summary>
    <div style="display:flex;flex-direction:column;gap:12px;margin-top:10px">
      <div><span style="display:inline-block;font-size:12px;font-weight:700;color:#fff;background:var(--bad);border-radius:999px;padding:2px 9px">매일</span>
        <div style="margin-top:4px"><b>판매정보현황 엑셀</b> — 영업일마다(어제 마감분). 당월 매출·일매출·매장별 매출이 갱신됩니다.</div></div>
      <div><span style="display:inline-block;font-size:12px;font-weight:700;color:#fff;background:#e08600;border-radius:999px;padding:2px 9px">매주 화요일</span>
        <div style="margin-top:4px"><b>주간 로테이션(RT) 준비</b> — ① 판매정보현황(최신) ② <b>매장별 재고</b>(매장시점재고현황) ③ 본사 창고 재고(ATP, 있으면). 매장별 재고를 올리면 대시보드 <b>로테이션(RT)</b> 탭에 재고 이동 추천이 나옵니다.</div></div>
      <div><span style="display:inline-block;font-size:12px;font-weight:700;color:#fff;background:#b08900;border-radius:999px;padding:2px 9px">매월</span>
        <div style="margin-top:4px"><b>경쟁 브랜드(동업계) 자료</b> — 월 1회, 백화점 동업계 매출. 브랜드 순위·점유율에 쓰입니다.</div></div>
      <div><span style="display:inline-block;font-size:12px;font-weight:700;color:#fff;background:var(--ok);border-radius:999px;padding:2px 9px">수시(바뀔 때만)</span>
        <div style="margin-top:4px"><b>담당자 매핑</b>(인사 변동 시) · <b>상품 마스터</b>(신상·새 시즌) · <b>제품 사진</b>(신상) · <b>상품 평가</b>(매장 조사 시)</div></div>
      <p class="muted" style="margin-top:2px">아래에서 각 자료를 올립니다. 모르면 "판매정보현황"만 매일 올려도 핵심 대시보드는 돌아갑니다.</p>
    </div>
  </details>
  <div class="box" id="current"><span class="muted">지금 대시보드 자료</span><span id="current-text">확인하는 중…</span></div>
  <label class="drop" id="drop" for="file">
    <b id="drop-title">엑셀 파일을 여기로 끌어다 놓거나 눌러서 고르세요</b>
    <span class="muted" id="drop-sub">.xlsx 파일 하나</span>
    <input id="file" type="file" accept=".xlsx" hidden>
  </label>
  <button id="send" type="button" disabled>올리고 대시보드 갱신</button>
  <div class="box" id="result" hidden></div>
  <h1 style="font-size:19px;margin-top:14px">담당자 파일</h1>
  <p class="muted"><b>매장코드 · 매장명 · 유통사 · 담당자</b> 열이 있는 엑셀을 올리면 대시보드의 담당자별 실적이 채워집니다. 담당자가 바뀔 때만 다시 올리면 됩니다.</p>
  <div class="box"><span class="muted">지금 담당자 자료</span><span id="mgr-current">확인하는 중…</span></div>
  <label class="drop" for="mfile"><b id="mdrop-title">담당자 엑셀 고르기</b><span class="muted" id="mdrop-sub">.xlsx 파일 하나</span><input id="mfile" type="file" accept=".xlsx" hidden></label>
  <button id="msend" type="button" disabled>담당자 자료 올리기</button>
  <div class="box" id="mresult" hidden></div>
  <h1 style="font-size:19px;margin-top:14px">경쟁 브랜드 파일</h1>
  <p class="muted">두 가지를 다 읽습니다. ① 합쳐 둔 <b>동업계 매출 현황 엑셀</b>(롯데 Data_lotte, 현대 Data_hyundai 시트). ② 롯데 파트너포털 <b>기간별 매출 원본</b>(브랜드 계정마다 받은 ExcelExport 파일) — 여러 개를 한꺼번에 골라 올리면 브랜드별로 쌓입니다. 올린 브랜드·달만 바뀌고 나머지는 그대로 남습니다. 월은 매장 자료의 이번 달로 자동 지정됩니다.</p>
  <div class="box"><span class="muted">지금 경쟁 브랜드 자료</span><span id="c-current">확인하는 중…</span></div>
  <p class="muted" style="margin-top:6px">매출 월 <input id="cmonth" type="month" style="font:inherit;padding:6px 8px;border:1px solid var(--line);border-radius:8px;background:var(--panel);color:var(--fg)"> <span class="muted">(롯데 기간별 매출 원본은 파일에 월이 없어, 받으신 영업기간의 월을 골라 주세요. 합본 파일은 파일 안 월을 씁니다.)</span></p>
  <label class="drop" for="cfile"><b id="cdrop-title">동업계·기간별 매출 엑셀 고르기</b><span class="muted" id="cdrop-sub">.xlsx 여러 개 가능</span><input id="cfile" type="file" accept=".xlsx" multiple hidden></label>
  <button id="csend" type="button" disabled>경쟁 브랜드 자료 올리기</button>
  <div class="box" id="cresult" hidden></div>
  <h1 style="font-size:19px;margin-top:14px">물류(창고) 재고 파일</h1>
  <p class="muted">ERP <b>ATP(가용재고) 엑셀</b>을 올리면, 매장 공유 링크에서 매장이 <b>품명·품번으로 본사 창고 재고</b>를 조회할 수 있습니다. 가용(ATP) 또는 입고예정이 있는 품목만 남기고, 재고 수량만 추립니다. 매일 새 파일로 바꿔 올리면 됩니다.</p>
  <div class="box"><span class="muted">지금 창고 재고 자료</span><span id="w-current">확인하는 중…</span></div>
  <label class="drop" for="wfile"><b id="wdrop-title">창고 재고 엑셀 고르기</b><span class="muted" id="wdrop-sub">.xlsx 파일 하나</span><input id="wfile" type="file" accept=".xlsx" hidden></label>
  <button id="wsend" type="button" disabled>창고 재고 올리기</button>
  <div class="box" id="wresult" hidden></div>

  <h1 style="font-size:19px;margin-top:14px">매장별 재고 (주간 로테이션 RT)</h1>
  <p class="muted">ERP <b>매장시점재고현황 엑셀</b>을 올리면, 대시보드 <b>로테이션(RT)</b> 탭에서 매장별 재고와 최근 4주 판매를 비교해 재고 이동 추천을 보여 줍니다. <b>매주 화요일</b>에 올려 주세요. (매장코드·상품코드·재고수량 열이 있어야 합니다)</p>
  <div class="box"><span class="muted">지금 매장별 재고 자료</span><span id="k-current">확인하는 중…</span></div>
  <label class="drop" for="kfile"><b id="kdrop-title">매장별 재고 엑셀 고르기</b><span class="muted" id="kdrop-sub">.xlsx 파일 하나</span><input id="kfile" type="file" accept=".xlsx" hidden></label>
  <button id="ksend" type="button" disabled>매장별 재고 올리기</button>
  <div class="box" id="kresult" hidden></div>
  <h1 style="font-size:19px;margin-top:14px">지난달 자료 채우기 (마일리지 · 지난달 다시 보기)</h1>
  <p class="muted">이번 달 마일리지는 맨 위 판매정보현황을 올리면 자동으로 들어갑니다. <b>지난달 이전</b>의 판매정보현황 엑셀을 여기에 올리면 <b>마일리지</b>와 <b>아이템별·회원 하루 매출, 시간대 매출</b>만 가져와, 마일리지 월간·연간 화면과 아이템별 작년 비교, 대시보드에서 지난달을 골라 볼 때의 주별·시간대 화면에 씁니다. 예를 들어 2027년 1월에는 2026년 1월 엑셀을 올리면 됩니다. 매출 합계는 바뀌지 않습니다. 같은 달을 다시 올리면 새 자료로 바뀝니다.</p>
  <label class="drop" for="gfile"><b id="gdrop-title">지난달 판매정보현황 고르기</b><span class="muted" id="gdrop-sub">.xlsx 여러 개 가능</span><input id="gfile" type="file" accept=".xlsx" multiple hidden></label>
  <button id="gsend" type="button" disabled>지난달 자료 올리기</button>
  <div class="box" id="gresult" hidden></div>
  <h1 style="font-size:19px;margin-top:14px">상품 마스터 (시즌 발주·입고)</h1>
  <p class="muted"><b>시즌 발주·입고 엑셀</b>(PLC·Style NO.·Description·판매가 열)을 올리면, 창고 재고 조회에 <b>한글 상품명·판매가·품번(PLC)</b>이 함께 표시됩니다. 26FW·26SS처럼 시즌별로 여러 개를 올리면 쌓이고, 같은 품번은 새 파일로 갱신됩니다.</p>
  <div class="box"><span class="muted">지금 상품 마스터</span><span id="s-current">확인하는 중…</span></div>
  <label class="drop" for="sfile"><b id="sdrop-title">시즌 발주 엑셀 고르기</b><span class="muted" id="sdrop-sub">.xlsx 여러 개 가능</span><input id="sfile" type="file" accept=".xlsx" multiple hidden></label>
  <button id="ssend" type="button" disabled>상품 마스터 올리기</button>
  <div class="box" id="sresult" hidden></div>
  <h1 style="font-size:19px;margin-top:14px">상품 평가 (매장 조사)</h1>
  <p class="muted">매장 조사 앱에서 내려받은 <b>상품 평가 원본 엑셀</b>(품번·고객반응·판매반응·장단점·메모 열)을 올리면, 대시보드에서 <b>상품 사진에 마우스를 올릴 때</b> 그 상품의 평가 요약이 뜹니다. 품번별로 평균 반응·판매반응·주요 사유·대표 메모를 집계합니다.</p>
  <div class="box"><span class="muted">지금 상품 평가</span><span id="e-current">확인하는 중…</span></div>
  <label class="drop" for="efile"><b id="edrop-title">평가 엑셀 고르기</b><span class="muted" id="edrop-sub">.xlsx 파일 하나</span><input id="efile" type="file" accept=".xlsx" hidden></label>
  <button id="esend" type="button" disabled>상품 평가 올리기</button>
  <div class="box" id="eresult" hidden></div>
  <h1 style="font-size:19px;margin-top:14px">제품 사진</h1>
  <p class="muted">파일 이름 안에 <b>ITEM번호 다섯 자리</b>가 있으면 됩니다(예: <b>FJ_43232_01.png</b>, <b>56968.jpg</b>). 사진 폴더를 통째로 올리면, 어패럴·골프화 분석 탭 품번 옆에 사진이 붙습니다. ITEM번호마다 대표 사진 한 장(_sw 사진, 없으면 _01처럼 가장 작은 번호)만 올리고, 품번 하나에 색상(ITEM번호)이 여러 개면 매출이 가장 큰 색상 사진을 씁니다. 사진은 올리면서 작게 줄이고, 같은 이름은 새 사진으로 바뀝니다.</p>
  <div class="box"><span class="muted">지금 올라 있는 사진</span><span id="p-current">확인하는 중…</span></div>
  <label class="drop" id="pdrop" for="pfile"><b id="pdrop-title">사진 폴더를 여기로 끌어다 놓거나, 눌러서 사진을 고르세요</b><span class="muted" id="pdrop-sub">폴더째 끌어다 놓기 · 여러 장 · zip 모두 됩니다 (.jpg · .png · .webp · .zip)</span><input id="pfile" type="file" accept="image/*,.zip" multiple hidden></label>
  <p class="muted" style="text-align:center"><a href="#" id="pfile-btn">파일 추가</a> · <a href="#" id="pfolder-btn">폴더 추가</a> · <a href="#" id="pclear">모두 비우기</a><input id="pfolder" type="file" webkitdirectory directory multiple hidden></p>
  <p class="muted" id="plist" hidden></p>
  <button id="psend" type="button" disabled>사진 올리기</button>
  <div class="box" id="presult" hidden></div>
  <p class="muted"><a href="/">대시보드로 돌아가기</a> · <a href="/links">매장 공유 링크</a> · <a href="/logout">로그아웃</a></p>
</main>
<script src="https://cdnjs.cloudflare.com/ajax/libs/jszip/3.10.1/jszip.min.js"></script>
<script>
const $ = (id) => document.getElementById(id);
let picked = null;
const fmt = (m) => m ? m.first + ' ~ ' + m.last + ' · ' + m.rows.toLocaleString('ko-KR') + '줄 · 매장 ' + m.stores + '곳 · 순매출 ' + (m.net / 1e8).toFixed(2) + '억원' : '';
function showCurrent() {
  fetch('/data/meta.json', { cache: 'no-store' }).then((r) => r.ok ? r.json() : null).then((m) => {
    $('current-text').textContent = m && m.last ? fmt(m) + ' (올린 시각 ' + new Date(m.uploaded_at).toLocaleString('ko-KR') + ')' : '아직 올린 자료가 없습니다. 저장소에 들어 있는 기본 자료를 보여 주고 있습니다.';
  }).catch(() => { $('current-text').textContent = '확인하지 못했습니다.'; });
}
function pick(f) {
  if (!f) return;
  if (!/\\.xlsx$/i.test(f.name)) { $('drop-sub').textContent = '.xlsx 파일만 올릴 수 있습니다.'; return; }
  picked = f;
  $('drop-title').textContent = f.name;
  $('drop-sub').textContent = (f.size / 1024 / 1024).toFixed(1) + 'MB · 다른 파일을 고르려면 다시 누르세요';
  $('send').disabled = false;
}
$('file').addEventListener('change', (e) => pick(e.target.files[0]));
const drop = $('drop');
['dragenter', 'dragover'].forEach((t) => drop.addEventListener(t, (e) => { e.preventDefault(); drop.classList.add('over'); }));
['dragleave', 'drop'].forEach((t) => drop.addEventListener(t, (e) => { e.preventDefault(); drop.classList.remove('over'); }));
drop.addEventListener('drop', (e) => pick(e.dataTransfer.files[0]));
$('send').addEventListener('click', async () => {
  if (!picked) return;
  $('send').disabled = true; $('send').textContent = '처리하는 중… (30초쯤 걸립니다)';
  const box = $('result'); box.hidden = true;
  try {
    const r = await fetch('/api/upload', { method: 'POST', headers: { 'Content-Type': 'application/octet-stream', 'X-File-Name': encodeURIComponent(picked.name) }, body: picked });
    const d = await r.json().catch(() => ({ ok: false, message: '서버 응답을 읽지 못했습니다.' }));
    box.replaceChildren();
    const head = document.createElement('span'); head.className = d.ok ? 'ok' : 'bad';
    head.textContent = d.ok ? '대시보드를 갱신했습니다.' : '올리지 못했습니다.';
    const body = document.createElement('span');
    body.textContent = d.ok ? fmt(d) : (d.message || '다시 시도해 주세요.');
    box.append(head, body);
    if (d.ok && d.rolled_month) { const w = document.createElement('span'); w.className = 'muted'; w.textContent = '새 달 자료라서 ' + d.rolled_month + ' 자료를 월별 기록에 옮겨 두었습니다.'; box.appendChild(w); }
    if (d.ok && !d.persistent) { const w = document.createElement('span'); w.className = 'muted'; w.textContent = '주의: 저장 공간(Volume)이 연결되지 않아, 사이트가 다시 배포되면 이 자료가 사라집니다.'; box.appendChild(w); }
    if (d.ok) { const a = document.createElement('a'); a.href = '/'; a.textContent = '대시보드 보기'; box.appendChild(a); }
    box.hidden = false;
    showCurrent();
  } catch (e) {
    box.textContent = '연결이 끊겼습니다. 다시 올려 주세요.'; box.hidden = false;
  }
  $('send').textContent = '올리고 대시보드 갱신'; $('send').disabled = false;
});
showCurrent();
let mpicked = null;
function showMgr() {
  fetch('/data/managers.csv', { cache: 'no-store' }).then((r) => r.text()).then((t) => {
    const rows = t.trim().split('\\n').slice(1).filter(Boolean);
    const m = new Set(rows.map((l) => l.split(',').pop()));
    $('mgr-current').textContent = rows.length ? '매장 ' + rows.length + '곳 · 담당자 ' + m.size + '명' : '아직 올린 담당자 자료가 없습니다.';
  }).catch(() => { $('mgr-current').textContent = '확인하지 못했습니다.'; });
}
$('mfile').addEventListener('change', (e) => {
  const f = e.target.files[0]; if (!f) return;
  if (!/\\.xlsx$/i.test(f.name)) { $('mdrop-sub').textContent = '.xlsx 파일만 올릴 수 있습니다.'; return; }
  mpicked = f; $('mdrop-title').textContent = f.name; $('mdrop-sub').textContent = '다른 파일을 고르려면 다시 누르세요'; $('msend').disabled = false;
});
$('msend').addEventListener('click', async () => {
  if (!mpicked) return;
  $('msend').disabled = true;
  const box = $('mresult'); box.replaceChildren();
  try {
    const r = await fetch('/api/upload', { method: 'POST', headers: { 'Content-Type': 'application/octet-stream', 'X-Kind': 'managers', 'X-File-Name': encodeURIComponent(mpicked.name) }, body: mpicked });
    const d = await r.json().catch(() => ({ ok: false, message: '서버 응답을 읽지 못했습니다.' }));
    const head = document.createElement('span'); head.className = d.ok ? 'ok' : 'bad';
    head.textContent = d.ok ? '담당자 자료를 올렸습니다. 매장 ' + d.stores + '곳 · 담당자 ' + d.managers + '명' : (d.message || '올리지 못했습니다.');
    box.appendChild(head);
    if (d.ok && !d.persistent) { const w = document.createElement('span'); w.className = 'muted'; w.textContent = '주의: 저장 공간(Volume)이 연결되지 않아, 사이트가 다시 배포되면 담당자 자료도 사라집니다.'; box.appendChild(w); }
  } catch (e) { box.textContent = '연결이 끊겼습니다. 다시 올려 주세요.'; }
  box.hidden = false; $('msend').disabled = false; showMgr();
});
showMgr();
let cpicked = null;
try { const d = new Date(); $('cmonth').value = d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0'); } catch (e) {}
function showComp() {
  fetch('/data/competitors.csv', { cache: 'no-store' }).then((r) => r.text()).then((t) => {
    const rows = t.trim().split('\\n').slice(1).filter(Boolean), ms = [...new Set(rows.map((l) => l.slice(0, 7)))].sort();
    const g = [...new Set(rows.map((l) => l.split(',')[1]))].join('·');
    $('c-current').textContent = rows.length ? g + ' · ' + ms[0] + ' ~ ' + ms[ms.length - 1] + ' · ' + rows.length.toLocaleString('ko-KR') + '줄' : '아직 올린 경쟁 브랜드 자료가 없습니다.';
  }).catch(() => { $('c-current').textContent = '확인하지 못했습니다.'; });
}
$('cfile').addEventListener('change', (e) => {
  cpicked = [...e.target.files].filter((f) => /\\.xlsx$/i.test(f.name));
  if (!cpicked.length) { $('cdrop-sub').textContent = '.xlsx 파일만 올릴 수 있습니다.'; $('csend').disabled = true; return; }
  $('cdrop-title').textContent = cpicked.length === 1 ? cpicked[0].name : cpicked.length + '개 파일'; $('cdrop-sub').textContent = '다른 파일을 고르려면 다시 누르세요'; $('csend').disabled = false;
});
$('csend').addEventListener('click', async () => {
  if (!cpicked || !cpicked.length) return;
  $('csend').disabled = true;
  const box = $('cresult'); box.replaceChildren(); box.hidden = false;
  let okN = 0; const fails = [], brandsAll = new Set(); let months = [], groups = new Set(), persistent = true;
  for (let i = 0; i < cpicked.length; i++) {
    const f = cpicked[i]; $('csend').textContent = '처리하는 중… ' + (i + 1) + ' / ' + cpicked.length;
    try {
      const r = await fetch('/api/upload', { method: 'POST', headers: { 'Content-Type': 'application/octet-stream', 'X-Kind': 'competitors', 'X-File-Name': encodeURIComponent(f.name), 'X-Period': ($('cmonth').value || '') }, body: f });
      const d = await r.json().catch(() => ({ ok: false }));
      if (d.ok) { okN++; (d.brands || []).forEach((b) => brandsAll.add(b)); (d.groups || []).forEach((g) => groups.add(g)); months = d.months || months; persistent = d.persistent; }
      else fails.push(f.name + (d.message ? ' (' + d.message + ')' : ''));
    } catch (e) { fails.push(f.name + ' (연결 끊김)'); }
  }
  const head = document.createElement('span'); head.className = okN ? 'ok' : 'bad';
  head.textContent = okN ? '경쟁 브랜드 자료 ' + okN + '개 파일 반영 · ' + [...groups].join('·') + ' ' + (months[0] || '') + ' · 브랜드 ' + brandsAll.size + '개' : '올리지 못했습니다.';
  box.appendChild(head);
  if (brandsAll.size) { const w = document.createElement('span'); w.className = 'muted'; w.textContent = '반영된 브랜드: ' + [...brandsAll].slice(0, 30).join(', ') + ([...brandsAll].length > 30 ? ' …' : ''); box.appendChild(w); }
  if (fails.length) { const w = document.createElement('span'); w.className = 'muted'; w.textContent = '못 읽은 파일: ' + fails.slice(0, 10).join(' / '); box.appendChild(w); }
  if (okN && !persistent) { const w = document.createElement('span'); w.className = 'muted'; w.textContent = '주의: 저장 공간(Volume)이 연결되지 않아, 다시 배포되면 이 자료가 사라집니다.'; box.appendChild(w); }
  $('csend').disabled = false; $('csend').textContent = '경쟁 브랜드 자료 올리기'; if (okN) cpicked = []; showComp();
});
showComp();
// 물류(창고) 재고
let wpicked = null;
function showWh() {
  fetch('/api/warehouse', { cache: 'no-store' }).then((r) => r.json()).then((d) => {
    $('w-current').textContent = d && d.items ? d.items.toLocaleString('ko-KR') + '품번 · 기준 ' + (d.asof || '미상') + (d.uploaded_at ? ' · 올린 시각 ' + new Date(d.uploaded_at).toLocaleString('ko-KR') : '') : '아직 올린 창고 재고 자료가 없습니다.';
  }).catch(() => { $('w-current').textContent = '확인하지 못했습니다.'; });
}
$('wfile').addEventListener('change', (e) => {
  const f = e.target.files[0];
  if (!f || !/\\.xlsx$/i.test(f.name)) { $('wdrop-sub').textContent = '.xlsx 파일만 올릴 수 있습니다.'; $('wsend').disabled = true; return; }
  wpicked = f; $('wdrop-title').textContent = f.name; $('wdrop-sub').textContent = (f.size / 1024 / 1024).toFixed(1) + 'MB · 다른 파일을 고르려면 다시 누르세요'; $('wsend').disabled = false;
});
$('wsend').addEventListener('click', async () => {
  if (!wpicked) return;
  $('wsend').disabled = true; $('wsend').textContent = '처리하는 중…';
  const box = $('wresult'); box.replaceChildren(); box.hidden = false;
  try {
    const r = await fetch('/api/upload', { method: 'POST', headers: { 'Content-Type': 'application/octet-stream', 'X-Kind': 'warehouse', 'X-File-Name': encodeURIComponent(wpicked.name) }, body: wpicked });
    const d = await r.json().catch(() => ({ ok: false, message: '서버 응답을 읽지 못했습니다.' }));
    const head = document.createElement('span'); head.className = d.ok ? 'ok' : 'bad';
    head.textContent = d.ok ? '창고 재고를 올렸습니다. ' + d.items.toLocaleString('ko-KR') + '품번 · 기준 ' + (d.asof || '미상') + ' · ' + (d.brands || []).join('·') : (d.message || '올리지 못했습니다.');
    box.appendChild(head);
    if (d.ok && !d.persistent) { const w = document.createElement('span'); w.className = 'muted'; w.textContent = '주의: 저장 공간(Volume)이 연결되지 않아, 다시 배포되면 이 자료가 사라집니다.'; box.appendChild(w); }
  } catch (e) { box.textContent = '연결이 끊겼습니다. 다시 올려 주세요.'; }
  $('wsend').disabled = false; $('wsend').textContent = '창고 재고 올리기'; if (wpicked) wpicked = null; showWh();
});
showWh();
// 매장별 재고 (주간 로테이션 RT)
let kpicked = null;
function showK() {
  fetch('/api/stock', { cache: 'no-store' }).then((r) => r.json()).then((d) => {
    $('k-current').textContent = d && d.items ? d.items.toLocaleString('ko-KR') + '줄 · 매장 ' + (d.stores || '?') + '곳' + (d.uploaded_at ? ' · 올린 시각 ' + new Date(d.uploaded_at).toLocaleString('ko-KR') : '') : '아직 올린 매장별 재고 자료가 없습니다.';
  }).catch(() => { $('k-current').textContent = '확인하지 못했습니다.'; });
}
$('kfile').addEventListener('change', (e) => {
  const f = e.target.files[0];
  if (!f || !/\\.xlsx$/i.test(f.name)) { $('kdrop-sub').textContent = '.xlsx 파일만 올릴 수 있습니다.'; $('ksend').disabled = true; return; }
  kpicked = f; $('kdrop-title').textContent = f.name; $('kdrop-sub').textContent = (f.size / 1024 / 1024).toFixed(1) + 'MB · 다른 파일을 고르려면 다시 누르세요'; $('ksend').disabled = false;
});
$('ksend').addEventListener('click', async () => {
  if (!kpicked) return;
  $('ksend').disabled = true; $('ksend').textContent = '처리하는 중… (큰 파일은 시간이 걸려요)';
  const box = $('kresult'); box.replaceChildren(); box.hidden = false;
  try {
    const r = await fetch('/api/upload', { method: 'POST', headers: { 'Content-Type': 'application/octet-stream', 'X-Kind': 'stock', 'X-File-Name': encodeURIComponent(kpicked.name) }, body: kpicked });
    const d = await r.json().catch(() => ({ ok: false, message: '서버 응답을 읽지 못했습니다.' }));
    const head = document.createElement('span'); head.className = d.ok ? 'ok' : 'bad';
    head.textContent = d.ok ? '매장별 재고를 올렸습니다. ' + d.items.toLocaleString('ko-KR') + '줄 · 매장 ' + d.stores + '곳 · 이동추천 ' + (d.moves || 0).toLocaleString('ko-KR') + '건' : (d.message || '올리지 못했습니다.');
    box.appendChild(head);
    if (d.ok && !d.persistent) { const w = document.createElement('span'); w.className = 'muted'; w.textContent = '주의: 저장 공간(Volume)이 연결되지 않아, 다시 배포되면 이 자료가 사라집니다.'; box.appendChild(w); }
  } catch (e) { box.textContent = '연결이 끊겼습니다. 다시 올려 주세요.'; }
  $('ksend').disabled = false; $('ksend').textContent = '매장별 재고 올리기'; if (kpicked) kpicked = null; showK();
});
showK();
// 지난달 마일리지
let gpicked = [];
$('gfile').addEventListener('change', (e) => {
  gpicked = [...e.target.files].filter((f) => /\\.xlsx$/i.test(f.name));
  $('gsend').disabled = !gpicked.length;
  if (!gpicked.length) { $('gdrop-sub').textContent = '.xlsx 파일만 올릴 수 있습니다.'; return; }
  $('gdrop-title').textContent = gpicked.length === 1 ? gpicked[0].name : gpicked.length + '개 파일'; $('gdrop-sub').textContent = '다른 파일을 고르려면 다시 누르세요';
});
$('gsend').addEventListener('click', async () => {
  const box = $('gresult'); box.replaceChildren(); box.hidden = false; $('gsend').disabled = true;
  for (let i = 0; i < gpicked.length; i++) {
    $('gsend').textContent = '처리하는 중… (' + (i + 1) + '/' + gpicked.length + ')';
    const s = document.createElement('span');
    try {
      const r = await fetch('/api/upload', { method: 'POST', headers: { 'Content-Type': 'application/octet-stream', 'X-Kind': 'mileage', 'X-File-Name': encodeURIComponent(gpicked[i].name) }, body: gpicked[i] });
      const d = await r.json().catch(() => ({ ok: false, message: '서버 응답을 읽지 못했습니다.' }));
      s.className = d.ok ? 'ok' : 'bad';
      s.textContent = d.ok ? d.months.join(', ') + ' 자료를 넣었습니다. 마일리지 적립 ' + Math.round(d.earned / 1e4).toLocaleString('ko-KR') + '만원 · 사용 ' + Math.round(d.used / 1e4).toLocaleString('ko-KR') + '만원' : gpicked[i].name + ': ' + (d.message || '올리지 못했습니다.');
    } catch (e) { s.className = 'bad'; s.textContent = gpicked[i].name + ': 연결이 끊겼습니다. 다시 올려 주세요.'; }
    box.appendChild(s);
  }
  gpicked = []; $('gfile').value = ''; $('gsend').textContent = '지난달 자료 올리기'; $('gdrop-title').textContent = '지난달 판매정보현황 고르기'; $('gdrop-sub').textContent = '.xlsx 여러 개 가능';
});
// 상품 마스터 (시즌 발주·입고)
let spicked = [];
function showMaster() {
  fetch('/api/master', { cache: 'no-store' }).then((r) => r.json()).then((d) => {
    $('s-current').textContent = d && d.items ? d.items.toLocaleString('ko-KR') + '품번 · ' + (d.seasons || []).join('·') + (d.uploaded_at ? ' · 올린 시각 ' + new Date(d.uploaded_at).toLocaleString('ko-KR') : '') : '아직 올린 상품 마스터가 없습니다.';
  }).catch(() => { $('s-current').textContent = '확인하지 못했습니다.'; });
}
$('sfile').addEventListener('change', (e) => {
  spicked = [...e.target.files].filter((f) => /\\.xlsx$/i.test(f.name));
  if (!spicked.length) { $('sdrop-sub').textContent = '.xlsx 파일만 올릴 수 있습니다.'; $('ssend').disabled = true; return; }
  $('sdrop-title').textContent = spicked.length === 1 ? spicked[0].name : spicked.length + '개 파일'; $('sdrop-sub').textContent = '다른 파일을 고르려면 다시 누르세요'; $('ssend').disabled = false;
});
$('ssend').addEventListener('click', async () => {
  if (!spicked.length) return;
  $('ssend').disabled = true;
  const box = $('sresult'); box.replaceChildren(); box.hidden = false;
  let okN = 0, total = 0; const fails = [], seasonsAll = new Set(); let persistent = true;
  for (let i = 0; i < spicked.length; i++) {
    const f = spicked[i]; $('ssend').textContent = '처리하는 중… ' + (i + 1) + ' / ' + spicked.length;
    try {
      const r = await fetch('/api/upload', { method: 'POST', headers: { 'Content-Type': 'application/octet-stream', 'X-Kind': 'master', 'X-File-Name': encodeURIComponent(f.name) }, body: f });
      const d = await r.json().catch(() => ({ ok: false }));
      if (d.ok) { okN++; total = d.total; (d.seasons || []).forEach((s) => seasonsAll.add(s)); persistent = d.persistent; }
      else fails.push(f.name + (d.message ? ' (' + d.message + ')' : ''));
    } catch (e) { fails.push(f.name + ' (연결 끊김)'); }
  }
  const head = document.createElement('span'); head.className = okN ? 'ok' : 'bad';
  head.textContent = okN ? '상품 마스터 ' + okN + '개 파일 반영 · 전체 ' + total.toLocaleString('ko-KR') + '품번 · ' + [...seasonsAll].join('·') : '올리지 못했습니다.';
  box.appendChild(head);
  if (fails.length) { const w = document.createElement('span'); w.className = 'muted'; w.textContent = '못 읽은 파일: ' + fails.slice(0, 10).join(' / '); box.appendChild(w); }
  if (okN && !persistent) { const w = document.createElement('span'); w.className = 'muted'; w.textContent = '주의: 저장 공간(Volume)이 연결되지 않아, 다시 배포되면 이 자료가 사라집니다.'; box.appendChild(w); }
  $('ssend').disabled = false; $('ssend').textContent = '상품 마스터 올리기'; if (okN) spicked = []; showMaster();
});
showMaster();
// 상품 평가 (매장 조사)
let epicked = null;
function showEval() {
  fetch('/api/evals', { cache: 'no-store' }).then((r) => r.json()).then((d) => {
    $('e-current').textContent = d && d.items ? d.items.toLocaleString('ko-KR') + '품번 · 기준 ' + (d.asof || '미상') : '아직 올린 상품 평가가 없습니다.';
  }).catch(() => { $('e-current').textContent = '확인하지 못했습니다.'; });
}
$('efile').addEventListener('change', (e) => {
  const f = e.target.files[0];
  if (!f || !/\\.xlsx$/i.test(f.name)) { $('edrop-sub').textContent = '.xlsx 파일만 올릴 수 있습니다.'; $('esend').disabled = true; return; }
  epicked = f; $('edrop-title').textContent = f.name; $('edrop-sub').textContent = (f.size / 1024 / 1024).toFixed(1) + 'MB · 다른 파일을 고르려면 다시 누르세요'; $('esend').disabled = false;
});
$('esend').addEventListener('click', async () => {
  if (!epicked) return;
  $('esend').disabled = true; $('esend').textContent = '처리하는 중…';
  const box = $('eresult'); box.replaceChildren(); box.hidden = false;
  try {
    const r = await fetch('/api/upload', { method: 'POST', headers: { 'Content-Type': 'application/octet-stream', 'X-Kind': 'evals', 'X-File-Name': encodeURIComponent(epicked.name) }, body: epicked });
    const d = await r.json().catch(() => ({ ok: false, message: '서버 응답을 읽지 못했습니다.' }));
    const head = document.createElement('span'); head.className = d.ok ? 'ok' : 'bad';
    head.textContent = d.ok ? '상품 평가를 올렸습니다. ' + d.items.toLocaleString('ko-KR') + '품번 · 기준 ' + (d.asof || '미상') : (d.message || '올리지 못했습니다.');
    box.appendChild(head);
    if (d.ok && !d.persistent) { const w = document.createElement('span'); w.className = 'muted'; w.textContent = '주의: 저장 공간(Volume)이 연결되지 않아, 다시 배포되면 이 자료가 사라집니다.'; box.appendChild(w); }
  } catch (e) { box.textContent = '연결이 끊겼습니다. 다시 올려 주세요.'; }
  $('esend').disabled = false; $('esend').textContent = '상품 평가 올리기'; if (epicked) epicked = null; showEval();
});
showEval();
// 제품 사진
let ppicked = [], known = null;
// 파일 이름에서 ITEM번호 찾기: 이름 안의 다섯 자리 숫자(FJ_43232_01.png → 43232), 없으면 이름 첫 덩어리
const baseOf = (name) => name.split('/').pop().replace(/[.][^.]+$/, '').trim();
const keyOf = (name) => { const b = baseOf(name), m = b.match(/(^|[^0-9])([0-9]{5})([^0-9]|$)/); return (m ? m[2] : b.split(/[ _]/)[0]).toUpperCase(); };
// 같은 ITEM번호 사진이 여러 장이면 대표 한 장: _sw 사진, 없으면 _01 같은 가장 작은 번호
const rankOf = (name) => { const b = baseOf(name).toLowerCase(), k = keyOf(name).toLowerCase(), rest = b.slice(b.indexOf(k) + k.length); if (/sw|swatch/.test(rest)) return -1; const n = rest.match(/[0-9]+/); return n ? +n[0] : 0; };
function showPhotos() {
  Promise.all([fetch('/api/photos', { cache: 'no-store' }).then((r) => r.json()), fetch('/data/item_map.csv', { cache: 'no-store' }).then((r) => (r.ok ? r.text() : ''))]).then(([p, t]) => {
    known = new Set(t.trim().split('\\n').slice(1).map((l) => (l.split(',')[1] || '').toUpperCase()));
    const n = p.items.length, hit = p.items.filter((k) => known.has(k)).length;
    $('p-current').textContent = n ? '사진 ' + n.toLocaleString('ko-KR') + '장 · ERP ITEM번호와 맞는 사진 ' + hit.toLocaleString('ko-KR') + '장' : '아직 올린 사진이 없습니다.';
  }).catch(() => { $('p-current').textContent = '확인하지 못했습니다.'; });
}
async function shrink(blob) {
  const img = await createImageBitmap(blob), k = Math.min(1, 480 / Math.max(img.width, img.height));
  const c = document.createElement('canvas'); c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
  const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.drawImage(img, 0, 0, c.width, c.height);
  return new Promise((ok) => c.toBlob(ok, 'image/jpeg', 0.85));
}
// 고른 사진은 계속 더해집니다(파일 추가·폴더 추가·끌어다 놓기). 올리고 나면 비웁니다.
function showPicked() {
  const imgs = ppicked.filter((f) => !/[.]zip$/i.test(f.name)), zips = ppicked.length - imgs.length, keys = new Set(imgs.map((f) => keyOf(f.name)));
  if (!ppicked.length) { $('pdrop-title').textContent = '사진 폴더를 여기로 끌어다 놓거나, 눌러서 사진을 고르세요'; $('pdrop-sub').textContent = '폴더째 끌어다 놓기 · 여러 장 · zip 모두 됩니다 (.jpg · .png · .webp · .zip)'; $('psend').disabled = true; $('plist').hidden = true; return; }
  $('pdrop-title').textContent = '사진 ' + imgs.length.toLocaleString('ko-KR') + '장' + (zips ? ' + zip ' + zips + '개' : '') + ' · ITEM번호 ' + keys.size.toLocaleString('ko-KR') + '개';
  $('pdrop-sub').textContent = '더 넣으려면 다시 누르거나 끌어다 놓으세요 (아래 파일 추가 · 폴더 추가)'; $('psend').disabled = false;
  const ks = [...keys].sort(); $('plist').textContent = '고른 ITEM번호: ' + ks.slice(0, 40).join(', ') + (ks.length > 40 ? ' … 외 ' + (ks.length - 40) + '개' : ''); $('plist').hidden = !ks.length;
}
function pickPhotos(files) {
  const seen = new Set(ppicked.map((f) => (f.webkitRelativePath || f.name) + '|' + f.size));
  for (const f of files) {
    if (!/[.](jpe?g|png|webp|gif|bmp|zip)$/i.test(f.name) || /^[.]/.test(f.name)) continue;
    const k = (f.webkitRelativePath || f.name) + '|' + f.size; if (seen.has(k)) continue; seen.add(k); ppicked.push(f);
  }
  showPicked();
}
$('pfile').addEventListener('change', (e) => { pickPhotos([...e.target.files]); e.target.value = ''; });
$('pfolder').addEventListener('change', (e) => { pickPhotos([...e.target.files]); e.target.value = ''; });
$('pfile-btn').addEventListener('click', (e) => { e.preventDefault(); $('pfile').click(); });
$('pfolder-btn').addEventListener('click', (e) => { e.preventDefault(); $('pfolder').click(); });
$('pclear').addEventListener('click', (e) => { e.preventDefault(); ppicked = []; showPicked(); });
// 폴더째 끌어다 놓기: 하위 폴더까지 사진을 모읍니다
const readAll = (entry) => new Promise((ok) => {
  if (entry.isFile) return entry.file((f) => ok([f]), () => ok([]));
  const rd = entry.createReader(), out = [];
  const next = () => rd.readEntries(async (es) => { if (!es.length) return ok((await Promise.all(out.map(readAll))).flat()); out.push(...es); next(); }, () => ok([]));
  next();
});
const pd = $('pdrop');
['dragenter', 'dragover'].forEach((t) => pd.addEventListener(t, (e) => { e.preventDefault(); pd.classList.add('over'); }));
pd.addEventListener('dragleave', () => pd.classList.remove('over'));
pd.addEventListener('drop', async (e) => {
  e.preventDefault(); pd.classList.remove('over');
  const items = [...(e.dataTransfer.items || [])].map((i) => i.webkitGetAsEntry && i.webkitGetAsEntry()).filter(Boolean);
  pickPhotos(items.length ? (await Promise.all(items.map(readAll))).flat() : [...e.dataTransfer.files]);
});
$('psend').addEventListener('click', async () => {
  if (!ppicked.length) return;
  $('psend').disabled = true;
  const box = $('presult'); box.replaceChildren(); box.hidden = false;
  const prog = document.createElement('span'); box.appendChild(prog);
  const list = [];
  for (const f of ppicked) {
    if (/\\.zip$/i.test(f.name)) {
      if (!window.JSZip) { prog.textContent = 'zip을 여는 도구를 불러오지 못했습니다. 사진 파일을 직접 골라 주세요.'; continue; }
      const z = await JSZip.loadAsync(f);
      for (const [n, ent] of Object.entries(z.files)) if (!ent.dir && /\\.(jpe?g|png|webp|gif|bmp)$/i.test(n) && !/(^|\\/)(__MACOSX|\\.)/.test(n)) list.push({ name: n, get: () => ent.async('blob') });
    } else if (/^image\\//.test(f.type) || /\\.(jpe?g|png|webp|gif|bmp)$/i.test(f.name)) list.push({ name: f.name, get: async () => f });
  }
  const best = new Map();
  for (const it of list) { const k = keyOf(it.name), o = best.get(k); if (!o || rankOf(it.name) < rankOf(o.name)) best.set(k, it); }
  const total = list.length; list.length = 0; list.push(...best.values());
  let ok = 0, fail = [], unk = [];
  for (let i = 0; i < list.length; i++) {
    const it = list[i], key = keyOf(it.name);
    $('psend').textContent = '올리는 중… ' + (i + 1) + ' / ' + list.length;
    try {
      if (!/^[A-Z0-9-]{3,30}$/.test(key)) throw new Error('이름');
      const j = await shrink(await it.get());
      const r = await fetch('/api/photo', { method: 'POST', headers: { 'Content-Type': 'image/jpeg', 'X-Item-No': key }, body: j });
      const d = await r.json(); if (!d.ok) throw new Error(d.message);
      ok++; if (known && !known.has(key)) unk.push(key);
    } catch (e) { fail.push(it.name.split('/').pop()); }
  }
  prog.className = ok ? 'ok' : 'bad';
  prog.textContent = list.length ? '사진 ' + total + '장에서 ITEM번호 ' + list.length + '개를 찾아 대표 사진 ' + ok + '장을 올렸습니다.' + (fail.length ? ' 못 올린 사진 ' + fail.length + '장.' : '') : '사진 파일을 찾지 못했습니다.';
  if (unk.length) { const w = document.createElement('span'); w.className = 'muted'; w.textContent = 'ERP 판매 자료에 없는 ITEM번호 ' + unk.length + '개(아직 안 팔렸거나 이름이 다름): ' + unk.slice(0, 15).join(', ') + (unk.length > 15 ? ' …' : ''); box.appendChild(w); }
  if (fail.length) { const w = document.createElement('span'); w.className = 'muted'; w.textContent = '못 올린 사진: ' + fail.slice(0, 15).join(', ') + (fail.length > 15 ? ' …' : '') + ' (파일 이름이 ITEM번호인지, 사진 파일이 맞는지 확인해 주세요)'; box.appendChild(w); }
  $('psend').textContent = '사진 올리기'; if (ok && !fail.length) ppicked = []; showPicked(); showPhotos();
});
showPhotos();
</script>
</body>
</html>`;
}

http.createServer((req, res) => {
  // 보안 헤더(모든 응답): 클릭재킹·MIME 스니핑 방지 + 리퍼러 최소화
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  let pathname, query;
  try {
    const u = new URL(req.url, 'http://localhost');
    pathname = decodeURIComponent(u.pathname); query = u.searchParams;
  } catch {
    res.writeHead(400);
    return res.end();
  }

  if (pathname === '/login') {
    if (req.method === 'POST') return handleLogin(req, res);
    if (loggedIn(req)) { res.writeHead(303, { Location: '/' }); return res.end(); }
    return send(res, 200, loginPage(''));
  }
  if (pathname === '/logout') {
    res.writeHead(303, { 'Set-Cookie': `${COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`, Location: '/login' });
    return res.end();
  }
  if (pathname === '/api/upload' && req.method === 'POST' && uploadKey && req.headers['x-upload-key']) {
    if (!same(req.headers['x-upload-key'], uploadKey)) return json(res, 401, { ok: false, message: '업로드 키가 맞지 않습니다.' });
    return handleUpload(req, res, 'api', (['managers', 'competitors', 'warehouse', 'master', 'evals', 'stock', 'mileage'].includes(req.headers['x-kind']) ? req.headers['x-kind'] : 'sales'));
  }
  // 매일 아침 리포트 링크: /report/<비밀 주소> — 로그인 없이 회사 전체 매출 요약만 (읽기 전용, /links에서 복사·재발급)
  const rm = pathname.match(/^\/report\/([A-Za-z0-9_-]{43})$/);
  if (rm && req.method === 'GET') {
    const h = { 'X-Robots-Tag': 'noindex, nofollow', 'Referrer-Policy': 'no-referrer' }, ip = clientIp(req);
    if (blocked(ip)) return send(res, 429, '잠시 뒤에 다시 시도해 주세요.', h);
    if (!same(rm[1], DS.linkToken(dataDir))) { recordFailure(ip); return send(res, 404, '링크가 맞지 않거나 새로 바뀌었습니다.', h); }
    try {
      const r = DS.build(loadCsv, loadTargets(), new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10));
      if (!r) return send(res, 404, '매출 자료가 없습니다.', h);
      return query.get('format') === 'json' ? json(res, 200, { ...r, uploaded_at: (readMeta() || {}).uploaded_at || null }) : send(res, 200, DS.toText(r), { ...h, 'Content-Type': 'text/plain; charset=utf-8' });
    } catch (e) { console.error('매출 리포트 실패:', e.message); return send(res, 500, '리포트를 만들지 못했습니다.', h); }
  }
  // 탭 아이콘은 로그인 전에도 보이게
  if (/^\/(favicon\.ico|favicon-32\.png|apple-touch-icon\.png|icon-192\.png|app-192\.png|app-512\.png|app-maskable-512\.png|manifest\.webmanifest|sw\.js|login-bg1\.jpg|login-bg2\.jpg|fj-logo-white\.png|fj-logo-dark\.png)$/.test(pathname)) {
    return fs.readFile(path.join(root, pathname), (err, body) => {
      if (err) { res.writeHead(404); return res.end(); }
      const ext = path.extname(pathname), sw = pathname === '/sw.js';
      res.writeHead(200, { 'Content-Type': ext === '.webmanifest' ? 'application/manifest+json; charset=utf-8' : types[ext] || 'image/png', 'Cache-Control': sw || ext === '.webmanifest' ? 'no-cache' : 'public, max-age=86400', ...(sw ? { 'Service-Worker-Allowed': '/' } : {}) }); res.end(body);
    });
  }
  // 매장 공유 링크: /s/<매장코드>/<서명> — 비밀번호 없이 그 매장 자료만
  const sm = pathname.match(/^\/s\/([A-Za-z0-9]{3,20})\/([A-Za-z0-9_-]{10,40})(\/feedback|\/stock|\/display|\/count)?$/);
  if (sm) {
    const h = { 'X-Robots-Tag': 'noindex, nofollow', 'Referrer-Policy': 'no-referrer' };
    if (!SR.verify(SR.getSecret(dataDir), sm[1], sm[2])) return send(res, 404, '<!doctype html><meta charset="utf-8"><p style="font-family:sans-serif;padding:24px">링크가 맞지 않거나 만료되었습니다. 담당자에게 새 링크를 받아 주세요.</p>', h);
    const base = `/s/${sm[1]}/${sm[2]}`;
    if (sm[3] === '/stock') {
      const wh = loadWarehouse(), mst = loadMaster();
      const q = (query.get('q') || '').slice(0, 60), l1 = (query.get('c') || '').slice(0, 20);
      const st = WH.search(wh.rows, { q, l1, limit: 80, master: mst.idx });
      if (query.get('j')) return json(res, 200, { html: SR.stockResults(st), asof: wh.asof });
      return send(res, 200, SR.stockPage(base, { st, q, l1, asof: wh.asof, hasData: wh.rows.length > 0 }), { ...h, 'Cache-Control': 'no-store' });
    }
    if (sm[3] === '/count') {
      const name = (SR.linkStores(loadCsv).find((x) => x.store_code === sm[1]) || {}).store || sm[1];
      const ss = loadStoreStock(sm[1]);
      const photoSet = new Set(listPhotos());
      const pm = SR.productMap(loadCsv, photoSet);
      const info = new Map(); pm.forEach((p) => { const no = (p.v || []).find((x) => x.h) || (p.v || [])[0]; info.set(p.c, { n: p.n, no: no ? no.no : '', l: p.l || '', i: p.i || '', s: p.s || '' }); });
      // rt_moves: 색상·사이즈·상품명 — 품번(product_code)·item_no 양쪽으로 인덱스
      const emPc = new Map(), emItem = new Map();
      SR.table(loadCsv, 'rt_moves.csv').forEach((r) => { const v = { color: r.color || '', size: r.size || '', name: r.name || '' }; if (r.product_code && !emPc.has(r.product_code)) emPc.set(r.product_code, v); if (r.item_no && !emItem.has(r.item_no)) emItem.set(r.item_no, v); });
      // item_map: item_no → product_code (진열현황이 item_no로 저장된 매장 대응)
      const itemToPc = new Map(); SR.table(loadCsv, 'item_map.csv').forEach((r) => { if (r.item_no && !itemToPc.has(r.item_no)) itemToPc.set(r.item_no, r.product_code); });
      // 수량·상품명·분류(line): store_stock(전산재고) / product_store(당월 취급)
      const stockQ = new Map(); ss.rows.forEach((r) => { if (r.product_code) stockQ.set(r.product_code, +r.stock || 0); });
      const psQ = new Map(), psName = new Map(), psLine = new Map();
      SR.table(loadCsv, 'product_store.csv').forEach((r) => { if (r.store_code === sm[1] && r.product_code) { psQ.set(r.product_code, +r.qty || 0); if (r.product_name) psName.set(r.product_code, r.product_name); if (r.line && r.line !== '기타') psLine.set(r.product_code, r.line); } });
      // 코드(품번 또는 item_no)를 상품 정보로 해석 — 매장마다 코드 체계가 달라도 매칭
      const resolve = (code) => {
        const pc = info.has(code) ? code : (itemToPc.get(code) || code);
        const base = info.get(pc) || {}, rt = emItem.get(code) || emPc.get(pc) || {};
        return { name: psName.get(code) || psName.get(pc) || rt.name || base.n || code, color: rt.color || '', size: rt.size || '', line: psLine.get(pc) || base.l || '', item: base.i || '', season: base.s || '', no: photoSet.has(code) ? code : (base.no || '') };
      };
      // 상품 분류: 어패럴 / 어패럴(용품) / 골프화 / 장갑 / 기타 — line 우선, 품명·item 패턴 보정
      const catOf = (g) => {
        const line = g.line, it = (g.item || '').toLowerCase(), s = ((g.name || '') + ' ' + it).toLowerCase();
        if (line === 'Glove' || it === 'glove' || /glove|stasof|weathersof|cabretta|raingrip|pure\s?touch|sofjoy/.test(s)) return '장갑';
        if (line === 'Shoes' || /spike|boa|lace/.test(it) || /\bshoe|hyperflex|premiere|traditions|pro ?sl|contour cas|stratos|quantum|fuel|superlite|flex xp/.test(s)) return '골프화';
        if (it === 'acc' || line === 'Socks' || /\bhat\b|\bcap\b|sock|\bbag\b|boston|pouch|belt|\bball\b|towel|visor|beanie|warmer|wrm|muffler|scarf|head ?cover|wheel|\bneck\b|cooler|umbrella|marker|shoe ?pouch|tote|muff|\bear\b/.test(s)) return '어패럴(용품)';
        if (line === 'J line' || line === 'S(임시)' || /knit|pants|down|coat|skort|shirt|breaker|jacket|vest|polo|hood|sweat|anorak|skirt|base ?layer|jogger|short|wrap|padded|cardigan|piste|crop|leggings|mtm/.test(s)) return '어패럴';
        return '기타';
      };
      // 년차(시즌): 품명 토큰(26FW/25SS…) → season 필드 → 미상
      const yrOf = (g) => {
        let mm = (g.name || '').match(/\b(\d{2})\s?(FW|SS|SP)\b/i);
        if (mm) return mm[1] + mm[2].toUpperCase();
        mm = (g.season || '').match(/(\d{2})(FW|SS|SP|ALL)/i);
        return mm ? mm[1] + mm[2].toUpperCase() : '미상';
      };
      const qtyOf = (c) => stockQ.has(c) ? stockQ.get(c) : (psQ.has(c) ? psQ.get(c) : null);
      // 목록 우선순위: 매장 시점 재고현황(기준재고) → 진열현황 '뽑은 상품' → 당월 취급 품번
      const picked = SR.loadDisplay(dataDir, sm[1]).codes;
      const stockCodes = ss.rows.filter((r) => (+r.stock || 0) > 0).map((r) => r.product_code);
      let codes, listNote;
      if (stockCodes.length) { codes = stockCodes; listNote = '매장 시점 재고현황(기준재고) 전체 품목'; }
      else if (picked.length) { codes = picked; listNote = `진열현황에서 뽑은 상품 ${picked.length}개 · 시점 재고현황(기준재고) 미반영`; }
      else { codes = [...psQ.keys()]; listNote = '당월 취급 품목 · 시점 재고현황(기준재고) 미반영'; }
      const seen = new Set();
      const items = codes.filter((c) => c && !seen.has(c) && seen.add(c)).map((c) => { const g = resolve(c); return { code: c, color: g.color, size: g.size, name: g.name, qty: qtyOf(c), no: g.no, cat: catOf(g), yr: yrOf(g) }; });
      const asof = stockCodes.length ? ss.asof : '';
      const qtyNote = stockCodes.length ? '매장 시점 재고현황(기준재고) 기준' : (psQ.size ? '당월 취급수량 기준(참고값)' : '');
      recordVisit(sm[1]);
      return send(res, 200, SR.countSheet(base, { store: name, code: sm[1], items, asof, qtyNote, listNote }), { ...h, 'Cache-Control': 'no-store' });
    }
    if (sm[3] === '/display') {
      const name = (SR.linkStores(loadCsv).find((x) => x.store_code === sm[1]) || {}).store || sm[1];
      if (req.method === 'POST') {
        return FB.readBody(req, 262144).then((b) => {
          let d; try { d = JSON.parse(b); } catch { d = null; }
          if (!d) return json(res, 400, { ok: false });
          const out = SR.saveDisplay(dataDir, sm[1], d);
          return json(res, 200, { ok: true, n: out.n, updated: out.updated });
        }).catch(() => json(res, 400, { ok: false }));
      }
      const prods = SR.productMap(loadCsv, listPhotos()), disp = SR.loadDisplay(dataDir, sm[1]);
      const wk = weeklyStoreSales(), mySales = wk.byStore.get(sm[1]), sales = {};
      if (mySales) for (const [c, a] of mySales) sales[c] = a;
      recordVisit(sm[1]);
      return send(res, 200, SR.displayPage(base, { code: sm[1], store: name, products: prods, displayed: disp.codes, asof: disp.updated, weeks: wk.weeks, sales }), { ...h, 'Cache-Control': 'no-store' });
    }
    if (sm[3]) {
      if (req.method !== 'POST') { res.writeHead(303, { Location: base }); return res.end(); }
      if (!FB.allowed(clientIp(req))) { res.writeHead(303, { Location: base + '?sent=err#today-q' }); return res.end(); }
      return FB.readBody(req).then((b) => {
        const f = new URLSearchParams(b), name = (SR.linkStores(loadCsv).find((x) => x.store_code === sm[1]) || {}).store || sm[1];
        const qk = f.get('qkey');
        if (!qk) { res.writeHead(303, { Location: base + '#today-q' }); return res.end(); } // 자유 의견 입력은 없앰 (오늘의 질문만)
        const it = FB.add(dataDir, { store_code: sm[1], store: name, category: f.get('category'), message: f.get('message'), name: f.get('name'), qkey: qk, qdate: f.get('qdate'), question: f.get('question'), choice: f.get('choice'), ref: f.get('ref') });
        if (it) console.log(`오늘의 질문 답변: ${name} · ${it.category}${it.qkey ? ' (오늘의 질문)' : ''}`);
        res.writeHead(303, { Location: base + (qk ? '?sent=ok#today-q' : '?sent=ok#voice') }); res.end();
      }).catch(() => { res.writeHead(303, { Location: base + '?sent=err#today-q' }); res.end(); });
    }
    try {
      // 지난 실적 보기: ?m=YYYY-MM 이면 그 달 기준으로 다시 만듭니다 (pastMonth.js). 질문·재고·진열처럼 오늘 일은 빼고 보여 줍니다
      const cm = PM.months().cur, past = SR.soldMonths(loadCsv, sm[1], cm), pm = query.get('m') || '', back = (q = '') => { res.writeHead(303, { Location: base + q }); res.end(); };
      if (pm && !(past.includes(pm) && PM.has(pm))) return back();
      const pick = SR.pickNav({ base, cur: cm, m: pm, months: past.filter((x) => PM.has(x)) });
      if (pm) {
        const r = SR.report((n) => PM.table(n, pm) || loadCsv(n), sm[1], null, loadTargets(), { all: loadCsv });
        if (!r) return back();
        r.photos = listPhotos(); const ml = storeMile(sm[1]);
        return send(res, 200, SR.page(r, { list: [], cats: [], status: {}, pick, mile: ml && { ...ml, now: ml.by.get(pm), cur: '' } }), { ...h, 'Cache-Control': 'no-store' });
      }
      const r = SR.report(loadCsv, sm[1], readMeta(), loadTargets());
      if (!r) { // 판매 자료 없는 매장(폐점·사용중지·무판매)도 재고실사·진열현황은 열 수 있게
        const nm = (SR.linkStores(loadCsv).find((x) => x.store_code === sm[1]) || {}).store || sm[1];
        const wh0 = loadWarehouse();
        recordVisit(sm[1]);
        return send(res, 200, SR.toolPage(base, { store: nm, code: sm[1], countUrl: base + '/count', displayUrl: base + '/display', stockUrl: wh0.rows.length ? base + '/stock' : '', whAsof: wh0.asof || '', pick }), { ...h, 'Cache-Control': 'no-store' });
      }
      r.photos = listPhotos();
      const all = FB.readAll(dataDir), mine = all.filter((x) => x.store_code === sm[1]), qs = SR.questions(r, mine);
      const grp = (t) => (t === '가두점' ? '대리점' : t), typeOf = new Map(SR.storeList(loadCsv).map((x) => [x.store_code, grp(x.type)])), myType = grp(r.type);
      const peers = qs.length ? all.filter((x) => x.store_code !== sm[1] && x.qdate === qs[0].qdate && typeOf.get(x.store_code) === myType) : [];
      const wh = loadWarehouse(), whStock = {};
      if (wh.idx.size) for (const it of new Set([...r.best, ...r.missing].map((x) => x.itemNo).filter(Boolean))) { const g = wh.idx.get(it); if (g && (g.atp > 0 || g.nq > 0)) whStock[it] = { atp: g.atp, nq: g.nq }; }
      const disp = SR.loadDisplay(dataDir, sm[1]);
      const fb = { list: mine, cats: FB.CATS, status: FB.STATUS, sent: query.get('sent') || '', action: base + '/feedback', questions: qs, peers, peerLabel: `${myType} 매장`, stockUrl: wh.rows.length ? base + '/stock' : '', whStock, whAsof: wh.asof || '', displayUrl: base + '/display', displayN: disp.codes.length, countUrl: base + '/count', mile: storeMile(sm[1]), pick };
      recordVisit(sm[1]); // 매장이 자기 링크를 열람한 기록
      return send(res, 200, SR.page(r, fb), { ...h, 'Cache-Control': 'no-store' });
    } catch (e) { console.error('매장 리포트 실패:', e.message); return send(res, 500, '<!doctype html><meta charset="utf-8"><p>잠시 뒤 다시 열어 주세요.</p>', h); }
  }
  // 제품 사진은 매장 공유 링크(비번 없음)에서도 보여야 하므로 인증 게이트 앞에서 공개로 서빙 (GET만)
  const phPub = pathname.match(/^\/photos\/([A-Za-z0-9-]{3,30})\.jpg$/);
  if (phPub && req.method === 'GET') {
    const f = path.join(photoDir(), phPub[1].toUpperCase() + '.jpg');
    if (!fs.existsSync(f)) { res.writeHead(404); return res.end(); }
    res.writeHead(200, { 'Content-Type': 'image/jpeg', 'Cache-Control': 'public, max-age=3600' });
    return fs.createReadStream(f).pipe(res);
  }
  if (!loggedIn(req)) {
    if (pathname === '/' || pathname === '/upload' || pathname === '/links' || pathname.endsWith('.html')) { res.writeHead(303, { Location: '/login' }); return res.end(); }
    res.writeHead(401, { 'Content-Type': 'text/plain; charset=utf-8' });
    return res.end('비밀번호가 필요합니다.');
  }

  if (pathname === '/upload') return send(res, 200, uploadPage());
  // 현장 목소리 (대시보드용)
  if (pathname === '/api/feedback' && req.method === 'GET') return json(res, 200, { status: FB.STATUS, items: FB.readAll(dataDir) });
  // 피드백 전체(활성+아카이브) CSV 백업 내보내기 (엑셀에서 열림)
  if (pathname === '/export/feedback.csv' && req.method === 'GET') {
    const mgr = new Map(SR.table(loadCsv, 'managers.csv').map((r) => [r.store_code, r.manager]));
    const items = FB.exportAll(dataDir);
    const q = (v) => { const s = String(v == null ? '' : v).replace(/\r?\n/g, ' '); return /[",]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
    const kst = (iso) => { try { return new Date(iso).toLocaleString('ko-KR', { timeZone: 'Asia/Seoul', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }); } catch { return iso || ''; } };
    const head = ['등록일시', '질문일', '매장코드', '매장', '담당자', '카테고리', '질문', '답변', '작성자', '상태', '본사답변'];
    const body = items.map((x) => [kst(x.at), x.qdate || '', x.store_code || '', x.store || '', mgr.get(x.store_code) || '', x.category || '', x.question || '', x.text || x.message || '', x.name || '', FB.STATUS[x.status] || x.status || '', x.reply || ''].map(q).join(',')).join('\n');
    const csv = '﻿' + head.join(',') + '\n' + body + '\n';
    res.writeHead(200, { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="fj_feedback_${new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10)}.csv"` });
    return res.end(csv);
  }
  // 팀원 공유 메일 발송 (이메일 서비스 설정 시) — Resend API
  if (pathname === '/api/send-mail' && req.method === 'POST') {
    return FB.readBody(req).then(async (b) => {
      let d = {}; try { d = JSON.parse(b); } catch {}
      const to = String(d.to || '').split(/[,;\s]+/).map((s) => s.trim()).filter((s) => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(s));
      const subject = String(d.subject || '').slice(0, 200), text = String(d.body || '').slice(0, 20000);
      if (!to.length) return json(res, 400, { ok: false, error: '받는 사람 메일 주소가 올바르지 않습니다' });
      const KEY = process.env.RESEND_API_KEY, FROM = process.env.MAIL_FROM;
      if (!KEY || !FROM) return json(res, 501, { ok: false, error: '서버 자동발송 미설정 — RESEND_API_KEY·MAIL_FROM 환경변수 설정 필요 (지금은 메일 앱 열기·본문 복사를 이용하세요)' });
      try {
        const rr = await fetch('https://api.resend.com/emails', { method: 'POST', headers: { Authorization: 'Bearer ' + KEY, 'Content-Type': 'application/json' }, body: JSON.stringify({ from: FROM, to, subject, text }) });
        if (!rr.ok) { const et = await rr.text().catch(() => ''); console.error('메일 발송 실패:', rr.status, et.slice(0, 200)); return json(res, 502, { ok: false, error: `발송 실패 (${rr.status})` }); }
        console.log(`팀원 공유 메일 발송: ${to.join(', ')}`);
        return json(res, 200, { ok: true, to: to.join(', ') });
      } catch (e) { console.error('메일 발송 오류:', e.message); return json(res, 502, { ok: false, error: '발송 중 오류 — 네트워크/도메인 설정 확인' }); }
    }).catch(() => json(res, 400, { ok: false }));
  }
  const fu = pathname.match(/^\/api\/feedback\/([a-f0-9]{12})$/);
  if (fu && req.method === 'POST') {
    return FB.readBody(req).then((b) => {
      let d = {}; try { d = JSON.parse(b); } catch {}
      if (d.delete === true) { const ok = FB.remove(dataDir, fu[1]); if (ok) console.log('매장 답변 삭제:', fu[1]); return json(res, ok ? 200 : 404, { ok, deleted: ok }); }
      const it = FB.update(dataDir, fu[1], { status: d.status, reply: d.reply });
      return it ? json(res, 200, { ok: true, item: it }) : json(res, 404, { ok: false });
    }).catch(() => json(res, 400, { ok: false }));
  }
  if (pathname === '/links/rotate-report' && req.method === 'POST') {
    DS.linkToken(dataDir, true); res.writeHead(303, { Location: '/links' }); return res.end();
  }
  if (pathname === '/links/rotate' && req.method === 'POST') {
    SR.rotateSecret(dataDir); console.log('매장 공유 링크를 모두 새로 만듦');
    res.writeHead(303, { Location: '/links' }); return res.end();
  }
  if (pathname === '/links') {
    const secret = SR.getSecret(dataDir), proto = String(req.headers['x-forwarded-proto'] || (isHttps(req) ? 'https' : 'http')).split(',')[0];
    const base = `${proto}://${req.headers['x-forwarded-host'] || req.headers.host}`;
    const managers = new Map(SR.table(loadCsv, 'managers.csv').map((r) => [r.store_code, r.manager]));
    const rows = SR.linkStores(loadCsv).map((s) => ({ ...s, url: `${base}/s/${s.store_code}/${SR.sign(secret, s.store_code)}` }));
    return send(res, 200, SR.linksPage(rows, base, managers, ensureVisits(), `${base}/report/${DS.linkToken(dataDir)}`), { 'X-Robots-Tag': 'noindex, nofollow' });
  }
  // 경쟁 브랜드 자료에서 한 달치 지우기 (테스트 자료 정리용, 로그인 필요)
  if (pathname === '/api/competitors/clear' && req.method === 'POST') {
    const m = String(query.get('month') || ''), dest = path.join(dataDir, 'competitors.csv');
    if (!/^\d{4}-\d{2}$/.test(m)) return json(res, 400, { ok: false, message: '월(YYYY-MM)을 지정해 주세요.' });
    if (!fs.existsSync(dest)) return json(res, 200, { ok: true, month: m, removed: 0 });
    const t = parseCsv(fs.readFileSync(dest, 'utf8')), rows = t.rows.filter((r) => (r[0] || '').slice(0, 7) !== m);
    const removed = t.rows.length - rows.length, tmp = dest + '.tmp';
    fs.writeFileSync(tmp, toCsv(COMP_HEAD, rows)); fs.renameSync(tmp, dest);
    console.log(`경쟁 브랜드 ${m} 자료 ${removed}줄 삭제`);
    return json(res, 200, { ok: true, month: m, removed });
  }
  if (pathname === '/api/photos' && req.method === 'GET') return json(res, 200, { items: listPhotos() });
  // 매장 SKU 주간: ?stores=코드,코드 (여러 매장이면 합계) → 주 목록과 상품별 주간 [수량, 순매출, TAG]
  // 매장 상품 진단: ?store=코드&last=마지막 판매일 → 시즌별 주력 상품, 이동 추천(잘 파는 매장), 반품 후보, 입고 요청 후보
  if (pathname === '/api/months' && req.method === 'GET') return json(res, 200, PM.months());
  if (pathname === '/api/sku-rec' && req.method === 'GET') {
    try {
      const sc = String(query.get('store') || ''), last = String(query.get('last') || '');
      if (!/^[A-Z0-9]{3,12}$/.test(sc) || !/^\d{4}-\d\d-\d\d$/.test(last)) return json(res, 400, { ok: false, message: '매장을 골라 주세요.' });
      return json(res, 200, skuRec(sc, last));
    } catch (e) { console.error('상품 진단 실패:', e.message); return json(res, 500, { ok: false, message: '진단하지 못했습니다.' }); }
  }
  if (pathname === '/api/sku' && req.method === 'GET') {
    try {
      const want = String(query.get('stores') || '').split(',').filter((x) => /^[A-Z0-9]{3,12}$/.test(x)).slice(0, 200);
      if (!want.length) return json(res, 400, { ok: false, message: '매장을 골라 주세요.' });
      const D = skuUpTo(PM.has(query.get('m')) ? query.get('m') : ''), agg = new Map(), weeks = new Set(), byMonth = query.get('by') === 'month'; // by=month: 주 대신 달로 묶음
      for (const sc of want) for (const c of D.byStore.get(sc) || []) {
        const [mo, w0, , pc] = c, wk = byMonth ? mo : w0; weeks.add(wk);
        let o = agg.get(pc); if (!o) { o = {}; agg.set(pc, o); }
        const v = o[wk] || (o[wk] = [0, 0, 0]); v[0] += +c[4] || 0; v[1] += +c[5] || 0; v[2] += +c[6] || 0;
      }
      const rows = [...agg].map(([pc, w]) => { const p = D.prod.get(pc) || []; return { pc, nm: p[0] || '', line: p[1] || '', item: p[2] || '', season: p[3] || '', ge: p[4] || '', w }; });
      return json(res, 200, { ok: true, weeks: [...weeks].sort(), rows });
    } catch (e) { console.error('SKU 주간 실패:', e.message); return json(res, 500, { ok: false, message: '자료를 읽지 못했습니다.' }); }
  }
  if (pathname === '/api/photo' && req.method === 'POST') {
    const key = String(req.headers['x-item-no'] || '').toUpperCase();
    if (!PHOTO_KEY.test(key)) return json(res, 400, { ok: false, message: '사진 이름(ITEM번호)을 읽지 못했습니다.' });
    const file = path.join(photoDir(), key + '.jpg');
    if (req.headers['x-delete'] === '1') { const had = fs.existsSync(file); if (had) fs.rmSync(file); return json(res, 200, { ok: had }); }
    const chunks = []; let size = 0, bad = false;
    req.on('data', (c) => { size += c.length; if (size > 3e6) { bad = true; req.destroy(); } else chunks.push(c); });
    req.on('end', () => {
      if (bad) return json(res, 413, { ok: false, message: '사진이 너무 큽니다.' });
      const b = Buffer.concat(chunks);
      if (b.length < 100 || b[0] !== 0xff || b[1] !== 0xd8) return json(res, 400, { ok: false, message: 'JPEG 사진이 아닙니다.' });
      fs.mkdirSync(photoDir(), { recursive: true });
      const t = file + '.tmp'; fs.writeFileSync(t, b); fs.renameSync(t, file);
      return json(res, 200, { ok: true, key, persistent: !!volumeDir });
    });
    req.on('error', () => {});
    return;
  }
  if (pathname === '/api/warehouse' && req.method === 'GET') {
    const wh = loadWarehouse(); let uploaded_at = '';
    try { uploaded_at = new Date(fs.statSync(path.join(dataDir, 'warehouse.csv')).mtime).toISOString(); } catch {}
    return json(res, 200, { items: wh.rows.length, asof: wh.asof, uploaded_at });
  }
  if (pathname === '/api/evals' && req.method === 'GET') {
    const ev = loadEvals();
    return json(res, 200, { map: ev.map, asof: ev.asof, items: Object.keys(ev.map).length });
  }
  if (pathname === '/api/stock' && req.method === 'GET') {
    const f = currentFile('store_stock.csv'); let items = 0, stores = 0, uploaded_at = '';
    try {
      const lines = fs.readFileSync(f, 'utf8').trim().split('\n'); items = Math.max(0, lines.length - 1);
      const si = lines[0].split(',').indexOf('store_code'); stores = new Set(lines.slice(1).map((l) => l.split(',')[si])).size;
      uploaded_at = new Date(fs.statSync(f).mtime).toISOString();
    } catch {}
    return json(res, 200, { items, stores, uploaded_at });
  }
  if (pathname === '/api/master' && req.method === 'GET') {
    const mst = loadMaster(); let uploaded_at = '';
    try { uploaded_at = new Date(fs.statSync(path.join(dataDir, 'master.csv')).mtime).toISOString(); } catch {}
    const seasons = [...new Set(mst.rows.map((r) => r.season))].filter(Boolean);
    return json(res, 200, { items: mst.rows.length, seasons, uploaded_at });
  }
  if (pathname === '/api/upload') {
    if (req.method !== 'POST') { res.writeHead(405); return res.end(); }
    return handleUpload(req, res, 'web', (['managers', 'competitors', 'warehouse', 'master', 'evals', 'stock', 'mileage'].includes(req.headers['x-kind']) ? req.headers['x-kind'] : 'sales'));
  }
  // 올린 자료가 있으면 그것을, 없으면 저장소에 든 기본 자료를 보여 줍니다
  if (/^\/data\/[a-z_]+\.(csv|json)$/.test(pathname)) {
    // 민감 파일 보호: /data/에서는 매출 CSV와 meta.json만 공개 (accounts.json·visits.json 등 차단)
    if (pathname.endsWith('.json') && pathname !== '/data/meta.json') { res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); return res.end('페이지를 찾을 수 없습니다.'); }
    const m = query.get('m');
    if (m && !PM.has(m)) { res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); return res.end('그 달 자료가 없습니다.'); }
    const ly = (m && pastServed(path.basename(pathname), m)) || servedTable(path.basename(pathname));
    if (ly) {
      const gz = /\bgzip\b/.test(req.headers['accept-encoding'] || '');
      res.writeHead(200, { 'Content-Type': types['.csv'], 'Cache-Control': 'no-cache', Vary: 'Accept-Encoding', ...(gz ? { 'Content-Encoding': 'gzip' } : {}) });
      return res.end(gz ? ly.gz : ly.text);
    }
    const up = path.join(dataDir, path.basename(pathname));
    if (fs.existsSync(up)) {
      res.writeHead(200, { 'Content-Type': types[path.extname(up)], 'Cache-Control': 'no-cache' });
      return fs.createReadStream(up).pipe(res);
    }
    if (pathname === '/data/meta.json') return json(res, 200, null);
    // 담당자 자료는 저장소에 두지 않으므로, 올리지 않았으면 빈 표를 보냅니다
    if (pathname === '/data/managers.csv') return send(res, 200, MANAGER_HEAD.join(',') + '\n', { 'Content-Type': 'text/csv; charset=utf-8' });
    if (pathname === '/data/mileage_daily.csv') return send(res, 200, MILE_HEAD.join(',') + '\n', { 'Content-Type': 'text/csv; charset=utf-8' });
    if (pathname === '/data/mileage_customer.csv') return send(res, 200, MILE_CUST_HEAD.join(',') + '\n', { 'Content-Type': 'text/csv; charset=utf-8' });
    if (pathname === '/data/mileage_alerts.csv') return send(res, 200, MILE_ALERT_HEAD.join(',') + '\n', { 'Content-Type': 'text/csv; charset=utf-8' });
    if (pathname === '/data/month_mileage_customer.csv') return send(res, 200, MONTH_MILE_CUST_HEAD.join(',') + '\n', { 'Content-Type': 'text/csv; charset=utf-8' });
    if (pathname === '/data/month_mileage_alerts.csv') return send(res, 200, MONTH_MILE_ALERT_HEAD.join(',') + '\n', { 'Content-Type': 'text/csv; charset=utf-8' });
    if (pathname === '/data/month_mileage.csv') return send(res, 200, MONTH_MILE_HEAD.join(',') + '\n', { 'Content-Type': 'text/csv; charset=utf-8' });
    if (pathname === '/data/competitors.csv') return send(res, 200, COMP_HEAD.join(',') + '\n', { 'Content-Type': 'text/csv; charset=utf-8' });
  }

  if (pathname.endsWith('/')) pathname += 'index.html';
  const file = path.normalize(path.join(root, pathname));
  if (!file.startsWith(root + path.sep)) {
    res.writeHead(403);
    return res.end();
  }
  fs.readFile(file, (err, body) => {
    if (err) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      return res.end('페이지를 찾을 수 없습니다.');
    }
    const headers = { 'Content-Type': types[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache', Vary: 'Accept-Encoding' };
    const gz = maybeGzip(file, body, req.headers['accept-encoding']);
    if (gz) { headers['Content-Encoding'] = 'gzip'; res.writeHead(200, headers); return res.end(gz); }
    res.writeHead(200, headers);
    res.end(body);
  });
}).listen(port, '0.0.0.0', () => console.log(`대시보드 실행 중: 포트 ${port}`));

// 피드백 자동 보관: 시작 시 1회 + 하루 1회 (90일 지난 답변을 월별 아카이브로 이동)
function runArchive() { try { const r = FB.archiveOld(dataDir, 90); if (r.archived) console.log(`피드백 자동 보관: ${r.archived}건 → 아카이브(${(r.months || []).join(', ')}), 활성 ${r.kept}건`); } catch (e) { console.error('피드백 보관 실패:', e.message); } }
runArchive();
setInterval(runArchive, 24 * 3600e3);
