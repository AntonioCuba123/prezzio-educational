'use strict';
// Backtesting (PRD section 16): calibrate the uniform-WTP model on the earlier periods of a history, predict the
// held-out periods with the engine, and compare with simple benchmarks (last value, mean, linear and logit in price).
// It checks whether the model predicts enrollment out of sample; it does not identify causal effects.
const fs = require('fs');
const engine = require('./engine');
const { splitLine } = require('./importers');

/** History CSV: period, price, enrolled, optional market_size and career. Rows must be in chronological order. */
function parseHistory(text, source = 'history', defaultMarketSize) {
  const lines = text.replace(/^﻿/, '').split(/\r?\n/).filter(l => l.trim() !== '' && !l.trim().startsWith('#'));
  if (lines.length < 2) throw new RangeError(`${source}: need a header row and data rows`);
  const delimiter = [',', ';', '\t'].find(d => lines[0].includes(d)) || ',';
  const header = splitLine(lines[0], delimiter).map(h => h.toLowerCase());
  const allowed = ['period', 'career', 'price', 'enrolled', 'market_size'];
  for (const h of header) if (!allowed.includes(h)) throw new RangeError(`${source}: unknown column "${h}". Allowed: ${allowed.join(', ')}`);
  for (const h of ['period', 'price', 'enrolled']) if (!header.includes(h)) throw new RangeError(`${source}: the "${h}" column is required`);
  const rows = lines.slice(1).map((line, i) => {
    const where = `${source}, line ${i + 2}`;
    const cells = splitLine(line, delimiter);
    if (cells.length !== header.length) throw new RangeError(`${where}: ${cells.length} fields, expected ${header.length}`);
    const r = {};
    header.forEach((h, k) => {
      if (h === 'period' || h === 'career') { r[h] = cells[k]; return; }
      const v = Number(cells[k]);
      if (cells[k] === '' || !Number.isFinite(v)) throw new RangeError(`${where}: ${h} "${cells[k]}" is not a number`);
      r[h] = v;
    });
    if (r.period === '') throw new RangeError(`${where}: period is empty`);
    if (!(r.price > 0)) throw new RangeError(`${where}: price must be greater than 0`);
    if (r.enrolled < 0) throw new RangeError(`${where}: enrolled must be >= 0`);
    const market = r.market_size !== undefined ? r.market_size : defaultMarketSize;
    if (market === undefined) throw new RangeError(`${where}: no market size. Give a market_size column or --market-size (your assumption)`);
    if (!Number.isInteger(market) || market <= 0) throw new RangeError(`${where}: market size must be a positive integer`);
    if (r.enrolled > market) throw new RangeError(`${where}: enrolled (${r.enrolled}) is above the market size (${market})`);
    return { period: r.period, career: r.career, price: r.price, enrolled: r.enrolled, market };
  });
  return rows;
}

function loadHistory(file, defaultMarketSize) {
  let text;
  try { text = fs.readFileSync(file, 'utf8'); } catch (e) { throw new RangeError(`cannot read ${file}: ${e.message}`); }
  return parseHistory(text, file, defaultMarketSize);
}

const clamp01 = x => Math.min(1, Math.max(0, x));
const share = (lo, hi, p) => clamp01((hi - p) / (hi - lo));

/** Least-squares fit of uniform WTP [lo, hi] to enrolled = market x share(price): coarse grid, then local refinement. */
function fitUniform(rows) {
  const prices = rows.map(r => r.price);
  const pmax = Math.max(...prices);
  const sse = (lo, hi) => rows.reduce((s, r) => s + (r.market * share(lo, hi, r.price) - r.enrolled) ** 2, 0);
  const loTop = 2 * pmax;
  const hiTop = 4 * pmax;
  let best = { lo: 0, hi: hiTop, sse: Infinity };
  const N = 80;
  for (let i = 0; i <= N; i++) {
    const lo = (i * loTop) / N;
    for (let j = 1; j <= N; j++) {
      const hi = lo + (j * (hiTop - lo)) / N;
      const e = sse(lo, hi);
      if (e < best.sse) best = { lo, hi, sse: e };
    }
  }
  let dLo = loTop / N;
  let dHi = hiTop / N;
  for (let round = 0; round < 6; round++) {
    const c = best;
    for (let i = -10; i <= 10; i++) for (let j = -10; j <= 10; j++) {
      const lo = Math.max(0, c.lo + (i * dLo) / 10);
      const hi = c.hi + (j * dHi) / 10;
      if (hi <= lo) continue;
      const e = sse(lo, hi);
      if (e < best.sse) best = { lo, hi, sse: e };
    }
    dLo /= 4; dHi /= 4;
  }
  const flat = rows.every(r => share(best.lo, best.hi, r.price) === 0) || rows.every(r => share(best.lo, best.hi, r.price) === 1);
  return { lo: best.lo, hi: best.hi, rmse: Math.sqrt(best.sse / rows.length), atSearchBound: best.hi >= hiTop * 0.99 || best.lo >= loTop * 0.99, flat };
}

function ols(xs, ys) {
  const n = xs.length;
  const mx = xs.reduce((s, v) => s + v, 0) / n;
  const my = ys.reduce((s, v) => s + v, 0) / n;
  let sxx = 0, sxy = 0;
  for (let i = 0; i < n; i++) { sxx += (xs[i] - mx) ** 2; sxy += (xs[i] - mx) * (ys[i] - my); }
  if (sxx === 0) return null;
  const b = sxy / sxx;
  return { a: my - b * mx, b };
}

/** The simple models the PRD asks to compare with. Each returns predicted enrollment share for a price, or null. */
function benchmarks(train) {
  const shares = train.map(r => r.enrolled / r.market);
  const prices = train.map(r => r.price);
  const meanShare = shares.reduce((s, v) => s + v, 0) / shares.length;
  const lastShare = shares[shares.length - 1];
  const lin = ols(prices, shares);
  const inner = train.filter((r, i) => shares[i] > 0 && shares[i] < 1);
  const lg = inner.length >= 2 ? ols(inner.map(r => r.price), inner.map(r => Math.log((r.enrolled / r.market) / (1 - r.enrolled / r.market)))) : null;
  return {
    naive_last: () => lastShare,
    mean_share: () => meanShare,
    linear: lin ? p => clamp01(lin.a + lin.b * p) : null,
    logit: lg ? p => 1 / (1 + Math.exp(-(lg.a + lg.b * p))) : null
  };
}

function metrics(pairs) {
  const n = pairs.length;
  const abs = pairs.map(([p, o]) => Math.abs(p - o));
  const pctRows = pairs.filter(([, o]) => o > 0);
  return {
    n,
    mae: abs.reduce((s, v) => s + v, 0) / n,
    mape_pct: pctRows.length ? (pctRows.reduce((s, [p, o]) => s + Math.abs(p - o) / o, 0) / pctRows.length) * 100 : null,
    bias: pairs.reduce((s, [p, o]) => s + (p - o), 0) / n
  };
}

function validateHistory({ rows, holdoutPeriods, runs = 200, agents, seed = 42, source = 'history' }) {
  if (!Number.isInteger(holdoutPeriods) || holdoutPeriods < 1) throw new RangeError('--holdout-periods must be an integer >= 1');
  const periods = [...new Set(rows.map(r => r.period))];
  if (holdoutPeriods >= periods.length) throw new RangeError(`--holdout-periods ${holdoutPeriods} leaves no training period: the file has ${periods.length} periods`);
  const holdSet = new Set(periods.slice(periods.length - holdoutPeriods));
  const train = rows.filter(r => !holdSet.has(r.period));
  const test = rows.filter(r => holdSet.has(r.period));
  if (train.length < 3) throw new RangeError(`need at least 3 training observations to calibrate, got ${train.length}`);
  if (new Set(train.map(r => r.price)).size < 2) throw new RangeError('the training periods have a single price: willingness to pay cannot be identified from them');
  const fit = fitUniform(train);
  const bench = benchmarks(train);

  const out = test.map((r, i) => {
    const cfg = { market: { size: r.market, wtp: { min: fit.lo, max: fit.hi }, agents: agents === undefined ? undefined : Math.min(agents, r.market) }, unitCost: 0, fixedCost: 0, prices: [r.price], runs, seed: seed + i };
    const sim = engine.runGrid(cfg).cells[0].metrics.enrolled;
    const row = { period: r.period, career: r.career, price: r.price, market: r.market, observed: r.enrolled, abm: sim.mean, abm_p5: sim.p5, abm_p95: sim.p95, within_p5_p95: r.enrolled >= sim.p5 && r.enrolled <= sim.p95 };
    for (const [name, f] of Object.entries(bench)) row[name] = f ? f(r.price) * r.market : null;
    return row;
  });
  const models = ['abm', 'naive_last', 'mean_share', 'linear', 'logit'];
  const scores = {};
  for (const m of models) scores[m] = out.every(r => r[m] !== null) ? metrics(out.map(r => [r[m], r.observed])) : null;
  const simple = models.slice(1).filter(m => scores[m]);
  const bestSimple = simple.reduce((b, m) => (b === null || scores[m].mae < scores[b].mae ? m : b), null);
  let verdict;
  if (!bestSimple) verdict = { abm_vs_best_simple: 'no simple benchmark available' };
  else {
    const d = scores.abm.mae - scores[bestSimple].mae;
    verdict = { best_simple: bestSimple, abm_mae: scores.abm.mae, best_simple_mae: scores[bestSimple].mae, abm_vs_best_simple: Math.abs(d) < 1e-9 ? 'tie' : d < 0 ? 'abm better' : 'abm worse' };
  }
  return {
    meta: { engine: 'prezzio-educational', version: engine.VERSION, source, seed, runs, training_periods: periods.filter(p => !holdSet.has(p)), holdout_periods: periods.filter(p => holdSet.has(p)), training_rows: train.length, holdout_rows: test.length },
    calibration: { model: 'uniform willingness to pay', wtp_min: fit.lo, wtp_max: fit.hi, training_rmse_students: fit.rmse, at_search_bound: fit.atSearchBound, degenerate: fit.flat },
    rows: out,
    scores,
    coverage_p5_p95: out.filter(r => r.within_p5_p95).length / out.length,
    verdict,
    caveats: [
      'Calibration assumes uniform willingness to pay and ignores capacity limits, discount mix, competition and trends: if past enrollment was capped by seats or driven by other factors, the fit is misleading.',
      `With ${train.length} training and ${test.length} held-out observations the comparison is weak evidence. A real backtest needs many periods and careers.`,
      'The P5-P95 band reflects sampling noise of the synthetic population only, not uncertainty in the calibrated parameters.',
      'Out-of-sample prediction is not causal evidence: it does not show what a price change would do.'
    ]
  };
}

function reportToCsv(report) {
  const cols = ['period', 'career', 'price', 'market', 'observed', 'abm', 'abm_p5', 'abm_p95', 'within_p5_p95', 'naive_last', 'mean_share', 'linear', 'logit'];
  const f = v => (v === null || v === undefined ? '' : typeof v === 'number' ? String(Math.round(v * 1e6) / 1e6) : String(v));
  return [cols.join(','), ...report.rows.map(r => cols.map(c => f(r[c])).join(','))].join('\n') + '\n';
}

module.exports = { parseHistory, loadHistory, fitUniform, benchmarks, validateHistory, reportToCsv };
