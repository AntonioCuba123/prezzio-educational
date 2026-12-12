'use strict';
// Education engine: synthetic students, tuition sweeps, scholarship policies, economic scenarios, capacity.
//
// Decision rule (PRD section 8): student i enrolls if the effective price is <= min(WTP_i, Budget_i)
// (both scaled by the scenario). Profit: sum_i D_i (P_i - B_i - CV_i) - CF, all in the same horizon.
// Every random draw comes from a seeded generator: same version + config + seed => same result.
//
// The user's assumptions are REQUIRED inputs (WTP distribution, costs, market size). Nothing here has a
// business default; the only defaults are method parameters (runs, agents, seed) and they are echoed back.

const VERSION = '0.1.0';
const MAX_PRICES = 10000;
const METRICS = ['applicants', 'enrolled', 'recipients', 'gross', 'scholarshipCost', 'revenue', 'variableCost', 'profit', 'access1', 'access2', 'access3'];

function createRng(seed) {
  let a = seed >>> 0;
  return function () {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function mixSeed(seed, run) {
  let h = (seed ^ 0x9E3779B9) >>> 0;
  h = Math.imul(h ^ (run + 1), 0x85EBCA6B) >>> 0;
  h ^= h >>> 13;
  h = Math.imul(h, 0xC2B2AE35) >>> 0;
  return (h ^ (h >>> 16)) >>> 0;
}

function quantile(sorted, q) {
  const pos = (sorted.length - 1) * q;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo);
}

function summarize(values) {
  const sorted = Float64Array.from(values).sort();
  let sum = 0;
  for (const v of values) sum += v;
  return { mean: sum / values.length, p5: quantile(sorted, 0.05), p95: quantile(sorted, 0.95) };
}

// ---- validation ---------------------------------------------------------------------------

function need(value, name, { min = -Infinity, max = Infinity, gt = false, int = false, required = false } = {}) {
  if (value === undefined || value === null) {
    if (required) throw new RangeError(`missing required input "${name}". It is a user assumption: provide it, it has no default`);
    return undefined;
  }
  if (typeof value !== 'number' || !Number.isFinite(value)) throw new RangeError(`"${name}" must be a number, got ${JSON.stringify(value)}`);
  if (value < min || value > max || (gt && value === min)) throw new RangeError(`"${name}" out of range: ${value} (allowed ${gt ? '>' : '>='} ${min}${max !== Infinity ? ` and <= ${max}` : ''})`);
  if (int && !Number.isInteger(value)) throw new RangeError(`"${name}" must be an integer, got ${value}`);
  return value;
}

function needRange(r, name) {
  if (!r || typeof r !== 'object') throw new RangeError(`"${name}" must be {min, max}`);
  need(r.min, `${name}.min`, { min: 0, required: true });
  need(r.max, `${name}.max`, { min: 0, required: true });
  if (r.min >= r.max) throw new RangeError(`"${name}": min (${r.min}) must be below max (${r.max})`);
  return { min: r.min, max: r.max };
}

function normalizePolicy(p) {
  const policy = { name: String(p.name), target: p.target, discount: p.discount, eligibleShare: p.eligibleShare === undefined ? 1 : p.eligibleShare };
  if (!policy.name) throw new RangeError('a scholarship policy needs a name');
  if (!['none', 'all', 'need', 'merit'].includes(policy.target)) throw new RangeError(`policy "${policy.name}": target must be none, all, need or merit`);
  if (policy.target === 'none') return { name: policy.name, target: 'none', discount: 0, eligibleShare: 0 };
  need(policy.discount, `policy ${policy.name} discount`, { min: 0, max: 1, required: true });
  need(policy.eligibleShare, `policy ${policy.name} eligibleShare`, { min: 0, max: 1 });
  return policy;
}

function normalizeMarket(m) {
  const market = {
    size: need(m.size, 'market.size', { min: 0, gt: true, int: true, required: true }),
    wtp: m.wtp ? needRange(m.wtp, 'market.wtp') : undefined,
    students: m.students,
    budget: m.budget ? needRange(m.budget, 'market.budget') : undefined,
    incomeLink: need(m.incomeLink === undefined ? 0 : m.incomeLink, 'market.incomeLink', { min: 0, max: 1 })
  };
  if (!market.wtp && !market.students) throw new RangeError('provide the WTP assumption: market.wtp {min,max} or market.students (records)');
  if (market.wtp && market.students) throw new RangeError('give market.wtp or market.students, not both');
  if (market.students) validateStudents(market.students);
  const agents = need(m.agents === undefined ? Math.min(market.size, 10000) : m.agents, 'market.agents', { min: 1, int: true });
  return { ...market, agents };
}

function normalizeConfig(cfg) {
  if (!cfg || typeof cfg !== 'object') throw new RangeError('config must be an object');
  const market = normalizeMarket(cfg.market || {});
  const econ = {
    unitCost: need(cfg.unitCost, 'unitCost', { min: 0, required: true }),
    fixedCost: need(cfg.fixedCost, 'fixedCost', { min: 0, required: true })
  };
  const capacity = need(cfg.capacity, 'capacity', { min: 0, gt: true });
  const allocation = cfg.allocation === undefined ? 'lottery' : cfg.allocation;
  if (!['lottery', 'merit'].includes(allocation)) throw new RangeError('allocation must be lottery or merit');
  const prices = cfg.prices;
  if (!Array.isArray(prices) || prices.length === 0) throw new RangeError('prices must be a non-empty list');
  if (prices.length > MAX_PRICES) throw new RangeError(`too many prices (${prices.length}); max ${MAX_PRICES}`);
  prices.forEach((p, i) => need(p, `prices[${i}]`, { min: 0, gt: true }));
  const policies = (cfg.policies && cfg.policies.length ? cfg.policies : [{ name: 'none', target: 'none' }]).map(normalizePolicy);
  const scenarios = (cfg.scenarios && cfg.scenarios.length ? cfg.scenarios : [{ name: 'baseline', incomeShock: 0, costShock: 0 }]).map(s => ({
    name: String(s.name),
    incomeShock: need(s.incomeShock === undefined ? 0 : s.incomeShock, `scenario ${s.name} incomeShock`, { min: -1, max: 10 }),
    costShock: need(s.costShock === undefined ? 0 : s.costShock, `scenario ${s.name} costShock`, { min: -1, max: 10 })
  }));
  const names = new Set();
  for (const x of [...policies, ...scenarios]) { const k = x.target === undefined ? `s:${x.name}` : `p:${x.name}`; if (names.has(k)) throw new RangeError(`duplicate name "${x.name}"`); names.add(k); }
  const passThrough = need(cfg.incomePassThrough === undefined ? 1 : cfg.incomePassThrough, 'incomePassThrough', { min: 0, max: 5 });
  for (const s of scenarios) if (1 + s.incomeShock * passThrough <= 0) throw new RangeError(`scenario ${s.name}: the income shock wipes out all willingness to pay`);
  return {
    market,
    econ, capacity, allocation, prices, policies, scenarios, passThrough,
    runs: need(cfg.runs === undefined ? 200 : cfg.runs, 'runs', { min: 1, int: true }),
    seed: need(cfg.seed === undefined ? 42 : cfg.seed, 'seed', { min: 0, int: true })
  };
}

function validateStudents(records) {
  if (!Array.isArray(records) || records.length < 2) throw new RangeError('students: need at least 2 records');
  const hasIncome = records[0].income !== undefined;
  const hasBudget = records[0].budget !== undefined;
  const hasMerit = records[0].merit !== undefined;
  records.forEach((r, i) => {
    need(r.wtp, `students[${i}].wtp`, { min: 0, required: true });
    if ((r.income !== undefined) !== hasIncome || (r.budget !== undefined) !== hasBudget || (r.merit !== undefined) !== hasMerit) {
      throw new RangeError(`students[${i}]: optional columns (income, budget, merit) must be present in every record or in none`);
    }
    if (hasIncome) need(r.income, `students[${i}].income`, { min: 0 });
    if (hasBudget) need(r.budget, `students[${i}].budget`, { min: 0 });
    if (hasMerit) need(r.merit, `students[${i}].merit`, { min: 0, max: 1 });
  });
}

// ---- synthetic population -----------------------------------------------------------------

/** Rank of each value as a fraction in (0,1): (rank + 0.5) / n. Ties broken by position. */
function rankFractions(values) {
  const n = values.length;
  const idx = Array.from({ length: n }, (_, i) => i).sort((a, b) => values[a] - values[b] || a - b);
  const out = new Float64Array(n);
  for (let k = 0; k < n; k++) out[idx[k]] = (k + 0.5) / n;
  return out;
}

/**
 * Builds the agents of one replica. income is a rank in (0,1): 0 = poorest household.
 * Without an income column, income is tied to WTP with strength incomeLink (0 independent, 1 identical order).
 * Budget (when assumed) rises with income by construction. Merit is independent of income unless given.
 */
function buildPopulation(market, rng) {
  const n = market.agents;
  const wtp = new Float64Array(n);
  let budget = null;
  let income = null;
  let merit = null;
  if (market.students) {
    const recs = market.students;
    const hasIncome = recs[0].income !== undefined;
    const hasBudget = recs[0].budget !== undefined;
    const hasMerit = recs[0].merit !== undefined;
    const rawIncome = hasIncome ? new Float64Array(n) : null;
    if (hasBudget) budget = new Float64Array(n);
    if (hasMerit) merit = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      const r = recs[Math.floor(rng() * recs.length)];
      wtp[i] = r.wtp;
      if (hasIncome) rawIncome[i] = r.income;
      if (hasBudget) budget[i] = r.budget;
      if (hasMerit) merit[i] = r.merit;
    }
    if (hasIncome) income = rankFractions(rawIncome);
  } else {
    const { min, max } = market.wtp;
    for (let i = 0; i < n; i++) wtp[i] = min + (max - min) * rng();
  }
  if (!income) {
    const wr = rankFractions(wtp);
    const score = new Float64Array(n);
    for (let i = 0; i < n; i++) score[i] = market.incomeLink * wr[i] + (1 - market.incomeLink) * rng();
    income = rankFractions(score);
  }
  if (market.budget) {
    budget = new Float64Array(n);
    for (let i = 0; i < n; i++) budget[i] = market.budget.min + (market.budget.max - market.budget.min) * income[i];
  }
  if (!merit) { merit = new Float64Array(n); for (let i = 0; i < n; i++) merit[i] = rng(); }
  const lot = new Float64Array(n);
  for (let i = 0; i < n; i++) lot[i] = rng();
  const tercileSize = [0, 0, 0];
  for (let i = 0; i < n; i++) tercileSize[income[i] < 1 / 3 ? 0 : income[i] < 2 / 3 ? 1 : 2]++;
  return { n, wtp, budget, income, merit, lot, tercileSize };
}

// ---- one evaluation: a population against one price, policy and scenario ----------------------

function isEligible(pop, i, policy) {
  switch (policy.target) {
    case 'all': return true;
    case 'need': return pop.income[i] < policy.eligibleShare;
    case 'merit': return pop.merit[i] >= 1 - policy.eligibleShare;
    default: return false;
  }
}

function evaluate(pop, price, policy, scenario, cfg, scale, capAgents, buffer) {
  const f = 1 + scenario.incomeShock * cfg.passThrough;
  const cv = cfg.econ.unitCost * (1 + scenario.costShock);
  const net = price * (1 - policy.discount);
  let k = 0;
  for (let i = 0; i < pop.n; i++) {
    const eligible = isEligible(pop, i, policy);
    const pe = eligible ? net : price;
    let cap = pop.wtp[i] * f;
    if (pop.budget) { const b = pop.budget[i] * f; if (b < cap) cap = b; }
    if (pe <= cap) buffer[k++] = i;
  }
  const applicants = k;
  if (k > capAgents) {
    const chosen = Array.from(buffer.subarray(0, k));
    if (cfg.allocation === 'merit') chosen.sort((a, b) => pop.merit[b] - pop.merit[a] || a - b);
    else chosen.sort((a, b) => pop.lot[a] - pop.lot[b] || a - b);
    for (let j = 0; j < capAgents; j++) buffer[j] = chosen[j];
    k = capAgents;
  }
  let gross = 0, scholarship = 0, recipients = 0;
  const enrolledByTercile = [0, 0, 0];
  for (let j = 0; j < k; j++) {
    const i = buffer[j];
    gross += price;
    if (isEligible(pop, i, policy)) { scholarship += price - net; recipients++; }
    enrolledByTercile[pop.income[i] < 1 / 3 ? 0 : pop.income[i] < 2 / 3 ? 1 : 2]++;
  }
  gross *= scale; scholarship *= scale;
  const revenue = gross - scholarship;
  const variableCost = k * scale * cv;
  return {
    applicants: applicants * scale,
    enrolled: k * scale,
    recipients: recipients * scale,
    gross, scholarshipCost: scholarship, revenue, variableCost,
    profit: revenue - variableCost - cfg.econ.fixedCost,
    access1: pop.tercileSize[0] ? enrolledByTercile[0] / pop.tercileSize[0] : 0,
    access2: pop.tercileSize[1] ? enrolledByTercile[1] / pop.tercileSize[1] : 0,
    access3: pop.tercileSize[2] ? enrolledByTercile[2] / pop.tercileSize[2] : 0
  };
}

// ---- the grid: scenarios x policies x prices, replicated ------------------------------------

/**
 * Runs the experiment. Every replica builds one population and evaluates every cell on it (common random
 * numbers), so differences between cells are not noise from different draws.
 */
function runGrid(rawConfig) {
  const cfg = normalizeConfig(rawConfig);
  const scale = cfg.market.size / cfg.market.agents;
  const capAgents = cfg.capacity === undefined ? Infinity : Math.floor(cfg.capacity / scale);
  const cells = [];
  for (const scenario of cfg.scenarios) for (const policy of cfg.policies) for (const price of cfg.prices) {
    cells.push({ scenario, policy, price, samples: Object.fromEntries(METRICS.map(m => [m, new Float64Array(cfg.runs)])) });
  }
  const buffer = new Int32Array(cfg.market.agents);
  for (let r = 0; r < cfg.runs; r++) {
    const pop = buildPopulation(cfg.market, createRng(mixSeed(cfg.seed, r)));
    for (const cell of cells) {
      const res = evaluate(pop, cell.price, cell.policy, cell.scenario, cfg, scale, capAgents, buffer);
      for (const m of METRICS) cell.samples[m][r] = res[m];
    }
  }
  const out = cells.map(cell => {
    const metrics = {};
    for (const m of METRICS) metrics[m] = summarize(cell.samples[m]);
    let losses = 0;
    for (const v of cell.samples.profit) if (v < 0) losses++;
    return {
      scenario: cell.scenario.name, policy: cell.policy.name, price: cell.price, metrics,
      conversion: metrics.enrolled.mean / cfg.market.size,
      occupancy: cfg.capacity === undefined ? null : metrics.enrolled.mean / cfg.capacity,
      probLoss: losses / cfg.runs,
      breakEvenStudents: breakEven(cell.price, cell.policy, cfg.econ, cell.scenario)
    };
  });
  addElasticities(out, cfg);
  return {
    meta: {
      engine: 'prezzio-educational', version: VERSION, node: process.version, seed: cfg.seed, runs: cfg.runs,
      agents: cfg.market.agents, marketSize: cfg.market.size, scale,
      assumptions: {
        wtp: cfg.market.wtp || `${cfg.market.students.length} imported records (resampled)`,
        budget: cfg.market.budget || (cfg.market.students && cfg.market.students[0].budget !== undefined ? 'from imported records' : 'none (WTP only)'),
        incomeLink: cfg.market.incomeLink, unitCost: cfg.econ.unitCost, fixedCost: cfg.econ.fixedCost,
        capacity: cfg.capacity === undefined ? 'none' : cfg.capacity, allocation: cfg.allocation, incomePassThrough: cfg.passThrough,
        policies: cfg.policies, scenarios: cfg.scenarios
      },
      caveat: 'Simulation with synthetic students and the assumptions above. It compares scenarios; it does not predict real enrollment. Simulated acceptance is not observed enrollment. It identifies no causal effects.'
    },
    cells: out
  };
}

function breakEven(price, policy, econ, scenario) {
  const cv = econ.unitCost * (1 + scenario.costShock);
  const avgNet = price * (1 - policy.discount * (policy.target === 'all' ? 1 : policy.eligibleShare));
  const margin = avgNet - cv;
  return margin > 0 ? econ.fixedCost / margin : null;
}

function addElasticities(cells, cfg) {
  const groups = new Map();
  for (const c of cells) {
    const key = `${c.scenario}\u0000${c.policy}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(c);
  }
  for (const list of groups.values()) {
    list.sort((a, b) => a.price - b.price);
    list.forEach((c, k) => {
      const lo = list[Math.max(0, k - 1)];
      const hi = list[Math.min(list.length - 1, k + 1)];
      const q = c.metrics.enrolled.mean;
      c.elasticity = hi.price === lo.price || q === 0 ? null : ((hi.metrics.enrolled.mean - lo.metrics.enrolled.mean) / (hi.price - lo.price)) * (c.price / q);
    });
  }
}

// ---- reading the grid -----------------------------------------------------------------------

const OBJECTIVES = { 'operating-profit': c => c.metrics.profit.mean, enrollment: c => c.metrics.enrolled.mean, revenue: c => c.metrics.revenue.mean };

/** Best cell of a series by objective, optionally with a minimum mean enrollment. null when nothing is feasible. */
function pickBest(cells, objective, minEnrollment) {
  const score = OBJECTIVES[objective];
  if (!score) throw new RangeError(`objective must be one of ${Object.keys(OBJECTIVES).join(', ')}`);
  let best = null;
  for (const c of cells) {
    if (minEnrollment !== undefined && c.metrics.enrolled.mean < minEnrollment) continue;
    if (best === null || score(c) > score(best)) best = c;
  }
  return best;
}

/** Cells not dominated in (mean profit, mean enrollment): the trade-off the committee has to choose on. */
function paretoFrontier(cells) {
  return cells.filter(a => !cells.some(b => b !== a
    && b.metrics.profit.mean >= a.metrics.profit.mean && b.metrics.enrolled.mean >= a.metrics.enrolled.mean
    && (b.metrics.profit.mean > a.metrics.profit.mean || b.metrics.enrolled.mean > a.metrics.enrolled.mean)));
}

function priceGrid(min, max, step) {
  need(min, 'price min', { min: 0, gt: true, required: true });
  need(max, 'price max', { min: 0, gt: true, required: true });
  need(step, 'step', { min: 0, gt: true, required: true });
  if (min > max) throw new RangeError(`price range: min (${min}) is above max (${max})`);
  const n = Math.floor((max - min) / step + 1e-9) + 1;
  if (n > MAX_PRICES) throw new RangeError(`too many prices (${n}); increase the step`);
  const prices = [];
  for (let i = 0; i < n; i++) prices.push(Math.round((min + i * step) * 1e6) / 1e6);
  return prices;
}

// ---- analytic benchmark (PRD section 9) ---------------------------------------------------

/** Closed form for uniform WTP, no budget, capacity, scholarships or shocks. Used to validate the engine. */
function analyticUniform({ wtp, marketSize, unitCost, fixedCost }, price) {
  const q = marketSize * Math.min(1, Math.max(0, (wtp.max - price) / (wtp.max - wtp.min)));
  const share = q / marketSize;
  return { demand: q, revenue: q * price, profit: q * (price - unitCost) - fixedCost, demandSd: marketSize * Math.sqrt(share * (1 - share)) };
}

function analyticOptimum(a) {
  const interior = (a.wtp.max + a.unitCost) / 2;
  const candidates = [a.wtp.min, a.wtp.max, Math.min(a.wtp.max, Math.max(a.wtp.min, interior))];
  let best = null;
  for (const p of candidates) {
    const r = analyticUniform(a, p);
    if (best === null || r.profit > best.profit) best = { price: p, ...r };
  }
  return best;
}

module.exports = { VERSION, METRICS, runGrid, normalizeConfig, normalizeMarket, buildPopulation, evaluate, pickBest, paretoFrontier, priceGrid, analyticUniform, analyticOptimum, createRng, mixSeed, summarize };
