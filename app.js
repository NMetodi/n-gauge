import { ElmBle, ElmDemo, hex2, parseResponse } from './elm.js';
import { GAUGES, LIMITS, OCTANE, learnLoadMin, parseMem, MISFIRE_MIDS, TID_NAMES, parseMode06, decodeDtcs } from './pids.js';
const $ = s => document.querySelector(s);
// דמו רץ בטעינה נפרדת (?demo) עם זיכרון זמני, כדי ששיא בוסט, היסטוריה, דוחות והקלטות מדומים לא יתערבבו בנתוני הרכב
const DEMO = new URLSearchParams(location.search).has('demo'), mem = {};
const localStorage = DEMO ? { getItem: k => mem[k] ?? null, setItem: (k, v) => { mem[k] = String(v); }, removeItem: k => { delete mem[k]; } } : window.localStorage;
const consoleLog = [];
const log = (c, r) => { consoleLog.push(`> ${c}\n${String(r).trim()}`); if (consoleLog.length > 400) consoleLog.shift(); };
let elm = null, running = false, paused = false, rec = false;
const REC_HEAD = ['time', ...GAUGES.filter(g => g.req).map(g => g.id), 'boost', 'gear', 'coach_s', 'coach_in_window', 'learn_s', 'did', 'did_hex'];
// נשמר במכשיר כדי שסגירת האפליקציה באמצע נסיעה לא תמחק את ההקלטה
// shortcut: localStorage מוגבל ל-~5MB (בערך 6-8 שעות), אם צריך יותר – IndexedDB
let rows = JSON.parse(localStorage.getItem('recRows') || 'null');
if (rows?.[0]?.join() !== REC_HEAD.join()) rows = [REC_HEAD]; // עמודות השתנו בגרסה חדשה – מתחילים מחדש
const cells = {}, byId = id => GAUGES.find(g => g.id === id);
const chip = g => g.status === 'std' || g.status === 'verified' ? '' : `<i class="chip ${g.status}">${g.status === 'community' ? 'לא מאומת' : 'חסר'}</i>`;
$('#hero').innerHTML = ['rpm', 'spd', 'gear'].map(id => { const g = byId(id); return `<div class="m"><div class="n">${id === 'gear' ? 'הילוך' : g.name}${chip(g)}</div><div class="v" id="v-${id}">--</div><div class="u">${g.unit}</div></div>`; }).join('');
// אריח טמפ׳: ערך ראשי + פס עד הסף (LIMITS), וקריאת E001 הלא מאומתת כשורה משנית
$('#temps').innerHTML = [['oil2'], ['iat', 'iat2'], ['atf', 'atf2']].map(([id, sub]) => { const g = byId(id); return `<div class="t"><div class="n">${g.name}${chip(g)}</div><div class="v"><b id="v-${id}">--</b><span>${g.unit}</span></div><div class="bar"><i id="b-${id}"></i></div>${sub ? `<div class="sub">${byId(sub).short || 'E001'} <b id="v-${sub}">--</b>${chip(byId(sub))}</div>` : `<div class="sub">סף ${LIMITS[id]}${g.unit}</div>`}</div>`; }).join('');
$('#knock').innerHTML = [0, 1, 2, 3].map(c => `<div class="k"><div class="n">צילינדר ${c + 1}</div><b id="v-kr${c}">--</b><small>Learn <span id="v-kl${c}">--</span></small></div>`).join('');
const bars = {}; for (const id in LIMITS) bars[id] = $('#b-' + id);
for (const g of GAUGES) cells[g.id] = $('#v-' + g.id) || document.createElement('div'); // map/baro ללא אריח
// ----- היסטוריית חריגות (נשמרת ב-localStorage) -----
let hist = JSON.parse(localStorage.getItem('ngHist') || '[]'); const alarms = {};
const EV_TITLE = { fuel: 'זוהה תדלוק – OL אופס', temp: 'חריגת טמפרטורה', misfire: 'Misfire', dtc: 'קוד תקלה חדש' };
const evText = e => e.kind === 'fuel' ? `מפלס ${e.from}% ← ${e.to}%` : e.kind === 'temp' ? `${e.label}: שיא ${e.value}${e.unit} (סף ${e.limit})` : e.kind === 'misfire' ? `${e.label}: ${e.value} פספוסים (${e.mode})` : `${e.code} (${e.src})`;
function drawHist() {
  $('#evs').innerHTML = hist.length ? hist.slice().reverse().map(e => `<li class="${e.kind}"><b>${EV_TITLE[e.kind]}</b>${evText(e)}<br><time>${new Date(e.t).toLocaleString('he-IL')}</time></li>`).join('') : '<div class="empty">אין חריגות שנרשמו</div>';
}
function addEvent(e) { e.t = Date.now(); hist.push(e); hist = hist.slice(-200); saveHist(); return e; }
function saveHist() { localStorage.setItem('ngHist', JSON.stringify(hist)); drawHist(); }
$('#hclr').onclick = () => { hist = []; saveHist(); };
drawHist();
function trackLimit(g, v, lim) {
  const a = alarms[g.id];
  if (v > lim) { if (!a) alarms[g.id] = addEvent({ kind: 'temp', label: g.name, value: v, unit: g.unit, limit: lim }); else if (v > a.value) { a.value = v; saveHist(); } }
  else if (a && v < lim - 2) delete alarms[g.id]; // היסטרזיס, כדי שלא ירשום שוב על רעש
}
const TABS = ['live', 'faults', 'hist', 'tools'];
document.querySelectorAll('nav button').forEach(b => b.onclick = () => {
  document.querySelectorAll('nav button').forEach(x => x.classList.toggle('on', x === b));
  TABS.forEach(t => $('#' + t).classList.toggle('hide', t !== b.dataset.t));
  if (b.dataset.t === 'tools') $('#out').textContent = consoleLog.slice(-60).join('\n');
});
const CONN = { connected: ['מחובר: ', true], reconnecting: ['החיבור נפל – מתחבר מחדש…', false], lost: ['החיבור אבד – לחץ "חבר"', false] };
function setConn(s) {
  $('#st').textContent = CONN[s][0] + (s === 'connected' ? elm.name : ''); $('#dot').classList.toggle('on', CONN[s][1]);
}
let start = async function (adapter) {
  try {
    if (elm) { const old = elm; old.lost = true; for (let i = 0; running && i < 200; i++) await new Promise(r => setTimeout(r, 100)); old.disconnect(); } // הלולאה הישנה נעצרת בסוף הסבב, ורק אז מתחברים
    elm = adapter; await elm.connect(); setConn('connected'); elm.onState = setConn; loop();
  }
  catch (e) { $('#st').textContent = 'שגיאה: ' + e.message; }
};
$('#bt').onclick = () => DEMO ? location.assign(location.pathname) : navigator.bluetooth ? start(new ElmBle(log)) : alert('Web Bluetooth נתמך ב-Chrome באנדרואיד/מחשב. באייפון: פתח את הכתובת בדפדפן Bluefy.');
$('#demo').onclick = () => location.assign('?demo');
if (DEMO) { $('#bt').textContent = 'צא מדמו'; $('#demo').hidden = true; setTimeout(() => start(new ElmDemo(log))); } // אחרי שכל המודול נטען
async function loop() {
  if (running) return; running = true;
  const cache = new Map(); // בקשה משותפת (E001/E00A) נשלחת פעם אחת בסבב
  while (elm && !elm.lost) {
    if (elm.down) { await new Promise(r => setTimeout(r, 500)); continue; }
    if (paused) { await new Promise(r => setTimeout(r, 200)); continue; }
    cache.clear(); const rowv = {};
    for (const g of GAUGES.filter(g => g.req)) {
      const every = g.every || (g.slow || g.group === 'knock' || g.id === 'baro' ? 20 : 1);
      if (every > 1 && (loop.n = (loop.n || 0)) % every !== 0 && g.last !== undefined) { cells[g.id].textContent = g.last; continue; }
      const key = (g.header || '7DF') + g.req;
      if (!cache.has(key)) cache.set(key, await elm.query(g.req, g.header));
      const r = cache.get(key);
      let v = '--';
      if (r.ok) { try { const x = g.f(r.data); v = x == null || Number.isNaN(x) ? '--' : (Math.round(x * 10) / 10); } catch { } }
      if (g.hex) v = r.ok ? r.data.map(hex2).join(' ') : '--'; // כל התשובה לקובץ, לניתוח אחר כך
      if (g.id === 'spd' && typeof v === 'number') v = Math.round(v * spdK); // 010D ב-N מדווח ~5% פחות מהמד ומ-GPS
      g.last = v; cells[g.id].textContent = v; rowv[g.id] = v; const lim = LIMITS[g.id], num = typeof v === 'number' && lim != null;
      cells[g.id].classList.toggle('hot', num && v > lim); cells[g.id].classList.toggle('warn', num && v > lim * 0.9 && v <= lim);
      const bar = bars[g.id]; if (bar) { bar.style.width = num ? Math.max(0, Math.min(100, v / lim * 100)) + '%' : '0'; bar.className = cells[g.id].className.replace('v', ''); } if (num) trackLimit(g, v, lim);
    }
    loop.n = (loop.n || 0) + 1;
    fuelStep(byId('fuel').last, byId('rpm').last);
    learnStep(byId('rpm').last, byId('load').last, byId('oil2').last);
    boostStep(byId('map').last, byId('baro').last, byId('rpm').last);
    coachStep(byId('spd').last, cells.gear.textContent, !!gearPid);
    let direct = false;
    if (gearPid) { const r = await elm.query(gearPid.req, gearPid.header); if (gearPid.def && !r.ok && ++gearMiss >= 3) { gearPid = null; drawGearPid(); } // ברירת המחדל לא עונה (למשל גיר ידני) – לא מאטים כל סבב
      const x = r.ok ? r.data[gearPid.i] : null; if (x != null && x <= 8) { cells.gear.textContent = x || 'N'; rowv.gear = x; direct = true; } }
    if (!direct) updateGear(GAUGES.find(g => g.id === 'rpm').last, GAUGES.find(g => g.id === 'spd').last);
    // בהקלטה: DID אחד בכל סבב (בסבב) מתוך מה שענה בבדיקת החניה, כדי להצליב אחר כך מול סל״ד/מהירות/בוסט
    let didReq = '', didHex = '';
    if (rec && didsToLog().length) { didReq = didList[didIdx++ % didList.length]; const r = await elm.query(didReq, '7E0'); didHex = r.ok ? r.data.map(hex2).join(' ') : r.error; }
    if (rec) {
      rows.push([new Date().toISOString(), ...GAUGES.filter(g => g.req).map(g => rowv[g.id] ?? ''), cells.boost.textContent, cells.gear.textContent, Math.round(coach.t), coach.ok ? 1 : 0, Math.round(learnT), didReq, didHex]);
      if (rows.length % 10 === 0) saveRows();
      drawRows();
    }
  }
  running = false;
}
// ----- גילוי -----
async function manual() {
  const r = await elm.query($('#req').value.trim().toUpperCase(), $('#hdr').value.trim().toUpperCase() || '7DF');
  $('#out').textContent = r.ok ? `OK  data: ${r.data.map(hex2).join(' ')}` : `${r.error}  ${r.bytes?.map(hex2).join(' ') || ''}`;
}
$('#send').onclick = () => elm ? manual() : alert('התחבר קודם');
$('#ecus').onclick = async () => {
  if (!elm) return alert('התחבר קודם');
  paused = true; await new Promise(r => setTimeout(r, 1500)); const out = [];
  try {
    for (const h of ['7E0', '7E1', '7E2', '7E3', '7A0', '7B0', '7C0', '7D0']) { // 7E1/7E2 = TCU אפשרי; תשובה כלשהי (גם 7F) = ECU חי
      const r = await elm.query('3E00', h);
      out.push(`${h}: ${r.ok ? 'חי' : r.bytes?.length ? 'חי (דחה: ' + r.bytes.map(hex2).join(' ') + ')' : '—'}`);
      $('#out').textContent = out.join('\n');
    }
  } finally { paused = false; }
  $('#out').textContent += '\nהכנס כותרת חיה בשדה למעלה וסרוק טווח 22 (למשל F100-F1FF, E000-E0FF).';
};
let snap = {}, A = null, B = null;
async function sweepRange(h, a, b, show = () => {}, mode = '22') {
  const res = {}, w = mode === '22' ? 4 : 2, m = parseInt(mode, 16); let unsupported = 0;
  for (let p = a; p <= b && !abort; p++) {
    const req = mode + p.toString(16).toUpperCase().padStart(w, '0'); const r = await elm.query(req, h);
    if (r.ok) res[req] = r.data.map(hex2).join(' ');
    else {
      const i = r.bytes?.indexOf(0x7F), nrc = i >= 0 && r.bytes[i + 1] === m ? r.bytes[i + 2] : null;
      if (nrc === 0x11 && ++unsupported >= 3 && !Object.keys(res).length) break; // כל השירות לא נתמך ב-ECU הזה
      if (nrc != null && nrc !== 0x31 && nrc !== 0x11) res[req] = 'NRC ' + hex2(nrc); // 31 = לא קיים, 11 = שירות לא נתמך; כל קוד אחר = קיים אך נדחה
    }
    show(req, res);
  }
  return res;
}
let abort = false, tcuTxt = '';
// האם ה-ECU מרשה קריאת זיכרון (שירות 23)? קריאה בלבד, בלי session ובלי פתיחת אבטחה. הכתובות מקושחת הייחוס, לא מהרכב;
// מפלס הדלק הוא הבקרה: אם הוא תואם ל-E001 בית 35, הכתובות כנראה תקפות גם כאן
const MEM = { flag: ['D001A857', 1], factor: ['D00189E7', 1], fuel: ['D0010D2E', 2], counter: ['D001521A', 2] };
const NRC_TXT = { 0x11: 'השירות לא נתמך', 0x33: 'חסום באבטחה', 0x7E: 'חסום במצב הזה', 0x7F: 'חסום במצב הזה', 0x31: 'השירות קיים, הכתובת נדחתה' };
async function memCheck(fuelNow) {
  const out = {}; let txt = '';
  for (const [k, [addr, len]] of Object.entries(MEM)) {
    const r = parseResponse(await (await elm.header7E0(), elm.raw(`2314${addr}${hex2(len)}`, 5000))), m = parseMem(r.bytes);
    out[k] = m.ok ? m.data.slice(0, len).map(hex2).join(' ') : m.nrc != null ? 'NRC ' + hex2(m.nrc) : r.error || 'תשובה לא מוכרת';
    if (!m.ok) { txt ||= `זיכרון: ${NRC_TXT[m.nrc] || out[k]}`; if (m.nrc !== 0x31) break; }
  }
  if (!txt) { const f = out.fuel.split(' ').map(x => parseInt(x, 16)), pct = Math.round((f[0] + f[1] * 256) / 655.36);
    txt = `זיכרון נקרא! דלק ${pct}% (${Math.abs(pct - fuelNow) <= 3 ? 'תואם, הכתובות תקפות' : `לא תואם ל-${fuelNow}%, הכתובות שונות`}), דגל לימוד ${out.flag}`; }
  return { ...out, txt };
}
let didList = null, didIdx = 0;
// DIDs של המנוע שענו בבדיקת החניה האחרונה; ארוכים מ-120 בתים מדולגים (איטיים, ונראים כטבלאות)
const didsToLog = () => didList ??= report ? Object.entries(report.sweeps).filter(([k]) => k.startsWith('7E0')).flatMap(([, v]) => Object.entries(v).filter(([, d]) => !d.startsWith('NRC') && d.split(' ').length <= 120).map(([p]) => p)) : [];
$('#sweep').onclick = async () => {
  if (!elm) return alert('התחבר קודם');
  const [a, b] = $('#rng').value.split('-').map(s => parseInt(s, 16)); paused = true; abort = false; await new Promise(r => setTimeout(r, 1500));
  try {
    snap = await sweepRange($('#hdr').value.trim().toUpperCase() || '7E0', a, b, (req, res) =>
      $('#out').textContent = `סורק ${req}… נמצאו ${Object.keys(res).length}\n` + Object.entries(res).map(([k, v]) => `${k}: ${v}`).join('\n'));
  } finally { paused = false; }
  $('#out').textContent += '\nסיום. לחץ "תמונה A/B".';
};
// ----- בדיקה ברכב עומד: הכול פעם אחת, לדוח שנשלח לניתוח -----
// בלי Mode 09 ובלי F1xx (שם ה-VIN) – לא אוספים נתונים אישיים
const CANDIDATES = [['7E1', '2201A0'], ['7E1', '2201A4'], ['7E1', '2201A5'], ['7E0', '22E001'], ['7E0', '22E00A'], ['7E0', '22E019'], ['7E0', '22E021'], ['7E0', '22E003'], ['7A0', '22C00B']];
let report = JSON.parse(localStorage.getItem('parkReport') || 'null'), noise = new Set(report?.noise || []);
$('#park').onclick = async e => {
  if (!elm) return alert('התחבר קודם');
  if (paused) { abort = true; return; }
  const st = t => $('#parkst').textContent = t, R = { at: new Date().toISOString(), adapter: elm.name, info: {}, ident: {}, mode01: {}, candidates: {}, ecus: {}, sweeps: {}, sweeps2: {}, noise: [] };
  paused = true; abort = false; e.target.textContent = 'עצור'; await new Promise(r => setTimeout(r, 1500));
  try {
    for (const c of ['ATI', 'ATDPN', 'ATRV']) R.info[c] = String(await elm.raw(c)).replace(/>/g, '').trim();
    // זהות ECU לאימות מול קובץ הכיול (לא VIN/סידורי): 0904 מספרי אימות, 22F18x/F19x גרסאות
    for (const p of ['0904', '22F181', '22F182', '22F191', '22F192']) { const r = await elm.query(p, '7E0'); R.ident[p] = r.ok ? r.data.map(hex2).join(' ') : r.error; }
    st('Mode 01…');
    for (const p of ['0100', '0120', '0140', '010C', '010D', '0105', '010B', '0133', '010E', '0111', '0170', '01A0', '01A4']) { const r = await elm.query(p); R.mode01[p] = r.ok ? r.data.map(hex2).join(' ') : r.error; }
    st('PIDs מועמדים…');
    for (const [h, p] of CANDIDATES) { const r = await elm.query(p, h); R.candidates[h + ' ' + p] = r.ok ? r.data.map(hex2).join(' ') : r.error + ' ' + (r.bytes?.map(hex2).join(' ') || ''); }
    // פענוח הגיר לפי OBDb, כדי לראות מיד אם עובד (ברכב עומד על P: הילוך 0, טמפ׳ קרובה לטמפ׳ השמן אחרי נסיעה)
    const tb = k => (R.candidates[k] || '').split(' ').map(x => parseInt(x, 16));
    const a5 = tb('7E1 2201A5'), a4 = tb('7E1 2201A4');
    R.tcu = { atf1: a5[6] - 40, atf2: a5[7] - 40, odd: a5[4], even: a5[5], gear: a4[27] };
    tcuTxt = Number.isNaN(R.tcu.atf1) ? 'גיר: 2201A5 לא ענה' : `גיר: שמן ${R.tcu.atf1}/${R.tcu.atf2}°C, הילוך ${R.tcu.gear} (צירים ${R.tcu.odd}/${R.tcu.even})`;
    st(tcuTxt);
    st('בודק קריאת זיכרון…'); R.mem = await memCheck(tb('7E0 22E001')[35]); tcuTxt += '. ' + R.mem.txt;
    st('מחפש ECUs…');
    for (const h of ['7E0', '7E1', '7E2', '7E3', '7A0', '7B0', '7C0', '7D0']) { const r = await elm.query('3E00', h); R.ecus[h] = r.ok ? 'חי' : r.bytes?.length ? 'דחה ' + r.bytes.map(hex2).join(' ') : '—'; }
    // E0xx/E1xx = מנוע; 01xx ו-Mode 21 = טווחים נפוצים ביחידות גיר של Hyundai/Kia (7E1 לא ענה ב-E0xx)
    const RANGES = [['22', 0xE000, 0xE0FF], ['22', 0xE100, 0xE1FF], ['22', 0x0100, 0x01FF], ['21', 0x00, 0xFF]];
    for (const h of ['7E0', '7E1', '7E2', '7E3'].filter(h => R.ecus[h] !== '—')) for (const [mode, a, b] of RANGES) {
      const key = `${h} ${mode === '22' ? a.toString(16).toUpperCase().padStart(4, '0') : 'M21'}`, pass = [];
      for (const n of [1, 2]) pass.push(await sweepRange(h, a, b, req => st(`סורק ${h} ${req} (מעבר ${n}/2)`), mode));
      R.sweeps[key] = pass[0]; R.sweeps2[key] = pass[1]; // שני המעברים – לחישוב רעש לפי בית, לא לפי PID שלם
      for (const k of Object.keys(pass[0])) if (pass[0][k] !== pass[1][k]) R.noise.push(h + ' ' + k);
    }
    R.aborted = abort; R.raw = consoleLog.slice(-400);
    report = R; noise = new Set(R.noise); didList = null; localStorage.setItem('parkReport', JSON.stringify(R));
    snap = Object.assign({}, ...Object.values(R.sweeps)); // מוכן גם כ"תמונה A"
    st(`${abort ? 'נעצר. ' : ''}סיום: ${Object.values(R.ecus).filter(v => v !== '—').length} ECUs, ${Object.keys(snap).length} PIDs, ${R.noise.length} משתנים לבד. ${tcuTxt}. לחץ "שתף דוח".`);
  } catch (err) { st('שגיאה: ' + err.message); }
  finally { paused = false; e.target.textContent = 'התחל בדיקה'; }
};
$('#share').onclick = async () => {
  if (!report) return alert('הרץ קודם בדיקה');
  shareFile(new File([JSON.stringify(report, null, 1)], `n-gauge-report-${report.at.slice(0, 16).replace(/[:T]/g, '-')}.json`, { type: 'application/json' }));
};
// בטלפון: חלון שיתוף. במחשב (או אם השיתוף נכשל): הורדה רגילה. ב-Mac חלון השיתוף נכשל בשקט עם JSON
function shareFile(f) {
  const dl = () => { const a = document.createElement('a'); a.href = URL.createObjectURL(f); a.download = f.name; a.click(); };
  const mobile = navigator.userAgentData?.mobile ?? /iPhone|iPad|Android/.test(navigator.userAgent);
  if (mobile && navigator.canShare?.({ files: [f] })) return navigator.share({ files: [f] }).catch(e => e.name !== 'AbortError' && dl());
  dl();
}
$('#snapA').onclick = () => { A = { ...snap }; $('#out').textContent += '\nA נשמרה'; };
$('#snapB').onclick = () => { B = { ...snap }; $('#out').textContent += '\nB נשמרה'; };
$('#diff').onclick = () => {
  if (!A || !B) return alert('שמור A ו-B');
  const out = []; for (const k of new Set([...Object.keys(A), ...Object.keys(B)])) if (A[k] !== B[k]) out.push(`${k}: ${A[k] ?? '-'}  →  ${B[k] ?? '-'}${[...noise].some(n => n.endsWith(k)) ? '  (משתנה לבד – כנראה רעש)' : ''}`);
  $('#out').textContent = out.length ? out.join('\n') : 'אין הבדלים';
};
function saveRows() { try { localStorage.setItem('recRows', JSON.stringify(rows)); } catch { $('#rows').textContent = 'הזיכרון במכשיר מלא – שתף ונקה'; } }
function drawRows() {
  const n = rows.length - 1, min = n ? Math.round((Date.parse(rows[n][0]) - Date.parse(rows[1][0])) / 60000) : 0;
  $('#rows').textContent = n ? `${n} שורות · ${min} דק׳${rec ? ' · מקליט' : ''}` : 'אין הקלטה';
}
$('#rec').onclick = e => { rec = !rec; e.target.textContent = rec ? 'עצור הקלטה' : 'המשך הקלטה'; saveRows(); drawRows(); };
$('#dl').onclick = async () => {
  if (rows.length < 2) return alert('אין הקלטה');
  shareFile(new File([rows.map(r => r.join(',')).join('\n')], `n-gauge-drive-${rows[1][0].slice(0, 16).replace(/[:T]/g, '-')}.csv`, { type: 'text/csv' }));
};
$('#rclr').onclick = () => { if (rows.length > 1 && !confirm('למחוק את ההקלטה מהמכשיר?')) return; rows = [REC_HEAD]; localStorage.removeItem('recRows'); if (!rec) $('#rec').textContent = 'התחל הקלטה'; drawRows(); };
addEventListener('pagehide', () => rec && saveRows());
drawRows();

// ----- הילוך מוערך: יחס סל״ד/מהירות מכויל בידי המשתמש -----
let ratios = JSON.parse(localStorage.getItem('gearRatios') || '{}'); let curRatio = null;
function drawRatios() { $('#gtab').textContent = Object.keys(ratios).length ? Object.entries(ratios).sort().map(([g, r]) => `${g}: ${r.toFixed(1)}`).join(' · ') : 'אין כיול – ההילוך יוצג "--"'; }
function updateGear(rpm, spd) {
  const el = cells.gear; curRatio = null;
  if (typeof rpm !== 'number' || typeof spd !== 'number' || spd < 8 || rpm < 800) { el.textContent = spd === 0 ? 'N' : '--'; return; }
  curRatio = rpm / spd; let best = null, bd = 0.07;
  for (const [g, r] of Object.entries(ratios)) { const d = Math.abs(curRatio - r) / r; if (d < bd) { bd = d; best = g; } }
  el.textContent = best ?? '--';
}
$('#gsave').onclick = () => { if (!curRatio) return alert('צריך סל״ד ומהירות (מעל 8 קמ״ש)'); ratios[$('#gn').value] = curRatio; localStorage.setItem('gearRatios', JSON.stringify(ratios)); drawRatios(); };
$('#gclr').onclick = () => { ratios = {}; localStorage.removeItem('gearRatios'); drawRatios(); };
drawRatios();
// ----- כיול מהירות: מקדם על 010D (חל גם על הקלטה, מאמן והילוך) -----
const SPD_K_DEF = 110 / 104; // נמדד ב-Elantra N: האפליקציה 104 כשהמד ו-Waze 110
let spdK = +localStorage.getItem('spdK') || SPD_K_DEF;
const drawSpdK = () => $('#stab').textContent = spdK === 1 ? 'ללא כיול' : spdK === SPD_K_DEF ? `ברירת מחדל ×${spdK.toFixed(3)} (+5.8%, לפי Waze)` : `מקדם ×${spdK.toFixed(3)} (${spdK > 1 ? '+' : ''}${((spdK - 1) * 100).toFixed(1)}%)`;
$('#ssave').onclick = () => {
  const a = +$("#sa").value, b = +$("#sb").value, k = spdK * b / a; // לפי מה שמוצג עכשיו, גם אחרי כיול קודם
  if (!(a > 20 && b > 20 && k > 0.8 && k < 1.25)) return alert('הזן שתי מהירויות מעל 20 קמ״ש, בהפרש של עד 20%');
  spdK = k; localStorage.setItem('spdK', k); drawSpdK();
};
$('#sclr').onclick = () => { spdK = SPD_K_DEF; localStorage.removeItem('spdK'); drawSpdK(); }; // איפוס = חזרה לכיול שנמדד
drawSpdK();
// ----- בוסט ו-OL: שיא הבוסט מאז התדלוק (נשמר; מאפסים ידנית בתדלוק) -----
let peak = +localStorage.getItem('boostPeak') || 0;
let refueled = localStorage.getItem('refueled') === '1', learnT = +localStorage.getItem('learnT') || 0, learnAt = 0;
// זמן מצטבר בתנאי הלימוד מאז התדלוק (מנוע חם + עומס מעל הסף). טמפ׳ שמן במקום מים, כי היא כבר נקראת בכל סבב
function learnStep(rpm, load, temp) {
  const now = Date.now(), dt = learnAt ? Math.min(5, (now - learnAt) / 1000) : 0; learnAt = now;
  if (!refueled || ![rpm, load, temp].every(x => typeof x === 'number') || rpm < 600 || temp < OCTANE.learn.minTemp || load < learnLoadMin(rpm)) return;
  learnT += dt; localStorage.setItem('learnT', learnT);
}
const GAUGE_MAX = 25; // psi בקצה הקשת; תצוגה בלבד, לא סף
const psiAngle = p => Math.max(0, Math.min(1, p / GAUGE_MAX)) * 180 - 90; // -90 = שמאל (0), 90 = ימין
$('#thr').style.transform = `rotate(${psiAngle(OCTANE.learned)}deg)`; $('#thr').style.transformOrigin = '100px 100px';
function drawOl() {
  // בוסט נמוך לבדו לא אומר "לא מלומד" (חום מוריד בוסט). אדום רק אחרי תדלוק; ירוק רק אחרי בוסט מלא
  const st = peak >= OCTANE.learned ? 'on' : !refueled ? '' : learnT >= OCTANE.learn.secs ? 'maybe' : 'off';
  $('#ol').className = 'ol ' + st; $('#peak').textContent = peak ? peak : '--';
  $('#pk').style.transform = `rotate(${psiAngle(peak)}deg)`; $('#pk').style.opacity = peak ? 1 : 0;
  $('#oltxt').textContent = { on: 'מלומד', off: `לא מלומד מאז התדלוק · ${Math.floor(learnT / 60)}:${String(Math.floor(learnT % 60)).padStart(2, '0')} דק׳ בעומס`, maybe: 'ייתכן שהלימוד הושלם (הערכה)', '': 'לא ידוע' }[st];
}
let lastBaro = null;
function boostStep(map, baro, rpm) {
  if (typeof baro === 'number') lastBaro = baro;
  baro = lastBaro ?? 101.3; // בהקלטות אמיתיות 0133 לפעמים לא עונה; בלעדיו אין בוסט, אז מניחים גובה פני הים
  if (typeof map !== 'number') return;
  const b = Math.round((map - baro) / 6.895 * 10) / 10; cells.boost.textContent = b;
  $('#arc').style.strokeDasharray = `${Math.max(0, Math.min(1, b / GAUGE_MAX)) * 100} 100`; $('#arc').style.opacity = b > 0 ? 1 : 0; // קצוות עגולים מציירים נקודה גם ב-0
  if (rpm > OCTANE.minRpm && b > peak && b < OCTANE.maxPsi) { peak = b; localStorage.setItem('boostPeak', peak); }
  drawOl();
}
function resetOl() { refueled = true; localStorage.setItem('refueled', '1'); learnT = 0; localStorage.removeItem('learnT'); peak = 0; localStorage.removeItem('boostPeak'); drawOl(); coach.t = 0; coach.out = 0; drawCoach(''); }
$('#peakclr').onclick = resetOl;
// זיהוי תדלוק: עלייה מעל הסף מהמפלס הנמוך ביותר מאז התדלוק הקודם. רק מנוע פועל ו-10 קריאות יציבות, כי המפלס מסונן ומתייצב אחרי התנעה
let fuelBase = JSON.parse(localStorage.getItem('fuelBase') || 'null'); const fuelSt = { v: null, n: 0 };
function fuelStep(v, rpm) {
  if (typeof v !== 'number' || v < 1 || v > 100 || !(rpm > 400)) { fuelSt.n = 0; return; }
  if (fuelSt.n && Math.abs(v - fuelSt.v) <= 3) fuelSt.n++; else { fuelSt.v = v; fuelSt.n = 1; }
  if (fuelSt.n < 10) return;
  const refuel = fuelBase != null && v - fuelBase > OCTANE.refuel;
  if (refuel) { addEvent({ kind: 'fuel', from: fuelBase, to: v }); resetOl(); }
  if (refuel || fuelBase == null || v < fuelBase) { fuelBase = v; localStorage.setItem('fuelBase', v); }
}
// ----- מאמן נוהל לימוד: סופר זמן רציף בטווח המהירות ובהילוך העליון -----
// shortcut: לא נשמר בין טעינות ולא מוכיח לימוד; רק עוזר לבצע את הנוהל
const coach = { t: 0, out: 0, at: 0 };
function coachIn(spd, gear, direct) {
  const C = OCTANE.coach, top = Math.max(...Object.keys(ratios).map(Number).filter(n => n > 0));
  if (typeof spd !== 'number' || spd < C.minKmh || spd > C.maxKmh) return [false, 'מחוץ לטווח 109-159 קמ״ש'];
  if (direct || !Number.isFinite(top)) return [true, 'בטווח (הילוך לא מכויל – לפי מהירות בלבד)'];
  return String(top) === gear ? [true, `בטווח, הילוך ${top}`] : [false, `עבור להילוך ${top}`];
}
function coachStep(spd, gear, direct) {
  const now = Date.now(), dt = coach.at ? Math.min(5, (now - coach.at) / 1000) : 0; coach.at = now;
  const [ok, msg] = coachIn(spd, gear, direct), C = OCTANE.coach; coach.ok = ok;
  if (coach.t >= C.secs) return drawCoach('הנוהל הושלם – בדוק שהבוסט מגיע לפחות ל-17 psi');
  if (ok) { coach.t += dt; coach.out = 0; }
  else if (coach.t > 0 && (coach.out += dt) > C.grace) coach.t = 0;
  drawCoach(coach.t > 0 && !ok ? `${msg} – הספירה מתאפסת בעוד ${Math.ceil(C.grace - coach.out)} שנ׳` : msg);
}
function drawCoach(msg) {
  const C = OCTANE.coach, f = s => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`, done = coach.t >= C.secs;
  if (msg) $('#cotxt').textContent = msg;
  $('#cotime').textContent = `${f(Math.min(coach.t, C.secs))} / ${f(C.secs)}`;
  $('#cobar').style.width = Math.min(100, coach.t / C.secs * 100) + '%'; $('#coach').classList.toggle('done', done);
}
drawOl();
// ----- הילוך ישיר: PID שהמשתמש מצא בגילוי (לא מומצא; אין PID מאומת) -----
// ברירת מחדל: OBDb (Elantra 2025+ DCT) 7E1 2201A4 בית 27. אם לא עונה – חוזרים להערכה מסל״ד/מהירות
let gearMiss = 0;
let gearPid = JSON.parse(localStorage.getItem('gearPid') || 'null') ?? { header: '7E1', req: '2201A4', i: 27, def: true };
const drawGearPid = () => $('#gpinfo').textContent = gearPid ? `פעיל${gearPid.def ? ' (ברירת מחדל, לא מאומת)' : ''}: ${gearPid.header} ${gearPid.req} בית ${gearPid.i}` : 'לא מוגדר – ההילוך מוערך מסל״ד/מהירות';
$('#gpid').onclick = () => { const req = $('#req').value.trim().toUpperCase(); if (!/^([0-9A-F]{2})+$/.test(req)) return alert('הזן בקשה תקינה בשדה הבקשה'); gearPid = { header: $('#hdr').value.trim().toUpperCase() || '7E1', req, i: +$('#gbyte').value || 0 }; localStorage.setItem('gearPid', JSON.stringify(gearPid)); drawGearPid(); };
$('#gpclr').onclick = () => { gearPid = null; localStorage.removeItem('gearPid'); drawGearPid(); };
drawGearPid();
// ----- מסך דלוק + חיבור מחדש -----
async function keepAwake() { try { await navigator.wakeLock?.request('screen'); } catch { } }
document.addEventListener('visibilitychange', () => document.visibilityState === 'visible' && elm && keepAwake());
const _start = start; start = async a => { await keepAwake(); return _start(a); };
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js');

// ----- Fault Codes + Misfire -----
const DTC_INFO = { P0300: 'פספוסי הצתה אקראיים', P0301: 'misfire צילינדר 1', P0302: 'misfire צילינדר 2', P0303: 'misfire צילינדר 3', P0304: 'misfire צילינדר 4' };
const lastMf = {}, seenDtc = new Set();
async function readFaults() {
  if (!elm) return alert('התחבר קודם');
  paused = true; await new Promise(r => setTimeout(r, 800));
  try {
    let tab = '<tr><th></th><th>ממוצע 10 מחזורים</th><th>מחזור נוכחי</th></tr>';
    for (const [mid, name] of MISFIRE_MIDS) {
      const r = await elm.query('06' + mid, '7DF'), v = {};
      if (r.ok) for (const x of parseMode06(r.data)) if (TID_NAMES[x.tid]) v[x.tid] = x.value;
      tab += `<tr><td>${name}</td>` + (r.ok ? [0x0B, 0x0C].map(t => `<td class="${v[t] > 0 ? 'hot' : ''}">${v[t] ?? '–'}</td>`).join('') : '<td colspan="2"><small>לא נתמך</small></td>') + '</tr>';
      for (const t of [0x0B, 0x0C]) { const n = v[t]; if (n == null) continue; const k = mid + t; if (n > (lastMf[k] ?? 0)) addEvent({ kind: 'misfire', label: name, value: n, mode: TID_NAMES[t] }); lastMf[k] = n; }
    }
    $('#mftab').innerHTML = tab;
    let html = '';
    for (const [m, label] of [['03', 'שמורות'], ['07', 'ממתינות'], ['0A', 'קבועות (לא נמחקות)']]) {
      const r = await elm.query(m, '7DF'), codes = r.ok ? decodeDtcs(r.data) : null;
      html += `<small>${label}</small>` + (codes === null ? `<div class="empty">לא זמין (${r.error || '?'})</div>` : codes.length ? `<div class="codes">${codes.map(c => `<div class="code">${c}<small>${DTC_INFO[c] || ''}</small></div>`).join('')}</div>` : '<div class="ok" style="margin:8px 0">✓ אין</div>');
      for (const c of codes || []) if (!seenDtc.has(c)) { seenDtc.add(c); addEvent({ kind: 'dtc', code: c, src: label }); }
    }
    $('#dtcs').innerHTML = html;
  } finally { paused = false; }
}
$('#mf').onclick = readFaults;
setInterval(() => $('#mfauto').checked && elm && readFaults(), 15000);
// Mode 04: מחיקת קודים שמורים/ממתינים (לא קבועים). פקודה לרכב – רק בלחיצה מפורשת + אישור. מאפס גם ניטורי מוכנות (Readiness)
$('#mfclr').onclick = async () => {
  if (!elm) return alert('התחבר קודם');
  if (!confirm('למחוק את קודי התקלה השמורים? הפעולה מוחקת גם את נורת ה-Check ומאפסת את ניטורי המוכנות (Readiness) – הרכב יצטרך מחזורי נהיגה כדי ללמוד מחדש. קודים קבועים לא נמחקים.')) return;
  paused = true; await new Promise(r => setTimeout(r, 300));
  try { const r = await elm.query('04', '7DF'); alert(r.ok ? 'נמחק. קרא שוב כדי לוודא.' : 'נכשל: ' + (r.error || '?')); seenDtc.clear(); if (r.ok) await readFaults(); }
  finally { paused = false; }
};
