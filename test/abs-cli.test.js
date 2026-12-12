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
