// Small helpers shared by every command: error exit, number formatting, argument checks.
const style = require('../style');
const { USAGE } = require('./usage');

function fail(msg) {
  if (msg) console.error(process.stderr.isTTY || style.colorFor(process.stderr) ? style.red(msg) : msg);
  console.error(USAGE);
  process.exit(1);
}

const money = x => (x < 0 ? '-' : '') + '$' + Math.abs(x).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const int = x => Math.round(x).toLocaleString('en-US');
const num = (v, name, { integer = false, min = 0, exclusive = true } = {}) => {
  const n = Number(v);
  const okMin = exclusive ? n > min : n >= min;
  if (!Number.isFinite(n) || !okMin || (integer && !Number.isInteger(n))) {
    fail(`${name} must be ${integer ? 'an integer ' : 'a number '}${exclusive ? 'greater than' : 'greater than or equal to'} ${min}`);
  }
  return n;
};

const band = (b, f) => `P10 ${f(b.p10)} · P50 ${f(b.p50)} · P90 ${f(b.p90)}`;
const pct = x => x.toFixed(1) + '%';

module.exports = { fail, money, int, num, band, pct };
