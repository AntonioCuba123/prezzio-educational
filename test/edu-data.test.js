'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const importers = require('../src/edu/importers');
const validation = require('../src/edu/validate');
const engine = require('../src/edu/engine');

const cli = path.join(__dirname, '..', 'src', 'edu', 'cli.js');
const run = (...args) => spawnSync(process.execPath, [cli, ...args], { encoding: 'utf8', timeout: 60000 });
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'edu-data-'));

const ADM = 'period,career,applicants,admitted,enrolled\n2025-1,Ingenieria,900,600,400\n2025-2,Ingenieria,800,500,350\n2025-1,Derecho,500,300,200\n';
const PEN = 'period,career,tuition,discount_pct,scholarship_students\n2025-1,Ingenieria,1000,10,5\n2025-2,Ingenieria,1100,0,4\n2025-1,Derecho,800,,\n';
const COSTS = 'period,career,category,type,amount\n2025-2,Ingenieria,docentes,variable,70000\n2025-2,Ingenieria,materiales,variable,35000\n2025-2,Ingenieria,campus,fixed,120000\n';
const CAP = 'period,career,campus,seats,occupied\n2025-2,Ingenieria,Lima,300,350\n2025-2,Ingenieria,Arequipa,100,0\n';

test('importers read and summarize the four datasets', () => {
  assert.equal(importers.summarizeDataset('admissions', importers.parseDataset('admissions', ADM)).enrolled, 950);
  const pen = importers.parseDataset('pensions', PEN);
  assert.equal(pen[2].discount_pct, undefined);
  assert.equal(importers.summarizeDataset('costs', importers.parseDataset('costs', COSTS)).fixed_total, 120000);
  assert.equal(importers.summarizeDataset('capacity', importers.parseDataset('capacity', CAP)).seats, 400);
});

test('importers reject inconsistent rows and say where', () => {
  assert.throws(() => importers.parseDataset('admissions', 'period,career,applicants,admitted,enrolled\np,c,10,20,5\n'), /line 2: admitted \(20\) is above applicants/);
  assert.throws(() => importers.parseDataset('admissions', 'period,career,applicants,admitted,enrolled\np,c,10,8,9\n'), /enrolled \(9\) is above admitted/);
  assert.throws(() => importers.parseDataset('admissions', ADM + '2025-1,Ingenieria,1,1,1\n'), /duplicate period \+ career/);
  assert.throws(() => importers.parseDataset('pensions', 'period,career,tuition,discount_pct\np,c,1000,120\n'), /discount_pct must be between/);
  assert.throws(() => importers.parseDataset('costs', 'period,career,category,type,amount\np,c,x,semi,10\n'), /fixed or variable/);
  assert.throws(() => importers.parseDataset('admissions', 'period,career,applicants\np,c,1\n'), /"admitted" column is required/);
  assert.throws(() => importers.parseDataset('admissions', 'period,career,applicants,admitted,enrolled,extra\np,c,1,1,1,1\n'), /unknown column "extra"/);
  assert.throws(() => importers.parseDataset('admissions', 'period,career,applicants,admitted,enrolled\np,c,abc,1,1\n'), /not a number/);
  assert.throws(() => importers.parseDataset('capacity', 'period,career,seats\np,c,0\n'), /seats must be greater than 0/);
  assert.throws(() => importers.parseDataset('other', 'a\n1\n'), /unknown dataset/);
});

test('importers accept quoted names with commas and semicolon delimiters', () => {
  const rows = importers.parseDataset('admissions', 'period;career;applicants;admitted;enrolled\n2025-1;"Ingenieria, Civil";10;8;5\n');
  assert.equal(rows[0].career, 'Ingenieria, Civil');
  assert.equal(importers.parseDataset('admissions', 'period,career,applicants,admitted,enrolled\n2025-1,"Ingenieria, Civil",10,8,5\n')[0].career, 'Ingenieria, Civil');
});

test('buildHistory joins by period and career and derives costs and seats from the latest period', () => {
  const b = importers.buildHistory({
    admissions: importers.parseDataset('admissions', ADM), pensions: importers.parseDataset('pensions', PEN),
    costs: importers.parseDataset('costs', COSTS), capacity: importers.parseDataset('capacity', CAP), career: 'Ingenieria', marketSize: 2000
  });
  assert.deepEqual(b.history.map(h => [h.period, h.price, h.enrolled, h.market_size]), [['2025-1', 900, 400, 2000], ['2025-2', 1100, 350, 2000]]);
  assert.equal(b.derived.period, '2025-2');
  assert.equal(b.derived.unitCost, 300); // 105,000 variable / 350 enrolled
  assert.equal(b.derived.fixedCost, 120000);
  assert.equal(b.derived.capacity, 400);
  assert.equal(b.derived.occupied, 350);
  assert.match(importers.historyToCsv(b.history), /^period,career,price,enrolled,market_size\n2025-1,Ingenieria,900,400,2000/);
});

test('buildHistory reports skipped periods, missing career and no overlap', () => {
  const adm = importers.parseDataset('admissions', ADM + '2026-1,Ingenieria,100,80,60\n');
  const b = importers.buildHistory({ admissions: adm, pensions: importers.parseDataset('pensions', PEN), career: 'Ingenieria' });
  assert.deepEqual(b.skipped, ['2026-1']);
  assert.throws(() => importers.buildHistory({ admissions: adm, pensions: importers.parseDataset('pensions', PEN), career: 'Medicina' }), /no admissions rows for career "Medicina"/);
  assert.throws(() => importers.buildHistory({ admissions: adm, pensions: importers.parseDataset('pensions', PEN) }), /--career is required/);
  assert.throws(() => importers.buildHistory({ admissions: adm, pensions: importers.parseDataset('pensions', 'period,career,tuition\n1999,Ingenieria,500\n'), career: 'Ingenieria' }), /appears in both/);
});

// A history generated from the closed form of uniform WTP 600-1500 and market 2000, no noise.
function exactHistory(prices) {
  return prices.map((price, i) => ({ period: `P${i + 1}`, price, enrolled: 2000 * Math.max(0, Math.min(1, (1500 - price) / 900)), market: 2000 }));
}

test('validate recovers the willingness-to-pay range from a noiseless history', () => {
  const rows = exactHistory([700, 760, 820, 880, 940, 1000, 1060, 1120]);
  const fit = validation.fitUniform(rows.slice(0, 6));
  assert.ok(Math.abs(fit.lo - 600) < 5, `lo ${fit.lo}`);
  assert.ok(Math.abs(fit.hi - 1500) < 5, `hi ${fit.hi}`);
  assert.ok(fit.rmse < 1);
});

test('validate predicts held-out periods and compares with the simple models', () => {
  const rows = exactHistory([700, 760, 820, 880, 940, 1000, 1060, 1120]);
  const rep = validation.validateHistory({ rows, holdoutPeriods: 2, runs: 100, seed: 1 });
  assert.deepEqual(rep.meta.holdout_periods, ['P7', 'P8']);
  assert.equal(rep.rows.length, 2);
  assert.ok(rep.scores.abm.mae < 15, `abm mae ${rep.scores.abm.mae}`);
  assert.ok(rep.scores.abm.mae < rep.scores.naive_last.mae);
  assert.ok(rep.scores.abm.mae < rep.scores.mean_share.mae);
  assert.ok(['abm better', 'abm worse', 'tie'].includes(rep.verdict.abm_vs_best_simple));
  assert.equal(rep.caveats.length, 4);
  assert.match(validation.reportToCsv(rep), /^period,career,price,market,observed,abm,/);
  // same inputs, same output
  assert.deepEqual(validation.validateHistory({ rows, holdoutPeriods: 2, runs: 100, seed: 1 }), rep);
});

test('validate refuses data that cannot support a backtest', () => {
  const rows = exactHistory([700, 760, 820, 880]);
  assert.throws(() => validation.validateHistory({ rows, holdoutPeriods: 4 }), /no training period/);
  assert.throws(() => validation.validateHistory({ rows, holdoutPeriods: 2 }), /at least 3 training/);
  assert.throws(() => validation.validateHistory({ rows: exactHistory([800, 800, 800, 800, 800]), holdoutPeriods: 1 }), /single price/);
  assert.throws(() => validation.validateHistory({ rows, holdoutPeriods: 0 }), /integer >= 1/);
});

test('parseHistory needs a market size (the user assumption) and checks enrollment against it', () => {
  const csv = 'period,price,enrolled\nA,800,100\nB,900,80\n';
  assert.throws(() => validation.parseHistory(csv), /no market size/);
  assert.equal(validation.parseHistory(csv, 'h', 500).length, 2);
  assert.throws(() => validation.parseHistory(csv, 'h', 50), /above the market size/);
  assert.throws(() => validation.parseHistory('period,price\nA,1\n', 'h', 5), /"enrolled" column is required/);
  assert.throws(() => validation.parseHistory('period,price,enrolled\nA,-1,1\n', 'h', 5), /price must be greater than 0/);
});

test('CLI market generate exports a reproducible population', () => {
  const out = path.join(tmp(), 'pop.csv');
  const args = ['market', 'generate', '--agents', '200', '--wtp', '600,1500', '--budget', '500,1200', '--income-link', '0.5', '--seed', '9', '--out', out];
  assert.equal(run(...args).status, 0);
  const first = fs.readFileSync(out, 'utf8');
  assert.equal(first.trim().split('\n').length, 201);
  assert.match(first, /^agent_id,income_rank,wtp,budget,merit\n/);
  run(...args);
  assert.equal(fs.readFileSync(out, 'utf8'), first);
  const other = run('market', 'generate', '--agents', '200', '--wtp', '600,1500', '--seed', '10');
  assert.notEqual(other.stdout, first);
  assert.equal(run('market', 'generate', '--agents', '10').status, 1); // WTP is the user's assumption
});

test('CLI import build then validate works end to end', () => {
  const dir = tmp();
  const f = (name, text) => { const p = path.join(dir, name); fs.writeFileSync(p, text); return p; };
  let adm = 'period,career,applicants,admitted,enrolled\n';
  let pen = 'period,career,tuition\n';
  [700, 760, 820, 880, 940, 1000, 1060, 1120].forEach((price, i) => {
    adm += `P${i + 1},Ingenieria,5000,4000,${Math.round(2000 * (1500 - price) / 900)}\n`;
    pen += `P${i + 1},Ingenieria,${price}\n`;
  });
  const hist = path.join(dir, 'hist.csv');
  const built = run('import', 'build', '--admissions', f('a.csv', adm), '--pensions', f('p.csv', pen), '--career', 'Ingenieria', '--market-size', '2000', '--out', hist);
  assert.equal(built.status, 0, built.stderr);
  const report = path.join(dir, 'report.json');
  const v = run('validate', '--data', hist, '--holdout-periods', '2', '--seed', '1', '--report', '--out', report);
  assert.equal(v.status, 0, v.stderr);
  assert.match(v.stdout, /calibrated uniform willingness to pay/);
  assert.equal(JSON.parse(fs.readFileSync(report, 'utf8')).rows.length, 2);
  const noMarket = run('import', 'build', '--admissions', f('a.csv', adm), '--pensions', f('p.csv', pen), '--career', 'Ingenieria', '--out', path.join(dir, 'h2.csv'));
  assert.equal(run('validate', '--data', path.join(dir, 'h2.csv'), '--holdout-periods', '2').status, 1);
  assert.match(noMarket.stdout, /pass --market-size/);
  assert.match(run('import', 'admissions', f('bad.csv', 'period,career,applicants,admitted,enrolled\np,c,1,2,0\n')).stderr, /above applicants/);
});

test('normalizeMarket validates the market on its own', () => {
  assert.throws(() => engine.normalizeMarket({ size: 10 }), /WTP assumption/);
  assert.equal(engine.normalizeMarket({ size: 50000, wtp: { min: 1, max: 2 } }).agents, 10000);
});
