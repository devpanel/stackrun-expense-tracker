'use strict';
// The start of the app in its container: the first one, the next ones, and those of an app from before there was a stack.
const test = require('node:test');
const assert = require('node:assert');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { world } = require('./world.js');

const only = { timeout: 120000, skip: process.platform !== 'linux' && 'runs in DevPanel\'s image, see README.md' };
let w;
test.afterEach(async () => { if (w) await w.end(); w = null; });

// This month and the one before, as the app counts them.
const month = (back) => {
  const now = new Date();
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - back, 1)).toISOString().slice(0, 7);
};

test('sample expenses are put in once, for this month and the one before', only, async () => {
  w = world(41000);
  w.start();
  const wait = await w.until('the front answers', () => w.call('/', { headers: { accept: 'text/html' } }));
  assert.equal(wait.s, 503);
  assert.match(wait.d, /being set up/);
  await w.up();
  const today = new Date().toISOString().slice(0, 10);
  for (const back of [0, 1]) {
    const expenses = await w.list(month(back));
    assert.ok(expenses.length >= 5, `${expenses.length} for ${month(back)}`);
    assert.ok(expenses.every(({ date }) => date <= today), 'none from the future');
    assert.ok(new Set(expenses.map(({ category }) => category)).size >= 4, 'the chart has something to show');
  }
  assert.deepEqual(await w.list(month(2)), []);

  // What the person takes out stays out, and what they add stays in, over a restart.
  const [first] = await w.list(month(0));
  await w.call(`/api/expenses/${first.id}`, { method: 'DELETE' });
  await w.add('kept', `${month(0)}-01`);
  const before = await w.list(month(0));
  await w.end();
  w.start();
  await w.up();
  assert.deepEqual(await w.list(month(0)), before);
  assert.equal(w.log.match(/sample expenses are in/g).length, 1);
});

test('a first build that was killed is never run, whatever it left behind', only, async () => {
  w = world(42200);
  // Next.js, killed for its memory, leaves a .next/BUILD_ID like that of a good build.
  const good = fs.readFileSync(w.file('app/build.js'), 'utf8');
  w.write('app/build.js', `${good}fs.writeFileSync('.next/BUILD_ID', 'x');\nprocess.kill(process.pid, 'SIGKILL');\n`);
  w.commit();
  w.start();
  await w.until('the build was killed', async () => /could not be built/.test(w.log));
  assert.ok(fs.existsSync(w.file('.stack/versions/1/.next/BUILD_ID')));
  assert.equal((await w.call('/')).s, 503);
  // The container too: the next start builds again, and does not take what is there.
  await w.end();
  w.start();
  await w.until('killed again', async () => w.log.match(/could not be built/g).length === 2);
  await w.end();
  w.write('app/build.js', good);
  w.commit();
  w.start();
  await w.up();
  assert.match((await w.call('/')).d, /version one/);
});

test('a first start that was cut off among the sample expenses puts them in whole', only, async () => {
  w = world(41200);
  w.start();
  await w.up();
  const whole = [await w.list(month(0)), await w.list(month(1))].map((list) => list.length);
  await w.end();
  // As if it had been killed after the first of them.
  fs.writeFileSync(w.file('.stack/state.json'), JSON.stringify({ ...w.state(), samples: false }));
  w.start();
  await w.up();
  assert.deepEqual([await w.list(month(0)), await w.list(month(1))].map((list) => list.length), whole);
});

test('an app from before there was a stack keeps its expenses and gets no samples', only, async () => {
  w = world(41400);
  // As step 1 left it: built in the repository's own folder, the data in data/.
  for (const name of ['.next/BUILD_ID', 'node_modules/x/index.js']) w.write(name, 'x');
  process.env.EXPENSE_DB_PATH = w.file('data/expenses.db');
  const { createExpense, closeDatabase } = await import('../../app/src/lib/expenses.ts');
  const mine = createExpense({ date: `${month(0)}-01`, description: 'mine', category: 'Other', amountCents: 99 });
  closeDatabase();

  w.start();
  await w.up();
  assert.deepEqual(await w.list(month(0)), [mine]);
  assert.deepEqual(await w.list(month(1)), []);
  assert.ok(!fs.existsSync(w.file('data')));
  assert.ok(!fs.existsSync(w.file('node_modules')) && !fs.existsSync(w.file('.next')), 'what was built there is of no use any more');
  await w.end();
  w.start();
  await w.up();
  assert.deepEqual(await w.list(month(0)), [mine]);
});

test('the app is back by itself after its program was killed, and whoever comes meanwhile waits', only, async () => {
  w = world(41600);
  w.start();
  await w.up();
  await w.add('mine');
  process.kill((await w.call('/pid')).json(), 'SIGKILL');
  await w.until('the front knows', async () => /version 1 ended/.test(w.log));
  const asked = Date.now();
  const list = await w.list('2026-01');
  assert.equal(list.length, 1);
  assert.ok(Date.now() - asked < 10000);

  // The stack's own program is killed, and leaves the app behind.
  await w.kill();
  w.start();
  await w.up();
  assert.equal((await w.list('2026-01')).length, 1);
});

test('a new release of the app is taken at the next start', only, async () => {
  w = world(41800);
  w.start();
  await w.up();
  await w.add('mine');
  await w.end();
  w.write('README.md', 'nothing of the app');
  w.commit();
  w.start();
  await w.up();
  assert.equal(w.state().running, 1, 'the same app is not built again');
  await w.end();
  w.write('app/page.txt', 'version two');
  w.commit();
  w.start();
  await w.until('the new one', async () => /version two/.test((await w.call('/')).d));
  assert.equal((await w.list('2026-01')).length, 1);
});

test('the app gets no secret of its container, and nobody outside reaches it past the front', only, async () => {
  w = world(42000);
  w.start({ DP_AI_VIRTUAL_KEY: 'x', PGPASSWORD: 'x', PAPERCLIP_OWNER_TOKEN_SHA256: '' });
  await w.up();
  const env = (await w.call('/env')).json();
  assert.deepEqual(['DP_AI_VIRTUAL_KEY', 'PGPASSWORD', 'PAPERCLIP_OWNER_TOKEN_SHA256', 'DP_HOSTNAME'].filter((name) => name in env), []);
  assert.equal(env.NODE_ENV, 'production');
  // 127.0.0.2 stands for every other address of this container: the front is open to all of them, the app to none.
  const from = (port) => new Promise((ok) => { http.get({ host: '127.0.0.2', port, agent: false }, () => ok('open')).on('error', () => ok('closed')); });
  assert.equal(await from(w.port), 'open');
  assert.equal(await from(env.PORT), 'closed');
  assert.equal(await from(w.port + 20), 'closed', 'nor does anybody hand in a change from outside');
});

test('the log is cut at the start and while the app runs, and goes on after it', only, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'log-'));
  const file = (name) => path.join(dir, name);
  for (const name of ['stack', 'bin', '.logs']) fs.mkdirSync(file(name));
  fs.copyFileSync(path.join(__dirname, '../run.sh'), file('stack/run.sh'));
  fs.writeFileSync(file('stack/main.js'), "setInterval(() => console.log('still here'), 200);\n");
  // The five minutes between two looks at the log pass at once.
  fs.writeFileSync(file('bin/sleep'), '#!/bin/sh\nexec /bin/sleep 0.2\n', { mode: 0o755 });
  const long = 'what was said before\n'.repeat(300000); // 6 MB
  fs.writeFileSync(file('.logs/app.log'), long);
  const child = spawn('bash', ['stack/run.sh'], { cwd: dir, detached: true, stdio: 'ignore', env: { PATH: `${file('bin')}:${process.env.PATH}`, APP_ROOT: dir } });
  try {
    for (const when of ['at the start', 'while it runs']) {
      let text = '';
      for (let i = 0; i < 50 && !/still here\n$/.test(text); i += 1) {
        await new Promise((ok) => setTimeout(ok, 100));
        text = fs.statSync(file('.logs/app.log')).size < 1200000 ? fs.readFileSync(file('.logs/app.log'), 'utf8') : '';
      }
      assert.match(text, /^\[stack\] .* the log was over 5 MB: this is the last 1 MB of it\nwhat was said before\n/, when);
      assert.match(text, /^[^\0]*still here\n$/, when);
      fs.appendFileSync(file('.logs/app.log'), long);
    }
  } finally {
    process.kill(-child.pid, 'SIGKILL');
  }
});
