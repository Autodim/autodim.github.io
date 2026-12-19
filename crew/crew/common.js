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
    async prefetch(jobs, done) { for (const j of jobs) { let ok = true; try { await get(j.id, 's', j.sheets); await get(j.id, 'o', j.office); } catch (e) { ok = false; }
      // (each room's cabinets in 3D too - small - so they open on a site with no signal; review Dec 18 M5)
      if (done) try { done(j, ok); } catch (e) {}
      for (const [r, mi] of Object.entries((j && j.models) || {})) { try { await get(j.id, 'm' + r, mi); } catch (e) {} } } } };
})();

// ---------- (user, Dec 18) one cabinet in 3D: tap its number on the drawings, or its part on an assembly sheet, and
// turn it round with a finger; 'Pull apart' moves its parts away from its middle. The office sends each room's
// cabinets beside the drawings (desdim/cab_models.py); a room's are fetched only when one of its cabinets is opened,
// and kept on this device like the drawings. The 3D part of the app (cab3d.js) loads the first time it's needed. ----------
(function () {
  let lib = null, view = null, box = null, apartT = null;
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  function loadLib() {
    if (window.SSCabView) return Promise.resolve();
    if (lib) return lib;
    lib = new Promise((ok, no) => { const s = document.createElement('script'); s.src = 'cab3d.js'; s.onload = ok; s.onerror = () => { lib = null; no(new Error('the 3D view could not be loaded - check the signal and try again')); }; document.head.appendChild(s); });
    return lib;
  }
  function close() {
    clearInterval(apartT); apartT = null;
    if (view) { try { view.dispose(); } catch (e) {} view = null; }
    if (box) { box.remove(); box = null; }
    removeEventListener('keydown', onKey, true);
  }
  // (user, Dec 18: Solid / Lines (hidden line) / Wire - the last one picked, kept on this iPad)
  function look() { try { const v = localStorage.getItem('crew-3d-look'); return v === 'lines' || v === 'wire' ? v : 'solid'; } catch (e) { return 'solid'; } }
  function onKey(e) { if (e.key === 'Escape' && box) { e.stopImmediatePropagation(); e.preventDefault(); close(); } }
  function say(t) { const m = box && box.querySelector('.c3msg'); if (m) { m.textContent = t; m.hidden = !t; } }
  // job: the job's key; rec: its record (models: {room: {ver, parts, enc}}); room: the Mozaik room number; tag: 'C12'
  async function open(job, rec, room, tag) {
    close();
    room = /^\d+$/.test(String(room || '')) ? String(+room) : String(room || ''); tag = String(tag || '').toUpperCase();      // (R01C2 is room 1)
    box = document.createElement('div'); box.id = 'cab3d'; box.setAttribute('role', 'dialog'); box.setAttribute('aria-modal', 'true'); box.setAttribute('aria-label', tag + ' in 3D');
    box.innerHTML = `<div class="c3bar"><div class="c3t"><b>${esc(tag)}</b> <span class="c3n"></span><div class="c3s"></div></div>
      <span class="c3seg" role="group" aria-label="How it's drawn">${[['solid', 'Solid'], ['lines', 'Lines'], ['wire', 'Wire']].map(([k, t]) => `<button type="button" data-look="${k}" aria-pressed="${k === look()}" disabled>${t}</button>`).join('')}</span>
      <button type="button" data-a="apart" aria-pressed="false" disabled>Pull apart</button><button type="button" data-a="home" disabled>Front</button><button type="button" data-a="close" class="c3x">Close</button></div>
      <div class="c3stage"></div><div class="c3msg" role="status">Loading ${esc(tag)}…</div>
      <div class="c3hint">Drag to turn · pinch to zoom · two fingers to move</div>`;
    document.body.appendChild(box); addEventListener('keydown', onKey, true);
    const me = box;
    box.addEventListener('click', e => {
      const b = e.target.closest('button'); if (!b) return;
      if (b.dataset.a === 'close') return close();
      if (!view) return;
      if (b.dataset.look) {
        try { localStorage.setItem('crew-3d-look', b.dataset.look); } catch (e) {}
        view.setLook(b.dataset.look); box.querySelectorAll('[data-look]').forEach(x => x.setAttribute('aria-pressed', String(x === b))); return; }
      if (b.dataset.a === 'home') { view.home(); return; }
      if (b.dataset.a === 'apart') {
        const on = b.getAttribute('aria-pressed') !== 'true'; b.setAttribute('aria-pressed', String(on)); b.textContent = on ? 'Put together' : 'Pull apart';
        clearInterval(apartT); const to = on ? 1 : 0;
        apartT = setInterval(() => { if (!view) { clearInterval(apartT); return; } const t = view.apart + (to - view.apart) * 0.3; view.explode(Math.abs(to - t) < 0.01 ? to : t); if (view.apart === to) clearInterval(apartT); }, 30);
      }
    });
    try {
      const info = ((rec && rec.models) || {})[room];
      if (!info) throw new Error(`No 3D for room ${room} yet - the office sends it with the drawings`);
      const [text] = await Promise.all([window.CREW_DRAWINGS.get(job, 'm' + room, info).catch(() => {
        throw new Error(navigator.onLine ? `Room ${room}'s 3D couldn't be fetched - try again in a moment` : `Room ${room}'s 3D isn't on this iPad yet - it needs signal the first time`); }), loadLib()]);
      if (box !== me) return;
      let m = null; try { m = JSON.parse(text); } catch (e) {}
      const cab = m && m.cabs && m.cabs[tag];
      if (!cab) throw new Error(`${tag} isn't in room ${room}'s 3D - the office may need to send the drawings again`);
      box.querySelector('.c3n').textContent = cab.n || '';
      const s = cab.s || [], I = window.SSInches;
      box.querySelector('.c3s').textContent = s.length === 3 ? `${I(s[0])} W × ${I(s[1])} H × ${I(s[2])} D` : '';
      view = new window.SSCabView(box.querySelector('.c3stage'), cab); if (look() !== 'solid') view.setLook(look());
      say(''); box.querySelectorAll('button[disabled]').forEach(b => { b.disabled = false; });
    } catch (e) { if (box === me) say(String((e && e.message) || e).replace(/^Error: /, '')); }
  }
  window.CREW_CAB3D = { open, close, isOpen: () => !!box, view: () => view };
  // (its look - the same on the drawings and the cut lists)
  const st = document.createElement('style');
  st.textContent = `#cab3d{position:fixed;inset:0;z-index:200;background:#eef0f2;display:flex;flex-direction:column;color:#111418;font:15px -apple-system,system-ui,sans-serif}
#cab3d .c3bar{display:flex;flex-wrap:wrap;align-items:center;gap:8px;padding:10px 12px;padding-top:max(10px,env(safe-area-inset-top));background:#1b2a3a;color:#fff}
#cab3d .c3t{flex:1 1 240px;min-width:0;line-height:1.25}@media (max-width:600px){#cab3d .c3t{flex-basis:100%}}#cab3d .c3t b{font-size:18px}#cab3d .c3n{opacity:.85}#cab3d .c3s{font-size:14px;opacity:.9}
#cab3d button{font:inherit;font-weight:600;min-height:44px;padding:0 14px;border-radius:10px;border:1px solid rgba(255,255,255,.35);background:transparent;color:#fff}
#cab3d button[aria-pressed=true]{background:#fff;color:#1b2a3a}#cab3d button[disabled]{opacity:.45}#cab3d .c3x{background:#fff;color:#1b2a3a;border:0}
#cab3d .c3seg{display:inline-flex;border:1px solid rgba(255,255,255,.35);border-radius:10px;overflow:hidden}#cab3d .c3seg button{border:0;border-radius:0}
#cab3d .c3stage{flex:1;min-height:0;position:relative;touch-action:none}
#cab3d .c3msg{position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);max-width:80%;text-align:center;background:#fff;padding:14px 18px;border-radius:12px;box-shadow:0 6px 20px rgba(0,0,0,.15)}
#cab3d .c3msg[hidden]{display:none}#cab3d .c3hint{position:absolute;bottom:max(10px,env(safe-area-inset-bottom));left:0;right:0;text-align:center;color:#5b6470;font-size:13px;pointer-events:none}`;
  document.head.appendChild(st);
})();
