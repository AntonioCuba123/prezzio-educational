'use strict';
// MCP tools for the education engine. They call the engine directly (no shelling out to the CLI).
// The user's assumptions (WTP, costs, market size, shocks) are required inputs: the agent must ask, never invent.
const engine = require('./engine');

const CAVEAT = 'Simulation with synthetic students and the assumptions listed above. It compares scenarios; it does not predict real enrollment. Simulated acceptance is not observed enrollment, and it identifies no causal effects. Check the assumptions against institutional data.';
const MAX_PRICES_MCP = 200;

const r2 = x => (x === null || x === undefined ? x : Math.round(x * 100) / 100);
const r4 = x => (x === null || x === undefined ? x : Math.round(x * 1e4) / 1e4);

function num(a, name, { required = false, min = -Infinity, max = Infinity, integer = false, gt = false } = {}) {
  const v = a[name];
  if (v === undefined || v === null) {
    if (required) throw new RangeError(`Missing required input "${name}". It is a user assumption: ask the user for it instead of guessing.`);
    return undefined;
  }
  if (typeof v !== 'number' || !Number.isFinite(v)) throw new RangeError(`"${name}" must be a number, got ${JSON.stringify(v)}`);
  if (v < min || v > max || (gt && v === min)) throw new RangeError(`"${name}" out of range: ${v}`);
  if (integer && !Number.isInteger(v)) throw new RangeError(`"${name}" must be an integer`);
  return v;
}

const ASSUMPTION_PROPS = {
  wtp_min: { type: 'number', description: 'Lowest monthly (or per-period) amount a student would pay: the user\'s assumption' },
  wtp_max: { type: 'number', description: 'Highest amount a student would pay: the user\'s assumption' },
  unit_cost: { type: 'number', description: 'Variable cost per enrolled student, same horizon as the price: ask the user' },
  fixed_cost: { type: 'number', description: 'Fixed cost, same horizon as the price: ask the user' },
  market_size: { type: 'integer', description: 'Potential students in the market: ask the user' },
  budget_min: { type: 'number', description: 'Optional: lowest education budget; rises with household income. Give both budget_min and budget_max or neither' },
  budget_max: { type: 'number', description: 'Optional: highest education budget' },
  income_link: { type: 'number', description: 'Optional, 0-1: how tightly household income follows WTP (default 0, independent). Needed for need-based scholarships to matter' },
  income_passthrough: { type: 'number', description: 'Optional: elasticity of WTP and budget to an income shock (default 1)' },
  capacity: { type: 'number', description: 'Optional: seats. Without it there is no capacity limit' },
  allocation: { type: 'string', enum: ['lottery', 'merit'], description: 'Optional: how seats are given when demand exceeds capacity (default lottery)' },
  agents: { type: 'integer', description: 'Synthetic students per replica (default min(market_size, 10000), max 20000)' },
  runs: { type: 'integer', description: 'Replicas (default 100, max 500)' },
  seed: { type: 'integer', description: 'Seed for reproducible results (default 42)' }
};
const ASSUMPTION_REQUIRED = ['wtp_min', 'wtp_max', 'unit_cost', 'fixed_cost', 'market_size'];

function baseConfig(a) {
  const budgetMin = num(a, 'budget_min', { min: 0 });
  const budgetMax = num(a, 'budget_max', { min: 0 });
  if ((budgetMin === undefined) !== (budgetMax === undefined)) throw new RangeError('give both budget_min and budget_max, or neither');
  const market = {
    size: num(a, 'market_size', { required: true, min: 1, integer: true }),
    wtp: { min: num(a, 'wtp_min', { required: true, min: 0 }), max: num(a, 'wtp_max', { required: true, min: 0 }) },
    incomeLink: num(a, 'income_link', { min: 0, max: 1 }),
    agents: num(a, 'agents', { min: 10, max: 20000, integer: true })
  };
  if (budgetMin !== undefined) market.budget = { min: budgetMin, max: budgetMax };
  const allocation = a.allocation;
  if (allocation !== undefined && !['lottery', 'merit'].includes(allocation)) throw new RangeError('allocation must be lottery or merit');
  return {
    market,
    unitCost: num(a, 'unit_cost', { required: true, min: 0 }),
    fixedCost: num(a, 'fixed_cost', { required: true, min: 0 }),
    capacity: num(a, 'capacity', { min: 0, gt: true }),
    allocation,
    incomePassThrough: num(a, 'income_passthrough', { min: 0, max: 5 }),
    runs: num(a, 'runs', { min: 1, max: 500, integer: true }) ?? 100,
    seed: num(a, 'seed', { min: 0, integer: true })
  };
}

function priceList(a) {
  const min = num(a, 'min_price', { required: true, min: 0, gt: true });
  const max = num(a, 'max_price', { required: true, min: 0, gt: true });
  const step = num(a, 'step', { required: true, min: 0, gt: true });
  const prices = engine.priceGrid(min, max, step);
  if (prices.length > MAX_PRICES_MCP) throw new RangeError(`too many prices (${prices.length}); max ${MAX_PRICES_MCP} through MCP. Increase the step`);
  return prices;
}

function cellOut(c) {
  const m = c.metrics;
  return {
    price: c.price,
    enrolled: r2(m.enrolled.mean), enrolled_p5_p95: [r2(m.enrolled.p5), r2(m.enrolled.p95)],
    conversion_pct: r2(c.conversion * 100), occupancy_pct: c.occupancy === null ? null : r2(c.occupancy * 100),
    revenue: r2(m.revenue.mean), scholarship_cost: r2(m.scholarshipCost.mean), profit: r2(m.profit.mean),
    profit_p5_p95: [r2(m.profit.p5), r2(m.profit.p95)], prob_loss_pct: r2(c.probLoss * 100),
    elasticity: r2(c.elasticity), break_even_students: r2(c.breakEvenStudents),
    access_pct_by_income_tercile: [r2(m.access1.mean * 100), r2(m.access2.mean * 100), r2(m.access3.mean * 100)]
  };
}

function assumptionsOut(result, extra = {}) {
  const a = result.meta.assumptions;
  return {
    provided_by_user: { wtp_range: a.wtp, unit_cost: a.unitCost, fixed_cost: a.fixedCost, market_size: result.meta.marketSize, ...extra },
    in_effect_check_them: { budget: a.budget, income_link: a.incomeLink, income_passthrough: a.incomePassThrough, capacity: a.capacity, allocation: a.allocation },
    method: { engine: result.meta.engine, version: result.meta.version, seed: result.meta.seed, runs: result.meta.runs, agents_per_replica: result.meta.agents }
  };
}

const POLICY_PROP = {
  type: 'object',
  properties: {
    name: { type: 'string' },
    target: { type: 'string', enum: ['all', 'need', 'merit'], description: 'all students, the lowest-income share (need) or the highest-merit share (merit)' },
    discount_pct: { type: 'number', description: 'Discount on the list price, 0-100' },
    eligible_pct: { type: 'number', description: 'Share of students eligible, 0-100 (ignored for target all)' }
  },
  required: ['name', 'target', 'discount_pct']
};

function policiesOf(a) {
  if (!Array.isArray(a.policies) || a.policies.length === 0) throw new RangeError('"policies" must be a non-empty list of scholarship policies the user wants to compare');
  return a.policies.map((p, i) => {
    if (!p || typeof p !== 'object') throw new RangeError(`policies[${i}] must be an object`);
    const discount = num(p, 'discount_pct', { required: true, min: 0, max: 100 });
    const eligible = p.target === 'all' ? 100 : num(p, 'eligible_pct', { required: true, min: 0, max: 100 });
    if (!['all', 'need', 'merit'].includes(p.target)) throw new RangeError(`policies[${i}].target must be all, need or merit`);
    return { name: String(p.name), target: p.target, discount: discount / 100, eligibleShare: eligible / 100 };
  });
}

const TOOLS = {
  tuition_optimize: {
    description: 'Sweep tuition prices with synthetic students and find the price that maximizes operating profit, enrollment or revenue, with a minimum-enrollment constraint and the profit/enrollment trade-off. REQUIRES the user\'s assumptions (WTP range, variable and fixed cost, market size): ask for them, never invent them.',
    inputSchema: {
      type: 'object',
      properties: {
        ...ASSUMPTION_PROPS,
        min_price: { type: 'number', description: 'Lowest price to test' },
        max_price: { type: 'number', description: 'Highest price to test' },
        step: { type: 'number', description: 'Price step' },
        objective: { type: 'string', enum: ['operating-profit', 'enrollment', 'revenue'], description: 'Default operating-profit' },
        min_enrollment: { type: 'number', description: 'Optional access constraint: minimum mean enrollment' },
        current_price: { type: 'number', description: 'Optional: current tuition, to compare against' }
      },
      required: [...ASSUMPTION_REQUIRED, 'min_price', 'max_price', 'step']
    },
    run(a) {
      const cfg = baseConfig(a);
      let prices = priceList(a);
      const current = num(a, 'current_price', { min: 0, gt: true });
      if (current !== undefined && !prices.includes(current)) prices = [...prices, current].sort((x, y) => x - y);
      const objective = a.objective === undefined ? 'operating-profit' : a.objective;
      const minEnrollment = num(a, 'min_enrollment', { min: 0 });
      const result = engine.runGrid({ ...cfg, prices });
      const best = engine.pickBest(result.cells, objective, minEnrollment);
      const frontier = engine.paretoFrontier(result.cells);
      const cur = current === undefined ? null : result.cells.find(c => c.price === current);
      const warnings = [];
      if (best && (best.price === prices[0] || best.price === prices[prices.length - 1])) warnings.push('The best price sits at the edge of the range tested: widen min_price/max_price.');
      if (!best) warnings.push('No price meets min_enrollment in this range.');
      return {
        assumptions: assumptionsOut(result),
        objective, min_enrollment: minEnrollment ?? null,
        best: best && cellOut(best),
        versus_current: cur && best && { current: cellOut(cur), profit_change_pct: cur.metrics.profit.mean === 0 ? null : r2(((best.metrics.profit.mean - cur.metrics.profit.mean) / Math.abs(cur.metrics.profit.mean)) * 100), enrollment_change_pct: cur.metrics.enrolled.mean === 0 ? null : r2(((best.metrics.enrolled.mean - cur.metrics.enrolled.mean) / cur.metrics.enrolled.mean) * 100) },
        frontier_prices: frontier.map(c => c.price),
        warnings,
        points: result.cells.map(cellOut),
        caveat: CAVEAT + ' The frontier lists prices not beaten on both mean profit and mean enrollment; choosing among them is a decision for people.'
      };
    }
  },

  scholarship_compare: {
    description: 'Compare scholarship policies (all, need-based, merit-based) at one list price against no scholarship: enrollment, scholarship cost, cost per extra student, profit and access by income tercile. REQUIRES the user\'s assumptions and the policies to compare. Need-based policies only matter if income_link > 0: ask the user.',
    inputSchema: {
      type: 'object',
      properties: { ...ASSUMPTION_PROPS, price: { type: 'number', description: 'List price' }, policies: { type: 'array', items: POLICY_PROP, description: 'Policies to compare; "no scholarship" is always added as the reference' } },
      required: [...ASSUMPTION_REQUIRED, 'price', 'policies']
    },
    run(a) {
      const cfg = baseConfig(a);
      const price = num(a, 'price', { required: true, min: 0, gt: true });
      const policies = [{ name: 'none', target: 'none' }, ...policiesOf(a)];
      const result = engine.runGrid({ ...cfg, prices: [price], policies });
      const base = result.cells.find(c => c.policy === 'none');
      const warnings = [];
      if (cfg.market.incomeLink === undefined || cfg.market.incomeLink === 0) warnings.push('income_link is 0: income is independent of willingness to pay, so need-based policies target students no more price-sensitive than the rest. Ask the user for income_link.');
      return {
        assumptions: assumptionsOut(result, { price }),
        policies: result.cells.map(c => {
          const extra = c.metrics.enrolled.mean - base.metrics.enrolled.mean;
          return { policy: c.policy, ...cellOut(c), recipients: r2(c.metrics.recipients.mean), cost_per_extra_student: c === base ? null : extra > 0.5 ? r2(c.metrics.scholarshipCost.mean / extra) : 'no enrollment gain' };
        }),
        warnings,
        caveat: CAVEAT + ' Scholarship cost includes discounts given to students who would have enrolled anyway.'
      };
    }
  },

  tuition_stress: {
    description: 'Run a tuition price under economic scenarios (income shock and variable-cost shock) and report the effect on enrollment, profit, probability of loss and access. REQUIRES the user\'s assumptions and the scenario shocks: ask for them, never invent them. A baseline with no shocks is always included.',
    inputSchema: {
      type: 'object',
      properties: {
        ...ASSUMPTION_PROPS,
        price: { type: 'number', description: 'List price to stress' },
        scenarios: { type: 'array', items: { type: 'object', properties: { name: { type: 'string' }, income_shock_pct: { type: 'number', description: 'Change of household income, e.g. -10' }, cost_shock_pct: { type: 'number', description: 'Change of variable cost, e.g. 5' } }, required: ['name', 'income_shock_pct', 'cost_shock_pct'] } }
      },
      required: [...ASSUMPTION_REQUIRED, 'price', 'scenarios']
    },
    run(a) {
      const cfg = baseConfig(a);
      const price = num(a, 'price', { required: true, min: 0, gt: true });
      if (!Array.isArray(a.scenarios) || a.scenarios.length === 0) throw new RangeError('"scenarios" must be a non-empty list of scenarios defined by the user');
      const scenarios = [{ name: 'baseline', incomeShock: 0, costShock: 0 }, ...a.scenarios.map((s, i) => {
        if (!s || typeof s !== 'object') throw new RangeError(`scenarios[${i}] must be an object`);
        return { name: String(s.name), incomeShock: num(s, 'income_shock_pct', { required: true, min: -100, max: 1000 }) / 100, costShock: num(s, 'cost_shock_pct', { required: true, min: -100, max: 1000 }) / 100 };
      })];
      const result = engine.runGrid({ ...cfg, prices: [price], scenarios });
      const base = result.cells.find(c => c.scenario === 'baseline');
      return {
        assumptions: assumptionsOut(result, { price, scenarios: scenarios.map(s => ({ name: s.name, income_shock_pct: r2(s.incomeShock * 100), cost_shock_pct: r2(s.costShock * 100) })) }),
        scenarios: result.cells.map(c => ({ scenario: c.scenario, ...cellOut(c), enrollment_vs_baseline_pct: base.metrics.enrolled.mean === 0 ? null : r2(((c.metrics.enrolled.mean - base.metrics.enrolled.mean) / base.metrics.enrolled.mean) * 100) })),
        caveat: CAVEAT + ' The shocks are the user\'s scenarios, not forecasts.'
      };
    }
  },

  tuition_benchmark: {
    description: 'Validate the engine against the closed-form solution for uniform willingness to pay (no budget, capacity, scholarships or shocks). Use it to check the engine, not to answer a business question.',
    inputSchema: {
      type: 'object',
      properties: { wtp_min: ASSUMPTION_PROPS.wtp_min, wtp_max: ASSUMPTION_PROPS.wtp_max, unit_cost: ASSUMPTION_PROPS.unit_cost, fixed_cost: ASSUMPTION_PROPS.fixed_cost, market_size: ASSUMPTION_PROPS.market_size, min_price: { type: 'number' }, max_price: { type: 'number' }, step: { type: 'number' }, agents: ASSUMPTION_PROPS.agents, runs: ASSUMPTION_PROPS.runs, seed: ASSUMPTION_PROPS.seed },
      required: [...ASSUMPTION_REQUIRED, 'min_price', 'max_price', 'step']
    },
    run(a) {
      const cfg = baseConfig(a);
      const prices = priceList(a);
      const result = engine.runGrid({ ...cfg, prices });
      const an = { wtp: cfg.market.wtp, marketSize: cfg.market.size, unitCost: cfg.unitCost, fixedCost: cfg.fixedCost };
      let worst = 0;
      const points = result.cells.map(c => {
        const exact = engine.analyticUniform(an, c.price);
        const se = exact.demandSd / Math.sqrt(result.meta.agents * result.meta.runs);
        const z = se > 0 ? Math.abs(c.metrics.enrolled.mean - exact.demand) / se : (c.metrics.enrolled.mean === exact.demand ? 0 : Infinity);
        worst = Math.max(worst, z);
        return { price: c.price, demand_exact: r2(exact.demand), demand_simulated: r2(c.metrics.enrolled.mean), profit_exact: r2(exact.profit), profit_simulated: r2(c.metrics.profit.mean), z: r2(z) };
      });
      const opt = engine.analyticOptimum(an);
      return {
        assumptions: assumptionsOut(result),
        closed_form_optimum: { price: r2(opt.price), demand: r2(opt.demand), profit: r2(opt.profit) },
        simulated_best_price_on_grid: engine.pickBest(result.cells, 'operating-profit').price,
        largest_deviation_standard_errors: r2(worst),
        engine_consistent: worst <= 4,
        points,
        caveat: 'A check of the engine against its own closed form, not evidence about a real university.'
      };
    }
  }
};

module.exports = { TOOLS, CAVEAT };
