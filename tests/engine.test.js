// Engine regression tests. Run: node tests/engine.test.js
'use strict';
const assert = require('assert');
const E = require('../public/engine.js');

let passed = 0;
function test(name, fn) { fn(); passed++; console.log('  ok  ' + name); }
const close = (a, b, tol = 0.0015) => Math.abs(a - b) <= tol;

// Two members (a, b) scoring items so that the category means equal the MBA
// test session (HMN9A3, April 27 2026): S 2.33, W 2.50, O 2.38, T 2.00.
function mbaSession() {
  const items = [];
  const scores = [];
  const add = (cat, a, b) => {
    const id = cat + items.length;
    items.push({ id, optionId: 'main', category: cat, text: id });
    scores.push({ itemId: id, uid: 'a', score: a }, { itemId: id, uid: 'b', score: b });
  };
  add('S', 3, 2); add('S', 3, 2); add('S', 2, 2);            // 2.5, 2.5, 2.0 -> 2.333
  add('W', 3, 2); add('W', 2, 3);                            // 2.5, 2.5      -> 2.5
  add('O', 3, 2); add('O', 2, 3); add('O', 3, 2); add('O', 2, 2); // -> 2.375
  add('T', 2, 2); add('T', 3, 1);                            // 2.0, 2.0      -> 2.0
  return { items, scores };
}

test('MBA test session reproduces the published report', () => {
  const { items, scores } = mbaSession();
  const c = E.calculate(items, scores, 'main');
  assert(close(c.S, 2.33, 0.005) && close(c.W, 2.5) && close(c.O, 2.375) && close(c.T, 2.0));
  assert(close(c.sowt, 0.035), 'SOWT ' + c.sowt);
  assert(close(c.Xraw, 0.38, 0.006), 'X ' + c.Xraw);
  assert(close(c.Yraw, -0.17, 0.004), 'Y ' + c.Yraw);
  assert(close(c.NCV, 0.097), 'NCV ' + c.NCV);
  assert.strictEqual(c.subQuadrant, 'IVa');
  assert(close(c.recommendation, 0.038), 'rec ' + c.recommendation);
  assert.strictEqual(c.verdict, 'inconclusive');
});

test('unanimous strong case is a Strong Yes in Quadrant I', () => {
  const items = ['S', 'W', 'O', 'T'].map(c => ({ id: c, optionId: 'main', category: c }));
  const sc = { S: 3, W: 0, O: 3, T: 0 };
  const scores = items.flatMap(i => ['a', 'b', 'c'].map(u => ({ itemId: i.id, uid: u, score: sc[i.category] })));
  const c = E.calculate(items, scores, 'main');
  assert.strictEqual(c.subQuadrant, 'I');
  assert(close(c.NCV, 1)); assert(close(c.sowt, 1)); assert(close(c.recommendation, 1));
  assert.strictEqual(c.verdict, 'yes-strong');
});

test('mirror case is a Strong No in Quadrant III', () => {
  const items = ['S', 'W', 'O', 'T'].map(c => ({ id: c, optionId: 'main', category: c }));
  const sc = { S: 0, W: 3, O: 0, T: 3 };
  const scores = items.map(i => ({ itemId: i.id, uid: 'a', score: sc[i.category] }));
  const c = E.calculate(items, scores, 'main');
  assert.strictEqual(c.subQuadrant, 'III');
  assert(close(c.recommendation, -1));
  assert.strictEqual(c.verdict, 'no-strong');
});

test('options are scored separately and unscored items are ignored', () => {
  const items = [
    { id: 'x', optionId: 'A', category: 'S' }, { id: 'y', optionId: 'B', category: 'S' },
    { id: 'z', optionId: 'A', category: 'W' }
  ];
  const scores = [{ itemId: 'x', uid: 'a', score: 3 }, { itemId: 'y', uid: 'a', score: 1 }];
  const a = E.calculate(items, scores, 'A');
  assert.strictEqual(a.S, 3); assert.strictEqual(a.W, 0);
  assert.strictEqual(a.totalItems, 2); assert.strictEqual(a.itemDetails.length, 1);
  assert.strictEqual(E.calculate(items, scores, 'B').S, 1);
});

test('item spread reports disagreement', () => {
  const items = [{ id: 'x', optionId: 'main', category: 'O' }];
  const scores = [{ itemId: 'x', uid: 'a', score: 0 }, { itemId: 'x', uid: 'b', score: 3 }];
  const d = E.calculate(items, scores, 'main').itemDetails[0];
  assert(close(d.avg, 1.5)); assert(close(d.spread, 1.5)); assert.strictEqual(d.min, 0); assert.strictEqual(d.max, 3);
});

// Compare with the original Supabase-era engine on random sessions, if the old file is around.
const fs = require('fs');
const path = require('path');
const legacy = process.env.SOWHAT_LEGACY_HTML;
if (legacy && fs.existsSync(legacy)) {
  test('matches the original Supabase app on 500 random sessions', () => {
    const html = fs.readFileSync(legacy, 'utf8');
    const src = html.slice(html.indexOf('function calculateForOption'), html.indexOf('const VERDICT_INFO'));
    const state = { items: [], scores: [] };
    const old = new Function('state', src + '; return calculateForOption;')(state);
    for (let n = 0; n < 500; n++) {
      const items = [], scores = [];
      state.items = []; state.scores = [];
      const k = 1 + Math.floor(Math.random() * 14);
      for (let i = 0; i < k; i++) {
        const cat = 'SWOT'[Math.floor(Math.random() * 4)];
        items.push({ id: 'i' + i, optionId: 'main', category: cat });
        state.items.push({ id: 'i' + i, option_id: 'main', category: cat });
        for (const u of ['a', 'b', 'c']) {
          if (Math.random() < 0.15) continue;
          const s = Math.floor(Math.random() * 4);
          scores.push({ itemId: 'i' + i, uid: u, score: s });
          state.scores.push({ item_id: 'i' + i, user_id: u, score: s });
        }
      }
      const a = E.calculate(items, scores, 'main'), b = old('main');
      for (const key of ['S', 'W', 'O', 'T', 'sowt', 'NCV', 'recommendation']) assert(close(a[key], b[key], 1e-12), key);
      assert.strictEqual(a.subQuadrant, b.subQuadrant); assert.strictEqual(a.verdict, b.verdict);
    }
  });
}

test('class statistics compare teams on one option or on their top choice', () => {
  const r = (rec, verdict, S) => ({ name: 'x', S, W: 1, O: 2, T: 1, X: 0, Y: 0, sowt: 0, NCV: 0.5, recommendation: rec, verdict });
  const teams = [
    { team: 'A', results: { o0: r(0.6, 'yes-strong', 3), o1: r(-0.2, 'no-lean', 1) }, factors: { a: { o: 'o0', c: 'S', t: 'f1', avg: 3, sd: 0 }, b: { o: 'o1', c: 'S', t: 'f2', avg: 2, sd: 0 } } },
    { team: 'B', results: { o0: r(0.2, 'yes-lean', 2), o1: r(0.4, 'yes-lean', 2) } },
    { team: 'C' }
  ];
  const s0 = E.classStats(teams, 'o0');
  assert.strictEqual(s0.n, 2); assert(close(s0.mean, 0.4, 1e-9)); assert(close(s0.sd, 0.2, 1e-9)); assert(close(s0.S.mean, 2.5, 1e-9));
  assert.deepStrictEqual(s0.topChoices, { o0: 1, o1: 1 }); assert.strictEqual(s0.verdicts['yes-strong'], 1);
  assert.deepStrictEqual(s0.factors.map(f => f.t), ['f1']);
  assert(close(E.classStats(teams, null).mean, 0.5, 1e-9));
  assert.strictEqual(E.classStats([], 'o0').n, 0);
});

test('person rows carry category averages and overall, without ids, and skip gaps', () => {
  const items = ['S', 'S', 'W', 'O', 'T'].map((c, i) => ({ id: 'i' + i, optionId: 'main', category: c }));
  const give = (uid, v) => v.map((s, i) => ({ itemId: 'i' + i, uid, score: s })).filter(x => x.score != null);
  const rows = E.personRows(items, [...give('zoe', [3, 2, 1, 3, 1]), ...give('abe', [1, 1, 2, null, 3])], ['main']);
  assert(!/zoe|abe/.test(JSON.stringify(rows)));
  assert.deepStrictEqual(rows[0].o0, { S: 1, W: 2, T: 3 });           // no O score, so no overall
  assert.strictEqual(rows[1].o0.S, 2.5);
  assert(close(rows[1].o0.R, E.calculate(items, give('zoe', [3, 2, 1, 3, 1]), 'main').recommendation, 1e-4));
});

test('an exact tie is not lost to rounding', () => {
  // O (3 factors) and T (2 factors) both average 4/3, so X is exactly 0 and this is Quadrant I
  const items = [], scores = [], put = (c, rows) => rows.forEach((v, i) => { items.push({ id: c + i, optionId: 'm', category: c }); v.forEach((s, u) => scores.push({ itemId: c + i, uid: 'u' + u, score: s })); });
  put('O', [[2, 1, 1], [3, 2, 1], [1, 1, 0]]); put('T', [[3, 2, 0], [1, 1, 1]]); put('S', [[2, 2, 2]]); put('W', [[1, 1, 1]]);
  const r = E.calculate(items, scores, 'm');
  assert.strictEqual(r.X, 0); assert.strictEqual(r.quadrant, 'I'); assert.strictEqual(r.directionalFactor, 1);
});

test('describe uses the sample standard deviation and standard error', () => {
  const X = require('../public/xlsx.js'), d = X.describe([1, 2, 3, 4, null, undefined]);
  assert.strictEqual(d.n, 4); assert(close(d.mean, 2.5)); assert(close(d.sd, 1.2909944487, 1e-9)); assert(close(d.se, 0.6454972244, 1e-9));
  assert.deepStrictEqual(X.describe([2]), { n: 1, mean: 2, sd: null, se: null });
});

console.log(`\n${passed} engine tests passed`);
