'use strict';
// Keeps one version of the app running, and puts another in its place: a change of the team, the one before it, a new
// release. A version stands whole in .stack/versions/<n>, where it was built; app/ is only read. The data is outside of
// them, in .stack/data. .stack/state.json holds:
//   running   the version that runs              other   the one that Undo brings, or Redo when `redo`
//   release   the last one that came from app/   tree    and from which state of it; `tried` and `tries` for one that failed
//   samples   the sample expenses were put in    swap    the data is in the hands of a version that has not answered yet:
//                                                        .stack/before.db is what it was before
const { execFileSync, spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { DatabaseSync } = require('node:sqlite');
const { setTimeout: sleep } = require('timers/promises');
const { check } = require('./check.js');
const samples = require('./samples.js');
const save = require('./save.js');

// The running version listens on one of two ports in turn, on 127.0.0.1 only. The other is for the one that is tried.
const PORTS = [21, 22].map((more) => (Number(process.env.PORT) || 3000) + more);
const STATE = '.stack/state.json';
const VERSIONS = path.resolve('.stack/versions');
const DATA = path.resolve('.stack/data/expenses.db');
const BEFORE = '.stack/before.db';
const TRIAL = path.resolve('.stack/try');
const HANDED_IN = '.team/work/app';
// Chosen: a visitor waits this long for a version that is being started, then a page says so.
const HOLD = 10000;
// Chosen: how long a version may take until it answers, before it is started anew. And in the place of another, while
// visitors wait: it has answered on a copy a moment ago, and the one before has to be back within HOLD.
const START = 60000;
const SWAP = 5000;
// Chosen: longer than any tests or build that are worth waiting for.
const COMMAND = 600000;

const log = (line) => console.log(`[stack] ${new Date().toISOString()} ${line}`);
const folder = (n) => path.join(VERSIONS, String(n));
const remove = (what) => fs.promises.rm(what, { recursive: true, force: true });

// After a pod is deleted it goes on for half a minute beside the new one, on the same disk. The program that started
// last holds it, and the other one changes nothing any more.
const HOLDER = '.stack/holder';
const me = `${os.hostname()} ${process.pid} ${Date.now()}`;
const holds = () => fs.readFileSync(HOLDER, 'utf8') === me;

let state = {};
function keep(change) {
  if (!holds()) throw new Error('the app was started again somewhere else');
  state = { ...state, ...change };
  save(STATE, state);
}

let phase = 'starting'; // or "setting up", the first time, or "running"
let current = null; // the version that visitors get
let place = PORTS[0]; // its port, also while it is being started again
let waiting = [];
let underWay = 0; // requests that a version is answering

// ---- programs

// Nothing of the container's settings but this: no key, no password, no checksum of the owner token.
const env = (more) => ({ PATH: process.env.PATH, HOME: process.env.HOME, NEXT_TELEMETRY_DISABLED: '1', NPM_CONFIG_UPDATE_NOTIFIER: 'false', ...more });

// One command in a version's folder. Only its exit code counts: a build that was killed leaves files like a good one.
// When it fails, `tell` gets the end of what it said.
function run(n, tell, command, ...args) {
  return new Promise((ok, no) => {
    // Next.js starts a worker for each CPU of the server, whatever the container may use of them. It takes
    // CIRCLE_NODE_TOTAL for their number: 300 MB less.
    const child = spawn(command, args, { cwd: folder(n), detached: true, stdio: ['ignore', 'pipe', 'pipe'], env: env({ CIRCLE_NODE_TOTAL: '2', NO_COLOR: '1' }) });
    const tooLong = setTimeout(signal, COMMAND, child, 'SIGKILL');
    let said = '';
    for (const stream of [child.stdout, child.stderr]) {
      stream.setEncoding('utf8').on('data', (part) => { process.stdout.write(part); said = (said + part).slice(-4000); });
    }
    child.on('error', no);
    // What it left running would go on taking memory.
    child.on('exit', () => signal(child, 'SIGKILL'));
    child.on('close', (code, name) => {
      clearTimeout(tooLong);
      if (code === 0) return ok();
      tell(said.trim());
      const killed = name === 'SIGKILL' || code === 137;
      return no(new Error(`${[command, ...args].join(' ')} ${killed ? 'was killed (SIGKILL): it took too much memory, or more than ten minutes' : `ended with ${name || `code ${code}`}`}`));
    });
  });
}

// Its programs are a group of their own, so that all of them can be ended.
function launch(n, data, port) {
  const child = spawn('npm', ['start', '--', '--hostname', '127.0.0.1'], {
    cwd: folder(n), detached: true, stdio: ['ignore', 'inherit', 'inherit'], env: env({ NODE_ENV: 'production', PORT: port, EXPENSE_DB_PATH: data }),
  });
  const server = { n, port, pid: child.pid, ended: false };
  server.gone = new Promise((ok) => { child.on('error', ok).on('exit', ok); }).then(() => { server.ended = true; });
  return server;
}
const otherPort = () => PORTS.find((port) => port !== place);

// False when none of the group is left. 0 only asks.
function signal(server, name) {
  try { return process.kill(-server.pid, name); } catch { return false; }
}

async function stop(server, name = 'SIGTERM') {
  signal(server, name);
  // Chosen: 2 s to end by itself, and one more until it is gone.
  for (let i = 0; i < 60 && signal(server, 0); i += 1) {
    if (i === 40) signal(server, 'SIGKILL');
    await sleep(50);
  }
}

// What it saw that asked the version, once it answers as it should.
async function answers(server, limit, write) {
  let end = Date.now() + limit;
  let wrong; // what it answered that it should not: the question after it may be cut off at the end
  for (;;) {
    let seen;
    try { seen = await check(server.port, end, write); } catch (error) { if (error.answered) wrong = error; }
    // Another program could have the port and answer in its place.
    if (server.ended) throw new Error('its program ended while it was starting');
    if (seen) return seen;
    // It is up and does it wrong: that does not get better by waiting. The 2 s are chosen.
    if (wrong) end = Math.min(end, Date.now() + 2000);
    if (Date.now() >= end) throw wrong ?? new Error(`it did not answer within ${limit / 1000} s`);
    await sleep(100);
  }
}

// ---- the data

// A whole copy, also while the app is writing: one made with cp would be broken.
function copyData(to) {
  fs.mkdirSync(path.dirname(to), { recursive: true });
  fs.rmSync(`${to}.new`, { force: true });
  const db = new DatabaseSync(DATA, { timeout: 5000 });
  try { db.prepare('VACUUM INTO ?').run(`${to}.new`); } finally { db.close(); }
  fs.renameSync(`${to}.new`, to);
}

// Puts back what the data was before a version that did not answer had it. Can be cut off and done again.
function restore() {
  if (fs.existsSync(BEFORE)) {
    // What belongs to the data that goes: SQLite would work it into the data that comes.
    for (const rest of ['-journal', '-wal', '-shm']) fs.rmSync(DATA + rest, { force: true });
    fs.renameSync(BEFORE, DATA);
  }
  keep({ swap: undefined });
}

// ---- the running version

function open(server) {
  current = server;
  place = server.port;
  phase = 'running';
  log(`version ${server.n} is up`);
  for (const ok of waiting.splice(0)) ok();
  server.gone.then(async () => {
    if (current !== server) return; // it was stopped to make room for another
    log(`version ${server.n} ended, starting it again`);
    current = null;
    await stop(server);
    await serve();
  });
}

// Starts the running version until it answers, and lets visitors in.
async function serve() {
  phase = 'starting';
  for (;;) {
    // Nobody was let in yet: whatever is there are samples of a start that was cut off.
    if (!state.samples) fs.rmSync(path.dirname(DATA), { recursive: true, force: true });
    const server = launch(state.running, DATA, place);
    try {
      await answers(server, START).catch((error) => {
        if (!error.answered || !state.samples) throw error;
        // It was good when it came in. Behind a page that says "starting" for ever nobody could press Undo.
        log(`version ${state.running} does not answer as it should: ${error.message}`);
      });
      if (!state.samples) {
        await samples(server.port);
        keep({ samples: true });
        log('sample expenses are in');
      }
      return open(server);
    } catch (error) {
      log(`version ${state.running} is not up: ${error.message}`);
      await stop(server);
      await sleep(2000);
    }
  }
}

// ---- a new version

// The files of an app, but not what was made from them, nor what Claude Code keeps for itself in the folder it works in
// (which commands it may run). Refuses, by its name, what could lead out of it.
const MADE = ['node_modules', '.next', 'tsconfig.tsbuildinfo', '.claude'];
function filesOf(dir, at = '') {
  return fs.readdirSync(path.join(dir, at), { withFileTypes: true }).flatMap((entry) => {
    const name = path.join(at, entry.name);
    if (MADE.includes(name)) return [];
    if (entry.isDirectory()) return filesOf(dir, name);
    if (entry.isSymbolicLink()) {
      let to = '';
      try { to = fs.realpathSync(path.join(dir, name)); } catch { /* it leads nowhere */ }
      if (!to.startsWith(`${dir}/`)) throw new Error(`${name} is a link that leads out of the app. Put the file itself there`);
    } else if (!entry.isFile()) {
      throw new Error(`${name} is neither a file nor a folder`); // a pipe would keep whoever reads it waiting
    }
    return [name];
  });
}

// What is in a file, or where a link leads: a link can lead to a folder, which cannot be read.
const content = (file) => (fs.lstatSync(file).isSymbolicLink() ? `link ${fs.readlinkSync(file)}` : `file ${fs.readFileSync(file, 'latin1')}`);

// Which files are not the same in two folders with an app, by name.
function difference(one, two) {
  const [a, b] = [one, two].map((dir) => new Set(filesOf(dir)));
  return [...a.union(b)].filter((name) => !(a.has(name) && b.has(name)
    && content(path.join(one, name)) === content(path.join(two, name)))).sort();
}

const lock = (n) => fs.readFileSync(path.join(folder(n), 'package-lock.json'), 'utf8');

async function copyApp(source, n) {
  if (!fs.lstatSync(source).isDirectory()) throw new Error(`${source} is not a folder`);
  await remove(folder(n));
  await fs.promises.cp(source, folder(n), { recursive: true, verbatimSymlinks: true, filter: (from) => !MADE.includes(path.relative(source, from)) });
  filesOf(folder(n)); // looked at here, where nobody else can change it any more
}

async function build(n, tell, team) {
  if (state.running && lock(n) === lock(state.running)) {
    tell(`packages: those of version ${state.running}`);
    // Hard links: 350 MB that are there only once.
    await run(n, tell, 'cp', '-al', path.join(folder(state.running), 'node_modules'), 'node_modules');
  } else {
    tell('packages: npm ci');
    await run(n, tell, 'npm', 'ci', '--include=dev', '--no-audit', '--no-fund').catch((error) => { throw new Error(`the packages could not be installed: ${error.message}`); });
  }
  if (team) {
    tell('tests: npm test');
    await run(n, tell, 'npm', 'test').catch((error) => { throw new Error(`the tests failed: ${error.message}`); });
  }
  tell('build: npm run build');
  await run(n, tell, 'npm', 'run', 'build').catch((error) => { throw new Error(`the build failed: ${error.message}`); });
}

// On a copy of the data: does the new version answer? And for a change of the team, which can be undone: after it the one
// before too, with every expense it had?
async function rehearse(n, team) {
  const copy = path.join(TRIAL, 'expenses.db');
  const on = async (version, sentence) => {
    const server = launch(version, copy, otherPort());
    try { return await answers(server, START / 2, true); } catch (error) { throw new Error(`${sentence}: ${error.message}`); } finally { await stop(server); }
  };
  await remove(TRIAL);
  copyData(copy);
  const before = team && await on(state.running, `version ${state.running} does not answer on a copy of the data`);
  await on(n, 'the new version does not answer');
  if (!team) return;
  const broken = 'the version before no longer works on the data once this one has run, so Undo would break the app';
  const after = await on(state.running, broken);
  const other = Object.keys(before.statuses).find((what) => before.statuses[what] !== after.statuses[what]);
  if (other) throw new Error(`${broken}: ${other} was answered with ${after.statuses[other]}`);
  if (before.expenses.some((expense) => !after.expenses.includes(expense))) {
    throw new Error('the version before no longer shows every expense as it was once this one has run. Add to the stored data, and leave what is there');
  }
}

// Version n in the place of the running one, on the same data. When it does not answer, the one before is back with the
// data as it was. Whoever comes meanwhile waits in port().
async function swap(n, next) {
  while (!current) if (!await answering()) throw new Error('the running version does not answer just now');
  keep({}); // nothing is stopped by a program that does not hold the disk any more
  const before = current;
  current = null;
  phase = 'starting';
  // Chosen: 1 s for the requests that it is answering.
  for (let i = 0; underWay && i < 20; i += 1) await sleep(50);
  await stop(before);
  let server;
  try {
    copyData(BEFORE);
    keep({ swap: true });
    server = launch(n, DATA, otherPort());
    await answers(server, SWAP);
    keep({ ...next, swap: undefined });
  } catch (error) {
    // At once: visitors wait, and what it had of the data is thrown away.
    if (server) await stop(server, 'SIGKILL');
    if (state.swap && holds()) restore();
    await serve();
    throw new Error(`the new version did not answer in its place: ${error.message}`);
  }
  open(server);
  await tidy();
}

// What no version needs any more, and what was cut off. Whatever stays is in nobody's way.
async function tidy() {
  try {
    for (const file of [BEFORE, `${BEFORE}.new`, `${STATE}.new`]) fs.rmSync(file, { force: true });
    await remove(TRIAL);
    for (const name of fs.readdirSync(VERSIONS)) if (![state.running, state.other].includes(Number(name))) await remove(folder(name));
  } catch (error) { log(`not tidied: ${error.message}`); }
}

// Builds and tries what is in `source` beside the running version, then puts it in its place; next(n) is what the state
// says then. `team`: a change of the team, not a release. Answers with the names of the changed files.
async function change(source, tell, team, next) {
  const n = Math.max(state.running, state.other ?? 0) + 1;
  try {
    await copyApp(source, n);
    const changed = difference(folder(state.running), folder(n));
    if (team && !changed.length) throw new Error('nothing in it is new');
    await build(n, tell, team);
    tell('trying it on a copy of the data');
    await rehearse(n, team);
    tell('putting it in its place');
    await swap(n, { running: n, ...next(n) });
    return changed;
  } catch (error) {
    if (holds()) await tidy();
    throw error;
  }
}

// One at a time.
let queue = Promise.resolve();
let busy = 0;
function inTurn(work) {
  busy += 1;
  const turn = queue.then(work).finally(() => { busy -= 1; });
  queue = turn.catch(() => {});
  return turn;
}

// The last line for the team.
async function handIn(from, tell) {
  if (busy) tell('it waits for the one before it');
  try {
    return await inTurn(async () => {
      const at = `See it at https://${process.env.DP_HOSTNAME}/`;
      // The team hands in again what it was not told of: its pod ended when the change was in.
      if (from !== state.running && !difference(path.resolve(HANDED_IN), folder(state.running)).length) {
        log('a change of the team was in already');
        return `done: version ${state.running} runs, with this change in it already. ${at}`;
      }
      if (from !== state.running) throw new Error(`the copy was taken from version ${from} and version ${state.running} runs now. Take it again and put your change into that`);
      const changed = await change(HANDED_IN, tell, true, () => ({ other: from, redo: false }));
      const names = changed.length > 8 ? `${changed.slice(0, 8).join(', ')} and ${changed.length - 8} more` : changed.join(', ');
      log(`a change of the team is in: ${names}`);
      return `done: version ${state.running} runs now. Changed: ${names}. ${at}`;
    });
  } catch (error) {
    log(`a change of the team was refused: ${error.message}`);
    return `refused: ${error.message.split('\n')[0]}. Nothing was changed, version ${state.running} runs on.`;
  }
}

async function undo() {
  if (busy || !state.other) return 'none';
  try {
    await inTurn(() => swap(state.other, { running: state.other, other: state.running, redo: !state.redo }));
    return 'done';
  } catch (error) {
    log(`undo: ${error.message}`);
    return 'failed';
  }
}

// ---- the start

// What an earlier run of this program left behind when it was killed: it would go on writing to the data.
async function endLeftOvers() {
  const left = () => fs.readdirSync('/proc').filter((name) => {
    try { return /^\d+$/.test(name) && fs.readlinkSync(`/proc/${name}/cwd`).startsWith(`${VERSIONS}/`); } catch { return false; }
  });
  for (let i = 0; i < 40 && left().length; i += 1) {
    for (const pid of left()) try { process.kill(Number(pid), 'SIGKILL'); } catch { /* gone by itself */ }
    await sleep(50);
  }
}

// What stood here before there was a stack: the data in data/, and what was built in the repository's own folder.
function takeOver() {
  if (fs.existsSync('data') && !fs.existsSync('.stack/data')) {
    fs.renameSync('data', '.stack/data');
    log('the data moved from data/ to .stack/data/');
  }
  for (const old of ['node_modules', '.next']) fs.rmSync(old, { recursive: true, force: true });
}

async function first(tree) {
  phase = 'setting up';
  for (;;) {
    try {
      log('building the first version');
      await copyApp('app', 1);
      await build(1, log);
      return keep({ running: 1, release: 1, tree });
    } catch (error) {
      log(`it could not be built, again in 30 s: ${error.message}`);
      await sleep(30000);
    }
  }
}

// A new state of app/, that a deployment brought. It does not take a change of the team away.
const release = (tree) => inTurn(async () => {
  if (state.running !== state.release) { log('the new release waits: a change of the team is in'); return; }
  // Building could be what ended the container: not at every start for ever. Three times is chosen.
  const tries = state.tried === tree ? state.tries + 1 : 1;
  if (tries > 3) { log('the new release is left: it failed three times'); return; }
  keep({ tried: tree, tries });
  await change('app', log, false, (n) => ({ release: n, tree, other: undefined, redo: undefined }));
}).catch((error) => log(`the new release could not be taken: ${error.message}`));

async function begin() {
  fs.mkdirSync('.stack', { recursive: true });
  fs.writeFileSync(HOLDER, me);
  await endLeftOvers();
  if (fs.existsSync(STATE)) state = JSON.parse(fs.readFileSync(STATE, 'utf8'));
  else {
    takeOver();
    keep({ samples: fs.existsSync(DATA) });
  }
  if (state.swap) {
    log('a change was cut off while it was put in: the version before runs, with the data as it was');
    restore();
  }
  // The folder may belong to another user, which git refuses unless told.
  const tree = execFileSync('git', ['-c', 'safe.directory=*', 'rev-parse', 'HEAD:app'], { encoding: 'utf8' }).trim();
  if (!state.running) await first(tree);
  await serve();
  await tidy();
  return tree;
}

// Whatever is handed in meanwhile waits until the app is up.
async function start() {
  queue = begin();
  const tree = await queue;
  if (state.tree !== tree) await release(tree);
}

// True when a version answers. While one is being started or exchanged whoever asks waits a while for it.
function answering() {
  if (current) return Promise.resolve(true);
  if (phase === 'setting up') return Promise.resolve(false);
  return new Promise((ok) => { waiting.push(() => ok(true)); setTimeout(ok, HOLD, false); });
}

module.exports = {
  start,
  handIn,
  undo,
  get phase() { return phase; },
  change: () => ({ undo: busy || !state.other ? null : (state.redo && 'redo') || 'undo', busy: busy > 0, version: state.running }),
  // Where the running version answers this request, or null.
  async port(res) {
    while (!current) if (!await answering()) return null;
    if (res && !res.destroyed) {
      underWay += 1;
      res.once('close', () => { underWay -= 1; });
    }
    return current.port;
  },
};
