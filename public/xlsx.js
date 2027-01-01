/* =====================================================================
   SO-WhaT — class statistics workbook
   =====================================================================
   SOWXlsx.classSheets({ code, meta, teams })  -> [{ name, widths, rows }]
   SOWXlsx.make(sheets)                        -> Uint8Array (.xlsx file)

   No page code and no library: an .xlsx file is a zip of small XML files.
   Standard deviations here are sample values (n - 1), and standard error
   is sd / sqrt(n), which is what t-tests and MANOVA expect. The "spread"
   shown on the Results screens is the population value (n).
   ===================================================================== */
(function (root) {
  'use strict';

  const MEASURES = [['S', 'Strengths'], ['W', 'Weaknesses'], ['O', 'Opportunities'], ['T', 'Threats'], ['R', 'Overall']];

  function describe(values) {
    const v = values.filter(x => typeof x === 'number' && isFinite(x)), n = v.length;
    if (!n) return { n: 0, mean: null, sd: null, se: null };
    const mean = v.reduce((a, b) => a + b, 0) / n;
    if (n < 2) return { n, mean, sd: null, se: null };
    const sd = Math.sqrt(v.reduce((a, x) => a + (x - mean) * (x - mean), 0) / (n - 1));
    return { n, mean, sd, se: sd / Math.sqrt(n) };
  }

  const head = cells => cells.map(h => ({ h }));
  const statCells = s => [s.n, s.mean, s.sd, s.se];
  const statHead = MEASURES.flatMap(([, n]) => [n + ' n', n + ' mean', n + ' SD', n + ' SE']);

  function classSheets({ code, meta, teams }) {
    const done = teams.filter(t => t.results), free = meta.mode === 'free', comp = meta.mode === 'comparative';
    const label = (t, k) => { const n = t.results[k].name, own = n === 'Main' ? '' : n; return free ? t.title + (own ? ': ' + own : '') : own || t.title; };
    const people = [];
    done.forEach(t => Object.values(t.people || {}).forEach(p => people.push({ id: 'P' + String(people.length + 1).padStart(3, '0'), team: t, p })));
    const cells = []; // one per person and option
    people.forEach(x => Object.keys(x.p).sort().forEach(k => { if (x.team.results[k]) cells.push({ id: x.id, team: x.team, k, label: label(x.team, k), v: x.p[k] }); }));
    const old = done.filter(t => !t.people);

    const teamRows = [head(['Team', 'Option', 'Joined', ...statHead, 'Team score', 'Verdict'])], byLabel = new Map();
    done.forEach(t => Object.keys(t.results).sort().forEach(k => {
      const mine = cells.filter(c => c.team === t && c.k === k), st = MEASURES.map(([m]) => describe(mine.map(c => c.v[m])));
      teamRows.push([t.team, label(t, k), t.members, ...st.flatMap(statCells), t.results[k].recommendation, root.SOWEngine.VERDICT_INFO[t.results[k].verdict].label]);
      const l = label(t, k); if (!byLabel.has(l)) byLabel.set(l, []); byLabel.get(l).push(st);
    }));
    const optRows = [head(['Option', 'Level', ...statHead])];
    byLabel.forEach((teamStats, l) => {
      optRows.push([l, 'Participants', ...MEASURES.flatMap(([m]) => statCells(describe(cells.filter(c => c.label === l).map(c => c.v[m]))))]);
      optRows.push([l, 'Team means', ...MEASURES.flatMap((_, i) => statCells(describe(teamStats.map(s => s[i].mean))))]);
    });

    const overview = [
      [{ h: 'SO-WhaT class statistics' }], ['Class', meta.name], ['Class code', code],
      ['Decision', free ? 'Each team chose its own' : meta.title], ['Downloaded', new Date().toISOString().slice(0, 10)],
      ['Teams in the class', teams.length], ['Teams with results', done.length],
      ['Participants who joined (all teams)', teams.reduce((s, t) => s + t.members, 0)], ['Participants with scores (n)', people.length], [],
      [{ h: 'How the numbers are calculated' }],
      ['S, W, O, T', 'For each person, the average of the 0 to 3 scores they gave to the factors in that category.'],
      ['Overall', 'The SO-WhaT recommendation formula applied to one person’s own S, W, O and T. Runs from -1 to +1.'],
      ['Team score', 'The formula applied to the whole team’s averages, as shown on the Results screen. The formula is not linear, so this can differ from the mean of the Overall column.'],
      ['SD and SE', 'SD is the sample standard deviation (n - 1). SE is SD divided by the square root of n. Both are blank when n is below 2.'], [],
      [{ h: 'Before you test for differences' }],
      ['MANOVA', 'Use the Participants sheet with S, W, O and T as the dependent variables. Leave out Overall: it is calculated from the other four.'],
      ...(comp ? [['Comparing options', 'The same people scored every option, so use repeated-measures MANOVA and paired t-tests. The Participants wide sheet is laid out for both.']] : []),
      ['Teams', 'Teammates scored the same list of factors, so their scores are not fully independent. Include team as a factor, or compare the team means.'],
      ['Variances', 'A t-test compares means. To compare variances, use Levene’s or the Brown-Forsythe test.']
    ];
    if (old.length) overview.push([], [{ h: 'Missing participant data' }], ['Teams', old.map(t => t.team).join(', ')], ['Why', 'These teams started before participant statistics were added and were told that only team averages are shared, so their n, SD and SE are blank.']);

    const sheets = [
      { name: 'Overview', widths: [36, 110], rows: overview },
      { name: 'Team statistics', widths: [18, 24, 8], rows: teamRows, freeze: true },
      { name: 'Option statistics', widths: [24, 14], rows: optRows, freeze: true },
      { name: 'Participants', widths: [12, 18, 24], freeze: true, rows: [head(['Participant', 'Team', 'Option', ...MEASURES.map(m => m[1])]), ...cells.map(c => [c.id, c.team.team, c.label, ...MEASURES.map(([m]) => c.v[m])])] }
    ];
    if (comp) {
      const ks = Object.keys(meta.options).sort();
      sheets.push({ name: 'Participants wide', widths: [12, 18], freeze: true, rows: [
        head(['Participant', 'Team', ...ks.flatMap(k => MEASURES.map(m => meta.options[k] + ' ' + m[1]))]),
        ...people.map(x => [x.id, x.team.team, ...ks.flatMap(k => MEASURES.map(([m]) => (x.p[k] || {})[m]))])] });
    }
    const fr = [head(['Team', 'Option', 'Category', 'Factor', 'Mean', 'Spread (population SD)'])];
    done.forEach(t => Object.values(t.factors || {}).forEach(f => { if (t.results[f.o]) fr.push([t.team, label(t, f.o), root.SOWEngine.CATEGORY_NAMES[f.c], f.t, f.avg, f.sd]); }));
    sheets.push({ name: 'Factors', widths: [18, 24, 14, 60, 10, 22], rows: fr, freeze: true });
    return sheets;
  }

  // ------------------------------------------------------------ .xlsx writer
  const xml = s => String(s).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g, '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const colName = i => (i >= 26 ? colName(Math.floor(i / 26) - 1) : '') + String.fromCharCode(65 + i % 26);
  function cell(v, r, c) {
    if (v == null || v === '') return '';
    const ref = colName(c) + (r + 1), isHead = typeof v === 'object', val = isHead ? v.h : v;
    if (typeof val === 'number') return `<c r="${ref}"${Number.isInteger(val) ? '' : ' s="2"'}><v>${val}</v></c>`;
    return `<c r="${ref}" t="inlineStr"${isHead ? ' s="1"' : ''}><is><t xml:space="preserve">${xml(val)}</t></is></c>`; // text, so never run as a formula
  }
  function sheetXml(s) {
    const cols = Math.max(1, ...s.rows.map(r => r.length));
    return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetViews><sheetView workbookViewId="0">${s.freeze ? '<pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/>' : ''}</sheetView></sheetViews><cols>${Array.from({ length: cols }, (_, i) => `<col min="${i + 1}" max="${i + 1}" width="${s.widths[i] || 19}" customWidth="1"/>`).join('')}</cols><sheetData>${s.rows.map((row, r) => `<row r="${r + 1}">${row.map((v, c) => cell(v, r, c)).join('')}</row>`).join('')}</sheetData></worksheet>`;
  }
  const CRC = Array.from({ length: 256 }, (_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xEDB88320 ^ (n >>> 1) : n >>> 1; return n >>> 0; });
  const crc32 = b => { let c = 0xFFFFFFFF; for (const x of b) c = CRC[(c ^ x) & 255] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; };
  function zip(files) { // stored, not compressed
    const enc = new TextEncoder(), parts = [], dir = []; let at = 0;
    const bytes = (...f) => { const a = []; f.forEach(([v, n]) => { for (let i = 0; i < n; i++) a.push((v >>> (8 * i)) & 255); }); return Uint8Array.from(a); };
    const put = b => { parts.push(b); at += b.length; };
    files.forEach(([name, text]) => {
      const n = enc.encode(name), d = enc.encode(text), start = at;
      const common = [[20, 2], [0x0800, 2], [0, 2], [0, 2], [0x21, 2], [crc32(d), 4], [d.length, 4], [d.length, 4], [n.length, 2], [0, 2]];
      put(bytes([0x04034b50, 4], ...common)); put(n); put(d);
      dir.push(bytes([0x02014b50, 4], [20, 2], ...common, [0, 2], [0, 2], [0, 2], [0, 4], [start, 4]), n);
    });
    const start = at; dir.forEach(put);
    put(bytes([0x06054b50, 4], [0, 4], [files.length, 2], [files.length, 2], [at - start, 4], [start, 4], [0, 2]));
    const out = new Uint8Array(at); let o = 0; parts.forEach(p => { out.set(p, o); o += p.length; });
    return out;
  }
  function make(sheets) {
    const H = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>', P = 'http://schemas.openxmlformats.org/', R = P + 'officeDocument/2006/relationships', T = 'application/vnd.openxmlformats-officedocument.spreadsheetml.';
    return zip([
      ['[Content_Types].xml', `${H}<Types xmlns="${P}package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="${T}sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="${T}styles+xml"/>${sheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="${T}worksheet+xml"/>`).join('')}</Types>`],
      ['_rels/.rels', `${H}<Relationships xmlns="${P}package/2006/relationships"><Relationship Id="rId1" Type="${R}/officeDocument" Target="xl/workbook.xml"/></Relationships>`],
      ['xl/workbook.xml', `${H}<workbook xmlns="${P}spreadsheetml/2006/main" xmlns:r="${R}"><sheets>${sheets.map((s, i) => `<sheet name="${xml(s.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets></workbook>`],
      ['xl/_rels/workbook.xml.rels', `${H}<Relationships xmlns="${P}package/2006/relationships">${sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="${R}/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}<Relationship Id="rId${sheets.length + 1}" Type="${R}/styles" Target="styles.xml"/></Relationships>`],
      ['xl/styles.xml', `${H}<styleSheet xmlns="${P}spreadsheetml/2006/main"><numFmts count="1"><numFmt numFmtId="164" formatCode="0.000"/></numFmts><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FFE8E8FD"/></patternFill></fill></fills><borders count="1"><border/></borders><cellStyleXfs count="1"><xf/></cellStyleXfs><cellXfs count="3"><xf/><xf fontId="1" fillId="2" applyFont="1" applyFill="1"/><xf numFmtId="164" applyNumberFormat="1"/></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`],
      ...sheets.map((s, i) => [`xl/worksheets/sheet${i + 1}.xml`, sheetXml(s)])
    ]);
  }

  root.SOWXlsx = { describe, classSheets, make };
  if (typeof module !== 'undefined' && module.exports) { root.SOWEngine = root.SOWEngine || require('./engine.js'); module.exports = root.SOWXlsx; }
})(typeof window !== 'undefined' ? window : globalThis);
