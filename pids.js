// הגדרות PID. status: 'std' = תקן OBD-II, 'community' = דווח בפורומים (לא מאומת בדגם שלך), 'unknown' = חסר – צריך גילוי
// f(d) מקבל את בתי הנתונים (אחרי הד השירות). אות A = d[0] כמו ב-Torque.
const T = (i) => (d) => d[i] - 40;
export const GAUGES = [
  { id: 'oil',  name: 'טמפ׳ שמן מנוע', unit: '°C', req: '015C', status: 'std', f: T(0),
    note: 'תקן. אם "No data" – נסה את E001 (CVVT) למטה' },
  { id: 'oil2', name: 'שמן מנוע (E001)', unit: '°C', req: '22E001', header: '7E0', status: 'community', f: d => d[34] * 0.75 - 48,
    note: 'מאגר CN7 (1.6, לא N): בית AI*0.75-48. לאמת ב-N' },
  { id: 'iat2', name: 'יניקה (E001)', unit: '°C', req: '22E001', header: '7E0', status: 'community', f: d => d[33] * 0.75 - 48,
    note: 'מאגר CN7: בית AH*0.75-48' },
  { id: 'iat',  name: 'יניקת אוויר', unit: '°C', req: '010F', status: 'std', f: T(0) },
  { id: 'rpm',  name: 'סל״ד', unit: 'rpm', req: '010C', status: 'std', f: d => (d[0] * 256 + d[1]) / 4 },
  { id: 'spd',  name: 'מהירות', unit: 'קמ״ש', req: '010D', status: 'std', f: d => d[0] },
  { id: 'gear', name: 'הילוך (הערכה)', unit: '', req: null, status: 'unknown', derived: true,
    note: 'מחושב מסל״ד/מהירות לפי כיול (ראה למטה). PID ישיר מה-TCU עוד לא נמצא' },
  { id: 'atf',  name: 'טמפ׳ שמן גיר', unit: '°C', req: '21A0', header: '7E1', status: 'community', f: T(0),
    note: 'מ-i30 2016 (מנוע/גיר ידני אחר) – כנראה לא יעבוד ב-N, דורש גילוי' },
  // מיפוי לפי מאגר CN7 (gdincu): FL=E/F, FR=J/K, RR=O/P, RL=T/U
  ...[['FL', 4], ['FR', 9], ['RR', 14], ['RL', 19]].flatMap(([n, i]) => [
    { id: 'tp' + n, name: `צמיג ${n} לחץ`, unit: 'psi', req: '22C00B', header: '7A0', status: 'community', f: d => d[i] / 5, group: 'tires' },
    { id: 'tt' + n, name: `צמיג ${n} טמפ׳`, unit: '°C', req: '22C00B', header: '7A0', status: 'community', f: d => d[i + 1] - 50, group: 'tires' },
  ]),
  // לימוד נוק – הקרוב ביותר ללימוד אוקטן. בתים M..P (12-15) ו-U..X (20-23), מסומן /5 מעלות
  ...[0, 1, 2, 3].flatMap(c => [
    { id: 'kr' + c, name: `נוק Retard צילינדר ${c + 1}`, unit: '°', req: '22E00A', header: '7E0', status: 'community', f: d => ((d[12 + c] << 24) >> 24) / 5, group: 'knock' },
    { id: 'kl' + c, name: `נוק Learning צילינדר ${c + 1}`, unit: '°', req: '22E00A', header: '7E0', status: 'community', f: d => ((d[20 + c] << 24) >> 24) / 5, group: 'knock' },
  ]),
  { id: 'oct', name: 'מצב לימוד אוקטן', unit: '', req: null, status: 'unknown',
    note: 'אין PID אוקטן. עקוב אחרי Knock Learning למעלה; אחרת השוואת תמונות מצב' },
];

// ערך מעל הסף נצבע באדום
export const LIMITS = { oil: 125, oil2: 125, atf: 120, iat: 60, iat2: 60, tpFL: 45, tpFR: 45, tpRL: 45, tpRR: 45, ttFL: 70, ttFR: 70, ttRL: 70, ttRR: 70 };
