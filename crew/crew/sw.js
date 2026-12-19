// SheetSmith Crew - keeps the app itself on the device so it opens with no signal (Dec 8). The jobs, punch
// items and mark-ups are kept by Firebase on the device; this keeps the pages and the code they run.
const V = 'crew-7030662e11';
const SHELL = ['./', 'index.html', 'job.html', 'cuts.html', 'config.js', 'common.js', 'manifest.webmanifest', 'cab3d.js', 'icon-180.png', 'icon-192.png',
  'https://www.gstatic.com/firebasejs/10.14.1/firebase-app-compat.js',
  'https://www.gstatic.com/firebasejs/10.14.1/firebase-auth-compat.js',
  'https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore-compat.js',
  'https://cdnjs.cloudflare.com/ajax/libs/pdf-lib/1.17.1/pdf-lib.min.js',
  'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js', 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js'];
// (code review Dec 19, crew M3: the app's own files must ALL come down before this version takes over - with any
//  missing (weak signal) the install fails and the version already on the iPad stays, whole, so the app still opens
//  with no signal; only the outside libraries may be missing, they're fetched on first use)
self.addEventListener('install', e => {
  // (review28 H2: an outside library that doesn't come down is copied over from the version already on the iPad, so
  //  switching versions never loses it; one never had at all is fetched on first use, as before)
  e.waitUntil(caches.open(V).then(c => Promise.all(SHELL.map(u => {
    const p = c.add(new Request(u, { cache: 'reload' }));
    return /^https?:/.test(u) ? p.catch(() => caches.match(u).then(r => r ? c.put(u, r) : null)) : p;
  }))).then(() => self.skipWaiting()));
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
    if (mine) {
      // (the app's own files: from this version's own complete copy - a page and its scripts always the same version
      //  (review M3: file by file from the network they could mix). A newer version comes as a whole with the next
      //  sw.js, which the iPad checks on each open)
      if (kept) return kept;
      const r = await fetch(e.request).catch(() => null);
      if (r && r.ok && !r.redirected && SHELL.includes(u.pathname.split('/').pop() || './')) c.put(new Request(u.origin + u.pathname), r.clone());
      return r || new Response('Offline - open the app once with signal first.', { status: 503 });
    }
    const fresh = fetch(e.request).then(r => { if (r && r.ok && !r.redirected) c.put(e.request, r.clone()); return r; }).catch(() => null);
    return kept || (await fresh) || new Response('', { status: 504 });
  })());
});
