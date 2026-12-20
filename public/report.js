/* =====================================================================
   SO-WhaT — PDF and CSV exports
   =====================================================================
   Both are built in the browser from data already on screen, so they work
   even after the lead deletes the session from the server.
   ===================================================================== */

(function (root) {
  'use strict';
  const E = root.SOWEngine;

  const INK = [15, 23, 42], INK2 = [71, 85, 105], INK3 = [131, 145, 167], BRAND = [79, 70, 229];
  const CAT_RGB = { S: [5, 150, 105], W: [217, 119, 6], O: [2, 132, 199], T: [225, 29, 72] };
  const SERIES = ['#4f46e5', '#d97706', '#059669', '#e11d48', '#0284c7', '#7c3aed', '#db2777', '#0891b2', '#65a30d', '#ea580c'];

  function fileBase(d) {
    return 'SOWhaT_' + d.meta.title.replace(/[^A-Za-z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 40) + '_' + d.code;
  }

  function calcsFor(d) {
    return d.options.map(o => ({ option: o, calc: E.calculate(d.items, d.scores, o.id) }));
  }

  // ---------------------------------------------------------------- PDF
  async function pdf(d) {
    if (!root.jspdf) throw new Error('The PDF library has not loaded yet. Try again in a moment.');
    const { jsPDF } = root.jspdf;
    const doc = new jsPDF({ unit: 'mm', format: 'letter' });
    const W = doc.internal.pageSize.getWidth(), H = doc.internal.pageSize.getHeight(), M = 16;
    const calcs = calcsFor(d);
    const ranked = calcs.slice().sort((a, b) => b.calc.recommendation - a.calc.recommendation);
    const top = ranked[0];
    const txt = (s, x, y, o) => doc.text(String(s), x, y, o);
    const font = (style, size, rgb) => { doc.setFont('helvetica', style); doc.setFontSize(size); doc.setTextColor(...(rgb || INK)); };

    function header() {
      doc.setFillColor(...BRAND); doc.rect(0, 0, W, 16, 'F');
      font('bold', 12, [255, 255, 255]); txt('SO-WhaT Analysis Report', M, 10.5);
      font('normal', 9, [224, 231, 255]);
      txt(new Date().toLocaleDateString(undefined, { year: 'numeric', month: 'long', day: 'numeric' }), W - M, 10.5, { align: 'right' });
    }
    function footer(page) {
      doc.setDrawColor(228, 231, 239); doc.line(M, H - 13, W - M, H - 13);
      font('normal', 8, INK3);
      txt('Method: Solanki, Kennedy & Shirke, The SO-WhaT Analytical Analysis for Virtual Decision Teams (ASEE 2022)', M, H - 8);
      txt('Session ' + d.code + ' · page ' + page, W - M, H - 8, { align: 'right' });
    }

    header();
    let y = 28;
    font('bold', 19); const tl = doc.splitTextToSize(d.meta.title, W - 2 * M); txt(tl, M, y); y += tl.length * 7.5;
    if (d.meta.question) { font('normal', 11, INK2); const ql = doc.splitTextToSize(d.meta.question, W - 2 * M); txt(ql, M, y); y += ql.length * 5 + 1; }
    font('normal', 9, INK3);
    txt(`${d.members.length} participants · ${d.isComp ? d.options.length + ' options compared' : 'go / no-go decision'} · ${d.items.length} factors`, M, y); y += 7;

    // verdict block
    const v = E.VERDICT_INFO[top.calc.verdict];
    const fill = v.tone === 'yes' ? [4, 120, 87] : v.tone === 'no' ? [190, 18, 60] : [71, 85, 105];
    doc.setFillColor(...fill); doc.roundedRect(M, y, W - 2 * M, 24, 3, 3, 'F');
    font('bold', 8, [255, 255, 255]); txt(d.isComp ? 'TOP-RANKED OPTION' : 'TEAM RECOMMENDATION', M + 5, y + 6.5);
    font('bold', 15, [255, 255, 255]); txt(d.isComp ? `${top.option.name}: ${v.headline}` : v.headline, M + 5, y + 14);
    font('normal', 9, [255, 255, 255]);
    txt(`Score ${E.signed(top.calc.recommendation)}   ·   Quadrant ${top.calc.subQuadrant}   ·   NCV ${top.calc.NCV.toFixed(3)} (${E.ncvLevel(top.calc.NCV)})`, M + 5, y + 20);
    y += 31;

    // plot + numbers
    const P = 78;
    doc.addImage(plotPng(d.isComp ? calcs : [top], 720), 'PNG', M, y, P, P);
    const mx = M + P + 10, mw = W - mx - M;
    let my = y + 3;
    font('bold', 10); txt(d.isComp ? `Category averages · ${top.option.name}` : 'Category averages (0 to 3)', mx, my); my += 6;
    for (const k of E.CATEGORIES) {
      const val = top.calc[k];
      font('normal', 9.5); txt(E.CATEGORY_NAMES[k], mx, my);
      font('bold', 9.5); txt(val.toFixed(2), mx + mw, my, { align: 'right' });
      doc.setFillColor(238, 241, 247); doc.roundedRect(mx, my + 1.6, mw, 1.8, 0.9, 0.9, 'F');
      doc.setFillColor(...CAT_RGB[k]); doc.roundedRect(mx, my + 1.6, Math.max(0.5, mw * val / 3), 1.8, 0.9, 0.9, 'F');
      my += 8;
    }
    my += 2;
    font('bold', 10); txt('The math', mx, my); my += 5;
    doc.setFont('courier', 'normal'); doc.setFontSize(8.5); doc.setTextColor(...INK2);
    [
      `SOWT = ((S+O)-(W+T))/6 = ${E.signed(top.calc.sowt)}`,
      `X = O-T = ${E.signed(top.calc.Xraw, 2)}   Y = S-W = ${E.signed(top.calc.Yraw, 2)}`,
      `NCV = sqrt(X^2+Y^2)/sqrt(18) = ${top.calc.NCV.toFixed(3)}`,
      `Rec = 0.75 x ${E.signed(top.calc.vectorScore)} + 0.25 x ${E.signed(top.calc.sowt)}`,
      `    = ${E.signed(top.calc.recommendation)}`
    ].forEach(l => { txt(l, mx, my); my += 4.3; });
    y = Math.max(y + P, my) + 8;

    if (d.isComp) {
      font('bold', 11); txt('Ranking', M, y); y += 6;
      ranked.forEach((c, i) => {
        font('bold', 9.5, BRAND); txt('#' + (i + 1), M, y);
        font('bold', 9.5); txt(doc.splitTextToSize(c.option.name, 62)[0], M + 9, y);
        doc.setFont('courier', 'normal'); doc.setTextColor(...INK2); txt(E.signed(c.calc.recommendation), M + 76, y);
        font('normal', 9.5, INK2); txt(`${E.VERDICT_INFO[c.calc.verdict].label} · Q${c.calc.subQuadrant} · NCV ${c.calc.NCV.toFixed(2)}`, M + 98, y);
        y += 5.5;
      });
      y += 4;
    }

    font('bold', 11); txt('Team', M, y); y += 5.5;
    font('normal', 9.5, INK2);
    const team = doc.splitTextToSize(d.members.map(m => m.name + (m.uid === d.meta.leadUid ? ' (lead)' : '')).join(', '), W - 2 * M);
    txt(team, M, y);
    footer(1);

    // page 2+: every factor
    let page = 1;
    calcs.forEach(c => {
      doc.addPage(); page++; header();
      let yy = 28;
      font('bold', 14); txt(d.isComp ? `Factors · ${c.option.name}` : 'Every factor', M, yy); yy += 5;
      font('normal', 9, INK3); txt('Mean importance 0 to 3; spread is the standard deviation of scores (higher means less agreement).', M, yy); yy += 8;
      const col = { cat: M, text: M + 10, mean: W - M - 44, spread: W - M - 24, range: W - M };
      const head = () => {
        font('bold', 8, INK3);
        txt('TYPE', col.cat, yy); txt('FACTOR', col.text, yy); txt('MEAN', col.mean, yy, { align: 'right' }); txt('SPREAD', col.spread, yy, { align: 'right' }); txt('RANGE', col.range, yy, { align: 'right' });
        yy += 2; doc.setDrawColor(228, 231, 239); doc.line(M, yy, W - M, yy); yy += 5;
      };
      head();
      const rows = c.calc.itemDetails.slice().sort((a, b) => E.CATEGORIES.indexOf(a.category) - E.CATEGORIES.indexOf(b.category) || b.avg - a.avg);
      if (!rows.length) { font('normal', 10, INK3); txt('No scored factors.', M, yy); }
      rows.forEach(r => {
        const lines = doc.splitTextToSize(r.text, col.mean - col.text - 16);
        if (yy + lines.length * 4.4 > H - 20) { footer(page); doc.addPage(); page++; header(); yy = 28; head(); }
        doc.setFillColor(...CAT_RGB[r.category]); doc.roundedRect(col.cat, yy - 3.4, 6, 4.6, 1, 1, 'F');
        font('bold', 7.5, [255, 255, 255]); txt(r.category, col.cat + 3, yy, { align: 'center' });
        font('normal', 9.5); txt(lines, col.text, yy);
        doc.setFont('courier', 'normal'); doc.setTextColor(...INK2);
        txt(r.avg.toFixed(2), col.mean, yy, { align: 'right' }); txt(r.spread.toFixed(2), col.spread, yy, { align: 'right' }); txt(`${r.min}-${r.max}`, col.range, yy, { align: 'right' });
        yy += Math.max(1, lines.length) * 4.4 + 2.2;
      });
      footer(page);
    });

    doc.save(fileBase(d) + '.pdf');
  }

  function plotPng(calcs, px) {
    const c = document.createElement('canvas'); c.width = px; c.height = px;
    const g = c.getContext('2d');
    const pad = px * 0.07, cx = px / 2, cy = px / 2, R = px / 2 - pad;
    g.fillStyle = '#fff'; g.fillRect(0, 0, px, px);
    g.fillStyle = 'rgba(16,185,129,.12)'; g.fillRect(cx, cy - R, R, R);
    g.fillStyle = 'rgba(245,158,11,.10)'; g.fillRect(cx - R, cy - R, R, R); g.fillRect(cx, cy, R, R);
    g.fillStyle = 'rgba(244,63,94,.12)'; g.fillRect(cx - R, cy, R, R);
    g.strokeStyle = '#cdd3e1'; g.lineWidth = 2; g.strokeRect(cx - R, cy - R, 2 * R, 2 * R);
    g.setLineDash([8, 8]);
    [0.33, 0.66].forEach(f => g.strokeRect(cx - R * f, cy - R * f, 2 * R * f, 2 * R * f));
    g.strokeStyle = 'rgba(131,145,167,.6)'; g.beginPath(); g.moveTo(cx - R, cy + R); g.lineTo(cx + R, cy - R); g.stroke();
    g.setLineDash([]);
    g.strokeStyle = '#64748b'; g.lineWidth = 2;
    g.beginPath(); g.moveTo(cx - R, cy); g.lineTo(cx + R, cy); g.moveTo(cx, cy - R); g.lineTo(cx, cy + R); g.stroke();
    g.font = `bold ${Math.round(px * 0.028)}px Helvetica, Arial, sans-serif`;
    g.fillStyle = '#0284c7'; g.textAlign = 'right'; g.fillText('+ Opportunities', cx + R - 6, cy - 8);
    g.fillStyle = '#e11d48'; g.textAlign = 'left'; g.fillText('+ Threats', cx - R + 6, cy - 8);
    g.fillStyle = '#059669'; g.textAlign = 'center'; g.fillText('+ Strengths', cx, pad - 10);
    g.fillStyle = '#d97706'; g.fillText('+ Weaknesses', cx, px - pad + px * 0.045);
    calcs.forEach((k, i) => {
      const x = cx + k.calc.X * R, y = cy - k.calc.Y * R;
      const col = calcs.length === 1 ? '#4f46e5' : SERIES[i % SERIES.length];
      g.strokeStyle = col; g.fillStyle = col; g.lineWidth = px * 0.009;
      g.beginPath(); g.moveTo(cx, cy); g.lineTo(x, y); g.stroke();
      const a = Math.atan2(y - cy, x - cx), L = px * 0.03;
      g.beginPath(); g.moveTo(x, y); g.lineTo(x - L * Math.cos(a - 0.45), y - L * Math.sin(a - 0.45)); g.lineTo(x - L * Math.cos(a + 0.45), y - L * Math.sin(a + 0.45)); g.closePath(); g.fill();
      if (calcs.length > 1) { g.font = `bold ${Math.round(px * 0.026)}px Helvetica, Arial, sans-serif`; g.textAlign = x >= cx ? 'left' : 'right'; g.fillText(k.option.name, x + (x >= cx ? 10 : -10), y - 8); }
    });
    g.fillStyle = '#0f172a'; g.beginPath(); g.arc(cx, cy, px * 0.008, 0, Math.PI * 2); g.fill();
    return c.toDataURL('image/png');
  }

  // ---------------------------------------------------------------- CSV
  function csvCell(v) {
    let s = v == null ? '' : String(v);
    if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;   // stop spreadsheets running text as a formula
    return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  }

  function csv(d) {
    const rows = [];
    const calcs = calcsFor(d);
    rows.push(['SO-WhaT export', d.meta.title]);
    if (d.meta.question) rows.push(['Question', d.meta.question]);
    rows.push(['Session', d.code], ['Exported', new Date().toISOString()], ['Participants', d.members.map(m => m.name).join('; ')], []);
    rows.push(['Summary']);
    rows.push(['Option', 'Recommendation', 'Verdict', 'SOWT', 'NCV', 'Quadrant', 'S', 'W', 'O', 'T']);
    calcs.forEach(c => rows.push([
      d.isComp ? c.option.name : d.meta.title, c.calc.recommendation.toFixed(4), E.VERDICT_INFO[c.calc.verdict].label,
      c.calc.sowt.toFixed(4), c.calc.NCV.toFixed(4), c.calc.subQuadrant,
      c.calc.S.toFixed(3), c.calc.W.toFixed(3), c.calc.O.toFixed(3), c.calc.T.toFixed(3)
    ]));
    rows.push([], ['Scores (one column per participant)']);
    const people = d.members;
    rows.push(['Option', 'Category', 'Factor', 'Mean', 'Spread', 'Responses'].concat(people.map(p => p.name)));
    const byKey = {};
    d.scores.forEach(s => { byKey[s.itemId + '|' + s.uid] = s.score; });
    calcs.forEach(c => {
      d.items.filter(i => i.optionId === c.option.id)
        .sort((a, b) => E.CATEGORIES.indexOf(a.category) - E.CATEGORIES.indexOf(b.category))
        .forEach(it => {
          const det = c.calc.itemDetails.find(x => x.id === it.id);
          rows.push([d.isComp ? c.option.name : '', E.CATEGORY_NAMES[it.category], it.text,
            det ? det.avg.toFixed(3) : '', det ? det.spread.toFixed(3) : '', det ? det.n : 0]
            .concat(people.map(p => { const v = byKey[it.id + '|' + p.uid]; return v == null ? '' : v; })));
        });
    });
    const text = '\uFEFF' + rows.map(r => r.map(csvCell).join(',')).join('\r\n');
    const url = URL.createObjectURL(new Blob([text], { type: 'text/csv;charset=utf-8' }));
    const a = document.createElement('a'); a.href = url; a.download = fileBase(d) + '.csv';
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
  }

  root.SOWReport = { pdf, csv, _csvCell: csvCell };
})(typeof window !== 'undefined' ? window : globalThis);
