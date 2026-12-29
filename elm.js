// ELM327 over BLE (Web Bluetooth) + תגובת דמו + פענוח תשובות
export const hex2 = (n) => n.toString(16).toUpperCase().padStart(2, '0');

// מפענח תשובת ELM (ATH0, ATS0) לבתים. תומך בתשובות מרובות פריימים (ISO-TP "0:" "1:")
export function parseResponse(text) {
  // קוראים זולים מדביקים מסגרות לשורה אחת: "411120 2: 1120..." – מפרקים לשורות
  const lines = text.toUpperCase().split(/[\r\n]+|\s+(?=[0-9A-F]:)/).map(s => s.trim()).filter(Boolean);
  const err = lines.find(l => /NO DATA|UNABLE|ERROR|\?|STOPPED|CAN ERROR|BUS/.test(l));
  if (err) return { ok: false, error: err, bytes: [] };
  const frames = [], single = [];
  for (const l of lines) {
    if (/^SEARCHING/.test(l)) continue;
    const m = l.match(/^([0-9A-F]):\s*([0-9A-F\s]+)$/);
    if (m) frames.push([parseInt(m[1], 16), m[2]]);
    else if (/^[0-9A-F]{3}$/.test(l)) continue; // שורת אורך
    else if (/^[0-9A-F\s]+$/.test(l)) single.push(l);
  }
  // מסגרות בלי "0:" הן זבל של קורא זול ולא תשובה מרובת מסגרות
  const str = frames.some(f => f[0] === 0) ? frames.sort((a, b) => a[0] - b[0]).map(f => f[1]).join(' ') : single.join(' ');
  const bytes = str.split(/\s+/).filter(Boolean).flatMap(t => t.match(/.{1,2}/g)).map(h => parseInt(h, 16));
  return { ok: bytes.length > 0, bytes, error: bytes.length ? null : 'ריק' };
}

// מחזיר רק בתי נתונים אחרי הד השירות (41 xx / 62 xx xx / 61 xx)
export function payload(req, bytes) {
  const mode = parseInt(req.slice(0, 2), 16), idLen = mode === 0x22 ? 2 : [3, 7, 0xA].includes(mode) ? 0 : 1;
  const echo = [mode + 0x40, ...(req.slice(2).match(/.{2}/g) || []).slice(0, idLen).map(h => parseInt(h, 16))];
  for (let i = 0; i + echo.length <= bytes.length; i++)
    if (echo.every((b, k) => bytes[i + k] === b)) return bytes.slice(i + echo.length);
  return null;
}

const KNOWN_SERVICES = [0xfff0, 0xffe0, 0x18f0, 0xfffe, 0xffb0, 0xae00, 0xfe00,
  '0000fff0-0000-1000-8000-00805f9b34fb', 'e7810a71-73ae-499d-8c15-faa9aef0c3f2'];

export class ElmBle {
  constructor(log = () => {}) { this.log = log; this.buf = ''; this.waiter = null; this.q = Promise.resolve(); this.header = null; this.down = false; this.manual = false; this.onState = () => {}; }
  async connect() {
    this.dev = await navigator.bluetooth.requestDevice({ acceptAllDevices: true, optionalServices: KNOWN_SERVICES });
    this.dev.addEventListener('gattserverdisconnected', () => !this.manual && this.reconnect());
    await this.link(); this.name = this.dev.name;
  }
  async link() {
    const srv = await this.dev.gatt.connect();
    let rx, tx;
    for (const s of await srv.getPrimaryServices()) {
      for (const c of await s.getCharacteristics()) {
        const p = c.properties;
        if (!rx && (p.notify || p.indicate)) rx = c;
        if (!tx && (p.write || p.writeWithoutResponse)) tx = c;
      }
      if (rx && tx) break;
    }
    if (!rx || !tx) throw new Error('לא נמצאו מאפייני קריאה/כתיבה בהתקן (ייתכן שזה ELM327 קלאסי / לא BLE)');
    this.tx = tx; this.buf = ''; this.waiter = null; this.header = null; await rx.startNotifications();
    rx.addEventListener('characteristicvaluechanged', e => this.onData(new TextDecoder().decode(e.target.value)));
    // התקן BLE אחר (פס לדים, שעון) נבחר בטעות מהרשימה: קורא אמיתי עונה ל-ATZ/ATI עם ELM/STN/גרסה
    const id = await this.raw('ATZ', 4000) + ' ' + await this.raw('ATI', 3000);
    if (!/ELM|STN|OBD|V\d\.\d/i.test(id)) {
      this.manual = true; this.dev.gatt.disconnect();
      throw new Error(`"${this.dev.name || 'ההתקן'}" לא עונה כמו קורא OBD (${id.trim().slice(0, 40)}). לחץ "חבר" ובחר את הקורא`);
    }
    for (const c of ['ATE0', 'ATL0', 'ATS0', 'ATH0', 'ATCAF1']) await this.raw(c, 4000);
    // ה-N הוא CAN 11-bit 500k (ATSP6): בלי חיפוש פרוטוקול. אם אין תשובה – חיפוש אוטומטי עם זמן ארוך
    await this.raw('ATSP6', 4000);
    if (!/41\s?00/.test(await this.raw('0100', 8000))) { await this.raw('ATSP0', 4000); await this.raw('0100', 20000); }
  }
  // חיבור מחדש אחרי נפילה: עד ~60 ניסיונות, כל 2 שניות. בזמן הנפילה raw/query מחזירים שגיאה מיד
  async reconnect() {
    if (this.down) return; this.down = true; this.onState('reconnecting');
    for (let i = 0; i < 60 && !this.manual; i++) {
      await new Promise(r => setTimeout(r, 2000));
      this.relinking = true;
      try { await this.link(); this.down = false; this.onState('connected'); return; } catch (e) { this.log('reconnect', e.message); } finally { this.relinking = false; }
    }
    this.lost = true; this.onState('lost'); // down נשאר true: בקשות נכשלות מיד
  }
  onData(t) {
    this.buf += t;
    if (this.buf.includes('>') && this.waiter) { const w = this.waiter; this.waiter = null; w(this.buf.replace(/>/g, '')); this.buf = ''; }
  }
  raw(cmd, timeout = 3000) {
    if (this.down && !this.relinking) return Promise.resolve('ERROR DISCONNECTED');
    const run = () => new Promise(async (resolve) => {
      // פקודה חדשה קוטעת את הקודמת ("STOPPED"): מחכים שהקורא יסיים את מה שנגמר ב-TIMEOUT
      if (this.pending) await Promise.race([this.pending, new Promise(r => setTimeout(r, 10000))]);
      this.pending = null; this.buf = '';
      const t = setTimeout(() => { this.pending = new Promise(r => { this.waiter = r; }); resolve('TIMEOUT'); }, timeout);
      this.waiter = r => { clearTimeout(t); resolve(r); };
      const data = new TextEncoder().encode(cmd + '\r');
      for (let i = 0; i < data.length; i += 20) {
        const ch = data.slice(i, i + 20);
        this.tx.properties.writeWithoutResponse ? await this.tx.writeValueWithoutResponse(ch) : await this.tx.writeValue(ch);
      }
    });
    const p = this.q.then(run); this.q = p.catch(() => {}); return p.then(r => { this.log(cmd, r); return r; });
  }
  async header7E0() { if (this.header !== '7E0') await this.query('3E00', '7E0'); } // לפקודות raw שאין להן הד תקני
  // שליחת בקשה עם כותרת ECU (ATSH) אופציונלית; מחזיר {ok, data:[...], bytes}
  async query(req, header = '7DF', retry = true) {
    if (header !== this.header) {
      await this.raw('ATSH' + header); this.header = header;
      await this.raw(header === '7DF' ? 'ATAR' : 'ATCRA' + (parseInt(header, 16) + 8).toString(16).toUpperCase(), 1500);
    }
    const r = parseResponse(await this.raw(req, 5000));
    if (!r.ok) return r;
    const data = payload(req, r.bytes);
    if (data) return { ok: true, data, bytes: r.bytes };
    // לרוב זו תשובה מאוחרת של הבקשה הקודמת; ניסיון חוזר אחד
    return retry ? this.query(req, header, false) : { ok: false, error: 'תשובה לא תואמת', bytes: r.bytes };
  }
  disconnect() { this.manual = true; this.dev?.gatt?.connected && this.dev.gatt.disconnect(); }
}

// מתאם דמו כדי לבדוק את הממשק בלי רכב
export class ElmDemo {
  constructor(log = () => {}) { this.log = log; this.name = 'דמו'; this.t = 0; }
  async connect() {}
  async header7E0() {}
  async raw(cmd) { const r = cmd.startsWith('23') ? '7F2311' : 'OK'; this.log(cmd, r); return r; }
  async query(req, header) {
    await new Promise(r => setTimeout(r, 40)); this.t += 0.1; const w = Math.sin(this.t) * 0.5 + 0.5;
    const B = (...a) => ({ ok: true, data: a, bytes: a });
    switch (req) {
      case '0105': return B(40 + 90);
      case '010F': return B(40 + 32 + Math.round(w * 6));
      case '015C': return B(40 + 95 + Math.round(w * 15));
      case '010C': { const v = (1500 + w * 5500) * 4; return B(v >> 8, v & 255); }
      case '010D': return B(Math.round(w * 160));
      case '21A0': return B(40 + 95 + Math.round(w * 50));
      case '3E00': return header === '7E1' ? B(0x7E, 0) : header === '7E0' ? B(0x7E, 0) : { ok: false, error: 'NO DATA', bytes: [] };
      case '22E00A': { const a = new Array(26).fill(0); for (let c = 0; c < 4; c++) { a[12 + c] = c === 2 ? (256 - Math.round(w * 10)) & 255 : 0; a[20 + c] = 256 - 2 - c; } return B(...a); }
      case '22E01C': return B(...new Array(66).fill(0).map((_, i) => i === 41 ? Math.round(w * 20) : i));
      case '2201A5': return header === '7E1' ? B(255, 240, 0, 0, 0, 0, 40 + 70 + Math.round(w * 30), 40 + 68 + Math.round(w * 30)) : { ok: false, error: 'NO DATA', bytes: [] };
      case '2201A4': return header === '7E1' ? B(...new Array(40).fill(0).map((_, i) => i === 27 ? 1 + Math.floor(w * 7.99) : 0)) : { ok: false, error: 'NO DATA', bytes: [] };
      case '010B': return B(Math.round(100 + w * 125));
      case '0143': { const v = Math.round((0.3 + w) * 255); return B(v >> 8, v & 255); }
      case '0133': return B(100);
      case '03': return B(2, 0x03, 0x01, 0x03, 0x02);
      case '07': return B(0);
      case '06A2': case '06A3': case '06A4': case '06A5': { const n = req === '06A3' ? 2 : 0; return B(0x0B, 0x24, 0, n, 0, 0, 0, 10, 0x0C, 0x24, 0, n ? 1 : 0, 0, 0, 0, 10); }
      case '22E001': return B(...new Array(40).fill(0).map((_, i) => i === 34 ? 190 + Math.round(w * 10) : i === 33 ? 120 : i === 35 ? (this.t > 40 ? 90 : 20) : 0));
      default: return { ok: false, error: 'NO DATA', bytes: [] };
    }
  }
  disconnect() {}
}
