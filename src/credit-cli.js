#!/usr/bin/env node
// CLI: abs-credit <min%> <max%> [options]   sweep annual rates and mark the most profitable one
//      abs-credit stress <min%> <max%> [options]   the same under worse assumptions: which rate holds up?
const { sweepRates, stressRates, STRESS_PRESETS, DEFAULTS } = require('./credit');
const style = require('./style');
style.install();

const USAGE = `Usage: abs-credit <min> <max> [options]      rates in % per year, e.g. abs-credit 15 70
       abs-credit stress <min> <max> [options]   the same under worse assumptions: which rate holds up?
Defaults are ASSUMPTIONS: replace them with your portfolio.

THE LOAN
  --amount N            loan principal (default ${DEFAULTS.amount})
  --term N              months (default ${DEFAULTS.termMonths})
  --funding N           annual cost of funds, % (default ${DEFAULTS.fundingCost * 100})
  --opex N              cost per loan granted (default ${DEFAULTS.opexPerLoan})
  --lgd N               loss given default, 0-1 (default ${DEFAULTS.lgd})

THE APPLICANTS
  --rmax MIN,MAX        annual rates (%) applicants would accept (default ${DEFAULTS.rmaxRange.map(x => x * 100)})
  --pd N                median 12-month default probability, % (default ${DEFAULTS.pdMedian * 100})
  --pd-sigma N          dispersion of risk across applicants (default ${DEFAULTS.pdSigma})
  --rho N               0-1: risky applicants tolerate higher rates (adverse selection; default ${DEFAULTS.rho})
  --pd-sensitivity N    relative rise of PD per +10pp of rate (default ${DEFAULTS.pdSensitivity})

CREDIT POLICY
  --max-pd N            policy: reject applicants with PD above this, % (default: approve all)
  --cap N               legal maximum rate, % (the sweep stops there)

STRESS (abs-credit stress)
  --scenarios A,B       preset scenarios: adverse, severe (default when no --scenario is given)
  --scenario NAME:CHANGES  your own, repeatable: funding=+3 (points), pd=x2 (times), lgd=+0.15, rho=+0.2; no sign = set the value

RUN AND OUTPUT
  --step N              step in percentage points (default 1)
  --market-size N       applicants per period: adds total profit
  --agents N            applicants per simulated pool (default ${DEFAULTS.numAgents})
  --runs N              independent pools to average (default 20)
  --seed N              reproducible result
  --format table|json   output (default table)

  --no-color            plain text, no green (also: NO_COLOR=1; already plain when piped or with --format json)`;

function fail(msg) { if (msg) console.error(style.colorFor(process.stderr) ? style.red(msg) : msg); console.error(USAGE); process.exit(1); }

const WITH_VALUE = new Set(['--step', '--amount', '--term', '--funding', '--opex', '--lgd', '--rmax', '--pd', '--pd-sigma', '--rho', '--pd-sensitivity', '--max-pd', '--cap', '--market-size', '--scenarios', '--agents', '--runs', '--seed', '--format']);
const args = style.consume(process.argv.slice(2)), pos = [], o = {};
for (let i = 0; i < args.length; i++) {
  const a = args[i];
  if (a === '-h' || a === '--help') { console.log(style.helpText(USAGE)); process.exit(0); }
  if (a === '--scenario') { if (args[i + 1] === undefined) fail('Missing value for --scenario'); (o.scenarioList = o.scenarioList || []).push(args[++i]); continue; }
  if (WITH_VALUE.has(a)) { if (args[i + 1] === undefined) fail(`Missing value for ${a}`); o[a.slice(2)] = args[++i]; }
  else if (a.startsWith('--')) fail(`Unknown option: ${a}`);
  else pos.push(a);
}
const stress = pos[0] === 'stress';
if (stress) pos.shift();
if (pos.length !== 2) fail('Give the minimum and maximum annual rate in %');
if (!stress && (o.scenarios !== undefined || o.scenarioList)) fail('--scenarios and --scenario belong to: abs-credit stress <min> <max>');
const n = (v, name) => { const x = Number(v); if (!Number.isFinite(x)) fail(`${name} must be a number`); return x; };
const pct = (v, name) => n(v, name) / 100;

const min = pct(pos[0], 'min'), max = pct(pos[1], 'max');
const opts = { step: o.step !== undefined ? pct(o.step, '--step') : 0.01, runs: o.runs !== undefined ? n(o.runs, '--runs') : 20 };
if (o.amount !== undefined) opts.amount = n(o.amount, '--amount');
if (o.term !== undefined) opts.termMonths = n(o.term, '--term');
if (o.funding !== undefined) opts.fundingCost = pct(o.funding, '--funding');
if (o.opex !== undefined) opts.opexPerLoan = n(o.opex, '--opex');
if (o.lgd !== undefined) opts.lgd = n(o.lgd, '--lgd');
if (o.rmax !== undefined) { const p = o.rmax.split(',').map(x => Number(x) / 100); if (p.length !== 2) fail('--rmax needs MIN,MAX'); opts.rmaxRange = p; }
if (o.pd !== undefined) opts.pdMedian = pct(o.pd, '--pd');
if (o['pd-sigma'] !== undefined) opts.pdSigma = n(o['pd-sigma'], '--pd-sigma');
if (o.rho !== undefined) opts.rho = n(o.rho, '--rho');
if (o['pd-sensitivity'] !== undefined) opts.pdSensitivity = n(o['pd-sensitivity'], '--pd-sensitivity');
if (o['max-pd'] !== undefined) opts.maxPd = pct(o['max-pd'], '--max-pd');
if (o.cap !== undefined) opts.rateCap = pct(o.cap, '--cap');
if (o['market-size'] !== undefined) opts.marketSize = n(o['market-size'], '--market-size');
if (o.agents !== undefined) opts.numAgents = n(o.agents, '--agents');
if (o.seed !== undefined) opts.seed = n(o.seed, '--seed');
if (o.format === 'json') style.setPlain(true); // machine output: never color

if (stress) { runStress(); return; }

let res;
try { res = sweepRates(min, max, opts); } catch (e) { fail(e.message); }
if (o.format === 'json') { console.log(JSON.stringify(res, null, 2)); return; }

const p = x => (x * 100).toFixed(1).padStart(5) + '%';
const m = x => (x < 0 ? '-' : ' ') + Math.abs(x).toFixed(2).padStart(8);
const bestP = res.optimalByProfit.rate, bestV = res.optimalByVolume.rate;
console.log('  rate  take-up  avg PD   interest   funding      loss      opex    profit/applicant');
for (const r of res.rows) {
  const mark = r.rate === bestP ? '  <- max profit' : r.rate === bestV ? '  <- max volume' : '';
  console.log(`${p(r.rate)}  ${p(r.takeUp)}  ${p(r.avgPd)}  ${m(r.interestPerApplicant)} ${m(-r.fundingPerApplicant)} ${m(-r.lossPerApplicant)} ${m(-r.opexPerApplicant)}   ${m(r.profitPerApplicant)}${mark}`);
}
const o1 = res.optimalByProfit;
console.log(`\nBest rate by profit: ${(o1.rate * 100).toFixed(1)}% -> ${o1.profitPerApplicant.toFixed(2)} per applicant, take-up ${(o1.takeUp * 100).toFixed(1)}%, avg PD of booked loans ${(o1.avgPd * 100).toFixed(1)}%`);
if (o1.totalProfit !== undefined) console.log(`Total profit at that rate (market ${opts.marketSize}): ${o1.totalProfit.toFixed(0)}`);
if (!res.profitable) console.log('WARNING: no rate in this range is profitable. Check funding cost, LGD, PD or the range.');
if (res.optimumAtEdge) console.log('WARNING: the optimum is at the edge of the range' + (res.cappedAt ? ` (legal cap ${res.cappedAt * 100}%)` : ': widen the range') + '.');
console.log('\nAssumptions, not measurements: tolerance to the rate, risk and the PD-vs-rate slope are inputs. Calibrate with your real portfolio.');

// ---- abs-credit stress ---------------------------------------------------------------------------------
function parseScenario(text) {
  const i = text.indexOf(':');
  if (i < 1) fail(`--scenario "${text}": use NAME:CHANGES, e.g. "bad:funding=+3,pd=x2"`);
  const sc = { name: text.slice(0, i).trim() };
  const KEYS = { funding: ['fundingCost', 100], pd: ['pdMedian', 100], lgd: ['lgd', 1], rho: ['rho', 1] };
  for (const part of text.slice(i + 1).split(',').map(x => x.trim()).filter(Boolean)) {
    const [k, v] = part.split('=').map(x => x.trim());
    if (!KEYS[k] || !v) fail(`--scenario "${text}": "${part}" is not funding=, pd=, lgd= or rho= followed by a change`);
    const [key, div] = KEYS[k];
    const spec = /^x/i.test(v) ? { mul: Number(v.slice(1)) } : /^[+-]/.test(v) ? { add: Number(v) / div } : { set: Number(v) / div };
    if (!Number.isFinite(Object.values(spec)[0])) fail(`--scenario "${text}": "${v}" is not a number (use +3, -2, x2 or a plain value)`);
    sc[key] = spec;
  }
  if (Object.keys(sc).length === 1) fail(`--scenario "${text}": it changes nothing`);
  return sc;
}

function runStress() {
  const names = o.scenarios !== undefined ? o.scenarios.split(',').map(x => x.trim()).filter(Boolean) : [];
  const custom = (o.scenarioList || []).map(parseScenario);
  const scenarios = [...names, ...custom];
  if (!scenarios.length) scenarios.push('adverse', 'severe');
  let res;
  try { res = stressRates(min, max, opts, scenarios); } catch (e) { fail(e.message); }
  if (o.format === 'json') { console.log(JSON.stringify(res, null, 2)); return; }

  const usedPresets = res.scenarios.filter(s => STRESS_PRESETS[s.name] && scenarios.includes(s.name));
  const w = Math.max(8, ...res.scenarios.map(s => s.name.length));
  const money = x => (x < 0 ? '-' : '') + Math.abs(Math.round(x)).toLocaleString('en-US');
  const pc = x => (x * 100).toFixed(1) + '%';
  console.log(`Stress test: rates ${pc(min)}-${pc(max)} · base + ${res.scenarios.length - 1} scenario(s) · ${opts.runs} runs\n`);
  console.log(`${'Scenario'.padEnd(w)}  funding      PD    LGD    rho   best rate  take-up  PD booked  profit/applicant`);
  for (const sc of res.scenarios) {
    const p = sc.params, ob = sc.sweep.optimalByProfit;
    const head = `${sc.name.padEnd(w)}  ${pc(p.fundingCost).padStart(7)} ${pc(p.pdMedian).padStart(7)} ${p.lgd.toFixed(2).padStart(6)} ${p.rho.toFixed(2).padStart(6)}`;
    console.log(sc.sweep.profitable
      ? `${head}  ${(Math.round(ob.rate * 1000) / 10 + '%').padStart(9)}  ${pc(ob.takeUp).padStart(7)}  ${pc(ob.avgPd).padStart(9)}  ${money(ob.profitPerApplicant).padStart(16)}`
      : `${head}  no rate in the range is profitable`);
  }
  console.log(`\nProfit per applicant by rate:`);
  console.log(`  rate  ${res.scenarios.map(s => s.name.padStart(Math.max(w, 9))).join(' ')}      worst  max regret`);
  const rb = res.robust, best = rb.maximin && rb.maximin.rate, reg = rb.minRegret.rate;
  res.rates.forEach((rate, j) => {
    const c = res.columns[j];
    const tag = (best !== null && rate === best ? '  <- best worst case' : '') + (rate === reg ? '  <- least regret' : '');
    console.log(`${pc(rate).padStart(6)}  ${res.scenarios.map(s => money(s.sweep.rows[j].profitPerApplicant).padStart(Math.max(w, 9))).join(' ')}  ${money(c.worst).padStart(9)}  ${money(c.regret).padStart(10)}${tag}`);
  });
  console.log('');
  if (rb.holdsUp) console.log(`Best worst case: ${pc(rb.maximin.rate)} (profit at least ${money(rb.maximin.worstProfit)} per applicant in every scenario; the worst is "${rb.maximin.scenario}")`);
  else console.log('No rate in this range earns money in every scenario: there is no rate that holds up. Do not read the least-regret rate as a recommendation to lend.');
  console.log(`Least regret:    ${pc(reg)} (never more than ${money(rb.minRegret.maxRegret)} below the best rate of any scenario)`);
  if (res.unprofitableIn.length) console.log(`No rate is profitable in: ${res.unprofitableIn.join(', ')}.`);
  const clamped = res.scenarios.filter(s => s.clamped.length);
  if (clamped.length) console.log(`Note: ${clamped.map(s => `${s.name} (${s.clamped.join(', ')})`).join('; ')} hit the allowed limit of the parameter and was capped.`);
  if (usedPresets.length) console.log(`\nThe preset scenarios are illustrative shifts of YOUR base assumptions: adverse = funding +3 points, PD x2, LGD +0.15, rho +0.2; severe = funding +6 points, PD x3.75, LGD +0.30, rho +0.4. Replace them with the scenarios you fear (--scenario).`);
  console.log('\nAssumptions, not measurements: a stress test shows how much the answer moves, not what will happen. It changes funding, risk, loss and adverse selection together; it does not model sectors, revenue or defaults that move together.');
}
