#!/usr/bin/env node
'use strict';
// prezzio-edu: tuition, scholarship and stress experiments with synthetic students.
//   prezzio-edu tuition optimize     --price-range MIN,MAX --step N ...
//   prezzio-edu scholarship compare  --price N --policy name:target:disc%:elig% ...
//   prezzio-edu stress               --price N --scenario name:income%:cost% ...
//   prezzio-edu benchmark            --price-range MIN,MAX --step N ...   (engine vs closed form)
const fs = require('fs');
const engine = require('./engine');
const io = require('./io');

const USAGE = `Usage:
  prezzio-edu tuition optimize    --price-range MIN,MAX --step N [--objective operating-profit|enrollment|revenue]
                                  [--min-enrollment N] [--current-price N]
  prezzio-edu scholarship compare --price N --policy name:target:discount%:eligible% [--policy ...]
  prezzio-edu stress              --price N --scenario name:incomeShock%:costShock% [--scenario ...] [--policy ...]
  prezzio-edu benchmark           --price-range MIN,MAX --step N     validates the engine against the closed form

The market and cost assumptions are REQUIRED and have no defaults (they are yours):
  --wtp MIN,MAX         willingness to pay, uniform between MIN and MAX   (or --students FILE.csv|json)
  --cost N              variable cost per student, same horizon as the price
  --fixed-cost N        fixed cost, same horizon as the price
  --market-size N       potential students

Optional assumptions:
  --budget MIN,MAX      education budget, rising with household income (default: no budget limit)
  --income-link 0-1     how tightly household income follows WTP (default 0, independent)
  --income-passthrough N  elasticity of WTP and budget to an income shock (default 1)
  --capacity N          seats; --allocation lottery|merit when demand exceeds them (default lottery)

Method:
  --agents N            synthetic students per replica (default min(market size, 10000))
  --runs N              replicas (default 200)       --seed N   (default 42, always printed)
  --config FILE.json    same options as camelCase keys; command line wins
  --out FILE.csv|json   export results with parameters, version and seed

Policies: target all|need|merit, discount and eligible share in %, e.g. need30:need:30:40
Scenarios: income and cost shocks in %, e.g. adverse:-10:5 (a baseline with no shocks is always included)

Students file columns: wtp (required), income, budget, merit (0-1). Records are resampled with replacement.
Simulation compares scenarios; it does not predict real enrollment.
`;

const WITH_VALUE = new Set(['price-range', 'step', 'objective', 'min-enrollment', 'current-price', 'price', 'wtp', 'students', 'cost', 'fixed-cost',
  'market-size', 'budget', 'income-link', 'income-passthrough', 'capacity', 'allocation', 'agents', 'runs', 'seed', 'config', 'out', 'policy', 'scenario']);
const REPEATABLE = new Set(['policy', 'scenario']);
const CONFIG_KEYS = { priceRange: 'price-range', step: 'step', objective: 'objective', minEnrollment: 'min-enrollment', currentPrice: 'current-price', price: 'price', wtp: 'wtp',
  students: 'students', cost: 'cost', fixedCost: 'fixed-cost', marketSize: 'market-size', budget: 'budget', incomeLink: 'income-link', incomePassThrough: 'income-passthrough',
  capacity: 'capacity', allocation: 'allocation', agents: 'agents', runs: 'runs', seed: 'seed', out: 'out', policy: 'policy', scenario: 'scenario' };

function fail(message) {
  console.error(`prezzio-edu: ${message}`);
  process.exit(1);
}

function parseArgs(argv) {
  const positional = [];
  const opts = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '-h' || a === '--help') { console.log(USAGE); process.exit(0); }
    if (!a.startsWith('--')) { positional.push(a); continue; }
    const name = a.slice(2);
    if (!WITH_VALUE.has(name) && name !== 'config') fail(`unknown option ${a}`);
    const v = argv[++i];
    if (v === undefined) fail(`missing value for ${a}`);
    if (REPEATABLE.has(name)) (opts[name] = opts[name] || []).push(v);
    else opts[name] = v;
  }
  if (opts.config !== undefined) {
    let cfg;
    try { cfg = JSON.parse(fs.readFileSync(opts.config, 'utf8')); } catch (e) { fail(`cannot read config ${opts.config}: ${e.message}`); }
    if (cfg === null || typeof cfg !== 'object' || Array.isArray(cfg)) fail(`${opts.config}: the config must be a JSON object`);
    for (const [k, v] of Object.entries(cfg)) {
      if (k.startsWith('_')) continue;
      if (!(k in CONFIG_KEYS)) fail(`${opts.config}: unknown key "${k}". Allowed: ${Object.keys(CONFIG_KEYS).join(', ')}`);
      const flag = CONFIG_KEYS[k];
      if (opts[flag] !== undefined) continue;
      if (REPEATABLE.has(flag)) opts[flag] = Array.isArray(v) ? v.map(String) : [String(v)];
      else opts[flag] = Array.isArray(v) ? v.join(',') : String(v);
    }
  }
  return { positional, opts };
}

function numOpt(opts, name) {
  if (opts[name] === undefined) return undefined;
  const v = Number(opts[name]);
  if (opts[name].trim() === '' || !Number.isFinite(v)) throw new RangeError(`--${name}: "${opts[name]}" is not a number`);
  return v;
}

function baseConfig(opts) {
  const market = { size: numOpt(opts, 'market-size'), agents: numOpt(opts, 'agents'), incomeLink: numOpt(opts, 'income-link') };
  if (opts.wtp !== undefined) market.wtp = io.parsePair(opts.wtp, '--wtp');
  if (opts.students !== undefined) market.students = io.loadStudents(opts.students);
  if (opts.budget !== undefined) market.budget = io.parsePair(opts.budget, '--budget');
  const cfg = {
    market, unitCost: numOpt(opts, 'cost'), fixedCost: numOpt(opts, 'fixed-cost'), capacity: numOpt(opts, 'capacity'),
    allocation: opts.allocation, incomePassThrough: numOpt(opts, 'income-passthrough'), runs: numOpt(opts, 'runs'), seed: numOpt(opts, 'seed')
  };
  return cfg;
}

function pricesFrom(opts, single) {
  if (single) {
    const p = numOpt(opts, 'price');
    if (p === undefined) throw new RangeError('--price is required');
    return [p];
  }
  if (opts['price-range'] === undefined) throw new RangeError('--price-range MIN,MAX is required');
  const { min, max } = io.parsePair(opts['price-range'], '--price-range');
  return engine.priceGrid(min, max, numOpt(opts, 'step'));
}

// ---- output -----------------------------------------------------------------------------

const fmt = (v, d = 0) => (v === null || v === undefined ? '-' : v.toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d }));
const pct = (v, d = 1) => (v === null || v === undefined ? '-' : `${(v * 100).toFixed(d)}%`);

function table(headers, rows) {
  const widths = headers.map((h, i) => Math.max(h.length, ...rows.map(r => String(r[i]).length)));
  const line = r => r.map((c, i) => (i === 0 ? String(c).padEnd(widths[i]) : String(c).padStart(widths[i]))).join('  ');
  console.log(line(headers));
  console.log(widths.map(w => '-'.repeat(w)).join('  '));
  rows.forEach(r => console.log(line(r)));
}

function printHeader(result, title) {
  const m = result.meta;
  const a = m.assumptions;
  console.log(`${title}`);
  console.log(`engine ${m.engine} ${m.version} | seed ${m.seed} | runs ${m.runs} | agents ${m.agents} per replica | market ${fmt(m.marketSize)}`);
  console.log(`assumptions: WTP ${typeof a.wtp === 'string' ? a.wtp : `uniform ${a.wtp.min}-${a.wtp.max}`} | budget ${typeof a.budget === 'string' ? a.budget : `${a.budget.min}-${a.budget.max}`} | income link ${a.incomeLink} | variable cost ${a.unitCost} | fixed cost ${fmt(a.fixedCost)} | capacity ${a.capacity} (${a.allocation}) | income pass-through ${a.incomePassThrough}`);
  console.log('');
}

function printFooter(result, out) {
  console.log('');
  console.log(result.meta.caveat);
  if (out) { io.exportResult(out, result); console.log(`Exported to ${out}`); }
}

function cellRow(c) {
  return [fmt(c.price, c.price % 1 ? 2 : 0), fmt(c.metrics.enrolled.mean, 1), `${fmt(c.metrics.enrolled.p5, 0)}-${fmt(c.metrics.enrolled.p95, 0)}`, pct(c.conversion),
    fmt(c.metrics.revenue.mean), fmt(c.metrics.profit.mean), `${fmt(c.metrics.profit.p5)} / ${fmt(c.metrics.profit.p95)}`, pct(c.probLoss, 0), fmt(c.elasticity, 2)];
}
const CELL_HEAD = ['price', 'enrolled', 'P5-P95', 'conv.', 'revenue', 'profit', 'profit P5 / P95', 'P(loss)', 'elasticity'];

// ---- commands -----------------------------------------------------------------------------

function tuitionOptimize(opts) {
  const cfg = { ...baseConfig(opts), prices: pricesFrom(opts, false) };
  const current = numOpt(opts, 'current-price');
  if (current !== undefined && !cfg.prices.includes(current)) cfg.prices = [...cfg.prices, current].sort((a, b) => a - b);
  const objective = opts.objective || 'operating-profit';
  const result = engine.runGrid(cfg);
  const minEnrollment = numOpt(opts, 'min-enrollment');
  const best = engine.pickBest(result.cells, objective, minEnrollment);
  const frontier = engine.paretoFrontier(result.cells);
  result.optimization = { objective, minEnrollment: minEnrollment === undefined ? null : minEnrollment, best: best && best.price, frontierPrices: frontier.map(c => c.price) };
  printHeader(result, `Tuition sweep: ${cfg.prices.length} prices from ${cfg.prices[0]} to ${cfg.prices[cfg.prices.length - 1]}`);
  table(CELL_HEAD.concat('mark'), result.cells.map(c => cellRow(c).concat([[c === best ? 'best' : '', frontier.includes(c) ? 'frontier' : '', c.price === current ? 'current' : ''].filter(Boolean).join(' ')])));
  console.log('');
  if (!best) console.log(`No price meets the minimum enrollment of ${fmt(minEnrollment)} in this range.`);
  else {
    console.log(`Best by ${objective}${minEnrollment !== undefined ? ` with enrollment >= ${fmt(minEnrollment)}` : ''}: price ${fmt(best.price)} -> enrolled ${fmt(best.metrics.enrolled.mean, 1)}, profit ${fmt(best.metrics.profit.mean)}.`);
    if (current !== undefined) {
      const cur = result.cells.find(c => c.price === current);
      const dp = cur.metrics.profit.mean === 0 ? null : (best.metrics.profit.mean - cur.metrics.profit.mean) / Math.abs(cur.metrics.profit.mean);
      const dq = cur.metrics.enrolled.mean === 0 ? null : (best.metrics.enrolled.mean - cur.metrics.enrolled.mean) / cur.metrics.enrolled.mean;
      console.log(`Versus current price ${fmt(current)}: profit ${fmt(cur.metrics.profit.mean)} -> ${fmt(best.metrics.profit.mean)} (${dp === null ? 'n/a' : pct(dp)}), enrollment ${fmt(cur.metrics.enrolled.mean, 1)} -> ${fmt(best.metrics.enrolled.mean, 1)} (${dq === null ? 'n/a' : pct(dq)}).`);
    }
    console.log('Frontier = prices not beaten on both mean profit and mean enrollment; choosing among them is a decision, not a calculation.');
  }
  printFooter(result, opts.out);
}

function scholarshipCompare(opts) {
  const specs = opts.policy || [];
  if (specs.length === 0) throw new RangeError('give at least one --policy name:target:discount%:eligible%');
  const policies = [{ name: 'none', target: 'none' }, ...specs.map(io.parsePolicy)];
  const cfg = { ...baseConfig(opts), prices: pricesFrom(opts, true), policies };
  const result = engine.runGrid(cfg);
  printHeader(result, `Scholarship comparison at list price ${fmt(cfg.prices[0])}`);
  const base = result.cells.find(c => c.policy === 'none');
  table(['policy', 'enrolled', 'recipients', 'scholarship cost', 'revenue', 'profit', 'P(loss)', 'access T1', 'access T2', 'access T3', 'cost / extra student'],
    result.cells.map(c => {
      const extra = c.metrics.enrolled.mean - base.metrics.enrolled.mean;
      const perExtra = c === base ? null : (extra > 0.5 ? c.metrics.scholarshipCost.mean / extra : null);
      c.costPerExtraStudent = perExtra;
      return [c.policy, fmt(c.metrics.enrolled.mean, 1), fmt(c.metrics.recipients.mean, 0), fmt(c.metrics.scholarshipCost.mean), fmt(c.metrics.revenue.mean), fmt(c.metrics.profit.mean), pct(c.probLoss, 0),
        pct(c.metrics.access1.mean), pct(c.metrics.access2.mean), pct(c.metrics.access3.mean), c === base ? '-' : perExtra === null ? 'no gain' : fmt(perExtra)];
    }));
  console.log('');
  console.log('Access T1-T3: share of each household-income tercile (T1 poorest) that enrolls. Scholarship cost includes discounts to students who would have enrolled anyway.');
  printFooter(result, opts.out);
}

function stress(opts) {
  const specs = opts.scenario || [];
  if (specs.length === 0) throw new RangeError('give at least one --scenario name:incomeShock%:costShock%');
  const scenarios = [{ name: 'baseline', incomeShock: 0, costShock: 0 }, ...specs.map(io.parseScenario)];
  const policies = (opts.policy || []).length ? [{ name: 'none', target: 'none' }, ...opts.policy.map(io.parsePolicy)] : undefined;
  const cfg = { ...baseConfig(opts), prices: pricesFrom(opts, true), scenarios, policies };
  const result = engine.runGrid(cfg);
  printHeader(result, `Economic stress at list price ${fmt(cfg.prices[0])}`);
  const base = {};
  result.cells.filter(c => c.scenario === 'baseline').forEach(c => { base[c.policy] = c; });
  table(['scenario', 'policy', 'enrolled', 'P5-P95', 'vs baseline', 'profit', 'profit P5 / P95', 'P(loss)', 'access T1'],
    result.cells.map(c => {
      const b = base[c.policy];
      const dq = b.metrics.enrolled.mean === 0 ? null : (c.metrics.enrolled.mean - b.metrics.enrolled.mean) / b.metrics.enrolled.mean;
      return [c.scenario, c.policy, fmt(c.metrics.enrolled.mean, 1), `${fmt(c.metrics.enrolled.p5, 0)}-${fmt(c.metrics.enrolled.p95, 0)}`, c === b ? '-' : pct(dq), fmt(c.metrics.profit.mean),
        `${fmt(c.metrics.profit.p5)} / ${fmt(c.metrics.profit.p95)}`, pct(c.probLoss, 0), pct(c.metrics.access1.mean)];
    }));
  console.log('');
  console.log('Income shocks scale WTP and budget by (1 + shock x pass-through); cost shocks scale variable cost. The shocks are yours, not forecasts.');
  printFooter(result, opts.out);
}

function benchmark(opts) {
  const cfg = { ...baseConfig(opts), prices: pricesFrom(opts, false) };
  if (!cfg.market.wtp) throw new RangeError('benchmark needs --wtp MIN,MAX (the closed form is for uniform WTP)');
  if (cfg.market.budget || cfg.capacity !== undefined) throw new RangeError('benchmark compares against the closed form, which has no budget or capacity: remove --budget and --capacity');
  const result = engine.runGrid(cfg);
  const a = { wtp: cfg.market.wtp, marketSize: cfg.market.size, unitCost: cfg.unitCost, fixedCost: cfg.fixedCost };
  printHeader(result, 'Benchmark: simulated vs closed form (uniform WTP, no budget, capacity, scholarships or shocks)');
  let worst = 0;
  const rows = result.cells.map(c => {
    const an = engine.analyticUniform(a, c.price);
    const se = an.demandSd / Math.sqrt(result.meta.agents * result.meta.runs); // demand per replica = M * Binomial(agents, share) / agents
    const z = se > 0 ? Math.abs(c.metrics.enrolled.mean - an.demand) / se : (c.metrics.enrolled.mean === an.demand ? 0 : Infinity);
    worst = Math.max(worst, z);
    return [fmt(c.price, c.price % 1 ? 2 : 0), fmt(an.demand, 1), fmt(c.metrics.enrolled.mean, 1), fmt(an.profit), fmt(c.metrics.profit.mean), z.toFixed(2)];
  });
  table(['price', 'demand (exact)', 'demand (sim)', 'profit (exact)', 'profit (sim)', 'z'], rows);
  const opt = engine.analyticOptimum(a);
  const best = engine.pickBest(result.cells, 'operating-profit');
  console.log('');
  console.log(`Closed-form optimum: price ${fmt(opt.price, 2)}, demand ${fmt(opt.demand, 1)}, profit ${fmt(opt.profit)}. Simulated best on this grid: price ${fmt(best.price)}.`);
  console.log(`Largest deviation: ${worst.toFixed(2)} standard errors of the simulated mean (z above 4 would signal an engine problem).`);
  result.benchmark = { analyticOptimum: opt, simulatedBestPrice: best.price, worstZ: worst };
  printFooter(result, opts.out);
  if (worst > 4) process.exitCode = 2;
}

function main() {
  const { positional, opts } = parseArgs(process.argv.slice(2));
  const key = positional.join(' ');
  const commands = { 'tuition optimize': tuitionOptimize, 'scholarship compare': scholarshipCompare, stress, benchmark };
  if (!Object.prototype.hasOwnProperty.call(commands, key)) {
    console.error(positional.length ? `prezzio-edu: unknown command "${key}"\n` : '');
    console.error(USAGE);
    process.exit(positional.length ? 1 : 0);
  }
  try {
    commands[key](opts);
  } catch (e) {
    if (e instanceof RangeError) fail(e.message);
    throw e;
  }
}

if (require.main === module) main();
module.exports = { parseArgs };
