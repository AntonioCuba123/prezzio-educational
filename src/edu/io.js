'use strict';
// Input and output: CSV/JSON import of student records, policy and scenario specs, CSV/JSON export.
const fs = require('fs');

/** CSV with a header. Required column: wtp. Optional: income, budget, merit (merit in 0-1). */
function parseStudentsCsv(text, source = 'students file') {
  const lines = text.replace(/^﻿/, '').split(/\r?\n/).filter(l => l.trim() !== '');
  if (lines.length < 3) throw new RangeError(`${source}: need a header and at least 2 records`);
  const delimiter = lines[0].includes(',') ? ',' : lines[0].includes(';') ? ';' : ',';
  const header = lines[0].split(delimiter).map(h => h.trim().toLowerCase());
  const allowed = ['wtp', 'income', 'budget', 'merit'];
  for (const h of header) if (!allowed.includes(h)) throw new RangeError(`${source}: unknown column "${h}". Allowed: ${allowed.join(', ')}`);
  if (!header.includes('wtp')) throw new RangeError(`${source}: the "wtp" column is required`);
  return lines.slice(1).map((line, i) => {
    const cells = line.split(delimiter);
    if (cells.length !== header.length) throw new RangeError(`${source}: line ${i + 2} has ${cells.length} fields, expected ${header.length}`);
    const rec = {};
    header.forEach((h, k) => {
      const v = Number(cells[k].trim());
      if (cells[k].trim() === '' || !Number.isFinite(v)) throw new RangeError(`${source}: line ${i + 2}, column ${h}: "${cells[k]}" is not a number`);
      rec[h] = v;
    });
    return rec;
  });
}

function loadStudents(file) {
  let text;
  try { text = fs.readFileSync(file, 'utf8'); } catch (e) { throw new RangeError(`cannot read ${file}: ${e.message}`); }
  if (file.toLowerCase().endsWith('.json')) {
    let data;
    try { data = JSON.parse(text); } catch (e) { throw new RangeError(`${file}: invalid JSON: ${e.message}`); }
    if (!Array.isArray(data)) throw new RangeError(`${file}: expected a JSON array of records`);
    return data;
  }
  return parseStudentsCsv(text, file);
}

const pctNum = (s, name) => {
  const v = Number(s);
  if (s === '' || !Number.isFinite(v)) throw new RangeError(`${name}: "${s}" is not a number`);
  return v / 100;
};

/** "name:target:discount%:eligible%", e.g. need30:need:30:40. For target all, eligible% may be omitted. */
function parsePolicy(spec) {
  const parts = spec.split(':');
  const [name, target, discount, eligible] = parts;
  if (!name || !target || parts.length < 3 || parts.length > 4) throw new RangeError(`policy "${spec}": use name:target:discount%[:eligible%] (target: all, need, merit)`);
  if (target !== 'all' && eligible === undefined) throw new RangeError(`policy "${spec}": target ${target} needs the eligible share, name:${target}:discount%:eligible%`);
  return { name, target, discount: pctNum(discount, `policy ${name} discount`), eligibleShare: eligible === undefined ? 1 : pctNum(eligible, `policy ${name} eligible`) };
}

/** "name:incomeShock%:costShock%", e.g. adverse:-10:5. */
function parseScenario(spec) {
  const parts = spec.split(':');
  if (parts.length !== 3 || !parts[0]) throw new RangeError(`scenario "${spec}": use name:incomeShock%:costShock%, e.g. adverse:-10:5`);
  return { name: parts[0], incomeShock: pctNum(parts[1], `scenario ${parts[0]} income shock`), costShock: pctNum(parts[2], `scenario ${parts[0]} cost shock`) };
}

function parsePair(s, name) {
  const p = String(s).split(',').map(Number);
  if (p.length !== 2 || p.some(x => !Number.isFinite(x))) throw new RangeError(`${name}: use MIN,MAX, got "${s}"`);
  return { min: p[0], max: p[1] };
}

const CSV_COLUMNS = ['scenario', 'policy', 'price'];
const CSV_METRICS = ['applicants', 'enrolled', 'recipients', 'gross', 'scholarshipCost', 'revenue', 'variableCost', 'profit'];

function toCsv(result) {
  const head = [...CSV_COLUMNS];
  for (const m of CSV_METRICS) head.push(`${m}_mean`);
  head.push('enrolled_p5', 'enrolled_p95', 'profit_p5', 'profit_p95', 'conversion', 'occupancy', 'prob_loss', 'elasticity', 'break_even_students', 'access_t1', 'access_t2', 'access_t3');
  const num = v => (v === null || v === undefined ? '' : String(Math.round(v * 1e6) / 1e6));
  const rows = result.cells.map(c => [
    c.scenario, c.policy, c.price,
    ...CSV_METRICS.map(m => num(c.metrics[m].mean)),
    num(c.metrics.enrolled.p5), num(c.metrics.enrolled.p95), num(c.metrics.profit.p5), num(c.metrics.profit.p95),
    num(c.conversion), num(c.occupancy), num(c.probLoss), num(c.elasticity), num(c.breakEvenStudents),
    num(c.metrics.access1.mean), num(c.metrics.access2.mean), num(c.metrics.access3.mean)
  ].join(','));
  return [head.join(','), ...rows].join('\n') + '\n';
}

/** Writes the result (with its parameters, version and seed) as JSON or CSV by extension. CSV also gets a .meta.json. */
function exportResult(file, result) {
  if (file.toLowerCase().endsWith('.csv')) {
    fs.writeFileSync(file, toCsv(result));
    fs.writeFileSync(file.replace(/\.csv$/i, '') + '.meta.json', JSON.stringify(result.meta, null, 2) + '\n');
  } else if (file.toLowerCase().endsWith('.json')) {
    fs.writeFileSync(file, JSON.stringify(result, null, 2) + '\n');
  } else {
    throw new RangeError('--out must end in .csv or .json');
  }
}

module.exports = { parseStudentsCsv, loadStudents, parsePolicy, parseScenario, parsePair, toCsv, exportResult };
