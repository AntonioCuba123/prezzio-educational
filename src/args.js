// Reads the command line (and --config) into { positional, opts, segments }. No validation of values here: see context.js.
const fs = require('fs');
const style = require('../style');
const { USAGE } = require('./usage');
const { fail, pct } = require('./util');

function parseCommandLine() {
  const args = style.consume(process.argv.slice(2));
  const positional = [];
  const opts = {};
  const WITH_VALUE = new Set(['--features', '--seed', '--wtp', '--cost', '--step', '--runs', '--wtp-file', '--wtp-col', '--format', '--fixed-cost', '--market-size', '--agents', '--distribution', '--config', '--wtp-grid', '--buyers', '--total', '--survey', '--switching-cost', '--incumbent-share', '--incumbent-price', '--feature-weights', '--must-have', '--tolerance-pct', '--churn', '--horizon', '--discount', '--cac', '--observed', '--prior-sd', '--visitors', '--strategies', '--epsilon', '--test-share']);

  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (WITH_VALUE.has(a)) {
      const v = args[++i];
      if (v === undefined) fail(`Missing value for ${a}`);
      opts[a.slice(2)] = v;
    } else if (a === '--smooth') {
      opts.smooth = true;
    } else if (a === '--wtp-by-coverage') {
      opts['wtp-by-coverage'] = true;
    } else if (a === '-h' || a === '--help') {
      console.log(style.helpText(USAGE));
      process.exit(0);
    } else if (a.startsWith('--')) {
      fail(`Unknown option: ${a}`);
    } else {
      positional.push(a);
    }
  }


  // ---- --config: a JSON file with the same options; explicit flags win -----------------
  let segments;
  if (opts.config !== undefined) {
    let cfg;
    try {
      cfg = JSON.parse(fs.readFileSync(opts.config, 'utf8'));
    } catch (e) {
      fail(`Cannot read config ${opts.config}: ${e.message}`);
    }
    if (cfg === null || typeof cfg !== 'object' || Array.isArray(cfg)) fail(`${opts.config}: the config must be a JSON object`);
    const KEYS = { features: 'features', wtp: 'wtp', cost: 'cost', fixedCost: 'fixed-cost', marketSize: 'market-size', seed: 'seed', runs: 'runs',
      step: 'step', format: 'format', distribution: 'distribution', smooth: 'smooth', wtpFile: 'wtp-file', wtpCol: 'wtp-col', agents: 'agents', buyers: 'buyers', total: 'total', survey: 'survey', switchingCost: 'switching-cost', incumbentShare: 'incumbent-share', incumbentPrice: 'incumbent-price', featureWeights: 'feature-weights', mustHave: 'must-have', tolerancePct: 'tolerance-pct', wtpByCoverage: 'wtp-by-coverage', churn: 'churn', horizon: 'horizon', discount: 'discount', cac: 'cac', observed: 'observed', priorSd: 'prior-sd', visitors: 'visitors', strategies: 'strategies', epsilon: 'epsilon', testShare: 'test-share' };
    for (const [k, v] of Object.entries(cfg)) {
      if (k === 'segments') { segments = v; continue; }
      if (k === 'wtpGrid') {
        if (!Array.isArray(v) || v.some(r => !Array.isArray(r))) fail(`${opts.config}: "wtpGrid" must be a list of [min, max] pairs`);
        if (opts['wtp-grid'] === undefined) opts['wtp-grid'] = v.map(r => r.join(',')).join(';');
        continue;
      }
      if (k.startsWith('_') || k === 'price' || k === 'tolerance' || k === 'sweep') continue; // keys starting with _ are notes
      if (!(k in KEYS)) fail(`${opts.config}: unknown key "${k}". Allowed: price, tolerance, sweep, segments, wtpGrid, ${Object.keys(KEYS).join(', ')}`);
      const flag = KEYS[k];
      if (k === 'observed' && Array.isArray(v) && v.every(o => o && typeof o === 'object')) {
        if (opts[flag] === undefined) opts[flag] = v.map(o => `${o.price}:${o.buyers}/${o.total}`).join(',');
        continue;
      }
      if (k === 'featureWeights' && v !== null && typeof v === 'object' && !Array.isArray(v)) {
        if (opts[flag] === undefined) opts[flag] = Object.entries(v).map(([n, w]) => `${n}=${w}`).join(',');
        continue;
      }
      if (opts[flag] === undefined) opts[flag] = Array.isArray(v) ? v.join(',') : flag === 'smooth' ? (v === true ? true : undefined) : String(v);
    }
    if (positional.length === 0) {
      if (cfg.sweep) {
        if (cfg.sweep.min === undefined || cfg.sweep.max === undefined) fail(`${opts.config}: "sweep" needs min and max`);
        positional.push('sweep', String(cfg.sweep.min), String(cfg.sweep.max));
        if (cfg.sweep.step !== undefined && opts.step === undefined) opts.step = String(cfg.sweep.step);
      } else if (cfg.price !== undefined) {
        positional.push(String(cfg.price));
      }
    }
    // The configured tolerance applies whenever the command line gives none (even if it overrides the price)
    if (positional.length === 1 && positional[0] !== 'sweep' && cfg.tolerance !== undefined) positional.push(String(cfg.tolerance));
  }
  return { positional, opts, segments };
}

module.exports = { parseCommandLine };
