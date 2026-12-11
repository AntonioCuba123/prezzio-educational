// Human-readable output of each command (tables and notes). Machine formats (json/csv) are produced by the commands themselves.
const { money, int, pct } = require('./util');

module.exports = function printers(ctx) {
  const { features, unitCost, wtpInfo, format, csvCell, wtpLabel } = ctx;
  function printSensitivity(sens, { minPrice, maxPrice, runs }) {
    const isProfit = sens.metric === 'expectedProfit';
    const what = isProfit ? 'profit' : 'revenue';
    const rows = sens.table;
    const worstPrice = sens.robust.maximin.price, regretPrice = sens.robust.minRegret.price;
    const notes = [];
    if (sens.optimaRange.min === sens.prices[0] || sens.optimaRange.max === sens.prices[sens.prices.length - 1]) {
      notes.push('⚠ An optimum is at an end of the evaluated range: widen it to confirm there is no better price outside.');
    }
    if (format === 'json') {
      console.log(JSON.stringify({ ...sens, notes }, null, 2));
      notes.forEach(n => console.error(n));
      return;
    }
    if (format === 'csv') {
      const cols = ['price'].concat(sens.scenarios.map(sc => `${what}_${sc.name}`), ['worst_case', 'max_regret', 'best_worst_case', 'least_regret']);
      console.log(cols.map(csvCell).join(','));
      for (const r of rows) console.log([r.price].concat(r.values, [r.worst, r.maxRegret, r.price === worstPrice, r.price === regretPrice]).map(csvCell).join(','));
      notes.forEach(n => console.error(n));
      return;
    }
    console.log(`Price sensitivity $${minPrice}–$${maxPrice} · ${sens.prices.length} prices · ${runs} runs × ${sens.numAgents} agents · ${sens.scenarios.length} WTP scenarios` +
      (unitCost !== undefined ? ` · cost ${money(unitCost)}` : ''));
    console.log('');
    if (sens.scenarios.length <= 6) {
      const W = Math.max(10, ...sens.scenarios.map(sc => sc.name.length)) + 2;
      console.log('   Price ' + sens.scenarios.map(sc => sc.name.padStart(W)).join('') + '     Worst  Max regret');
      for (const r of rows) {
        const mark = [r.price === worstPrice ? '◀ best worst case' : '', r.price === regretPrice ? '◀ least regret' : ''].filter(Boolean).join('  ');
        console.log(`  ${('$' + r.price).padStart(6)} ` + r.values.map(v => money(v).padStart(W)).join('') + `${money(r.worst).padStart(10)}${money(r.maxRegret).padStart(12)}  ${mark}`.trimEnd());
      }
      console.log('');
    }
    console.log(`Best ${what} price in each scenario (per potential customer):`);
    const nameW = Math.max(...sens.scenarios.map(x => x.name.length));
    for (const sc of sens.scenarios) {
      console.log(`  ${sc.name.padEnd(nameW)}  $${sc.bestPrice}  (${money(sc.bestValue)})` +
        (sc.plateau.min !== null && sc.plateau.min !== sc.plateau.max ? ` · near-optimal $${sc.plateau.min}–$${sc.plateau.max}` : ''));
    }
    console.log('');
    console.log('Price that holds up if your WTP assumption is wrong:');
    console.log(`  Best worst case: $${worstPrice} (${what} is at least ${money(sens.robust.maximin.worst)} in every scenario)`);
    console.log(`  Least regret:    $${regretPrice} (never more than ${money(sens.robust.minRegret.maxRegret)} below the best price of any scenario)`);
    const spread = sens.optimaRange;
    console.log(spread.min === spread.max
      ? `The best price is $${spread.min} in every scenario: your WTP range does not change the answer.`
      : `The best price moves from $${spread.min} to $${spread.max} depending on the WTP range: the assumption matters, so check it against real customers.`);
    notes.forEach(n => console.log(n));
  }

  function printImpact(r) {
    const notes = ['Each feature is changed alone, on the same simulated customers; the effects of several changes do not simply add up.'];
    if (r.features.every(f => !f.significant)) notes.push('No feature stands out from the noise: raise --runs or --agents, or the features do not matter to these customers.');
    if (format === 'json') {
      console.log(JSON.stringify({ ...r, wtp: wtpInfo, notes }, null, 2));
      notes.forEach(n => console.error(n));
      return;
    }
    if (format === 'csv') {
      console.log(['feature', 'action', 'pmf_score', 'delta_pts', 'delta_lo', 'delta_hi', 'significant', 'revenue_delta'].join(','));
      for (const f of r.features) console.log([f.feature, f.action, f.pmfScore, f.delta, f.low, f.high, f.significant, f.revenueDelta].map(csvCell).join(','));
      notes.forEach(n => console.error(n));
      return;
    }
    const sg = (x, d = 1) => (x > 0 ? '+' : x < 0 ? '-' : '') + Math.abs(x).toFixed(d);
    console.log(`Feature impact at $${r.price} (${r.runs} runs of ${int(r.numAgents)} agents on the same customers)`);
    console.log(`Baseline: ${r.baseline.featuresOffered.length ? r.baseline.featuresOffered.join(', ') : 'no features'} → PMF ${pct(r.baseline.pmfScore)}`);
    const w = Math.max(7, ...r.features.map(f => f.feature.length));
    console.log(`  ${'Feature'.padEnd(w)}  ${'Change'.padEnd(6)}  ${'Buyers (pts)'.padStart(12)}  ${'95% interval'.padEnd(17)}  Revenue/customer`);
    for (const f of r.features) {
      console.log(`  ${f.feature.padEnd(w)}  ${(f.action === 'add' ? 'add' : 'remove').padEnd(6)}  ${sg(f.delta).padStart(12)}  ${`${sg(f.low)} to ${sg(f.high)}`.padEnd(17)}  ${(f.revenueDelta < 0 ? '-' : f.revenueDelta > 0 ? '+' : '') + money(Math.abs(f.revenueDelta))}${f.significant ? '' : '  ≈ 0'}`);
    }
    const best = r.features.find(f => f.action === 'add' && f.significant && f.delta > 0);
    if (best) console.log(`Biggest gain: add ${best.feature} (${sg(best.delta)} points of buyers, PMF ${pct(best.pmfScore)}).`);
    else console.log('No missing feature adds buyers with confidence.');
    notes.forEach(n => console.log(n));
  }

  function printLearn(r) {
    const notes = [];
    const sc = r.posterior.scale;
    if (r.observations.length === 1) notes.push('With a single price the shape of the WTP distribution cannot be tested: add results at other prices.');
    if (r.edge) notes.push('⚠ The data push the WTP scale to the edge of what is explored (x0.1 to x10): your assumption is far from what happened. Revisit --wtp.');
    const bad = r.fit.filter(f => f.misfit);
    if (bad.length) notes.push(`⚠ The shape of the assumed WTP distribution does not fit ${bad.map(f => '$' + f.price).join(', ')}: a single scale cannot fix it. Revisit --wtp / --distribution, or the observations.`);
    if (r.observations.reduce((a, o) => a + o.total, 0) < 100) notes.push('⚠ Fewer than 100 people in total: the posterior is mostly your prior.');
    if (format === 'json') { console.log(JSON.stringify({ ...r, wtp: wtpInfo, notes }, null, 2)); notes.forEach(n => console.error(n)); return; }
    if (format === 'csv') {
      if (r.predictions) {
        console.log(['price', 'pmf_mean', 'pmf_low', 'pmf_high', `${r.metric}_mean`, `${r.metric}_low`, `${r.metric}_high`, 'prob_best'].join(','));
        for (const p of r.predictions) console.log([p.price, p.pmfScore.mean, p.pmfScore.low, p.pmfScore.high, p.expected.mean, p.expected.low, p.expected.high, p.probBest].map(csvCell).join(','));
      } else {
        console.log(['price', 'buyers', 'total', 'observed', 'predicted_mean', 'predicted_low', 'predicted_high', 'p_value', 'misfit'].join(','));
        for (const f of r.fit) console.log([f.price, f.buyers, f.total, f.observed, f.predicted.mean, f.predicted.low, f.predicted.high, f.pValue, f.misfit].map(csvCell).join(','));
      }
      notes.forEach(n => console.error(n));
      return;
    }
    const x = v => '×' + (v >= 10 ? v.toFixed(1) : v.toFixed(2));
    console.log(`Learning the WTP scale from ${r.observations.length} observation${r.observations.length === 1 ? '' : 's'}: ${r.observations.map(o => `$${o.price}: ${o.buyers}/${o.total}`).join(' · ')}`);
    console.log(`Prior:     WTP ${x(1)} (95% range ${x(r.prior.scaleLow)}–${x(r.prior.scaleHigh)}; --prior-sd ${r.prior.logSd})`);
    console.log(`Posterior: WTP ${x(sc.median)} (95% credible interval ${x(sc.low)}–${x(sc.high)})`);
    const wr = r.posterior.wtpRange;
    if (wr) console.log(`  your WTP range $${wr.assumed[0]}–$${wr.assumed[1]} becomes about $${wr.median[0]}–$${wr.median[1]} (95%: $${wr.low[0]}–$${wr.low[1]} to $${wr.high[0]}–$${wr.high[1]})`);
    console.log('Fit (what the model, after learning, says about each real result):');
    for (const f of r.fit) console.log(`  $${f.price}: observed ${pct(f.observed)} · model ${pct(f.predicted.mean)} (95% ${pct(f.predicted.low)}–${pct(f.predicted.high)})  ${f.misfit ? '✘ does not fit' : '✔ consistent'}`);
    if (r.predictions) {
      const unit = r.metric;
      console.log(`Prediction (${unit} per potential customer, 95% credible interval):`);
      console.log(`  ${'Price'.padStart(8)}  ${'Buyers'.padStart(7)}  ${'95% interval'.padEnd(13)}  ${(unit[0].toUpperCase() + unit.slice(1)).padStart(9)}  ${'95% interval'.padEnd(21)}  P(best)`);
      for (const p of r.predictions) {
        console.log(`  ${money(p.price).padStart(8)}  ${pct(p.pmfScore.mean).padStart(7)}  ${(p.pmfScore.low.toFixed(0) + '–' + p.pmfScore.high.toFixed(0) + '%').padEnd(13)}  ${money(p.expected.mean).padStart(9)}  ${(money(p.expected.low) + ' – ' + money(p.expected.high)).padEnd(21)}  ${(Math.round(p.probBest * 100) + '%').padStart(5)}${p.price === r.best.price ? ' ◀' : ''}`);
      }
      console.log(`Best tested price by expected ${unit}: ${money(r.best.price)} (it is the best one in ${Math.round(r.best.probBest * 100)}% of the posterior). Only the tested prices are known.`);
    } else {
      console.log('Add a price range to predict other prices: abs learn MIN MAX --observed "..."');
    }
    notes.forEach(n => console.log(n));
    console.log('This learns one number (how far WTP is from your assumption) and keeps the rest of your market as written.');
  }

  function printExperiment(r) {
    const notes = ['This measures how costly and slow it is to find the price by testing, in the market you assumed: the real market may be easier or harder.'];
    const nearPrices = r.truth.prices.filter(p => p.nearBest).map(p => '$' + p.price);
    if (r.strategies.every(x => x.found < 0.9)) notes.push('⚠ No strategy finds a near-best price with 90% confidence in this many visitors: the best prices are too close to tell apart, or you need more visitors.');
    if (format === 'json') { console.log(JSON.stringify({ ...r, wtp: wtpInfo, notes }, null, 2)); notes.forEach(n => console.error(n)); return; }
    if (format === 'csv') {
      console.log(['strategy', 'value_per_visitor', 'pct_of_best', 'lost_per_visitor', 'share_at_near_best', 'found_by_the_end', 'visitors_for_90'].join(','));
      for (const x of r.strategies) console.log([x.name, x.value, x.pctOfBest, x.lostPerVisitor, x.shareAtNearBest, x.found, x.visitorsFor90 ?? ''].map(csvCell).join(','));
      notes.forEach(n => console.error(n));
      return;
    }
    const P = x => Math.round(x * 100) + '%';
    console.log(`Price experiment: ${int(r.visitors)} visitors see one price each, ${r.prices.length} candidate prices (${money(Math.min(...r.prices))}–${money(Math.max(...r.prices))}), ${r.runs} simulated experiments`);
    console.log(`Truth (${int(r.trueAgents)} simulated customers): best price $${r.truth.best.price} → ${money(r.truth.best.value)} ${r.metric} per visitor. Within 2% of the best: ${nearPrices.join(', ')}.`);
    console.log('  ' + r.truth.prices.map(p => `$${p.price}: ${money(p.value)}${p.price === r.truth.best.price ? ' ◀' : ''}`).join(' · '));
    const w = Math.max(8, ...r.strategies.map(x => x.name.length));
    console.log(`  ${'Strategy'.padEnd(w)}  ${('Value/visitor').padStart(13)}  ${'Of the best'.padStart(11)}  ${'Lost/visitor'.padStart(12)}  ${'At a near-best price'.padStart(20)}  Found it by the end`);
    for (const x of r.strategies) {
      console.log(`  ${x.name.padEnd(w)}  ${money(x.value).padStart(13)}  ${(x.pctOfBest.toFixed(1) + '%').padStart(11)}  ${money(x.lostPerVisitor).padStart(12)}  ${P(x.shareAtNearBest).padStart(20)}  ${P(x.found)}`);
    }
    const cps = r.checkpoints.length > 9 ? r.checkpoints.filter((_, i) => i % Math.ceil(r.checkpoints.length / 9) === 0 || i === r.checkpoints.length - 1) : r.checkpoints;
    console.log('Chance of recommending a near-best price after N visitors:');
    console.log(`  ${'visitors'.padEnd(w)}  ` + cps.map(c => int(c).padStart(6)).join(''));
    for (const x of r.strategies) console.log(`  ${x.name.padEnd(w)}  ` + cps.map(c => P(x.curve.find(k => k.visitors === c).found).padStart(6)).join(''));
    console.log('Visitors needed for 90% confidence: ' + r.strategies.map(x => `${x.name} ${x.visitorsFor90 === null ? 'not reached' : int(x.visitorsFor90)}`).join(' · '));
    const top = [...r.strategies].sort((a, b) => b.value - a.value)[0];
    console.log(`Cost of experimenting: ${top.name} loses ${money(top.lostPerVisitor)} per visitor (${(100 - top.pctOfBest).toFixed(1)}%) against always charging the best price.`);
    notes.forEach(n => console.log(n));
  }

  function printCheck(c) {
    const { simulated: sim, observed: obs, calibration: cal } = c;
    const { rates, ...simOut } = sim;
    const notes = [];
    if (obs.total < 30) notes.push('⚠ With fewer than 30 people the observed rate is very uncertain: treat the verdict as a hint.');
    if (format === 'json') {
      console.log(JSON.stringify({ ...c, simulated: simOut, wtp: wtpInfo, notes }, null, 2));
      notes.forEach(n => console.error(n));
      return;
    }
    if (format === 'csv') {
      const cols = ['price', 'buyers', 'total', 'observed_rate', 'observed_ci_lo', 'observed_ci_hi', 'sim_mean', 'sim_p10', 'sim_p50', 'sim_p90', 'percentile', 'p_value', 'verdict', 'direction', 'wtp_scale', 'wtp_scale_lo', 'wtp_scale_hi'];
      console.log(cols.join(','));
      console.log([c.price, obs.buyers, obs.total, obs.rate, obs.ci.lo, obs.ci.hi, sim.mean, sim.p10, sim.p50, sim.p90, c.percentile, c.pValue, c.verdict, c.direction ?? '', cal.scale ?? '', cal.scaleRange.lo, cal.scaleRange.hi].map(csvCell).join(','));
      notes.forEach(n => console.error(n));
      return;
    }
    const P = x => pct(x * 100);
    console.log(`Check at $${c.price}: ${obs.buyers} of ${obs.total} bought (${P(obs.rate)}, 95% interval ${P(obs.ci.lo)}–${P(obs.ci.hi)})`);
    console.log(`Simulated: ${P(sim.mean)} on average; ${sim.runs} cohorts of ${sim.numAgents} people range ${P(sim.p10)}–${P(sim.p90)} (P10–P90) · ${wtpLabel()}`);
    console.log('');
    if (c.verdict === 'consistent') {
      console.log(`✔ Consistent: your real conversion falls inside what the simulation produces (percentile ${c.percentile}).`);
      console.log('  This does not prove the model is right, only that your WTP assumption does not contradict what you saw.');
    } else {
      const word = c.direction === 'lower' ? 'below' : 'above';
      console.log(`${c.verdict === 'mismatch' ? '✘ Mismatch' : '≈ Borderline'}: your real conversion is ${word} almost every simulated cohort (percentile ${c.percentile}, p ${c.pValue < 0.01 ? '< 0.01' : '= ' + c.pValue.toFixed(2)}).`);
      if (cal.bound) {
        console.log(`  No WTP scale reproduces ${P(obs.rate)}: at ${obs.rate === 0 ? '0%' : '100%'} the data only gives a ${cal.bound === 'lower' ? 'ceiling' : 'floor'} (the interval edge needs ${cal.scaleRange.lo.toFixed(2)}–${cal.scaleRange.hi.toFixed(2)}× your WTP).`);
      } else {
        console.log(`  To reproduce it, the willingness to pay would have to be about ${cal.scale.toFixed(2)}× your assumption (plausible ${cal.scaleRange.lo.toFixed(2)}–${cal.scaleRange.hi.toFixed(2)}×).`);
        if (cal.wtpRange) console.log(`  For example --wtp ${cal.wtpRange[0]},${cal.wtpRange[1]} instead of ${cal.assumedWtpRange[0]},${cal.assumedWtpRange[1]}.`);
      }
      console.log('  It can also be the audience (not all were real prospects), trust or timing, or features.');
    }
    console.log('');
    console.log('What to verify with real people: the WTP range (how much they would pay) and who actually saw the offer.');
    notes.forEach(n => console.log(n));
  }

  function printSurvey(type, res) {
    const notes = [];
    if (res.skipped) notes.push(`ℹ ${res.skipped} row(s) skipped (incomplete or unreadable answers).`);
    if (res.inconsistent) notes.push(type === 'van-westendorp'
      ? `ℹ ${res.inconsistent} respondent(s) excluded: answers not in order (too cheap <= cheap <= expensive <= too expensive).`
      : `ℹ ${res.inconsistent} respondent(s) answered no to a price and yes to a higher one (counted at their highest yes).`);
    if (res.n < 30) notes.push(`⚠ Only ${res.n} respondents: treat the result as a hint (a survey of 100+ is much steadier).`);
    const P = v => (v === null ? 'not found' : money(v));

    if (type === 'van-westendorp') {
      const pts = res.points;
      if (format === 'json') { const { values, ...rest } = res; console.log(JSON.stringify({ ...rest, notes }, null, 2)); notes.forEach(n => console.error(n)); return; }
      if (format === 'csv') {
        console.log('respondents,pmc,opp,ipp,pme');
        console.log([res.n, pts.pmc, pts.opp, pts.ipp, pts.pme].map(csvCell).join(','));
        notes.forEach(n => console.error(n));
        return;
      }
      console.log(`Van Westendorp survey · ${res.n} respondents`);
      console.log('');
      console.log(`  Point of marginal cheapness (PMC):      ${P(pts.pmc)}   below this many see quality doubts`);
      console.log(`  Optimal price point (OPP):              ${P(pts.opp)}   fewest people reject the price`);
      console.log(`  Indifference price point (IPP):         ${P(pts.ipp)}   as many call it cheap as expensive`);
      console.log(`  Point of marginal expensiveness (PME):  ${P(pts.pme)}   above this it is too expensive for most`);
      console.log('');
      console.log(res.range.min !== null && res.range.max !== null
        ? `Range of acceptable prices: ${money(res.range.min)}–${money(res.range.max)}`
        : 'Range of acceptable prices: not found (the curves do not cross: check the answers)');
      console.log('This is where people object least, not what maximises profit: to see revenue and profit, simulate it:');
      console.log('  abs sweep MIN MAX --wtp-file FILE --survey van-westendorp --cost N');
      notes.forEach(n => console.log(n));
      return;
    }

    const hasCost = unitCost !== undefined;
    const rows = res.demand.map(d => ({ price: d.price, share: d.share, revenue: d.price * d.share, profit: hasCost ? (d.price - unitCost) * d.share : undefined }));
    const key = hasCost ? 'profit' : 'revenue';
    const best = rows.reduce((b, r) => (r[key] > b[key] ? r : b), rows[0]);
    if (format === 'json') { const { values, ...rest } = res; console.log(JSON.stringify({ ...rest, rows, best: { price: best.price, metric: key }, notes }, null, 2)); notes.forEach(n => console.error(n)); return; }
    if (format === 'csv') {
      console.log(['price', 'would_buy', 'revenue'].concat(hasCost ? ['profit'] : [], ['best']).join(','));
      for (const r of rows) console.log([r.price, r.share, r.revenue].concat(hasCost ? [r.profit] : [], [r.price === best.price]).map(csvCell).join(','));
      notes.forEach(n => console.error(n));
      return;
    }
    console.log(`Gabor-Granger survey · ${res.n} respondents · ${res.levels.length} price levels` + (hasCost ? ` · cost ${money(unitCost)}` : ''));
    console.log('');
    console.log('   Price  Would buy   Revenue' + (hasCost ? '    Profit' : ''));
    for (const r of rows) {
      console.log(`  ${money(r.price).padStart(6)}  ${pct(r.share * 100).padStart(8)}  ${money(r.revenue).padStart(8)}` + (hasCost ? money(r.profit).padStart(10) : '') + (r.price === best.price ? `   ◀ max ${key}` : ''));
    }
    console.log('');
    console.log(`Best tested price by ${key}: ${money(best.price)}. Only the tested prices are known; to try prices in between: abs sweep MIN MAX --wtp-file FILE --survey gabor-granger`);
    notes.forEach(n => console.log(n));
  }

  // Everything runs inside main() and returns normally (no process.exit) so stdout is flushed
  // even when piped; process.exit() could truncate large json/csv output.

  return { printSensitivity, printImpact, printLearn, printExperiment, printCheck, printSurvey };
};
