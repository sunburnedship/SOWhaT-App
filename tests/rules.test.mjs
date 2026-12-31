// Security rules tests against the Realtime Database emulator.
// Run: npm run test:rules   (needs Java and firebase-tools; see README)
import { initializeTestEnvironment, assertFails, assertSucceeds } from '@firebase/rules-unit-testing';
import { readFileSync } from 'node:fs';
import { ref, set, get, update, remove } from 'firebase/database';

const env = await initializeTestEnvironment({
  projectId: 'demo-sowhat',
  database: { rules: readFileSync(new URL('../database.rules.json', import.meta.url), 'utf8'), host: '127.0.0.1', port: 9000 }
});

const CODE = 'ABC234';
const S = p => `sessions/${CODE}${p ? '/' + p : ''}`;
const db = uid => (uid ? env.authenticatedContext(uid) : env.unauthenticatedContext()).database();
const lead = db('lead'), amy = db('amy'), bob = db('bob'), eve = db('eve'), anon = db(null);

const meta = (over = {}) => Object.assign({
  title: 'Launch Mark II', question: 'Should we?', mode: 'binary',
  options: { main: { name: 'Main', order: 0 } },
  leadUid: 'lead', leadName: 'Dr K', phase: 'lobby', createdAt: 1, updatedAt: 1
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
