// ==========================================
// abs ABM Simulation - Agent Based Modeling para PMF
// ==========================================

/**
 * Agent class - represents a typical user
 */
class UserAgent {
  constructor(id, wtp, featuresNeeded, tolerance) {
    this.id = id;
    this.wtp = wtp; // Willingness to Pay - the most they would pay
    this.featuresNeeded = featuresNeeded; // Array of features they need
    this.tolerance = tolerance; // Acceptable margin of error
    this.decision = null; // 'buy', 'maybe', 'no-buy'
    this.priceDeviation = 0; // abs(WTP - price)
    this.featuresDeviation = 0; // abs(needed - offered)
    this.priceDeviationRel = 0; // |WTP - price| / max(WTP, price), in [0, 1)
    this.featuresCoverage = 1; // fraction of the needed features that are offered (0-1)
    this.switchingNet = 0; // extra amount on top of the price for someone who uses an alternative today (switching cost minus what they stop paying)
    this.incumbent = false; // does this agent use an alternative today?
    this.dealbreaker = false; // needs a must-have feature that the product does not offer
  }
  
  /**
   * Evaluates the startup's proposal
   * @param {number} price - Price of the proposal
   * @param {Array} featuresOffered - Features the startup offers
   */
  evaluateProposition(stickerPrice, featuresOffered, minFeatureCoverage = 0.5, featureModel = null, rules = {}) {
    // Someone who uses an alternative today faces the price plus the cost of switching, minus what they stop paying
    const price = Math.max(0, stickerPrice + this.switchingNet);

    if (Array.isArray(featuresOffered)) {
      // ABS calculation: features deviation
      const offeredSet = new Set(featuresOffered);
      const neededSet = new Set(this.featuresNeeded);
      const commonFeatures = [...neededSet].filter(x => offeredSet.has(x));
      const missingFeatures = [...neededSet].filter(x => !offeredSet.has(x));

      // Features deviation: how many are missing + extra features, normalized (fit metric only)
      this.featuresDeviation = missingFeatures.length + (featuresOffered.length - commonFeatures.length) * 0.5;
      // Coverage: fraction of what the agent needs that your product does offer (0-1)
      // Coverage: weighted by how much each feature matters (every feature counts 1 unless featureWeights says otherwise)
      const weightOf = f => featureModel?.weights?.get(f) ?? 1;
      const neededWeight = [...neededSet].reduce((a, f) => a + weightOf(f), 0);
      this.featuresCoverage = neededSet.size === 0 || neededWeight === 0 ? 1 : commonFeatures.reduce((a, f) => a + weightOf(f), 0) / neededWeight;
      // Must-have features: missing one the agent needs is a deal-breaker, whatever the price
      this.dealbreaker = Boolean(featureModel?.mustHave) && missingFeatures.some(f => featureModel.mustHave.has(f));
    } else {
      // No features declared: they are not evaluated (price-only validation)
      this.featuresDeviation = 0;
      this.featuresCoverage = 1;
    }

    // What the product is worth to this agent. By default their WTP; with `coverageScalesWtp` it shrinks in
    // proportion to the share of their needs you cover (cover half of what they need, they value it at half).
    const effectiveWtp = rules.coverageScalesWtp && Array.isArray(featuresOffered) ? this.wtp * this.featuresCoverage : this.wtp;
    // ABS calculation: price deviation (absolute distance, for fit metrics)
    this.priceDeviation = Math.abs(effectiveWtp - price);
    // Relative deviation (0-1): normalized by the larger of WTP and price; basis of qualityScore
    this.priceDeviationRel = this.priceDeviation / Math.max(effectiveWtp, price);
    // Overpay: how much the price EXCEEDS the (effective) WTP (0 if the price is equal or lower).
    // A price below the WTP never discourages buying.
    const overpay = Math.max(0, price - effectiveWtp);

    // DECISION RULE
    //  - buy:    can pay the price (price <= WTP) and your product covers at least
    //            `minFeatureCoverage` of the features they need
    //  - maybe:  does not fully qualify but is close: overpay <= 2x tolerance (or, with `tolerancePct`,
    //            price <= effective WTP x (1 + tolerancePct/100)) and coverage >= half of the required one
    //  - no-buy: price far above their WTP or too many features missing
    const priceOk = overpay === 0; // can afford it: price <= WTP
    const featuresOk = this.featuresCoverage >= minFeatureCoverage;
    const maybeBand = rules.tolerancePct !== undefined ? effectiveWtp * rules.tolerancePct / 100 : this.tolerance * 2;

    if (this.dealbreaker) {
      this.decision = 'no-buy';
    } else if (priceOk && featuresOk) {
      this.decision = 'buy';
    } else if (overpay <= maybeBand && this.featuresCoverage >= minFeatureCoverage / 2) {
      this.decision = 'maybe';
    } else {
      this.decision = 'no-buy';
    }
  }
}

/**
 * Seeded pseudo-random generator (mulberry32).
 * Same seed => same sequence => reproducible results.
 * @param {number} seed
 * @returns {function(): number} function returning a number in [0, 1)
 */
function createRng(seed) {
  let a = seed >>> 0;
  return function () {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Returns `value` if it is a finite number > 0 (and an integer if `integer`); `fallback` if undefined; otherwise throws RangeError. */
function positiveNumber(value, name, fallback, integer = false) {
  if (value === undefined) return fallback;
  if (!Number.isFinite(value) || value <= 0 || (integer && !Number.isInteger(value))) {
    throw new RangeError(`invalid ${name}: ${value}. Must be ${integer ? 'an integer ' : 'a number '}greater than 0`);
  }
  return value;
}

/** Quantile of a sorted array (linear interpolation). */
function quantile(sorted, q) {
  const pos = (sorted.length - 1) * q;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo);
}

/**
 * Validates observed WTP responses and returns a summary.
 * @param {number[]} samples
 * @returns {{n: number, min: number, p10: number, median: number, mean: number, p90: number, max: number}}
 */
function summarizeWtp(samples) {
  if (!Array.isArray(samples) || samples.length < 5) {
    throw new RangeError(`wtpSamples needs at least 5 values (got ${Array.isArray(samples) ? samples.length : typeof samples})`);
  }
  if (!samples.every(x => Number.isFinite(x) && x > 0)) {
    throw new RangeError('wtpSamples must contain only finite numbers greater than 0');
  }
  const sorted = [...samples].sort((a, b) => a - b);
  const mean = samples.reduce((a, b) => a + b, 0) / samples.length;
  return { n: samples.length, min: sorted[0], p10: quantile(sorted, 0.1), median: quantile(sorted, 0.5), mean, p90: quantile(sorted, 0.9), max: sorted[sorted.length - 1] };
}

/** Silverman's rule-of-thumb bandwidth for kernel smoothing of the WTP sample. */
function smoothingBandwidth(samples) {
  const n = samples.length;
  const mean = samples.reduce((a, b) => a + b, 0) / n;
  const sd = Math.sqrt(samples.reduce((a, b) => a + (b - mean) ** 2, 0) / (n - 1));
  const sorted = [...samples].sort((a, b) => a - b);
  const iqr = quantile(sorted, 0.75) - quantile(sorted, 0.25);
  const spread = Math.min(sd, iqr / 1.34) || sd || mean * 0.01;
  return 0.9 * spread * Math.pow(n, -0.2);
}

/** Standard normal draw (Box-Muller) from a [0,1) generator. */
function normalDraw(rng) {
  return Math.sqrt(-2 * Math.log(1 - rng())) * Math.cos(2 * Math.PI * rng());
}

const Z95 = 1.6448536269514722; // 95th percentile of the standard normal
const DISTRIBUTIONS = ['uniform', 'lognormal', 'segmented'];

function validateRange(range, label) {
  if (!Array.isArray(range) || range.length !== 2 || !Number.isFinite(range[0]) || !Number.isFinite(range[1]) || range[0] < 0 || range[0] >= range[1]) {
    throw new RangeError(`invalid ${label}: [${range}]. Must be [min, max] with 0 <= min < max`);
  }
}

/**
 * A WTP distribution over a [min, max] range.
 *  - uniform:   every value in the range is equally likely
 *  - lognormal: [min, max] are the 5th and 95th percentiles (right-skewed: a few customers pay much
 *               more than most, like real prices); needs min > 0
 * Returns { mean, draw(rng) }.
 */
function makeRangeDistribution(distribution, range, label) {
  validateRange(range, label);
  const [min, max] = range;
  if (distribution === 'lognormal') {
    if (!(min > 0)) throw new RangeError(`invalid ${label}: lognormal needs min > 0 (got ${min})`);
    const mu = (Math.log(min) + Math.log(max)) / 2;
    const sigma = (Math.log(max) - Math.log(min)) / (2 * Z95);
    return { mean: Math.exp(mu + sigma * sigma / 2), draw: rng => Math.exp(mu + sigma * normalDraw(rng)) };
  }
  if (distribution === 'uniform') {
    return { mean: (min + max) / 2, draw: rng => rng() * (max - min) + min };
  }
  throw new RangeError(`invalid distribution: ${distribution}. Must be one of: uniform, lognormal`);
}

/** Segments for the `segmented` distribution: normalized shares and one sub-distribution each. */
function makeSegments(segments) {
  if (!Array.isArray(segments) || segments.length === 0) {
    throw new TypeError('segmented distribution needs a non-empty `segments` array');
  }
  const total = segments.reduce((a, g) => a + (Number.isFinite(g?.share) && g.share > 0 ? g.share : NaN), 0);
  if (!Number.isFinite(total)) throw new RangeError('every segment needs a `share` greater than 0');
  const names = segments.map((g, i) => (g?.name === undefined ? `segment ${i + 1}` : String(g.name)));
  const dup = names.find((n, i) => names.indexOf(n) !== i);
  if (dup !== undefined) throw new RangeError(`duplicate segment name: "${dup}". Each segment needs a unique name (results are reported by name)`);
  return segments.map((g, i) => {
    const name = names[i];
    const dist = makeRangeDistribution(g.distribution ?? 'uniform', g.wtpRange, `segments[${i}].wtpRange`);
    if (g.toleranceMultiplier !== undefined && !(g.toleranceMultiplier > 0)) {
      throw new RangeError(`invalid segments[${i}].toleranceMultiplier: ${g.toleranceMultiplier}. Must be greater than 0`);
    }
    if (g.featuresNeeded !== undefined && !Array.isArray(g.featuresNeeded)) {
      throw new TypeError(`segments[${i}].featuresNeeded must be an array of strings`);
    }
    return { name, share: g.share / total, dist, toleranceMultiplier: g.toleranceMultiplier, featuresNeeded: g.featuresNeeded };
  });
}

const FEATURE_POOL = ['Feature A', 'Feature B', 'Feature C', 'Feature D', 'Feature E'];
const DEFAULT_WTP_RANGE = [30, 80];

/**
 * Shuffled copy of a list (Fisher-Yates: all permutations equally likely).
 * Does not modify the original.
 */
function shuffle(list, rng) {
  const a = [...list];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

/**
 * Runs the `abs` ABM simulation with an ICP (Ideal Customer Profile) configuration
 * @param {object} [config={}] - Simulation configuration (optional)
 * @param {object} [config.persona={}] - Ideal customer profile (buyer persona)
 * @param {number} [config.price=49] - Price to validate (in dollars, > 0)
 * @param {string[]} [config.featuresOffered] - Features the startup offers. If omitted, features are not evaluated (price only); if given, `[]` means you offer none
 * @param {number} [config.minFeatureCoverage=0.5] - Fraction (0-1) of an agent's needed features that you must cover for them to buy
 * @param {number} [config.numAgents=50] - Number of agents to simulate (integer >= 1)
 * @param {number} [config.tolerance=15] - Acceptable margin of error
 * @param {number} [config.tolerancePct] - Instead of `tolerance`: the "maybe" band as a percentage over each agent's WTP (15 = they hesitate up to 15% above it). Does not change who buys, only buy vs maybe vs no-buy
 * @param {boolean} [config.coverageScalesWtp=false] - Value the product at WTP x coverage: covering half of what an agent needs makes it worth half to them. Needs featuresOffered. It is an assumption, off by default
 * @param {number} [config.unitCost] - Cost per unit sold (>= 0). If given, the result includes `expectedProfit`
 * @param {number} [config.fixedCost] - Fixed launch/operating cost (>= 0). Adds `breakEvenUnits`
 * @param {number} [config.marketSize] - Number of potential customers (integer >= 1). Adds `expectedBuyers`, and `expectedNetProfit` / `breaksEven` with a cost
 * @param {object} [config.featureWeights] - How much each feature matters: { 'Feature A': 3, ... } (>= 0; unlisted features weigh 1). Coverage is weighted by it. Needs featuresOffered
 * @param {string[]} [config.mustHave] - Features that are deal-breakers: an agent who needs one you do not offer never buys. Needs featuresOffered
 * @param {number} [config.churn] - Monthly share of customers lost (0-1). Turns on the lifetime model: the price is paid every month while they stay
 * @param {number} [config.horizon=12] - Months counted for the lifetime value (integer 1-600). Needs churn
 * @param {number} [config.discount=0] - Monthly discount rate for the lifetime value (>= 0). Needs churn
 * @param {number} [config.cac] - Acquisition cost per buyer (>= 0): adds LTV/CAC and the payback period. Needs churn
 * @param {number} [config.switchingCost] - One-off cost (in price units) for a customer who uses an alternative today to move to yours (>= 0)
 * @param {number} [config.incumbentShare=1] - Fraction (0-1) of customers who use an alternative today; the rest decide on price alone
 * @param {number} [config.incumbentPrice=0] - What an alternative's user stops paying if they switch (>= 0); lowers their effective price
 * @param {number} [config.seed] - Optional seed: with the same seed the result is identical across runs
 * @param {number[]} [config.wtpRange] - Rango de WTP [min, max]; tiene prioridad sobre persona.wtpRange
 * @param {number[]} [config.wtpSamples] - Observed WTP responses (>= 5 positive numbers). Agents resample from them instead of using a uniform range. Cannot be combined with wtpRange
 * @param {string} [config.wtpDistribution='uniform'] - 'uniform' | 'lognormal' (wtpRange = 5th–95th percentile) | 'segmented' (needs `segments`)
 * @param {object[]} [config.segments] - For 'segmented': [{ name, share, wtpRange, distribution?, toleranceMultiplier?, featuresNeeded? }]; shares are normalized
 * @param {number} [config.agentDetailLimit=10] - How many agents to include in `agentDetails` (0 to numAgents)
 * @param {boolean} [config.wtpSmoothing=false] - With wtpSamples: add kernel noise (Silverman bandwidth) for a smoother demand curve on small samples
 * @param {number[]} [config.persona.wtpRange=[30, 80]] - WTP (Willingness to Pay) range of your ICP
 * @param {Array} [config.persona.featuresNeeded] - Features your ICP must have
 * @param {number} [config.persona.toleranceMultiplier=1.0] - Tolerance multiplier for this persona
 * @returns {object} PMF results with targeting analysis
 */
function runAbsSimulation(config = {}) {
  // Randomness: reproducible if a seed is given; Math.random otherwise
  const rng = config.seed !== undefined ? createRng(config.seed) : Math.random;

  // Quick mode defaults - default values for instant validation
  const price = positiveNumber(config.price, 'price', 49);                    // Typical SaaS price
  const featuresOffered = config.featuresOffered; // undefined => features no evaluadas (solo precio)
  const minFeatureCoverage = config.minFeatureCoverage ?? 0.5;
  const numAgents = positiveNumber(config.numAgents, 'numAgents', 50, true);  // 50 agents = quick validation
  const tolerance = positiveNumber(config.tolerance, 'tolerance', 15);        // Tolerancia moderada
  const rules = validateRules(config);
  const unitCost = config.unitCost;
  const { fixedCost, marketSize } = config;
  validateBusiness(fixedCost, marketSize);
  const switching = validateSwitching(config);
  const life = validateLifetime(config);
  const knownFeatures = new Set([...FEATURE_POOL, ...(config.persona?.featuresNeeded ?? []), ...(Array.isArray(config.segments) ? config.segments.flatMap(g => g?.featuresNeeded ?? []) : []), ...(Array.isArray(config.featuresOffered) ? config.featuresOffered : [])]);
  const featureModel = validateFeatureModel(config, knownFeatures);
  // Own random stream for "who uses an alternative": the WTP and feature draws are identical with or without it
  const incRng = switching && switching.share < 1 ? (config.seed !== undefined ? createRng(config.seed + 0x9E3779B1) : Math.random) : null;
  const agentDetailLimit = config.agentDetailLimit ?? 10;
  if (!Number.isInteger(agentDetailLimit) || agentDetailLimit < 0) {
    throw new RangeError(`invalid agentDetailLimit: ${agentDetailLimit}. Must be an integer >= 0`);
  }
  if (unitCost !== undefined && (!Number.isFinite(unitCost) || unitCost < 0)) {
    throw new RangeError(`invalid unitCost: ${unitCost}. Must be a number >= 0`);
  }
  // WTP source: observed samples (real data), a segmented market, or a range distribution.
  // Range priority: config.wtpRange > persona.wtpRange (ICP) > default SaaS B2C range.
  const wtpSamples = config.wtpSamples;
  const wtpSmoothing = config.wtpSmoothing === true;
  const distribution = config.wtpDistribution ?? 'uniform';
  if (!DISTRIBUTIONS.includes(distribution)) {
    throw new RangeError(`invalid wtpDistribution: ${distribution}. Must be one of: ${DISTRIBUTIONS.join(', ')}`);
  }
  const explicitRange = config.wtpRange !== undefined || config.persona?.wtpRange !== undefined;
  let wtpRange;
  let rangeDist;
  let segmentDefs;
  let meanWtp;
  let bandwidth = 0;
  if (wtpSamples !== undefined) {
    if (explicitRange || config.segments !== undefined || distribution !== 'uniform') {
      throw new TypeError('Use either wtpSamples (observed data) or wtpRange / wtpDistribution / segments (assumed), not both');
    }
    const summary = summarizeWtp(wtpSamples);
    meanWtp = summary.mean;
    if (wtpSmoothing) bandwidth = smoothingBandwidth(wtpSamples);
  } else if (distribution === 'segmented') {
    if (explicitRange) throw new TypeError("wtpDistribution 'segmented' takes each segment's own wtpRange, not a global wtpRange");
    segmentDefs = makeSegments(config.segments);
    meanWtp = segmentDefs.reduce((acc, g) => acc + g.share * g.dist.mean, 0);
  } else {
    if (config.segments !== undefined) throw new TypeError("`segments` needs wtpDistribution: 'segmented'");
    wtpRange = config.wtpRange || config.persona?.wtpRange || DEFAULT_WTP_RANGE;
    rangeDist = makeRangeDistribution(distribution, wtpRange, 'wtpRange');
    meanWtp = rangeDist.mean;
  }

  if (!Number.isFinite(minFeatureCoverage) || minFeatureCoverage < 0 || minFeatureCoverage > 1) {
    throw new RangeError(`invalid minFeatureCoverage: ${minFeatureCoverage}. Must be between 0 and 1`);
  }
  if (featuresOffered !== undefined && !Array.isArray(featuresOffered)) {
    throw new TypeError('featuresOffered must be an array of strings');
  }

  // Ideal customer profile (ICP)
  const personaFeatures = config.persona?.featuresNeeded;
  const toleranceMultiplier = config.persona?.toleranceMultiplier ?? 1.0;

  // 1. INITIALIZE agents (with ICP/buyer persona configuration)
  const agents = [];

  for (let i = 0; i < numAgents; i++) {
    // Random WTP from the chosen source (and the segment it belongs to, if segmented)
    let wtp;
    let seg;
    if (wtpSamples !== undefined) {
      // Bootstrap: resample a real response; optionally smooth with Gaussian kernel noise
      wtp = wtpSamples[Math.floor(rng() * wtpSamples.length)];
      if (bandwidth > 0) {
        wtp = Math.max(wtp + bandwidth * normalDraw(rng), meanWtp * 0.01);
      }
    } else if (segmentDefs) {
      let u = rng();
      seg = segmentDefs[segmentDefs.length - 1];
      for (const g of segmentDefs) { if (u < g.share) { seg = g; break; } u -= g.share; }
      wtp = seg.dist.draw(rng);
    } else {
      wtp = rangeDist.draw(rng);
    }

    // Features needed: the ICP's, as given; otherwise 2-4 random ones from the catalog
    let featuresNeeded;
    const needed = seg?.featuresNeeded ?? personaFeatures;
    if (needed && needed.length > 0) {
      // Exactly what the ICP says it needs. (Older versions padded it with random catalog
      // features the seller never offers, which lowered coverage just for naming fewer features.)
      featuresNeeded = [...needed];
    } else {
      const numFeaturesNeeded = 2 + Math.floor(rng() * 3); // 2, 3 o 4 features
      featuresNeeded = shuffle(FEATURE_POOL, rng).slice(0, numFeaturesNeeded);
    }

    // Tolerance proportional to WTP, multiplied by the persona's multiplier
    // This allows tuning price sensitivity per customer segment
    const toleranceAgent = tolerance * (wtp / meanWtp) * (seg?.toleranceMultiplier ?? toleranceMultiplier);

    const agent = new UserAgent(i, wtp, featuresNeeded, toleranceAgent);
    if (seg) agent.segment = seg.name;
    if (switching && (!incRng || incRng() < switching.share)) { agent.incumbent = true; agent.switchingNet = switching.net; }
    agents.push(agent);
  }

  // 2. EVALUATION: each agent evaluates the proposal
  let buyCount = 0;
  let maybeCount = 0;
  let noBuyCount = 0;
  let totalAbsPriceDeviation = 0;
  let totalAbsFeaturesDeviation = 0;
  let totalPriceFit = 0;
  let totalFeaturesCoverage = 0;
  
  for (const agent of agents) {
    agent.evaluateProposition(price, featuresOffered, minFeatureCoverage, featureModel, rules);
    
    totalAbsPriceDeviation += agent.priceDeviation;
    totalAbsFeaturesDeviation += agent.featuresDeviation;
    totalPriceFit += 1 - agent.priceDeviationRel;
    totalFeaturesCoverage += agent.featuresCoverage;
    
    if (agent.decision === 'buy') {
      buyCount++;
    } else if (agent.decision === 'maybe') {
      maybeCount++;
    } else {
      noBuyCount++;
    }
  }
  
  // Per-segment outcome (segmented markets only)
  let segmentBreakdown;
  if (segmentDefs) {
    segmentBreakdown = segmentDefs.map(g => {
      const mine = agents.filter(a => a.segment === g.name);
      const buy = mine.filter(a => a.decision === 'buy').length;
      const maybe = mine.filter(a => a.decision === 'maybe').length;
      return {
        name: g.name, share: Math.round(g.share * 10000) / 10000, agents: mine.length, buyCount: buy, maybeCount: maybe,
        noBuyCount: mine.length - buy - maybe, pmfScore: mine.length ? Math.round(buy / mine.length * 10000) / 100 : 0
      };
    });
  }

  // Alternative-users versus the rest (only when the market has an incumbent)
  let incumbentBreakdown;
  if (switching) {
    const part = list => {
      const buy = list.filter(a => a.decision === 'buy').length;
      return { agents: list.length, buyCount: buy, pmfScore: list.length ? Math.round(buy / list.length * 10000) / 100 : 0 };
    };
    incumbentBreakdown = {
      switchingCost: switching.cost, incumbentShare: switching.share, incumbentPrice: switching.saves,
      effectivePrice: Math.max(0, price + switching.net),
      incumbentUsers: part(agents.filter(a => a.incumbent)), others: part(agents.filter(a => !a.incumbent))
    };
  }

  // Deal-breakers (only when mustHave is given)
  let featureBreakdown;
  if (featureModel?.mustHave) {
    const offered = new Set(featuresOffered);
    featureBreakdown = {
      dealbreakerCount: agents.filter(a => a.dealbreaker).length,
      mustHave: [...featureModel.mustHave].map(f => ({ feature: f, offered: offered.has(f), agentsNeedingIt: agents.filter(a => a.featuresNeeded.includes(f)).length }))
    };
  }

  // 3. PMF METRICS CALCULATION using abs
  const avgPriceDeviation = totalAbsPriceDeviation / numAgents;
  const avgFeaturesDeviation = totalAbsFeaturesDeviation / numAgents;
  
  // PMF Score: percentage of agents who would decide to buy
  const pmfScore = (buyCount / numAgents) * 100;
  
  // Quality Score (0-100): how close your proposal is to what the customer expects.
  // Precio: 1 - |WTP - precio| / max(WTP, precio); features: cobertura (solo si declaraste features).
  // 100 = price equal to everyone's WTP and all features covered.
  const priceFit = totalPriceFit / numAgents;
  const featuresFit = totalFeaturesCoverage / numAgents;
  const qualityScore = (featuresOffered === undefined ? priceFit : (priceFit + featuresFit) / 2) * 100;
  
  // Efficiency: how well targeted we are (buyers only vs. total)
  const targetingEfficiency = buyCount / numAgents;

  // Economics per potential customer (average over all agents, whether they buy or not)
  const expectedRevenue = price * buyCount / numAgents;
  const expectedProfit = unitCost === undefined ? undefined : (price - unitCost) * buyCount / numAgents;
  
  return {
    pmfScore: Math.round(pmfScore * 100) / 100, // Redondear a 2 decimals
    qualityScore: Math.round(qualityScore * 100) / 100,
    targetingEfficiency: Math.round(targetingEfficiency * 100) / 100,
    avgPriceDeviation: Math.round(avgPriceDeviation * 100) / 100,
    avgFeaturesDeviation: Math.round(avgFeaturesDeviation * 100) / 100,
    expectedRevenue: Math.round(expectedRevenue * 100) / 100,
    ...(expectedProfit !== undefined && { expectedProfit: Math.round(expectedProfit * 100) / 100 }),
    ...computeEconomics({ price, unitCost, fixedCost, marketSize, buyRate: buyCount / numAgents }),
    ...(segmentDefs && { segmentBreakdown }),
    ...(incumbentBreakdown && { incumbentBreakdown }),
    ...(featureBreakdown && { featureBreakdown }),
    ...(life && { lifetime: { churn: life.churn, horizon: life.horizon, discount: life.discount, ...(life.cac !== undefined && { cac: life.cac }), ...computeLifetime({ price, unitCost, life, buyRate: buyCount / numAgents, marketSize, fixedCost }) } }),
    buyCount,
    maybeCount,
    noBuyCount,
    totalAgents: numAgents,
    // Per-agent detail for debugging
    agentDetails: agents.slice(0, agentDetailLimit).map(a => ({
      id: a.id,
      wtp: a.wtp,
      ...(a.segment !== undefined && { segment: a.segment }),
      featuresNeeded: a.featuresNeeded,
      decision: a.decision,
      priceDeviation: a.priceDeviation,
      featuresDeviation: a.featuresDeviation,
      featuresCoverage: a.featuresCoverage
    }))
  };
}

/**
 * Convenience function for super-fast validation (quick start)
 * @param {number} price - Precio a validar
 * @param {number} [tolerance=15] - Tolerancia opcional
 * @param {object} [persona] - Buyer persona profile for segmentation
 * @param {number[]} [persona.wtpRange=[30, 80]] - WTP range of your ideal customer
 * @param {string[]} [persona.featuresNeeded] - Features your ICP must have
 * @param {number} [persona.toleranceMultiplier=1.0] - Tolerance multiplier for this persona
 * @param {object} [options] - Opciones extra
 * @param {string[]} [options.featuresOffered] - Features you offer (`Feature A` … `Feature E`). If omitted, only price is evaluated
 * @param {number} [options.minFeatureCoverage=0.5] - Fraction of each agent's features that you must cover
 * @param {number} [options.unitCost] - Unit cost; adds `expectedProfit` to the result
 * @param {number} [options.fixedCost] - Fixed cost; adds `breakEvenUnits`
 * @param {number} [options.marketSize] - Potential customers; adds `expectedBuyers` and net profit
 * @param {number[]} [options.wtpSamples] - Observed WTP responses (see runAbsSimulation)
 * @param {number} [options.numAgents=30] - Agents to simulate (integer >= 1)
 * @param {boolean} [options.wtpSmoothing] - Smooth the observed WTP distribution
 * @param {string} [options.wtpDistribution] - 'uniform' | 'lognormal' | 'segmented'
 * @param {object[]} [options.segments] - Segments for 'segmented' (see runAbsSimulation)
 * @param {object} [options.featureWeights] - How much each feature matters (see runAbsSimulation)
 * @param {string[]} [options.mustHave] - Deal-breaker features (see runAbsSimulation)
 * @param {number} [options.tolerancePct] - "Maybe" band as a percentage over the WTP (see runAbsSimulation)
 * @param {boolean} [options.coverageScalesWtp] - Value the product at WTP x coverage (see runAbsSimulation)
 * @param {number} [options.churn] - Monthly churn (0-1): turns on the lifetime model (see runAbsSimulation)
 * @param {number} [options.horizon] - Months for the lifetime value (default 12)
 * @param {number} [options.discount] - Monthly discount rate
 * @param {number} [options.cac] - Acquisition cost per buyer
 * @param {number} [options.switchingCost] - Cost for someone who uses an alternative today to switch to yours (see runAbsSimulation)
 * @param {number} [options.incumbentShare] - Fraction of customers who use an alternative today (default 1 once switching is set)
 * @param {number} [options.incumbentPrice] - What they stop paying for the alternative
 * @param {number} [options.seed] - Seed for reproducible results
 * @returns {object} Instant PMF result with per-persona targeting analysis
 */
function quickValidate(price, tolerance = 15, persona = {}, options = {}) {
  return runAbsSimulation({
    price: price,
    featuresOffered: options.featuresOffered,
    minFeatureCoverage: options.minFeatureCoverage,
    unitCost: options.unitCost,
    fixedCost: options.fixedCost,
    marketSize: options.marketSize,
    wtpSamples: options.wtpSamples,
    wtpSmoothing: options.wtpSmoothing,
    wtpDistribution: options.wtpDistribution,
    segments: options.segments,
    featureWeights: options.featureWeights,
    mustHave: options.mustHave,
    tolerancePct: options.tolerancePct,
    coverageScalesWtp: options.coverageScalesWtp,
    churn: options.churn,
    horizon: options.horizon,
    discount: options.discount,
    cac: options.cac,
    switchingCost: options.switchingCost,
    incumbentShare: options.incumbentShare,
    incumbentPrice: options.incumbentPrice,
    numAgents: options.numAgents ?? 30, // 30 by default: fast, but noisy; raise it for steadier results
    tolerance: tolerance,
    persona: persona,
    seed: options.seed
  });
}

/** Number of decimal places of a number (supports scientific notation), max 12. */
function decimalPlaces(x) {
  const [mantissa, exp = '0'] = String(x).toLowerCase().split('e');
  const frac = (mantissa.split('.')[1] || '').length;
  return Math.min(12, Math.max(0, frac - Number(exp)));
}

/** Validates the optional decision rules `tolerancePct` (> 0) and `coverageScalesWtp` (boolean, needs featuresOffered). */
function validateRules({ tolerancePct, coverageScalesWtp, featuresOffered }) {
  if (tolerancePct !== undefined && (typeof tolerancePct !== 'number' || !Number.isFinite(tolerancePct) || tolerancePct <= 0)) {
    throw new RangeError(`invalid tolerancePct: ${tolerancePct}. Must be a number greater than 0 (15 means 15% over the WTP)`);
  }
  if (coverageScalesWtp !== undefined && typeof coverageScalesWtp !== 'boolean') throw new TypeError('coverageScalesWtp must be true or false');
  if (coverageScalesWtp && !Array.isArray(featuresOffered)) throw new TypeError('coverageScalesWtp needs featuresOffered: without declared features there is no coverage to scale by');
  return { tolerancePct, coverageScalesWtp: Boolean(coverageScalesWtp) };
}

/**
 * Validates `featureWeights` ({ name: weight >= 0 }, unlisted features weigh 1) and `mustHave` (names of
 * features whose absence is a deal-breaker for agents who need them). `known` is the set of feature names
 * the market can contain; a name outside it is almost certainly a typo. Returns null when neither is given.
 */
function validateFeatureModel({ featureWeights, mustHave, featuresOffered }, known) {
  if (featureWeights === undefined && mustHave === undefined) return null;
  if (!Array.isArray(featuresOffered)) throw new TypeError('featureWeights and mustHave need featuresOffered: without declared features they are not evaluated');
  const check = (name, what) => {
    if (typeof name !== 'string' || name.trim() === '') throw new TypeError(`${what}: feature names must be non-empty strings`);
    if (!known.has(name)) throw new RangeError(`${what}: unknown feature "${name}". Known features: ${[...known].join(', ')}`);
  };
  let weights = null;
  if (featureWeights !== undefined) {
    if (featureWeights === null || typeof featureWeights !== 'object' || Array.isArray(featureWeights)) throw new TypeError('featureWeights must be an object: { "Feature A": 3, ... }');
    weights = new Map();
    for (const [name, w] of Object.entries(featureWeights)) {
      check(name, 'featureWeights');
      if (!Number.isFinite(w) || w < 0) throw new RangeError(`featureWeights["${name}"]: ${w} is not a number >= 0`);
      weights.set(name, w);
    }
  }
  let must = null;
  if (mustHave !== undefined) {
    if (!Array.isArray(mustHave)) throw new TypeError('mustHave must be an array of feature names');
    must = new Set();
    for (const name of mustHave) { check(name, 'mustHave'); must.add(name); }
  }
  return { weights, mustHave: must };
}

/**
 * Validates the incumbent / switching-cost options. All optional; if any is given the market has an alternative:
 * `incumbentShare` (0-1, default 1) of the customers use it today, and to buy yours they pay the price plus
 * `switchingCost` (default 0), minus `incumbentPrice` (default 0), what they stop paying for the alternative.
 * Returns null when none is given.
 */
function validateSwitching({ switchingCost, incumbentShare, incumbentPrice }) {
  if (switchingCost === undefined && incumbentShare === undefined && incumbentPrice === undefined) return null;
  const cost = switchingCost ?? 0, share = incumbentShare ?? 1, saves = incumbentPrice ?? 0;
  if (!Number.isFinite(cost) || cost < 0) throw new RangeError(`invalid switchingCost: ${switchingCost}. Must be a number >= 0`);
  if (!Number.isFinite(share) || share < 0 || share > 1) throw new RangeError(`invalid incumbentShare: ${incumbentShare}. Must be between 0 and 1`);
  if (!Number.isFinite(saves) || saves < 0) throw new RangeError(`invalid incumbentPrice: ${incumbentPrice}. Must be a number >= 0`);
  return { cost, share, saves, net: cost - saves };
}

/** Validates fixedCost (>= 0) and marketSize (integer >= 1); both optional. */
function validateBusiness(fixedCost, marketSize) {
  if (fixedCost !== undefined && (!Number.isFinite(fixedCost) || fixedCost < 0)) {
    throw new RangeError(`invalid fixedCost: ${fixedCost}. Must be a number >= 0`);
  }
  if (marketSize !== undefined && (!Number.isInteger(marketSize) || marketSize < 1)) {
    throw new RangeError(`invalid marketSize: ${marketSize}. Must be an integer >= 1`);
  }
}

/**
 * Business-level economics from a buyer share.
 *
 *  - margin           = price - unitCost            (unitCost defaults to 0)
 *  - breakEvenUnits   = ceil(fixedCost / margin)    (null if margin <= 0 and there is a fixed cost)
 *  - expectedBuyers   = marketSize * buyRate
 *  - expectedNetProfit = expectedBuyers * margin - fixedCost
 *  - breaksEven       = expectedNetProfit >= 0
 *
 * Fields appear only when their inputs were given (fixedCost -> breakEvenUnits;
 * marketSize -> expectedBuyers; marketSize with unitCost or fixedCost -> net profit / breaksEven).
 */
function computeEconomics({ price, unitCost, fixedCost, marketSize, buyRate }) {
  const out = {};
  const margin = price - (unitCost ?? 0);
  if (fixedCost !== undefined) {
    out.breakEvenUnits = fixedCost === 0 ? 0 : margin > 0 ? Math.ceil(fixedCost / margin - 1e-9) : null;
  }
  if (marketSize !== undefined) {
    out.expectedBuyers = Math.round(marketSize * buyRate * 100) / 100;
    if (unitCost !== undefined || fixedCost !== undefined) {
      const net = marketSize * buyRate * margin - (fixedCost ?? 0);
      out.expectedNetProfit = Number(net.toPrecision(8));
      out.breaksEven = net >= -1e-9;
    }
  }
  return out;
}

/**
 * Validates the retention options: `churn` (share of customers lost each month, 0-1) switches the model on;
 * `horizon` (months, integer 1-600, default 12), `discount` (monthly rate >= 0, default 0) and `cac`
 * (acquisition cost per buyer, >= 0) refine it. Returns null when none is given.
 */
function validateLifetime({ churn, horizon, discount, cac }) {
  if (churn === undefined && horizon === undefined && discount === undefined && cac === undefined) return null;
  if (churn === undefined) throw new TypeError('horizon, discount and cac need churn: the lifetime model starts from the monthly churn rate');
  if (!Number.isFinite(churn) || churn < 0 || churn > 1) throw new RangeError(`invalid churn: ${churn}. Must be between 0 and 1 (monthly share of customers lost)`);
  const h = horizon ?? 12, d = discount ?? 0;
  if (!Number.isInteger(h) || h < 1 || h > 600) throw new RangeError(`invalid horizon: ${horizon}. Must be an integer of months between 1 and 600`);
  if (!Number.isFinite(d) || d < 0) throw new RangeError(`invalid discount: ${discount}. Must be a monthly rate >= 0`);
  if (cac !== undefined && (!Number.isFinite(cac) || cac < 0)) throw new RangeError(`invalid cac: ${cac}. Must be a number >= 0`);
  return { churn, horizon: h, discount: d, cac };
}

/**
 * Lifetime value of a subscription-style offer (the price is paid at the start of each month while the
 * customer stays): a buyer pays month 0, and each month survives with probability (1 - churn), until `horizon`.
 *
 * Per buyer: `expectedMonths` (undiscounted), `ltv` (margin x discounted months), `ltvToCac` and `paybackMonths`
 * (first month in which the cumulative margin covers `cac`; null if never within the horizon).
 * Per potential customer: `profitPerCustomer` = buyRate x (ltv - cac). With `marketSize`: `netProfit` and
 * `breaksEven` over the horizon (after `fixedCost`).
 */
function computeLifetime({ price, unitCost, life, buyRate, marketSize, fixedCost }) {
  const { churn, horizon, discount, cac } = life;
  const margin = price - (unitCost ?? 0);
  const survive = 1 - churn, q = survive / (1 + discount);
  const geo = r => (r === 1 ? horizon : (1 - Math.pow(r, horizon)) / (1 - r)); // sum of r^t for t < horizon
  const ltv = margin * geo(q);
  const out = { expectedMonths: Math.round(geo(survive) * 100) / 100, ltv: Number(ltv.toPrecision(8)) };
  if (cac !== undefined) {
    out.ltvToCac = cac > 0 ? Number((ltv / cac).toPrecision(8)) : null;
    let n = 0, cum = 0;
    out.paybackMonths = null;
    if (cac === 0) out.paybackMonths = 0;
    else if (margin > 0) {
      for (; n < horizon; n++) { cum += margin * Math.pow(q, n); if (cum >= cac - 1e-9) { out.paybackMonths = n + 1; break; } }
    }
  }
  const perBuyer = ltv - (cac ?? 0);
  out.profitPerBuyer = Number(perBuyer.toPrecision(8));
  out.profitPerCustomer = Number((buyRate * perBuyer).toPrecision(8));
  if (marketSize !== undefined) {
    const net = marketSize * buyRate * perBuyer - (fixedCost ?? 0);
    out.netProfit = Number(net.toPrecision(8));
    out.breaksEven = net >= -1e-9;
  }
  return out;
}

const round2 = x => Math.round(x * 100) / 100;
/** Significant digits (not fixed decimals): sub-cent prices or revenues are not zeroed out. */
const sig = x => Number(x.toPrecision(8));

/** P10 / P50 / P90 of a list of per-run values. */
function spread(values, round) {
  const sorted = [...values].sort((a, b) => a - b);
  return { p10: round(quantile(sorted, 0.1)), p50: round(quantile(sorted, 0.5)), p90: round(quantile(sorted, 0.9)) };
}

function validateRuns(runs, seed) {
  if (!Number.isInteger(runs) || runs < 1) throw new RangeError(`invalid runs: ${runs}. Must be an integer >= 1`);
  if (seed !== undefined && !Number.isInteger(seed)) throw new RangeError(`invalid seed: ${seed}. Must be an integer`);
}

/**
 * Monte Carlo at one price: runs the simulation `runs` times (each run is a new cohort of
 * `numAgents` agents; run r uses `seed + r` if a seed is given) and summarizes the spread.
 *
 * The P10/P50/P90 band shows how much the outcome varies between simulated cohorts (sampling
 * noise). It does NOT cover uncertainty in your assumptions (e.g. the WTP range): for that,
 * repeat with different WTP assumptions.
 *
 * @param {object} config - Same as runAbsSimulation, plus `runs` (default 100). `numAgents` defaults to 30.
 * @returns {{runs: number, numAgents: number, price: number, pmfScore: object, expectedRevenue: object, expectedProfit?: object}}
 *   each metric is `{mean, p10, p50, p90}`
 */
function runMonteCarlo(config = {}) {
  const { runs = 100, seed, numAgents = 30, fixedCost, marketSize, ...rest } = config;
  validateRuns(runs, seed);
  validateBusiness(fixedCost, marketSize);
  const pmf = [];
  const revenue = [];
  const profit = [];
  const net = [];
  const life = validateLifetime(rest);
  const lifeProfit = [], lifeNet = [];
  let lifeBreakEvens = 0, lifeFixed;
  const rates = []; // unrounded buyer share of each cohort
  let breakEvens = 0;
  let price;
  for (let r = 0; r < runs; r++) {
    const res = runAbsSimulation({ ...rest, numAgents, seed: seed === undefined ? undefined : seed + r });
    // Economics from the unrounded buyer share (runAbsSimulation rounds money to cents,
    // which would zero out sub-cent prices and margins)
    const rate = res.buyCount / numAgents;
    rates.push(rate);
    price = rest.price ?? 49;
    pmf.push(res.pmfScore);
    revenue.push(price * rate);
    if (rest.unitCost !== undefined) profit.push((price - rest.unitCost) * rate);
    const eco = computeEconomics({ price, unitCost: rest.unitCost, fixedCost, marketSize, buyRate: rate });
    if (eco.expectedNetProfit !== undefined) { net.push(eco.expectedNetProfit); if (eco.breaksEven) breakEvens++; }
    if (life) {
      const lt = computeLifetime({ price, unitCost: rest.unitCost, life, buyRate: rate, marketSize, fixedCost });
      lifeProfit.push(lt.profitPerCustomer); lifeFixed = lt;
      if (lt.netProfit !== undefined) { lifeNet.push(lt.netProfit); if (lt.breaksEven) lifeBreakEvens++; }
    }
  }
  const summary = (values, round) => ({ mean: round(values.reduce((a, b) => a + b, 0) / values.length), ...spread(values, round) });
  const out = { runs, numAgents, price, pmfScore: summary(pmf, round2), expectedRevenue: summary(revenue, sig) };
  if (profit.length) out.expectedProfit = summary(profit, sig);
  if (fixedCost !== undefined) out.breakEvenUnits = computeEconomics({ price, unitCost: rest.unitCost, fixedCost }).breakEvenUnits;
  if (marketSize !== undefined) {
    // buyer-dependent fields are summarized across cohorts
    out.expectedBuyers = summary(rates.map(x => marketSize * x), round2);
    if (net.length) {
      out.expectedNetProfit = summary(net, sig);
      out.probBreakEven = round2(breakEvens / runs); // share of simulated cohorts that cover the fixed cost
    }
  }
  if (life) {
    const { profitPerCustomer: _p, netProfit: _n, breaksEven: _b, ...perBuyer } = lifeFixed;
    out.lifetime = { churn: life.churn, horizon: life.horizon, discount: life.discount, ...(life.cac !== undefined && { cac: life.cac }), ...perBuyer, profitPerCustomer: summary(lifeProfit, sig) };
    if (lifeNet.length) { out.lifetime.netProfit = summary(lifeNet, sig); out.lifetime.probBreakEven = round2(lifeBreakEvens / runs); }
  }
  return out;
}

/**
 * Price sweep: repeats the simulation at each price in the range and averages the results.
 * Uses the same seeds at every price (common random numbers), so the curve is
 * smooth and comparable, and the result is reproducible.
 *
 * @param {object} options
 * @param {number} options.minPrice - Precio inicial (> 0)
 * @param {number} options.maxPrice - Precio final (> minPrice)
 * @param {number} [options.step] - Step between prices (default: the range divided by 20)
 * @param {number} [options.runs=100] - Runs per price (integer >= 1)
 * @param {number} [options.seed=1] - Base seed; run r uses `seed + r`
 * @param {number} [options.numAgents=30] - Agents per run
 * @param {number} [options.unitCost] - Unit cost: adds profit and profit-optimal price
 * Also accepts: tolerance, featuresOffered, minFeatureCoverage, wtpRange, persona.
 * @returns {{points: object[], best: {revenue: object, profit?: object}, plateau: object, runs: number}}
 */
function sweepPrices(options = {}) {
  const { minPrice, maxPrice, runs = 100, seed = 1, numAgents = 30, unitCost, fixedCost, marketSize, ...rest } = options;
  if (!Number.isFinite(minPrice) || minPrice <= 0) throw new RangeError(`invalid minPrice: ${minPrice}. Must be a number greater than 0`);
  if (!Number.isFinite(maxPrice) || maxPrice <= minPrice) throw new RangeError(`invalid maxPrice: ${maxPrice}. Must be greater than minPrice (${minPrice})`);
  const step = options.step === undefined ? (maxPrice - minPrice) / 20 : options.step;
  if (!Number.isFinite(step) || step <= 0) throw new RangeError(`invalid step: ${step}. Must be a number greater than 0`);
  validateRuns(runs, seed);
  validateBusiness(fixedCost, marketSize);
  const life = validateLifetime(rest);
  const count = Math.floor((maxPrice - minPrice) / step + 1e-9) + 1;
  if (count > 500) throw new RangeError(`Too many prices (${count}). Increase step or reduce the range (maximum 500)`);

  const { step: _ignored, ...simConfig } = rest;
  // Prices keep the precision of the inputs (not rounded to cents)
  const priceDecimals = Math.max(decimalPlaces(minPrice), decimalPlaces(step));
  const points = [];
  for (let i = 0; i < count; i++) {
    const price = Number((minPrice + i * step).toFixed(priceDecimals));
    let buys = 0;
    const segTotals = new Map(); // segment name -> { buys, agents } over all runs
    const rates = []; // per-run fraction of agents who buy (one value per simulated cohort)
    for (let r = 0; r < runs; r++) {
      const run = runAbsSimulation({ ...simConfig, price, numAgents, seed: seed + r });
      const buyers = run.buyCount;
      buys += buyers;
      for (const g of run.segmentBreakdown ?? []) {
        const acc = segTotals.get(g.name) ?? { buys: 0, agents: 0 };
        acc.buys += g.buyCount; acc.agents += g.agents;
        segTotals.set(g.name, acc);
      }
      rates.push(buyers / numAgents);
    }
    const buyRate = buys / (runs * numAgents); // fraction of agents who buy, averaged over runs
    const point = { price, pmfScore: round2(buyRate * 100), expectedRevenue: sig(price * buyRate) };
    // P10/P50/P90 across the simulated cohorts (sampling noise, not assumption uncertainty)
    const range = {
      pmfScore: spread(rates.map(x => x * 100), round2),
      expectedRevenue: spread(rates.map(x => price * x), sig)
    };
    if (unitCost !== undefined) {
      point.expectedProfit = sig((price - unitCost) * buyRate);
      range.expectedProfit = spread(rates.map(x => (price - unitCost) * x), sig);
    }
    point.range = range;
    if (segTotals.size) point.segments = [...segTotals].map(([name, v]) => ({ name, pmfScore: round2(v.agents ? v.buys / v.agents * 100 : 0) }));
    Object.assign(point, computeEconomics({ price, unitCost, fixedCost, marketSize, buyRate }));
    if (point.expectedNetProfit !== undefined) {
      // share of simulated cohorts in which the fixed cost is covered
      point.probBreakEven = round2(rates.filter(x => computeEconomics({ price, unitCost, fixedCost, marketSize, buyRate: x }).breaksEven).length / runs);
    }
    if (life) {
      const lt = computeLifetime({ price, unitCost, life, buyRate, marketSize, fixedCost });
      const { profitPerCustomer, netProfit: _n, breaksEven: _b, ...perBuyer } = lt;
      point.lifetime = { ...perBuyer, profitPerCustomer, range: { profitPerCustomer: spread(rates.map(x => computeLifetime({ price, unitCost, life, buyRate: x }).profitPerCustomer), sig) } };
      if (lt.netProfit !== undefined) point.lifetime.netProfit = lt.netProfit;
    }
    points.push(point);
  }

  const argmax = key => points.reduce((b, p) => (p[key] > b[key] ? p : b), points[0]);
  const best = { revenue: argmax('expectedRevenue') };
  if (unitCost !== undefined) best.profit = argmax('expectedProfit');
  if (life) best.lifetime = points.reduce((b, p) => (p.lifetime.profitPerCustomer > b.lifetime.profitPerCustomer ? p : b), points[0]);

  // Near-optimal zone: prices with >= 98% of the maximum of the target metric
  // (profit if there is a cost; otherwise revenue). Only meaningful if the maximum is positive.
  const metric = unitCost !== undefined ? 'expectedProfit' : 'expectedRevenue';
  const top = best[unitCost !== undefined ? 'profit' : 'revenue'][metric];
  const near = top > 0 ? points.filter(p => p[metric] >= top * 0.98) : [];
  const plateau = { metric, min: near.length ? near[0].price : null, max: near.length ? near[near.length - 1].price : null };

  return { points, best, plateau, runs };
}

/**
 * Feature impact ranking: how much would the share of buyers change if you added each feature you do not
 * offer (or removed each one you do)? Every variant runs on the same simulated cohorts as the baseline
 * (same seeds), so the differences are paired and much less noisy than comparing separate runs.
 *
 * Candidates are the features that exist in the market: the five built-in ones, the persona's and segments'
 * `featuresNeeded`, and the ones you offer or weight. Honors `featureWeights` and `mustHave`.
 *
 * @param {object} options - Same as runAbsSimulation (needs `featuresOffered`, an array), plus `runs` (default 30)
 *   and `numAgents` (default 1000, per run).
 * @returns {{baseline: {featuresOffered: string[], pmfScore: number}, runs: number, numAgents: number, price: number,
 *   features: {feature: string, action: 'add'|'remove', pmfScore: number, delta: number, low: number, high: number,
 *   significant: boolean, revenueDelta: number}[]}} `delta` / `low` / `high` are percentage points of buyers (95% interval
 *   across runs); `features` is sorted by impact, largest first.
 */
function featureImpact(options = {}) {
  const { runs = 30, numAgents = 1000, seed = 1, price = 49, ...sim } = options;
  validateRuns(runs, seed);
  if (!Array.isArray(sim.featuresOffered)) throw new TypeError('featureImpact needs featuresOffered (an array of the features you offer)');
  if (!Number.isInteger(numAgents) || numAgents < 1) throw new RangeError(`invalid numAgents: ${numAgents}. Must be an integer >= 1`);
  const offered = [...new Set(sim.featuresOffered)];
  // Features some customer can need. An offered feature outside this set is almost surely a typo: it would
  // silently give a 0% baseline, so it is refused (the same rule featureWeights and mustHave already follow).
  const known = [...new Set([
    ...FEATURE_POOL, ...(sim.persona?.featuresNeeded ?? []),
    ...(Array.isArray(sim.segments) ? sim.segments.flatMap(g => g?.featuresNeeded ?? []) : []),
    ...(sim.featureWeights && typeof sim.featureWeights === 'object' ? Object.keys(sim.featureWeights) : []),
    ...(Array.isArray(sim.mustHave) ? sim.mustHave : [])
  ])];
  for (const name of offered) {
    if (typeof name !== 'string' || name.trim() === '') throw new TypeError('featuresOffered: feature names must be non-empty strings');
    if (!known.includes(name)) throw new RangeError(`featuresOffered: unknown feature "${name}". Known features: ${known.join(', ')}`);
  }
  const candidates = known;
  const rates = list => {
    const out = [];
    for (let r = 0; r < runs; r++) out.push(runAbsSimulation({ ...sim, featuresOffered: list, price, numAgents, seed: seed + r, agentDetailLimit: 0 }).buyCount / numAgents);
    return out;
  };
  const base = rates(offered);
  const mean = a => a.reduce((x, y) => x + y, 0) / a.length;
  const baseMean = mean(base);
  const features = candidates.map(feature => {
    const isOffered = offered.includes(feature);
    const variant = rates(isOffered ? offered.filter(f => f !== feature) : [...offered, feature]);
    const diffs = variant.map((v, i) => (v - base[i]) * 100);
    const m = mean(diffs);
    const se = runs > 1 ? Math.sqrt(diffs.reduce((acc, x) => acc + (x - m) ** 2, 0) / (runs - 1) / runs) : 0;
    const low = m - 1.959964 * se, high = m + 1.959964 * se;
    return {
      feature, action: isOffered ? 'remove' : 'add', pmfScore: round2(mean(variant) * 100), delta: round2(m), low: round2(low), high: round2(high),
      significant: runs > 1 && (low > 0 || high < 0), revenueDelta: sig(price * m / 100)
    };
  }).sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta) || a.feature.localeCompare(b.feature));
  return { baseline: { featuresOffered: offered, pmfScore: round2(baseMean * 100) }, runs, numAgents, price, features };
}

const MAX_OBSERVED_TOTAL = 100000;

/** Wilson score interval (95%) for a proportion: well behaved for small samples and for 0% or 100%. */
function wilsonInterval(successes, total, z = 1.959963984540054) {
  const p = successes / total;
  const denom = 1 + z * z / total;
  const center = (p + z * z / (2 * total)) / denom;
  const half = z * Math.sqrt(p * (1 - p) / total + z * z / (4 * total * total)) / denom;
  // exact at the edges: rounding must not turn 0% into 3e-18
  return { lo: successes === 0 ? 0 : Math.max(0, center - half), hi: successes === total ? 1 : Math.min(1, center + half) };
}

/** The same WTP assumption with every willingness-to-pay multiplied by k (shape preserved). */
function scaleWtpAssumption(config, k) {
  const c = { ...config };
  if (c.wtpSamples !== undefined) {
    c.wtpSamples = c.wtpSamples.map(v => v * k);
  } else if (c.wtpDistribution === 'segmented') {
    c.segments = c.segments.map(g => ({ ...g, wtpRange: g.wtpRange.map(v => v * k) }));
  } else {
    const range = c.wtpRange || c.persona?.wtpRange || DEFAULT_WTP_RANGE;
    c.wtpRange = range.map(v => v * k);
    if (c.persona?.wtpRange) c.persona = { ...c.persona, wtpRange: undefined };
  }
  return c;
}

/** Log-factorials 0..n, for exact binomial probabilities. */
function logFactorials(n) {
  const lf = new Float64Array(n + 1);
  for (let i = 2; i <= n; i++) lf[i] = lf[i - 1] + Math.log(i);
  return lf;
}

/** Weighted quantile of ascending `values` with matching `weights` (summing to 1): first value whose cumulative weight reaches q. */
function weightedQuantile(values, weights, q) {
  let cum = 0;
  for (let i = 0; i < values.length; i++) { cum += weights[i]; if (cum >= q - 1e-12) return values[i]; }
  return values[values.length - 1];
}

/**
 * Bayesian learning of the WTP scale from observed conversions. Your WTP assumption (range, distribution,
 * segments or survey samples) is the best guess; the unknown is a single multiplier `k` on every willingness to
 * pay (k = 1 is your assumption as written). The prior on log k is normal centred on 0 (k = 1) with standard
 * deviation `priorSd`; each observation ("at `price`, `buyers` of `total` bought") updates it through the
 * binomial likelihood of the simulated buy rate at that price. Also tells you whether the shape of the assumed
 * distribution fits the data (posterior predictive check) and, with `predictPrices`, what the posterior implies
 * for other prices: credible bands for the share of buyers and for revenue (or profit), and the probability
 * that each price is the best one.
 *
 * @param {object} options - Same market options as runAbsSimulation (WTP assumption, features, switching...), plus:
 * @param {{price: number, buyers: number, total: number}[]} options.observations - 1 to 20 real results
 * @param {number} [options.priorSd=0.5] - Prior standard deviation of log k (0.5: 95% of the prior mass between x0.37 and x2.7)
 * @param {number[]} [options.predictPrices] - Prices to predict (up to 40)
 * @param {number} [options.unitCost] - With predictPrices: rank by profit instead of revenue
 * @param {number} [options.seed=1] - Seed of the simulated customers (the same population at every k and price)
 * @param {number} [options.simAgents=8000] - Simulated customers per evaluation (500-100000)
 * @returns {object} { observations, prior, posterior: {scale, grid}, fit, edge, predictions?, best? }
 */
function learnWtpScale(options = {}) {
  const { observations, priorSd = 0.5, predictPrices, unitCost, seed = 1, simAgents = 8000, numAgents: _n, price: _p, ...sim } = options;
  if (!Array.isArray(observations) || observations.length < 1 || observations.length > 20) throw new RangeError('observations must be a list of 1 to 20 results {price, buyers, total}');
  const obs = observations.map((o, i) => {
    if (!o || typeof o !== 'object') throw new RangeError(`observation ${i + 1} must be {price, buyers, total}`);
    const { price, buyers, total } = o;
    if (!Number.isFinite(price) || price <= 0) throw new RangeError(`observation ${i + 1}: invalid price ${price}. Must be a number greater than 0`);
    if (!Number.isInteger(total) || total < 1 || total > MAX_OBSERVED_TOTAL) throw new RangeError(`observation ${i + 1}: invalid total ${total}. Must be an integer between 1 and ${MAX_OBSERVED_TOTAL}`);
    if (!Number.isInteger(buyers) || buyers < 0 || buyers > total) throw new RangeError(`observation ${i + 1}: invalid buyers ${buyers}. Must be an integer between 0 and total (${total})`);
    return { price, buyers, total };
  });
  if (!Number.isFinite(priorSd) || priorSd <= 0 || priorSd > 5) throw new RangeError(`invalid priorSd: ${priorSd}. Must be a number between 0 and 5 (standard deviation of log k)`);
  if (!Number.isInteger(simAgents) || simAgents < 500 || simAgents > 100000) throw new RangeError(`invalid simAgents: ${simAgents}. Must be an integer between 500 and 100000`);
  if (!Number.isInteger(seed)) throw new RangeError(`invalid seed: ${seed}. Must be an integer`);
  if (predictPrices !== undefined && (!Array.isArray(predictPrices) || predictPrices.length < 1 || predictPrices.length > 40 || predictPrices.some(x => !Number.isFinite(x) || x <= 0))) {
    throw new RangeError('predictPrices must be a list of 1 to 40 prices greater than 0');
  }
  if (unitCost !== undefined && (!Number.isFinite(unitCost) || unitCost < 0)) throw new RangeError(`invalid unitCost: ${unitCost}. Must be a number >= 0`);

  // simulated buy rate at a WTP scale k and a price, smoothed away from 0 and 1; the same customers at every k and price
  const cache = new Map();
  const rate = (k, price, n) => {
    const key = `${k}|${price}|${n}`;
    if (!cache.has(key)) cache.set(key, (runAbsSimulation({ ...scaleWtpAssumption(sim, k), price, numAgents: n, seed, agentDetailLimit: 0 }).buyCount + 0.5) / (n + 1));
    return cache.get(key);
  };
  const maxTotal = Math.max(...obs.map(o => o.total));
  const lf = logFactorials(maxTotal);
  const logPmf = (n, c, q) => lf[n] - lf[c] - lf[n - c] + c * Math.log(q) + (n - c) * Math.log(1 - q);

  const posteriorOn = logks => {
    const logw = logks.map(lk => {
      let ll = -0.5 * (lk / priorSd) ** 2;
      for (const o of obs) ll += logPmf(o.total, o.buyers, rate(Math.exp(lk), o.price, simAgents));
      return ll;
    });
    const top = Math.max(...logw), w = logw.map(x => Math.exp(x - top)), sum = w.reduce((a, b) => a + b, 0);
    return w.map(x => x / sum);
  };
  const linspace = (a, b, n) => Array.from({ length: n }, (_, i) => a + (b - a) * i / (n - 1));
  const LO = Math.log(0.02), HI = Math.log(50);
  // stage 1: a coarse grid over x0.1 - x10; stage 2: a fine grid around where the posterior mass is
  const coarse = linspace(Math.log(0.1), Math.log(10), 61);
  const w1 = posteriorOn(coarse);
  const m1 = coarse.reduce((a, x, i) => a + x * w1[i], 0);
  const sd1 = Math.sqrt(coarse.reduce((a, x, i) => a + (x - m1) ** 2 * w1[i], 0));
  const edge = w1[0] > 0.01 || w1[w1.length - 1] > 0.01;
  const half = Math.max(4 * sd1, 0.05);
  const logks = linspace(Math.max(LO, m1 - half), Math.min(HI, m1 + half), 61);
  const w = posteriorOn(logks);
  const ks = logks.map(Math.exp);

  const mean = ks.reduce((a, k, i) => a + k * w[i], 0);
  const q = p => weightedQuantile(ks, w, p);
  const r3 = x => Math.round(x * 1000) / 1000;
  const scale = { mean: r3(mean), median: r3(q(0.5)), low: r3(q(0.025)), high: r3(q(0.975)) };
  const posterior = { scale, grid: { k: ks.map(r3), weight: w.map(x => Math.round(x * 1e6) / 1e6) } };
  const prior = { logSd: priorSd, scaleLow: r3(Math.exp(-1.96 * priorSd)), scaleHigh: r3(Math.exp(1.96 * priorSd)) };
  const base = sim.wtpSamples === undefined && sim.wtpDistribution !== 'segmented' ? (sim.wtpRange || sim.persona?.wtpRange || DEFAULT_WTP_RANGE) : null;
  if (base) posterior.wtpRange = { assumed: base, median: base.map(v => round2(v * scale.median)), low: base.map(v => round2(v * scale.low)), high: base.map(v => round2(v * scale.high)) };

  // posterior predictive check per observation: where does the real count sit among the counts the posterior would produce?
  const fit = obs.map(o => {
    const pmf = new Float64Array(o.total + 1);
    ks.forEach((k, i) => { const qq = rate(k, o.price, simAgents); for (let c = 0; c <= o.total; c++) pmf[c] += w[i] * Math.exp(logPmf(o.total, c, qq)); });
    let cum = 0, below = 0, atMost = 0, lo = null, hi = null, meanRate = 0;
    for (let c = 0; c <= o.total; c++) {
      if (c < o.buyers) below += pmf[c];
      cum += pmf[c];
      if (c <= o.buyers) atMost += pmf[c];
      if (lo === null && cum >= 0.025) lo = c;
      if (hi === null && cum >= 0.975) hi = c;
      meanRate += c * pmf[c];
    }
    const atLeast = 1 - below;
    const pValue = Math.min(1, 2 * Math.min(atMost, atLeast));
    return { price: o.price, buyers: o.buyers, total: o.total, observed: Math.round(o.buyers / o.total * 10000) / 100,
      predicted: { mean: Math.round(meanRate / o.total * 10000) / 100, low: Math.round(lo / o.total * 10000) / 100, high: Math.round(hi / o.total * 10000) / 100 },
      pValue: Math.round(pValue * 1000) / 1000, misfit: pValue < 0.05 };
  });

  const out = { observations: obs, prior, posterior, fit, edge };
  if (predictPrices) {
    const prices = [...predictPrices].sort((a, b) => a - b);
    const margin = p => p - (unitCost ?? 0);
    const metric = unitCost !== undefined ? 'profit' : 'revenue';
    const table = prices.map(p => ks.map(k => rate(k, p, simAgents)));
    const bestCount = new Array(prices.length).fill(0);
    ks.forEach((_, j) => {
      let bi = 0;
      for (let i = 1; i < prices.length; i++) if (margin(prices[i]) * table[i][j] > margin(prices[bi]) * table[bi][j] + 1e-12) bi = i;
      bestCount[bi] += w[j];
    });
    out.predictions = prices.map((p, i) => {
      const band = vals => {
        const order = vals.map((v, j) => [v, w[j]]).sort((a, b) => a[0] - b[0]);
        const v = order.map(x => x[0]), ww = order.map(x => x[1]);
        return { mean: vals.reduce((a, x, j) => a + x * w[j], 0), low: weightedQuantile(v, ww, 0.025), high: weightedQuantile(v, ww, 0.975) };
      };
      const pmf = band(table[i].map(x => x * 100)), val = band(table[i].map(x => x * margin(p)));
      return { price: p, pmfScore: { mean: round2(pmf.mean), low: round2(pmf.low), high: round2(pmf.high) },
        expected: { mean: sig(val.mean), low: sig(val.low), high: sig(val.high) }, probBest: Math.round(bestCount[i] * 1000) / 1000 };
    });
    const top = out.predictions.reduce((b, x) => (x.expected.mean > b.expected.mean ? x : b), out.predictions[0]);
    out.metric = metric;
    out.best = { price: top.price, expected: top.expected.mean, probBest: top.probBest };
  }
  return out;
}

const EXPERIMENT_STRATEGIES = ['thompson', 'epsilon-greedy', 'ab-test'];

/** Standard normal from a uniform generator (Box-Muller). */
function normalSample(rng) {
  const u = Math.max(rng(), 1e-12), v = rng();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}

/** Gamma(shape >= 1, 1) by Marsaglia-Tsang. */
function gammaSample(shape, rng) {
  const d = shape - 1 / 3, c = 1 / Math.sqrt(9 * d);
  for (;;) {
    let x, v;
    do { x = normalSample(rng); v = 1 + c * x; } while (v <= 0);
    v = v * v * v;
    const u = rng();
    if (u < 1 - 0.0331 * x ** 4 || Math.log(u) < 0.5 * x * x + d * (1 - v + Math.log(v))) return d * v;
  }
}

/** Beta(a >= 1, b >= 1) from two gammas. */
function betaSample(a, b, rng) {
  const x = gammaSample(a, rng), y = gammaSample(b, rng);
  return x / (x + y);
}

/**
 * Price experiment: what does it cost, and how long does it take, to find the right price by testing it on real
 * visitors? A seller who does not know the market tries prices on `visitors` people, one at a time, and learns
 * from who buys. Three strategies are compared on the same simulated customers: `thompson` (a bandit that keeps
 * trying the prices that might be best, less and less the bad ones), `epsilon-greedy` (usually the best so far,
 * sometimes a random price) and `ab-test` (a classic A/B/n test: the first `testShare` of the visitors are split
 * equally among the prices, then everyone gets the winner).
 *
 * The market is your WTP assumption, so this measures the cost and speed of experimenting in that simulated market,
 * not what the real market is. The "truth" (the expected revenue or profit of each price) is measured on a separate
 * large cohort, so that the experiments can be scored against it.
 *
 * @param {object} options - Same market options as runAbsSimulation, plus:
 * @param {number[]} options.prices - The candidate prices (2 to 50)
 * @param {number} [options.visitors=2000] - People who see one price each (10 to 100000)
 * @param {number} [options.runs=30] - Simulated experiments (1 to 500); experiment r uses seed + r
 * @param {string[]} [options.strategies] - Any of 'thompson', 'epsilon-greedy', 'ab-test' (default: all three)
 * @param {number} [options.epsilon=0.1] - Share of random prices for epsilon-greedy
 * @param {number} [options.testShare=0.25] - Share of the visitors in the test phase of the ab-test (0 to 1, exclusive of 0)
 * @param {number} [options.unitCost] - Score by profit (price - cost) instead of revenue
 * @param {number} [options.trueAgents=20000] - Customers used to measure each price's true expected value
 * @returns {object} { metric, prices, visitors, runs, truth, checkpoints, strategies }
 */
function runPriceExperiment(options = {}) {
  const { prices, visitors = 2000, runs = 30, strategies = EXPERIMENT_STRATEGIES, epsilon = 0.1, testShare = 0.25, unitCost, trueAgents = 20000, seed = 1, numAgents: _n, price: _p, ...sim } = options;
  if (!Array.isArray(prices) || prices.length < 2 || prices.length > 50 || prices.some(x => !Number.isFinite(x) || x <= 0) || new Set(prices).size !== prices.length) {
    throw new RangeError('prices must be a list of 2 to 50 different prices greater than 0');
  }
  if (!Number.isInteger(visitors) || visitors < 10 || visitors > 100000) throw new RangeError(`invalid visitors: ${visitors}. Must be an integer between 10 and 100000`);
  if (!Number.isInteger(runs) || runs < 1 || runs > 500) throw new RangeError(`invalid runs: ${runs}. Must be an integer between 1 and 500`);
  if (!Number.isInteger(seed)) throw new RangeError(`invalid seed: ${seed}. Must be an integer`);
  if (!Array.isArray(strategies) || strategies.length < 1 || strategies.some(x => !EXPERIMENT_STRATEGIES.includes(x)) || new Set(strategies).size !== strategies.length) {
    throw new RangeError(`strategies must be a list of different values from: ${EXPERIMENT_STRATEGIES.join(', ')}`);
  }
  if (!Number.isFinite(epsilon) || epsilon < 0 || epsilon > 1) throw new RangeError(`invalid epsilon: ${epsilon}. Must be a number between 0 and 1`);
  if (!Number.isFinite(testShare) || testShare <= 0 || testShare > 1) throw new RangeError(`invalid testShare: ${testShare}. Must be a number greater than 0 and at most 1`);
  if (unitCost !== undefined && (!Number.isFinite(unitCost) || unitCost < 0)) throw new RangeError(`invalid unitCost: ${unitCost}. Must be a number >= 0`);
  if (!Number.isInteger(trueAgents) || trueAgents < 1000 || trueAgents > 200000) throw new RangeError(`invalid trueAgents: ${trueAgents}. Must be an integer between 1000 and 200000`);
  if (prices.length * visitors * runs > 5e7) throw new RangeError(`too much to simulate (${prices.length} prices x ${visitors} visitors x ${runs} runs): reduce one of them`);

  const K = prices.length, margins = prices.map(p => p - (unitCost ?? 0));
  const metric = unitCost !== undefined ? 'profit' : 'revenue';
  // the truth: expected value per visitor of each price, on a large cohort that no experiment sees
  const qTrue = prices.map(p => runAbsSimulation({ ...sim, price: p, numAgents: trueAgents, seed: seed + 1000003, agentDetailLimit: 0 }).buyCount / trueAgents);
  const vTrue = qTrue.map((q, k) => margins[k] * q);
  const best = Math.max(...vTrue);
  if (!(best > 0)) throw new RangeError('no candidate price has a positive expected ' + metric + ': nothing to find');
  const bestIdx = vTrue.indexOf(best);
  const near = vTrue.map(v => v >= 0.98 * best);
  const checkpoints = [...new Set([...[25, 50, 100, 200, 300, 500, 750, 1000, 1500, 2000, 3000, 5000, 7500, 10000, 20000, 50000, 100000].filter(c => c < visitors), visitors])];

  const acc = strategies.map(() => ({ value: 0, realized: 0, atNear: 0, found: new Array(checkpoints.length).fill(0), rec: new Array(K).fill(0), chosen: new Array(K).fill(0) }));
  for (let r = 0; r < runs; r++) {
    // the same visitors see every price in the table; a strategy only reads the cell of the price it shows
    const table = prices.map(p => {
      const ds = runAbsSimulation({ ...sim, price: p, numAgents: visitors, seed: seed + r, agentDetailLimit: visitors }).agentDetails;
      const col = new Uint8Array(visitors);
      for (let i = 0; i < visitors; i++) col[i] = ds[i].decision === 'buy' ? 1 : 0;
      return col;
    });
    strategies.forEach((name, si) => {
      const rng = createRng(((seed + r) ^ 0x7F4A7C15 ^ (si << 20)) >>> 0);
      const n = new Array(K).fill(0), b = new Array(K).fill(0);
      let commit = -1;
      const testEnd = Math.max(K, Math.floor(testShare * visitors));
      const recommend = () => { if (commit >= 0) return commit; let bi = 0, bv = -Infinity; for (let k = 0; k < K; k++) { const v = margins[k] * (b[k] + 1) / (n[k] + 2); if (v > bv) { bv = v; bi = k; } } return bi; };
      const a = acc[si];
      let cp = 0;
      for (let i = 0; i < visitors; i++) {
        let arm = 0;
        if (name === 'ab-test') {
          if (i < testEnd) arm = i % K;
          else { if (commit < 0) commit = recommend(); arm = commit; }
        }
        else if (name === 'thompson') {
          let bv = -Infinity;
          for (let k = 0; k < K; k++) { const v = margins[k] * betaSample(1 + b[k], 1 + n[k] - b[k], rng); if (v > bv) { bv = v; arm = k; } }
        } else {
          const untried = n.indexOf(0);
          arm = untried !== -1 ? untried : rng() < epsilon ? Math.min(K - 1, Math.floor(rng() * K)) : recommend();
        }
        const buy = table[arm][i];
        n[arm]++; b[arm] += buy;
        a.value += vTrue[arm]; a.realized += buy * margins[arm]; a.chosen[arm]++; if (near[arm]) a.atNear++;
        if (i + 1 === checkpoints[cp]) { if (near[recommend()]) a.found[cp]++; cp++; }
      }
      a.rec[recommend()]++;
    });
  }
  const total = runs * visitors;
  const r4 = x => Math.round(x * 10000) / 10000;
  const out = strategies.map((name, si) => {
    const a = acc[si];
    const curve = checkpoints.map((c, i) => ({ visitors: c, found: r4(a.found[i] / runs) }));
    const need = curve.find(x => x.found >= 0.9);
    return { name, value: sig(a.value / total), realized: sig(a.realized / total), pctOfBest: Math.round(a.value / total / best * 1000) / 10,
      lostPerVisitor: sig(best - a.value / total), shareAtNearBest: r4(a.atNear / total), found: curve[curve.length - 1].found,
      visitorsFor90: need ? need.visitors : null, curve,
      chosenShare: prices.map((p, k) => ({ price: p, share: r4(a.chosen[k] / total) })), recommended: prices.map((p, k) => ({ price: p, share: r4(a.rec[k] / runs) })) };
  });
  return { metric, prices: [...prices], visitors, runs, trueAgents, checkpoints,
    truth: { prices: prices.map((p, k) => ({ price: p, buyRate: r4(qTrue[k]), value: sig(vTrue[k]), nearBest: near[k] })), best: { price: prices[bestIdx], value: sig(best) } }, strategies: out };
}

/**
 * Does the simulation agree with what really happened? You sold to `buyers` of the `total` people who
 * were actually offered `price`. This simulates many cohorts of that same size under your WTP
 * assumption and places the real conversion among them; if it does not fit, it finds how much lower or
 * higher the WTP would have to be to reproduce it.
 *
 * Note: a simulated "buy" means "can afford it and gets the features"; real conversion also loses people
 * to everything else (traffic quality, trust, timing), so compare with people who really saw the offer.
 *
 * @param {object} options - `price`, `buyers`, `total`, optional `runs` (default adapts to the sample size), `seed`,
 *   plus any simulation option (wtpRange, wtpSamples, segments, features, tolerance...). `numAgents` is set to `total`.
 * @returns {object} { price, observed, simulated, percentile, pValue, verdict, direction, calibration }
 */
function checkObserved(options = {}) {
  const { price, buyers, total, runs: runsOpt, seed = 1, numAgents, unitCost: _uc, fixedCost: _fc, marketSize: _ms, ...sim } = options;
  if (!Number.isFinite(price) || price <= 0) throw new RangeError(`invalid price: ${price}. Must be a number greater than 0`);
  if (!Number.isInteger(total) || total < 1 || total > MAX_OBSERVED_TOTAL) throw new RangeError(`invalid total: ${total}. Must be an integer between 1 and ${MAX_OBSERVED_TOTAL}`);
  if (!Number.isInteger(buyers) || buyers < 0 || buyers > total) throw new RangeError(`invalid buyers: ${buyers}. Must be an integer between 0 and total (${total})`);
  if (numAgents !== undefined) throw new RangeError('numAgents is taken from the observed total: do not pass it');
  const runs = runsOpt === undefined ? Math.max(50, Math.min(200, Math.floor(4e6 / total))) : runsOpt;
  validateRuns(runs, seed);

  const rate = buyers / total;
  const rates = [];
  for (let r = 0; r < runs; r++) rates.push(runAbsSimulation({ ...sim, price, numAgents: total, seed: seed + r, agentDetailLimit: 0 }).buyCount / total);
  const sorted = [...rates].sort((a, b) => a - b);
  const below = sorted.filter(x => x < rate - 1e-12).length;
  const equal = sorted.filter(x => Math.abs(x - rate) <= 1e-12).length;
  const F = (below + equal / 2) / runs;           // where the real conversion sits among the simulated cohorts
  const pValue = Math.min(1, 2 * Math.min(F, 1 - F));
  const verdict = pValue < 0.01 ? 'mismatch' : pValue < 0.10 ? 'borderline' : 'consistent';
  const direction = verdict === 'consistent' ? null : (F < 0.5 ? 'lower' : 'higher');

  // What WTP scale reproduces the real conversion (and its 95% interval)? Bisection on a log scale:
  // more WTP never means fewer buyers, so the expected buy rate rises with the scale.
  const CAL_AGENTS = 12000, K_MIN = 0.02, K_MAX = 50;
  const meanRate = k => runAbsSimulation({ ...scaleWtpAssumption(sim, k), price, numAgents: CAL_AGENTS, seed: 7, agentDetailLimit: 0 }).buyCount / CAL_AGENTS;
  const solve = target => {
    if (meanRate(K_MIN) >= target) return { scale: K_MIN, bound: 'lower' };
    if (meanRate(K_MAX) <= target) return { scale: K_MAX, bound: 'upper' };
    let lo = Math.log(K_MIN), hi = Math.log(K_MAX);
    for (let i = 0; i < 26; i++) {
      const mid = (lo + hi) / 2;
      if (meanRate(Math.exp(mid)) < target) lo = mid; else hi = mid;
    }
    return { scale: Math.exp((lo + hi) / 2), bound: null };
  };
  const ci = wilsonInterval(buyers, total);
  const best = solve(rate), low = solve(ci.lo), high = solve(ci.hi);
  // At 0% or 100% no single scale reproduces the rate (it is a floor or a ceiling): report only the interval.
  const calibration = { scale: best.bound ? null : sig(best.scale), bound: best.bound, scaleRange: { lo: sig(low.scale), hi: sig(high.scale) } };
  if (!best.bound) {
    const scaled = scaleWtpAssumption(sim, best.scale);
    if (scaled.wtpRange) calibration.wtpRange = scaled.wtpRange.map(round2);
  }
  const before = sim.wtpRange || sim.persona?.wtpRange || (sim.wtpSamples === undefined && sim.wtpDistribution !== 'segmented' ? DEFAULT_WTP_RANGE : undefined);
  if (before) calibration.assumedWtpRange = before;

  return {
    price,
    observed: { buyers, total, rate: sig(rate), ci: { lo: sig(ci.lo), hi: sig(ci.hi) } },
    simulated: { numAgents: total, runs, mean: sig(rates.reduce((a, b) => a + b, 0) / runs), p10: sig(quantile(sorted, 0.1)), p50: sig(quantile(sorted, 0.5)), p90: sig(quantile(sorted, 0.9)), rates },
    percentile: round2(F * 100), pValue: sig(pValue), verdict, direction, calibration
  };
}

const MAX_SCENARIOS = 20;
const SCENARIO_FORBIDDEN = ['minPrice', 'maxPrice', 'step', 'runs', 'seed', 'numAgents', 'scenarios', 'price'];

/**
 * Sensitivity of the best price to your assumptions. Runs the same price sweep under several
 * scenarios (each scenario overrides some options, typically `wtpRange`) with the same seed, and
 * answers: which price is best in each scenario, and which one holds up if you are wrong?
 *  - maximin: the price whose WORST outcome across scenarios is highest.
 *  - minimax regret: the price whose largest shortfall from each scenario's own best price is smallest.
 * Money metric: profit per potential customer if `unitCost` is given, revenue otherwise.
 *
 * @param {object} options - Same as sweepPrices, plus `scenarios`: [{ name?, ...overrides }] (1 to 20)
 * @returns {{metric: string, runs: number, numAgents: number, prices: number[], scenarios: object[], table: object[], robust: object, optimaRange: object}}
 */
function sensitivitySweep(options = {}) {
  const { scenarios, ...base } = options;
  if (!Array.isArray(scenarios) || scenarios.length === 0) throw new TypeError('scenarios must be a non-empty array of option objects');
  if (scenarios.length > MAX_SCENARIOS) throw new RangeError(`Too many scenarios (${scenarios.length}). Maximum ${MAX_SCENARIOS}`);
  const metric = base.unitCost !== undefined ? 'expectedProfit' : 'expectedRevenue';
  const names = scenarios.map((sc, i) => {
    if (sc === null || typeof sc !== 'object' || Array.isArray(sc)) throw new TypeError(`scenarios[${i}] must be an object of option overrides`);
    const bad = SCENARIO_FORBIDDEN.find(k => k in sc);
    if (bad) throw new RangeError(`scenarios[${i}] cannot override "${bad}": the price grid, runs, seed and agents are shared by all scenarios`);
    return sc.name !== undefined ? String(sc.name) : Array.isArray(sc.wtpRange) ? `WTP $${sc.wtpRange[0]}–$${sc.wtpRange[1]}` : `scenario ${i + 1}`;
  });
  if (new Set(names).size !== names.length) throw new RangeError('scenario names must be unique');

  const results = scenarios.map(sc => {
    const { name: _n, ...overrides } = sc;
    return { overrides, res: sweepPrices({ ...base, ...overrides }) };
  });
  const prices = results[0].res.points.map(p => p.price);
  const out = results.map(({ overrides, res }, i) => {
    const values = res.points.map(p => p[metric]);
    const top = Math.max(...values);
    const bestIdx = values.indexOf(top);
    const near = top > 0 ? prices.filter((_, j) => values[j] >= top * 0.98) : [];
    return { name: names[i], overrides, bestPrice: prices[bestIdx], bestValue: top, plateau: { min: near.length ? near[0] : null, max: near.length ? near[near.length - 1] : null }, values };
  });
  const table = prices.map((price, j) => {
    const values = out.map(o => o.values[j]);
    return { price, values, worst: Math.min(...values), maxRegret: sig(Math.max(...out.map(o => o.bestValue - o.values[j]))) };
  });
  const maximin = table.reduce((b, r) => (r.worst > b.worst ? r : b), table[0]);
  const minRegret = table.reduce((b, r) => (r.maxRegret < b.maxRegret ? r : b), table[0]);
  const optima = out.map(o => o.bestPrice);
  return {
    metric, runs: results[0].res.runs, numAgents: base.numAgents ?? 30, prices, scenarios: out, table,
    robust: { maximin: { price: maximin.price, worst: maximin.worst }, minRegret: { price: minRegret.price, maxRegret: minRegret.maxRegret } },
    optimaRange: { min: Math.min(...optima), max: Math.max(...optima) }
  };
}

module.exports = { runAbsSimulation, quickValidate, runMonteCarlo, sweepPrices, sensitivitySweep, featureImpact, learnWtpScale, runPriceExperiment, checkObserved, scaleWtpAssumption, computeEconomics, computeLifetime, summarizeWtp, UserAgent, createRng, shuffle };
