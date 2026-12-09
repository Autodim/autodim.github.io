// SheetSmith Crew - starts Firebase the same way on every page (Dec 8).
// Sign-in goes through the app's own address (autodim.github.io/__/auth/...) so it works inside the home-screen
// app on iPads and iPhones (a sign-in page on another address is blocked there).
(function () {
  const cfg = Object.assign({}, window.CREW_FIREBASE);
  if (location.hostname === 'autodim.github.io') cfg.authDomain = 'autodim.github.io';
  firebase.initializeApp(cfg);
  // (Dec 8, user: the iPad app hung on 'Loading sheets', then on 'Loading jobs'. The database's own offline store
  //  (Safari's IndexedDB) is what hangs on iPads, so it's off: the app keeps what it needs itself - the jobs list,
  //  each job's drawings, punch items and lines, and every change not up yet (crew.js's queue) - and opens from that)
  const standalone = window.navigator.standalone === true || (window.matchMedia && matchMedia('(display-mode: standalone)').matches);
  window.CREW_SIGN_IN = () => {
    const p = new firebase.auth.GoogleAuthProvider(); p.setCustomParameters({ prompt: 'select_account' });
    const a = firebase.auth();
    // (the home-screen app can't open a second window: the sign-in takes over the page and comes back)
    return (standalone || cfg.authDomain === location.hostname) ? a.signInWithRedirect(p) : a.signInWithPopup(p);
  };
  if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === '127.0.0.1')) navigator.serviceWorker.register('sw.js').catch(() => {});
  // (Dec 8, many shops on one crew app) which shop this person is on the crew of: users/<email> says (written by
  //  the shop's office when it adds them); kept on this device so the app opens with no signal. -> the shop's
  //  record in the database (everything of that shop is under it), or null when they're on no shop's list
  window.CREW_SHOP = null;
  window.CREW_ROOT = async user => {
    const em = String((user && user.email) || '').toLowerCase(), LK = 'crew-shop:' + em, db = firebase.firestore();
    let shop = null;
    try { shop = localStorage.getItem(LK); } catch (e) {}
    const ask = db.collection('users').doc(em).get().then(d => { const v = d.exists ? String(d.data().shop || '') : '';
      try { if (v) localStorage.setItem(LK, v); else localStorage.removeItem(LK); } catch (e) {} return v; });
    try { shop = await Promise.race([ask, new Promise((_, rj) => setTimeout(() => rj(new Error('slow')), shop ? 3000 : 15000))]); }
    catch (e) { if (!shop) throw e; }
    if (!shop || !/^[A-Za-z0-9_-]{2,40}$/.test(shop)) return null;
    window.CREW_SHOP = shop;
    return db.collection('shops').doc(shop);
  };
})();

// ---------- the drawings (Dec 8, 'closer to instant'): kept on the device per version, outside the database ----------
// Fetched once straight from the database's web address (not through its offline store - big records made Safari
// slow to save them), squeezed by the office (gzip), kept in this device's own store; a job opens from there with no
// download at all. The job list fetches every job's drawings in the background, so a job is ready before it's tapped.
(function () {
  const STORE = 'crew-drawings';
  const where = (job, kind, ver) => `/crew-drawings/${job}/${kind}/${ver}`;
  const open = () => (window.caches ? caches.open(STORE) : Promise.reject(new Error('no store')));
  async function kept(job, kind, info) {
    try { const c = await open(); const r = await c.match(where(job, kind, info.ver)); return r ? await r.text() : null; } catch (e) { return null; }
  }
  async function piece(job, name) {
    const fb = window.firebase;
    const pre = `shops/${window.CREW_SHOP}/`;
    if (fb.__restGet) return fb.__restGet(`${pre}jobs/${job}/files/${name}`);          // (the tests' stand-in)
    const u = fb.auth().currentUser; if (!u) throw new Error('not signed in');
    const tok = await u.getIdToken();
    const r = await fetch(`https://firestore.googleapis.com/v1/projects/${window.CREW_FIREBASE.projectId}/databases/(default)/documents/${pre}jobs/${job}/files/${name}`,
      { headers: { Authorization: 'Bearer ' + tok } });
    if (r.status === 404) return null;
    if (!r.ok) throw new Error('the drawings could not be fetched (' + r.status + ')');
    const j = await r.json(), f = j.fields || {};
    return { d: f.d && f.d.stringValue, z: f.z && f.z.stringValue };
  }
  async function gunzip(b64) {
    if (!window.DecompressionStream) throw new Error('this iPad needs updating (iOS 16.4 or newer) to open the drawings');
    const bin = atob(b64), u8 = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
    return await new Response(new Blob([u8]).stream().pipeThrough(new DecompressionStream('gzip'))).text();
  }
  const busy = new Map();
  async function get(job, kind, info) {
    if (!info || !info.ver || !info.parts) return '';
    const have = await kept(job, kind, info); if (have != null) return have;
    const k = where(job, kind, info.ver);
    if (busy.has(k)) return busy.get(k);
    const p = (async () => {
      const ps = await Promise.all([...Array(info.parts).keys()].map(i => piece(job, `${info.ver}_${kind}_${i}`)));
      if (ps.some(x => !x)) throw new Error('the drawings are being updated - try again in a moment');
      const text = info.enc === 'gz' ? await gunzip(ps.map(x => x.z || '').join('')) : ps.map(x => x.d || '').join('');
      try {
        const c = await open(); await c.put(k, new Response(text, { headers: { 'Content-Type': 'application/json' } }));
        // (older versions of this job's drawings go - all but the one just before, kept for no-signal days)
        const ks = await c.keys(), mine = ks.filter(r => new URL(r.url).pathname.startsWith(`/crew-drawings/${job}/${kind}/`) && new URL(r.url).pathname !== k);
        for (const r of mine.slice(0, Math.max(0, mine.length - 1))) await c.delete(r);
      } catch (e) {}
      return text;
    })();
    busy.set(k, p); try { return await p; } finally { busy.delete(k); }
  }
  // (small things kept per job: the job's record and its punch items / lines, so a job opens at once and offline)
  async function keepJson(path, v) { try { const c = await open(); await c.put(path, new Response(JSON.stringify(v), { headers: { 'Content-Type': 'application/json' } })); } catch (e) {} }
  async function readJson(path) { try { const c = await open(); const r = await c.match(path); return r ? await r.json() : null; } catch (e) { return null; } }
  window.CREW_KEEP = { put: (job, what, v) => keepJson(`/crew-keep/${job}/${what}`, v), get: (job, what) => readJson(`/crew-keep/${job}/${what}`) };
  // (whether this device holds a version - no reading of the drawings themselves; a job with nothing to fetch has it)
  async function has(job, kind, info) {
    if (!info || !info.ver || !info.parts) return true;
    try { const c = await open(); return !!(await c.match(where(job, kind, info.ver))); } catch (e) { return false; }
  }
  window.CREW_DRAWINGS = { get, kept: async (job, kind, info) => (info && info.ver ? kept(job, kind, info) : null),
    // (does this device hold the job's current drawings - the sheets and the office's touch-ups the office last sent?)
    current: async j => (await has(j.id, 's', j.sheets)) && (await has(j.id, 'o', j.office)),
    // (the job list: each job's drawings fetched one after another in the background; done(job) after each one)
    async prefetch(jobs, done) { for (const j of jobs) { let ok = true; try { await get(j.id, 's', j.sheets); await get(j.id, 'o', j.office); } catch (e) { ok = false; } if (done) try { done(j, ok); } catch (e) {} } } };
})();
