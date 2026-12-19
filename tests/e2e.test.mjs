// End-to-end test: three people run a full SO-WhaT session in real browsers
// against the Firebase emulators. Run: npm run test:e2e  (needs Playwright + Chrome)
//
// Env: E2E_SHOTS=<dir> saves screenshots of every screen.
//      E2E_LIBS=<dir with node_modules> serves the Firebase SDK and jsPDF locally
//      instead of from the CDNs (for sandboxes without internet).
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

async function person(name, theme) {
  const ctx = await browser.newContext({ viewport: { width: 1360, height: 900 }, acceptDownloads: true, colorScheme: theme || 'light' });
  const page = await ctx.newPage();
  page.on('console', m => { if (m.type() === 'warning' || m.type() === 'error') console.log(`  [${name}] console: ${m.text()}`); });
  page.on('pageerror', e => { console.log(`  [${name}] page error: ${e.message}`); errors.push(e.message); });
  await page.route('**/firebase-config.js', r => r.fulfill({ contentType: 'application/javascript', body: TEST_CONFIG }));
  if (LIBS) {
    await page.route(/www\.gstatic\.com\/firebasejs\/[^/]+\/(firebase-[a-z]+\.js)/, r => {
      const f = r.request().url().match(/(firebase-[a-z]+\.js)$/)[1];
      r.fulfill({ contentType: 'application/javascript', body: readFileSync(path.join(LIBS, 'node_modules/firebase', f)) });
    });
    await page.route(/cdnjs\.cloudflare\.com\/.*jspdf/, r => r.fulfill({ contentType: 'application/javascript', body: readFileSync(path.join(LIBS, 'node_modules/jspdf/dist/jspdf.umd.min.js')) }));
    await page.route(/fonts\.(googleapis|gstatic)\.com/, r => r.fulfill({ contentType: 'text/css', body: '' }));
  }
  return { name, ctx, page };
}
const errors = [];
const shot = async (p, n) => { if (SHOTS) await p.page.screenshot({ path: path.join(SHOTS, n + '.png'), fullPage: true }); };
const phaseIs = (p, label) => p.page.waitForSelector(`.st.active >> text=${label}`, { timeout: 15000 });

const lead = await person('lead');
const amy = await person('amy', 'dark');
const bob = await person('bob');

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
  await bob.page.goto(BASE + '/');
  await bob.page.click('[data-tab=join]');
  await bob.page.fill('#j-code', code.toLowerCase());
  await bob.page.fill('#j-name', 'Bob Lee');
  await bob.page.click('#join-form button[type=submit]');
  await lead.page.waitForFunction(() => document.querySelectorAll('.members .member').length === 3);
  await amy.page.waitForSelector('.big-code');
  ok('two teammates join, one by invite link and one by code');
  await shot(lead, '02-lobby-lead');
  await shot(amy, '03-lobby-member-dark');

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
    const first = p.page.locator('.srow').first().locator('.seg button').first();
    await first.focus();
    for (const v of plan[p.name]) await p.page.keyboard.press(String(v));
    await p.page.waitForFunction(() => document.querySelectorAll('.srow.done').length === 8);
  }
  ok('everyone scores 8 items with the 0–3 keys');
  await shot(amy, '09-score-dark');
  // blind: a member's page holds only their own scores
  const amyRowsPressed = await amy.page.locator('.seg button[aria-pressed=true]').count();
  assert(amyRowsPressed === 8, 'Amy sees only her own 8 choices');
  await amy.page.click('[data-act=submit]');
  await bob.page.click('[data-act=submit]');
  await lead.page.click('[data-act=submit]');
  await lead.page.waitForFunction(() => /3 of 3 finished/.test(document.body.innerText));
  await shot(lead, '10-score-lead-all-in');
  await lead.page.click('[data-act=to-results]');
  for (const p of [lead, amy, bob]) await phaseIs(p, 'Results');
  ok('all three submit and the lead reveals results');

  // ---------------------------------------------------------------- results
  await amy.page.waitForSelector('.verdict');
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
  ok('PDF and CSV download');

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
  await phaseIs(amy, 'Results');
  const top = (await amy.page.textContent('.tbl tr.win td:nth-child(2)')).trim();
  assert(top === 'Phoenix', 'Phoenix ranks first, got ' + top);
  ok('comparative session ranks three options (Phoenix first)');
  await shot(amy, '15-results-comparative-dark');
  await amy.page.setViewportSize({ width: 390, height: 844 });
  await shot(amy, '16-results-mobile');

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
