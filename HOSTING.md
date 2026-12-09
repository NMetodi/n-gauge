# אירוח ב-HTTPS

Web Bluetooth עובד רק בהקשר מאובטח: HTTPS או `localhost`. האפליקציה היא קבצים סטטיים בלבד, בלי שרת ובלי build,
ולכן כל אירוח סטטי מתאים. שורש האתר הוא שורש ה-repo (`index.html`).

## אפשרות 1 (מומלצת): Cloudflare Pages – חינם, עובד עם repo פרטי
1. כניסה ל-https://dash.cloudflare.com ← Workers & Pages ← Create ← Pages ← Connect to Git.
2. לאשר גישה ל-GitHub ולבחור את `NMetodi/n-gauge`.
3. Production branch: `main`.
4. Framework preset: `None`. Build command: ריק. Build output directory: `/` (או ריק).
5. Save and Deploy. מתקבלת כתובת `https://<שם>.pages.dev`.
6. כל `git push` ל-`main` מעדכן את האתר אוטומטית.

## אפשרות 2: Netlify – חינם, עובד עם repo פרטי
1. https://app.netlify.com ← Add new site ← Import an existing project ← GitHub ← `n-gauge`.
2. Build command: ריק. Publish directory: `.`
3. Deploy. מתקבלת כתובת `https://<שם>.netlify.app`.

## אפשרות 3: GitHub Pages
דורש repo ציבורי (או חשבון בתשלום). Settings ← Pages ← Source: Deploy from a branch ← `main` / `(root)`.
הכתובת: `https://nmetodi.github.io/n-gauge/`. האפליקציה אינה מכילה סודות, אך ה-PIDs גלויים לכולם.

## פיתוח מקומי בלי אירוח
- במחשב: `python3 -m http.server 8000` ופתיחת `http://localhost:8000` ב-Chrome.
- טלפון אנדרואיד דרך USB: הפעל USB debugging, ב-Chrome במחשב פתח `chrome://inspect/#devices` ← Port forwarding
  `8000 → localhost:8000`, ובטלפון פתח `http://localhost:8000`.

## התקנה בטלפון
1. פתח את הכתובת ב-**Chrome באנדרואיד**.
2. תפריט ⋮ ← Add to Home screen / Install app.
3. בפעם הראשונה: אשר הרשאת Bluetooth ובחר את הקורא ברשימה.

## הערות
- **iPhone:** Safari ו-Chrome ב-iOS לא תומכים ב-Web Bluetooth. בדפדפן Bluefy (חינם ב-App Store) זה עובד, אך לא נבדק.
- הקורא חייב להיות **BLE** (למשל OBDLink CX / MX+, Vgate iCar Pro BLE). קורא Bluetooth Classic לא יופיע.
- אחרי עדכון: אם נשארה גרסה ישנה, טען מחדש פעמיים (ה-service worker מנסה רשת קודם ואז מטמון).
