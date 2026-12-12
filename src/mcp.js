#!/usr/bin/env node
// prezzio-mcp: a Model Context Protocol server (stdio, no dependencies) so an AI agent can run the
// simulations in natural language. It calls the engine directly; it does not shell out to the CLI.
//
// Rule of the house: the user's ASSUMPTIONS (willingness to pay, funding cost, loss given default...) are
// required inputs and are echoed back in every answer. The agent must ask for them, never invent them.
const { runMonteCarlo, sweepPrices } = require('./simulation');
const { sweepRates, stressRates, STRESS_PRESETS, DEFAULTS } = require('./credit');
const EDU_TOOLS = require('./edu/mcp-tools').TOOLS;

const SUPPORTED = ['2024-11-05', '2025-03-26', '2025-06-18'];
const CAVEAT = 'Simulation with synthetic customers and the assumptions listed above. It compares scenarios; it does not predict real sales or defaults. Check the assumptions against real customers or portfolio data.';

class InputError extends Error {}

function num(a, name, { required = false, min = -Infinity, max = Infinity, integer = false, exclusiveMin = false } = {}) {
  const v = a[name];
  if (v === undefined || v === null) {
    if (required) throw new InputError(`Missing required input "${name}". It is a user assumption: ask the user for it instead of guessing.`);
    return undefined;
  }
  if (typeof v !== 'number' || !Number.isFinite(v)) throw new InputError(`"${name}" must be a number, got ${JSON.stringify(v)}`);
  if (v < min || v > max || (exclusiveMin && v === min)) throw new InputError(`"${name}" out of range: ${v} (allowed ${exclusiveMin ? '>' : '>='} ${min}${max !== Infinity ? ` and <= ${max}` : ''})`);
  if (integer && !Number.isInteger(v)) throw new InputError(`"${name}" must be an integer`);
  return v;
}
const r4 = x => (x === undefined ? undefined : Math.round(x * 1e4) / 1e4);
const r2 = x => (x === undefined ? undefined : Math.round(x * 1e2) / 1e2);

function wtpOf(a) {
  const min = num(a, 'wtp_min', { required: true, min: 0, exclusiveMin: false });
  const max = num(a, 'wtp_max', { required: true, min: 0 });
  if (!(max > min)) throw new InputError('"wtp_max" must be greater than "wtp_min"');
  return [min, max];
}
function featuresOf(a) {
  if (a.features_offered === undefined) return undefined;
  if (!Array.isArray(a.features_offered) || a.features_offered.some(f => typeof f !== 'string')) throw new InputError('"features_offered" must be a list of strings');
  return a.features_offered;
}

// The inputs of a rate question (rate_sweep and rate_stress): the user's assumptions are required, the rest has defaults.
function rateInputs(a) {
  const minR = num(a, 'min_rate_pct', { required: true, min: 0 });
  const maxR = num(a, 'max_rate_pct', { required: true, min: 0 });
  if (!(maxR > minR)) throw new InputError('"max_rate_pct" must be greater than "min_rate_pct"');
  const funding = num(a, 'funding_cost_pct', { required: true, min: 0 });
  const lgd = num(a, 'lgd_pct', { required: true, min: 0, max: 100 });
  const rmin = num(a, 'rmax_min_pct', { required: true, min: 0 });
  const rmaxTop = num(a, 'rmax_max_pct', { required: true, min: 0 });
  if (!(rmaxTop > rmin)) throw new InputError('"rmax_max_pct" must be greater than "rmax_min_pct"');
  const o = {
    step: (num(a, 'step_pct', { min: 0, exclusiveMin: true }) ?? 1) / 100,
    amount: num(a, 'amount', { min: 0, exclusiveMin: true }),
    termMonths: num(a, 'term_months', { min: 1, max: 600, integer: true }),
    opexPerLoan: num(a, 'opex_per_loan', { min: 0 }),
    fundingCost: funding / 100,
    lgd: lgd / 100,
    rmaxRange: [rmin / 100, rmaxTop / 100],
    pdMedian: num(a, 'pd_median_pct', { min: 0, max: 100, exclusiveMin: true }) !== undefined ? a.pd_median_pct / 100 : undefined,
    rho: num(a, 'rho', { min: -1, max: 1 }),
    maxPd: num(a, 'max_pd_pct', { min: 0, max: 100, exclusiveMin: true }) !== undefined ? a.max_pd_pct / 100 : undefined,
    rateCap: num(a, 'rate_cap_pct', { min: 0, exclusiveMin: true }) !== undefined ? a.rate_cap_pct / 100 : undefined,
    numAgents: num(a, 'agents', { min: 50, max: 20000, integer: true }) ?? 1000,
    runs: num(a, 'runs', { min: 1, max: 200, integer: true }) ?? 10,
    seed: num(a, 'seed', { integer: true }) ?? 1
  };
  for (const k of Object.keys(o)) if (o[k] === undefined) delete o[k];
  return { minR, maxR, funding, lgd, rmin, rmaxTop, o };
}

const TOOLS = {
  price_sweep: {
    description: 'Sweep a range of prices and find the one that maximizes revenue and the one that maximizes profit, with synthetic customers. REQUIRES the user\'s assumption about what customers would pay (wtp_min, wtp_max): ask for it, never invent it. Results depend mostly on that assumption.',
    inputSchema: {
      type: 'object',
      properties: {
        wtp_min: { type: 'number', description: 'Lowest amount a customer would pay (the user\'s assumption)' },
        wtp_max: { type: 'number', description: 'Highest amount a customer would pay (the user\'s assumption)' },
        min_price: { type: 'number', description: 'Lowest price to test' },
        max_price: { type: 'number', description: 'Highest price to test' },
        step: { type: 'number', description: 'Price step (default: a tenth of the range)' },
        unit_cost: { type: 'number', description: 'Cost per unit sold; adds profit. Ask the user' },
        features_offered: { type: 'array', items: { type: 'string' }, description: 'Features the product offers (optional; without them only price is evaluated)' },
        runs: { type: 'integer', description: 'Repetitions to average (default 30)' },
        agents: { type: 'integer', description: 'Synthetic customers per run (default 500)' },
        seed: { type: 'integer', description: 'Seed for reproducible results (default 1)' }
      },
      required: ['wtp_min', 'wtp_max', 'min_price', 'max_price']
    },
    run(a) {
      const wtp = wtpOf(a);
      const minPrice = num(a, 'min_price', { required: true, min: 0, exclusiveMin: true });
      const maxPrice = num(a, 'max_price', { required: true, min: 0, exclusiveMin: true });
      if (!(maxPrice > minPrice)) throw new InputError('"max_price" must be greater than "min_price"');
      const step = num(a, 'step', { min: 0, exclusiveMin: true }) ?? (maxPrice - minPrice) / 10;
      const unitCost = num(a, 'unit_cost', { min: 0 });
      const runs = num(a, 'runs', { min: 1, max: 500, integer: true }) ?? 30;
      const agents = num(a, 'agents', { min: 10, max: 20000, integer: true }) ?? 500;
      const seed = num(a, 'seed', { integer: true }) ?? 1;
      const features = featuresOf(a);
      const r = sweepPrices({ minPrice, maxPrice, step, runs, numAgents: agents, seed, unitCost, wtpRange: wtp, featuresOffered: features });
      const pick = p => p && { price: p.price, share_who_buy_pct: r2(p.pmfScore), revenue_per_potential_customer: r2(p.expectedRevenue), profit_per_potential_customer: p.expectedProfit === undefined ? undefined : r2(p.expectedProfit) };
      const atEdge = [r.best.revenue, r.best.profit].filter(Boolean).some(p => p.price === r.points[0].price || p.price === r.points[r.points.length - 1].price);
      return {
        assumptions: { wtp_range: wtp, unit_cost: unitCost ?? 'not given (no profit computed)', features_offered: features ?? 'not given (price only)', runs, customers_per_run: agents, seed },
        best_for_revenue: pick(r.best.revenue),
        best_for_profit: pick(r.best.profit),
        warnings: atEdge ? ['The best price sits at the edge of the range tested: widen min_price/max_price.'] : [],
        points: r.points.map(p => ({ price: p.price, share_who_buy_pct: r2(p.pmfScore), revenue: r2(p.expectedRevenue), profit: p.expectedProfit === undefined ? undefined : r2(p.expectedProfit), buy_pct_p10_p90: [r2(p.range.pmfScore.p10), r2(p.range.pmfScore.p90)] })),
        caveat: CAVEAT
      };
    }
  },

  price_check: {
    description: 'Evaluate ONE price: the share of synthetic customers who would buy, with the spread across runs. REQUIRES the user\'s assumption about what customers would pay (wtp_min, wtp_max): ask for it, never invent it.',
    inputSchema: {
      type: 'object',
      properties: {
        price: { type: 'number', description: 'Price to evaluate' },
        wtp_min: { type: 'number', description: 'Lowest amount a customer would pay (the user\'s assumption)' },
        wtp_max: { type: 'number', description: 'Highest amount a customer would pay (the user\'s assumption)' },
        features_offered: { type: 'array', items: { type: 'string' }, description: 'Features offered (optional)' },
        runs: { type: 'integer', description: 'Repetitions (default 100)' },
        agents: { type: 'integer', description: 'Synthetic customers per run (default 200)' },
        seed: { type: 'integer', description: 'Seed (default 1)' }
      },
      required: ['price', 'wtp_min', 'wtp_max']
    },
    run(a) {
      const wtp = wtpOf(a);
      const price = num(a, 'price', { required: true, min: 0, exclusiveMin: true });
      const runs = num(a, 'runs', { min: 1, max: 1000, integer: true }) ?? 100;
      const agents = num(a, 'agents', { min: 10, max: 20000, integer: true }) ?? 200;
      const seed = num(a, 'seed', { integer: true }) ?? 1;
      const features = featuresOf(a);
      const r = runMonteCarlo({ price, tolerance: 15, runs, numAgents: agents, seed, persona: { wtpRange: wtp }, featuresOffered: features });
      return {
        assumptions: { wtp_range: wtp, features_offered: features ?? 'not given (price only)', runs, customers_per_run: agents, seed },
        price,
        share_who_buy_pct: { mean: r2(r.pmfScore.mean), p10: r2(r.pmfScore.p10), p50: r2(r.pmfScore.p50), p90: r2(r.pmfScore.p90) },
        caveat: CAVEAT
      };
    }
  },

  rate_sweep: {
    description: 'Sweep the annual interest rate of a loan and find the rate with the highest expected profit per applicant, accounting for applicants who leave at high rates and for adverse selection (the good borrowers leave first). REQUIRES the user\'s assumptions: cost of funds, loss given default and the range of rates applicants would accept. Ask for them, never invent them. All rates are in percent per year.',
    inputSchema: {
      type: 'object',
      properties: {
        min_rate_pct: { type: 'number', description: 'Lowest annual rate to test, %' },
        max_rate_pct: { type: 'number', description: 'Highest annual rate to test, %' },
        funding_cost_pct: { type: 'number', description: 'Annual cost of funds, % (the user\'s assumption)' },
        lgd_pct: { type: 'number', description: 'Loss given default, % of the balance lost when a borrower defaults (the user\'s assumption)' },
        rmax_min_pct: { type: 'number', description: 'Lowest annual rate any applicant would accept, % (the user\'s assumption)' },
        rmax_max_pct: { type: 'number', description: 'Highest annual rate any applicant would accept, % (the user\'s assumption)' },
        step_pct: { type: 'number', description: 'Rate step in percentage points (default 1)' },
        amount: { type: 'number', description: `Loan principal (default ${DEFAULTS.amount})` },
        term_months: { type: 'integer', description: `Term in months (default ${DEFAULTS.termMonths})` },
        opex_per_loan: { type: 'number', description: `Cost per loan granted (default ${DEFAULTS.opexPerLoan})` },
        pd_median_pct: { type: 'number', description: `Median 12-month default probability, % (default ${DEFAULTS.pdMedian * 100})` },
        rho: { type: 'number', description: `Correlation between tolerating high rates and being risky, -1..1; it drives adverse selection (default ${DEFAULTS.rho})` },
        max_pd_pct: { type: 'number', description: 'Policy: reject applicants above this default probability, % (default: no limit)' },
        rate_cap_pct: { type: 'number', description: 'Legal or policy cap on the rate, % (default: none)' },
        agents: { type: 'integer', description: `Applicants per run (default 1000)` },
        runs: { type: 'integer', description: 'Repetitions to average (default 10)' },
        seed: { type: 'integer', description: 'Seed (default 1)' }
      },
      required: ['min_rate_pct', 'max_rate_pct', 'funding_cost_pct', 'lgd_pct', 'rmax_min_pct', 'rmax_max_pct']
    },
    run(a) {
      const { minR, maxR, funding, lgd, rmin, rmaxTop, o } = rateInputs(a);
      let r;
      try { r = sweepRates(minR / 100, maxR / 100, o); } catch (e) { throw new InputError(e.message); }
      const row = x => x && { rate_pct: r2(x.rate * 100), profit_per_applicant: r2(x.profitPerApplicant), take_up_pct: r2(x.takeUp * 100), avg_default_prob_pct: r2(x.avgPd * 100), approval_pct: r2(x.approvalRate * 100) };
      const warnings = [];
      if (r.optimumAtEdge) warnings.push('The best rate sits at the edge of the range tested (or the cap binds): widen min_rate_pct/max_rate_pct.');
      if (!r.profitable) warnings.push('No rate in the range is profitable under these assumptions.');
      const eff = { amount: DEFAULTS.amount, termMonths: DEFAULTS.termMonths, opexPerLoan: DEFAULTS.opexPerLoan, pdMedian: DEFAULTS.pdMedian, rho: DEFAULTS.rho, ...o };
      return {
        assumptions: {
          provided_by_user: { funding_cost_pct: funding, lgd_pct: lgd, applicants_accept_rates_pct: [rmin, rmaxTop] },
          defaults_in_effect_check_them: { amount: eff.amount, term_months: eff.termMonths, opex_per_loan: eff.opexPerLoan, pd_median_pct: r2(eff.pdMedian * 100), rho: eff.rho, rate_cap_pct: a.rate_cap_pct ?? 'none', max_pd_pct: a.max_pd_pct ?? 'none' },
          runs: o.runs, applicants_per_run: o.numAgents, seed: o.seed
        },
        best_for_profit: row(r.optimalByProfit),
        best_for_volume: row(r.optimalByVolume),
        profitable: r.profitable,
        warnings,
        rows: r.rows.map(row),
        caveat: CAVEAT
      };
    }
  }
};

// rate_stress: the same sweep under worse assumptions, and the rate that holds up. Same required inputs as rate_sweep.
const SHIFT = { type: 'object', description: 'Exactly one of add, mul, set (a number). add and set are in the unit of the field (percentage points for *_pct); mul multiplies.', properties: { add: { type: 'number' }, mul: { type: 'number' }, set: { type: 'number' } } };
TOOLS.rate_stress = {
  description: 'Stress test of a loan rate: runs the rate sweep under the user\'s base assumptions and under worse scenarios, and finds the rate that still earns money in all of them (best worst case) and the rate with the least regret. REQUIRES the same user assumptions as rate_sweep. Scenarios SHIFT those assumptions: use the presets "adverse" and "severe" (illustrative: funding +3/+6 points, default probability x2/x3.75, LGD +15/+30 points, rho +0.2/+0.4) only if the user has no scenarios of their own, and say that they are illustrative; otherwise ask the user which conditions they fear. If no rate earns money in every scenario the result says so: do not present the least-regret rate as a recommendation to lend.',
  inputSchema: {
    type: 'object',
    properties: {
      ...TOOLS.rate_sweep.inputSchema.properties,
      presets: { type: 'array', items: { type: 'string', enum: Object.keys(STRESS_PRESETS) }, description: 'Illustrative preset scenarios (default: adverse and severe, when no custom scenario is given)' },
      scenarios: {
        type: 'array',
        description: 'The user\'s own scenarios, each a shift of the base assumptions',
        items: {
          type: 'object',
          properties: { name: { type: 'string' }, funding_cost_pct: SHIFT, pd_median_pct: SHIFT, lgd_pct: SHIFT, rho: SHIFT },
          required: ['name']
        }
      }
    },
    required: TOOLS.rate_sweep.inputSchema.required
  },
  run(a) {
    const { minR, maxR, funding, lgd, rmin, rmaxTop, o } = rateInputs(a);
    const shift = (v, key, div) => {
      if (v === undefined) return undefined;
      if (v === null || typeof v !== 'object' || Array.isArray(v)) throw new InputError(`"${key}" must be an object with one of add, mul, set`);
      const out = {};
      for (const k of Object.keys(v)) {
        if (!['add', 'mul', 'set'].includes(k)) throw new InputError(`"${key}": unknown key "${k}" (use add, mul or set)`);
        if (typeof v[k] !== 'number' || !Number.isFinite(v[k])) throw new InputError(`"${key}.${k}" must be a number`);
        out[k] = k === 'mul' ? v[k] : v[k] / div;
      }
      return out;
    };
    const custom = a.scenarios === undefined ? [] : a.scenarios;
    if (!Array.isArray(custom)) throw new InputError('"scenarios" must be a list');
    const presets = a.presets === undefined ? (custom.length ? [] : ['adverse', 'severe']) : a.presets;
    if (!Array.isArray(presets) || presets.some(x => typeof x !== 'string')) throw new InputError('"presets" must be a list of names');
    const list = [...presets, ...custom.map(sc => {
      if (!sc || typeof sc !== 'object' || typeof sc.name !== 'string' || !sc.name) throw new InputError('each scenario needs a name');
      const out = { name: sc.name };
      for (const [from, to, div] of [['funding_cost_pct', 'fundingCost', 100], ['pd_median_pct', 'pdMedian', 100], ['lgd_pct', 'lgd', 100], ['rho', 'rho', 1]]) {
        const sh = shift(sc[from], from, div);
        if (sh) out[to] = sh;
      }
      if (Object.keys(out).length === 1) throw new InputError(`scenario "${sc.name}" changes nothing`);
      return out;
    })];
    if (!list.length) throw new InputError('Give at least one scenario');
    let r;
    try { r = stressRates(minR / 100, maxR / 100, o, list); } catch (e) { throw new InputError(e.message); }
    const row = x => x && { rate_pct: r2(x.rate * 100), profit_per_applicant: r2(x.profitPerApplicant), take_up_pct: r2(x.takeUp * 100), avg_default_prob_pct: r2(x.avgPd * 100), approval_pct: r2(x.approvalRate * 100) };
    const warnings = [];
    if (!r.robust.holdsUp) warnings.push('No rate in the range earns money in every scenario: there is no rate that holds up. The least-regret rate is not a recommendation to lend.');
    if (r.unprofitableIn.length) warnings.push(`No rate is profitable in: ${r.unprofitableIn.join(', ')}.`);
    const usedPresets = presets.filter(x => STRESS_PRESETS[x]);
    if (usedPresets.length) warnings.push(`The scenarios ${usedPresets.join(', ')} are illustrative presets chosen by the tool, not the user's: tell the user and ask which conditions they actually fear.`);
    for (const sc of r.scenarios) if (sc.clamped.length) warnings.push(`Scenario "${sc.name}": ${sc.clamped.join(', ')} hit the allowed limit of the parameter and was capped.`);
    const eff = { amount: DEFAULTS.amount, termMonths: DEFAULTS.termMonths, opexPerLoan: DEFAULTS.opexPerLoan, pdMedian: DEFAULTS.pdMedian, rho: DEFAULTS.rho, ...o };
    return {
      assumptions: {
        provided_by_user: { funding_cost_pct: funding, lgd_pct: lgd, applicants_accept_rates_pct: [rmin, rmaxTop] },
        defaults_in_effect_check_them: { amount: eff.amount, term_months: eff.termMonths, opex_per_loan: eff.opexPerLoan, pd_median_pct: r2(eff.pdMedian * 100), rho: eff.rho, rate_cap_pct: a.rate_cap_pct ?? 'none', max_pd_pct: a.max_pd_pct ?? 'none' },
        runs: o.runs, applicants_per_run: o.numAgents, seed: o.seed
      },
      scenarios: r.scenarios.map(sc => ({
        name: sc.name,
        applied: { funding_cost_pct: r2(sc.params.fundingCost * 100), pd_median_pct: r2(sc.params.pdMedian * 100), lgd_pct: r2(sc.params.lgd * 100), rho: r2(sc.params.rho) },
        profitable: sc.sweep.profitable,
        best_for_profit: sc.sweep.profitable ? row(sc.sweep.optimalByProfit) : null
      })),
      holds_up: r.robust.holdsUp,
      best_worst_case: r.robust.maximin && { rate_pct: r2(r.robust.maximin.rate * 100), worst_profit_per_applicant: r2(r.robust.maximin.worstProfit), worst_scenario: r.robust.maximin.scenario },
      least_regret: { rate_pct: r2(r.robust.minRegret.rate * 100), max_regret_per_applicant: r2(r.robust.minRegret.maxRegret) },
      unprofitable_in: r.unprofitableIn,
      warnings,
      by_rate: r.rates.map((rate, j) => ({
        rate_pct: r2(rate * 100),
        profit_per_applicant: Object.fromEntries(r.scenarios.map(sc => [sc.name, r2(sc.sweep.rows[j].profitPerApplicant)])),
        worst: r2(r.columns[j].worst), regret: r2(r.columns[j].regret)
      })),
      caveat: CAVEAT + ' A stress test shows how much the answer moves, not what will happen: it changes funding, risk, loss and adverse selection together and does not model sectors, customers\' revenue or defaults that move together.'
    };
  }
};

Object.assign(TOOLS, EDU_TOOLS);

function send(msg) { process.stdout.write(JSON.stringify(msg) + '\n'); }
const ok = (id, result) => send({ jsonrpc: '2.0', id, result });
const fail = (id, code, message) => send({ jsonrpc: '2.0', id, error: { code, message } });

function handle(msg) {
  const { id, method, params } = msg;
  const isRequest = id !== undefined && id !== null;
  if (!isRequest) return; // notifications (initialized, cancelled...) need no answer
  switch (method) {
    case 'initialize': {
      const asked = params && params.protocolVersion;
      return ok(id, {
        protocolVersion: SUPPORTED.includes(asked) ? asked : SUPPORTED[SUPPORTED.length - 1],
        capabilities: { tools: {} },
        serverInfo: { name: 'prezzio', version: require('../package.json').version },
        instructions: 'Simulate a price, a loan rate or university tuition and scholarships with synthetic customers or students. The user\'s assumptions (what customers or students would pay, costs, market size, cost of funds, loss given default, the rates applicants accept, economic shocks) are REQUIRED inputs: ask the user for them, never invent them, and repeat them when you report results. Results compare scenarios; they are not predictions.'
      });
    }
    case 'ping': return ok(id, {});
    case 'tools/list': return ok(id, { tools: Object.entries(TOOLS).map(([name, t]) => ({ name, description: t.description, inputSchema: t.inputSchema })) });
    case 'tools/call': {
      const tool = TOOLS[params && params.name];
      if (!tool) return fail(id, -32602, `Unknown tool: ${params && params.name}`);
      try {
        const out = tool.run((params && params.arguments) || {});
        return ok(id, { content: [{ type: 'text', text: JSON.stringify(out, null, 2) }] });
      } catch (e) {
        if (!(e instanceof InputError) && !(e instanceof RangeError) && !(e instanceof TypeError)) throw e;
        return ok(id, { isError: true, content: [{ type: 'text', text: e.message }] });
      }
    }
    default: return fail(id, -32601, `Method not found: ${method}`);
  }
}

if (require.main === module) {
  let buf = '';
  process.stdin.setEncoding('utf8');
  process.stdin.on('data', chunk => {
    buf += chunk;
    let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i).trim();
      buf = buf.slice(i + 1);
      if (!line) continue;
      let msg;
      try { msg = JSON.parse(line); } catch { fail(null, -32700, 'Parse error'); continue; }
      try { handle(msg); } catch (e) { fail(msg && msg.id !== undefined ? msg.id : null, -32603, `Internal error: ${e.message}`); }
    }
  });
}

module.exports = { handle, TOOLS };
