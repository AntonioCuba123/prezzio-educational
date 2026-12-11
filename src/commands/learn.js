// abs learn: Bayesian update of the WTP scale from real results
const { learnWtpScale } = require('../../simulation');
const { fail, num } = require('../util');

module.exports = function learn(ctx, printers) {
  const { features, unitCost, marketOpts, numAgents, wtpSamples, wtpSmoothing, seed, wtpDistribution, persona, positional, opts, segments } = ctx;
  const { printLearn } = printers;
  if (positional.length !== 1 && positional.length !== 3) fail('learn needs --observed and, to predict other prices, <min> <max> (e.g. abs learn 30 100 --observed "49:31/200")');
  if (opts.observed === undefined) fail('learn needs --observed "PRICE:BUYERS/TOTAL,..." (e.g. --observed "49:31/200,59:22/190")');
  const observations = String(opts.observed).split(',').map(x => x.trim()).filter(Boolean).map(item => {
    const m = /^(\d+(?:\.\d+)?):(\d+)\/(\d+)$/.exec(item);
    if (!m) fail(`--observed: "${item}" is not PRICE:BUYERS/TOTAL (e.g. "49:31/200")`);
    return { price: Number(m[1]), buyers: Number(m[2]), total: Number(m[3]) };
  });
  const priorSd = opts['prior-sd'] !== undefined ? num(opts['prior-sd'], '--prior-sd') : undefined;
  let predictPrices;
  if (positional.length === 3) {
    const lo = num(positional[1], '<min>'), hi = num(positional[2], '<max>');
    if (hi <= lo) fail('<max> must be greater than <min>');
    const st = opts.step !== undefined ? num(opts.step, '--step') : (hi - lo) / 10;
    const count = Math.floor((hi - lo) / st + 1e-9) + 1;
    if (count > 40) fail(`learn predicts at most 40 prices (got ${count}): increase --step`);
    predictPrices = Array.from({ length: count }, (_, i) => Number((lo + i * st).toFixed(6)));
  }
  if (opts.agents !== undefined && (numAgents < 500 || numAgents > 100000)) fail('--agents for learn is the number of simulated customers per evaluation: between 500 and 100000 (default 8000)');
  let res;
  try {
    res = learnWtpScale({ observations, priorSd, predictPrices, unitCost, seed, simAgents: opts.agents !== undefined ? numAgents : undefined, persona, featuresOffered: features, wtpSamples, wtpSmoothing, wtpDistribution, segments, ...marketOpts });
  } catch (e) {
    fail(e.message);
  }
  printLearn(res);
};
