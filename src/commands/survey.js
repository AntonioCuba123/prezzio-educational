// abs survey <type> <file>: read a pricing survey on its own
const fs = require('fs');
const { parseGaborGranger, parseVanWestendorp } = require('../../data');
const { fail } = require('../util');

module.exports = function survey(ctx, printers) {
  const { SURVEY_TYPES, positional } = ctx;
  const { printSurvey } = printers;
  if (positional.length !== 3) fail('survey needs a type and a file (e.g. abs survey van-westendorp answers.csv)');
  const type = SURVEY_TYPES[positional[1].toLowerCase()];
  if (!type) fail('survey type must be gabor-granger or van-westendorp');
  let res;
  try {
    const text = fs.readFileSync(positional[2], 'utf8');
    res = type === 'gabor-granger' ? parseGaborGranger(text) : parseVanWestendorp(text);
  } catch (e) {
    fail(`${positional[2]}: ${e.message}`);
  }
  printSurvey(type, res);
};
