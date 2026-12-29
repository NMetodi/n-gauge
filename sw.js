const C='ngauge-v10',F=['./','index.html','app.js','elm.js','pids.js','icon.svg','manifest.webmanifest','apple-touch-icon.png','icon-192.png','icon-512.png'];
// skipWaiting+claim: גרסה חדשה נכנסת מיד, גם כשהלשונית לא נסגרה (אחרת הישנה ממשיכה להגיש קוד ישן)
self.addEventListener('install',e=>{self.skipWaiting();e.waitUntil(caches.open(C).then(c=>c.addAll(F)));});
// no-cache: בודק מול השרת בכל טעינה, כדי שמטמון ה-HTTP (10 דק׳ ב-GitHub Pages) לא יערבב HTML חדש עם JS ישן
self.addEventListener('fetch',e=>e.request.method==='GET'&&e.respondWith(fetch(e.request.url,{cache:'no-cache'}).catch(()=>caches.match(e.request,{ignoreSearch:true}))));
self.addEventListener('activate',e=>e.waitUntil(caches.keys().then(k=>Promise.all(k.filter(n=>n!==C).map(n=>caches.delete(n)))).then(()=>self.clients.claim())));
