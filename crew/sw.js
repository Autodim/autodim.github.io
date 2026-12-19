// SheetSmith Crew - keeps the app itself on the device so it opens with no signal (Dec 8). The jobs, punch
// items and mark-ups are kept by Firebase on the device; this keeps the pages and the code they run.
const V = 'crew-b01a738130';
const SHELL = ['./', 'index.html', 'job.html', 'cuts.html', 'config.js', 'common.js', 'manifest.webmanifest', 'cab3d.js', 'icon-180.png', 'icon-192.png',
  'https://www.gstatic.com/firebasejs/10.14.1/firebase-app-compat.js',
  'https://www.gstatic.com/firebasejs/10.14.1/firebase-auth-compat.js',
  'https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore-compat.js',
  'https://cdnjs.cloudflare.com/ajax/libs/pdf-lib/1.17.1/pdf-lib.min.js',
  'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js', 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js'];
self.addEventListener('install', e => {
  e.waitUntil(caches.open(V).then(c => Promise.all(SHELL.map(u => c.add(new Request(u, { cache: 'reload' })).catch(() => {})))).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== V && k !== 'crew-drawings').map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET') return;
  // (sign-in and the live database always go to the network)
  if (/googleapis\.com$|firebaseapp\.com$|accounts\.google\.com$/.test(u.hostname) || u.pathname.startsWith('/__/')) return;
  const mine = u.origin === location.origin, cdn = /gstatic\.com$|cdnjs\.cloudflare\.com$|fonts\.g(oogleapis|static)\.com$/.test(u.hostname);
  if (!mine && !cdn) return;
  // (the app's own pages: the newest when there's signal, the kept copy when there isn't)
  e.respondWith((async () => {
    const c = await caches.open(V);
    const kept = await c.match(e.request, { ignoreSearch: mine });
    // (only good answers are kept - a bad one must never stand in for the app when there's no signal)
    const fresh = fetch(e.request).then(r => { if (r && r.ok && !r.redirected) c.put(mine ? new Request(u.origin + u.pathname) : e.request, r.clone()); return r; }).catch(() => null);
    if (mine) {
      // (the app's own files: the newest when the signal answers within 3 s, else the kept copy - weak job-site signal
      //  never leaves a blank screen; pages and their scripts stay the same version)
      const quick = await Promise.race([fresh, new Promise(r => setTimeout(() => r(null), 3000))]);
      return (quick && quick.ok ? quick : null) || kept || (await fresh) || new Response('Offline - open the app once with signal first.', { status: 503 });
    }
    return kept || (await fresh) || new Response('', { status: 504 });
  })());
});
