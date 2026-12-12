'use strict';
// Smoke tests of the original `abs` command line (price and rate simulation), repaired after its folders were flattened.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { spawnSync } = require('child_process');

const run = (script, ...args) => spawnSync(process.execPath, [path.join(__dirname, '..', 'src', script), ...args], { encoding: 'utf8', timeout: 30000 });

test('abs <price> evaluates one price reproducibly', () => {
  const a = run('cli.js', '5', '--wtp', '3,8', '--seed', '1');
  const b = run('cli.js', '5', '--wtp', '3,8', '--seed', '1');
  assert.equal(a.status, 0, a.stderr);
  assert.match(a.stdout, /Price: \$5/);
  assert.equal(a.stdout, b.stdout);
});

test('abs sweep marks the best revenue price', () => {
  const r = run('cli.js', 'sweep', '30', '80', '--step', '10', '--wtp', '30,80', '--runs', '20', '--seed', '1');
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /max revenue/);
});

test('abs practice lists and runs a lesson', () => {
  assert.match(run('cli.js', 'practice').stdout, /LEARN BY DOING/);
  assert.match(run('cli.js', 'practice', '1').stdout, /LESSON 1 OF/);
});

test('abs reports a clear error for a missing option', () => {
  const r = run('cli.js', 'check');
  assert.notEqual(r.status, 0);
  assert.match(r.stderr + r.stdout, /check needs/);
});

test('abs-credit sweeps rates', () => {
  const r = run('credit-cli.js', '15', '30');
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /profit\/applicant/);
});

// ---- the remaining commands: survey, check, impact, learn, experiment ----------------------------
const fs = require('fs');
const os = require('os');

function tmpFile(name, text) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'abs-test-'));
  const file = path.join(dir, name);
  fs.writeFileSync(file, text);
  return file;
}

test('abs survey van-westendorp reads the four price points', () => {
  let csv = 'too cheap,cheap,expensive,too expensive\n';
  for (let i = 0; i < 20; i++) { const b = 20 + i; csv += [b * 0.5, b * 0.8, b * 1.3, b * 1.8].join(',') + '\n'; }
  const r = run('cli.js', 'survey', 'van-westendorp', tmpFile('vw.csv', csv));
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /20 respondents/);
  assert.match(r.stdout, /Range of acceptable prices/);
});

test('abs survey gabor-granger finds the best tested price', () => {
  const csv = 'id,20,30,40\n1,yes,yes,no\n2,yes,no,no\n3,yes,yes,yes\n4,yes,yes,no\n';
  const r = run('cli.js', 'survey', 'gabor-granger', tmpFile('gg.csv', csv));
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /Best tested price by revenue: \$30/);
});

test('abs survey rejects an unknown type and a missing file', () => {
  assert.notEqual(run('cli.js', 'survey', 'other', 'x.csv').status, 0);
  assert.notEqual(run('cli.js', 'survey', 'van-westendorp', path.join(os.tmpdir(), 'does-not-exist.csv')).status, 0);
});

test('abs check compares a real result with the simulation', () => {
  const r = run('cli.js', 'check', '49', '--buyers', '31', '--total', '200', '--wtp', '30,80', '--seed', '1');
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /31 of 200 bought/);
  assert.match(r.stdout, /Mismatch/);
});

test('abs impact ranks the features offered and refuses unknown ones', () => {
  const ok = run('cli.js', 'impact', '49', '--features', 'Feature A,Feature B', '--wtp', '30,80', '--seed', '1');
  assert.equal(ok.status, 0, ok.stderr);
  assert.match(ok.stdout, /Biggest gain/);
  const bad = run('cli.js', 'impact', '49', '--features', 'Feature A,Nope', '--wtp', '30,80');
  assert.equal(bad.status, 1);
  assert.match(bad.stderr + bad.stdout, /unknown feature "Nope"\. Known features: Feature A/);
});

test('abs learn updates the WTP scale from observed results', () => {
  const r = run('cli.js', 'learn', '30', '80', '--observed', '49:31/200,59:22/190', '--seed', '1');
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /Posterior: WTP/);
});

test('abs experiment compares allocation strategies reproducibly', () => {
  const a = run('cli.js', 'experiment', '30', '80', '--visitors', '500', '--seed', '1');
  const b = run('cli.js', 'experiment', '30', '80', '--visitors', '500', '--seed', '1');
  assert.equal(a.status, 0, a.stderr);
  assert.match(a.stdout, /thompson/);
  assert.equal(a.stdout, b.stdout);
});

test('abs sweep with --wtp-grid, json output and a config file', () => {
  const grid = run('cli.js', 'sweep', '30', '70', '--step', '10', '--wtp-grid', '30,60;40,80', '--runs', '10', '--seed', '1');
  assert.equal(grid.status, 0, grid.stderr);
  assert.match(grid.stdout, /least regret/);
  const json = run('cli.js', '49', '--wtp', '30,80', '--runs', '5', '--seed', '1', '--format', 'json');
  assert.equal(JSON.parse(json.stdout).price, 49);
  const cfg = tmpFile('c.json', JSON.stringify({ price: 49, wtp: [30, 80], cost: 20, seed: 1 }));
  const viaConfig = run('cli.js', '--config', cfg);
  assert.equal(viaConfig.status, 0, viaConfig.stderr);
  assert.match(viaConfig.stdout, /Expected profit/);
});

test('abs rejects unknown options and inverted ranges', () => {
  assert.notEqual(run('cli.js', '49', '--bogus').status, 0);
  assert.match(run('cli.js', 'sweep', '80', '30').stderr, /greater than/);
});
