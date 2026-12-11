// abs sweep <min> <max>: price curve, optimum and robustness
const { sweepPrices, sensitivitySweep } = require('../../simulation');
const { fail, money, int, num, band } = require('../util');

module.exports = function sweep(ctx, printers) {
  const { features, wtpRange, unitCost, fixedCost, churn, horizon, marketOpts, hasSwitching, numAgents, marketSize, hasNet, wtpSamples, wtpInfo, wtpSmoothing, printWtpInfo, seed, format, machine, csvCell, wtpDistribution, persona, switchingNote, wtpLabel, positional, opts, segments } = ctx;
  const { printSensitivity } = printers;
  if (positional.length !== 3) fail('sweep needs <min> and <max>');
  const minPrice = num(positional[1], '<min>');
  const maxPrice = num(positional[2], '<max>');
  if (maxPrice <= minPrice) fail('<max> must be greater than <min>');
  const runs = opts.runs !== undefined ? num(opts.runs, '--runs', { integer: true }) : 100;
  const step = opts.step !== undefined ? num(opts.step, '--step') : undefined;

  // ---- --wtp-grid: the same sweep under several WTP assumptions -------------------
  if (opts['wtp-grid'] !== undefined) {
    if (wtpRange || segments || wtpSamples) fail('--wtp-grid replaces --wtp, segments and --wtp-file: put the WTP scenarios in the grid');
    const scenarios = String(opts['wtp-grid']).split(';').map(x => x.trim()).filter(Boolean).map(pair => {
      const mm = pair.split(',').map(Number);
      if (mm.length !== 2 || mm.some(v => !Number.isFinite(v))) fail(`--wtp-grid: "${pair}" is not a MIN,MAX pair`);
      return { wtpRange: mm };
    });
    if (scenarios.length === 0) fail('--wtp-grid needs at least one MIN,MAX pair');
    let sens;
    try {
      sens = sensitivitySweep({ ...marketOpts, minPrice, maxPrice, step, runs, numAgents, seed, unitCost, fixedCost, marketSize, persona, featuresOffered: features, wtpDistribution, scenarios });
    } catch (e) {
      fail(e.message);
    }
    printSensitivity(sens, { minPrice, maxPrice, runs });
    return;
  }

  let res;
  try {
    res = sweepPrices({ ...marketOpts, minPrice, maxPrice, step, runs, numAgents, seed, unitCost, fixedCost, marketSize, persona, featuresOffered: features, wtpSamples, wtpSmoothing, wtpDistribution, segments });
  } catch (e) {
    fail(e.message);
  }

  const hasCost = unitCost !== undefined;
  const metric = hasCost ? 'expectedProfit' : 'expectedRevenue';
  const bestRev = res.best.revenue.price;
  const bestProfit = hasCost ? res.best.profit.price : undefined;
  const firstPrice = res.points[0].price;
  const lastPrice = res.points[res.points.length - 1].price;
  const endNotes = [];
  if (lastPrice < maxPrice) {
    endNotes.push(`ℹ With --step ${step ?? 'auto'} the last price evaluated is $${lastPrice} (you asked for up to $${maxPrice}).`);
  }
  if ([bestRev, bestProfit].some(p => p !== undefined && (p === firstPrice || p === lastPrice))) {
    endNotes.push('⚠ The optimum is at an end of the evaluated range: widen it to confirm there is no better price outside.');
  }
  const noProfit = hasCost && !(res.best.profit.expectedProfit > 0);

  if (machine) printWtpInfo();
  if (format === 'json') {
    console.log(JSON.stringify({ ...res, wtp: wtpInfo, notes: endNotes.concat(noProfit ? ['No price in this range yields a positive profit.'] : []) }, null, 2));
    endNotes.forEach(n => console.error(n));
    return;
  }
  if (format === 'csv') {
    const cols = ['price', 'pmf_score', 'pmf_p10', 'pmf_p50', 'pmf_p90', 'expected_revenue', 'revenue_p10', 'revenue_p50', 'revenue_p90']
      .concat(hasCost ? ['expected_profit', 'profit_p10', 'profit_p50', 'profit_p90'] : [],
      fixedCost !== undefined ? ['break_even_units'] : [],
      marketSize !== undefined ? ['expected_buyers'] : [],
      hasNet ? ['expected_net_profit', 'prob_break_even'] : [],
      res.best.lifetime ? ['ltv', 'lifetime_profit_per_customer'] : [],
      ['best_revenue'], hasCost ? ['best_profit'] : []);
    console.log(cols.join(','));
    for (const p of res.points) {
      const g = p.range;
      const row = [p.price, p.pmfScore, g.pmfScore.p10, g.pmfScore.p50, g.pmfScore.p90, p.expectedRevenue, g.expectedRevenue.p10, g.expectedRevenue.p50, g.expectedRevenue.p90]
        .concat(hasCost ? [p.expectedProfit, g.expectedProfit.p10, g.expectedProfit.p50, g.expectedProfit.p90] : [],
        fixedCost !== undefined ? [p.breakEvenUnits ?? ''] : [],
        marketSize !== undefined ? [p.expectedBuyers] : [],
        hasNet ? [p.expectedNetProfit, p.probBreakEven] : [],
        res.best.lifetime ? [p.lifetime.ltv, p.lifetime.profitPerCustomer] : [],
        [p.price === bestRev], hasCost ? [p.price === bestProfit] : []);
      console.log(row.map(csvCell).join(','));
    }
    endNotes.forEach(n => console.error(n));
    return;
  }

  const maxVal = Math.max(...res.points.map(p => p[metric]), 0);
  const BAR = 24;

  console.log(`Price sweep $${minPrice}–$${maxPrice} · ${res.points.length} prices · ${runs} runs × ${numAgents} agents · ${wtpLabel()}` +
    (hasCost ? ` · cost ${money(unitCost)}` : '') + (features ? ` · features: ${features.join(', ')}` : ''));
  if (hasSwitching) console.log(switchingNote());
  printWtpInfo();
  console.log('');
  console.log(`${'Price'.padStart(8)} ${'PMF'.padStart(7)} ${'Revenue'.padStart(9)}` + (hasCost ? ` ${'Profit'.padStart(9)}` : '') + (fixedCost !== undefined ? ` ${'BE units'.padStart(9)}` : '') + (hasNet ? ` ${'Net profit'.padStart(12)} ${'P(BE)'.padStart(6)}` : '') + `  Bar: ${hasCost ? 'profit' : 'revenue'}`);
  for (const p of res.points) {
    const bar = '█'.repeat(maxVal > 0 ? Math.round(Math.max(p[metric], 0) / maxVal * BAR) : 0);
    const marks = [p.price === bestRev ? 'max revenue' : '', hasCost && p.price === bestProfit ? 'max profit' : ''].filter(Boolean).join(', ');
    console.log(`${('$' + p.price).padStart(8)} ${(p.pmfScore.toFixed(1) + '%').padStart(7)} ${money(p.expectedRevenue).padStart(9)}` +
      (hasCost ? ` ${money(p.expectedProfit).padStart(9)}` : '') +
    (fixedCost !== undefined ? ` ${(p.breakEvenUnits === null ? 'never' : int(p.breakEvenUnits)).padStart(9)}` : '') +
    (hasNet ? ` ${money(p.expectedNetProfit).padStart(12)} ${(Math.round(p.probBreakEven * 100) + '%').padStart(6)}` : '') + `  ${bar.padEnd(BAR)}${marks ? ' ◀ ' + marks : ''}`);
  }
  console.log('');
  console.log(`Price that maximizes revenue:  $${bestRev}  (${money(res.best.revenue.expectedRevenue)} per potential customer)`);
  if (hasCost) {
    if (!noProfit) {
      console.log(`Price that maximizes profit:   $${bestProfit}  (${money(res.best.profit.expectedProfit)} per potential customer)`);
    } else {
      console.log('⚠ No price in this range yields a positive profit with that cost and WTP.');
    }
  }
  if (res.plateau.min !== null) {
    console.log(`Near-optimal zone (≥98% of max ${hasCost ? 'profit' : 'revenue'}): $${res.plateau.min}–$${res.plateau.max}`);
  }
  if (res.best.lifetime) {
    const b = res.best.lifetime;
    console.log(`Price that maximizes lifetime profit: $${b.price}  (${money(b.lifetime.profitPerCustomer)} per potential customer over ${b.lifetime.horizon ?? horizon ?? 12} months; LTV ${money(b.lifetime.ltv)} per buyer)`);
    if (b.lifetime.profitPerCustomer <= 0) console.log('⚠ No price in this range makes money over the horizon with this churn and CAC.');
  }
  const bestPoint = hasCost && !noProfit ? res.best.profit : res.best.revenue;
  if (hasNet) {
    const anyCovers = res.points.some(p => p.breaksEven);
    if (!anyCovers) console.log(`⚠ No price in this range covers the fixed cost with ${int(marketSize)} potential customers.`);
    else console.log(`At $${bestPoint.price}: ${int(bestPoint.expectedBuyers)} expected buyers of ${int(marketSize)} → net profit ${money(bestPoint.expectedNetProfit)} (covers the fixed cost in ${Math.round(bestPoint.probBreakEven * 100)}% of simulated cohorts).`);
  } else if (fixedCost !== undefined) {
    console.log(`Break-even at $${bestPoint.price}: ${bestPoint.breakEvenUnits === null ? 'never' : int(bestPoint.breakEvenUnits) + ' units'}. Add --market-size to compare with expected buyers.`);
  }
  if (runs > 1) {
    const g = bestPoint.range[metric];
    console.log(`Spread at $${bestPoint.price} (${metric === 'expectedProfit' ? 'profit' : 'revenue'} per potential customer): ${band(g, money)}`);
    console.log(`  ↳ varies across ${runs} simulated cohorts of ${numAgents} agents; it does not include uncertainty in your WTP assumption.`);
  }
  if (bestPoint.segments) {
    console.log(`By segment at $${bestPoint.price}:`);
    bestPoint.segments.forEach(g => console.log(`  ${String(g.name).padEnd(18)} ${g.pmfScore.toFixed(1)}% buy`));
  }
  endNotes.forEach(n => console.log(n));
  console.log(`(Base seed ${seed === undefined ? 1 : seed}: the sweep is reproducible)`);
};
