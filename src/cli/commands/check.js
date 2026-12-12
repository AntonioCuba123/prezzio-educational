// abs check: does the simulation agree with what really happened?
const { checkObserved } = require('../../simulation');
const { fail, num } = require('../util');

module.exports = function check(ctx, printers) {
  const { features, marketOpts, wtpSamples, wtpSmoothing, seed, wtpDistribution, persona, positional, opts, segments } = ctx;
  const { printCheck } = printers;
  if (positional.length !== 2) fail('check needs <price>, --buyers N and --total M (e.g. abs check 49 --buyers 31 --total 200)');
  const checkPrice = num(positional[1], '<price>');
  if (opts.buyers === undefined || opts.total === undefined) fail('check needs --buyers N (people who bought) and --total M (people who were offered the price)');
  if (opts.agents !== undefined) fail('--agents does not apply to check: the simulated cohorts have the same size as --total');
  const total = num(opts.total, '--total', { integer: true });
  const buyers = num(opts.buyers, '--buyers', { integer: true, min: 0 });
  const runs = opts.runs !== undefined ? num(opts.runs, '--runs', { integer: true }) : undefined;
  let chk;
  try {
    chk = checkObserved({ price: checkPrice, buyers, total, runs, seed, persona, featuresOffered: features, wtpSamples, wtpSmoothing, wtpDistribution, segments, ...marketOpts });
  } catch (e) {
    fail(e.message);
  }
  printCheck(chk);
};
