'use strict';
// Importers for institutional datasets (PRD section 14): admissions, pensions, costs and capacity.
// They validate and summarize the files and can join them into the history that `validate` reads, plus the
// assumptions that can be DERIVED from the data (unit cost, fixed cost, seats). Derived values are proposals:
// the user confirms them. Willingness to pay and market size are never derived here.
//
// Money contract: tuition, cost amounts and the horizon must refer to the same period (one row = one period).
const fs = require('fs');

const SCHEMAS = {
  admissions: {
    required: ['period', 'career', 'applicants', 'admitted', 'enrolled'], optional: [], text: ['period', 'career'],
    key: ['period', 'career'],
    check(r, where) {
      if (r.admitted > r.applicants) throw new RangeError(`${where}: admitted (${r.admitted}) is above applicants (${r.applicants})`);
      if (r.enrolled > r.admitted) throw new RangeError(`${where}: enrolled (${r.enrolled}) is above admitted (${r.admitted})`);
    }
  },
  pensions: {
    required: ['period', 'career', 'tuition'], optional: ['discount_pct', 'scholarship_students'], text: ['period', 'career'],
    key: ['period', 'career'],
    check(r, where) {
      if (!(r.tuition > 0)) throw new RangeError(`${where}: tuition must be greater than 0`);
      if (r.discount_pct !== undefined && (r.discount_pct < 0 || r.discount_pct > 100)) throw new RangeError(`${where}: discount_pct must be between 0 and 100`);
    }
  },
  costs: {
    required: ['period', 'career', 'category', 'type', 'amount'], optional: [], text: ['period', 'career', 'category', 'type'],
    key: null,
    check(r, where) {
      if (!['fixed', 'variable'].includes(r.type)) throw new RangeError(`${where}: type must be fixed or variable, got "${r.type}"`);
    }
  },
  capacity: {
    required: ['period', 'career', 'seats'], optional: ['campus', 'occupied'], text: ['period', 'career', 'campus'],
    key: ['period', 'career', 'campus'],
    check(r, where) {
      if (!(r.seats > 0)) throw new RangeError(`${where}: seats must be greater than 0`);
    }
  }
};
const NON_NEGATIVE = ['applicants', 'admitted', 'enrolled', 'tuition', 'amount', 'seats', 'occupied', 'scholarship_students', 'discount_pct'];

/** Splits one line honouring double quotes ("Ingenieria, Civil"). */
function splitLine(line, delimiter) {
  const out = [];
  let cur = '';
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (quoted) {
      if (ch === '"' && line[i + 1] === '"') { cur += '"'; i++; } else if (ch === '"') quoted = false; else cur += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === delimiter) { out.push(cur); cur = ''; } else cur += ch;
  }
  out.push(cur);
  return out.map(c => c.trim());
}

/** Parses one dataset. Returns the rows (typed) in file order. Every error names the line. */
function parseDataset(kind, text, source = kind) {
  const schema = SCHEMAS[kind];
  if (!schema) throw new RangeError(`unknown dataset "${kind}". Use ${Object.keys(SCHEMAS).join(', ')}`);
  const lines = text.replace(/^﻿/, '').split(/\r?\n/).filter(l => l.trim() !== '' && !l.trim().startsWith('#'));
  if (lines.length < 2) throw new RangeError(`${source}: need a header row and at least one data row`);
  const delimiter = [',', ';', '\t'].find(d => lines[0].includes(d)) || ',';
  const header = splitLine(lines[0], delimiter).map(h => h.toLowerCase());
  const allowed = [...schema.required, ...schema.optional];
  for (const h of header) if (!allowed.includes(h)) throw new RangeError(`${source}: unknown column "${h}". Allowed: ${allowed.join(', ')}`);
  for (const h of schema.required) if (!header.includes(h)) throw new RangeError(`${source}: the "${h}" column is required`);
  const seen = new Map();
  const rows = lines.slice(1).map((line, i) => {
    const where = `${source}, line ${i + 2}`;
    const cells = splitLine(line, delimiter);
    if (cells.length !== header.length) throw new RangeError(`${where}: ${cells.length} fields, expected ${header.length}`);
    const row = {};
    header.forEach((h, k) => {
      if (schema.text.includes(h)) {
        if (cells[k] === '' && schema.required.includes(h)) throw new RangeError(`${where}: "${h}" is empty`);
        row[h] = h === 'type' ? cells[k].toLowerCase() : cells[k];
      } else {
        if (cells[k] === '' && !schema.required.includes(h)) return; // optional numeric left empty
        const v = Number(cells[k]);
        if (cells[k] === '' || !Number.isFinite(v)) throw new RangeError(`${where}: ${h} "${cells[k]}" is not a number`);
        if (NON_NEGATIVE.includes(h) && v < 0) throw new RangeError(`${where}: ${h} must be >= 0`);
        row[h] = v;
      }
    });
    schema.check(row, where);
    if (schema.key) {
      const k = schema.key.map(f => row[f] === undefined ? '' : row[f]).join('\u0000');
      if (seen.has(k)) throw new RangeError(`${where}: duplicate ${schema.key.join(' + ')} (first at line ${seen.get(k)})`);
      seen.set(k, i + 2);
    }
    return row;
  });
  return rows;
}

function loadDataset(kind, file) {
  let text;
  try { text = fs.readFileSync(file, 'utf8'); } catch (e) { throw new RangeError(`cannot read ${file}: ${e.message}`); }
  return parseDataset(kind, text, file);
}

function summarizeDataset(kind, rows) {
  const periods = [...new Set(rows.map(r => r.period))];
  const careers = [...new Set(rows.map(r => r.career))];
  const sum = f => rows.reduce((s, r) => s + (r[f] || 0), 0);
  const out = { dataset: kind, rows: rows.length, periods, careers };
  if (kind === 'admissions') Object.assign(out, { applicants: sum('applicants'), admitted: sum('admitted'), enrolled: sum('enrolled') });
  if (kind === 'pensions') Object.assign(out, { tuition_min: Math.min(...rows.map(r => r.tuition)), tuition_max: Math.max(...rows.map(r => r.tuition)) });
  if (kind === 'costs') Object.assign(out, { fixed_total: rows.filter(r => r.type === 'fixed').reduce((s, r) => s + r.amount, 0), variable_total: rows.filter(r => r.type === 'variable').reduce((s, r) => s + r.amount, 0), categories: [...new Set(rows.map(r => r.category))] });
  if (kind === 'capacity') Object.assign(out, { seats: sum('seats'), campuses: [...new Set(rows.map(r => r.campus).filter(Boolean))] });
  return out;
}

/**
 * Joins admissions and pensions for one career into the history `validate` reads, in the file order of
 * admissions (which must be chronological). price = tuition x (1 - discount_pct/100): the average price paid.
 * Optional costs and capacity give derived assumptions for the same career.
 */
function buildHistory({ admissions, pensions, costs, capacity, career, marketSize }) {
  if (!career) throw new RangeError('--career is required: the history is built for one career at a time');
  const adm = admissions.filter(r => r.career === career);
  if (adm.length === 0) throw new RangeError(`no admissions rows for career "${career}". Careers in the file: ${[...new Set(admissions.map(r => r.career))].join(', ')}`);
  const pen = new Map(pensions.filter(r => r.career === career).map(r => [r.period, r]));
  const history = [];
  const skipped = [];
  for (const a of adm) {
    const p = pen.get(a.period);
    if (!p) { skipped.push(a.period); continue; }
    const discount = p.discount_pct === undefined ? 0 : p.discount_pct;
    history.push({ period: a.period, career, price: Math.round(p.tuition * (1 - discount / 100) * 1e6) / 1e6, enrolled: a.enrolled, ...(marketSize === undefined ? {} : { market_size: marketSize }) });
  }
  if (history.length === 0) throw new RangeError(`no period of "${career}" appears in both admissions and pensions`);
  const derived = { source: 'Derived from the imported files for the latest joined period. Confirm each value before using it as an assumption.', period: history[history.length - 1].period };
  if (costs) {
    const last = derived.period;
    const rows = costs.filter(r => r.career === career && r.period === last);
    const enrolled = history[history.length - 1].enrolled;
    if (rows.length) {
      const variable = rows.filter(r => r.type === 'variable').reduce((s, r) => s + r.amount, 0);
      const fixed = rows.filter(r => r.type === 'fixed').reduce((s, r) => s + r.amount, 0);
      derived.fixedCost = fixed;
      if (enrolled > 0) derived.unitCost = Math.round((variable / enrolled) * 1e6) / 1e6;
      else derived.unitCostNote = 'No enrolled students in the latest period: variable cost per student cannot be derived.';
    } else derived.costsNote = `No costs rows for ${career} in ${last}.`;
  }
  if (capacity) {
    const rows = capacity.filter(r => r.career === career && r.period === derived.period);
    if (rows.length) {
      derived.capacity = rows.reduce((s, r) => s + r.seats, 0);
      const occ = rows.filter(r => r.occupied !== undefined);
      if (occ.length === rows.length) derived.occupied = occ.reduce((s, r) => s + r.occupied, 0);
    } else derived.capacityNote = `No capacity rows for ${career} in ${derived.period}.`;
  }
  return { history, skipped, derived };
}

function historyToCsv(history) {
  const cols = ['period', 'career', 'price', 'enrolled', ...(history.some(h => h.market_size !== undefined) ? ['market_size'] : [])];
  const q = v => (/[",\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : String(v));
  return [cols.join(','), ...history.map(h => cols.map(c => q(h[c])).join(','))].join('\n') + '\n';
}

module.exports = { SCHEMAS, parseDataset, loadDataset, summarizeDataset, buildHistory, historyToCsv, splitLine };
