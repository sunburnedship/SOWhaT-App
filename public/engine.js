/* =====================================================================
   SO-WhaT — analysis engine
   =====================================================================

   Pure math, no database and no page code, so it can be tested in Node
   (`node tests/engine.test.js`) and reused by the PDF and CSV exports.

   Method: Solanki, Kennedy & Shirke, "The SO-WhaT Analytical Analysis for
   Virtual Decision Teams" (ASEE 2022).

     category mean   S, W, O, T = mean of item means, each item scored 0..3
     SOWT index      ((S + O) - (W + T)) / 6                 range -1..+1
     consensus       X = O - T, Y = S - W                     each -3..+3
     NCV             sqrt(X^2 + Y^2) / sqrt(18)               range  0..1
     direction       Q I = +1, Q III = -1, Q II / IV = +/-0.4 by SOWT sign
     recommendation  0.75 * NCV * direction + 0.25 * SOWT

   The numbers match the Supabase version of the app, except that exact ties
   are no longer lost to floating-point rounding. The MBA test
   session (HMN9A3) is the regression check in tests/engine.test.js.
   ===================================================================== */

(function (root) {
  'use strict';

  const CATEGORIES = ['S', 'W', 'O', 'T'];

  const CATEGORY_NAMES = { S: 'Strengths', W: 'Weaknesses', O: 'Opportunities', T: 'Threats' };
  const CATEGORY_SINGULAR = { S: 'strength', W: 'weakness', O: 'opportunity', T: 'threat' };
  const CATEGORY_DESC = {
    S: 'Internal · helps the decision',
    W: 'Internal · works against it',
    O: 'External · helps the decision',
    T: 'External · works against it'
  };

  const LIKERT = [
    { v: 0, short: 'N/A', long: 'Not relevant' },
    { v: 1, short: 'Low', long: 'Minor importance' },
    { v: 2, short: 'Med', long: 'Moderate importance' },
    { v: 3, short: 'High', long: 'Major importance' }
  ];

  const VERDICT_INFO = {
    'yes-strong': {
      label: 'Strong Yes', headline: 'Strong yes: proceed', tone: 'yes',
      desc: 'The consensus vector lands in Quadrant I with high magnitude, and the SOWT index agrees. The team is well aligned in favour.'
    },
    'yes-lean': {
      label: 'Lean Yes', headline: 'Lean yes: proceed with care', tone: 'yes',
      desc: 'The recommendation tilts positive, but agreement or quadrant placement is mixed. Look at where scores disagree before committing.'
    },
    'inconclusive': {
      label: 'Inconclusive', headline: 'Inconclusive: gather more input', tone: 'maybe',
      desc: 'The team is split, or the consensus vector is too short to call either way. Revisit the items with the widest spread of scores.'
    },
    'no-lean': {
      label: 'Lean No', headline: 'Lean no: probably defer', tone: 'no',
      desc: 'The recommendation tilts negative, but agreement or quadrant placement is mixed. Ask what would have to change to flip the decision.'
    },
    'no-strong': {
      label: 'Strong No', headline: 'Strong no: do not proceed', tone: 'no',
      desc: 'The consensus vector lands in Quadrant III with high magnitude, and the SOWT index agrees. The team is well aligned against this option.'
    }
  };

  const QUADRANT_LABELS = {
    'I': 'Strong yes direction',
    'IIa': 'Lean yes: strengths high, few opportunities',
    'IIb': 'Lean no: weaknesses outweigh strengths',
    'III': 'Strong no direction',
    'IVa': 'Lean yes: opportunities outweigh threats',
    'IVb': 'Lean no: threats outweigh opportunities'
  };

  function mean(a) { return a.length ? a.reduce((x, y) => x + y, 0) / a.length : 0; }
  function sd(a) {
    if (a.length < 2) return 0;
    const m = mean(a);
    return Math.sqrt(a.reduce((s, x) => s + (x - m) * (x - m), 0) / a.length);
  }

  /**
   * items:  [{ id, optionId, category, text, ... }]
   * scores: [{ itemId, uid, score }]
   */
  function calculate(items, scores, optionId) {
    const optionItems = items.filter(i => i.optionId === optionId);
    const byItem = {};
    for (const s of scores) (byItem[s.itemId] = byItem[s.itemId] || []).push(s.score);

    const sums = { S: 0, W: 0, O: 0, T: 0 };
    const counts = { S: 0, W: 0, O: 0, T: 0 };
    const itemDetails = [];

    for (const item of optionItems) {
      const vals = byItem[item.id] || [];
      if (vals.length === 0) continue;
      const avg = mean(vals);
      sums[item.category] += avg;
      counts[item.category] += 1;
      itemDetails.push(Object.assign({}, item, { avg, spread: sd(vals), n: vals.length, min: Math.min(...vals), max: Math.max(...vals) }));
    }

    const S = counts.S ? sums.S / counts.S : 0;
    const W = counts.W ? sums.W / counts.W : 0;
    const O = counts.O ? sums.O / counts.O : 0;
    const T = counts.T ? sums.T / counts.T : 0;

    // Averages of thirds and the like can miss an exact tie by 1e-17, which would
    // flip the quadrant and its direction factor. Treat that as the tie it is.
    const tie = x => (Math.abs(x) < 1e-9 ? 0 : x);
    const sowt = tie(((S + O) - (W + T)) / 6);
    const Xraw = tie(O - T);
    const Yraw = tie(S - W);
    const X = Xraw / 3;
    const Y = Yraw / 3;
    const NCV = Math.sqrt(Xraw * Xraw + Yraw * Yraw) / Math.sqrt(18);

    let quadrant, subQuadrant, directionalFactor;
    if (X >= 0 && Y >= 0) { quadrant = 'I'; subQuadrant = 'I'; directionalFactor = 1.0; }
    else if (X < 0 && Y < 0) { quadrant = 'III'; subQuadrant = 'III'; directionalFactor = -1.0; }
    else if (X < 0 && Y >= 0) {
      quadrant = 'II';
      if (sowt >= 0) { subQuadrant = 'IIa'; directionalFactor = 0.4; }
      else { subQuadrant = 'IIb'; directionalFactor = -0.4; }
    } else {
      quadrant = 'IV';
      if (sowt >= 0) { subQuadrant = 'IVa'; directionalFactor = 0.4; }
      else { subQuadrant = 'IVb'; directionalFactor = -0.4; }
    }

    const vectorScore = NCV * directionalFactor;
    const recommendation = 0.75 * vectorScore + 0.25 * sowt;

    let verdict;
    if (recommendation >= 0.5) verdict = 'yes-strong';
    else if (recommendation >= 0.15) verdict = 'yes-lean';
    else if (recommendation > -0.15) verdict = 'inconclusive';
    else if (recommendation > -0.5) verdict = 'no-lean';
    else verdict = 'no-strong';

    return {
      optionId, S, W, O, T, sowt, X, Y, Xraw, Yraw, NCV,
      quadrant, subQuadrant, directionalFactor, vectorScore,
      recommendation, verdict, itemDetails, totalItems: optionItems.length
    };
  }

  function ncvLevel(ncv) {
    if (ncv > 0.66) return 'high consensus';
    if (ncv > 0.33) return 'medium consensus';
    return 'low consensus';
  }

  // ------------------------------------------------------------ class statistics
  // teams: [{ id, team, phase, results: { o0: {...}, o1: {...} }, factors: { id: {...} } }]
  // key:   'o0'.. to compare every team on that option, or null to use each
  //        team's own top-ranked option.
  function topResult(results) {
    return Object.keys(results || {}).sort().map(k => Object.assign({ key: k }, results[k]))
      .sort((a, b) => b.recommendation - a.recommendation)[0] || null;
  }
  function classStats(teams, key) {
    const rows = [], verdicts = {}, topChoices = {}, factors = [];
    Object.keys(VERDICT_INFO).forEach(v => { verdicts[v] = 0; });
    teams.forEach(t => {
      const top = topResult(t.results);
      const r = key ? (t.results || {})[key] && Object.assign({ key }, t.results[key]) : top;
      if (!r) return;
      rows.push({ team: t, r });
      verdicts[r.verdict] = (verdicts[r.verdict] || 0) + 1;
      topChoices[top.key] = (topChoices[top.key] || 0) + 1;
      Object.keys(t.factors || {}).forEach(id => { const f = t.factors[id]; if (f.o === r.key) factors.push(Object.assign({ id, team: t.team }, f)); });
    });
    const col = k => rows.map(x => x.r[k]);
    const recs = col('recommendation');
    const out = {
      n: rows.length, rows, verdicts, topChoices, mean: mean(recs), sd: sd(recs),
      min: recs.length ? Math.min(...recs) : 0, max: recs.length ? Math.max(...recs) : 0, NCV: mean(col('NCV')),
      factors: factors.sort((a, b) => b.avg - a.avg || a.sd - b.sd)
    };
    CATEGORIES.forEach(c => { out[c] = { mean: mean(col(c)), sd: sd(col(c)) }; });
    return out;
  }

  /**
   * Each person's own S, W, O, T averages and overall score (R), per option.
   * No names or ids, and sorted by value so the order says nothing about who
   * is who. One row covers all options, so options can be compared in pairs.
   * A category a person skipped is left out, and so is their overall score.
   */
  function personRows(items, scores, optionIds) {
    const r4 = n => Math.round(n * 1e4) / 1e4, by = {};
    scores.forEach(s => (by[s.uid] = by[s.uid] || []).push(s));
    return Object.values(by).map(mine => {
      const row = {};
      optionIds.forEach((id, i) => {
        const c = calculate(items, mine, id), out = {};
        const has = list => new Set(list.map(x => x.category));
        const all = has(items.filter(x => x.optionId === id)), got = has(c.itemDetails);
        if (!got.size) return;
        got.forEach(k => { out[k] = r4(c[k]); });
        if (got.size === all.size) out.R = r4(c.recommendation);
        row['o' + i] = out;
      });
      return row;
    }).filter(r => Object.keys(r).length)
      .map(r => [JSON.stringify(r), r]).sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0)).map(x => x[1]);
  }

  function signed(n, d) { return (n >= 0 ? '+' : '') + n.toFixed(d == null ? 3 : d); }

  root.SOWEngine = {
    CATEGORIES, CATEGORY_NAMES, CATEGORY_SINGULAR, CATEGORY_DESC, LIKERT,
    VERDICT_INFO, QUADRANT_LABELS,
    calculate, classStats, personRows, topResult, ncvLevel, signed, mean, sd
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = root.SOWEngine;
})(typeof window !== 'undefined' ? window : globalThis);
