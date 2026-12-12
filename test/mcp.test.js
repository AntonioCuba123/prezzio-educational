'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { spawnSync } = require('child_process');
const { TOOLS } = require('../src/mcp');

const BASE = { wtp_min: 600, wtp_max: 1500, unit_cost: 450, fixed_cost: 300000, market_size: 2000, runs: 30, seed: 1 };
const EDU = ['tuition_optimize', 'scholarship_compare', 'tuition_stress', 'tuition_benchmark'];

test('education tools are registered next to the price and rate tools', () => {
  for (const name of [...EDU, 'price_sweep', 'rate_sweep']) assert.ok(TOOLS[name], name);
  for (const name of EDU) assert.ok(TOOLS[name].inputSchema.required.includes('wtp_min'));
});

test('tuition_optimize finds the closed-form optimum and echoes the assumptions', () => {
  const out = TOOLS.tuition_optimize.run({ ...BASE, min_price: 600, max_price: 1500, step: 75, current_price: 850 });
  assert.equal(out.best.price, 975);
  assert.equal(out.assumptions.provided_by_user.unit_cost, 450);
  assert.equal(out.assumptions.method.seed, 1);
  assert.ok(out.versus_current.profit_change_pct > 0);
  assert.ok(out.frontier_prices.includes(975));
  assert.match(out.caveat, /does not predict/);
});

test('tuition_optimize respects a minimum enrollment', () => {
  const out = TOOLS.tuition_optimize.run({ ...BASE, min_price: 600, max_price: 1500, step: 75, min_enrollment: 1500 });
  assert.ok(out.best.enrolled >= 1500);
  assert.ok(out.best.price < 975);
});

test('every tool refuses to run without the user assumptions', () => {
  for (const missing of ['wtp_min', 'unit_cost', 'fixed_cost', 'market_size']) {
    const a = { ...BASE, min_price: 600, max_price: 900, step: 100, price: 900, policies: [{ name: 'p', target: 'all', discount_pct: 10 }], scenarios: [{ name: 's', income_shock_pct: -5, cost_shock_pct: 0 }] };
    delete a[missing];
    for (const name of EDU) assert.throws(() => TOOLS[name].run(a), /Missing required input|market\.size|unitCost|fixedCost|WTP assumption/, `${name} without ${missing}`);
  }
});

test('scholarship_compare adds the reference, warns when income_link is 0, and ranks need-based access', () => {
  const policies = [{ name: 'need30', target: 'need', discount_pct: 30, eligible_pct: 40 }];
  const flat = TOOLS.scholarship_compare.run({ ...BASE, price: 975, policies });
  assert.equal(flat.policies[0].policy, 'none');
  assert.equal(flat.warnings.length, 1);
  const linked = TOOLS.scholarship_compare.run({ ...BASE, income_link: 0.7, price: 975, policies });
  assert.equal(linked.warnings.length, 0);
  assert.ok(linked.policies[1].access_pct_by_income_tercile[0] > linked.policies[0].access_pct_by_income_tercile[0] + 10);
  assert.ok(linked.policies[1].scholarship_cost > 0);
});

test('scholarship_compare rejects malformed policies', () => {
  assert.throws(() => TOOLS.scholarship_compare.run({ ...BASE, price: 975, policies: [] }), /non-empty/);
  assert.throws(() => TOOLS.scholarship_compare.run({ ...BASE, price: 975, policies: [{ name: 'x', target: 'need', discount_pct: 30 }] }), /eligible_pct/);
  assert.throws(() => TOOLS.scholarship_compare.run({ ...BASE, price: 975, policies: [{ name: 'x', target: 'other', discount_pct: 30, eligible_pct: 10 }] }), /target/);
});

test('tuition_stress includes the baseline and shows lower enrollment under an income shock', () => {
  const out = TOOLS.tuition_stress.run({ ...BASE, price: 975, scenarios: [{ name: 'adverse', income_shock_pct: -10, cost_shock_pct: 5 }] });
  assert.deepEqual(out.scenarios.map(s => s.scenario), ['baseline', 'adverse']);
  assert.ok(out.scenarios[1].enrollment_vs_baseline_pct < 0);
  assert.throws(() => TOOLS.tuition_stress.run({ ...BASE, price: 975, scenarios: [] }), /non-empty/);
});

test('tuition_benchmark reports a consistent engine', () => {
  const out = TOOLS.tuition_benchmark.run({ ...BASE, min_price: 600, max_price: 1500, step: 75 });
  assert.equal(out.engine_consistent, true);
  assert.equal(out.closed_form_optimum.price, 975);
});

test('stdio server lists the education tools and answers a call', () => {
  const server = path.join(__dirname, '..', 'src', 'mcp.js');
  const input = [
    { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18' } },
    { jsonrpc: '2.0', id: 2, method: 'tools/list' },
    { jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'tuition_stress', arguments: { ...BASE, price: 975, scenarios: [{ name: 'adverse', income_shock_pct: -10, cost_shock_pct: 5 }] } } },
    { jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'tuition_stress', arguments: { price: 975 } } }
  ].map(m => JSON.stringify(m)).join('\n') + '\n';
  const r = spawnSync(process.execPath, [server], { input, encoding: 'utf8', timeout: 20000 });
  const lines = r.stdout.trim().split('\n').map(l => JSON.parse(l));
  assert.equal(lines[0].result.serverInfo.version, '0.1.0');
  const names = lines[1].result.tools.map(t => t.name);
  for (const n of EDU) assert.ok(names.includes(n), n);
  assert.match(lines[2].result.content[0].text, /baseline/);
  assert.equal(lines[3].result.isError, true);
});
