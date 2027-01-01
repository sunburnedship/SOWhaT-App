/* =====================================================================
   SO-WhaT — app (screens and interaction)
   =====================================================================
   Reads and writes only through window.SOWSync (sync.js) and computes only
   through window.SOWEngine (engine.js). Rendering is plain template strings
   into #app; one delegated click handler routes every [data-act] button.
   ===================================================================== */

(function () {
  'use strict';

  const E = window.SOWEngine;
  const Sync = window.SOWSync;
  const { CATEGORIES, CATEGORY_NAMES, CATEGORY_SINGULAR, CATEGORY_DESC, LIKERT, VERDICT_INFO, QUADRANT_LABELS } = E;

  const PHASES = ['identify', 'consolidate', 'score', 'results'];
  const PHASE_LABELS = { lobby: 'Lobby', identify: 'Identify', consolidate: 'Consolidate', score: 'Score', results: 'Results' };
  const MAX_MEMBERS = 10;
  const LS = { name: 'sowhat:name', theme: 'sowhat:theme', recent: 'sowhat:recent', current: 'sowhat:current' };

  const state = {
    view: 'boot',            // boot | home | session | ended | removed | offline | unconfigured
    conn: 'off',
    homeTab: 'create',
    createMode: 'binary',
    createOptions: ['', ''],
    pendingJoin: null,
    followFrom: null,        // { code, title } while the lead sets up a follow-up analysis
    busy: false,
    // session
    code: null, meta: null, members: {}, presence: {}, items: [], scores: [],
    left: {}, scoresScope: 'none',
    activeOpt: null, editing: null, lastPhase: null, lastNext: null, lastLead: null,
    pendingClass: null,      // { code, meta } after opening a class link
    sort: { key: 'avg', dir: -1 },
    errorText: ''
  };

  // ================================================================ utils
  const $ = sel => document.querySelector(sel);
  const esc = s => s == null ? '' : String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const icon = (id, extra) => `<svg${extra ? ' ' + extra : ''} aria-hidden="true"><use href="#${id}"/></svg>`;
  const lsGet = (k, d) => { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } };
  const lsSet = (k, v) => { try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* private mode */ } };
  function initials(name) {
    const p = String(name || '?').trim().split(/\s+/);
    return (p.length === 1 ? p[0].slice(0, 2) : p[0][0] + p[p.length - 1][0]).toUpperCase();
  }
  const HUES = [245, 160, 25, 200, 330, 280, 45, 185, 5, 120];
  function avatar(name, idx, cls, online) {
    const h = HUES[idx % HUES.length];
    const dark = document.documentElement.dataset.theme === 'dark';
    const style = dark ? `background:hsl(${h} 55% 22%);color:hsl(${h} 85% 80%)` : `background:hsl(${h} 85% 93%);color:hsl(${h} 60% 32%)`;
    const pres = online == null ? '' : `<span class="pres${online ? ' on' : ''}"></span>`;
    return `<span class="avatar ${cls || ''}" style="${style}" title="${esc(name)}">${esc(initials(name))}${pres}</span>`;
  }
  function timeAgo(t) {
    const s = Math.max(0, (Date.now() - t) / 1000);
    if (s < 60) return 'just now';
    if (s < 3600) return Math.floor(s / 60) + ' min ago';
    if (s < 86400) return Math.floor(s / 3600) + ' h ago';
    const d = Math.floor(s / 86400);
    return d === 1 ? 'yesterday' : d + ' days ago';
  }
  function inviteLink(code) { return location.origin + location.pathname + '#join=' + code; }
  async function copy(text, okMsg) {
    try { await navigator.clipboard.writeText(text); toast(okMsg); }
    catch (e) { toast(text, { ms: 8000 }); }
  }
  const canShare = () => typeof navigator.share === 'function' && matchMedia('(pointer: coarse)').matches;
  async function shareInvite() {
    const url = inviteLink(state.code);
    try { await navigator.share({ title: 'Join my SO-WhaT session', text: `Join “${state.meta.title}” on SO-WhaT with code ${state.code}`, url }); }
    catch (e) { if (e && e.name !== 'AbortError') copy(url, 'Invite link copied'); }
  }
  // QR code as crisp SVG: dark modules on white with a 4-module quiet zone,
  // so phone cameras read it in light and dark themes alike.
  const qrCache = {};
  function qrSvg(text, label) {
    if (typeof qrcode !== 'function') return '';
    if (!qrCache[text]) {
      const q = qrcode(0, 'M'); q.addData(text); q.make();
      const n = q.getModuleCount(), pad = 4, size = n + pad * 2;
      let d = '';
      for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (q.isDark(r, c)) d += `M${c + pad} ${r + pad}h1v1h-1z`;
      qrCache[text] = { size, d };
    }
    const { size, d } = qrCache[text];
    return `<svg class="qr" viewBox="0 0 ${size} ${size}" role="img" aria-label="${esc(label || 'QR code')}" shape-rendering="crispEdges"><rect width="${size}" height="${size}" fill="#fff"/><path d="${d}" fill="#000"/></svg>`;
  }

  // ================================================================ toasts + modal
  function toast(msg, opts) {
    opts = opts || {};
    const el = document.createElement('div');
    el.className = 'toast' + (opts.error ? ' error' : '');
    el.innerHTML = `<span class="msg">${esc(msg)}</span>${opts.action ? `<button type="button">${esc(opts.action)}</button>` : ''}`;
    const kill = () => { el.style.opacity = '0'; setTimeout(() => el.remove(), 180); };
    if (opts.action) el.querySelector('button').addEventListener('click', () => { opts.onAction(); kill(); });
    $('#toasts').appendChild(el);
    setTimeout(kill, opts.ms || (opts.action ? 6000 : 2800));
  }
  function fail(e, prefix) {
    console.error(e);
    const m = e && e.message || String(e);
    toast((prefix ? prefix + ': ' : '') + (/permission/i.test(m) ? 'That change is not allowed right now. The session may have moved to another phase.' : m), { error: true, ms: 6000 });
  }

  function confirmDialog({ title, body, list, confirm, cancel, danger }) {
    return new Promise(resolve => {
      const root = $('#modal-root');
      const prev = document.activeElement;
      root.innerHTML = `
        <div class="modal-backdrop" role="presentation">
          <div class="modal" role="dialog" aria-modal="true" aria-labelledby="mdl-t">
            <h3 id="mdl-t">${esc(title)}</h3>
            ${body ? `<p>${esc(body)}</p>` : ''}
            ${list && list.length ? `<ul>${list.map(l => `<li>${esc(l)}</li>`).join('')}</ul>` : ''}
            <div class="acts">
              <button type="button" class="btn btn-ghost" data-r="0">${esc(cancel || 'Cancel')}</button>
              <button type="button" class="btn ${danger ? 'btn-danger' : 'btn-primary'}" data-r="1">${esc(confirm || 'Continue')}</button>
            </div>
          </div>
        </div>`;
      const close = v => { root.innerHTML = ''; document.removeEventListener('keydown', onKey, true); if (prev && prev.focus) prev.focus(); resolve(v); };
      const onKey = e => {
        if (e.key === 'Escape') { e.preventDefault(); close(false); }
        if (e.key === 'Tab') { // keep focus inside the dialog
          const f = [...root.querySelectorAll('button')]; const i = f.indexOf(document.activeElement);
          e.preventDefault(); f[(i + (e.shiftKey ? f.length - 1 : 1)) % f.length].focus();
        }
      };
      root.querySelector('.modal-backdrop').addEventListener('click', e => { if (e.target.classList.contains('modal-backdrop')) close(false); });
      root.querySelectorAll('[data-r]').forEach(b => b.addEventListener('click', () => close(b.dataset.r === '1')));
      document.addEventListener('keydown', onKey, true);
      root.querySelector('[data-r="1"]').focus();
    });
  }

  // Full-size invite: QR big enough to scan from across a room, plus code and link.
  function inviteDialog() {
    const root = $('#modal-root');
    const prev = document.activeElement;
    const url = inviteLink(state.code);
    root.innerHTML = `
      <div class="modal-backdrop" role="presentation">
        <div class="modal invite-modal" role="dialog" aria-modal="true" aria-labelledby="inv-t">
          <button type="button" class="icon-btn modal-x" data-inv="close" aria-label="Close">${icon('i-x')}</button>
          <h3 id="inv-t">Join “${esc(state.meta.title)}”</h3>
          <p>Scan with a phone camera, or go to the link and enter the code.</p>
          <div class="qr-frame">${qrSvg(url, 'QR code that opens the invite link for session ' + state.code)}</div>
          <div class="big-code" aria-label="Session code ${esc(state.code.split('').join(' '))}">${esc(state.code)}</div>
          <div class="link">${esc(url)}</div>
          <div class="acts">
            ${canShare() ? `<button type="button" class="btn btn-secondary" data-inv="share">${icon('i-share')} Share</button>` : ''}
            <button type="button" class="btn btn-secondary" data-inv="copy">${icon('i-link')} Copy link</button>
            <button type="button" class="btn btn-primary" data-inv="close">Done</button>
          </div>
        </div>
      </div>`;
    const close = () => { root.innerHTML = ''; document.removeEventListener('keydown', onKey, true); if (prev && prev.focus) prev.focus(); };
    const onKey = e => {
      if (e.key === 'Escape') { e.preventDefault(); close(); }
      if (e.key === 'Tab') {
        const f = [...root.querySelectorAll('button')]; const i = f.indexOf(document.activeElement);
        e.preventDefault(); f[(i + (e.shiftKey ? f.length - 1 : 1)) % f.length].focus();
      }
    };
    root.querySelector('.modal-backdrop').addEventListener('click', e => { if (e.target.classList.contains('modal-backdrop')) close(); });
    root.querySelectorAll('[data-inv]').forEach(b => b.addEventListener('click', () => {
      const a = b.dataset.inv;
      if (a === 'close') close();
      else if (a === 'copy') copy(url, 'Invite link copied');
      else if (a === 'share') shareInvite();
    }));
    document.addEventListener('keydown', onKey, true);
    root.querySelector('.acts [data-inv="close"]').focus();
  }

  // Who is here and who leads, reachable from every phase.
  function teamDialog() {
    const root = $('#modal-root'), prev = document.activeElement;
    root.innerHTML = `<div class="modal-backdrop" role="presentation"><div class="modal" role="dialog" aria-modal="true" aria-labelledby="tm-t">
      <h3 id="tm-t">Your team</h3>
      <p>${isLead() ? 'You lead this session. Use the crown to hand the lead to someone else.' : `${esc(state.meta.leadName)} leads this session. If the lead goes offline for a minute, anyone on the team can take over.`}</p>
      <div class="members">${memberList().map(m => memberRow(m, `<span class="state-dot ${online(m.uid) ? 'on' : ''}"></span>${online(m.uid) ? 'Online' : 'Away'}`)).join('')}</div>
      <div class="acts">${leadGone() ? `<button type="button" class="btn btn-secondary" data-act="take-lead">${icon('i-crown')} Take over as lead</button>` : ''}
        <button type="button" class="btn btn-primary" data-x>Done</button></div></div></div>`;
    const close = () => { root.innerHTML = ''; document.removeEventListener('keydown', onKey, true); if (prev && prev.focus) prev.focus(); };
    const onKey = e => {
      if (!root.querySelector('#tm-t')) { document.removeEventListener('keydown', onKey, true); return; } // replaced by a confirm dialog
      if (e.key === 'Escape') { e.preventDefault(); close(); }
      if (e.key === 'Tab') {
        const f = [...root.querySelectorAll('button')]; const i = f.indexOf(document.activeElement);
        e.preventDefault(); f[(i + (e.shiftKey ? f.length - 1 : 1)) % f.length].focus();
      }
    };
    root.querySelector('.modal-backdrop').addEventListener('click', e => { if (e.target.classList.contains('modal-backdrop')) close(); });
    root.querySelector('[data-x]').addEventListener('click', close);
    document.addEventListener('keydown', onKey, true);
    root.querySelector('[data-x]').focus();
  }

  // ================================================================ theme
  function setTheme(t) { document.documentElement.dataset.theme = t; lsSet(LS.theme, t); render(); }
  function themeBtn() {
    const dark = document.documentElement.dataset.theme === 'dark';
    return `<button type="button" class="icon-btn" data-act="theme" aria-label="Switch to ${dark ? 'light' : 'dark'} mode" title="Theme">${icon(dark ? 'i-sun' : 'i-moon')}</button>`;
  }

  // ================================================================ derived
  const me = () => state.members[Sync.uid];
  const isLead = () => !!state.meta && state.meta.leadUid === Sync.uid;
  const phase = () => state.meta ? state.meta.phase : 'lobby';
  const online = uid => state.presence[uid] === true;
  function options() {
    const o = state.meta && state.meta.options || {};
    return Object.keys(o).map(id => ({ id, name: o[id].name, order: o[id].order })).sort((a, b) => a.order - b.order);
  }
  const isComp = () => state.meta && state.meta.mode === 'comparative';
  function memberList() {
    return Object.keys(state.members).map(uid => Object.assign({ uid }, state.members[uid]))
      .sort((a, b) => (a.uid === state.meta.leadUid ? -1 : b.uid === state.meta.leadUid ? 1 : (a.joinedAt || 0) - (b.joinedAt || 0)));
  }
  const memberIndex = uid => Math.max(0, memberList().findIndex(m => m.uid === uid));
  const itemsFor = (opt, cat) => state.items.filter(i => i.optionId === opt && (!cat || i.category === cat));
  const myScore = itemId => { const s = state.scores.find(x => x.itemId === itemId && x.uid === Sync.uid); return s ? s.score : null; };
  const submittedAll = m => options().every(o => m.submitted && m.submitted[o.id]);

  // ================================================================ render (keeps focus and typed text)
  let renderQueued = false;
  function render() {
    if (renderQueued) return;
    renderQueued = true;
    requestAnimationFrame(() => { renderQueued = false; renderNow(); });
  }
  function renderNow() {
    const app = $('#app');
    const keep = {};
    app.querySelectorAll('[data-keep]').forEach(el => { keep[el.dataset.keep] = el.value; });
    const a = document.activeElement;
    const focusKey = a && a.dataset ? (a.dataset.keep || a.dataset.focus) : null;
    const sel = a && typeof a.selectionStart === 'number' ? [a.selectionStart, a.selectionEnd] : null;

    app.innerHTML = view();

    app.querySelectorAll('[data-keep]').forEach(el => { if (keep[el.dataset.keep] != null) el.value = keep[el.dataset.keep]; });
    if (focusKey) {
      const el = app.querySelector(`[data-keep="${CSS.escape(focusKey)}"], [data-focus="${CSS.escape(focusKey)}"]`);
      if (el) { el.focus({ preventScroll: true }); if (sel && el.setSelectionRange) try { el.setSelectionRange(sel[0], sel[1]); } catch (e) { /* ignore */ } }
    }
    const auto = app.querySelector('[data-autofocus]');
    if (auto && (!document.activeElement || document.activeElement === document.body)) auto.focus();
  }

  function view() {
    switch (state.view) {
      case 'boot': return topbarHome() + `<div class="center-screen"><div><div class="spinner"></div><p class="muted" style="margin-top:14px">Connecting…</p></div></div>`;
      case 'home': return topbarHome() + viewHome();
      case 'teach': case 'class': return topbarHome() + Teach.view(state.view);
      case 'session': return viewSession();
      case 'ended': return topbarHome() + notice('i-info', 'This session has ended', 'The lead deleted this session, so its data is gone. If you downloaded the PDF or CSV, that copy is yours to keep.');
      case 'removed': return topbarHome() + notice('i-user-x', 'You were removed from this session', 'The session lead removed you. Ask them for the code if this was a mistake.');
      case 'unconfigured': return topbarHome() + notice('i-info', 'SO-WhaT is not connected yet', 'The site owner still needs to paste the Firebase settings into public/firebase-config.js. See the README for the 10-minute setup.', true);
      case 'offline': return topbarHome() + notice('i-wifi-off', 'Can’t reach the server', state.errorText || 'Check your internet connection and try again.', false, true);
      default: return '';
    }
  }

  function notice(ic, title, body, noHome, retry) {
    return `<div class="center-screen"><div class="card">
      <div class="guide-ico" style="display:grid;place-items:center">${icon(ic, 'style="width:36px;height:36px;color:var(--brand)"')}</div>
      <h2>${esc(title)}</h2><p class="muted">${esc(body)}</p>
      <div style="margin-top:22px;display:flex;gap:8px;justify-content:center">
        ${retry ? `<button type="button" class="btn btn-primary" data-act="retry">Try again</button>` : ''}
        ${noHome ? '' : `<button type="button" class="btn ${retry ? 'btn-secondary' : 'btn-primary'}" data-act="go-home">Back to start</button>`}
      </div></div></div>`;
  }

  // ================================================================ home
  function topbarHome() {
    return `<header class="topbar">
      <button type="button" class="brand" data-act="go-home" aria-label="SO-WhaT home"><span class="brand-mark">SO</span>SO-WhaT</button>
      <div class="spacer"></div>${connBadge()}${themeBtn()}</header>`;
  }
  function connBadge() {
    const s = state.conn;
    if (s === 'off' || s === 'connecting') return '';
    const lbl = s === 'live' ? 'Live' : s === 'lost' ? 'Reconnecting…' : 'Offline';
    return `<span class="conn ${s}" title="Connection: ${lbl}"><span class="dot"></span><span class="lbl">${lbl}</span></span>`;
  }

  function viewHome() {
    const name = lsGet(LS.name, '');
    const tab = state.pendingJoin ? 'join' : state.homeTab;
    const recent = lsGet(LS.recent, []);
    return `<main class="page narrow">
      <section class="home-hero${state.pendingJoin || state.pendingClass ? ' invited' : ''}">
        <div>
          <span class="eyebrow">${icon('i-sparkle')} Team decision analysis</span>
          <h1>Decide together, <span class="grad">without the loudest voice winning.</span></h1>
          <p class="lede">SO-WhaT turns a SWOT discussion into a structured, scored analysis. Everyone contributes privately, scores independently, and the team gets a clear, quantified recommendation.</p>
          <div class="steps">
            <div class="step"><span class="n">1</span><div><b>Identify</b><span>Each person lists factors on their own.</span></div></div>
            <div class="step"><span class="n">2</span><div><b>Consolidate</b><span>The lead merges duplicates into one list.</span></div></div>
            <div class="step"><span class="n">3</span><div><b>Score</b><span>Everyone rates each factor 0–3, blind.</span></div></div>
            <div class="step"><span class="n">4</span><div><b>Decide</b><span>See the verdict, consensus and spread.</span></div></div>
          </div>
        </div>
        <div class="card card-pad">
          <div class="tabs" role="tablist">
            <button type="button" role="tab" aria-selected="${tab === 'create'}" data-act="tab" data-tab="create">Start a session</button>
            <button type="button" role="tab" aria-selected="${tab === 'join'}" data-act="tab" data-tab="join">Join a team</button>
          </div>
          ${state.followFrom && tab === 'create' ? `<div class="follow-note">${icon('i-users')}<div><b>New analysis for your team</b><span>Everyone from “${esc(state.followFrom.title)}” gets a button to join it. <button type="button" class="link-btn" data-act="cancel-rerun">Cancel</button></span></div></div>` : ''}
          ${state.pendingClass && tab === 'create' ? classNote() : ''}
          ${tab === 'create' ? createForm(name) : joinForm(name)}
        </div>
      </section>
      ${recent.length ? `<section class="recent">
        <h3>Your recent sessions</h3>
        <div class="recent-list">${recent.map(r => `
          <div class="recent-item" role="button" tabindex="0" data-act="resume" data-code="${esc(r.code)}">
            <span class="code-chip">${esc(r.code)}</span>
            <span class="meta"><span class="t">${esc(r.title)}</span><span class="s">${r.role === 'lead' ? 'You lead · ' : ''}${esc(timeAgo(r.at))}</span></span>
            <button type="button" class="icon-btn forget" data-act="forget" data-code="${esc(r.code)}" aria-label="Remove from this list" title="Remove from this list">${icon('i-x')}</button>
          </div>`).join('')}
        </div></section>` : ''}
      <p class="teach-link">Running a class or workshop with several teams? <button type="button" class="link-btn" data-act="teach">Open the instructor view</button></p>
      <footer class="site-foot">
        <p><b>SO-WhaT</b> is an independent tool for structured team decision analysis, for classrooms and teams.</p>
        <p>No accounts or passwords. You only type a display name, and your team's work is shared only with people who have your session code. If you start from a class link, your instructor also sees your team's averages and each person's category averages without names. Data is deleted after 90 days.</p>
        <p><a href="about.html">About and privacy</a></p>
      </footer>
    </main>`;
  }

  function classNote() {
    const c = state.pendingClass;
    return `<div class="follow-note">${icon('i-users')}<div><b>${esc(c.meta.name)}</b>
      <span>One person per team starts here. Teammates then join with the code or QR you get next.</span>
      <span>Your instructor will see your team’s progress, factors and average scores. For statistics, they also get each person’s category averages without names. They never see who gave which score.
      <button type="button" class="link-btn" data-act="drop-class">Not part of this class</button></span></div></div>`;
  }

  function createForm(name) {
    const cls = state.pendingClass, fixed = cls && cls.meta.mode !== 'free' ? cls.meta : null;
    const comp = state.createMode === 'comparative';
    const nameField = `<div class="field"><label for="c-name">Your name</label>
        <input class="input" id="c-name" data-keep="c-name" maxlength="40" autocomplete="nickname" enterkeyhint="go" placeholder="How the team will see you" value="${esc(name)}"></div>
      <button type="submit" class="btn btn-primary btn-lg btn-block" ${state.busy ? 'disabled' : ''}>${state.busy ? 'Creating…' : 'Create session'} ${icon('i-arrow-right')}</button>`;
    const teamField = cls ? `<div class="field"><label for="c-team">Team name</label>
        <input class="input" id="c-team" data-keep="c-team" maxlength="40" autocomplete="off" placeholder="e.g. Team 4" data-autofocus></div>` : '';
    if (fixed) return `<form id="create-form" novalidate>
      <div class="fixed-decision"><span class="label">Your class is deciding</span><b>${esc(fixed.title)}</b>
        ${fixed.question ? `<p>${esc(fixed.question)}</p>` : ''}
        ${fixed.mode === 'comparative' ? `<div class="chips">${classOptions(fixed).map(o => `<span class="badge brand">${esc(o)}</span>`).join('')}</div>` : ''}</div>
      ${teamField}${nameField}</form>`;
    return `<form id="create-form" novalidate>
      ${teamField}
      <div class="field"><label for="c-title">What are you deciding?</label>
        <input class="input" id="c-title" data-keep="c-title" maxlength="120" placeholder="e.g. Launch the Mark II in Q3" ${cls ? '' : 'data-autofocus'}></div>
      <div class="field"><label for="c-q">Decision question <span class="faint">(optional)</span></label>
        <textarea class="input" id="c-q" data-keep="c-q" maxlength="600" rows="2" placeholder="e.g. Should we launch the Mark II prototype in Q3?"></textarea></div>
      <div class="field"><span class="label">Decision type</span>
        <div class="segmented" role="group" aria-label="Decision type">
          <button type="button" aria-pressed="${!comp}" data-act="mode" data-mode="binary"><strong>Go / no-go</strong><span>One proposal, yes or no</span></button>
          <button type="button" aria-pressed="${comp}" data-act="mode" data-mode="comparative"><strong>Compare options</strong><span>2 to 10 alternatives</span></button>
        </div></div>
      ${comp ? `<div class="field"><span class="label">Options to compare</span>
        <div class="option-rows">${state.createOptions.map((v, i) => `
          <div class="option-row"><span class="letter">${String.fromCharCode(65 + i)}</span>
            <input class="input" data-keep="opt-${i}" data-opt="${i}" maxlength="80" placeholder="Option ${String.fromCharCode(65 + i)}" value="${esc(v)}" aria-label="Option ${String.fromCharCode(65 + i)}">
            ${i > 1 ? `<button type="button" class="icon-btn danger" data-act="opt-remove" data-i="${i}" aria-label="Remove option">${icon('i-x')}</button>` : ''}
          </div>`).join('')}
        </div>
        ${state.createOptions.length < 10 ? `<button type="button" class="btn btn-ghost btn-sm" data-act="opt-add" style="margin-top:8px;align-self:flex-start">${icon('i-plus')} Add option</button>` : ''}
      </div>` : ''}
      ${nameField}
    </form>`;
  }

  function joinForm(name) {
    return `<form id="join-form" novalidate>
      ${state.pendingJoin ? `<p class="muted" style="margin:-4px 0 16px">You’ve been invited. Add your name to join.</p>` : ''}
      <div class="field"><label for="j-code">Session code</label>
        <input class="input code-input" id="j-code" data-keep="j-code" maxlength="6" autocomplete="off" autocorrect="off" autocapitalize="characters" spellcheck="false" enterkeyhint="next" placeholder="ABC123" value="${esc(state.pendingJoin || '')}" ${state.pendingJoin ? '' : 'data-autofocus'}></div>
      <div class="field"><label for="j-name">Your name</label>
        <input class="input" id="j-name" data-keep="j-name" maxlength="40" autocomplete="nickname" enterkeyhint="go" placeholder="How the team will see you" value="${esc(name)}" ${state.pendingJoin ? 'data-autofocus' : ''}></div>
      <button type="submit" class="btn btn-primary btn-lg btn-block" ${state.busy ? 'disabled' : ''}>${state.busy ? 'Joining…' : 'Join team'} ${icon('i-arrow-right')}</button>
    </form>`;
  }

  const classOptions = m => Object.keys(m.options || {}).sort().map(k => m.options[k]);

  // ================================================================ session shell
  function viewSession() {
    if (!state.meta) return topbarHome() + `<div class="center-screen"><div class="spinner"></div></div>`;
    const p = phase();
    let body;
    if (p === 'lobby') body = viewLobby();
    else if (p === 'identify') body = viewIdentify();
    else if (p === 'consolidate') body = viewConsolidate();
    else if (p === 'score') body = viewScore();
    else body = viewResults();
    const banner = (state.conn === 'lost' || state.conn === 'blocked')
      ? `<div class="banner">${icon('i-wifi-off')} Connection lost. Your changes will sync when you’re back online.</div>` : '';
    return topbarSession() + banner + leadAwayBanner() + body;
  }

  // A teammate can take over once the lead has been offline for a minute.
  const leadGone = () => {
    const l = state.meta && state.meta.leadUid;
    return !!l && !isLead() && !!me() && !online(l) && typeof state.left[l] === 'number' && Date.now() - state.left[l] > 65000;
  };
  function leadAwayBanner() {
    return leadGone() ? `<div class="banner" role="status"><span>${esc(state.meta.leadName)}, your lead, has gone offline.</span>
      <button type="button" class="btn btn-secondary btn-sm" data-act="take-lead">${icon('i-crown')} Take over as lead</button></div>` : '';
  }

  function topbarSession() {
    const ms = memberList();
    const shown = ms.slice(0, 4);
    return `<header class="topbar">
      <button type="button" class="brand" data-act="leave" aria-label="Leave session and go home"><span class="brand-mark">SO</span><span class="hide-sm">SO-WhaT</span></button>
      <div class="session-chip">
        <span class="title" title="${esc(state.meta.title)}">${esc(state.meta.title)}</span>
        <button type="button" class="code-chip" data-act="invite" title="Invite people: QR code and link" aria-label="Invite people to session ${esc(state.code)}">${esc(state.code)} ${icon('i-qr')}</button>
      </div>
      <div class="spacer"></div>
      ${connBadge()}
      <div class="avatar-stack hide-sm" aria-label="${ms.length} members">${shown.map(m => avatar(m.name, memberIndex(m.uid))).join('')}${ms.length > 4 ? `<span class="more">+${ms.length - 4}</span>` : ''}</div>
      <button type="button" class="icon-btn" data-act="team" aria-label="Team and lead" title="Team and lead">${icon('i-users')}</button>
      ${themeBtn()}
      <button type="button" class="icon-btn" data-act="leave" aria-label="Leave session" title="Leave session">${icon('i-log-out')}</button>
    </header>`;
  }

  function stepper() {
    const cur = phase();
    const ci = PHASES.indexOf(cur);
    return `<nav class="stepper" aria-label="Phases">${PHASES.map((p, i) => {
      const cls = ci > i ? 'done' : ci === i ? 'active' : '';
      return `<div class="st ${cls}" ${cls === 'active' ? 'aria-current="step"' : ''}><span class="c">${ci > i ? icon('i-check') : i + 1}</span><span class="l">${PHASE_LABELS[p]}</span></div>${i < PHASES.length - 1 ? `<span class="st-line ${ci > i ? 'done' : ''}"></span>` : ''}`;
    }).join('')}</nav>`;
  }

  function guide(ic, title, text, actions) {
    return `<section class="guide"><span class="ico">${icon(ic)}</span><div class="txt"><h2>${title}</h2><p>${text}</p></div>${actions ? `<div class="acts">${actions}</div>` : ''}</section>`;
  }

  function optTabs(badgeFn) {
    if (!isComp()) return '';
    return `<div class="opt-tabs" role="tablist" aria-label="Options">${options().map(o => `
      <button type="button" class="opt-tab" role="tab" aria-selected="${o.id === state.activeOpt}" data-act="opt" data-opt="${esc(o.id)}">${esc(o.name)}${badgeFn ? badgeFn(o) : ''}</button>`).join('')}</div>`;
  }

  function teamPanel(kind) {
    const ms = memberList();
    let done = 0;
    const rows = ms.map(m => {
      let status, dot;
      if (kind === 'identify') {
        const n = m.itemCount || 0;
        if (m.identifyDone) { status = `Done · ${n} item${n === 1 ? '' : 's'}`; dot = 'done'; done++; }
        else { status = `${n} item${n === 1 ? '' : 's'} so far`; dot = online(m.uid) ? 'on' : ''; }
      } else {
        const total = options().reduce((s, o) => s + itemsFor(o.id).length, 0);
        const scored = options().reduce((s, o) => s + ((m.scored && m.scored[o.id]) || 0), 0);
        if (submittedAll(m)) { status = 'Submitted'; dot = 'done'; done++; }
        else { status = `${scored} of ${total} scored`; dot = online(m.uid) ? 'on' : ''; }
      }
      return memberRow(m, `<span class="state-dot ${dot}"></span>${esc(status)}`);
    }).join('');
    const pct = ms.length ? Math.round(done / ms.length * 100) : 0;
    return `<div class="card">
      <div class="card-head"><div><div class="card-title">Team progress</div><div class="card-sub">${done} of ${ms.length} finished</div></div><span class="badge ${done === ms.length ? 'yes' : ''}">${icon('i-users')} ${done}/${ms.length}</span></div>
      <div style="padding:12px 16px 4px"><div class="progress"><div style="width:${pct}%"></div></div></div>
      <div class="members">${rows}</div></div>`;
  }

  function memberRow(m, statusHtml) {
    const lead = m.uid === state.meta.leadUid, mine = m.uid === Sync.uid;
    const canKick = isLead() && !mine;
    return `<div class="member">${avatar(m.name, memberIndex(m.uid), '', online(m.uid))}
      <div class="grow"><div class="nm">${esc(m.name)}${lead ? '<span class="role">Lead</span>' : ''}${mine ? '<span class="role you">You</span>' : ''}</div>
      <div class="st2">${statusHtml}</div></div>
      ${canKick ? `<button type="button" class="icon-btn" data-act="make-lead" data-uid="${esc(m.uid)}" aria-label="Make ${esc(m.name)} the lead" title="Make lead">${icon('i-crown')}</button><button type="button" class="icon-btn danger kick" data-act="kick" data-uid="${esc(m.uid)}" aria-label="Remove ${esc(m.name)}" title="Remove from session">${icon('i-user-x')}</button>` : ''}
    </div>`;
  }

  // ================================================================ lobby
  function viewLobby() {
    const ms = memberList();
    const lead = isLead();
    const canStart = ms.length >= 2;
    const acts = lead
      ? `<button type="button" class="btn btn-primary btn-lg" data-act="start" ${canStart ? '' : 'disabled'}>Start identifying ${icon('i-arrow-right')}</button>`
      : `<span class="badge">${icon('i-clock')} Waiting for ${esc(state.meta.leadName)} to start</span>`;
    return `<main class="page">${stepper()}
      ${guide('i-users', 'Gather your team', lead
        ? (canStart ? `${ms.length} people are here. Start when everyone has joined.` : 'Share the code or link. You need at least one teammate to start.')
        : 'You’re in. The lead will start the session when everyone has joined.', acts)}
      <div class="lobby-grid">
        <div class="card invite">
          <div class="invite-top">
            <div class="invite-info">
              <div><div class="label">Session code</div><div class="big-code" aria-label="Session code ${esc(state.code.split('').join(' '))}">${esc(state.code)}</div></div>
              ${state.meta.question ? `<div><div class="label">Question</div><p class="invite-q">${esc(state.meta.question)}</p></div>` : ''}
              ${isComp() ? `<div><div class="label">Options</div><div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:6px">${options().map(o => `<span class="badge brand">${esc(o.name)}</span>`).join('')}</div></div>` : ''}
            </div>
            <button type="button" class="qr-box" data-act="invite" title="Show a larger QR code" aria-label="Show a larger QR code for teammates to scan">
              ${qrSvg(inviteLink(state.code), 'QR code that opens the invite link for session ' + state.code)}
              <span>${icon('i-expand')} Scan to join</span>
            </button>
          </div>
          <div class="row">
            ${canShare() ? `<button type="button" class="btn btn-primary" data-act="share">${icon('i-share')} Share invite</button>` : ''}
            <button type="button" class="btn ${canShare() ? 'btn-secondary' : 'btn-primary'}" data-act="copy-link">${icon('i-link')} Copy invite link</button>
            <button type="button" class="btn btn-secondary" data-act="copy-code">${icon('i-copy')} Copy code</button>
            <button type="button" class="btn btn-secondary" data-act="invite">${icon('i-qr')} Show QR for the room</button>
          </div>
          <div class="link">${esc(inviteLink(state.code))}</div>
          ${state.meta.class ? `<p class="class-line">${icon('i-info')}<span>${esc(state.meta.class.team)} in <b>${esc(state.meta.class.name)}</b>. The instructor sees this team’s progress, factors and average scores, plus each person’s category averages without names. They never see who gave which score.</span></p>` : ''}
        </div>
        <div class="card">
          <div class="card-head"><div><div class="card-title">Who’s here</div><div class="card-sub">${ms.length} of ${MAX_MEMBERS} places taken</div></div><span class="badge brand">${icon('i-users')} ${ms.length}</span></div>
          <div class="members">${ms.map(m => memberRow(m, `<span class="state-dot ${online(m.uid) ? 'on' : ''}"></span>${online(m.uid) ? 'Online' : 'Away'} · joined ${esc(timeAgo(m.joinedAt))}`)).join('')}</div>
        </div>
      </div></main>`;
  }

  // ================================================================ identify
  function viewIdentify() {
    const m = me() || {};
    const done = !!m.identifyDone;
    const lead = isLead();
    const ms = memberList();
    const allDone = ms.every(x => x.identifyDone);
    const acts = (done
      ? `<button type="button" class="btn btn-secondary" data-act="identify-undo">${icon('i-edit')} Keep adding</button>`
      : `<button type="button" class="btn btn-primary" data-act="identify-done">${icon('i-check')} I’m done</button>`)
      + (lead ? `<button type="button" class="btn ${allDone ? 'btn-primary' : 'btn-secondary'}" data-act="to-consolidate">Consolidate ${icon('i-arrow-right')}</button>` : '');
    const text = done
      ? (lead ? 'Your list is in. Move on when the team is done, or earlier if someone is stuck.' : 'Your list is in. Waiting for the rest of the team.')
      : 'Add the factors you see on your own. Nobody else can see your list until the lead moves to Consolidate.';
    return `<main class="page">${stepper()}
      ${guide('i-lock', done ? 'Thanks, your list is in' : 'List your factors privately', text, acts)}
      <div class="work"><div>
        ${optTabs(o => { const n = itemsFor(o.id).length; return `<span class="mini">${n}</span>`; })}
        <div class="board">${CATEGORIES.map(c => quad(c, itemsFor(state.activeOpt, c), { editable: !done, showAuthor: false })).join('')}</div>
      </div>
      <aside class="side">${teamPanel('identify')}
        <div class="card tip">${icon('i-info')}<span>Strengths and weaknesses are inside the team or product. Opportunities and threats come from outside it.</span></div>
      </aside></div></main>`;
  }

  function quad(cat, items, opts) {
    const placeholder = `Add ${cat === 'O' ? 'an' : 'a'} ${CATEGORY_SINGULAR[cat]}…`;
    return `<section class="quad ${cat}" aria-label="${CATEGORY_NAMES[cat]}">
      <div class="quad-head"><span class="quad-letter">${cat}</span><div><div class="nm">${CATEGORY_NAMES[cat]}</div><div class="ds">${CATEGORY_DESC[cat]}</div></div><span class="cnt">${items.length}</span></div>
      <div class="quad-body">
        ${items.length ? items.map(it => itemRow(it, opts)).join('') : `<div class="empty">${opts.editable ? 'Nothing yet. Type below and press Enter.' : 'No items'}</div>`}
        ${opts.editable ? `<div class="add-row"><input data-keep="add-${cat}-${esc(state.activeOpt)}" data-add="${cat}" maxlength="300" placeholder="${placeholder}" aria-label="${placeholder}">
          <button type="button" class="btn btn-secondary" data-act="add" data-cat="${cat}" aria-label="Add">${icon('i-plus')}</button></div>` : ''}
      </div></section>`;
  }

  function itemRow(it, opts) {
    if (state.editing === it.id && opts.editable) {
      return `<div class="it editing"><input data-keep="edit-${esc(it.id)}" data-edit="${esc(it.id)}" data-author="${esc(it.author)}" maxlength="300" value="${esc(it.text)}" aria-label="Edit item" data-autofocus>
        <div class="acts" style="opacity:1"><button type="button" class="icon-btn" data-act="edit-save" data-id="${esc(it.id)}" aria-label="Save">${icon('i-check')}</button>
        <button type="button" class="icon-btn" data-act="edit-cancel" aria-label="Cancel">${icon('i-x')}</button></div></div>`;
    }
    const author = opts.showAuthor ? avatar(it.authorName || '?', memberIndex(it.author), 'sm') : '';
    return `<div class="it">${author}<span class="tx">${esc(it.text)}</span>
      ${opts.editable ? `<div class="acts">
        <button type="button" class="icon-btn" data-act="edit" data-id="${esc(it.id)}" aria-label="Edit">${icon('i-edit')}</button>
        <button type="button" class="icon-btn danger" data-act="del" data-id="${esc(it.id)}" aria-label="Delete">${icon('i-trash')}</button></div>` : ''}
    </div>`;
  }

  // ================================================================ consolidate
  function viewConsolidate() {
    const lead = isLead();
    const acts = lead
      ? `<button type="button" class="btn btn-ghost" data-act="to-identify">${icon('i-arrow-left')} Back</button><button type="button" class="btn btn-primary" data-act="to-score">Start scoring ${icon('i-arrow-right')}</button>`
      : `<span class="badge">${icon('i-clock')} ${esc(state.meta.leadName)} is tidying the list</span>`;
    const total = state.items.length;
    return `<main class="page">${stepper()}
      ${guide('i-table', lead ? 'Merge everyone’s lists into one' : 'Here’s the combined list',
        lead ? `There are ${total} items from the whole team. Delete duplicates, reword anything unclear and add anything missing. Everyone scores this list next.`
             : 'Everyone’s factors are now combined. The lead is removing duplicates before scoring starts.', acts)}
      ${optTabs(o => `<span class="mini">${itemsFor(o.id).length}</span>`)}
      <div class="board">${CATEGORIES.map(c => quad(c, itemsFor(state.activeOpt, c), { editable: lead, showAuthor: lead })).join('')}</div>
    </main>`;
  }

  // ================================================================ score
  function viewScore() {
    const m = me() || {};
    const lead = isLead();
    const opt = state.activeOpt;
    const items = itemsFor(opt);
    const submitted = !!(m.submitted && m.submitted[opt]);
    const scored = items.filter(i => myScore(i.id) != null).length;
    const pct = items.length ? Math.round(scored / items.length * 100) : 0;
    const everyone = memberList().every(submittedAll);
    const acts = lead ? `<button type="button" class="btn ${everyone ? 'btn-primary' : 'btn-secondary'}" data-act="to-results">Reveal results ${icon('i-arrow-right')}</button>` : '';
    let firstOpen = true;
    const groups = CATEGORIES.map(cat => {
      const its = itemsFor(opt, cat);
      if (!its.length) return '';
      return `<section class="score-group ${cat}"><div class="score-group-head"><span class="quad-letter">${cat}</span>${CATEGORY_NAMES[cat]} <span class="faint" style="font-weight:500">· ${its.length}</span></div>
        ${its.map(it => {
          const v = myScore(it.id);
          const cur = v == null && firstOpen && !submitted; if (cur) firstOpen = false;
          return `<div class="srow ${v != null ? 'done' : ''}" data-row="${esc(it.id)}">
            <div class="tx">${esc(it.text)}</div>
            <div class="seg" role="radiogroup" aria-label="Importance of: ${esc(it.text)}">${LIKERT.map(l => `
              <button type="button" role="radio" aria-checked="${v === l.v}" aria-pressed="${v === l.v}" data-act="score" data-id="${esc(it.id)}" data-v="${l.v}" data-focus="s-${esc(it.id)}-${l.v}" title="${l.long}" ${submitted ? 'disabled' : ''} ${cur && l.v === 0 ? 'data-autofocus' : ''}><b>${l.v}</b><small>${l.short}</small></button>`).join('')}
            </div></div>`;
        }).join('')}</section>`;
    }).join('');
    const nextOpt = options().find(o => !(m.submitted && m.submitted[o.id]) && o.id !== opt);
    return `<main class="page">${stepper()}
      ${guide('i-target', submitted ? 'Scores submitted' : 'Score each factor on your own',
        submitted ? (isComp() && nextOpt ? `Nice. Now score “${esc(nextOpt.name)}”.` : 'Waiting for the rest of the team. You can still change your mind until the lead reveals results.')
                  : 'How much does each factor matter to this decision? Nobody sees your scores until results are revealed.<span class="kbd-tip"> Tip: press <span class="kbd">0</span>–<span class="kbd">3</span> to score and jump to the next one.</span>', acts)}
      <div class="work"><div>
        <div style="display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap;margin-bottom:14px">
          ${optTabs(o => { const ok = m.submitted && m.submitted[o.id]; return `<span class="mini ${ok ? 'ok' : ''}">${ok ? '✓' : ((m.scored && m.scored[o.id]) || 0) + '/' + itemsFor(o.id).length}</span>`; }) || '<span></span>'}
          <div class="legend">${LIKERT.map(l => `<span><b>${l.v}</b>${l.long}</span>`).join('')}</div>
        </div>
        ${items.length ? groups : `<div class="card card-pad empty">No items to score for this option.</div>`}
      </div>
      <aside class="side">${teamPanel('score')}</aside></div>
      <div class="dock"><div class="dock-inner">
        <div class="grow"><div class="progress"><div style="width:${pct}%"></div></div><span class="txt"><b>${scored}</b> of ${items.length} scored${isComp() ? ' for this option' : ''}</span></div>
        ${submitted
          ? `<button type="button" class="btn btn-secondary" data-act="unsubmit">${icon('i-edit')} Change my scores</button>`
          : `<button type="button" class="btn btn-primary btn-lg" data-act="submit" ${scored < items.length || !items.length ? 'disabled' : ''}>Submit scores ${icon('i-check')}</button>`}
      </div></div></main>`;
  }

  // ================================================================ results
  function viewResults() {
    // until everyone's scores arrive this browser only has its own: never show a result built from those
    if (state.scoresScope !== 'all') return `<main class="page">${stepper()}<div class="center-screen" role="status"><div><div class="spinner"></div><p class="muted" style="margin-top:14px">Adding up the team’s scores…</p></div></div></main>`;
    const lead = isLead();
    const acts = `<button type="button" class="btn btn-secondary" data-act="pdf">${icon('i-download')} PDF</button>
      <button type="button" class="btn btn-secondary" data-act="pptx">${icon('i-slides')} PowerPoint</button>
      <button type="button" class="btn btn-secondary" data-act="csv">${icon('i-table')} CSV</button>
      ${lead && !state.meta.next ? `<button type="button" class="btn btn-primary" data-act="rerun">${icon('i-plus')} New analysis with this team</button>` : ''}
      ${lead ? `<button type="button" class="btn btn-danger-ghost" data-act="delete-session">${icon('i-trash')} Delete session</button>` : ''}`;
    const ms = memberList();
    const nx = state.meta.next;
    const nextCard = nx ? `<section class="next-card" role="status">
        <span class="ico">${icon('i-arrow-right')}</span>
        <div class="txt"><b>${lead ? 'You started a new analysis' : esc(state.meta.leadName) + ' started a new analysis'}</b><span>“${esc(nx.title)}” · code ${esc(nx.code)}</span></div>
        <button type="button" class="btn btn-primary" data-act="follow-next">${lead ? 'Open it' : 'Join the new analysis'} ${icon('i-arrow-right')}</button>
      </section>` : '';
    let html = `<main class="page">${stepper()}${nextCard}
      ${guide('i-sparkle', 'Results', `${ms.length} people scored ${state.items.length} factors. Download a copy to keep: the lead can delete the session afterwards.`, acts)}`;
    if (isComp()) {
      const calcs = options().map(o => ({ option: o, calc: E.calculate(state.items, state.scores, o.id) }));
      const ranked = calcs.slice().sort((a, b) => b.calc.recommendation - a.calc.recommendation);
      html += `<div class="card" style="margin-bottom:20px"><div class="card-head"><div><div class="card-title">Ranking</div><div class="card-sub">Top option: <b>${esc(ranked[0].option.name)}</b></div></div></div>
        <div class="tbl-wrap"><table class="tbl"><thead><tr><th>#</th><th>Option</th><th>Score</th><th>Verdict</th><th>SOWT</th><th>NCV</th><th>Quadrant</th></tr></thead><tbody>
        ${ranked.map((c, i) => `<tr class="${i === 0 ? 'win' : ''}"><td class="num">${i + 1}</td><td><b>${esc(c.option.name)}</b></td><td class="num">${E.signed(c.calc.recommendation)}</td><td>${verdictBadge(c.calc.verdict)}</td><td class="num">${E.signed(c.calc.sowt)}</td><td class="num">${c.calc.NCV.toFixed(3)}</td><td class="num">${c.calc.subQuadrant}</td></tr>`).join('')}
        </tbody></table></div></div>
        <div class="card" style="margin-bottom:28px"><div class="card-head"><div><div class="card-title">All options on the consensus plot</div><div class="card-sub">Each arrow is one option. Longer arrows mean stronger agreement.</div></div></div>
        <div class="plot-wrap" style="max-width:620px;margin:0 auto">${plotSvg(calcs.map((c, i) => ({ label: c.option.name, X: c.calc.X, Y: c.calc.Y, color: SERIES[i % SERIES.length] })), false)}</div></div>
        <div class="section-title"><h3>Option detail</h3></div>${optTabs()}`;
      html += resultBody(E.calculate(state.items, state.scores, state.activeOpt), options().find(o => o.id === state.activeOpt).name);
    } else {
      html += resultBody(E.calculate(state.items, state.scores, 'main'), '');
    }
    return html + '</main>';
  }
  const SERIES = ['#4f46e5', '#d97706', '#059669', '#e11d48', '#0284c7', '#7c3aed', '#db2777', '#0891b2', '#65a30d', '#ea580c'];

  function verdictBadge(v) {
    const info = VERDICT_INFO[v];
    return `<span class="badge ${info.tone === 'yes' ? 'yes' : info.tone === 'no' ? 'no' : ''}">${esc(info.label)}</span>`;
  }

  function resultBody(c, optName) {
    const v = VERDICT_INFO[c.verdict];
    const marker = Math.max(0, Math.min(100, (c.recommendation + 1) / 2 * 100));
    const kpi = (lbl, val, sub, cls) => `<div class="card kpi"><div class="lbl">${lbl}</div><div class="val ${cls || ''}">${val}</div><div class="sub">${sub}</div></div>`;
    const details = c.itemDetails.slice();
    const k = state.sort.key, d = state.sort.dir;
    details.sort((a, b) => {
      if (k === 'cat') return (CATEGORIES.indexOf(a.category) - CATEGORIES.indexOf(b.category)) * d || b.avg - a.avg;
      if (k === 'text') return a.text.localeCompare(b.text) * d;
      return ((a[k] || 0) - (b[k] || 0)) * d;
    });
    const disputed = c.itemDetails.filter(x => x.n > 1 && x.spread >= 1).sort((a, b) => b.spread - a.spread).slice(0, 3);
    const th = (key, label) => `<th><button type="button" data-act="sort" data-key="${key}" aria-label="Sort by ${label}">${label}${state.sort.key === key ? (state.sort.dir > 0 ? ' ↑' : ' ↓') : ''}</button></th>`;
    return `
      <section class="verdict ${v.tone}">
        <div class="k">${optName ? esc(optName) + ' · ' : ''}Team recommendation</div>
        <h2>${esc(v.headline)}</h2><p>${esc(v.desc)}</p>
        <div class="gauge" aria-label="Recommendation ${E.signed(c.recommendation)} on a scale from minus 1 to plus 1">
          <div class="gauge-track"><i></i><i></i><i></i><i></i><i></i><span class="gauge-marker" style="left:${marker}%"></span></div>
          <div class="gauge-axis"><span>Strong no</span><span>Lean no</span><span>Toss-up</span><span>Lean yes</span><span>Strong yes</span></div>
        </div>
        <div class="formula">0.75 × vector (${E.signed(c.vectorScore)}) + 0.25 × SOWT (${E.signed(c.sowt)}) = ${E.signed(c.recommendation)}</div>
      </section>
      <div class="kpis">
        ${kpi('Recommendation', E.signed(c.recommendation), v.label, c.recommendation >= 0 ? 'pos' : 'neg')}
        ${kpi('Consensus (NCV)', c.NCV.toFixed(3), E.ncvLevel(c.NCV))}
        ${kpi('SOWT index', E.signed(c.sowt), c.sowt >= 0 ? 'Net positive' : 'Net negative', c.sowt >= 0 ? 'pos' : 'neg')}
        ${kpi('Quadrant', esc(c.subQuadrant), esc(QUADRANT_LABELS[c.subQuadrant]))}
      </div>
      <div class="res-grid">
        <div class="card"><div class="card-head"><div><div class="card-title">Consensus plot</div><div class="card-sub">Direction shows the verdict; length shows how strongly the team agrees.</div></div></div>
          <div class="plot-wrap">${plotSvg([{ label: '', X: c.X, Y: c.Y, color: 'var(--brand)' }], true)}</div></div>
        <div class="card"><div class="card-head"><div><div class="card-title">Category averages</div><div class="card-sub">Mean importance, 0 to 3, across everyone.</div></div></div>
          <div class="cat-bars">${CATEGORIES.map(cat => `<div class="cat-bar ${cat}"><div class="top"><span>${CATEGORY_NAMES[cat]}</span><span class="v">${c[cat].toFixed(2)}</span></div><div class="track"><div style="width:${c[cat] / 3 * 100}%"></div></div></div>`).join('')}</div>
          <div class="math">X = O − T = ${E.signed(c.Xraw, 2)}<br>Y = S − W = ${E.signed(c.Yraw, 2)}<br>NCV = √(X² + Y²) / √18 = ${c.NCV.toFixed(3)}<br>SOWT = ((S + O) − (W + T)) / 6 = ${E.signed(c.sowt)}</div>
        </div>
      </div>
      ${disputed.length ? `<div class="card tip" style="margin-bottom:20px">${icon('i-info')}<span><b>Where the team disagrees most:</b> ${disputed.map(x => `“${esc(x.text)}” (scores ${x.min}–${x.max})`).join('; ')}. Worth talking through before you act.</span></div>` : ''}
      <div class="card"><div class="card-head"><div><div class="card-title">Every factor</div><div class="card-sub">Spread is the standard deviation of scores: higher means less agreement.</div></div></div>
        <div class="tbl-wrap"><table class="tbl"><thead><tr>${th('cat', 'Type')}${th('text', 'Factor')}${th('avg', 'Mean')}${th('spread', 'Spread')}<th>Range</th></tr></thead><tbody>
          ${details.map(x => `<tr><td><span class="cat-pill ${x.category}">${x.category}</span></td><td>${esc(x.text)}</td><td class="num">${x.avg.toFixed(2)}</td>
            <td class="num"><span class="spread-bar"><span style="width:${Math.min(100, x.spread / 1.5 * 100)}%"></span></span>${x.spread.toFixed(2)}</td><td class="num">${x.min}–${x.max}</td></tr>`).join('') || `<tr><td colspan="5" class="empty">No scored items.</td></tr>`}
        </tbody></table></div></div>`;
  }

  function plotSvg(series, rings) {
    const R = 300;
    const q = (x, y, w, h, fill) => `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="${fill}"/>`;
    const lbl = (x, y, t, fill, anchor, size, weight) => `<text x="${x}" y="${y}" fill="${fill}" font-size="${size || 13}" font-weight="${weight || 700}" text-anchor="${anchor || 'middle'}">${esc(t)}</text>`;
    let s = `<svg viewBox="-345 -345 690 690" role="img" aria-label="Consensus plot">
      ${q(0, -R, R, R, 'var(--yes-soft)')}${q(-R, -R, R, R, 'var(--warn-soft)')}${q(-R, 0, R, R, 'var(--no-soft)')}${q(0, 0, R, R, 'var(--warn-soft)')}
      <rect x="-${R}" y="-${R}" width="${2 * R}" height="${2 * R}" fill="none" stroke="var(--border-strong)" stroke-width="1.5" rx="6"/>`;
    if (rings) [0.33, 0.66].forEach(f => { s += `<rect x="${-R * f}" y="${-R * f}" width="${2 * R * f}" height="${2 * R * f}" fill="none" stroke="var(--border-strong)" stroke-dasharray="5 5" rx="4"/>`; });
    s += `<line x1="-${R}" y1="${R}" x2="${R}" y2="-${R}" stroke="var(--text-3)" stroke-dasharray="6 6" opacity=".45"/>
      <line x1="-${R}" y1="0" x2="${R}" y2="0" stroke="var(--text-3)" stroke-width="1.5"/><line x1="0" y1="-${R}" x2="0" y2="${R}" stroke="var(--text-3)" stroke-width="1.5"/>
      ${lbl(R - 8, -10, '+ Opportunities', 'var(--o)', 'end')}${lbl(-R + 8, -10, '+ Threats', 'var(--t)', 'start')}
      ${lbl(0, -R - 14, '+ Strengths', 'var(--s)')}${lbl(0, R + 26, '+ Weaknesses', 'var(--w)')}
      ${lbl(R - 10, -R + 22, 'I', 'var(--yes)', 'end', 15, 800)}${lbl(-R + 10, -R + 22, 'II', 'var(--warn)', 'start', 15, 800)}
      ${lbl(-R + 10, R - 12, 'III', 'var(--no)', 'start', 15, 800)}${lbl(R - 10, R - 12, 'IV', 'var(--warn)', 'end', 15, 800)}
      <defs>${series.map((p, i) => `<marker id="ah${i}" viewBox="0 0 10 10" refX="6" refY="5" markerWidth="5" markerHeight="5" orient="auto-start-reverse"><path d="M0 0L10 5L0 10z" fill="${p.color}"/></marker>`).join('')}</defs>`;
    series.forEach((p, i) => {
      const x = p.X * R, y = -p.Y * R;
      s += `<line x1="0" y1="0" x2="${x}" y2="${y}" stroke="${p.color}" stroke-width="4" stroke-linecap="round" marker-end="url(#ah${i})"/>
        <circle cx="${x}" cy="${y}" r="7" fill="${p.color}" stroke="var(--surface)" stroke-width="3"/>
        ${lbl(x + (x >= 0 ? 12 : -12), y - 10, p.label || `(${p.X.toFixed(2)}, ${p.Y.toFixed(2)})`, p.color, x >= 0 ? 'start' : 'end', 13, 700)}`;
    });
    return s + `<circle cx="0" cy="0" r="5" fill="var(--text)"/></svg>`;
  }

  // ================================================================ actions
  function rememberRecent(role) {
    const list = lsGet(LS.recent, []).filter(r => r.code !== state.code);
    list.unshift({ code: state.code, title: state.meta ? state.meta.title : state.code, role, at: Date.now() });
    lsSet(LS.recent, list.slice(0, 8));
  }
  function forgetRecent(code) { lsSet(LS.recent, lsGet(LS.recent, []).filter(r => r.code !== code)); }

  async function enterSession(code, role) {
    state.code = code;
    state.view = 'session';
    state.meta = null; state.members = {}; state.presence = {}; state.items = []; state.scores = []; state.left = {}; state.scoresScope = 'none';
    state.editing = null; state.lastPhase = null; state.lastNext = null; state.lastLead = null;
    lastPublished = null;
    lsSet(LS.current, code);
    if (history.replaceState) history.replaceState(null, '', location.pathname);
    Sync.watch({
      meta(m) {
        if (!m) { endedOrRemoved('ended'); return; }
        const prev = state.lastPhase;
        state.meta = m;
        const ids = options().map(o => o.id);
        if (!ids.includes(state.activeOpt)) state.activeOpt = ids[0];
        if (prev && prev !== m.phase) onPhaseChange(prev, m.phase);
        if (prev && m.next && !state.lastNext && m.leadUid !== Sync.uid) toast(`${m.leadName} started a new analysis. Tap “Join the new analysis” to follow.`, { ms: 6000 });
        state.lastNext = m.next ? m.next.code : null;
        if (state.lastLead && state.lastLead !== m.leadUid) toast(m.leadUid === Sync.uid ? 'You are now the lead.' : `${m.leadName} is now the lead.`, { ms: 5000 });
        if (!state.lastLead && isLead()) Sync.markExpiry('sessions', code, m.createdAt);
        state.lastLead = m.leadUid;
        queuePublish();
        state.lastPhase = m.phase;
        rememberRecent(isLead() ? 'lead' : 'member');
        render();
      },
      members(v) { state.members = v; syncCounts(); queuePublish(); render(); },
      left(v) { state.left = v; render(); },
      presence(v) { state.presence = v; render(); },
      items(v) { state.items = v; syncCounts(); queuePublish(); render(); },
      scores(v, scope) { state.scores = v; state.scoresScope = scope; syncCounts(); queuePublish(); render(); },
      removed() { setTimeout(() => { if (state.view === 'session' && state.meta) endedOrRemoved('removed'); }, 400); },
      error(e) { if (!/permission/i.test(e && e.message)) console.warn('listener', e && e.message); }
    });
    render();
  }

  function endedOrRemoved(kind) {
    Sync.leave();
    lsSet(LS.current, null);
    forgetRecent(state.code);
    state.view = kind; state.meta = null;
    render();
  }

  function onPhaseChange(prev, next) {
    state.editing = null;
    window.scrollTo({ top: 0, behavior: 'smooth' });
    if (!isLead()) {
      const msg = { identify: 'The session has started. Add your factors.', consolidate: 'Lists are in. The lead is consolidating.', score: 'Scoring is open.', results: 'Results are ready.' }[next];
      if (msg) toast(msg);
    }
    if (next === 'score') {
      const m = me();
      const first = options().find(o => !(m && m.submitted && m.submitted[o.id]));
      if (first) state.activeOpt = first.id;
    }
  }

  // Keep the roster's progress numbers honest. Each person writes only their own.
  let countTimer = null;
  function syncCounts() {
    clearTimeout(countTimer);
    countTimer = setTimeout(() => {
      const m = me();
      if (!m || !state.meta) return;
      const p = phase();
      if (p === 'identify') {
        const n = state.items.filter(i => i.author === Sync.uid).length;
        if ((m.itemCount || 0) !== n) Sync.updateMe({ itemCount: n }).catch(() => {});
      } else if (p === 'score') {
        const upd = {};
        options().forEach(o => {
          const n = itemsFor(o.id).filter(i => myScore(i.id) != null).length;
          if (((m.scored && m.scored[o.id]) || 0) !== n) upd['scored/' + o.id] = n;
        });
        if (Object.keys(upd).length) Sync.updateMe(upd).catch(() => {});
      }
    }, 250);
  }

  // ---- class sessions: the lead's browser posts progress, averages and unnamed per-person
  // category averages (for statistics), never names or the score given to a factor
  let lastPublished = null, publishTimer = null;
  function classPayload() {
    const p = phase(), ms = memberList(), cls = state.meta.class;
    const d = {
      team: cls.team, title: state.meta.title, phase: p, members: Math.min(20, ms.length),
      done: Math.min(20, ms.filter(m => p === 'identify' ? m.identifyDone : (p === 'score' || p === 'results') && submittedAll(m)).length)
    };
    if (p !== 'results') return d;
    if (state.scoresScope !== 'all' || !state.items.length) return null; // not loaded yet
    d.results = {}; d.factors = {};
    // only teams that were told so when they started share unnamed per-person rows
    if (cls.stats) { d.people = {}; E.personRows(state.items, state.scores, options().map(o => o.id)).slice(0, 20).forEach((r, i) => { d.people['p' + i] = r; }); }
    const r4 = n => Math.round(n * 1e4) / 1e4;
    options().forEach((o, i) => {
      const c = E.calculate(state.items, state.scores, o.id), out = { name: o.name, verdict: c.verdict };
      ['S', 'W', 'O', 'T', 'X', 'Y', 'sowt', 'NCV', 'recommendation'].forEach(k => { out[k] = r4(c[k]); });
      d.results['o' + i] = out;
      c.itemDetails.forEach(f => { if (f.n) d.factors[f.id] = { o: 'o' + i, c: f.category, t: f.text, avg: r4(f.avg), sd: r4(f.spread) }; });
    });
    return d;
  }
  async function publishNow() {
    clearTimeout(publishTimer);
    if (state.view !== 'session' || !state.meta || !state.meta.class || !isLead() || !me()) return;
    const d = classPayload();
    if (!d) return;
    const key = JSON.stringify(d);
    if (key === lastPublished) return;
    lastPublished = key;
    try { await Sync.publishTeam(state.meta.class.code, state.code, d); }
    catch (e) { lastPublished = null; console.info('class update skipped:', e && e.message); } // class deleted or offline
  }
  function queuePublish() { clearTimeout(publishTimer); publishTimer = setTimeout(publishNow, 400); }

  async function createSession(form) {
    const cls = state.pendingClass, fixed = cls && cls.meta.mode !== 'free' ? cls.meta : null;
    const mode = fixed ? fixed.mode : state.createMode;
    const title = fixed ? fixed.title : form.querySelector('#c-title').value.trim();
    const question = fixed ? fixed.question || '' : form.querySelector('#c-q').value.trim();
    const team = cls ? form.querySelector('#c-team').value.trim() : '';
    if (cls && !team) { toast('Add a team name so your instructor can tell teams apart.', { error: true }); form.querySelector('#c-team').focus(); return; }
    const name = form.querySelector('#c-name').value.trim();
    const comp = mode === 'comparative';
    const opts = fixed ? classOptions(fixed) : comp ? [...form.querySelectorAll('[data-opt]')].map(i => i.value.trim()).filter(Boolean) : [];
    if (!title) { toast('Add what you are deciding.', { error: true }); form.querySelector('#c-title').focus(); return; }
    if (comp && opts.length < 2) { toast('Add at least two options to compare.', { error: true }); return; }
    if (comp && new Set(opts.map(o => o.toLowerCase())).size !== opts.length) { toast('Each option needs a different name.', { error: true }); return; }
    if (!name) { toast('Add your name so the team knows who you are.', { error: true }); form.querySelector('#c-name').focus(); return; }
    lsSet(LS.name, name);
    state.busy = true; render();
    try {
      const code = await Sync.createSession({ title, question, mode, options: opts, leadName: name, cls: cls ? { code: cls.code, name: cls.meta.name, team, stats: true } : null });
      const from = state.followFrom;
      state.busy = false; state.createOptions = ['', '']; state.followFrom = null; state.pendingClass = null;
      if (from) {
        try { await Sync.linkNext(from.code, { code, title }); }
        catch (e) { fail(e, 'Your teammates could not be invited automatically. Share the new code instead'); }
      }
      await enterSession(code, 'lead');
    } catch (e) { state.busy = false; render(); fail(e, 'Could not create the session'); }
  }

  async function joinSession(form) {
    const code = Sync.cleanCode(form.querySelector('#j-code').value);
    const name = form.querySelector('#j-name').value.trim();
    if (!Sync.validCode(code)) { toast('Session codes are 6 letters and numbers.', { error: true }); form.querySelector('#j-code').focus(); return; }
    if (!name) { toast('Add your name so the team knows who you are.', { error: true }); form.querySelector('#j-name').focus(); return; }
    lsSet(LS.name, name);
    state.busy = true; render();
    try {
      await Sync.joinSession(code, name);
      state.busy = false; state.pendingJoin = null;
      await enterSession(code, 'member');
    } catch (e) { state.busy = false; render(); fail(e); }
  }

  async function resume(code, quiet) {
    try {
      const meta = await Sync.resume(code);
      if (!meta) { if (!quiet) toast('That session no longer exists, or you are not a member.', { error: true }); forgetRecent(code); lsSet(LS.current, null); state.view = 'home'; render(); return; }
      await enterSession(code, meta.leadUid === Sync.uid ? 'lead' : 'member');
    } catch (e) { fail(e); state.view = 'home'; render(); }
  }

  async function leave() {
    if (state.view === 'session' && !(await confirmDialog({ title: 'Leave this session?', body: 'You can come back any time from “Your recent sessions” or with the code ' + state.code + '.', confirm: 'Leave' }))) return;
    await publishNow();
    await Sync.leave();
    lsSet(LS.current, null);
    state.view = 'home'; state.meta = null; state.code = null;
    render();
  }

  async function addItem(cat) {
    const input = document.querySelector(`[data-add="${cat}"]`);
    const text = input ? input.value.trim() : '';
    if (!text) { if (input) input.focus(); return; }
    input.value = '';
    try { await Sync.addItem(state.activeOpt, cat, text, (me() && me().name) || lsGet(LS.name, '')); }
    catch (e) { input.value = text; fail(e, 'Not added'); }
  }

  async function saveEdit(id) {
    const input = document.querySelector(`[data-edit="${CSS.escape(id)}"]`);
    if (!input) return;
    const it = state.items.find(i => i.id === id);
    const text = input.value.trim();
    state.editing = null; render();
    if (it && text && text !== it.text) { try { await Sync.updateItem(it.author, id, text); } catch (e) { fail(e, 'Not saved'); } }
  }

  async function deleteItem(id) {
    const it = state.items.find(i => i.id === id);
    if (!it) return;
    const data = { optionId: it.optionId, category: it.category, text: it.text, authorName: it.authorName || '', createdAt: it.createdAt };
    if (it.editedAt) data.editedAt = it.editedAt;
    try {
      await Sync.deleteItem(it.author, id);
      toast('Item deleted', { action: 'Undo', onAction: () => Sync.restoreItem(it.author, id, data).catch(e => fail(e, 'Could not restore')) });
    } catch (e) { fail(e, 'Not deleted'); }
  }

  async function setScore(id, v, btn) {
    if (state.scores.some(s => s.itemId === id && s.uid === Sync.uid && s.score === v)) { focusNextRow(id); return; }
    // optimistic, so the row updates instantly even on a slow connection
    state.scores = state.scores.filter(s => !(s.itemId === id && s.uid === Sync.uid)).concat({ itemId: id, uid: Sync.uid, score: v });
    renderNow();
    focusNextRow(id);
    try { await Sync.setScore(id, v); } catch (e) { fail(e, 'Score not saved'); }
  }
  function focusNextRow(id) {
    const rows = [...document.querySelectorAll('.srow')];
    const i = rows.findIndex(r => r.dataset.row === id);
    const next = rows.slice(i + 1).find(r => !r.classList.contains('done')) || rows[i + 1];
    if (next) {
      const b = next.querySelector('.seg button[aria-pressed="true"]') || next.querySelector('.seg button');
      b.focus({ preventScroll: true });
      next.scrollIntoView({ behavior: 'smooth', block: 'center' });
    } else {
      const sub = document.querySelector('[data-act="submit"]:not(:disabled)');
      if (sub) sub.focus();
    }
  }

  async function goPhase(next) {
    const ms = memberList();
    if (next === 'identify') {
      // fresh start for everyone's "done" flags
    } else if (next === 'consolidate') {
      const waiting = ms.filter(m => !m.identifyDone);
      if (waiting.length && !(await confirmDialog({ title: 'Move on without everyone?', body: 'These people have not pressed “I’m done” yet. Anything they have added so far is included.', list: waiting.map(m => m.name), confirm: 'Consolidate now' }))) return;
    } else if (next === 'score') {
      const empty = [];
      options().forEach(o => CATEGORIES.forEach(c => { if (!itemsFor(o.id, c).length) empty.push((isComp() ? o.name + ': ' : '') + 'no ' + CATEGORY_NAMES[c].toLowerCase()); }));
      if (!(await confirmDialog({ title: 'Lock the list and start scoring?', body: empty.length ? 'Some categories are empty. You can still go ahead:' : 'The list will be locked so everyone scores the same items.', list: empty, confirm: 'Start scoring' }))) return;
    } else if (next === 'results') {
      const waiting = ms.filter(m => !submittedAll(m));
      if (!(await confirmDialog(waiting.length
        ? { title: 'Reveal results without everyone?', body: 'These people have not submitted. Their saved scores are counted; unscored items are skipped. Scores can’t be changed once results are shown.', list: waiting.map(m => m.name), confirm: 'Reveal results' }
        : { title: 'Reveal results?', body: 'Everyone has submitted. Scores can’t be changed once results are shown.', confirm: 'Reveal results' }))) return;
    } else if (next === 'identify-back') {
      if (!(await confirmDialog({ title: 'Go back to Identify?', body: 'Everyone will be able to add to their own lists again. Your consolidation edits are kept.', confirm: 'Go back' }))) return;
      next = 'identify';
    }
    try { await Sync.setPhase(next); } catch (e) { fail(e); }
  }

  // ================================================================ event wiring
  document.addEventListener('click', async e => {
    const t = e.target.closest('[data-act]');
    if (!t || t.disabled) return;
    const a = t.dataset.act;
    switch (a) {
      case 'theme': setTheme(document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark'); break;
      case 'go-home': if (state.view === 'session') leave(); else { Teach.close(); state.view = 'home'; render(); } break;
      case 'retry': location.reload(); break;
      case 'tab': state.homeTab = t.dataset.tab; state.pendingJoin = null; if (t.dataset.tab !== 'create') state.followFrom = null; render(); break;
      case 'mode': state.createMode = t.dataset.mode; render(); break;
      case 'opt-add': captureOptions(); state.createOptions.push(''); render(); setTimeout(() => { const l = document.querySelectorAll('[data-opt]'); l[l.length - 1].focus(); }); break;
      case 'opt-remove': captureOptions(); state.createOptions.splice(+t.dataset.i, 1); render(); break;
      case 'resume': if (!e.target.closest('[data-act="forget"]')) resume(t.dataset.code); break;
      case 'forget': e.stopPropagation(); forgetRecent(t.dataset.code); render(); break;
      case 'leave': leave(); break;
      case 'copy-link': copy(inviteLink(state.code), 'Invite link copied'); break;
      case 'invite': inviteDialog(); break;
      case 'share': shareInvite(); break;
      case 'copy-code': copy(state.code, 'Code copied'); break;
      case 'team': teamDialog(); break;
      case 'teach': Teach.open(); break;
      case 'drop-class': state.pendingClass = null; if (history.replaceState) history.replaceState(null, '', location.pathname); render(); break;
      case 'make-lead': {
        const m = state.members[t.dataset.uid];
        if (m && await confirmDialog({ title: `Make ${m.name} the lead?`, body: `${m.name} will run the session from here: moving phases, editing the shared list and revealing results. You stay on the team as a member.${online(t.dataset.uid) ? '' : ' They look offline right now.'}`, confirm: 'Make lead' })) {
          await publishNow();
          Sync.setLead(t.dataset.uid, m.name).catch(fail);
        }
        break;
      }
      case 'take-lead': {
        const m = me();
        if (m && await confirmDialog({ title: 'Take over as lead?', body: `${state.meta.leadName} has been offline for more than a minute. You will run the session from here. You can hand the lead back later.`, confirm: 'Take over' })) {
          try { await Sync.setLead(Sync.uid, m.name); } catch (err) { console.warn(err); toast('Could not take over. The lead may be back, or a teammate got there first.', { error: true, ms: 6000 }); }
        }
        break;
      }
      case 'kick': {
        const m = state.members[t.dataset.uid];
        if (m && await confirmDialog({ title: `Remove ${m.name}?`, body: 'They will leave the session. Their items stay in the list.', confirm: 'Remove', danger: true })) Sync.removeMember(t.dataset.uid).catch(fail);
        break;
      }
      case 'start': goPhase('identify'); break;
      case 'opt': state.activeOpt = t.dataset.opt; state.editing = null; render(); break;
      case 'add': addItem(t.dataset.cat); break;
      case 'edit': state.editing = t.dataset.id; render(); break;
      case 'edit-save': saveEdit(t.dataset.id); break;
      case 'edit-cancel': state.editing = null; render(); break;
      case 'del': deleteItem(t.dataset.id); break;
      case 'identify-done': Sync.updateMe({ identifyDone: true }).then(() => toast('Your list is in')).catch(fail); break;
      case 'identify-undo': Sync.updateMe({ identifyDone: false }).catch(fail); break;
      case 'to-consolidate': goPhase('consolidate'); break;
      case 'to-identify': goPhase('identify-back'); break;
      case 'to-score': goPhase('score'); break;
      case 'to-results': goPhase('results'); break;
      case 'score': setScore(t.dataset.id, +t.dataset.v, t); break;
      case 'submit': {
        const opt = state.activeOpt;
        try {
          await Sync.updateMe({ ['submitted/' + opt]: true });
          const m = me();
          const next = options().find(o => o.id !== opt && !(m && m.submitted && m.submitted[o.id]));
          if (next) { state.activeOpt = next.id; toast(`Submitted. Now scoring “${next.name}”.`); window.scrollTo({ top: 0, behavior: 'smooth' }); }
          else toast('Scores submitted');
          render();
        } catch (err) { fail(err); }
        break;
      }
      case 'unsubmit': Sync.updateMe({ ['submitted/' + state.activeOpt]: false }).catch(fail); break;
      case 'sort': {
        const k = t.dataset.key;
        state.sort = state.sort.key === k ? { key: k, dir: -state.sort.dir } : { key: k, dir: k === 'text' || k === 'cat' ? 1 : -1 };
        render(); break;
      }
      case 'pdf': window.SOWReport.pdf(reportData()).catch(err => fail(err, 'PDF failed')); break;
      case 'csv': window.SOWReport.csv(reportData()); break;
      case 'pptx': {
        if (t.dataset.busy) break;
        t.dataset.busy = '1'; const label = t.innerHTML; t.innerHTML = `${icon('i-slides')} Building…`;
        window.SOWReport.pptx(reportData()).catch(err => fail(err, 'PowerPoint failed')).finally(() => { delete t.dataset.busy; t.innerHTML = label; });
        break;
      }
      case 'rerun': {
        await publishNow();
        state.followFrom = { code: state.code, title: state.meta.title };
        state.createMode = state.meta.mode;
        state.createOptions = state.meta.mode === 'comparative' ? options().map(o => o.name) : ['', ''];
        await Sync.leave();
        lsSet(LS.current, null);
        state.view = 'home'; state.homeTab = 'create'; state.pendingJoin = null; state.meta = null; state.code = null;
        render(); window.scrollTo({ top: 0 });
        break;
      }
      case 'cancel-rerun': {
        const back = state.followFrom; state.followFrom = null;
        if (back) await resume(back.code); else render();
        break;
      }
      case 'follow-next': followNext(); break;
      case 'delete-session':
        if (await confirmDialog({ title: 'Delete this session for everyone?', body: 'All items, scores and results are erased from the server. Download the PDF, PowerPoint or CSV first if you want a copy.' + (state.meta.class ? ' Your instructor keeps the team statistics already shared with the class.' : '') + ' This cannot be undone.', confirm: 'Delete session', danger: true })) {
          const code = state.code;
          try { await Sync.deleteSession(); forgetRecent(code); lsSet(LS.current, null); state.view = 'home'; state.meta = null; render(); toast('Session deleted'); } catch (err) { fail(err); }
        }
        break;
    }
  });

  function captureOptions() {
    document.querySelectorAll('[data-opt]').forEach(i => { state.createOptions[+i.dataset.opt] = i.value; });
  }

  document.addEventListener('submit', e => {
    e.preventDefault();
    if (state.busy) return;
    if (e.target.id === 'create-form') { captureOptions(); createSession(e.target); }
    if (e.target.id === 'join-form') joinSession(e.target);
  });

  document.addEventListener('input', e => {
    if (e.target.id === 'j-code') {
      const p = e.target.selectionStart;
      e.target.value = e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '');
      try { e.target.setSelectionRange(p, p); } catch (err) { /* ignore */ }
    }
  });

  document.addEventListener('keydown', e => {
    const t = e.target;
    if (t.dataset && t.dataset.add && e.key === 'Enter') { e.preventDefault(); addItem(t.dataset.add); return; }
    if (t.dataset && t.dataset.edit) {
      if (e.key === 'Enter') { e.preventDefault(); saveEdit(t.dataset.edit); }
      if (e.key === 'Escape') { state.editing = null; render(); }
      return;
    }
    if (t.classList && t.classList.contains('recent-item') && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); resume(t.dataset.code); return; }
    // Scoring keys: 0-3 scores the focused row; arrows move between rows.
    const row = t.closest && t.closest('.srow');
    if (row && phase() === 'score' && !e.ctrlKey && !e.metaKey && !e.altKey) {
      if (/^[0-3]$/.test(e.key)) {
        const b = row.querySelector(`[data-v="${e.key}"]`);
        if (b && !b.disabled) { e.preventDefault(); setScore(row.dataset.row, +e.key, b); }
      } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        const rows = [...document.querySelectorAll('.srow')];
        const n = rows[rows.indexOf(row) + (e.key === 'ArrowDown' ? 1 : -1)];
        if (n) { (n.querySelector('[aria-pressed="true"]') || n.querySelector('.seg button')).focus(); n.scrollIntoView({ block: 'center', behavior: 'smooth' }); }
      } else if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
        const bs = [...row.querySelectorAll('.seg button')]; const i = bs.indexOf(t);
        if (i >= 0) { e.preventDefault(); const n = bs[i + (e.key === 'ArrowRight' ? 1 : -1)]; if (n) n.focus(); }
      }
    }
  });

  async function followNext() {
    const nx = state.meta && state.meta.next;
    if (!nx) return;
    const name = (me() && me().name) || lsGet(LS.name, '');
    await Sync.leave();
    lsSet(LS.current, null);
    try {
      const meta = await Sync.resume(nx.code);   // already in it (the lead, or a second tap)
      if (!meta) await Sync.joinSession(nx.code, name);
      await enterSession(nx.code, meta && meta.leadUid === Sync.uid ? 'lead' : 'member');
    } catch (e) {
      fail(e, 'Could not join the new analysis');
      state.view = 'home'; state.homeTab = 'join'; state.pendingJoin = nx.code; render();
    }
  }

  function reportData() {
    return {
      meta: state.meta, code: state.code, members: memberList(), options: options(),
      items: state.items, scores: state.scores, isComp: isComp()
    };
  }

  // timeAgo labels and presence stay fresh
  setInterval(() => { if (state.view === 'session' && phase() === 'lobby') render(); }, 30000);
  // show the take-over offer once the lead has been gone long enough
  let wasGone = false;
  setInterval(() => { const g = state.view === 'session' && leadGone(); if (g !== wasGone) { wasGone = g; render(); } }, 5000);

  const Teach = window.SOWTeach({ state, Sync, E, esc, icon, render, toast, fail, copy, confirmDialog, qrSvg, plotSvg, verdictBadge, lsGet, lsSet, timeAgo, csvCell: window.SOWReport._csvCell, SERIES, PHASE_LABELS });

  // Class links: #class=CODE for teams, #teach=CODE.KEY for the instructor. True when handled.
  async function openClassLink() {
    const h = location.hash || '';
    const t = h.match(/teach=([A-Za-z0-9]{6})\.([A-Za-z0-9]{20,64})/), c = h.match(/class=([A-Za-z0-9]{6})/i);
    if (!t && !c) return false;
    if (history.replaceState) history.replaceState(null, '', location.pathname);
    try {
      if (t) { await Teach.openClass(t[1].toUpperCase(), t[2]); return true; }
      const code = c[1].toUpperCase(), meta = await Sync.getClass(code);
      if (!meta) { toast('That class link is no longer active. Ask your instructor for a new one.', { error: true, ms: 7000 }); return false; }
      state.pendingClass = { code, meta }; state.pendingJoin = null; state.followFrom = null;
      state.homeTab = 'create'; state.view = 'home'; render();
      return true;
    } catch (e) { fail(e, 'Could not open the class'); return false; }
  }

  // ================================================================ boot
  async function boot() {
    const m = (location.hash || '').match(/join=([A-Za-z0-9]{6})/i) || (location.search || '').match(/join=([A-Za-z0-9]{6})/i);
    if (m) { state.pendingJoin = m[1].toUpperCase(); state.homeTab = 'join'; }
    Sync.onStatus(s => { state.conn = s; if (state.view !== 'boot') render(); });
    renderNow();
    try {
      await Sync.init();
    } catch (e) {
      state.view = /not configured/i.test(e.message) ? 'unconfigured' : 'offline';
      state.errorText = e.message;
      render(); return;
    }
    setTimeout(() => Sync.sweep(), 4000);
    if (await openClassLink()) return;
    const cur = lsGet(LS.current, null);
    if (cur && (!state.pendingJoin || state.pendingJoin === cur)) {
      state.pendingJoin = null;
      if (history.replaceState) history.replaceState(null, '', location.pathname);
      await resume(cur, true);
      return;
    }
    if (state.pendingJoin) {
      // Already a member of the invited session? Go straight in.
      try { const meta = await Sync.resume(state.pendingJoin); if (meta) { const c = state.pendingJoin; state.pendingJoin = null; await enterSession(c, 'member'); return; } } catch (e) { /* not a member yet */ }
    }
    state.view = 'home';
    render();
  }

  // An invite link opened in a tab that already has SO-WhaT loaded
  window.addEventListener('hashchange', () => {
    if (/(class|teach)=/.test(location.hash) && state.view !== 'session' && state.view !== 'boot') { openClassLink(); return; }
    const m = (location.hash || '').match(/join=([A-Za-z0-9]{6})/i);
    if (!m || state.view === 'session' || state.view === 'boot') return;
    state.pendingJoin = m[1].toUpperCase(); state.homeTab = 'join'; state.view = 'home';
    render();
  });

  window.addEventListener('DOMContentLoaded', boot);
})();
