// Entry point of the `abs` command line: parse, validate, dispatch to a command.
const { parseCommandLine } = require('./args');
const { buildContext } = require('./context');
const { fail } = require('./util');
const buildPrinters = require('./print');
const verifyTip = require('./tips');

const COMMANDS = {
  survey: require('./commands/survey'),
  check: require('./commands/check'),
  impact: require('./commands/impact'),
  experiment: require('./commands/experiment'),
  learn: require('./commands/learn'),
  sweep: require('./commands/sweep'),
  practice: require('./commands/practice')
};

function run() {
  const { positional, opts, segments } = parseCommandLine();
  const ctx = buildContext({ positional, opts, segments });
  const printers = buildPrinters(ctx);
  try {
    const name = ctx.positional[0];
    const command = Object.prototype.hasOwnProperty.call(COMMANDS, name) ? COMMANDS[name] : require('./commands/price');
    command(ctx, printers);
    verifyTip(ctx);
  } catch (e) {
    if (e instanceof RangeError || e instanceof TypeError) fail(e.message);
    throw e;
  }
}

module.exports = { run };
