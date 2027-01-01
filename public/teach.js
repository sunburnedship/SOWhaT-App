/* =====================================================================
   SO-WhaT — optional instructor view
   =====================================================================
   A class is a code teams start from, plus a private instructor link.
   Each team's lead posts progress and, once results are revealed, the
   team's averages plus one unnamed row per person (category averages
   only) for the statistics spreadsheet. Who gave which score never
   reaches this page, so nobody has a reason to score for the instructor.
   ===================================================================== */

window.SOWTeach = function (app) {
  'use strict';
  const { state, Sync, E, esc, icon, render, toast, fail, copy, confirmDialog, qrSvg, plotSvg, verdictBadge, lsGet, lsSet, timeAgo, csvCell, SERIES, PHASE_LABELS } = app;
  const KEY = 'sowhat:classes';
  const T = { cls: null, teams: null, opt: 'o0', mode: 'binary', options: ['', ''], busy: false, unsub: null };
  const base = () => location.origin + location.pathname;
  const teamLink = () => base() + '#class=' + T.cls.code;
  const privateLink = () => base() + '#teach=' + T.cls.code + '.' + T.cls.key;
  const saved = () => lsGet(KEY, []);
  const optionKeys = m => Object.keys(m.options || {}).sort();

  function close() { if (T.unsub) T.unsub(); T.unsub = null; T.cls = null; T.teams = null; }
  function open() { close(); state.view = 'teach'; render(); window.scrollTo({ top: 0 }); }

  async function openClass(code, key) {
    let meta;
    try { meta = await Sync.openClass(code, key); }
    catch (e) { console.warn(e); toast('That instructor link is not valid.', { error: true, ms: 6000 }); open(); return; }
    if (!meta) { toast('That class no longer exists.', { error: true }); lsSet(KEY, saved().filter(c => c.code !== code)); open(); return; }
    close();
    T.cls = { code, key, meta };
    T.opt = meta.mode === 'comparative' ? 'o0' : null;
    lsSet(KEY, [{ code, key, name: meta.name, at: meta.createdAt }].concat(saved().filter(c => c.code !== code)).slice(0, 20));
    T.unsub = Sync.watchClass(code, v => { T.teams = v; render(); }, e => { console.warn(e); if (T.cls) { close(); open(); } });
    state.view = 'class'; render(); window.scrollTo({ top: 0 });
  }

  // ------------------------------------------------------------ list + create
  function viewList() {
    const list = saved(), m = T.mode;
    const mb = (id, t, s) => `<button type="button" aria-pressed="${m === id}" data-teach="mode" data-mode="${id}"><strong>${t}</strong><span>${s}</span></button>`;
    return `<main class="page slim">
      <div class="section-title"><h2>Instructor view</h2></div>
      <p class="muted" style="margin:-6px 0 20px">Give every team one link, follow their progress, and see statistics across teams. After a team reveals its results you see its averages, and can download statistics with one unnamed row per person. You never see who gave which score.</p>
      ${list.length ? `<div class="recent" style="margin:0 0 24px"><h3>Your classes on this device</h3><div class="recent-list">${list.map(c => `
        <button type="button" class="recent-item" data-teach="open" data-code="${esc(c.code)}"><span class="code-chip">${esc(c.code)}</span>
        <span class="meta"><span class="t">${esc(c.name)}</span><span class="s">${esc(timeAgo(c.at))}</span></span></button>`).join('')}</div></div>` : ''}
      <form id="class-form" class="card card-pad" novalidate>
        <div class="field"><label for="k-name">Class or workshop name</label>
          <input class="input" id="k-name" data-keep="k-name" maxlength="80" placeholder="e.g. Innovation workshop, spring" autocomplete="off"></div>
        <div class="field"><span class="label">What will teams decide?</span>
          <div class="segmented three" role="group" aria-label="What will teams decide?">
            ${mb('binary', 'Same go / no-go', 'Best for comparing teams')}${mb('comparative', 'Same options', 'Every team ranks them')}${mb('free', 'Their own', 'Each team picks')}
          </div></div>
        ${m !== 'free' ? `<div class="field"><label for="k-title">Decision</label>
          <input class="input" id="k-title" data-keep="k-title" maxlength="120" placeholder="e.g. Launch the Mark II in Q3" autocomplete="off"></div>
        <div class="field"><label for="k-q">Decision question <span class="faint">(optional)</span></label>
          <textarea class="input" id="k-q" data-keep="k-q" maxlength="600" rows="2"></textarea></div>` : ''}
        ${m === 'comparative' ? `<div class="field"><span class="label">Options to compare</span><div class="option-rows">${T.options.map((v, i) => `
          <div class="option-row"><span class="letter">${String.fromCharCode(65 + i)}</span><input class="input" data-keep="kopt-${i}" data-kopt="${i}" maxlength="80" aria-label="Option ${String.fromCharCode(65 + i)}" value="${esc(v)}"></div>`).join('')}</div>
          ${T.options.length < 10 ? `<button type="button" class="btn btn-ghost btn-sm" data-teach="opt-add" style="margin-top:8px;align-self:flex-start">${icon('i-plus')} Add option</button>` : ''}</div>` : ''}
        <button type="submit" class="btn btn-primary btn-lg btn-block" ${T.busy ? 'disabled' : ''}>${T.busy ? 'Creating…' : 'Create class'} ${icon('i-arrow-right')}</button>
      </form></main>`;
  }

  async function create(form) {
    const val = id => { const el = form.querySelector(id); return el ? el.value.trim() : ''; };
    const meta = { name: val('#k-name'), mode: T.mode };
    if (!meta.name) { toast('Name the class.', { error: true }); form.querySelector('#k-name').focus(); return; }
    if (T.mode !== 'free') {
      meta.title = val('#k-title'); meta.question = val('#k-q');
      if (!meta.title) { toast('Add the decision teams will work on.', { error: true }); form.querySelector('#k-title').focus(); return; }
    }
    if (T.mode === 'comparative') {
      const o = [...form.querySelectorAll('[data-kopt]')].map(i => i.value.trim()).filter(Boolean);
      if (o.length < 2 || new Set(o.map(x => x.toLowerCase())).size !== o.length) { toast('Add at least two options with different names.', { error: true }); return; }
      meta.options = {}; o.forEach((n, i) => { meta.options['o' + i] = n; });
    }
    T.busy = true; render();
    try { const c = await Sync.createClass(meta); T.busy = false; T.options = ['', '']; await openClass(c.code, c.key); }
    catch (e) { T.busy = false; render(); fail(e, 'Could not create the class'); }
  }

  // ------------------------------------------------------------ dashboard
  const teamList = () => Object.keys(T.teams || {}).map(id => Object.assign({ id }, T.teams[id]))
    .sort((a, b) => a.team.localeCompare(b.team, undefined, { numeric: true }));

  function viewClass() {
    const { code, meta } = T.cls, teams = teamList(), comp = meta.mode === 'comparative', free = meta.mode === 'free';
    const st = E.classStats(teams, T.opt), people = teams.reduce((s, t) => s + t.members, 0);
    const kpi = (l, v, s) => `<div class="card kpi"><div class="lbl">${l}</div><div class="val">${v}</div><div class="sub">${s}</div></div>`;
    const kp = st.n ? `<div class="kpis">
        ${kpi('Teams finished', st.n + ' of ' + teams.length, people + ' people taking part')}
        ${kpi('Average recommendation', E.signed(st.mean, 2), st.n > 1 ? 'from ' + E.signed(st.min, 2) + ' to ' + E.signed(st.max, 2) : 'one team so far')}
        ${kpi('Spread between teams', st.n > 1 ? st.sd.toFixed(2) : '–', 'standard deviation')}
        ${kpi('Average consensus', st.NCV.toFixed(2), E.ncvLevel(st.NCV))}</div>` : '';
    const max = Math.max(1, ...Object.values(st.verdicts));
    const vkeys = Object.keys(E.VERDICT_INFO).sort((a, b) => rank(b) - rank(a));
    const bar = (label, n, of, cls) => `<div class="vbar"><span>${label}</span><div class="progress ${cls || ''}"><div style="width:${n / of * 100}%"></div></div><b>${n}</b></div>`;
    const factors = st.factors.slice(0, 10);
    return `<main class="page">
      <section class="guide"><span class="ico">${icon('i-users')}</span><div class="txt"><h2>${esc(meta.name)}</h2>
        <p>${free ? 'Each team picks its own decision.' : esc(meta.title)} · deleted automatically 90 days after it was created</p></div>
        <div class="acts"><button type="button" class="btn btn-secondary" data-teach="xlsx" ${st.n ? '' : 'disabled'}>${icon('i-table')} Statistics spreadsheet</button>
          <button type="button" class="btn btn-secondary" data-teach="csv" ${st.n ? '' : 'disabled'}>CSV</button>
          <button type="button" class="btn btn-secondary" data-teach="copy-key">${icon('i-lock')} Copy my private link</button>
          <button type="button" class="btn btn-ghost" data-act="teach">${icon('i-arrow-left')} All classes</button>
          <button type="button" class="btn btn-danger-ghost" data-teach="delete">${icon('i-trash')} Delete class</button></div></section>
      <div class="lobby-grid" style="margin-bottom:20px">
        <div class="card invite"><div class="invite-top"><div class="invite-info">
            <div><div class="label">Class code</div><div class="big-code">${esc(code)}</div></div>
            <p class="muted">One person per team opens this link and names the team. Teammates then join with that team’s own code.</p></div>
            <div class="qr-box" style="cursor:default">${qrSvg(teamLink(), 'QR code that opens the team link for class ' + code)}<span>One scan per team</span></div></div>
          <div class="row"><button type="button" class="btn btn-primary" data-teach="copy-team">${icon('i-link')} Copy team link</button></div>
          <div class="link">${esc(teamLink())}</div></div>
        <div class="card"><div class="card-head"><div><div class="card-title">Teams</div><div class="card-sub">${teams.length ? st.n + ' of ' + teams.length + ' have results' : 'Waiting for the first team'}</div></div></div>
          <div class="members">${teams.map(t => `<div class="member"><div class="grow"><div class="nm">${esc(t.team)}</div><div class="st2">${progress(t)}${free ? ' · ' + esc(t.title) : ''}</div></div>
            <button type="button" class="icon-btn danger" data-teach="remove" data-code="${esc(t.id)}" aria-label="Remove ${esc(t.team)}" title="Remove from class">${icon('i-x')}</button></div>`).join('')}</div></div>
      </div>
      ${comp && st.n ? `<div class="opt-tabs" role="tablist">${optionKeys(meta).map(k => `<button type="button" class="opt-tab" role="tab" aria-selected="${T.opt === k}" data-teach="opt" data-opt="${k}">${esc(meta.options[k])}</button>`).join('')}</div>` : ''}
      ${kp}
      ${st.n ? `<div class="res-grid">
        <div class="card"><div class="card-head"><div><div class="card-title">Where each team landed</div><div class="card-sub">Direction shows the verdict; length shows consensus.</div></div></div>
          <div class="plot-wrap">${plotSvg(st.rows.map((x, i) => ({ label: x.team.team, X: x.r.X, Y: x.r.Y, color: SERIES[i % SERIES.length] })), false)}</div></div>
        <div class="stack">
          <div class="card card-pad"><div class="card-title">Verdicts</div>${vkeys.map(v => bar(esc(E.VERDICT_INFO[v].label), st.verdicts[v], max)).join('')}</div>
          ${comp ? `<div class="card card-pad"><div class="card-title">Ranked first by</div>${optionKeys(meta).map(k => bar(esc(meta.options[k]), st.topChoices[k] || 0, st.n)).join('')}</div>` : ''}
          <div class="card card-pad"><div class="card-title">Category averages across teams</div>${E.CATEGORIES.map(c => `<div class="vbar"><span>${E.CATEGORY_NAMES[c]}</span><div class="progress cat-${c}"><div style="width:${st[c].mean / 3 * 100}%"></div></div><b>${st[c].mean.toFixed(2)}</b></div>`).join('')}</div>
        </div></div>
      <div class="card" style="margin-top:20px"><div class="card-head"><div><div class="card-title">Results by team</div>${free ? '<div class="card-sub">Teams made different decisions, so read the averages with care. Teams that compared options are shown by their top choice.</div>' : ''}</div></div>
        <div class="tbl-wrap"><table class="tbl"><thead><tr><th>Team</th>${free ? '<th>Decision</th>' : ''}<th>Verdict</th><th>Score</th><th>NCV</th><th>S</th><th>W</th><th>O</th><th>T</th></tr></thead><tbody>
        ${st.rows.slice().sort((a, b) => b.r.recommendation - a.r.recommendation).map(x => `<tr><td><b>${esc(x.team.team)}</b></td>${free ? `<td>${esc(x.team.title)}${x.r.name !== 'Main' ? ': ' + esc(x.r.name) : ''}</td>` : ''}<td>${verdictBadge(x.r.verdict)}</td><td class="num">${E.signed(x.r.recommendation, 2)}</td><td class="num">${x.r.NCV.toFixed(2)}</td>${E.CATEGORIES.map(c => `<td class="num">${x.r[c].toFixed(2)}</td>`).join('')}</tr>`).join('')}
        </tbody></table></div></div>
      <div class="card" style="margin-top:20px"><div class="card-head"><div><div class="card-title">Highest-rated factors</div><div class="card-sub">Top ${factors.length} of ${st.factors.length} factors from all teams, by average score.</div></div></div>
        <div class="tbl-wrap"><table class="tbl"><thead><tr><th>Type</th><th>Factor</th><th>Team</th><th>Mean</th><th>Spread</th></tr></thead><tbody>
        ${factors.map(f => `<tr><td>${E.CATEGORY_NAMES[f.c]}</td><td>${esc(f.t)}</td><td>${esc(f.team)}</td><td class="num">${f.avg.toFixed(2)}</td><td class="num">${f.sd.toFixed(2)}</td></tr>`).join('')}</tbody></table></div></div>`
      : `<div class="card card-pad muted">Statistics appear here as soon as the first team reveals its results.</div>`}
    </main>`;
  }
  const ORDER = ['no-strong', 'no-lean', 'inconclusive', 'yes-lean', 'yes-strong'];
  const rank = v => ORDER.indexOf(v) < 0 ? 2 : ORDER.indexOf(v);
  function progress(t) {
    const n = t.members + (t.members === 1 ? ' person' : ' people');
    if (t.phase === 'lobby') return n + ' in the lobby';
    if (t.phase === 'results') return n + ' · results in';
    return n + ' · ' + PHASE_LABELS[t.phase] + (t.phase === 'consolidate' ? '' : ', ' + t.done + ' done');
  }

  function csv() {
    const rows = [['Team', 'Decision', 'Option', 'People', 'Verdict', 'Recommendation', 'SOWT', 'NCV', 'S', 'W', 'O', 'T']];
    teamList().forEach(t => Object.keys(t.results || {}).sort().forEach(k => { const r = t.results[k];
      rows.push([t.team, t.title, r.name === 'Main' ? '' : r.name, t.members, E.VERDICT_INFO[r.verdict].label, r.recommendation, r.sowt, r.NCV, r.S, r.W, r.O, r.T]); }));
    rows.push([], ['Team', 'Option', 'Category', 'Factor', 'Mean', 'Spread']);
    teamList().forEach(t => Object.values(t.factors || {}).forEach(f => { const n = t.results[f.o].name; rows.push([t.team, n === 'Main' ? '' : n, E.CATEGORY_NAMES[f.c], f.t, f.avg, f.sd]); }));
    // numbers go in as they are; only text needs the formula guard
    const text = '\uFEFF' + rows.map(r => r.map(v => typeof v === 'number' ? v : csvCell(v)).join(',')).join('\r\n');
    save([text], 'text/csv;charset=utf-8', 'SOWhaT_class_' + T.cls.code + '.csv');
  }
  function xlsx() {
    const X = window.SOWXlsx;
    save([X.make(X.classSheets({ code: T.cls.code, meta: T.cls.meta, teams: teamList() }))], 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'SOWhaT_statistics_' + T.cls.code + '.xlsx');
  }
  function save(parts, type, name) {
    const url = URL.createObjectURL(new Blob(parts, { type }));
    const a = document.createElement('a'); a.href = url; a.download = name;
    document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 2000);
  }

  document.addEventListener('submit', e => { if (e.target.id === 'class-form') { e.preventDefault(); create(e.target); } });
  document.addEventListener('click', async e => {
    const t = e.target.closest('[data-teach]');
    if (!t || t.disabled) return;
    const keepOpts = () => document.querySelectorAll('[data-kopt]').forEach(i => { T.options[+i.dataset.kopt] = i.value; });
    switch (t.dataset.teach) {
      case 'mode': keepOpts(); T.mode = t.dataset.mode; render(); break;
      case 'opt-add': keepOpts(); T.options.push(''); render(); break;
      case 'open': { const c = saved().find(x => x.code === t.dataset.code); if (c) openClass(c.code, c.key).catch(fail); break; }
      case 'opt': T.opt = t.dataset.opt; render(); break;
      case 'csv': csv(); break;
      case 'xlsx': xlsx(); break;
      case 'copy-team': copy(teamLink(), 'Team link copied'); break;
      case 'copy-key': copy(privateLink(), 'Private link copied. Keep it to yourself: anyone with it can see and delete this class.'); break;
      case 'remove': {
        const id = t.dataset.code, tm = T.teams[id];
        if (tm && await confirmDialog({ title: `Remove ${tm.team} from the class?`, body: 'Their own session is not affected. If they are still working, they will reappear when they make progress.', confirm: 'Remove', danger: true })) Sync.removeTeam(T.cls.code, id).catch(fail);
        break;
      }
      case 'delete':
        if (await confirmDialog({ title: 'Delete this class?', body: 'The team list and statistics are erased. Each team keeps its own session. Download the spreadsheet first if you want a copy.', confirm: 'Delete class', danger: true })) {
          const code = T.cls.code;
          try { if (T.unsub) T.unsub(); T.unsub = null; await Sync.deleteClass(code, T.cls.meta.createdAt); lsSet(KEY, saved().filter(c => c.code !== code)); open(); toast('Class deleted'); } catch (err) { fail(err); }
        }
        break;
    }
  });

  return { view: v => v === 'class' && T.cls ? viewClass() : viewList(), open, openClass, close };
};
