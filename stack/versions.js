'use strict';
// Keeps one version of the app running. A version stands whole in .stack/versions/<n>, where it was built; app/ is only
// read. The data is outside of them, in .stack/data. .stack/state.json says which version runs (`running`), from which
// state of app/ it came (`tree`), and whether the sample expenses were put in (`samples`).
const { execFileSync, spawn } = require('child_process');
const fs = require('fs');
const path = require('path');
const { setTimeout: sleep } = require('timers/promises');
const { check } = require('./check.js');
const samples = require('./samples.js');
const save = require('./save.js');

// Where the running version listens, on 127.0.0.1 only.
const PORT = (Number(process.env.PORT) || 3000) + 21;
const STATE = '.stack/state.json';
const VERSIONS = path.resolve('.stack/versions');
const DATA = path.resolve('.stack/data/expenses.db');
// Chosen: a visitor waits this long for a version that is being started, then a page says so.
const HOLD = 10000;
// How long a version may take until it answers, before it is started anew.
const START = 60000;

const log = (line) => console.log(`[stack] ${new Date().toISOString()} ${line}`);
const folder = (n) => path.join(VERSIONS, String(n));

let state;
const keep = (change) => {
  state = { ...state, ...change };
  save(STATE, state);
};

let phase = 'starting'; // or "setting up", the first time, or "running"
let current = null; // the version that visitors get
let waiting = [];

// Nothing of the container's settings but this: no key, no password, no checksum of the owner token.
const env = (more) => ({ PATH: process.env.PATH, HOME: process.env.HOME, NEXT_TELEMETRY_DISABLED: '1', NPM_CONFIG_UPDATE_NOTIFIER: 'false', ...more });

// One command in a version's folder. Only its exit code counts: a build that was killed leaves files like a good one.
function run(n, args) {
  return new Promise((ok, no) => {
    // Next.js starts a worker for each CPU of the server, whatever the container may use of them. It takes this for
    // their number: 300 MB less.
    const child = spawn('npm', args, { cwd: folder(n), stdio: ['ignore', 'inherit', 'inherit'], env: env({ CIRCLE_NODE_TOTAL: '2' }) });
    child.on('error', no);
    child.on('exit', (code, signal) => (code === 0 ? ok() : no(new Error(`npm ${args.join(' ')} ended with ${signal || `code ${code}`}`))));
  });
}

async function build(n) {
  fs.rmSync(folder(n), { recursive: true, force: true });
  fs.cpSync('app', folder(n), { recursive: true });
  await run(n, ['ci', '--include=dev', '--no-audit', '--no-fund']);
  await run(n, ['run', 'build']);
}

// Its programs are a group of their own, so that all of them can be ended.
function launch(n) {
  const child = spawn('npm', ['start', '--', '--hostname', '127.0.0.1'], {
    cwd: folder(n), detached: true, stdio: ['ignore', 'inherit', 'inherit'], env: env({ NODE_ENV: 'production', PORT, EXPENSE_DB_PATH: DATA }),
  });
  const server = { n, port: PORT, pid: child.pid, ended: false };
  server.gone = new Promise((ok) => { child.on('error', ok).on('exit', ok); }).then(() => { server.ended = true; });
  return server;
}

// False when none of the group is left. 0 only asks.
function signal(server, name) {
  try { return process.kill(-server.pid, name); } catch { return false; }
}

async function stop(server) {
  signal(server, 'SIGTERM');
  for (let i = 0; i < 60 && signal(server, 0); i += 1) {
    if (i === 40) signal(server, 'SIGKILL');
    await sleep(50);
  }
}

async function answers(server, limit) {
  const end = Date.now() + limit;
  for (;;) {
    let why;
    try { await check(server.port); } catch (error) { why = error; }
    // Another program could have the port and answer in its place.
    if (server.ended) throw new Error('it ended while it was starting');
    if (!why) return;
    if (Date.now() > end) throw new Error(`not in ${limit / 1000} s: ${why.message}`);
    await sleep(100);
  }
}

function open(server) {
  current = server;
  phase = 'running';
  log(`version ${server.n} is up`);
  for (const ok of waiting.splice(0)) ok(server.port);
  server.gone.then(async () => {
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
    const server = launch(state.running);
    try {
      await answers(server, START);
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
    fs.mkdirSync('.stack', { recursive: true });
    fs.renameSync('data', '.stack/data');
    log('the data moved from data/ to .stack/data/');
  }
  for (const old of ['node_modules', '.next']) fs.rmSync(old, { recursive: true, force: true });
}

async function start() {
  await endLeftOvers();
  if (fs.existsSync(STATE)) state = JSON.parse(fs.readFileSync(STATE, 'utf8'));
  else {
    takeOver();
    keep({ running: 0, samples: fs.existsSync(DATA) });
  }

  // The folder may belong to another user, which git refuses unless told.
  const tree = execFileSync('git', ['-c', 'safe.directory=*', 'rev-parse', 'HEAD:app'], { encoding: 'utf8' }).trim();
  if (state.tree !== tree) {
    phase = 'setting up';
    const n = state.running + 1;
    log(`building version ${n}`);
    for (;;) {
      try { await build(n); break; } catch (error) {
        log(`it could not be built, again in 30 s: ${error.message}`);
        await sleep(30000);
      }
    }
    keep({ running: n, tree });
  }
  for (const name of fs.readdirSync(VERSIONS)) if (name !== String(state.running)) fs.rmSync(folder(name), { recursive: true, force: true });
  await serve();
}

module.exports = {
  start,
  get phase() { return phase; },
  // Where the running version answers, or null.
  port() {
    if (current) return Promise.resolve(current.port);
    if (phase === 'setting up') return Promise.resolve(null);
    return new Promise((ok) => { waiting.push(ok); setTimeout(ok, HOLD, null); });
  },
  // No version was put in the place of another yet.
  change: () => ({ undo: null, busy: false }),
  undo: async () => 'none',
};
