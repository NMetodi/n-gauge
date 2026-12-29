// הגדרות PID. status: 'std' = תקן OBD-II, 'community' = דווח בפורומים (לא מאומת בדגם שלך), 'unknown' = חסר – צריך גילוי
// f(d) מקבל את בתי הנתונים (אחרי הד השירות). אות A = d[0] כמו ב-Torque.
const T = (i) => (d) => d[i] - 40;
export const GAUGES = [
  { id: 'oil',  name: 'טמפ׳ שמן מנוע', unit: '°C', req: '015C', status: 'std', f: T(0),
    note: 'תקן. אם "No data" – נסה את E001 (CVVT) למטה' },
  { id: 'oil2', name: 'טמפ׳ שמן מנוע', unit: '°C', req: '22E001', header: '7E0', status: 'verified', f: d => d[34] * 0.75 - 48,
    note: 'אומת ב-Elantra N 2026-12-29: 86°C כמו מסך הרכב. 015C לא נתמך ב-N' },
  { id: 'iat2', name: 'יניקה (E001)', unit: '°C', req: '22E001', header: '7E0', status: 'verified', f: d => d[33] * 0.75 - 48,
    note: 'אומת מול 010F ב-N (43 מול 43.5)' },
  { id: 'iat',  name: 'יניקת אוויר', unit: '°C', req: '010F', status: 'std', f: T(0) },
  { id: 'rpm',  name: 'סל״ד', unit: 'rpm', req: '010C', status: 'std', f: d => Math.round((d[0] * 256 + d[1]) / 4) },
  { id: 'spd',  name: 'מהירות', unit: 'קמ״ש', req: '010D', status: 'std', f: d => d[0] },
  // בוסט מחושב: MAP (010B) פחות לחץ ברומטרי (0133). לא אומת ב-N
  { id: 'map',  name: 'MAP', unit: 'kPa', req: '010B', status: 'std', f: d => d[0] },
  { id: 'baro', name: 'ברומטרי', unit: 'kPa', req: '0133', status: 'std', f: d => d[0] },
  { id: 'boost', name: 'בוסט', unit: 'psi', req: null, status: 'community', derived: true },
  { id: 'gear', name: 'הילוך (הערכה)', unit: '', req: null, status: 'unknown', derived: true,
    note: 'מחושב מסל״ד/מהירות לפי כיול (ראה למטה). PID ישיר מה-TCU עוד לא נמצא' },
  { id: 'atf',  name: 'טמפ׳ שמן גיר', unit: '°C', req: '21A0', header: '7E1', status: 'community', f: T(0),
    note: 'מ-i30 2016 (מנוע/גיר ידני אחר) – כנראה לא יעבוד ב-N, דורש גילוי' },
  // לימוד נוק – הקרוב ביותר ללימוד אוקטן. בתים M..P (12-15) ו-U..X (20-23), מסומן /5 מעלות
  ...[0, 1, 2, 3].flatMap(c => [
    { id: 'kr' + c, name: `נוק Retard צילינדר ${c + 1}`, unit: '°', req: '22E00A', header: '7E0', status: 'community', f: d => ((d[12 + c] << 24) >> 24) / 5, group: 'knock' },
    { id: 'kl' + c, name: `נוק Learning צילינדר ${c + 1}`, unit: '°', req: '22E00A', header: '7E0', status: 'community', f: d => ((d[20 + c] << 24) >> 24) / 5, group: 'knock' },
  ]),
  // מועמדים ללימוד אוקטן: השתנו בין לפני/אחרי תדלוק (2026-12-29) ולא משתנים לבד. נרשמים בהקלטה, בלי אריח
  { id: 'e01c_41', name: 'E01C בית 41', unit: '', req: '22E01C', header: '7E0', status: 'community', slow: true, f: d => d[41] }, // 20 מלומד → 0 אחרי תדלוק
  ...['22E01C', '22E01E', '22E013', '22E00A'].map(req => ({ id: req.slice(2).toLowerCase(), name: req, unit: '', req, header: '7E0', status: 'community', slow: true, hex: true })),
  { id: 'oct', name: 'מצב לימוד אוקטן', unit: '', req: null, status: 'unknown',
    note: 'אין PID אוקטן. עקוב אחרי Knock Learning למעלה; אחרת השוואת תמונות מצב' },
];

// חיווי לימוד אוקטן (OL) לפי שיא בוסט. דיווחי בעלים: לפני לימוד ~15 psi, אחרי ~17-19. לא נמצא PID ישיר
export const OCTANE = { learned: 16.5, seen: 14, minRpm: 2500, maxPsi: 30,
  // מאמן: טווח מהירות לפי ספר הרכב, יעד 7 דק׳ (המלצת בעלים 7-10), יציאה מהטווח מעל grace שניות מאפסת
  coach: { minKmh: 109, maxKmh: 159, secs: 420, grace: 15 } };
// ערך מעל הסף נצבע באדום
export const LIMITS = { oil: 125, oil2: 125, atf: 120, iat: 60, iat2: 60 };

// ---- Misfire ----
// Mode 06 על CAN: MID A1=כללי, A2..A5 = צילינדרים 1-4. TID 0B = ממוצע 10 מחזורי נסיעה, 0C = מחזור נוכחי
export const MISFIRE_MIDS = [['A1', 'כללי'], ['A2', 'צילינדר 1'], ['A3', 'צילינדר 2'], ['A4', 'צילינדר 3'], ['A5', 'צילינדר 4']];
export const TID_NAMES = { 0x0B: 'ממוצע 10 מחזורים', 0x0C: 'מחזור נוכחי' };
export function parseMode06(d) {
  const out = [];
  for (let i = 0; i + 8 <= d.length; i += 8) {
    const w = (k) => d[i + k] * 256 + d[i + k + 1];
    out.push({ tid: d[i], uas: d[i + 1], value: w(2), min: w(4), max: w(6) });
  }
  return out;
}
export function decodeDtcs(d) {
  if (d.length % 2 === 1 && d[0] === (d.length - 1) / 2) d = d.slice(1);   // בית ספירה ב-CAN
  const codes = [];
  for (let i = 0; i + 1 < d.length; i += 2) {
    if (!d[i] && !d[i + 1]) continue;
    const L = 'PCBU'[d[i] >> 6], n1 = (d[i] >> 4) & 3, h = n => n.toString(16).toUpperCase();
    codes.push(`${L}${n1}${h(d[i] & 15)}${h(d[i + 1] >> 4)}${h(d[i + 1] & 15)}`);
  }
  return codes;
}
