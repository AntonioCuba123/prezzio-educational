// One line on stderr (stdout and json/csv data stay untouched): what to verify with real people.
module.exports = function verifyTip(ctx) {
  const { wtpRange, wtpInfo, wtpDistribution, positional, opts, segments } = ctx;
  if (positional[0] === 'check' || positional[0] === 'survey' || positional[0] === 'learn' || positional[0] === 'practice' || process.env.ABS_NO_TIPS) return;
  if (wtpInfo) {
    console.error('Tip: this market comes from survey answers; after a real run, `abs check <price> --buyers N --total M` tells you whether people behaved like the survey said.');
  } else if (!wtpRange && !segments && !wtpDistribution && !opts['wtp-grid']) {
    console.error('Tip: the WTP range is the built-in default ($30–$80), not your market. Set --wtp MIN,MAX or --wtp-file before trusting the numbers, then verify with real customers.');
  } else {
    console.error('Tip: the result depends mostly on the WTP you assumed. Test other ranges with `abs sweep MIN MAX --wtp-grid "a,b;c,d"` and verify with real customers (`abs check`).');
  }
};
