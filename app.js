import { ElmBle, ElmDemo, hex2 } from './elm.js';
import { GAUGES } from './pids.js';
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
async function start(adapter) {
  try { elm = adapter; await elm.connect(); $('#st').textContent = 'מחובר: ' + elm.name; loop(); }
  catch (e) { $('#st').textContent = 'שגיאה: ' + e.message; }
}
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
      g.last = v; cells[g.id].textContent = v; rowv[g.id] = v;
    }
    loop.n = (loop.n || 0) + 1;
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
let snap = {}, A = null, B = null;
$('#sweep').onclick = async () => {
  if (!elm) return alert('התחבר קודם');
  const [a, b] = $('#rng').value.split('-').map(s => parseInt(s, 16)); snap = {}; paused = true; await new Promise(r => setTimeout(r, 1500));
  const h = $('#hdr').value.trim().toUpperCase() || '7E0';
  for (let p = a; p <= b; p++) {
    const req = '22' + p.toString(16).toUpperCase().padStart(4, '0'); const r = await elm.query(req, h);
    if (r.ok) snap[req] = r.data.map(hex2).join(' ');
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
