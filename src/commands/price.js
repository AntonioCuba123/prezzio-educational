// abs <price>: evaluate one price
const { quickValidate, runMonteCarlo } = require('../../simulation');
const { fail, money, int, num, band, pct } = require('../util');

module.exports = function price(ctx, printers) {
  const { features, wtpRange, unitCost, fixedCost, horizon, marketOpts, hasSwitching, numAgents, marketSize, hasNet, lifeLines, wtpSamples, wtpInfo, wtpSmoothing, printWtpInfo, seed, format, machine, csvCell, wtpDistribution, persona, switchingLine, switchingNote, wtpLabel, segmentLine, breakEvenLine, positional, opts, segments } = ctx;
  const price = Number(positional[0]);
  const tolerance = positional[1] !== undefined ? Number(positional[1]) : 15;

  if (!Number.isFinite(price) || price <= 0 || !Number.isFinite(tolerance) || tolerance <= 0) {
    fail();
  }
  const runs = opts.runs !== undefined ? num(opts.runs, '--runs', { integer: true }) : 1;

  if (runs > 1) {
    const mc = runMonteCarlo({ ...marketOpts, price, tolerance, persona, featuresOffered: features, unitCost, fixedCost, marketSize, seed, wtpSamples, wtpSmoothing, runs, numAgents, wtpDistribution, segments });
    if (machine) printWtpInfo();
    if (format === 'json') {
      console.log(JSON.stringify({ ...mc, wtp: wtpInfo }, null, 2));
    } else if (format === 'csv') {
      const metrics = ['pmfScore', 'expectedRevenue'].concat(unitCost !== undefined ? ['expectedProfit'] : [], marketSize !== undefined ? ['expectedBuyers'] : [], hasNet ? ['expectedNetProfit'] : []);
      const names = { pmfScore: 'pmf', expectedRevenue: 'revenue', expectedProfit: 'profit', expectedBuyers: 'buyers', expectedNetProfit: 'net_profit' };
      const extra = (fixedCost !== undefined ? [['break_even_units', mc.breakEvenUnits ?? '']] : []).concat(hasNet ? [['prob_break_even', mc.probBreakEven]] : []);
      console.log(['price', 'runs'].concat(...metrics.map(m => ['mean', 'p10', 'p50', 'p90'].map(k => `${names[m]}_${k}`)), extra.map(e => e[0])).join(','));
      console.log([price, runs].concat(...metrics.map(m => [mc[m].mean, mc[m].p10, mc[m].p50, mc[m].p90]), extra.map(e => e[1])).map(csvCell).join(','));
    } else {
      console.log(`Price: $${price}`);
      if (features) console.log(`Features: ${features.join(', ')}`);
      if (wtpRange || wtpDistribution) console.log(`Simulated WTP: ${wtpLabel().replace(/^WTP /, '').replace(' WTP', '')}`);
      if (hasSwitching) console.log(switchingNote());
      printWtpInfo();
      console.log(`Runs: ${runs} × ${mc.numAgents} agents`);
      console.log(`PMF Score: ${pct(mc.pmfScore.mean)} mean (${band(mc.pmfScore, pct)})`);
      console.log(`Expected revenue per potential customer: ${money(mc.expectedRevenue.mean)} mean (${band(mc.expectedRevenue, money)})`);
      if (unitCost !== undefined) {
        console.log(`Expected profit per potential customer: ${money(mc.expectedProfit.mean)} mean (${band(mc.expectedProfit, money)})`);
        if (price < unitCost) console.log('⚠ The price is below the cost: every sale loses money.');
      }
      if (fixedCost !== undefined) console.log(breakEvenLine(mc.breakEvenUnits, price - (unitCost ?? 0)));
    if (marketSize !== undefined) console.log(`Expected buyers: ${int(mc.expectedBuyers.mean)} of ${int(marketSize)} mean (${band(mc.expectedBuyers, int)})`);
    if (mc.lifetime) {
      for (const l of lifeLines(mc.lifetime)) console.log(l);
      console.log(`Profit per potential customer over the horizon: ${money(mc.lifetime.profitPerCustomer.mean)} mean (${band(mc.lifetime.profitPerCustomer, money)})`);
      if (mc.lifetime.netProfit) console.log(`Lifetime net profit: ${money(mc.lifetime.netProfit.mean)} mean (${band(mc.lifetime.netProfit, money)}); covers the fixed cost in ${Math.round(mc.lifetime.probBreakEven * 100)}% of simulated cohorts`);
    }
    if (hasNet) {
      console.log(`Expected net profit: ${money(mc.expectedNetProfit.mean)} mean (${band(mc.expectedNetProfit, money)})`);
      console.log(`Probability of covering the fixed cost: ${Math.round(mc.probBreakEven * 100)}% of simulated cohorts`);
    } else if (fixedCost !== undefined) {
      console.log('  Add --market-size to compare break-even units with expected buyers.');
    }
    console.log('  ↳ P10–P90 varies across simulated cohorts; it does not include uncertainty in your WTP assumption.');
      console.log(seed !== undefined
        ? `(Base seed ${seed}: the result is reproducible)`
        : '(Stochastic result: varies between runs; use --seed N to fix it)');
    }
    return;
  }

  const r = quickValidate(price, tolerance, persona, { ...marketOpts, featuresOffered: features, unitCost, fixedCost, marketSize, seed, wtpSamples, wtpSmoothing, numAgents, wtpDistribution, segments });
  if (machine) printWtpInfo();
  if (format === 'json') {
    const { agentDetails, ...summary } = r;
    console.log(JSON.stringify({ price, seed, wtp: wtpInfo, ...summary }, null, 2));
    if (unitCost !== undefined && price < unitCost) console.error('⚠ The price is below the cost: every sale loses money.');
    return;
  }
  if (format === 'csv') {
    const cols = ['price', 'pmf_score', 'buy', 'maybe', 'no_buy', 'total_agents', 'quality_score', 'expected_revenue'].concat(unitCost !== undefined ? ['expected_profit'] : [], fixedCost !== undefined ? ['break_even_units'] : [], marketSize !== undefined ? ['expected_buyers'] : [], hasNet ? ['expected_net_profit', 'breaks_even'] : [], r.lifetime ? ['ltv', 'lifetime_profit_per_customer'] : []);
    const row = [price, r.pmfScore, r.buyCount, r.maybeCount, r.noBuyCount, r.totalAgents, r.qualityScore, r.expectedRevenue].concat(unitCost !== undefined ? [r.expectedProfit] : [], fixedCost !== undefined ? [r.breakEvenUnits ?? ''] : [], marketSize !== undefined ? [r.expectedBuyers] : [], hasNet ? [r.expectedNetProfit, r.breaksEven] : [], r.lifetime ? [r.lifetime.ltv, r.lifetime.profitPerCustomer] : []);
    console.log(cols.join(','));
    console.log(row.map(csvCell).join(','));
    if (unitCost !== undefined && price < unitCost) console.error('⚠ The price is below the cost: every sale loses money.');
    return;
  }
  console.log(`Price: $${price}`);
  if (features) console.log(`Features: ${features.join(', ')}`);
  if (wtpRange || wtpDistribution) console.log(`Simulated WTP: ${wtpLabel().replace(/^WTP /, '').replace(' WTP', '')}`);
  printWtpInfo();
  console.log(`PMF Score: ${r.pmfScore}%`);
  console.log(`Buy: ${r.buyCount} of ${r.totalAgents} agents (maybe: ${r.maybeCount}, no-buy: ${r.noBuyCount})`);
  console.log(`Quality Score: ${r.qualityScore}%`);
if (r.segmentBreakdown) { console.log('By segment:'); r.segmentBreakdown.forEach(g => console.log(segmentLine(g))); }
  if (r.featureBreakdown) {
    const fb = r.featureBreakdown;
    console.log(`Must-have: ${fb.mustHave.map(m => `${m.feature} (${m.offered ? 'offered' : 'NOT offered'})`).join(', ')}`);
    if (fb.dealbreakerCount > 0) console.log(`  ${fb.dealbreakerCount} of ${r.totalAgents} agents (${pct(fb.dealbreakerCount / r.totalAgents * 100)}) need a must-have you do not offer: they never buy`);
  }
  if (r.incumbentBreakdown) {
    const ib = r.incumbentBreakdown;
    console.log(switchingLine(price));
    console.log(`  Using an alternative: ${ib.incumbentUsers.pmfScore.toFixed(1)}% buy · others: ${ib.others.agents ? ib.others.pmfScore.toFixed(1) + '% buy' : 'none'}`);
  }
  console.log(`Expected revenue per potential customer: ${money(r.expectedRevenue)}`);
  if (unitCost !== undefined) {
    console.log(`Expected profit per potential customer: ${money(r.expectedProfit)} (unit margin ${money(price - unitCost)})`);
    if (price < unitCost) console.log('⚠ The price is below the cost: every sale loses money.');
  }
  if (fixedCost !== undefined) console.log(breakEvenLine(r.breakEvenUnits, price - (unitCost ?? 0)));
  if (marketSize !== undefined) console.log(`Expected buyers: ${int(r.expectedBuyers)} of ${int(marketSize)} potential customers`);
  if (hasNet) console.log(`Expected net profit: ${money(r.expectedNetProfit)}` + (fixedCost !== undefined ? (r.breaksEven ? ' → covers the fixed cost' : ' → does NOT cover the fixed cost') : ''));
  else if (fixedCost !== undefined) console.log('  Add --market-size to compare break-even units with expected buyers.');
  if (r.lifetime) {
    for (const l of lifeLines(r.lifetime)) console.log(l);
    console.log(`Profit per potential customer over the horizon: ${money(r.lifetime.profitPerCustomer)}` + (r.lifetime.netProfit !== undefined ? `; net of the fixed cost with ${int(marketSize)} potential customers: ${money(r.lifetime.netProfit)}` + (fixedCost !== undefined ? (r.lifetime.breaksEven ? ' → covers it' : ' → does NOT cover it') : '') : ''));
    if (unitCost === undefined) console.log('  (no --cost: the lifetime value is revenue; add --cost for margin)');
  }
  console.log(seed !== undefined
    ? `(Seed ${seed}: the result is reproducible)`
    : '(Stochastic result: varies between runs; use --seed N to fix it)');
};
