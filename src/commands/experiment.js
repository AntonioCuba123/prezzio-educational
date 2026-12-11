// abs experiment: how long does it take to find the price by testing it?
const { runPriceExperiment } = require('../../simulation');
const { fail, num } = require('../util');

module.exports = function experiment(ctx, printers) {
  const { features, unitCost, marketOpts, wtpSamples, wtpSmoothing, seed, wtpDistribution, persona, positional, opts, segments } = ctx;
  const { printExperiment } = printers;
  if (positional.length !== 3) fail('experiment needs <min> and <max> (e.g. abs experiment 30 80 --visitors 2000)');
  const lo = num(positional[1], '<min>'), hi = num(positional[2], '<max>');
  if (hi <= lo) fail('<max> must be greater than <min>');
  const st = opts.step !== undefined ? num(opts.step, '--step') : (hi - lo) / 5;
  const count = Math.floor((hi - lo) / st + 1e-9) + 1;
  if (count < 2 || count > 50) fail(`experiment needs between 2 and 50 candidate prices (got ${count}): adjust --step`);
  const prices = Array.from({ length: count }, (_, i) => Number((lo + i * st).toFixed(6)));
  const visitors = opts.visitors !== undefined ? num(opts.visitors, '--visitors', { integer: true }) : undefined;
  const runs = opts.runs !== undefined ? num(opts.runs, '--runs', { integer: true }) : undefined;
  const strategies = opts.strategies !== undefined ? String(opts.strategies).split(',').map(x => x.trim()).filter(Boolean) : undefined;
  const epsilon = opts.epsilon !== undefined ? num(opts.epsilon, '--epsilon', { exclusive: false }) : undefined;
  const testShare = opts['test-share'] !== undefined ? num(opts['test-share'], '--test-share') : undefined;
  let exp;
  try {
    exp = runPriceExperiment({ prices, visitors, runs, strategies, epsilon, testShare, unitCost, seed, persona, featuresOffered: features, wtpSamples, wtpSmoothing, wtpDistribution, segments, ...marketOpts });
  } catch (e) {
    fail(e.message);
  }
  printExperiment(exp);
};
