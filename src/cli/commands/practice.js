// abs practice [n]: guided lessons that run the real commands, so a new user learns by doing.
const path = require('path');
const { spawnSync } = require('child_process');
const { fail } = require('../util');
const { LESSONS } = require('../lessons');

const SCRIPTS = { abs: 'cli.js', 'abs-credit': 'credit-cli.js' };
const quote = a => (/[\s;"]/.test(a) ? `"${a}"` : a);
const show = (tool, args) => `${tool} ${args.map(quote).join(' ')}`;

// Runs the real command (a child process: exactly what the user would type) without the "Tip" line
function runLesson(tool, args) {
  const r = spawnSync(process.execPath, [path.join(__dirname, '..', '..', SCRIPTS[tool]), ...args, '--no-color'], {
    encoding: 'utf8',
    env: { ...process.env, ABS_NO_TIPS: '1' }
  });
  if (r.status !== 0) fail(`practice: the lesson command failed (${show(tool, args)}): ${(r.stderr || '').split('\n')[0]}`);
  return r.stdout.replace(/\n+$/, '');
}

function index() {
  console.log('PRACTICE: LEARN BY DOING');
  console.log('Each lesson runs a real command with a fixed seed, so your output matches the text.');
  console.log('Nothing here is measured: the numbers come from the assumptions in each command.');
  console.log('');
  LESSONS.forEach((l, i) => console.log(`  ${i + 1}. ${l.title}`));
  console.log('');
  console.log('Start with: abs practice 1');
  console.log('When you finish, use your own numbers: abs sweep MIN MAX --wtp-file answers.csv --cost C');
}

function lesson(n) {
  const l = LESSONS[n - 1];
  const tool = l.tool || 'abs';
  console.log(`LESSON ${n} OF ${LESSONS.length}: ${l.title.toUpperCase()}`);
  console.log(l.goal);
  console.log('');
  console.log(`$ ${show(tool, l.cmd)}`);
  console.log('');
  console.log(runLesson(tool, l.cmd));
  console.log('');
  console.log('HOW TO READ IT');
  l.read.forEach(t => console.log(`  - ${t}`));
  console.log('');
  console.log('NOW YOU TRY');
  l.tryIt.forEach(t => console.log(`  $ ${show(tool, t.cmd)}   # ${t.why}`));
  console.log('');
  console.log('THE TRAP');
  console.log(`  ${l.trap}`);
  console.log('');
  console.log(n < LESSONS.length ? `Next: abs practice ${n + 1}` : 'That was the last lesson. Now try it with your own numbers: abs --help');
}

module.exports = function practice(ctx) {
  const { positional, opts } = ctx;
  if (opts.format !== undefined) fail('practice is a guided tour for people: it has no --format');
  if (positional.length > 2) fail('practice takes at most one lesson number (e.g. abs practice 2)');
  if (positional.length === 1) return index();
  const n = Number(positional[1]);
  if (!Number.isInteger(n) || n < 1 || n > LESSONS.length) fail(`practice: the lesson must be a number from 1 to ${LESSONS.length} (see abs practice)`);
  lesson(n);
};
