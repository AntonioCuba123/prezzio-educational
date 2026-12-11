// Parsing of observed willingness-to-pay (WTP) responses from CSV / plain text.

const DELIMITERS = [',', ';', '\t'];

/** Splits a line on `delimiter`, ignoring delimiters inside "quoted" fields ("" is an escaped quote). */
function splitQuoted(line, delimiter) {
  const cells = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (inQuotes) {
      if (ch === '"' && line[i + 1] === '"') { cur += '"'; i++; }
      else if (ch === '"') inQuotes = false;
      else cur += ch;
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === delimiter) {
      cells.push(cur); cur = '';
    } else {
      cur += ch;
    }
  }
  cells.push(cur);
  return cells;
}

function detectDelimiter(line) {
  let best = null;
  let bestCount = 0;
  for (const d of DELIMITERS) {
    const count = splitQuoted(line, d).length - 1;
    if (count > bestCount) { best = d; bestCount = count; }
  }
  return best; // null => single column
}

function splitRow(line, delimiter) {
  const cells = delimiter ? splitQuoted(line, delimiter) : [line.replace(/^"(.*)"$/, '$1')];
  return cells.map(c => c.trim());
}

/** Converts "$1,200.50", "€ 9", "12" ... to a number; NaN if it is not numeric. */
function toNumber(cell, delimiter) {
  let t = cell.replace(/[$€£¥\s]/g, '');
  if (delimiter !== ',') t = t.replace(/,/g, ''); // comma is a thousands separator unless it delimits columns
  if (t === '' || !/^[+-]?(\d+\.?\d*|\.\d+)$/.test(t)) return NaN;
  return Number(t);
}

/**
 * Parses WTP responses ("what is the most you would pay?") from CSV or plain text.
 *
 * - One value per line, or several columns (comma, semicolon or tab separated).
 * - An optional header row is detected automatically.
 * - Currency symbols ($ € £ ¥) and spaces are ignored. Blank lines and `#` comments are skipped.
 *
 * @param {string} text - File contents
 * @param {object} [options]
 * @param {string|number} [options.column] - Column name (needs a header) or 1-based index.
 *   Required when the file has several columns and none is named "wtp".
 * @returns {{values: number[], column: string, skipped: number}} `skipped` counts rows that
 *   were not a positive number.
 */
function parseWtpCsv(text, options = {}) {
  if (typeof text !== 'string') throw new TypeError('parseWtpCsv expects the file contents as a string');
  const lines = text.replace(/^﻿/, '').split(/\r?\n/).map(l => l.trim()).filter(l => l && !l.startsWith('#'));
  if (lines.length === 0) throw new Error('The file has no data');

  const delimiter = detectDelimiter(lines[0]);
  const rows = lines.map(l => splitRow(l, delimiter));
  const width = rows[0].length;

  // Header: the first row has no numeric cell at all
  const hasHeader = rows[0].every(c => Number.isNaN(toNumber(c, delimiter)));
  const header = hasHeader ? rows[0] : null;

  // Choose the column
  let index;
  const { column } = options;
  if (column !== undefined) {
    if (typeof column === 'number' || /^\d+$/.test(String(column))) {
      index = Number(column) - 1;
      if (!Number.isInteger(index) || index < 0 || index >= width) {
        throw new RangeError(`Column ${column} does not exist (the file has ${width} column${width === 1 ? '' : 's'})`);
      }
    } else {
      if (!header) throw new Error(`Cannot select column "${column}": the file has no header row`);
      index = header.findIndex(h => h.toLowerCase() === String(column).toLowerCase());
      if (index === -1) throw new Error(`Column "${column}" not found. Columns: ${header.join(', ')}`);
    }
  } else if (width === 1) {
    index = 0;
  } else {
    index = header ? header.findIndex(h => h.toLowerCase() === 'wtp') : -1;
    if (index === -1) {
      throw new Error(`The file has ${width} columns; choose one with --wtp-col (name${header ? `: ${header.join(', ')}` : ''} or 1-based index)`);
    }
  }

  const dataRows = hasHeader ? rows.slice(1) : rows;
  const values = [];
  let skipped = 0;
  for (const row of dataRows) {
    const n = toNumber(row[index] ?? '', delimiter);
    if (Number.isFinite(n) && n > 0) values.push(n); else skipped++;
  }
  if (values.length === 0) throw new Error('No positive numeric values found in the selected column');

  return { values, column: header ? header[index] : String(index + 1), skipped };
}

// ---- Pricing surveys: Gabor-Granger and Van Westendorp --------------------------------------

const YES_ANSWERS = new Set(['1', 'y', 'yes', 'true', 't', 'si', 'sí', 'buy']);
const NO_ANSWERS = new Set(['0', 'n', 'no', 'false', 'f', '']); // an empty cell counts as "no"
const round2 = x => Math.round(x * 100) / 100;

/** Reads a delimited file with a header row; both survey formats need to know their columns. */
function readTable(text, what) {
  if (typeof text !== 'string') throw new TypeError(`${what} expects the file contents as a string`);
  const lines = text.replace(/^﻿/, '').split(/\r?\n/).map(l => l.trim()).filter(l => l && !l.startsWith('#'));
  if (lines.length < 2) throw new Error('The file needs a header row and at least one respondent');
  const delimiter = detectDelimiter(lines[0]);
  if (!delimiter) throw new Error('The file needs several columns (comma, semicolon or tab separated)');
  const rows = lines.map(l => splitRow(l, delimiter));
  return { header: rows[0], rows: rows.slice(1), delimiter };
}

/**
 * Parses a Gabor-Granger survey: each respondent said yes or no to a series of prices.
 *
 * Two layouts are accepted (header row required):
 *  - wide: one row per respondent, one column per price level (the header is the price: 20, $30, ...),
 *    cells yes/no, y/n, 1/0 or true/false (an empty cell counts as "no"). Other columns (e.g. an id) are ignored.
 *  - long: one row per answer, with columns `respondent` (or id), `price` and `answer` (or buy, yes, response).
 *
 * A respondent's willingness to pay is the highest price they accepted, so the simulated demand at every
 * tested price equals the share of respondents who said yes at that price or higher. Someone who rejected
 * every price is counted at half the lowest price (they would not buy at any tested price).
 *
 * @param {string} text
 * @returns {{values: number[], n: number, skipped: number, inconsistent: number, levels: number[], demand: object[], layout: string}}
 *   `inconsistent`: respondents who said no to a price and yes to a higher one. `demand`: [{price, share}].
 */
function parseGaborGranger(text) {
  const { header, rows, delimiter } = readTable(text, 'parseGaborGranger');
  const answerOf = cell => {
    const t = cell.trim().toLowerCase();
    return YES_ANSWERS.has(t) ? true : NO_ANSWERS.has(t) ? false : undefined;
  };
  const respondents = []; // Map(price -> boolean)
  let skipped = 0;
  let layout;

  const iPrice = header.findIndex(h => /^(price|precio)$/i.test(h));
  if (iPrice !== -1) {
    layout = 'long';
    const iId = header.findIndex(h => /^(respondent|resp|id|participant|user)/i.test(h));
    const iAns = header.findIndex(h => /^(answer|buy|yes|response|purchase|would|accept)/i.test(h));
    if (iId === -1 || iAns === -1) throw new Error(`Long layout needs columns respondent, price and answer. Columns: ${header.join(', ')}`);
    const byId = new Map();
    for (const row of rows) {
      const price = toNumber(row[iPrice] ?? '', delimiter);
      const ans = answerOf(row[iAns] ?? '');
      const id = (row[iId] ?? '').trim();
      if (!(price > 0) || ans === undefined || id === '') { skipped++; continue; }
      if (!byId.has(id)) byId.set(id, new Map());
      byId.get(id).set(price, ans);
    }
    respondents.push(...byId.values());
  } else {
    layout = 'wide';
    const priceCols = [];
    header.forEach((h, i) => { const n = toNumber(h, delimiter); if (n > 0) priceCols.push({ i, price: n }); });
    if (priceCols.length < 2) throw new Error(`Wide layout needs at least two columns named after a price (20, 30, ...). Columns: ${header.join(', ')}`);
    for (const row of rows) {
      const answers = priceCols.map(c => answerOf(row[c.i] ?? ''));
      if (answers.some(a => a === undefined) || priceCols.every(c => (row[c.i] ?? '').trim() === '')) { skipped++; continue; }
      respondents.push(new Map(priceCols.map((c, k) => [c.price, answers[k]])));
    }
  }
  if (respondents.length === 0) throw new Error('No valid respondents found');

  const levels = [...new Set(respondents.flatMap(r => [...r.keys()]))].sort((a, b) => a - b);
  const lowest = levels[0];
  const values = [];
  let inconsistent = 0;
  for (const r of respondents) {
    const prices = [...r.keys()].sort((a, b) => a - b);
    const yes = prices.filter(x => r.get(x));
    if (yes.length > 0) {
      const top = yes[yes.length - 1];
      if (prices.some(x => x < top && !r.get(x))) inconsistent++;
      values.push(top);
    } else {
      values.push(lowest / 2);
    }
  }
  const n = values.length;
  const demand = levels.map(price => ({ price, share: values.filter(v => v >= price).length / n }));
  return { values, n, skipped, inconsistent, levels, demand, layout };
}

/** Where two curves cross on a price grid (linear interpolation); null if they never do. */
function crossing(grid, f, g) {
  for (let k = 0; k < grid.length; k++) {
    const d = f[k] - g[k];
    if (d === 0) return grid[k];
    if (k + 1 < grid.length) {
      const d2 = f[k + 1] - g[k + 1];
      if (d * d2 < 0) return grid[k] + (grid[k + 1] - grid[k]) * d / (d - d2);
    }
  }
  return null;
}

/**
 * Parses a Van Westendorp price sensitivity survey: each respondent gives four prices
 * (too cheap, cheap / bargain, expensive, too expensive). Header row required; columns are found by name
 * ("too cheap", "cheap", "expensive", "too expensive"; spaces, _ and - are ignored; "bargain" = cheap).
 *
 * Returns the four classic price points and the range of acceptable prices (PMC to PME). Respondents whose
 * answers are not in order (too cheap <= cheap <= expensive <= too expensive) are excluded and counted.
 * For the simulator, a respondent's willingness to pay is the midpoint between "expensive" and "too expensive":
 * below it they buy, above it they hesitate and then walk away.
 *
 * @param {string} text
 * @returns {{values: number[], n: number, skipped: number, inconsistent: number, points: {pmc: number|null, opp: number|null, ipp: number|null, pme: number|null}, range: {min: number|null, max: number|null}}}
 */
function parseVanWestendorp(text) {
  const { header, rows, delimiter } = readTable(text, 'parseVanWestendorp');
  const norm = h => h.toLowerCase().replace(/[^a-z]/g, '');
  const find = test => header.findIndex(h => test(norm(h)));
  const idx = {
    tooCheap: find(h => h.includes('toocheap')),
    cheap: find(h => (h.includes('cheap') || h.includes('bargain')) && !h.includes('too')),
    expensive: find(h => h.includes('expensive') && !h.includes('too')),
    tooExpensive: find(h => h.includes('tooexpensive'))
  };
  const missing = Object.keys(idx).filter(k => idx[k] === -1);
  if (missing.length) throw new Error(`Missing column(s) for: ${missing.join(', ')}. Expected too cheap, cheap, expensive, too expensive. Columns: ${header.join(', ')}`);

  const answers = [];
  let skipped = 0;
  let inconsistent = 0;
  for (const row of rows) {
    const a = ['tooCheap', 'cheap', 'expensive', 'tooExpensive'].map(k => toNumber(row[idx[k]] ?? '', delimiter));
    if (a.some(v => !Number.isFinite(v) || v < 0)) { skipped++; continue; }
    if (!(a[0] <= a[1] && a[1] <= a[2] && a[2] <= a[3]) || a[3] <= 0) { inconsistent++; continue; }
    answers.push(a);
  }
  const n = answers.length;
  if (n === 0) throw new Error('No respondent gave four answers in a sensible order');

  const grid = [...new Set(answers.flat())].sort((a, b) => a - b);
  const share = test => grid.map(p => answers.filter(a => test(a, p)).length / n);
  const tooCheap = share((a, p) => a[0] >= p);
  const notCheap = share((a, p) => a[1] < p);
  const expensive = share((a, p) => a[2] <= p);
  const notExpensive = share((a, p) => a[2] > p);
  const tooExpensive = share((a, p) => a[3] <= p);
  const cheap = share((a, p) => a[1] >= p);
  const r = x => (x === null ? null : round2(x));
  const points = {
    pmc: r(crossing(grid, tooCheap, notCheap)),
    opp: r(crossing(grid, tooCheap, tooExpensive)),
    ipp: r(crossing(grid, cheap, expensive)),
    pme: r(crossing(grid, tooExpensive, notExpensive))
  };
  const values = answers.map(a => (a[2] + a[3]) / 2);
  return { values, n, skipped, inconsistent, points, range: { min: points.pmc, max: points.pme } };
}

module.exports = { parseWtpCsv, parseGaborGranger, parseVanWestendorp };
