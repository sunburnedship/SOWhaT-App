// Security rules tests against the Realtime Database emulator.
// Run: npm run test:rules   (needs Java and firebase-tools; see README)
import { initializeTestEnvironment, assertFails, assertSucceeds } from '@firebase/rules-unit-testing';
import { readFileSync } from 'node:fs';
import { ref, set, get, update, remove, serverTimestamp } from 'firebase/database';

const env = await initializeTestEnvironment({
  projectId: 'demo-sowhat',
  database: { rules: readFileSync(new URL('../database.rules.json', import.meta.url), 'utf8'), host: '127.0.0.1', port: 9000 }
});

const CODE = 'ABC234';
const S = p => `sessions/${CODE}${p ? '/' + p : ''}`;
const db = uid => (uid ? env.authenticatedContext(uid) : env.unauthenticatedContext()).database();
const lead = db('lead'), amy = db('amy'), bob = db('bob'), eve = db('eve'), anon = db(null);

const NOW = Date.now(), DAY = 86400000;
const meta = (over = {}) => Object.assign({
  title: 'Launch Mark II', question: 'Should we?', mode: 'binary',
  options: { main: { name: 'Main', order: 0 } },
  leadUid: 'lead', leadName: 'Dr K', phase: 'lobby', createdAt: NOW, updatedAt: NOW
}, over);
const item = (over = {}) => Object.assign({ optionId: 'main', category: 'S', text: 'Strong team', authorName: 'Amy', createdAt: 2 }, over);

let passed = 0, failed = 0;
async function test(name, fn) {
  try { await fn(); passed++; console.log('  ok  ' + name); }
  catch (e) { failed++; console.log('  FAIL ' + name + '\n       ' + (e && e.message)); }
}
const phase = p => assertSucceeds(update(ref(lead, S('meta')), { phase: p }));

await env.clearDatabase();

await test('signed-out users cannot read or write anything', async () => {
  await assertFails(get(ref(anon, S('meta'))));
  await assertFails(set(ref(anon, S('meta')), meta()));
});
await test('cannot create a session in someone else’s name', async () => {
  await assertFails(set(ref(eve, S('meta')), meta()));
});
await test('bad session codes are refused', async () => {
  await assertFails(set(ref(lead, 'sessions/abc/meta'), meta()));
  await assertFails(set(ref(lead, 'sessions/ABC10I/meta'), meta()));
});
await test('lead creates the session and joins it', async () => {
  await assertSucceeds(set(ref(lead, S('meta')), meta()));
  await assertSucceeds(set(ref(lead, S('members/lead')), { name: 'Dr K', joinedAt: 1 }));
});
await test('unknown fields and over-long titles are refused', async () => {
  await assertFails(update(ref(lead, S('meta')), { hacked: true }));
  await assertFails(update(ref(lead, S('meta')), { title: 'x'.repeat(121) }));
  await assertFails(update(ref(lead, S('meta')), { leadUid: 'eve' }));
});
await test('anyone signed in can read the session header (to join)', async () => {
  await assertSucceeds(get(ref(eve, S('meta'))));
});
await test('a non-member cannot read the roster', async () => {
  await assertFails(get(ref(eve, S('members'))));
});
await test('people can join as themselves only', async () => {
  await assertSucceeds(set(ref(amy, S('members/amy')), { name: 'Amy', joinedAt: 2 }));
  await assertSucceeds(set(ref(bob, S('members/bob')), { name: 'Bob', joinedAt: 3 }));
  await assertFails(set(ref(amy, S('members/zed')), { name: 'Zed', joinedAt: 2 }));
  await assertSucceeds(get(ref(amy, S('members'))));
});
await test('cannot write to a session that does not exist', async () => {
  await assertFails(set(ref(amy, 'sessions/ZZZ234/members/amy'), { name: 'Amy', joinedAt: 2 }));
});
await test('only the lead changes the phase', async () => {
  await assertFails(update(ref(amy, S('meta')), { phase: 'identify' }));
  await assertFails(update(ref(lead, S('meta')), { phase: 'party' }));
  await phase('identify');
});
await test('Identify: members add items under their own name only', async () => {
  await assertSucceeds(set(ref(amy, S('items/amy/i1')), item()));
  await assertSucceeds(set(ref(bob, S('items/bob/i2')), item({ category: 'T', text: 'Competitor', authorName: 'Bob' })));
  await assertFails(set(ref(amy, S('items/bob/i3')), item()));
  await assertFails(set(ref(eve, S('items/eve/i4')), item()));
});
await test('Identify: items are validated', async () => {
  await assertFails(set(ref(amy, S('items/amy/i5')), item({ category: 'X' })));
  await assertFails(set(ref(amy, S('items/amy/i5')), item({ text: '' })));
  await assertFails(set(ref(amy, S('items/amy/i5')), item({ text: 'x'.repeat(301) })));
  await assertFails(set(ref(amy, S('items/amy/i5')), item({ optionId: 'nope' })));
  await assertFails(set(ref(amy, S('items/amy/i5')), item({ extra: 1 })));
});
await test('Identify: lists are private, even from the lead', async () => {
  await assertSucceeds(get(ref(amy, S('items/amy'))));
  await assertFails(get(ref(amy, S('items/bob'))));
  await assertFails(get(ref(amy, S('items'))));
  await assertFails(get(ref(lead, S('items'))));
});
await test('Identify: the lead cannot edit other people’s items yet', async () => {
  await assertFails(update(ref(lead, S('items/amy/i1')), { text: 'edited' }));
});
await test('Consolidate: every member sees the combined list', async () => {
  await phase('consolidate');
  await assertSucceeds(get(ref(amy, S('items'))));
  await assertFails(get(ref(eve, S('items'))));
});
await test('Consolidate: only the lead edits, deletes and adds', async () => {
  await assertSucceeds(update(ref(lead, S('items/amy/i1')), { text: 'Strong, experienced team', editedAt: 5 }));
  await assertSucceeds(remove(ref(lead, S('items/bob/i2'))));
  await assertSucceeds(set(ref(lead, S('items/lead/i6')), item({ category: 'W', text: 'Thin budget', authorName: 'Dr K' })));
  await assertFails(set(ref(amy, S('items/amy/i7')), item()));
  await assertFails(update(ref(amy, S('items/amy/i1')), { text: 'mine' }));
});
await test('Score: members score their own sheet, 0 to 3 only', async () => {
  await phase('score');
  await assertSucceeds(set(ref(amy, S('scores/amy/i1')), 3));
  await assertSucceeds(set(ref(bob, S('scores/bob/i1')), 1));
  await assertFails(set(ref(amy, S('scores/bob/i1')), 0));
  await assertFails(set(ref(amy, S('scores/amy/i6')), 4));
  await assertFails(set(ref(amy, S('scores/amy/i6')), 1.5));
  await assertFails(set(ref(amy, S('scores/amy/i6')), '2'));
  await assertFails(set(ref(lead, S('items/lead/i8')), item()));
});
await test('Score: scoring is blind', async () => {
  await assertSucceeds(get(ref(amy, S('scores/amy'))));
  await assertFails(get(ref(amy, S('scores/bob'))));
  await assertFails(get(ref(lead, S('scores'))));
});
await test('Score: members report their own progress only', async () => {
  await assertSucceeds(update(ref(amy, S('members/amy')), { 'scored/main': 1, 'submitted/main': true }));
  await assertFails(update(ref(amy, S('members/bob')), { 'submitted/main': true }));
  await assertFails(update(ref(amy, S('members/amy')), { 'submitted/main': 'yes' }));
});
await test('Results: all scores readable by members, and locked', async () => {
  await phase('results');
  await assertSucceeds(get(ref(amy, S('scores'))));
  await assertFails(get(ref(eve, S('scores'))));
  await assertFails(set(ref(amy, S('scores/amy/i1')), 0));
});
await test('Results are final: scoring cannot be reopened, even by the lead', async () => {
  for (const p of ['score', 'consolidate', 'identify', 'lobby']) await assertFails(update(ref(lead, S('meta')), { phase: p }));
  await assertFails(remove(ref(lead, S('meta'))));
  await assertFails(remove(ref(lead, S('meta/phase'))));
  await assertSucceeds(update(ref(lead, S('meta')), { updatedAt: NOW + 1 }));
});
await test('the lead can remove a member; members cannot remove others', async () => {
  await assertFails(remove(ref(amy, S('members/bob'))));
  await assertSucceeds(remove(ref(lead, S('members/bob'))));
});
await test('presence: each person sets only their own flag', async () => {
  await assertSucceeds(set(ref(amy, S('presence/amy')), true));
  await assertFails(set(ref(amy, S('presence/lead')), true));
  await assertFails(set(ref(amy, S('presence/amy')), 'online'));
  await assertSucceeds(get(ref(amy, S('presence'))));
});
await test('only the lead can point the session at a follow-up analysis', async () => {
  const next = { code: 'XYZ789', title: 'Round two', at: 9 };
  await assertFails(update(ref(amy, S('meta')), { next }));
  await assertFails(update(ref(lead, S('meta')), { next: { ...next, code: 'bad' } }));
  await assertFails(update(ref(lead, S('meta')), { next: { ...next, code: CODE } }));
  await assertFails(update(ref(lead, S('meta')), { next: { ...next, extra: 1 } }));
  await assertSucceeds(update(ref(lead, S('meta')), { next }));
  const snap = await get(ref(amy, S('meta/next/code')));
  if (snap.val() !== 'XYZ789') throw new Error('member cannot read the follow-up code');
});
const admin = fn => env.withSecurityRulesDisabled(c => fn(c.database()));
await test('the lead can hand over to a member, not to an outsider', async () => {
  await assertFails(update(ref(lead, S('meta')), { leadUid: 'eve', leadName: 'Eve' }));
  await assertSucceeds(update(ref(lead, S('meta')), { leadUid: 'amy', leadName: 'Amy' }));
  await assertFails(update(ref(lead, S('meta')), { phase: 'results' }));
  await assertSucceeds(update(ref(amy, S('meta')), { leadUid: 'lead', leadName: 'Dr K' }));
});
await test('a member can take over only after the lead has been offline for a minute', async () => {
  await admin(d => update(ref(d, S()), { 'members/amy': { name: 'Amy', joinedAt: 2 }, 'presence/lead': true, 'left/lead': NOW - 120000 }));
  const take = (d, uid, name) => update(ref(d, S('meta')), { leadUid: uid, leadName: name });
  await assertFails(take(amy, 'amy', 'Amy'));                              // lead is online
  await admin(d => update(ref(d, S()), { 'presence/lead': null, 'left/lead': Date.now() - 5000 }));
  await assertFails(take(amy, 'amy', 'Amy'));                              // only just left
  await admin(d => set(ref(d, S('left/lead')), Date.now() - 120000));
  await assertFails(take(eve, 'eve', 'Eve'));                              // not a member
  await assertFails(take(amy, 'amy', 'Somebody'));                         // wrong name
  await assertFails(update(ref(amy, S('meta')), { leadUid: 'amy', leadName: 'Amy', phase: 'lobby' }));
  await assertSucceeds(take(amy, 'amy', 'Amy'));
  await assertSucceeds(take(amy, 'lead', 'Dr K'));                         // and hand it back
});
await test('last-seen times are server times and only your own', async () => {
  await assertSucceeds(set(ref(amy, S('left/amy')), serverTimestamp()));
  await assertFails(set(ref(amy, S('left/amy')), 5));
  await assertFails(set(ref(amy, S('left/lead')), serverTimestamp()));
});

const K = 'K'.repeat(24), C = 'CWS234', TS = 'TEM234';
const teach = db('teach');
const cmeta = (over = {}) => Object.assign({ name: 'Workshop', mode: 'binary', title: 'Launch?', question: '', createdAt: NOW }, over);
const mk = (d, uid, code, m, key = K) => update(ref(d), { ['classKeys/' + code]: key, ['classes/' + code + '/meta']: m, ['classes/' + code + '/owners/' + uid]: key });
await test('an instructor can create a class; its key stays secret', async () => {
  await assertSucceeds(mk(teach, 'teach', C, cmeta()));
  await assertFails(get(ref(teach, 'classKeys/' + C)));
  await assertFails(set(ref(eve, 'classKeys/' + C), 'x'.repeat(24)));
  await assertFails(set(ref(eve, `classes/${C}/owners/eve`), 'x'.repeat(24)));
  await assertFails(get(ref(eve, `classes/${C}/owners`)));
  await assertFails(set(ref(eve, `classes/${C}/meta`), cmeta({ name: 'Mine' })));
  await assertSucceeds(get(ref(eve, `classes/${C}/meta`)));
  await assertSucceeds(set(ref(db('teach2'), `classes/${C}/owners/teach2`), K)); // same key, second device
});
const team = (over = {}) => Object.assign({ team: 'Team 1', title: 'Launch?', phase: 'lobby', members: 1, done: 0, at: NOW }, over);
await test('only a class team’s lead can post to the class, and only the instructor can read it', async () => {
  await assertFails(set(ref(lead, `sessions/${TS}/meta`), meta({ class: { code: 'NQNE23', name: 'x', team: 'y' } })));
  await assertSucceeds(set(ref(lead, `sessions/${TS}/meta`), meta({ class: { code: C, name: 'Workshop', team: 'Team 1' } })));
  await assertSucceeds(set(ref(lead, `sessions/${TS}/members/lead`), { name: 'Dr K', joinedAt: NOW }));
  await assertSucceeds(update(ref(lead, `sessions/${TS}/meta`), { phase: 'identify' }));
  await assertSucceeds(set(ref(lead, `classes/${C}/teams/${TS}`), team()));
  await assertFails(set(ref(eve, `classes/${C}/teams/${TS}`), team()));
  await assertFails(set(ref(lead, `classes/${C}/teams/${CODE}`), team())); // session not in this class
  await assertFails(set(ref(lead, `classes/${C}/teams/${TS}`), team({ scores: { a: 1 } })));
  await assertFails(get(ref(lead, `classes/${C}/teams`)));
  await assertFails(get(ref(eve, `classes/${C}/teams`)));
  await assertSucceeds(get(ref(teach, `classes/${C}/teams`)));
});
await test('the instructor cannot read a team’s members, items or individual scores', async () => {
  await admin(d => update(ref(d, `sessions/${TS}`), { 'meta/phase': 'results', 'scores/lead/i1': 3 }));
  for (const p of ['members', 'items', 'scores', 'scores/lead']) await assertFails(get(ref(teach, `sessions/${TS}/${p}`)));
});
await test('person rows are accepted only from teams that were told, and only without names', async () => {
  const r = { name: 'Main', S: 2, W: 1, O: 2, T: 1, X: 0.3, Y: 0.3, sowt: 0.3, NCV: 0.3, recommendation: 0.3, verdict: 'yes-lean' };
  const post = people => set(ref(lead, `classes/${C}/teams/${TS}`), team({ phase: 'results', results: { o0: r }, people }));
  const row = { o0: { S: 2, W: 1, O: 2, T: 1, R: 0.3 } };
  await assertFails(post({ p0: row }));                                              // started before the notice
  await assertFails(update(ref(lead, `sessions/${TS}/meta/class`), { stats: true })); // cannot be switched on later
  await admin(d => set(ref(d, `sessions/${TS}/meta/class/stats`), true));
  await assertSucceeds(post({ p0: row, p19: row }));
  await assertFails(post({ p20: row }));
  await assertFails(post({ lead: row }));
  await assertFails(post({ p0: { o0: { ...row.o0, name: 'Amy' } } }));
  await assertFails(post({ p0: { o0: { ...row.o0, S: 4 } } }));
  await assertFails(post({ p0: { o5: row.o0 } }));
});
await test('only the instructor can delete a live class', async () => {
  const del = d => update(ref(d), { ['classes/' + C]: null, ['classKeys/' + C]: null });
  await assertFails(del(eve));
  await assertSucceeds(del(teach));
  await assertFails(set(ref(lead, `classes/${C}/teams/${TS}`), team()));
});
const today = Math.floor(NOW / DAY);
await test('the cleanup index accepts only the true creation day, and hides current codes', async () => {
  const E = 'expiry/sessions/';
  await assertSucceeds(set(ref(lead, E + 'days/d' + today), today));
  await assertFails(set(ref(eve, E + 'days/d' + (today - 100)), today));             // name and value must agree
  await assertSucceeds(set(ref(lead, E + `codes/d${today}/${TS}`), true));
  await assertSucceeds(set(ref(eve, E + 'days/d' + (today - 100)), today - 100));
  await assertFails(set(ref(eve, E + `codes/d${today - 100}/${TS}`), true));         // cannot age someone's session
  await assertFails(get(ref(eve, E + 'codes/d' + today)));
  await assertFails(get(ref(eve, E + 'codes')));
  await assertFails(remove(ref(eve, E + `codes/d${today}/${TS}`)));                  // still in use
  await assertFails(remove(ref(eve, E + 'days/d' + today)));
});
await test('after 90 days anyone can clear a session or class, and nobody new can open it', async () => {
  const OLD = 'QRD234', d0 = today - 92, age = d0 * DAY + 5;
  await admin(d => update(ref(d), {
    ['sessions/' + OLD]: { meta: meta({ createdAt: age }), members: { lead: { name: 'Dr K', joinedAt: age } } },
    ['classes/' + OLD]: { meta: cmeta({ createdAt: age }), owners: { teach: K } }, ['classKeys/' + OLD]: K,
    [`expiry/sessions/days/d${d0}`]: d0, [`expiry/sessions/codes/d${d0}/${OLD}`]: true,
    [`expiry/classes/days/d${d0}`]: d0, [`expiry/classes/codes/d${d0}/${OLD}`]: true
  }));
  await assertFails(get(ref(eve, `sessions/${OLD}/meta`)));
  await assertFails(get(ref(eve, `classes/${OLD}/meta`)));
  await assertFails(set(ref(eve, `sessions/${OLD}/members/eve`), { name: 'Eve', joinedAt: NOW }));
  await assertSucceeds(get(ref(lead, `sessions/${OLD}/meta`)));
  await assertSucceeds(get(ref(eve, `expiry/sessions/codes/d${d0}`)));
  await assertFails(remove(ref(eve, `expiry/sessions/codes/d${d0}/${OLD}`)));          // must delete the data too
  await assertSucceeds(update(ref(eve), { ['sessions/' + OLD]: null, [`expiry/sessions/codes/d${d0}/${OLD}`]: null }));
  await assertSucceeds(update(ref(eve), { ['classes/' + OLD]: null, ['classKeys/' + OLD]: null, [`expiry/classes/codes/d${d0}/${OLD}`]: null }));
  await assertSucceeds(remove(ref(eve, `expiry/sessions/days/d${d0}`)));
  await assertFails(remove(ref(eve, 'sessions/' + TS)));                               // a current one is safe
});
await test('only the lead can delete the session', async () => {
  await assertFails(remove(ref(amy, S())));
  await assertSucceeds(remove(ref(lead, S())));
  const snap = await get(ref(lead, S('meta')));
  if (snap.exists()) throw new Error('session still there');
});
await test('nothing outside sessions/ is readable or writable', async () => {
  await assertFails(get(ref(lead, '/')));
  await assertFails(set(ref(lead, 'other/x'), 1));
});

await env.cleanup();
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
