// End-to-end test: three people run a full SO-WhaT session in real browsers
// against the Firebase emulators. Run: npm run test:e2e  (needs Playwright + Chrome)
//
// Env: E2E_SHOTS=<dir> saves screenshots of every screen.
//      E2E_LIBS=<dir with node_modules> serves the Firebase SDK locally
//      instead of from the CDN (for sandboxes without internet). If jsqr and
//      pngjs are installed there too, the QR code is decoded from the screen.
import { createRequire } from 'node:module';
import { readFileSync, mkdirSync, existsSync } from 'node:fs';
import path from 'node:path';

const require = createRequire(import.meta.url);
let chromium;
try { ({ chromium } = require('playwright')); } catch { ({ chromium } = require(process.env.PLAYWRIGHT_PATH || '/opt/node-tools/node_modules/playwright')); }
const E = require('../public/engine.js');

const BASE = process.env.E2E_BASE || 'http://127.0.0.1:5000';
const SHOTS = process.env.E2E_SHOTS;
const LIBS = process.env.E2E_LIBS;
if (SHOTS) mkdirSync(SHOTS, { recursive: true });

const TEST_CONFIG = `window.SOW_FIREBASE = { apiKey: 'demo-key', authDomain: 'demo-sowhat.firebaseapp.com',
  databaseURL: 'http://127.0.0.1:9000/?ns=demo-sowhat-default-rtdb', projectId: 'demo-sowhat', appId: '1:1:web:1' };
  window.SOW_EMULATOR = { host: '127.0.0.1', auth: 9099, database: 9000 };
  ${LIBS ? `window.SOW_FIREBASE_SDK_VERSION = '${JSON.parse(readFileSync(path.join(LIBS, 'node_modules/firebase/package.json'), 'utf8')).version}';` : ''}`;

const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || (existsSync('/usr/bin/google-chrome') ? '/usr/bin/google-chrome' : undefined) });
let passed = 0;
const ok = m => { passed++; console.log('  ok  ' + m); };
function assert(c, m) { if (!c) throw new Error('Assertion failed: ' + m); }

const PHONE = { viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true,
  userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1' };
async function person(name, theme, device) {
  const ctx = await browser.newContext(Object.assign({ viewport: { width: 1360, height: 900 }, acceptDownloads: true, colorScheme: theme || 'light' }, device || {}));
  const page = await ctx.newPage();
  page.on('console', m => { if (m.type() === 'warning' || m.type() === 'error') console.log(`  [${name}] console: ${m.text()}`); });
  page.on('pageerror', e => { console.log(`  [${name}] page error: ${e.message}`); errors.push(e.message); });
  await page.route('**/firebase-config.js', r => r.fulfill({ contentType: 'application/javascript', body: TEST_CONFIG }));
  if (LIBS) {
    await page.route(/www\.gstatic\.com\/firebasejs\/[^/]+\/(firebase-[a-z]+\.js)/, r => {
      const f = r.request().url().match(/(firebase-[a-z]+\.js)$/)[1];
      r.fulfill({ contentType: 'application/javascript', body: readFileSync(path.join(LIBS, 'node_modules/firebase', f)) });
    });
    await page.route(/fonts\.(googleapis|gstatic)\.com/, r => r.fulfill({ contentType: 'text/css', body: '' }));
  }
  return { name, ctx, page };
}
const errors = [];
const shot = async (p, n) => { if (SHOTS) await p.page.screenshot({ path: path.join(SHOTS, n + '.png'), fullPage: true }); };
const phaseIs = (p, label) => p.page.waitForSelector(`.st.active >> text=${label}`, { timeout: 15000 });

const lead = await person('lead');
const amy = await person('amy', 'dark');
const bob = await person('bob', 'light', PHONE); // Bob is on a phone

// Read a QR code off the screen the way a phone camera would (needs jsqr + pngjs).
async function scanQr(p, selector) {
  let jsQR, PNG;
  try { const r = createRequire(path.join(LIBS || process.cwd(), 'node_modules', 'x.js')); jsQR = r('jsqr'); ({ PNG } = r('pngjs')); }
  catch { return null; }
  // the page re-renders as people join, so take the picture by position
  let buf;
  for (let i = 0; i < 5 && !buf; i++) {
    const box = await p.page.locator(selector).boundingBox();
    try { buf = await p.page.screenshot({ clip: box }); } catch { await p.page.waitForTimeout(200); }
  }
  const png = PNG.sync.read(buf);
  const hit = jsQR(new Uint8ClampedArray(png.data), png.width, png.height);
  return hit ? hit.data : '';
}

try {
  // ---------------------------------------------------------------- create
  await lead.page.goto(BASE + '/');
  await lead.page.waitForSelector('#create-form');
  await shot(lead, '01-home');
  await lead.page.fill('#c-title', 'Launch the Mark II in Q3');
  await lead.page.fill('#c-q', 'Should we launch the Mark II prototype in Q3?');
  await lead.page.fill('#c-name', 'Dr K');
  await lead.page.click('#create-form button[type=submit]');
  await lead.page.waitForSelector('.big-code');
  const code = (await lead.page.textContent('.big-code')).trim();
  assert(/^[A-HJKMNP-Z2-9]{6}$/.test(code), 'code format ' + code);
  ok('lead creates a session (' + code + ')');

  // ---------------------------------------------------------------- join
  await amy.page.goto(BASE + '/#join=' + code);
  await amy.page.waitForSelector('#j-name');
  assert((await amy.page.inputValue('#j-code')) === code, 'invite link fills the code');
  await amy.page.fill('#j-name', 'Amy Ortiz');
  await amy.page.click('#join-form button[type=submit]');
  // Bob scans the QR code on the lead's screen with his phone
  const scanned = await scanQr(lead, '.qr-box svg.qr');
  if (scanned !== null) {
    assert(scanned === BASE + '/#join=' + code, 'QR code opens the invite link, got ' + scanned);
    await bob.page.goto(scanned);
    await bob.page.waitForSelector('#j-name');
    assert((await bob.page.inputValue('#j-code')) === code, 'QR link fills the code on the phone');
    // invited on a phone: the join form comes first, above the fold
    const top = await bob.page.locator('#join-form').boundingBox();
    assert(top && top.y < 400, 'join form is near the top on a phone, y=' + (top && top.y));
    await shot(bob, '01b-phone-invited');
  } else {
    console.log('  (jsqr/pngjs not installed: skipping the QR decode, joining by code)');
    await bob.page.goto(BASE + '/');
    await bob.page.tap('[data-tab=join]');
    await bob.page.fill('#j-code', code.toLowerCase());
  }
  await bob.page.fill('#j-name', 'Bob Lee');
  await bob.page.tap('#join-form button[type=submit]');
  await lead.page.waitForFunction(() => document.querySelectorAll('.members .member').length === 3);
  await amy.page.waitForSelector('.big-code');
  await bob.page.waitForSelector('.big-code');
  ok(scanned !== null ? 'two teammates join, one by invite link and one by scanning the QR code on a phone' : 'two teammates join, one by invite link and one by code');

  // the code chip opens a full-size invite with the same QR code, in any phase
  await lead.page.click('.topbar [data-act=invite]');
  await lead.page.waitForSelector('.invite-modal .qr');
  if (scanned !== null) assert((await scanQr(lead, '.qr-frame')) === BASE + '/#join=' + code, 'large QR scans too');
  await lead.page.waitForTimeout(300); // let the dialog finish animating in
  await shot(lead, '02b-invite-dialog');
  await lead.page.keyboard.press('Escape');
  await lead.page.waitForSelector('.invite-modal', { state: 'detached' });
  ok('the large invite QR opens from the code chip and closes with Escape');
  // the lobby fits a phone screen without sideways scrolling
  const overflow = await bob.page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  assert(overflow <= 0, 'no horizontal scroll on a phone, overflow ' + overflow);
  await shot(lead, '02-lobby-lead');
  await shot(amy, '03-lobby-member-dark');
  await shot(bob, '03b-phone-lobby');

  // ---------------------------------------------------------------- identify
  await lead.page.click('[data-act=start]');
  for (const p of [lead, amy, bob]) await phaseIs(p, 'Identify');
  ok('everyone moves to Identify together');

  const add = async (p, cat, text) => { await p.page.fill(`[data-add=${cat}]`, text); await p.page.press(`[data-add=${cat}]`, 'Enter'); await p.page.waitForSelector(`.quad.${cat} .it >> text=${text}`); };
  await add(amy, 'S', 'Experienced engineering team');
  await add(amy, 'W', 'Thin marketing budget');
  await add(amy, 'O', 'Competitor delayed their launch');
  await add(amy, 'T', 'Supply chain risk on sensors');
  await add(bob, 'S', 'Experienced engineering team!');
  await add(bob, 'O', 'New distribution partner');
  await add(bob, 'T', 'Regulatory review could slip');
  await add(lead, 'W', 'Prototype not yet certified');
  await add(lead, 'S', 'Strong pilot customer feedback');
  // inline edit
  await amy.page.hover('.quad.W .it');
  await amy.page.click('.quad.W .it [data-act=edit]');
  await amy.page.fill('[data-edit]', 'Thin marketing budget for launch');
  await amy.page.press('[data-edit]', 'Enter');
  await amy.page.waitForSelector('.quad.W .it >> text=Thin marketing budget for launch');
  ok('items are added with Enter and edited inline');

  const bobSees = await bob.page.locator('.it .tx').allTextContents();
  assert(!bobSees.some(t => t.includes('Competitor')), 'Bob cannot see Amy’s items');
  ok('lists stay private during Identify');
  await shot(amy, '04-identify-dark');

  await amy.page.click('[data-act=identify-done]');
  await bob.page.click('[data-act=identify-done]');
  await lead.page.waitForFunction(() => /2 of 3 finished/.test(document.body.innerText));
  await shot(lead, '05-identify-lead');
  // lead advances before finishing: confirm dialog lists who is missing
  await lead.page.click('[data-act=to-consolidate]');
  await lead.page.waitForSelector('.modal >> text=Dr K');
  await shot(lead, '06-confirm-dialog');
  await lead.page.click('.modal [data-r="1"]');
  for (const p of [lead, amy, bob]) await phaseIs(p, 'Consolidate');
  ok('lead moves on with a confirm dialog naming who is not done');

  // ---------------------------------------------------------------- consolidate
  await amy.page.waitForFunction(() => document.querySelectorAll('.it').length === 9);
  assert(await amy.page.locator('[data-act=edit]').count() === 0, 'members cannot edit in Consolidate');
  const dup = lead.page.locator('.quad.S .it', { hasText: 'Experienced engineering team!' });
  await dup.hover();
  await dup.locator('[data-act=del]').click();
  await lead.page.waitForSelector('.toast >> text=Undo');
  await amy.page.waitForFunction(() => document.querySelectorAll('.it').length === 8);
  await lead.page.click('.toast >> text=Undo');
  await amy.page.waitForFunction(() => document.querySelectorAll('.it').length === 9);
  const dup2 = lead.page.locator('.quad.S .it', { hasText: 'Experienced engineering team!' });
  await dup2.hover();
  await dup2.locator('[data-act=del]').click();
  await amy.page.waitForFunction(() => document.querySelectorAll('.it').length === 8);
  ok('lead deletes a duplicate, undo restores it, everyone sees the change live');
  await shot(lead, '07-consolidate-lead');
  await shot(bob, '08-consolidate-member');

  await lead.page.click('[data-act=to-score]');
  await lead.page.click('.modal [data-r="1"]');
  for (const p of [lead, amy, bob]) await phaseIs(p, 'Score');
  ok('lead locks the list and opens scoring');

  // ---------------------------------------------------------------- score
  // Scores per person in on-screen order (S..., W..., O..., T...)
  const plan = { lead: [3, 2, 2, 1, 3, 2, 1, 1], amy: [2, 3, 3, 2, 2, 3, 2, 2], bob: [3, 3, 1, 2, 3, 1, 2, 3] };
  for (const p of [lead, amy, bob]) {
    await p.page.waitForFunction(() => document.querySelectorAll('.srow').length === 8);
    if (p === bob) { // on the phone: tap each score
      for (const [i, v] of plan.bob.entries()) await p.page.locator('.srow').nth(i).locator('.seg button').nth(v).tap();
    } else {
      const first = p.page.locator('.srow').first().locator('.seg button').first();
      await first.focus();
      for (const v of plan[p.name]) await p.page.keyboard.press(String(v));
    }
    await p.page.waitForFunction(() => document.querySelectorAll('.srow.done').length === 8);
  }
  ok('everyone scores 8 items, with the 0–3 keys on a computer and by tapping on a phone');
  await shot(bob, '09b-phone-score');
  await shot(amy, '09-score-dark');
  // blind: a member's page holds only their own scores
  const amyRowsPressed = await amy.page.locator('.seg button[aria-pressed=true]').count();
  assert(amyRowsPressed === 8, 'Amy sees only her own 8 choices');
  await amy.page.click('[data-act=submit]');
  await bob.page.click('[data-act=submit]');
  await lead.page.click('[data-act=submit]');
  await lead.page.waitForFunction(() => /3 of 3 finished/.test(document.body.innerText));
  await shot(lead, '10-score-lead-all-in');
  // record every recommendation Amy's page ever shows: it must go straight to the team's result
  await amy.page.evaluate(() => { window.__seen = []; new MutationObserver(() => { const v = document.querySelector('.kpis .kpi .val'); const t = v && v.textContent.trim(); if (t && window.__seen.at(-1) !== t) window.__seen.push(t); }).observe(document.querySelector('#app'), { childList: true, subtree: true }); });
  await lead.page.click('[data-act=to-results]');
  await lead.page.waitForSelector('.modal >> text=Everyone has submitted');
  await lead.page.waitForTimeout(300);
  await shot(lead, '10b-reveal-dialog');
  await lead.page.click('.modal [data-r="1"]');
  for (const p of [lead, amy, bob]) await phaseIs(p, 'Results');
  ok('all three submit and the lead reveals results');

  // ---------------------------------------------------------------- results
  await amy.page.waitForSelector('.verdict');
  await lead.page.waitForSelector('.verdict');
  assert(!/reopen|change my scores/i.test(await lead.page.innerText('body')), 'no way to change scores after results');
  await shot(lead, '11b-results-lead');
  // Expected numbers from the engine, using the same scores
  const rows = await lead.page.evaluate(() => [...document.querySelectorAll('.tbl tbody tr')].length);
  assert(rows === 8, 'factor table has 8 rows');
  const cats = ['S', 'S', 'W', 'W', 'O', 'O', 'T', 'T'];
  const items = cats.map((c, i) => ({ id: 'i' + i, optionId: 'main', category: c }));
  const scores = [];
  for (const who of Object.keys(plan)) plan[who].forEach((v, i) => scores.push({ itemId: 'i' + i, uid: who, score: v }));
  const want = E.calculate(items, scores, 'main');
  const shown = (await amy.page.textContent('.kpis .kpi .val')).trim();
  assert(shown === E.signed(want.recommendation), `recommendation shown ${shown}, expected ${E.signed(want.recommendation)}`);
  const seen = await amy.page.evaluate(() => window.__seen);
  assert(seen.length === 1 && seen[0] === shown, 'no result from partial scores is shown first, saw ' + seen.join(', '));
  ok(`results match the engine (${shown}, ${E.VERDICT_INFO[want.verdict].label}, Q${want.subQuadrant})`);
  await shot(lead, '11-results-light');
  await shot(amy, '12-results-dark');

  const [csvDl] = await Promise.all([lead.page.waitForEvent('download'), lead.page.click('[data-act=csv]')]);
  const csvText = readFileSync(await csvDl.path(), 'utf8');
  assert(csvText.includes('Supply chain risk on sensors') && csvText.includes('Amy Ortiz'), 'CSV has items and names');
  const [pdfDl] = await Promise.all([lead.page.waitForEvent('download'), lead.page.click('[data-act=pdf]')]);
  const pdfBuf = readFileSync(await pdfDl.path());
  assert(pdfBuf.slice(0, 4).toString() === '%PDF' && pdfBuf.length > 20000, 'PDF generated');
  if (SHOTS) { const fs = await import('node:fs'); fs.copyFileSync(await pdfDl.path(), path.join(SHOTS, 'report.pdf')); fs.copyFileSync(await csvDl.path(), path.join(SHOTS, 'export.csv')); }
  const [pptDl] = await Promise.all([lead.page.waitForEvent('download', { timeout: 30000 }), lead.page.click('[data-act=pptx]')]);
  const pptBuf = readFileSync(await pptDl.path());
  const slides = new Set((pptBuf.toString('latin1').match(/ppt\/slides\/slide\d+\.xml/g) || []));
  assert(pptBuf.slice(0, 2).toString() === 'PK' && slides.size >= 5, 'PowerPoint deck with at least 5 slides, got ' + slides.size);
  assert(pptDl.suggestedFilename().endsWith('.pptx'), 'pptx file name');
  if (SHOTS) (await import('node:fs')).copyFileSync(await pptDl.path(), path.join(SHOTS, 'report.pptx'));
  ok(`PDF, PowerPoint (${slides.size} slides) and CSV download`);

  // ---------------------------------------------------------------- reload resumes
  await bob.page.reload();
  await phaseIs(bob, 'Results');
  ok('a reload drops you back into your session');

  // ---------------------------------------------------------------- delete
  await lead.page.click('[data-act=delete-session]');
  await lead.page.click('.modal [data-r="1"]');
  await amy.page.waitForSelector('text=This session has ended');
  await lead.page.waitForSelector('#create-form');
  ok('lead deletes the session and teammates are told');
  await shot(amy, '13-ended-dark');

  // ---------------------------------------------------------------- comparative
  await lead.page.click('[data-mode=comparative]');
  await lead.page.fill('#c-title', 'Pick a launch market');
  await lead.page.fill('[data-opt="0"]', 'Phoenix');
  await lead.page.fill('[data-opt="1"]', 'Denver');
  await lead.page.click('[data-act=opt-add]');
  await lead.page.fill('[data-opt="2"]', 'Austin');
  await shot(lead, '14-create-comparative');
  await lead.page.click('#create-form button[type=submit]');
  await lead.page.waitForSelector('.big-code');
  const code2 = (await lead.page.textContent('.big-code')).trim();
  await amy.page.goto(BASE + '/#join=' + code2);
  await amy.page.waitForFunction(c => { const i = document.querySelector('#j-code'); return i && i.value === c; }, code2);
  await amy.page.click('#join-form button[type=submit]');
  await amy.page.waitForSelector('.big-code');
  await lead.page.waitForFunction(() => document.querySelectorAll('.members .member').length === 2);
  await lead.page.click('[data-act=start]');
  for (const p of [lead, amy]) await phaseIs(p, 'Identify');
  const markets = ['Phoenix', 'Denver', 'Austin'];
  for (const m of markets) {
    await amy.page.click(`.opt-tab >> text=${m}`);
    await amy.page.waitForSelector(`.opt-tab[aria-selected=true] >> text=${m}`);
    for (const c of ['S', 'W', 'O', 'T']) await add(amy, c, `${m} ${c}`);
  }
  await lead.page.click('[data-act=to-consolidate]');
  await lead.page.click('.modal [data-r="1"]');
  await phaseIs(lead, 'Consolidate');
  await lead.page.click('[data-act=to-score]');
  await lead.page.click('.modal [data-r="1"]');
  // many options must not widen the page on a phone
  await phaseIs(amy, 'Score');
  await amy.page.setViewportSize({ width: 360, height: 800 });
  const wide = await amy.page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  assert(wide <= 0, 'comparing options fits a phone, overflow ' + wide);
  await amy.page.setViewportSize({ width: 1360, height: 900 });
  const mplan = { Phoenix: [3, 1, 3, 1], Denver: [1, 3, 1, 3], Austin: [2, 2, 2, 2] };
  for (const p of [lead, amy]) {
    await phaseIs(p, 'Score');
    for (const m of markets) {
      await p.page.click(`.opt-tab >> text=${m}`);
      await p.page.waitForSelector(`.opt-tab[aria-selected=true] >> text=${m}`);
      await p.page.waitForFunction(() => document.querySelectorAll('.srow').length === 4);
      await p.page.locator('.srow').first().locator('.seg button').first().focus();
      for (const v of mplan[m]) await p.page.keyboard.press(String(v));
      await p.page.click('[data-act=submit]');
      // the app marks the option done and moves to the next unsubmitted one
      await p.page.waitForSelector(`.opt-tab:has-text("${m}") .mini.ok`);
      await p.page.waitForTimeout(300);
    }
  }
  await lead.page.click('[data-act=to-results]');
  await lead.page.click('.modal [data-r="1"]');
  await phaseIs(amy, 'Results');
  const top = (await amy.page.textContent('.tbl tr.win td:nth-child(2)')).trim();
  assert(top === 'Phoenix', 'Phoenix ranks first, got ' + top);
  ok('comparative session ranks three options (Phoenix first)');
  await shot(amy, '15-results-comparative-dark');
  await amy.page.setViewportSize({ width: 390, height: 844 });
  await shot(amy, '16-results-mobile');

  // ---------------------------------------------------------------- run another analysis with the same team
  await lead.page.click('[data-act=rerun]');
  await lead.page.waitForSelector('.follow-note');
  await lead.page.fill('#c-title', 'Launch the Mark II in Q4 instead');
  await lead.page.click('#create-form button[type=submit]');
  await lead.page.waitForFunction(c => { const b = document.querySelector('.big-code'); return b && b.textContent.trim() !== c; }, code2);
  const code3 = (await lead.page.textContent('.big-code')).trim();
  await amy.page.waitForSelector('.next-card >> text=' + code3);
  await shot(amy, '12b-next-analysis-dark');
  await amy.page.click('[data-act=follow-next]');
  await lead.page.waitForFunction(() => document.querySelectorAll('.members .member').length === 2);
  assert((await amy.page.textContent('.big-code')).trim() === code3, 'Amy is in the new session');
  ok('lead starts a new analysis and the teammate joins it with one tap');


  // ---------------------------------------------------------------- instructor view
  const admin = async (method, p, body) => { // the emulator's owner token bypasses the rules
    const r = await fetch(`http://127.0.0.1:9000/${p}.json?ns=demo-sowhat-default-rtdb`, { method, headers: { Authorization: 'Bearer owner' }, body: body === undefined ? undefined : JSON.stringify(body) });
    return r.json();
  };
  const prof = await person('prof');
  await prof.page.goto(BASE + '/');
  await prof.page.click('[data-act=teach]');
  await prof.page.waitForSelector('#class-form');
  await shot(prof, '20-instructor-create');
  await prof.page.fill('#k-name', 'Innovation workshop');
  await prof.page.fill('#k-title', 'Launch the Mark II in Q3');
  await prof.page.click('#class-form button[type=submit]');
  await prof.page.waitForSelector('.big-code');
  const link = (await prof.page.textContent('.invite .link')).trim();
  assert(/#class=[A-Z0-9]{6}$/.test(link), 'team link ' + link);

  // two teams run at once; each has a lead and one teammate
  const run = async (a, b, team, votes) => {
    await a.page.goto(link);
    await a.page.waitForSelector('#c-team');
    await shot(a, '21-class-start-' + a.name);
    await a.page.fill('#c-team', team);
    await a.page.fill('#c-name', a.name);
    await a.page.click('#create-form button[type=submit]');
    await a.page.waitForSelector('.class-line');
    const sc = (await a.page.textContent('.big-code')).trim();
    await b.page.goto(BASE + '/#join=' + sc);
    await b.page.waitForFunction(c => { const i = document.querySelector('#j-code'); return i && i.value === c; }, sc);
    await b.page.fill('#j-name', b.name);
    await b.page.click('#join-form button[type=submit]');
    await b.page.waitForSelector('.class-line');
    await a.page.waitForFunction(() => document.querySelectorAll('.members .member').length === 2);
    await a.page.click('[data-act=start]');
    for (const p of [a, b]) await phaseIs(p, 'Identify');
    for (const c of ['S', 'W', 'O', 'T']) await add(b, c, `${team} ${c}`);
    return { sc, votes };
  };
  const score = async (p, votes) => {
    await phaseIs(p, 'Score');
    await p.page.waitForFunction(() => document.querySelectorAll('.srow').length === 4);
    for (const [i, v] of votes.entries()) await p.page.locator('.srow').nth(i).locator('.seg button').nth(v).click();
    await p.page.click('[data-act=submit]');
  };
  const fresh = async (n, dev) => person(n, 'light', dev);
  const [l1, m1, l2, m2] = [await fresh('Lena'), await fresh('Max', PHONE), await fresh('Omar'), await fresh('Tia')];
  const t1 = await run(l1, m1, 'Team 1'), t2 = await run(l2, m2, 'Team 2');
  await prof.page.waitForFunction(() => document.querySelectorAll('.members .member').length === 2);
  await prof.page.waitForSelector('text=2 people · Identify');
  ok('two teams start from the class link and the instructor sees their progress');

  // ---- lead handoff: Lena passes the lead to Max, who runs the rest from a phone
  await l1.page.click('.topbar [data-act=team]');
  await l1.page.waitForTimeout(300);
  await shot(l1, '22-team-dialog');
  await l1.page.click('.modal [data-act=make-lead]');
  await l1.page.click('.modal [data-r="1"]');
  await m1.page.waitForSelector('[data-act=to-consolidate]');
  await l1.page.waitForFunction(() => !document.querySelector('[data-act=to-consolidate]'));
  ok('the lead hands over to a teammate, who gets the lead controls');

  // ---- takeover: Omar's laptop dies. Tia is offered the lead only after a minute.
  const uid2 = (await admin('GET', `sessions/${t2.sc}/meta`)).leadUid;
  await l2.ctx.close();
  await m2.page.waitForTimeout(6000);
  assert(await m2.page.locator('[data-act=take-lead]').count() === 0, 'no takeover right away');
  await admin('PUT', `sessions/${t2.sc}/left/${uid2}`, Date.now() - 70000); // skip the wait
  await m2.page.waitForSelector('.banner [data-act=take-lead]', { timeout: 15000 });
  await shot(m2, '23-takeover');
  await m2.page.click('.banner [data-act=take-lead]');
  await m2.page.click('.modal [data-r="1"]');
  await m2.page.waitForSelector('[data-act=to-consolidate]');
  ok('a teammate can take over once the lead has been offline for a minute');

  // ---- both teams finish; the statistics appear
  for (const [boss, others, votes] of [[m1, [l1], [3, 1, 3, 1]], [m2, [], [1, 3, 1, 2]]]) {
    await boss.page.click('[data-act=to-consolidate]');
    await boss.page.click('.modal [data-r="1"]');
    await phaseIs(boss, 'Consolidate');
    await boss.page.click('[data-act=to-score]');
    await boss.page.click('.modal [data-r="1"]');
    for (const p of [boss, ...others]) await score(p, votes);
    assert(await prof.page.locator('.tbl').count() === (boss === m1 ? 0 : 2), 'no results shown before the reveal');
    await boss.page.waitForTimeout(500);
    await boss.page.click('[data-act=to-results]');
    await boss.page.click('.modal [data-r="1"]');
    await phaseIs(boss, 'Results');
    await prof.page.waitForSelector('.tbl >> text=' + (boss === m1 ? 'Team 1' : 'Team 2'));
  }
  const avg = (await prof.page.locator('.kpis .val').nth(1).textContent()).trim();
  const er = v => E.calculate(['S', 'W', 'O', 'T'].map((c, i) => ({ id: 'i' + i, optionId: 'main', category: c })), v.map((s, i) => ({ itemId: 'i' + i, uid: 'u', score: s })), 'main').recommendation;
  const wantAvg = E.signed((er([3, 1, 3, 1]) + er([1, 3, 1, 2])) / 2, 2);
  assert(avg === wantAvg, `class average ${avg}, expected ${wantAvg}`);
  const [kDl] = await Promise.all([prof.page.waitForEvent('download'), prof.page.click('[data-teach=csv]')]);
  assert(readFileSync(await kDl.path(), 'utf8').includes('Team 2'), 'class CSV');
  const [xDl] = await Promise.all([prof.page.waitForEvent('download'), prof.page.click('[data-teach=xlsx]')]);
  const xText = readFileSync(await xDl.path()).toString('utf8');
  assert(xDl.suggestedFilename().endsWith('.xlsx') && xText.startsWith('PK') && /Strengths SE/.test(xText) && />P003</.test(xText) && !/>P004</.test(xText), 'statistics spreadsheet has the 3 people who scored');
  assert(!/Lena|Max|Tia|Omar/.test(xText), 'no member names in the spreadsheet');
  const posted = JSON.stringify(await admin('GET', 'classes'));
  assert(!/Lena|Max|Tia|Omar/.test(posted), 'no member names reach the class');
  await shot(prof, '24-instructor-stats');
  await prof.page.setViewportSize({ width: 390, height: 844 });
  assert(await prof.page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth) <= 0, 'instructor view fits a phone');
  const gd = await prof.page.locator('.guide .txt').boundingBox();
  assert(gd.height < 160, 'no empty gap in the phone header, height ' + gd.height);
  await shot(prof, '25-instructor-phone');
  ok(`instructor sees statistics across teams (average ${avg}) and no names or individual scores`);

  // ---- the private link opens the class on another device; a wrong key does not
  const [cCode, { key: cKey }] = await prof.page.evaluate(() => { const c = JSON.parse(localStorage.getItem('sowhat:classes'))[0]; return [c.code, c]; });
  const prof2 = await person('prof2');
  await prof2.page.goto(`${BASE}/#teach=${cCode}.${'X'.repeat(24)}`);
  await prof2.page.waitForSelector('text=That instructor link is not valid');
  await prof2.page.goto(`${BASE}/#teach=${cCode}.${cKey}`);
  await prof2.page.waitForSelector('.tbl >> text=Team 1');
  ok('the private link works on a second device and a wrong key is refused');

  // ---- 90-day cleanup
  const d0 = Math.floor(Date.now() / 864e5) - 95, old = d0 * 864e5 + 1000;
  await admin('PUT', 'sessions/ZZZ999', { meta: { title: 'Old', question: '', mode: 'binary', options: { main: { name: 'Main', order: 0 } }, leadUid: 'x', leadName: 'X', phase: 'results', createdAt: old, updatedAt: old } });
  await admin('PATCH', 'expiry/sessions', { ['days/d' + d0]: d0, ['codes/d' + d0 + '/ZZZ999']: true });
  await prof2.page.evaluate(() => window.SOWSync.sweep());
  assert(await admin('GET', 'sessions/ZZZ999') === null, 'expired session erased');
  assert(await admin('GET', 'expiry/sessions/days/d' + d0) === null, 'index entry erased');
  assert(await admin('GET', `sessions/${t1.sc}/meta/phase`) === 'results', 'current session kept');
  assert(await admin('GET', `expiry/sessions/codes/d${Math.floor(Date.now() / 864e5)}/${t1.sc}`) === true, 'current session is indexed for later');
  ok('a visit erases sessions older than 90 days and leaves current ones alone');

  assert(errors.length === 0, 'no page errors: ' + errors.join('; '));
  ok('no JavaScript errors in any browser');
} catch (e) {
  console.log('  FAIL ' + e.message + '\n' + (e.stack || '').split('\n').find(l => l.includes('e2e.test')));
  for (const p of [lead, amy, bob]) { try { await p.page.screenshot({ path: `/tmp/fail-${p.name}.png`, fullPage: true }); } catch {} }
  await browser.close();
  process.exit(1);
}
await browser.close();
console.log(`\n${passed} end-to-end checks passed`);
