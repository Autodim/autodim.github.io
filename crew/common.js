// SheetSmith Crew - starts Firebase the same way on every page (Dec 8).
// Sign-in goes through the app's own address (autodim.github.io/__/auth/...) so it works inside the home-screen
// app on iPads and iPhones (a sign-in page on another address is blocked there).
(function () {
  const cfg = Object.assign({}, window.CREW_FIREBASE);
  if (location.hostname === 'autodim.github.io') cfg.authDomain = 'autodim.github.io';
  firebase.initializeApp(cfg);
  // (everything read is kept on this device: the app opens with no signal, changes go up when it's back)
  //  (a big limit: a job's drawings must still be here at a site with no signal - review 4)
  //  (500 MB: far more than a crew's jobs; only old drawings no page is using get cleared - review 5)
  const db = firebase.firestore();
  try { db.settings({ cacheSizeBytes: 500 * 1024 * 1024, merge: true }); } catch (e) {}
  try { db.enablePersistence({ synchronizeTabs: true }).catch(() => {}); } catch (e) {}
  const standalone = window.navigator.standalone === true || (window.matchMedia && matchMedia('(display-mode: standalone)').matches);
  window.CREW_SIGN_IN = () => {
    const p = new firebase.auth.GoogleAuthProvider(); p.setCustomParameters({ prompt: 'select_account' });
    const a = firebase.auth();
    // (the home-screen app can't open a second window: the sign-in takes over the page and comes back)
    return (standalone || cfg.authDomain === location.hostname) ? a.signInWithRedirect(p) : a.signInWithPopup(p);
  };
  if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(() => {});
})();
