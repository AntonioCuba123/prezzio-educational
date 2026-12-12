'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { spawnSync } = require('child_process');
const engine = require('../src/edu/engine');
const io = require('../src/edu/io');

// Assumptions of the PRD demo case (section 9). They are fictitious; used only as a mathematical benchmark.
const PRD = { market: { size: 2000, wtp: { min: 600, max: 1500 } }, unitCost: 450, fixedCost: 300000 };
const grid = (extra = {}) => engine.runGrid({ ...PRD, prices: [850, 975, 1100], runs: 50, seed: 7, ...extra });
const at = (res, price, policy = 'none', scenario = 'baseline') => res.cells.find(c => c.price === price && c.policy === policy && c.scenario === scenario);

test('same version, config and seed give identical results; another seed differs', () => {
  const a = grid(), b = grid(), c = grid({ seed: 8 });
  assert.deepEqual(a.cells, b.cells);
  assert.notDeepEqual(a.cells, c.cells);
  assert.equal(a.meta.seed, 7);
});

test('benchmark: simulated demand and profit match the closed form within 4 standard errors', () => {
  const prices = engine.priceGrid(600, 1500, 75);
  const res = engine.runGrid({ ...PRD, prices, runs: 100, seed: 1 });
  const a = { wtp: PRD.market.wtp, marketSize: 2000, unitCost: 450, fixedCost: 300000 };
  for (const c of res.cells) {
    const an = engine.analyticUniform(a, c.price);
    const se = an.demandSd / Math.sqrt(res.meta.agents * res.meta.runs);
    assert.ok(Math.abs(c.metrics.enrolled.mean - an.demand) <= 4 * se + 1e-9, `demand at ${c.price}`);
    assert.ok(Math.abs(c.metrics.profit.mean - an.profit) <= 4 * se * (c.price - 450) + 1e-9, `profit at ${c.price}`);
  }
  assert.equal(engine.pickBest(res.cells, 'operating-profit').price, 975);
});

test('closed-form optimum of the PRD case is 975 with profit 312,500', () => {
  const opt = engine.analyticOptimum({ wtp: PRD.market.wtp, marketSize: 2000, unitCost: 450, fixedCost: 300000 });
  assert.equal(opt.price, 975);
  assert.ok(Math.abs(opt.demand - 1166.6667) < 1e-3);
  assert.equal(Math.round(opt.profit), 312500);
  const cur = engine.analyticUniform({ wtp: PRD.market.wtp, marketSize: 2000, unitCost: 450, fixedCost: 300000 }, 850);
  assert.equal(Math.round(cur.profit), 277778);
});

test('accounting identities hold in every cell', () => {
  const res = grid({ policies: [{ name: 'need', target: 'need', discount: 0.3, eligibleShare: 0.4 }] });
  for (const c of res.cells) {
    const m = c.metrics;
    assert.ok(Math.abs(m.revenue.mean - (m.gross.mean - m.scholarshipCost.mean)) < 1e-6);
    assert.ok(Math.abs(m.profit.mean - (m.revenue.mean - m.variableCost.mean - 300000)) < 1e-6);
    assert.ok(m.enrolled.mean <= m.applicants.mean + 1e-9);
  }
});

test('capacity: enrollment never exceeds seats and applicants keep the unconstrained demand', () => {
  const free = grid();
  const capped = grid({ capacity: 800 });
  for (const c of capped.cells) {
    assert.ok(c.metrics.enrolled.p95 <= 800 + 1e-9);
    assert.ok(Math.abs(c.metrics.applicants.mean - at(free, c.price).metrics.applicants.mean) < 1e-9);
  }
  assert.equal(at(capped, 850).metrics.enrolled.mean, 800);
  assert.ok(Math.abs(at(capped, 850).occupancy - 1) < 1e-12);
});

test('merit allocation admits higher-merit students than a lottery when seats are scarce', () => {
  const pop = engine.buildPopulation({ ...engine.normalizeConfig({ ...PRD, prices: [850] }).market }, engine.createRng(3));
  const mean = list => list.reduce((s, i) => s + pop.merit[i], 0) / list.length;
  const accepted = [...Array(pop.n).keys()].filter(i => pop.wtp[i] >= 850);
  const byMerit = [...accepted].sort((a, b) => pop.merit[b] - pop.merit[a]).slice(0, 500);
  const byLot = [...accepted].sort((a, b) => pop.lot[a] - pop.lot[b]).slice(0, 500);
  assert.ok(mean(byMerit) > mean(byLot) + 0.2);
});

test('a need-based scholarship raises enrollment of the poorest tercile when income and WTP are linked', () => {
  const res = grid({ market: { ...PRD.market, incomeLink: 0.7 }, policies: [{ name: 'none', target: 'none' }, { name: 'need', target: 'need', discount: 0.3, eligibleShare: 0.4 }], prices: [975] });
  const none = at(res, 975, 'none'), need = at(res, 975, 'need');
  assert.ok(need.metrics.access1.mean > none.metrics.access1.mean + 0.1);
  assert.ok(need.metrics.scholarshipCost.mean > 0);
  assert.equal(none.metrics.scholarshipCost.mean, 0);
});

test('economic scenarios: an income shock lowers enrollment, a cost shock lowers profit only', () => {
  const res = grid({ scenarios: [{ name: 'baseline' }, { name: 'adverse', incomeShock: -0.1, costShock: 0.05 }, { name: 'cost', incomeShock: 0, costShock: 0.1 }] });
  const base = at(res, 975, 'none', 'baseline'), adv = at(res, 975, 'none', 'adverse'), cost = at(res, 975, 'none', 'cost');
  assert.ok(adv.metrics.enrolled.mean < base.metrics.enrolled.mean);
  assert.ok(adv.metrics.profit.mean < base.metrics.profit.mean);
  assert.equal(cost.metrics.enrolled.mean, base.metrics.enrolled.mean);
  assert.ok(cost.metrics.profit.mean < base.metrics.profit.mean);
});

test('budget limit blocks enrollment even when WTP is high', () => {
  const res = engine.runGrid({ ...PRD, market: { ...PRD.market, budget: { min: 400, max: 700 } }, prices: [800], runs: 10, seed: 1 });
  assert.equal(res.cells[0].metrics.enrolled.mean, 0);
});

test('imported student records are resampled and income column drives the income rank', () => {
  const csv = 'wtp,income\n1000,10\n1200,20\n800,5\n1500,30\n';
  const students = io.parseStudentsCsv(csv);
  assert.equal(students.length, 4);
  const res = engine.runGrid({ market: { size: 400, students, agents: 400 }, unitCost: 100, fixedCost: 0, prices: [1100], runs: 20, seed: 2 });
  // only the 1200 and 1500 records accept 1100: half of the records
  assert.ok(Math.abs(res.cells[0].metrics.enrolled.mean - 200) < 30);
});

test('students csv rejects bad columns, non numbers and ragged rows', () => {
  assert.throws(() => io.parseStudentsCsv('wtp,age\n1,2\n3,4\n'), /unknown column/);
  assert.throws(() => io.parseStudentsCsv('income\n1\n2\n'), /"wtp" column is required/);
  assert.throws(() => io.parseStudentsCsv('wtp\n1\nabc\n'), /not a number/);
  assert.throws(() => io.parseStudentsCsv('wtp,income\n1,2\n3\n'), /fields/);
});

test('assumptions are required and inputs are validated', () => {
  assert.throws(() => engine.runGrid({ ...PRD, unitCost: undefined, prices: [900] }), /unitCost/);
  assert.throws(() => engine.runGrid({ ...PRD, fixedCost: undefined, prices: [900] }), /fixedCost/);
  assert.throws(() => engine.runGrid({ ...PRD, market: { size: 2000 }, prices: [900] }), /WTP assumption/);
  assert.throws(() => engine.runGrid({ ...PRD, market: { wtp: PRD.market.wtp }, prices: [900] }), /market\.size/);
  assert.throws(() => engine.runGrid({ ...PRD, market: { ...PRD.market, wtp: { min: 900, max: 600 } }, prices: [900] }), /below max/);
  assert.throws(() => engine.runGrid({ ...PRD, prices: [] }), /non-empty/);
  assert.throws(() => engine.runGrid({ ...PRD, prices: [900], runs: 0 }), /runs/);
  assert.throws(() => engine.runGrid({ ...PRD, prices: [900], scenarios: [{ name: 'x', incomeShock: -1 }] }), /wipes out/);
  assert.throws(() => engine.runGrid({ ...PRD, prices: [900], policies: [{ name: 'p', target: 'need', discount: 1.5, eligibleShare: 0.2 }] }), /discount/);
  assert.throws(() => engine.priceGrid(900, 600, 25), /above max/);
  assert.throws(() => engine.priceGrid(600, 900, 0), /step/);
});

test('policy and scenario specs parse and reject malformed input', () => {
  assert.deepEqual(io.parsePolicy('need30:need:30:40'), { name: 'need30', target: 'need', discount: 0.3, eligibleShare: 0.4 });
  assert.deepEqual(io.parsePolicy('all10:all:10'), { name: 'all10', target: 'all', discount: 0.1, eligibleShare: 1 });
  assert.throws(() => io.parsePolicy('need30:need:30'), /eligible share/);
  assert.throws(() => io.parsePolicy('x'), /name:target/);
  assert.deepEqual(io.parseScenario('adverse:-10:5'), { name: 'adverse', incomeShock: -0.1, costShock: 0.05 });
  assert.throws(() => io.parseScenario('adverse:-10'), /name:incomeShock/);
});

test('priceGrid gives at least 50 prices for the PRD range and step 18', () => {
  assert.equal(engine.priceGrid(600, 1500, 18).length, 51);
});

test('csv export has one row per cell and a header', () => {
  const res = grid({ prices: [850, 975] });
  const lines = io.toCsv(res).trim().split('\n');
  assert.equal(lines.length, 1 + res.cells.length);
  assert.ok(lines[0].startsWith('scenario,policy,price'));
});

test('performance: 10,000 agents x 50 prices x 1 replica stays under 10 s (RNF-003)', () => {
  const t0 = Date.now();
  engine.runGrid({ ...PRD, market: { ...PRD.market, agents: 10000 }, prices: engine.priceGrid(600, 1500, 18).slice(0, 50), runs: 1, seed: 1 });
  assert.ok(Date.now() - t0 < 10000);
});

test('CLI: exits with an error when an assumption is missing and succeeds with all of them', () => {
  const cli = path.join(__dirname, '..', 'src', 'edu', 'cli.js');
  const missing = spawnSync(process.execPath, [cli, 'tuition', 'optimize', '--price-range', '600,900', '--step', '100', '--cost', '450'], { encoding: 'utf8' });
  assert.equal(missing.status, 1);
  assert.match(missing.stderr, /fixedCost|market\.size|WTP assumption/);
  const ok = spawnSync(process.execPath, [cli, 'tuition', 'optimize', '--wtp', '600,1500', '--cost', '450', '--fixed-cost', '300000', '--market-size', '2000', '--price-range', '600,1500', '--step', '75', '--runs', '20'], { encoding: 'utf8' });
  assert.equal(ok.status, 0, ok.stderr);
  assert.match(ok.stdout, /Best by operating-profit/);
});
