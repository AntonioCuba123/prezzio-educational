// Turns the parsed command line into one validated context: every option as a typed value, plus the helpers that print notes.
// Invalid input stops here with a clear message (fail), before any command runs.
const fs = require('fs');
const { summarizeWtp } = require('../simulation');
const { parseWtpCsv, parseGaborGranger, parseVanWestendorp } = require('../data');
const style = require('../style');
const { fail, money, int, num, pct } = require('./util');

function buildContext({ positional, opts, segments }) {
  let features;
  if (opts.features !== undefined) {
    features = opts.features.split(',').map(f => f.trim()).filter(Boolean);
    if (features.length === 0) fail('--features needs at least one feature');
  }
  let wtpRange;
  if (opts.wtp !== undefined) {
    wtpRange = opts.wtp.split(',').map(Number);
    if (wtpRange.length !== 2 || !wtpRange.every(Number.isFinite) || wtpRange[0] < 0 || wtpRange[0] >= wtpRange[1]) {
      fail('--wtp must be MIN,MAX with 0 <= MIN < MAX (e.g. --wtp 100,300)');
    }
  }
  const unitCost = opts.cost !== undefined ? num(opts.cost, '--cost', { exclusive: false }) : undefined;
  const fixedCost = opts['fixed-cost'] !== undefined ? num(opts['fixed-cost'], '--fixed-cost', { exclusive: false }) : undefined;
  const switchingCost = opts['switching-cost'] !== undefined ? num(opts['switching-cost'], '--switching-cost', { exclusive: false }) : undefined;
  const incumbentShare = opts['incumbent-share'] !== undefined ? num(opts['incumbent-share'], '--incumbent-share', { exclusive: false }) : undefined;
  const incumbentPrice = opts['incumbent-price'] !== undefined ? num(opts['incumbent-price'], '--incumbent-price', { exclusive: false }) : undefined;
  let featureWeights;
  if (opts['feature-weights'] !== undefined) {
    featureWeights = {};
    for (const pair of String(opts['feature-weights']).split(',').map(x => x.trim()).filter(Boolean)) {
      const i = pair.lastIndexOf('=');
      const w = i === -1 ? NaN : Number(pair.slice(i + 1));
      if (i < 1 || !Number.isFinite(w)) fail(`--feature-weights: "${pair}" is not NAME=WEIGHT (e.g. "Feature A=3,Feature B=1")`);
      featureWeights[pair.slice(0, i).trim()] = w;
    }
    if (Object.keys(featureWeights).length === 0) fail('--feature-weights needs at least one NAME=WEIGHT');
  }
  let mustHave;
  if (opts['must-have'] !== undefined) {
    mustHave = String(opts['must-have']).split(',').map(x => x.trim()).filter(Boolean);
    if (mustHave.length === 0) fail('--must-have needs at least one feature');
  }
  const tolerancePct = opts['tolerance-pct'] !== undefined ? num(opts['tolerance-pct'], '--tolerance-pct') : undefined;
  const coverageScalesWtp = opts['wtp-by-coverage'] ? true : undefined;
  if (coverageScalesWtp && !features) fail('--wtp-by-coverage needs --features: without declared features there is no coverage to scale by');
  if ((featureWeights || mustHave) && !features) fail('--feature-weights and --must-have need --features: without declared features they are not evaluated');
  const churn = opts.churn !== undefined ? num(opts.churn, '--churn', { exclusive: false }) : undefined;
  if (churn !== undefined && churn > 1) fail('--churn must be between 0 and 1 (monthly share of customers lost, e.g. 0.05 for 5%)');
  const horizon = opts.horizon !== undefined ? num(opts.horizon, '--horizon', { integer: true }) : undefined;
  if (horizon !== undefined && horizon > 600) fail('--horizon must be at most 600 months');
  const discount = opts.discount !== undefined ? num(opts.discount, '--discount', { exclusive: false }) : undefined;
  const cac = opts.cac !== undefined ? num(opts.cac, '--cac', { exclusive: false }) : undefined;
  if (churn === undefined && (horizon !== undefined || discount !== undefined || cac !== undefined)) fail('--horizon, --discount and --cac need --churn: the lifetime model starts from the monthly churn rate');
  const marketOpts = { switchingCost, incumbentShare, incumbentPrice, featureWeights, mustHave, tolerancePct, coverageScalesWtp, churn, horizon, discount, cac };
  const hasSwitching = switchingCost !== undefined || incumbentShare !== undefined || incumbentPrice !== undefined;
  const MAX_AGENTS = 1000000;
  const numAgents = opts.agents !== undefined ? num(opts.agents, '--agents', { integer: true }) : 30;
  if (numAgents > MAX_AGENTS) fail(`--agents must be at most ${MAX_AGENTS}`);
  const marketSize = opts['market-size'] !== undefined ? num(opts['market-size'], '--market-size', { integer: true }) : undefined;
  const hasNet = marketSize !== undefined && (unitCost !== undefined || fixedCost !== undefined);
  const lifeLines = lt => {
    const lines = [`Lifetime (churn ${Math.round(lt.churn * 1000) / 10}% a month, ${lt.horizon} months${lt.discount ? `, discount ${Math.round(lt.discount * 1000) / 10}% a month` : ''}): ${money(lt.ltv)} per buyer, ${lt.expectedMonths} months on average`];
    if (lt.cac !== undefined) lines.push(`  CAC ${money(lt.cac)}: ` + (lt.ltvToCac === null ? 'free acquisition' : `LTV/CAC ${lt.ltvToCac.toFixed(1)}`) + (lt.paybackMonths === null ? ', never pays back within the horizon' : lt.paybackMonths === 0 ? '' : `, pays back in ${lt.paybackMonths} month${lt.paybackMonths === 1 ? '' : 's'}`) + (lt.ltvToCac !== null && lt.ltvToCac < 1 ? '  ⚠ each buyer costs more than they return' : ''));
    return lines;
  };
  // Observed WTP data (calibration)
  const SURVEY_TYPES = { 'gabor-granger': 'gabor-granger', gg: 'gabor-granger', 'van-westendorp': 'van-westendorp', vw: 'van-westendorp' };
  const surveyType = opts.survey === undefined ? undefined : SURVEY_TYPES[String(opts.survey).toLowerCase()];
  if (opts.survey !== undefined && !surveyType) fail('--survey must be gabor-granger or van-westendorp');
  let wtpSamples;
  let wtpInfo;
  let surveyResult;
  if (opts['wtp-file'] !== undefined) {
    if (wtpRange) fail('Use either --wtp (assumed range) or --wtp-file (observed data), not both');
    let text;
    try {
      text = fs.readFileSync(opts['wtp-file'], 'utf8');
    } catch (e) {
      fail(`Cannot read ${opts['wtp-file']}: ${e.message}`);
    }
    try {
      if (surveyType) {
        if (opts['wtp-col'] !== undefined) fail('--wtp-col does not apply to --survey: the columns are the survey questions');
        surveyResult = surveyType === 'gabor-granger' ? parseGaborGranger(text) : parseVanWestendorp(text);
        wtpSamples = surveyResult.values;
        wtpInfo = { ...summarizeWtp(wtpSamples), skipped: surveyResult.skipped, inconsistent: surveyResult.inconsistent, survey: surveyType };
        if (surveyType === 'van-westendorp') wtpInfo.priceRange = surveyResult.range;
      } else {
        const parsed = parseWtpCsv(text, { column: opts['wtp-col'] });
        wtpSamples = parsed.values;
        wtpInfo = { ...summarizeWtp(wtpSamples), skipped: parsed.skipped, column: parsed.column };
      }
    } catch (e) {
      fail(`${opts['wtp-file']}: ${e.message}`);
    }
  } else if (opts['wtp-col'] !== undefined || opts.smooth || opts.survey !== undefined) {
    fail('--wtp-col, --smooth and --survey require --wtp-file');
  }
  const wtpSmoothing = Boolean(opts.smooth);

  function printWtpInfo() {
    if (!wtpInfo) return;
    const what = wtpInfo.survey ? `${wtpInfo.survey === 'gabor-granger' ? 'Gabor-Granger' : 'Van Westendorp'} survey` : `column "${wtpInfo.column}"`;
    note(`WTP data: ${opts['wtp-file']} · ${what} · n=${wtpInfo.n} · median ${money(wtpInfo.median)} · 10th–90th percentile ${money(wtpInfo.p10)}–${money(wtpInfo.p90)}` + (wtpSmoothing ? ' · smoothed' : ''));
    if (wtpInfo.skipped) note(`ℹ ${wtpInfo.skipped} row(s) skipped (${wtpInfo.survey ? 'incomplete or unreadable answers' : 'not a positive number'}).`);
    if (wtpInfo.inconsistent) note(`ℹ ${wtpInfo.inconsistent} respondent(s) ${wtpInfo.survey === 'van-westendorp' ? 'excluded: answers not in order (too cheap <= cheap <= expensive <= too expensive)' : 'answered no to a price and yes to a higher one (counted at their highest yes)'}.`);
    if (wtpInfo.n < 20) note(`⚠ Only ${wtpInfo.n} responses: the demand curve will be coarse. Collect more data or try --smooth.`);
  }

  let seed;
  if (opts.seed !== undefined) {
    seed = Number(opts.seed);
    if (!Number.isInteger(seed)) fail('--seed must be an integer');
  }
  const format = opts.format === undefined ? 'table' : opts.format;
  if (format !== 'table') style.setPlain(true); // json and csv are for machines: never color
  if (!['table', 'json', 'csv'].includes(format)) fail('--format must be table, json or csv');
  const machine = format !== 'table';
  // In json/csv modes stdout carries only data; notes and warnings go to stderr
  const note = msg => (machine ? console.error(msg) : console.log(msg));
  const csvCell = v => (v === undefined ? '' : /[",\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : String(v));
  let wtpDistribution = opts.distribution;
  if (wtpDistribution === undefined && segments !== undefined) wtpDistribution = 'segmented';
  if (wtpDistribution !== undefined && !['uniform', 'lognormal', 'segmented'].includes(wtpDistribution)) fail('--distribution must be uniform, lognormal or segmented');
  if (wtpDistribution === 'segmented' && segments === undefined) fail('--distribution segmented needs a "segments" array in --config');
  if (wtpDistribution === 'segmented' && wtpRange) fail('--wtp cannot be combined with segments: give each segment its own wtpRange in the config');
  if (segments !== undefined && wtpDistribution !== 'segmented') fail('"segments" in the config needs --distribution segmented (or omit --distribution)');
  const persona = wtpRange ? { wtpRange } : {};
  const switchingLine = price => {
    const share = incumbentShare ?? 1, cost = switchingCost ?? 0, saves = incumbentPrice ?? 0;
    const eff = Math.max(0, price + cost - saves);
    return `Alternative: ${Math.round(share * 100)}% of customers use one today; switching costs ${money(cost)}` + (saves ? ` and they stop paying ${money(saves)}` : '') + ` → they face an effective price of ${money(eff)} (the rest face ${money(price)})`;
  };
  const switchingNote = () => {
    const share = incumbentShare ?? 1, cost = switchingCost ?? 0, saves = incumbentPrice ?? 0, net = cost - saves;
    return `Alternative: ${Math.round(share * 100)}% of customers use one today; switching costs ${money(cost)}` + (saves ? ` and they stop paying ${money(saves)}` : '') + ` → they face the price ${net >= 0 ? 'plus' : 'minus'} ${money(Math.abs(net))}`;
  };
  const wtpLabel = () => {
    if (wtpInfo) return 'observed WTP';
    if (wtpDistribution === 'segmented') return `segmented WTP (${segments.length} segments)`;
    const w = wtpRange || [30, 80];
    return wtpDistribution === 'lognormal' ? `lognormal WTP P5–P95 $${w[0]}–$${w[1]}` : `WTP $${w[0]}–$${w[1]}`;
  };
  const segmentLine = g => `  ${String(g.name).padEnd(18)} ${(Math.round(g.share * 1000) / 10 + '%').padStart(6)} of market · ${g.pmfScore.toFixed(1)}% buy`;

  const breakEvenLine = (units, margin) => units === null
    ? 'Break-even: never (the price does not cover the unit cost)'
    : `Break-even: ${int(units)} units (unit margin ${money(margin)}, fixed cost ${money(fixedCost)})`;

  return {
    features,
    wtpRange,
    unitCost,
    fixedCost,
    switchingCost,
    incumbentShare,
    incumbentPrice,
    featureWeights,
    mustHave,
    tolerancePct,
    coverageScalesWtp,
    churn,
    horizon,
    discount,
    cac,
    marketOpts,
    hasSwitching,
    MAX_AGENTS,
    numAgents,
    marketSize,
    hasNet,
    lifeLines,
    SURVEY_TYPES,
    surveyType,
    wtpSamples,
    wtpInfo,
    surveyResult,
    wtpSmoothing,
    printWtpInfo,
    seed,
    format,
    machine,
    note,
    csvCell,
    wtpDistribution,
    persona,
    switchingLine,
    switchingNote,
    wtpLabel,
    segmentLine,
    breakEvenLine,
    positional,
    opts,
    segments
  };
}

module.exports = { buildContext };
