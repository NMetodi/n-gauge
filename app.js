import { ElmBle, ElmDemo, hex2 } from './elm.js';
import { GAUGES, LIMITS, MISFIRE_MIDS, TID_NAMES, parseMode06, decodeDtcs } from './pids.js';
const $ = s => document.querySelector(s);
const consoleLog = [];
const log = (c, r) => { consoleLog.push(`> ${c}\n${String(r).trim()}`); if (consoleLog.length > 400) consoleLog.shift(); };
let elm = null, running = false, paused = false, rec = false; const rows = [['t', ...GAUGES.filter(g => g.req).map(g => g.id)]];
const cells = {};
for (const g of GAUGES) {
  const d = document.createElement('div'); d.className = 'g';
  d.innerHTML = `<div class="n">${g.name}</div><div class="v">--</div><div class="u">${g.unit}</div><div class="s ${g.status}">${g.note || ''}</div>`;
  $('#grid').append(d); cells[g.id] = d.querySelector('.v');
}
document.querySelectorAll('nav button').forEach(b => b.onclick = () => {
  document.querySelectorAll('nav button').forEach(x => x.classList.toggle('on', x === b));
  ['live', 'disc', 'log'].forEach(t => $('#' + t).classList.toggle('hide', t !== b.dataset.t));
  if (b.dataset.t === 'disc') $('#out').textContent = consoleLog.slice(-60).join('\n');
});
let start = async function (adapter) {
  try { elm = adapter; await elm.connect(); $('#st').textContent = 'מחובר: ' + elm.name; loop(); }
  catch (e) { $('#st').textContent = 'שגיאה: ' + e.message; }
};
$('#bt').onclick = () => navigator.bluetooth ? start(new ElmBle(log)) : alert('Web Bluetooth נתמך ב-Chrome באנדרואיד/מחשב בלבד (לא ב-iOS Safari).');
$('#demo').onclick = () => start(new ElmDemo(log));
async function loop() {
  if (running) return; running = true;
  const cache = new Map(); // בקשה משותפת (צמיגים) נשלחת פעם אחת בסבב
  while (elm) {
    if (paused) { await new Promise(r => setTimeout(r, 200)); continue; }
    cache.clear(); const rowv = {};
    for (const g of GAUGES.filter(g => g.req)) {
      const slow = g.group === 'tires' || g.group === 'knock' || g.id === 'atf';
      if (slow && (loop.n = (loop.n || 0)) % 20 !== 0 && g.last !== undefined) { cells[g.id].textContent = g.last; continue; }
      const key = (g.header || '7DF') + g.req;
      if (!cache.has(key)) cache.set(key, await elm.query(g.req, g.header));
      const r = cache.get(key);
      let v = '--';
      if (r.ok) { try { const x = g.f(r.data); v = x == null || Number.isNaN(x) ? '--' : (Math.round(x * 10) / 10); } catch { } }
      g.last = v; cells[g.id].textContent = v; rowv[g.id] = v; cells[g.id].classList.toggle('hot', typeof v === 'number' && LIMITS[g.id] != null && v > LIMITS[g.id]);
    }
    loop.n = (loop.n || 0) + 1;
    updateGear(GAUGES.find(g => g.id === 'rpm').last, GAUGES.find(g => g.id === 'spd').last);
    if (rec) rows.push([Date.now(), ...GAUGES.filter(g => g.req).map(g => rowv[g.id] ?? '')]);
    $('#rows').textContent = rows.slice(-30).map(r => r.join(',')).join('\n');
  }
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
$('#sweep').onclick = async () => {
  if (!elm) return alert('התחבר קודם');
  const [a, b] = $('#rng').value.split('-').map(s => parseInt(s, 16)); snap = {}; paused = true; await new Promise(r => setTimeout(r, 1500));
  const h = $('#hdr').value.trim().toUpperCase() || '7E0';
  for (let p = a; p <= b; p++) {
    const req = '22' + p.toString(16).toUpperCase().padStart(4, '0'); const r = await elm.query(req, h);
    if (r.ok) snap[req] = r.data.map(hex2).join(' ');
    else { const i = r.bytes?.indexOf(0x7F); if (i >= 0 && r.bytes[i + 1] === 0x22 && r.bytes[i + 2] !== 0x31) snap[req] = 'NRC ' + hex2(r.bytes[i + 2]); } // NRC 31 = לא קיים; כל קוד אחר = ה-PID קיים אך נדחה
    $('#out').textContent = `סורק ${req}… נמצאו ${Object.keys(snap).length}\n` + Object.entries(snap).map(([k, v]) => `${k}: ${v}`).join('\n');
  }
  paused = false; $('#out').textContent += '\nסיום. לחץ "תמונה A/B".';
};
$('#snapA').onclick = () => { A = { ...snap }; $('#out').textContent += '\nA נשמרה'; };
$('#snapB').onclick = () => { B = { ...snap }; $('#out').textContent += '\nB נשמרה'; };
$('#diff').onclick = () => {
  if (!A || !B) return alert('שמור A ו-B');
  const out = []; for (const k of new Set([...Object.keys(A), ...Object.keys(B)])) if (A[k] !== B[k]) out.push(`${k}: ${A[k] ?? '-'}  →  ${B[k] ?? '-'}`);
  $('#out').textContent = out.length ? out.join('\n') : 'אין הבדלים';
};
$('#rec').onclick = e => { rec = !rec; e.target.textContent = rec ? 'עצור הקלטה' : 'התחל הקלטה'; };
$('#dl').onclick = () => { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([rows.map(r => r.join(',')).join('\n')])); a.download = 'obd-log.csv'; a.click(); };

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
// ----- מסך דלוק + חיבור מחדש -----
async function keepAwake() { try { await navigator.wakeLock?.request('screen'); } catch { } }
document.addEventListener('visibilitychange', () => document.visibilityState === 'visible' && elm && keepAwake());
const _start = start; start = async a => { await keepAwake(); return _start(a); };
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js');

// ----- Misfire -----
async function readMisfire() {
  if (!elm) return alert('התחבר קודם');
  paused = true; await new Promise(r => setTimeout(r, 800)); const lines = [];
  try {
    for (const [mid, name] of MISFIRE_MIDS) {
      const r = await elm.query('06' + mid, '7DF');
      if (!r.ok) { lines.push(`${name}: ${r.error || 'לא נתמך'}`); continue; }
      const t = parseMode06(r.data).filter(x => TID_NAMES[x.tid]).map(x => `${TID_NAMES[x.tid]}=${x.value}`);
      lines.push(`${name}: ${t.join(' · ') || 'אין נתון'}`);
    }
    for (const [m, label] of [['03', 'שגיאות שמורות'], ['07', 'ממתינות']]) {
      const r = await elm.query(m, '7DF');
      const codes = r.ok ? decodeDtcs(r.data) : [];
      lines.push(`${label}: ${r.ok ? (codes.join(', ') || 'אין') : (r.error || '?')}`);
      if (codes.some(c => /^P030/.test(c))) lines.push('⚠ זוהה misfire (P030x)');
    }
  } finally { paused = false; }
  $('#mfout').textContent = lines.join('\n');
}
$('#mf').onclick = readMisfire;
setInterval(() => $('#mfauto').checked && elm && readMisfire(), 15000);
