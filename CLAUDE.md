# N-Gauge – הקשר לפרויקט

אפליקציית PWA (Web Bluetooth + ELM327 BLE) שמציגה נתוני OBD ברכבי Hyundai N:
Elantra N 2025+, i30 N, i20 N. המשתמש מדבר עברית. הממשק בעברית ו-RTL.

## קבצים
- `elm.js` – תקשורת BLE עם ELM327, פענוח תשובות (כולל multi-frame), `ElmDemo` לבדיקה בלי רכב.
- `pids.js` – הגדרות PID, ספי חום, Misfire (Mode 06 / DTC). `status`: std / community / unknown.
- `app.js` – ממשק, לולאת קריאה, כלי גילוי PIDs, כיול הילוך, Misfire.
- `HOSTING.md` – אירוח ב-HTTPS (Web Bluetooth דורש HTTPS או localhost).

## הרצה
`python3 -m http.server 8000` ← Chrome ← http://localhost:8000 ← כפתור "דמו".

## מצב ה-PIDs (חשוב)
- שמן מנוע: `22E001` כותרת `7E0` (מאגר CN7 של gdincu, מנוע 1.6, לא N – לא מאומת ב-N).
- צמיגים: `22C00B` כותרת `7A0` (אותו מאגר).
- Knock Retard/Learning: `22E00A` – הקרוב ביותר ללימוד אוקטן (אין PID אוקטן מתועד).
- טמפ׳ שמן גיר ו-PID ישיר להילוך: לא נמצאו. ההילוך מוערך מסל״ד/מהירות עם כיול.
- Misfire: Mode 06 MID A1–A5 + DTC P030x. לא נבדק על רכב.
- Peak Gauge (מוצר מסחרי) מראה שהנתונים נקראים ב-Elantra N CN7 – אבל ה-PIDs שלהם לא פומביים.

## חוקי עבודה
- אל תמציא PIDs ואל תציג אותם כמאומתים. סמן `community` עד שיאומת על רכב.
- לא לשמור ב-repo נתוני רכב אישיים (VIN וכד׳).

## הצעדים הבאים
1. אימות על רכב אמיתי עם קורא BLE (OBDLink MX+ / CX) וכלי הגילוי.
2. חיפוש PID של טמפ׳ גיר והילוך (TCU, כנראה כותרת 7E1/7E2) דרך סריקת Mode 22.
3. אחר כך: מכשיר חיצוני (ESP32 + מסך) עם אותו פרוטוקול.
