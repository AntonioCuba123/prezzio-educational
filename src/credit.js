// Credit-rate simulator: which annual rate maximizes the expected profit of a loan product?
//
// Same idea as the pricing simulator (synthetic customers, a sweep, an optimum), with the two things
// that make a rate different from a price:
//   1. ADVERSE SELECTION: the borrowers with the fewest alternatives (highest risk) tolerate the highest
//      rates, so raising the rate loses the good payers first (`rho` links tolerance and risk).
//   2. DEFAULT LOSS: each loan can fail; the lender loses LGD * the outstanding balance.
//
// Every default below is an ASSUMPTION, not measured data. Calibrate with your own portfolio
// (approval rate, take-up, observed default) before trusting the numbers.
const { createRng } = require('./simulation');

const DEFAULTS = {
  amount: 5000,          // loan principal
  termMonths: 24,        // term (monthly annuity)
  fundingCost: 0.08,     // annual cost of the money you lend
  opexPerLoan: 80,       // origination + servicing cost per loan granted
  lgd: 0.6,              // share of the outstanding balance lost at default (1 - recovery)
  rmaxRange: [0.20, 0.60], // annual rate each applicant is willing to accept: uniform between these
  pdMedian: 0.06,        // median 12-month probability of default of applicants
  pdSigma: 0.8,          // dispersion (log scale) of that probability across applicants
  rho: 0.5,              // 0..1: how strongly higher risk goes with higher tolerance to the rate (adverse selection)
  pdSensitivity: 0.15,   // relative rise of PD per +10 percentage points of rate (heavier payments, moral hazard)
  rateRef: 0.30,         // rate at which `pdMedian` is observed
  maxPd: 1,              // credit policy: reject applicants whose PD is above this (1 = approve everyone)
  rateCap: undefined,    // legal maximum rate (the sweep never goes above it)
  numAgents: 2000,
  marketSize: undefined  // applicants per period: scales to total profit
};

// ---- math helpers -------------------------------------------------------------------
const normCdf = z => {            // Abramowitz-Stegun 26.2.17, error < 1e-7
  const t = 1 / (1 + 0.2316419 * Math.abs(z));
  const d = 0.3989423 * Math.exp(-z * z / 2);
  const p = d * t * (0.3193815 + t * (-0.3565638 + t * (1.781478 + t * (-1.821256 + t * 1.330274))));
  return z > 0 ? 1 - p : p;
};
const normal = rng => Math.sqrt(-2 * Math.log(1 - rng())) * Math.cos(2 * Math.PI * rng()); // Box-Muller
const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));

function resolve(options) {
  const c = { ...DEFAULTS, ...options };
  const pos = (v, n) => { if (!Number.isFinite(v) || v <= 0) throw new RangeError(`invalid ${n}: ${v}. Must be a number greater than 0`); };
  pos(c.amount, 'amount'); pos(c.termMonths, 'termMonths'); pos(c.numAgents, 'numAgents'); pos(c.pdMedian, 'pdMedian'); pos(c.rateRef, 'rateRef');
  if (!Number.isInteger(c.termMonths)) throw new RangeError(`invalid termMonths: ${c.termMonths}. Must be an integer`);
  for (const [k, lo, hi] of [['lgd', 0, 1], ['rho', 0, 1], ['maxPd', 0, 1], ['fundingCost', 0, 5], ['pdSigma', 0, 5]]) {
    if (!Number.isFinite(c[k]) || c[k] < lo || c[k] > hi) throw new RangeError(`invalid ${k}: ${c[k]}. Must be between ${lo} and ${hi}`);
  }
  if (!Array.isArray(c.rmaxRange) || c.rmaxRange.length !== 2 || !(c.rmaxRange[0] < c.rmaxRange[1]) || c.rmaxRange[0] < 0) {
    throw new RangeError(`invalid rmaxRange: ${c.rmaxRange}. Must be [min, max] with 0 <= min < max`);
  }
  return c;
}

/**
 * A pool of synthetic applicants. Each has `rmax` (highest annual rate they would accept) and `pd`
 * (12-month default probability at the reference rate). Generated once and reused for every rate in a
 * sweep, so the curve compares rates on the SAME people (no sampling noise between points).
 */
function createApplicants(options = {}) {
  const c = resolve(options);
  const rng = options.seed !== undefined ? createRng(options.seed) : Math.random;
  const [lo, hi] = c.rmaxRange;
  const out = [];
  for (let i = 0; i < c.numAgents; i++) {
    const zRisk = normal(rng);
    const zTol = c.rho * zRisk + Math.sqrt(1 - c.rho * c.rho) * normal(rng);
    out.push({
      pd: clamp(c.pdMedian * Math.exp(c.pdSigma * zRisk), 0.0005, 0.95),
      rmax: lo + (hi - lo) * normCdf(zTol)
    });
  }
  return out;
}

/**
 * Expected profit of ONE loan to a borrower with 12-month default probability `pd`, at annual `rate`.
 * Month by month: the borrower pays interest and principal unless they default (monthly hazard from `pd`),
 * in which case the lender loses LGD * outstanding balance and stops receiving interest.
 */
function loanEconomics(rate, pd, options = {}) {
  const c = resolve(options);
  const n = c.termMonths, i = rate / 12, f = c.fundingCost / 12;
  // Higher rate -> heavier payments -> more defaults (assumption, see pdSensitivity)
  const pdEff = clamp(pd * (1 + c.pdSensitivity * ((rate - c.rateRef) / 0.10)), 0.0005, 0.99);
  const h = 1 - Math.pow(1 - pdEff, 1 / 12);
  const pay = i === 0 ? c.amount / n : c.amount * i / (1 - Math.pow(1 + i, -n));
  let bal = c.amount, alive = 1, interest = 0, funding = 0, loss = 0, lifeMonths = 0;
  for (let t = 1; t <= n; t++) {
    const interestDue = bal * i;
    funding += alive * bal * f;
    interest += alive * (1 - h) * interestDue;
    loss += alive * h * c.lgd * bal;
    lifeMonths += alive;
    bal = bal - (pay - interestDue);
    alive *= 1 - h;
  }
  return { interest, funding, loss, opex: c.opexPerLoan, profit: interest - funding - loss - c.opexPerLoan, payment: pay, pdEff, survival: alive };
}

/** What happens at one annual `rate` for a pool of applicants. */
function evaluateRate(rate, applicants, options = {}) {
  const c = resolve(options);
  let applied = 0, approved = 0, taken = 0, interest = 0, funding = 0, loss = 0, opex = 0, profit = 0, pdSum = 0;
  for (const a of applicants) {
    applied++;
    if (a.pd > c.maxPd) continue;       // credit policy rejects
    approved++;
    if (a.rmax < rate) continue;        // approved, but the rate is above what they accept
    const e = loanEconomics(rate, a.pd, c);
    taken++; interest += e.interest; funding += e.funding; loss += e.loss; opex += e.opex; profit += e.profit; pdSum += e.pdEff;
  }
  const per = x => x / applied;
  return {
    rate, applicants: applied,
    approvalRate: approved / applied,
    takeUp: taken / applied,                          // share of ALL applicants that end with a loan
    takeUpOfApproved: approved ? taken / approved : 0,
    avgPd: taken ? pdSum / taken : 0,                 // risk of the loans actually booked (adverse selection shows here)
    interestPerApplicant: per(interest), fundingPerApplicant: per(funding), lossPerApplicant: per(loss), opexPerApplicant: per(opex),
    profitPerApplicant: per(profit),
    volumePerApplicant: per(taken * c.amount),
    totalProfit: c.marketSize !== undefined ? per(profit) * c.marketSize : undefined
  };
}

/**
 * Sweep annual rates from `min` to `max` and mark the optimum by expected profit and by volume.
 * With `runs` > 1 it repeats over independent pools and averages (seed + r per run).
 */
function sweepRates(min, max, options = {}) {
  const c = resolve(options);
  const { step = 0.01, runs = 1 } = options;
  if (!(min >= 0) || !(max > min)) throw new RangeError(`invalid range: ${min}-${max}. Need 0 <= min < max`);
  if (!(step > 0)) throw new RangeError(`invalid step: ${step}`);
  if (!Number.isInteger(runs) || runs < 1) throw new RangeError(`invalid runs: ${runs}`);
  const top = c.rateCap !== undefined ? Math.min(max, c.rateCap) : max;
  if (top < min) throw new RangeError(`rateCap ${c.rateCap} is below the sweep minimum ${min}`);
  const rates = [];
  for (let r = min; r <= top + 1e-9; r += step) rates.push(Math.round(r * 1e6) / 1e6);

  const rows = rates.map(rate => ({ rate }));
  const keys = ['approvalRate', 'takeUp', 'takeUpOfApproved', 'avgPd', 'interestPerApplicant', 'fundingPerApplicant', 'lossPerApplicant', 'opexPerApplicant', 'profitPerApplicant', 'volumePerApplicant', 'totalProfit'];
  for (let k = 0; k < runs; k++) {
    const pool = createApplicants({ ...options, seed: options.seed !== undefined ? options.seed + k : undefined });
    rates.forEach((rate, j) => {
      const ev = evaluateRate(rate, pool, c);
      for (const key of keys) if (ev[key] !== undefined) rows[j][key] = (rows[j][key] || 0) + ev[key] / runs;
    });
  }
  const best = by => rows.reduce((b, r) => (r[by] > b[by] ? r : b), rows[0]);
  const optimalProfit = best('profitPerApplicant');
  return {
    rows,
    optimalByProfit: optimalProfit,
    optimalByVolume: best('volumePerApplicant'),
    profitable: optimalProfit.profitPerApplicant > 0,
    cappedAt: c.rateCap !== undefined && c.rateCap < max ? c.rateCap : undefined,
    // The optimum sitting on the edge of the sweep means the range is too narrow (or the cap binds)
    optimumAtEdge: optimalProfit.rate === rows[0].rate || optimalProfit.rate === rows[rows.length - 1].rate
  };
}

// ---- Stress: the same sweep under worse assumptions, and the rate that holds up ----------------------------
// A scenario is a SHIFT of your own assumptions, not a set of invented values: { fundingCost: { add: 0.03 }, pdMedian: { mul: 2 } }.
// Each shift is { add } (percentage points / fractions), { mul } or { set }. The presets below are ILLUSTRATIVE (they are the
// shifts of docs/credit-b2b-vehicle.md): replace them with the scenarios you actually fear.
const STRESS_PRESETS = {
  adverse: { fundingCost: { add: 0.03 }, pdMedian: { mul: 2 }, lgd: { add: 0.15 }, rho: { add: 0.2 } },
  severe: { fundingCost: { add: 0.06 }, pdMedian: { mul: 3.75 }, lgd: { add: 0.30 }, rho: { add: 0.4 } }
};
const STRESS_BOUNDS = { fundingCost: [0, 5], pdMedian: [1e-6, 0.99], lgd: [0, 1], rho: [0, 1] };

function shiftValue(key, value, spec) {
  const kinds = ['add', 'mul', 'set'].filter(k => spec[k] !== undefined);
  if (kinds.length !== 1 || !Number.isFinite(spec[kinds[0]])) throw new RangeError(`invalid shift for ${key}: use exactly one of add, mul, set (a number)`);
  const raw = kinds[0] === 'add' ? value + spec.add : kinds[0] === 'mul' ? value * spec.mul : spec.set;
  const [lo, hi] = STRESS_BOUNDS[key];
  return { value: Math.round(Math.min(hi, Math.max(lo, raw)) * 1e9) / 1e9, clamped: raw < lo || raw > hi };
}

/**
 * The sweep under the base assumptions and under each scenario, plus the rates that hold up across all of them.
 * `scenarios`: preset names ('adverse', 'severe') and/or { name, fundingCost?, pdMedian?, lgd?, rho? } shifts.
 */
function stressRates(min, max, options = {}, scenarios = ['adverse', 'severe']) {
  const base = resolve(options);
  const list = [{ name: 'base' }, ...scenarios.map(sc => {
    if (typeof sc === 'string') {
      if (!STRESS_PRESETS[sc]) throw new RangeError(`unknown scenario "${sc}". Presets: ${Object.keys(STRESS_PRESETS).join(', ')}; or define your own`);
      return { name: sc, ...STRESS_PRESETS[sc] };
    }
    if (!sc || typeof sc.name !== 'string' || !sc.name) throw new RangeError('a custom scenario needs a name');
    return sc;
  })];
  const names = list.map(x => x.name);
  if (new Set(names).size !== names.length) throw new RangeError(`scenario names must be different: ${names.join(', ')}`);

  const results = list.map(sc => {
    const params = {}, clamped = [];
    for (const key of Object.keys(STRESS_BOUNDS)) {
      if (sc[key] === undefined) { params[key] = base[key]; continue; }
      const r = shiftValue(key, base[key], sc[key]);
      params[key] = r.value;
      if (r.clamped) clamped.push(key);
    }
    return { name: sc.name, params, clamped, sweep: sweepRates(min, max, { ...options, ...params }) };
  });

  // Which rate holds up? Profit per applicant of each rate in each scenario (all sweeps share the same rates).
  const rates = results[0].sweep.rows.map(r => r.rate);
  const profit = results.map(r => r.sweep.rows.map(x => x.profitPerApplicant));
  const bestPer = profit.map(row => Math.max(...row));
  const cols = rates.map((rate, j) => {
    const col = profit.map(row => row[j]);
    return { rate, worst: Math.min(...col), worstScenario: names[col.indexOf(Math.min(...col))], regret: Math.max(...col.map((v, i) => bestPer[i] - v)) };
  });
  const maximin = cols.reduce((b, c) => (c.worst > b.worst ? c : b), cols[0]);
  const minRegret = cols.reduce((b, c) => (c.regret < b.regret ? c : b), cols[0]);
  return {
    scenarios: results,
    rates,
    robust: {
      // Only a rate that earns something in EVERY scenario "holds up". If none does, there is no best worst case:
      // the rate with a worst profit of 0 is just the one nobody accepts (not lending).
      holdsUp: maximin.worst > 0,
      maximin: maximin.worst > 0 ? { rate: maximin.rate, worstProfit: maximin.worst, scenario: maximin.worstScenario } : null,
      minRegret: { rate: minRegret.rate, maxRegret: minRegret.regret }
    },
    unprofitableIn: results.filter(r => !r.sweep.profitable).map(r => r.name),
    columns: cols
  };
}

module.exports = { sweepRates, evaluateRate, loanEconomics, createApplicants, stressRates, STRESS_PRESETS, DEFAULTS };
