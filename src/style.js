// Terminal style for the CLIs: green text, ASCII banner. No dependencies.
//
// Colors appear only when it is safe: stdout/stderr is a terminal, NO_COLOR is not set, TERM is not "dumb",
// and the output is not machine-readable (--format json or csv). When piped, the text is byte-for-byte the
// plain text, so scripts, tests and AI agents read exactly what they always read.
//   --no-color / NO_COLOR   never color      --color / FORCE_COLOR   always color (even when piped)

let forceOff = false;
let forceOn = false;
let plain = false; // machine-readable output: never color

const env = process.env;
const noColorEnv = env.NO_COLOR !== undefined && env.NO_COLOR !== '';
const forceColorEnv = env.FORCE_COLOR !== undefined && env.FORCE_COLOR !== '0' && env.FORCE_COLOR !== 'false';

function consume(args) {
  return args.filter(a => {
    if (a === '--no-color') { forceOff = true; return false; }
    if (a === '--color') { forceOn = true; return false; }
    return true;
  });
}
function setPlain(v) { plain = Boolean(v); }

function colorFor(stream) {
  if (plain || forceOff || noColorEnv) return false;
  if (forceOn || forceColorEnv) return true;
  return Boolean(stream && stream.isTTY) && env.TERM !== 'dumb';
}
// A human is looking at it (a terminal, or color forced): the banner makes sense
function interactive(stream = process.stdout) {
  return !plain && (Boolean(stream && stream.isTTY) || forceOn || forceColorEnv);
}

const ESC = '\x1b[';
const sgr = (code, s) => `${ESC}${code}m${s}${ESC}0m`;
const green = s => sgr('32', s);
const bold = s => sgr('1;92', s);   // bright green, bold
const dim = s => sgr('2;32', s);    // dim green
const red = s => sgr('31', s);
const yellow = s => sgr('33', s);

// One line of CLI output, painted. Everything is green; what matters is brighter, what is secondary is dimmer.
function paintLine(line) {
  if (line === '' || line.includes(ESC)) return line; // empty, or already painted (the banner)
  if (/^(Tip|Note|Notes?):/.test(line) || /^\s+\(/.test(line)) return dim(line);
  if (/^(Warning|WARNING)|⚠/.test(line)) return yellow(line);
  if (/^[A-Z][A-Z0-9 &/,'()-]{2,}$/.test(line)) return bold(line);          // section headers in the help
  if (/^Usage:/.test(line)) return bold(line);
  const marker = line.search(/<-|◀/);
  if (marker >= 0) return green(line.slice(0, marker)) + bold(line.slice(marker));   // optimum markers
  if (/^(PMF Score|Price that maximizes|Best rate|Rate that maximizes|Total profit)/.test(line)) return bold(line);
  let m = line.match(/^(\s+)(--[a-z][a-z0-9-]*)(.*)$/);                       // option lines: the flag stands out
  if (m) return green(m[1]) + bold(m[2]) + commentDim(m[3]);
  return commentDim(line);
}
// "# comment" at the end of an example is secondary
function commentDim(rest) {
  const i = rest.search(/\s#\s/);
  if (i < 0) return green(rest);
  return green(rest.slice(0, i)) + dim(rest.slice(i));
}

function paint(text) {
  return String(text).split('\n').map(paintLine).join('\n');
}

// Wrap console.log / console.error so the existing printing code stays as it is
function install() {
  const log = console.log.bind(console);
  const err = console.error.bind(console);
  console.log = (...a) => (a.length === 1 && typeof a[0] === 'string' && colorFor(process.stdout) ? log(paint(a[0])) : log(...a));
  console.error = (...a) => (a.length === 1 && typeof a[0] === 'string' && colorFor(process.stderr) ? err(paint(a[0])) : err(...a));
}

// ASCII banner: the word "prezzio" in a block font, then the tagline. Terminal only.
const GLYPHS = {
  P: [' ____  ', '|  _ \\ ', '| |_) |', '|  __/ ', '|_|    '],
  R: [' ____  ', '|  _ \\ ', '| |_) |', '|  _ < ', '|_| \\_\\'],
  E: [' _____ ', '| ____|', '|  _|  ', '| |___ ', '|_____|'],
  Z: [' _____ ', '|__  / ', '  / /  ', ' / /_  ', '/____| '],
  I: [' ___ ', '|_ _|', ' | | ', ' | | ', '|___|'],
  O: ['  ___  ', ' / _ \\ ', '| | | |', '| |_| |', ' \\___/ ']
};
function bannerText(tagline = 'rehearse your price or your loan rate before you launch') {
  const rows = [0, 1, 2, 3, 4].map(r => 'PREZZIO'.split('').map(ch => GLYPHS[ch][r]).join('').replace(/\s+$/, ''));
  return rows.join('\n') + '\n' + '-'.repeat(Math.max(...rows.map(r => r.length))) + '\n' + tagline;
}
function banner(stream = process.stdout) {
  const t = bannerText();
  return colorFor(stream) ? t.split('\n').map((l, i, all) => (i === all.length - 1 ? dim(l) : bold(l))).join('\n') : t;
}

// What --help prints: the banner (terminal only) and the text
function helpText(usage, stream = process.stdout) {
  return interactive(stream) ? banner(stream) + '\n\n' + usage : usage;
}

module.exports = { consume, setPlain, install, colorFor, interactive, banner, bannerText, helpText, paint, green, bold, dim, red, yellow };
