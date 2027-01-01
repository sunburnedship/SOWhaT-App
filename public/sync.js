/* =====================================================================
   SO-WhaT — Firebase sync layer
   =====================================================================

   Everything that talks to Firebase lives here; app.js never imports the
   SDK. Same pattern as Build It For Them: modular SDK loaded from gstatic,
   anonymous sign-in, Realtime Database, strict rules in database.rules.json.

   Data model (all under sessions/{CODE}, CODE = 6 characters)
   ----------------------------------------------------------
   meta                 { title, question, mode, options{id:{name,order}},
                          leadUid, leadName, phase, createdAt, updatedAt }
   members/{uid}        { name, joinedAt, identifyDone, itemCount,
                          scored{optId:n}, submitted{optId:bool} }
   presence/{uid}       true while the tab is open (removed on disconnect)
   left/{uid}           server time when they last went offline. If the lead has
                        been gone a minute, a teammate may take over.
   items/{author}/{id}  { optionId, category S|W|O|T, text, authorName,
                          createdAt, editedAt }
   scores/{uid}/{item}  0..3

   meta/class           { code, name, team, stats } when the session belongs to a class

   Classes (optional instructor view)
   classes/{CODE}/meta          { name, mode, title, question, options, createdAt }
   classes/{CODE}/owners/{uid}  proof of the private instructor key (classKeys)
   classes/{CODE}/teams/{SESSION}  progress and AVERAGED results, written by the
                        team's lead. Individual scores are never copied here.

   expiry/sessions|classes/days/{dN}: N          days (since 1970) that have data
   expiry/sessions|classes/codes/{dN}/{CODE}     what was created that day; readable
                        only once it is over 90 days old, so it can be deleted

   Privacy is enforced by the rules, not just hidden by the page:
     - during Identify each person can read only their own items
     - during Score each person can read only their own scores
     - everyone's scores become readable when the lead opens Results
   So this layer re-points its listeners every time the phase changes.
   ===================================================================== */

(function (root) {
  'use strict';

  const SDK = root.SOW_FIREBASE_SDK_VERSION || '13.5.1';
  const CODE_CHARS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

  const S = {
    status: 'off',          // off | connecting | live | lost | blocked
    uid: null,
    fb: null, db: null,
    code: null,
    watch: null,            // { unsubs: [], phaseUnsubs: [], phaseKey }
    statusCbs: []
  };

  function setStatus(s, detail) {
    if (S.status === s) return;
    S.status = s;
    S.statusCbs.forEach(cb => { try { cb(s, detail); } catch (e) { /* ignore */ } });
  }

  function configLooksReal(c) {
    return !!c && ['apiKey', 'databaseURL', 'projectId'].every(k =>
      typeof c[k] === 'string' && c[k].length > 0 && c[k].indexOf('PASTE_YOUR') === -1);
  }

  let initPromise = null;
  function init() {
    if (initPromise) return initPromise;
    initPromise = (async () => {
      // Local emulators: `npm run serve` serves on 127.0.0.1:5000, so use them automatically there.
      const loc = root.location || {};
      if (!root.SOW_EMULATOR && /^(localhost|127\.0\.0\.1)$/.test(loc.hostname || '') && loc.port === '5000') {
        root.SOW_EMULATOR = { host: '127.0.0.1', auth: 9099, database: 9000 };
      }
      let cfg = root.SOW_FIREBASE;
      if (root.SOW_EMULATOR && !configLooksReal(cfg)) {
        cfg = { apiKey: 'demo-key', authDomain: 'demo-sowhat.firebaseapp.com', databaseURL: 'http://127.0.0.1:9000/?ns=demo-sowhat-default-rtdb', projectId: 'demo-sowhat', appId: '1:1:web:1' };
      }
      if (!configLooksReal(cfg)) { setStatus('off', 'not configured'); throw new Error('Firebase is not configured yet (public/firebase-config.js).'); }
      setStatus('connecting');
      const base = 'https://www.gstatic.com/firebasejs/' + SDK + '/';
      try {
        const [appMod, dbMod, authMod] = await Promise.all([
          import(base + 'firebase-app.js'),
          import(base + 'firebase-database.js'),
          import(base + 'firebase-auth.js')
        ]);
        const app = appMod.initializeApp(cfg);
        const auth = authMod.getAuth(app);
        const emu = root.SOW_EMULATOR;   // local testing only, never set in production
        if (emu) authMod.connectAuthEmulator(auth, 'http://' + emu.host + ':' + emu.auth, { disableWarnings: true });
        const cred = await authMod.signInAnonymously(auth);
        S.uid = cred.user.uid;
        S.fb = dbMod;
        S.db = dbMod.getDatabase(app);
        if (emu) dbMod.connectDatabaseEmulator(S.db, emu.host, emu.database);
        dbMod.onValue(dbMod.ref(S.db, '.info/connected'), snap => setStatus(snap.val() ? 'live' : 'lost'));
        setStatus('live');
        return S.uid;
      } catch (err) {
        console.warn('[SO-WhaT] Firebase unavailable:', err && err.message);
        setStatus('blocked', err && err.message);
        initPromise = null;
        throw new Error('Could not reach the SO-WhaT server. Check your connection, or whether your network blocks Google services.');
      }
    })();
    return initPromise;
  }

  // ------------------------------------------------------------------ helpers
  const P = (...parts) => ['sessions', S.code].concat(parts).join('/');
  const ref = (...parts) => S.fb.ref(S.db, P(...parts));
  const at = path => S.fb.ref(S.db, path);
  const rootUpdate = paths => S.fb.update(S.fb.ref(S.db), paths);
  const now = () => Date.now();
  const cleanCode = c => String(c || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
  const validCode = c => /^[A-HJKMNP-Z2-9]{6}$/.test(c);

  function genCode(len) {
    len = len || 6;
    let s = '';
    const buf = new Uint32Array(len);
    (root.crypto || {}).getRandomValues ? root.crypto.getRandomValues(buf) : buf.forEach((_, i) => { buf[i] = Math.random() * 1e9; });
    for (let i = 0; i < len; i++) s += CODE_CHARS[buf[i] % CODE_CHARS.length];
    return s;
  }
  function optId(i) { return 'opt' + i + '_' + Math.random().toString(36).slice(2, 7); }

  async function getMeta(code) {
    code = cleanCode(code);
    if (!validCode(code)) return null;
    const snap = await S.fb.get(S.fb.ref(S.db, 'sessions/' + code + '/meta'));
    return snap.exists() ? snap.val() : null;
  }

  // ------------------------------------------------------------------ create / join
  async function createSession({ title, question, mode, options, leadName, cls }) {
    const opts = {};
    if (mode === 'comparative') options.forEach((name, i) => { opts[optId(i)] = { name, order: i }; });
    else opts.main = { name: 'Main', order: 0 };

    for (let attempt = 0; attempt < 8; attempt++) {
      const code = genCode();
      if (await getMeta(code)) continue;
      S.code = code;
      const t = now();
      const meta = {
        title, question: question || '', mode, options: opts,
        leadUid: S.uid, leadName, phase: 'lobby', createdAt: t, updatedAt: t
      };
      if (cls) meta.class = cls;
      await S.fb.set(ref('meta'), meta);
      markExpiry('sessions', code, t);
      await S.fb.set(ref('members', S.uid), { name: leadName, joinedAt: t });
      return code;
    }
    throw new Error('Could not find a free session code. Please try again.');
  }

  async function joinSession(code, name) {
    code = cleanCode(code);
    if (!validCode(code)) throw new Error('Session codes are 6 letters and numbers.');
    const meta = await getMeta(code);
    if (!meta) throw new Error('No session found with code ' + code + '.');
    S.code = code;
    const mine = await S.fb.get(ref('members', S.uid));
    if (mine.exists()) {
      await S.fb.update(ref('members', S.uid), { name });
    } else {
      await S.fb.set(ref('members', S.uid), { name, joinedAt: now() });
      // The 10-person cap is checked after joining, because non-members cannot
      // read the roster. If we pushed it over, step back out again.
      const roster = await S.fb.get(ref('members'));
      if (Object.keys(roster.val() || {}).length > 10) {
        await S.fb.remove(ref('members', S.uid));
        S.code = null;
        throw new Error('This session is full (10 people maximum).');
      }
    }
    return meta;
  }

  // Re-enter a session this browser was already part of (page reload).
  async function resume(code) {
    code = cleanCode(code);
    if (!validCode(code)) return null;
    const meta = await getMeta(code);
    if (!meta) return null;
    S.code = code;
    const mine = await S.fb.get(ref('members', S.uid));
    if (!mine.exists()) { S.code = null; return null; }
    return meta;
  }

  // ------------------------------------------------------------------ live data
  /**
   * handlers: { meta(meta|null), members(obj), presence(obj),
   *             left(obj), items(arr), scores(arr, 'none'|'mine'|'all'),
   *             removed(), error(err) }
   */
  function watch(handlers) {
    unwatch();
    const W = S.watch = { unsubs: [], phaseUnsubs: [], phaseKey: null };
    const on = (r, cb, list) => list.push(S.fb.onValue(r, cb, err => handlers.error && handlers.error(err)));

    on(ref('meta'), snap => {
      const meta = snap.val();
      handlers.meta(meta);
      if (meta) repoint(meta.phase, handlers);
    }, W.unsubs);
    on(ref('members'), snap => handlers.members(snap.val() || {}), W.unsubs);
    on(ref('members', S.uid), snap => { if (!snap.exists() && handlers.removed) handlers.removed(); }, W.unsubs);
    const pres = ref('presence', S.uid), left = ref('left', S.uid);
    on(ref('presence'), snap => {
      const v = snap.val() || {};
      handlers.presence(v);
      // Closing a second tab clears the flag for this one too, so put it back.
      if (!v[S.uid] && W.announced) setTimeout(() => { if (S.watch === W && S.status === 'live') announce(); }, 1500);
    }, W.unsubs);
    on(ref('left'), snap => handlers.left(snap.val() || {}), W.unsubs);

    // presence: true while connected, cleared by the server when the tab goes away
    const announce = async () => {
      try {
        await S.fb.onDisconnect(pres).remove();
        await S.fb.onDisconnect(left).set(S.fb.serverTimestamp());
        if (S.watch !== W) return;
        await S.fb.set(pres, true);
        await S.fb.remove(left);
        W.announced = true;
      } catch (e) { /* removed from the session, or offline */ }
    };
    on(S.fb.ref(S.db, '.info/connected'), snap => { if (snap.val()) announce(); }, W.unsubs);
  }

  function repoint(phase, handlers) {
    const W = S.watch;
    if (!W) return;
    const itemsScope = phase === 'identify' ? 'mine' : (phase === 'lobby' ? 'none' : 'all');
    const scoresScope = phase === 'score' ? 'mine' : (phase === 'results' ? 'all' : 'none');
    const key = itemsScope + '/' + scoresScope;
    if (W.phaseKey === key) return;
    W.phaseUnsubs.forEach(u => { try { u(); } catch (e) { /* ignore */ } });
    W.phaseUnsubs = [];
    W.phaseKey = key;
    const quiet = () => {}; // a listener cancelled by a phase change is expected

    if (itemsScope === 'none') handlers.items([]);
    else if (itemsScope === 'mine') {
      W.phaseUnsubs.push(S.fb.onValue(ref('items', S.uid), snap => handlers.items(flattenItems({ [S.uid]: snap.val() || {} })), quiet));
    } else {
      W.phaseUnsubs.push(S.fb.onValue(ref('items'), snap => handlers.items(flattenItems(snap.val() || {})), quiet));
    }

    if (scoresScope === 'none') handlers.scores([], 'none');
    else if (scoresScope === 'mine') {
      W.phaseUnsubs.push(S.fb.onValue(ref('scores', S.uid), snap => handlers.scores(flattenScores({ [S.uid]: snap.val() || {} }), 'mine'), quiet));
    } else {
      W.phaseUnsubs.push(S.fb.onValue(ref('scores'), snap => handlers.scores(flattenScores(snap.val() || {}), 'all'), quiet));
    }
  }

  function flattenItems(tree) {
    const out = [];
    Object.keys(tree).forEach(author => {
      const mine = tree[author] || {};
      Object.keys(mine).forEach(id => out.push(Object.assign({ id, author }, mine[id])));
    });
    return out.sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));
  }
  function flattenScores(tree) {
    const out = [];
    Object.keys(tree).forEach(uid => {
      const mine = tree[uid] || {};
      Object.keys(mine).forEach(itemId => out.push({ itemId, uid, score: mine[itemId] }));
    });
    return out;
  }

  function unwatch() {
    const W = S.watch;
    if (!W) return;
    W.unsubs.concat(W.phaseUnsubs).forEach(u => { try { u(); } catch (e) { /* ignore */ } });
    S.watch = null;
  }

  async function leave() {
    // Detach first and synchronously, so a session joined right afterwards is never affected.
    const pres = (S.code && S.uid) ? ref('presence', S.uid) : null;
    const left = pres && ref('left', S.uid);
    unwatch();
    S.code = null;
    if (pres) {
      try { await S.fb.onDisconnect(pres).cancel(); await S.fb.onDisconnect(left).cancel(); await S.fb.remove(pres); await S.fb.set(left, S.fb.serverTimestamp()); } catch (e) { /* session may be gone */ }
    }
  }

  // ------------------------------------------------------------------ writes
  async function addItem(optionId, category, text, authorName) {
    const r = S.fb.push(ref('items', S.uid));
    await S.fb.set(r, { optionId, category, text, authorName, createdAt: now() });
    return r.key;
  }
  const updateItem = (author, id, text) => S.fb.update(ref('items', author, id), { text, editedAt: now() });
  const deleteItem = (author, id) => S.fb.remove(ref('items', author, id));
  const restoreItem = (author, id, data) => S.fb.set(ref('items', author, id), data);
  const setScore = (itemId, v) => S.fb.set(ref('scores', S.uid, itemId), v);
  const updateMe = fields => S.fb.update(ref('members', S.uid), fields);
  const setPhase = phase => S.fb.update(ref('meta'), { phase, updatedAt: now() });
  const removeMember = async uid => { await S.fb.remove(ref('members', uid)); };
  // Point a finished session at the team's next one, so teammates can follow with one tap.
  const linkNext = (fromCode, next) => S.fb.update(S.fb.ref(S.db, 'sessions/' + fromCode + '/meta'), { next: { code: next.code, title: next.title, at: now() }, updatedAt: now() });
  async function deleteSession() {
    const code = S.code, createdAt = (await getMeta(code) || {}).createdAt;
    unwatch();
    try { await S.fb.onDisconnect(ref('presence', S.uid)).cancel(); await S.fb.onDisconnect(ref('left', S.uid)).cancel(); } catch (e) { /* ignore */ }
    S.code = null;
    await rootUpdate(erase('sessions', code, createdAt));
  }

  // Hand the lead role to a member, or (uid = me) take it over once the lead
  // has been offline for a minute. The rules check both cases.
  const setLead = (uid, name) => S.fb.update(ref('meta'), { leadUid: uid, leadName: name });

  // ------------------------------------------------------------------ classes
  async function getClass(code) {
    code = cleanCode(code);
    if (!validCode(code)) return null;
    const snap = await S.fb.get(at('classes/' + code + '/meta'));
    return snap.exists() ? snap.val() : null;
  }
  async function createClass(meta) {
    for (let attempt = 0; attempt < 8; attempt++) {
      const code = genCode();
      if (await getClass(code)) continue;
      const key = genCode(24), t = now();
      await rootUpdate({
        ['classKeys/' + code]: key,
        ['classes/' + code + '/meta']: Object.assign({}, meta, { createdAt: t }),
        ['classes/' + code + '/owners/' + S.uid]: key
      });
      markExpiry('classes', code, t);
      return { code, key };
    }
    throw new Error('Could not find a free class code. Please try again.');
  }
  // The private key proves this browser belongs to the instructor.
  async function openClass(code, key) {
    const meta = await getClass(code);
    if (!meta) return null;
    await S.fb.set(at('classes/' + code + '/owners/' + S.uid), key);
    return meta;
  }
  const watchClass = (code, cb, onErr) => S.fb.onValue(at('classes/' + code + '/teams'), snap => cb(snap.val() || {}), onErr);
  const publishTeam = (classCode, sessionCode, data) => S.fb.set(at('classes/' + classCode + '/teams/' + sessionCode), Object.assign({}, data, { at: now() }));
  const removeTeam = (classCode, sessionCode) => S.fb.remove(at('classes/' + classCode + '/teams/' + sessionCode));
  const deleteClass = (code, createdAt) => rootUpdate(erase('classes', code, createdAt));

  // ------------------------------------------------------------------ 90-day cleanup
  // The free plan has no scheduled jobs, so any visitor's browser quietly clears
  // what has expired. The rules allow this only for data older than 90 days.
  const DAY = 24 * 3600 * 1000, KEEP_DAYS = 90;
  const dayOf = t => Math.floor(t / DAY);
  // Best effort: a failed index entry must never stop someone from working.
  async function markExpiry(kind, code, createdAt) {
    const n = dayOf(createdAt), base = 'expiry/' + kind;
    try {
      if (!(await S.fb.get(at(base + '/days/d' + n))).exists()) await S.fb.set(at(base + '/days/d' + n), n).catch(() => {});
      await S.fb.set(at(base + '/codes/d' + n + '/' + code), true);
    } catch (e) { /* already listed */ }
  }
  function erase(kind, code, createdAt) {
    const paths = { [kind + '/' + code]: null };
    if (createdAt) paths['expiry/' + kind + '/codes/d' + dayOf(createdAt) + '/' + code] = null;
    if (kind === 'classes') paths['classKeys/' + code] = null;
    return paths;
  }
  async function sweep() {
    let removed = 0;
    for (const kind of ['sessions', 'classes']) {
      try {
        const base = 'expiry/' + kind;
        const days = Object.values((await S.fb.get(at(base + '/days'))).val() || {}).filter(n => (n + 1) * DAY < now() - KEEP_DAYS * DAY - 60000);
        for (const n of days) {
          for (const code of Object.keys((await S.fb.get(at(base + '/codes/d' + n))).val() || {})) {
            try { await rootUpdate(erase(kind, code, n * DAY)); removed++; } catch (e) { /* another visitor got there first */ }
          }
          await S.fb.remove(at(base + '/days/d' + n)).catch(() => {});
        }
      } catch (e) { console.info('[SO-WhaT] cleanup skipped:', e && e.message); }
    }
    return removed;
  }

  function onStatus(cb) { S.statusCbs.push(cb); cb(S.status); }

  root.SOWSync = {
    init, onStatus, getMeta, createSession, joinSession, resume, watch, unwatch, leave,
    addItem, updateItem, deleteItem, restoreItem, setScore, updateMe, setPhase, removeMember, deleteSession, linkNext,
    setLead, getClass, createClass, openClass, watchClass, publishTeam, removeTeam, deleteClass, sweep, markExpiry,
    cleanCode, validCode,
    get uid() { return S.uid; },
    get code() { return S.code; },
    get status() { return S.status; }
  };
})(typeof window !== 'undefined' ? window : globalThis);
