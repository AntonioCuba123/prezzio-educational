// abs impact: which feature moves the most buyers?
const { featureImpact } = require('../../simulation');
const { fail, num } = require('../util');

module.exports = function impact(ctx, printers) {
  const { features, marketOpts, numAgents, wtpSamples, wtpSmoothing, seed, wtpDistribution, persona, positional, opts, segments } = ctx;
  const { printImpact } = printers;
  if (positional.length !== 2) fail('impact needs <price> (e.g. abs impact 40 --features "Feature A,Feature B")');
  const impactPrice = num(positional[1], '<price>');
  if (!features) fail('impact needs --features: the features you offer today (it ranks what adding or removing each would do)');
  const runs = opts.runs !== undefined ? num(opts.runs, '--runs', { integer: true }) : undefined;
  let imp;
  try {
    imp = featureImpact({ price: impactPrice, runs, numAgents: opts.agents !== undefined ? numAgents : undefined, seed, persona, featuresOffered: features, wtpSamples, wtpSmoothing, wtpDistribution, segments, ...marketOpts });
  } catch (e) {
    fail(e.message);
  }
  printImpact(imp);
};
