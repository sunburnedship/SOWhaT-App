/* =====================================================================
   SO-WhaT — PDF, PowerPoint and CSV exports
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

  // ---------------------------------------------------------------- PowerPoint
  // The library is ~450 KB, so it loads only when someone asks for a deck.
  let pptxLoading = null;
  function loadPptx() {
    if (root.PptxGenJS) return Promise.resolve(root.PptxGenJS);
    if (!pptxLoading) pptxLoading = new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = 'vendor/pptxgen.bundle.js';
      s.onload = () => root.PptxGenJS ? resolve(root.PptxGenJS) : reject(new Error('The PowerPoint library did not load.'));
      s.onerror = () => { pptxLoading = null; reject(new Error('Could not load the PowerPoint library. Check your connection and try again.')); };
      document.head.appendChild(s);
    });
    return pptxLoading;
  }
  const hex = rgb => rgb.map(v => v.toString(16).padStart(2, '0')).join('').toUpperCase();
  const CAT_HEX = { S: hex(CAT_RGB.S), W: hex(CAT_RGB.W), O: hex(CAT_RGB.O), T: hex(CAT_RGB.T) };
  const TONE_HEX = { yes: '047857', no: 'BE123C', maybe: '475569' };

  // Builds the deck; returns the PptxGenJS object (pptx() saves it).
  async function buildDeck(d) {
    const PptxGenJS = await loadPptx();
    const deck = new PptxGenJS();
    deck.layout = 'LAYOUT_WIDE'; // 13.33 x 7.5 in
    deck.title = d.meta.title; deck.subject = 'SO-WhaT analysis'; deck.company = 'SO-WhaT';
    const FONT = 'Arial', W = 13.33, M = 0.6;
    const calcs = calcsFor(d);
    const ranked = calcs.slice().sort((a, b) => b.calc.recommendation - a.calc.recommendation);
    const date = new Date().toLocaleDateString(undefined, { year: 'numeric', month: 'long', day: 'numeric' });
    const T = (o) => Object.assign({ fontFace: FONT, color: hex(INK), margin: 0 }, o);

    deck.defineSlideMaster({
      title: 'SOW',
      background: { color: 'FFFFFF' },
      objects: [
        { rect: { x: 0, y: 0, w: W, h: 0.12, fill: { color: hex(BRAND) } } },
        { text: { text: 'SO-WhaT  ·  ' + d.meta.title.slice(0, 80), options: { x: M, y: 7.05, w: 9, h: 0.3, fontFace: FONT, fontSize: 9, color: hex(INK3) } } },
        { text: { text: 'Session ' + d.code + '  ·  ' + date, options: { x: W - M - 4, y: 7.05, w: 4, h: 0.3, fontFace: FONT, fontSize: 9, color: hex(INK3), align: 'right' } } }
      ],
      slideNumber: { x: W / 2 - 0.25, y: 7.05, w: 0.5, h: 0.3, fontFace: FONT, fontSize: 9, color: hex(INK3), align: 'center' }
    });
    const slide = () => deck.addSlide({ masterName: 'SOW' });
    const heading = (sl, text, sub) => {
      sl.addText(text, T({ x: M, y: 0.45, w: W - 2 * M, h: 0.6, fontSize: 26, bold: true }));
      if (sub) sl.addText(sub, T({ x: M, y: 1.05, w: W - 2 * M, h: 0.4, fontSize: 13, color: hex(INK2) }));
    };

    // 1. Title
    {
      const sl = deck.addSlide();
      sl.background = { color: hex(BRAND) };
      sl.addText('SO-WhaT ANALYSIS', T({ x: M + 0.2, y: 1.4, w: 8, h: 0.4, fontSize: 14, bold: true, color: 'C7D2FE', charSpacing: 4 }));
      sl.addText(d.meta.title, T({ x: M + 0.2, y: 1.9, w: W - 2 * M - 0.4, h: 1.6, fontSize: 40, bold: true, color: 'FFFFFF', valign: 'top', fit: 'shrink' }));
      if (d.meta.question) sl.addText(d.meta.question, T({ x: M + 0.2, y: 3.6, w: W - 2 * M - 0.4, h: 1, fontSize: 18, color: 'E0E7FF', valign: 'top', fit: 'shrink' }));
      const v = E.VERDICT_INFO[ranked[0].calc.verdict];
      sl.addText(d.isComp ? `Top option: ${ranked[0].option.name} (${v.label}, ${E.signed(ranked[0].calc.recommendation)})` : `${v.headline} (${E.signed(ranked[0].calc.recommendation)})`,
        T({ x: M + 0.2, y: 4.9, w: W - 2 * M - 0.4, h: 0.6, fontSize: 18, bold: true, color: hex(BRAND), fill: { color: 'FFFFFF' }, margin: [4, 12, 4, 12], rectRadius: 0.1, shape: deck.ShapeType.roundRect }));
      sl.addText(`${d.members.length} participants  ·  ${d.isComp ? d.options.length + ' options compared' : 'Go / no-go decision'}  ·  ${d.items.length} factors  ·  ${date}`,
        T({ x: M + 0.2, y: 6.2, w: W - 2 * M - 0.4, h: 0.4, fontSize: 13, color: 'C7D2FE' }));
    }

    // 2. Ranking (comparative)
    if (d.isComp) {
      const sl = slide();
      heading(sl, 'Ranking of options', 'Ranked by the team recommendation score, from −1 (strong no) to +1 (strong yes).');
      const hdr = ['#', 'Option', 'Score', 'Verdict', 'SOWT', 'NCV', 'Quadrant'].map(t => ({ text: t, options: { bold: true, color: 'FFFFFF', fill: { color: hex(BRAND) } } }));
      const rows = ranked.map((c, i) => [String(i + 1), c.option.name, E.signed(c.calc.recommendation), E.VERDICT_INFO[c.calc.verdict].label, E.signed(c.calc.sowt), c.calc.NCV.toFixed(3), c.calc.subQuadrant]
        .map((t, j) => ({ text: t, options: { bold: i === 0 && j < 3, fill: { color: i === 0 ? 'EEF0FF' : (i % 2 ? 'F7F8FC' : 'FFFFFF') } } })));
      sl.addTable([hdr].concat(rows), { x: M, y: 1.65, w: 7.2, colW: [0.4, 2.3, 0.9, 1.3, 0.8, 0.7, 0.8], fontFace: FONT, fontSize: 12, color: hex(INK), border: { type: 'solid', pt: 0.5, color: 'E4E7EF' }, rowH: 0.42, autoPage: false });
      sl.addImage({ data: plotPng(calcs, 900), x: W - M - 4.9, y: 1.6, w: 4.9, h: 4.9 });
      sl.addText('Each arrow is one option. Longer arrows mean stronger team agreement.', T({ x: W - M - 4.9, y: 6.55, w: 4.9, h: 0.35, fontSize: 10, color: hex(INK3), align: 'center' }));
    }

    calcs.forEach(({ option, calc: c }) => {
      const suffix = d.isComp ? ' · ' + option.name : '';
      const v = E.VERDICT_INFO[c.verdict];
      // Summary
      {
        const sl = slide();
        heading(sl, 'Team recommendation' + suffix);
        sl.addText([
          { text: v.headline, options: { fontSize: 24, bold: true, breakLine: true } },
          { text: v.desc, options: { fontSize: 13 } }
        ], T({ x: M, y: 1.3, w: 7.3, h: 1.7, color: 'FFFFFF', fill: { color: TONE_HEX[v.tone] || TONE_HEX.maybe }, margin: [10, 16, 10, 16], valign: 'middle', shape: deck.ShapeType.roundRect, rectRadius: 0.12 }));
        const kpis = [
          ['Recommendation', E.signed(c.recommendation), v.label],
          ['SOWT index', E.signed(c.sowt), '((S+O) − (W+T)) / 6'],
          ['Consensus (NCV)', c.NCV.toFixed(3), E.ncvLevel(c.NCV).replace(/^./, ch => ch.toUpperCase())],
          ['Quadrant', c.subQuadrant, 'X = O − T, Y = S − W']
        ];
        kpis.forEach((k, i) => {
          const x = M + (i % 2) * 3.7, y = 3.25 + Math.floor(i / 2) * 1.75;
          sl.addShape(deck.ShapeType.roundRect, { x, y, w: 3.55, h: 1.6, fill: { color: 'F7F8FC' }, line: { color: 'E4E7EF', width: 0.75 }, rectRadius: 0.1 });
          sl.addText(k[0].toUpperCase(), T({ x: x + 0.25, y: y + 0.18, w: 3.1, h: 0.3, fontSize: 10, bold: true, color: hex(INK3), charSpacing: 1 }));
          sl.addText(k[1], T({ x: x + 0.25, y: y + 0.5, w: 3.1, h: 0.6, fontSize: 28, bold: true, color: i === 0 ? (c.recommendation >= 0 ? '047857' : 'BE123C') : hex(INK) }));
          sl.addText(k[2], T({ x: x + 0.25, y: y + 1.12, w: 3.1, h: 0.3, fontSize: 11, color: hex(INK2) }));
        });
        sl.addImage({ data: plotPng([{ option, calc: c }], 900), x: W - M - 4.6, y: 1.3, w: 4.6, h: 4.6 });
        sl.addText('0.75 × vector (' + E.signed(c.vectorScore) + ') + 0.25 × SOWT (' + E.signed(c.sowt) + ') = ' + E.signed(c.recommendation),
          T({ x: W - M - 4.6, y: 6.05, w: 4.6, h: 0.4, fontSize: 11, color: hex(INK2), fontFace: 'Courier New', align: 'center' }));
      }
      // Category averages: a native, editable chart
      {
        const sl = slide();
        heading(sl, 'Category averages' + suffix, 'Mean importance of the factors in each category, on a scale of 0 to 3.');
        sl.addChart(deck.ChartType.bar, [{ name: 'Average', labels: E.CATEGORIES.map(k => E.CATEGORY_NAMES[k]), values: E.CATEGORIES.map(k => +c[k].toFixed(2)) }], {
          x: M, y: 1.6, w: 7.6, h: 5.1, barDir: 'bar', chartColors: E.CATEGORIES.map(k => CAT_HEX[k]), valAxisMinVal: 0, valAxisMaxVal: 3, valAxisMajorUnit: 1,
          catAxisOrientation: 'maxMin', showValue: true, dataLabelFormatCode: '0.00', dataLabelFontSize: 14, dataLabelFontFace: FONT,
          catAxisLabelFontSize: 14, catAxisLabelFontFace: FONT, valAxisLabelFontSize: 11, valGridLine: { color: 'E4E7EF', size: 0.5 }, barGapWidthPct: 60
        });
        const math = [
          'SOWT = ((S+O) − (W+T)) / 6 = ' + E.signed(c.sowt),
          'X = O − T = ' + E.signed(c.Xraw, 2) + '    Y = S − W = ' + E.signed(c.Yraw, 2),
          'NCV = √(X² + Y²) / √18 = ' + c.NCV.toFixed(3),
          'Quadrant ' + c.subQuadrant + ', direction factor ' + E.signed(c.directionalFactor, 1),
          'Recommendation = 0.75 × ' + E.signed(c.vectorScore) + ' + 0.25 × ' + E.signed(c.sowt) + ' = ' + E.signed(c.recommendation)
        ];
        sl.addShape(deck.ShapeType.roundRect, { x: 8.6, y: 1.7, w: W - M - 8.6, h: 4.9, fill: { color: 'F7F8FC' }, line: { color: 'E4E7EF', width: 0.75 }, rectRadius: 0.1 });
        sl.addText('The math', T({ x: 8.85, y: 1.9, w: 3.6, h: 0.4, fontSize: 15, bold: true }));
        sl.addText(math.map(t => ({ text: t, options: { breakLine: true } })), T({ x: 8.85, y: 2.4, w: W - M - 9.1, h: 4, fontSize: 12, color: hex(INK2), valign: 'top', paraSpaceAfter: 10 }));
      }
      // Where the team disagreed
      const disputed = c.itemDetails.filter(x => x.n > 1 && x.spread >= 1).sort((a, b) => b.spread - a.spread).slice(0, 6);
      if (disputed.length) {
        const sl = slide();
        heading(sl, 'Where the team disagreed' + suffix, 'Factors with the widest spread of scores. Worth discussing before you decide.');
        const hdr = ['Type', 'Factor', 'Mean', 'Spread', 'Range'].map(t => ({ text: t, options: { bold: true, color: hex(INK2), fill: { color: 'EEF0FF' } } }));
        sl.addTable([hdr].concat(disputed.map(r => [
          { text: E.CATEGORY_NAMES[r.category], options: { color: CAT_HEX[r.category], bold: true } }, r.text, r.avg.toFixed(2), r.spread.toFixed(2), r.min + '–' + r.max])),
          { x: M, y: 1.65, w: W - 2 * M, colW: [1.7, 7.33, 1.0, 1.0, 1.1], fontFace: FONT, fontSize: 13, color: hex(INK), border: { type: 'solid', pt: 0.5, color: 'E4E7EF' }, rowH: 0.5, valign: 'middle', autoPage: false });
      }
      // Every factor, 11 rows a slide
      const rows = c.itemDetails.slice().sort((a, b) => E.CATEGORIES.indexOf(a.category) - E.CATEGORIES.indexOf(b.category) || b.avg - a.avg);
      const PER = 11, pages = Math.max(1, Math.ceil(rows.length / PER));
      for (let p = 0; p < pages; p++) {
        const sl = slide();
        heading(sl, 'Every factor' + suffix + (pages > 1 ? ` (${p + 1} of ${pages})` : ''), 'Mean importance 0 to 3. Spread is the standard deviation: higher means less agreement.');
        const chunk = rows.slice(p * PER, (p + 1) * PER);
        if (!chunk.length) { sl.addText('No scored factors.', T({ x: M, y: 1.8, w: 6, h: 0.5, fontSize: 14, color: hex(INK3) })); continue; }
        const hdr = ['Type', 'Factor', 'Mean', 'Spread', 'Range'].map(t => ({ text: t, options: { bold: true, color: 'FFFFFF', fill: { color: hex(BRAND) } } }));
        sl.addTable([hdr].concat(chunk.map((r, i) => [
          { text: E.CATEGORY_NAMES[r.category], options: { color: CAT_HEX[r.category], bold: true } }, r.text, r.avg.toFixed(2), r.spread.toFixed(2), r.min + '–' + r.max]
          .map(cell => typeof cell === 'string' ? { text: cell, options: { fill: { color: i % 2 ? 'F7F8FC' : 'FFFFFF' } } } : Object.assign(cell, { options: Object.assign(cell.options, { fill: { color: i % 2 ? 'F7F8FC' : 'FFFFFF' } }) })))),
          { x: M, y: 1.6, w: W - 2 * M, colW: [1.7, 7.33, 1.0, 1.0, 1.1], fontFace: FONT, fontSize: 12, color: hex(INK), border: { type: 'solid', pt: 0.5, color: 'E4E7EF' }, rowH: 0.42, valign: 'middle', autoPage: false });
      }
    });

    // Team and method
    {
      const sl = slide();
      heading(sl, 'Team and method');
      sl.addText('Participants', T({ x: M, y: 1.4, w: 5.5, h: 0.4, fontSize: 15, bold: true }));
      sl.addText(d.members.map(m => ({ text: m.name + (m.uid === d.meta.leadUid ? ' (lead)' : ''), options: { bullet: true, breakLine: true } })),
        T({ x: M, y: 1.9, w: 5.5, h: 4.6, fontSize: 14, color: hex(INK2), valign: 'top', paraSpaceAfter: 4 }));
      sl.addText('How SO-WhaT works', T({ x: 6.8, y: 1.4, w: 5.9, h: 0.4, fontSize: 15, bold: true }));
      sl.addText([
        'Identify: each person lists strengths, weaknesses, opportunities and threats on their own.',
        'Consolidate: the lead merges duplicates into one shared list.',
        'Score: everyone rates each factor from 0 (not relevant) to 3 (major), without seeing others’ scores.',
        'Decide: category averages give the SOWT index and a consensus vector, combined into one recommendation.'
      ].map(t => ({ text: t, options: { bullet: { type: 'number' }, breakLine: true } })), T({ x: 6.8, y: 1.9, w: 5.9, h: 3.4, fontSize: 13, color: hex(INK2), valign: 'top', paraSpaceAfter: 8 }));
      sl.addText('Method: Solanki, Kennedy & Shirke, “The SO-WhaT Analytical Analysis for Virtual Decision Teams” (ASEE 2022).',
        T({ x: 6.8, y: 5.6, w: 5.9, h: 0.8, fontSize: 11, color: hex(INK3), italic: true, valign: 'top' }));
    }
    return deck;
  }

  async function pptx(d) {
    const deck = await buildDeck(d);
    await deck.writeFile({ fileName: fileBase(d) + '.pptx' });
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

  root.SOWReport = { pdf, pptx, csv, _csvCell: csvCell };
})(typeof window !== 'undefined' ? window : globalThis);
