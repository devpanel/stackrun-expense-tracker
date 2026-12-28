'use strict';
// How the team changes the app: a copy is taken, handed in, tried, put in the place of the running version, undone, and
// cut off at every step of it.
const test = require('node:test');
const assert = require('node:assert');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const { withPackages, world } = require('./world.js');

const only = { timeout: 300000, skip: process.platform !== 'linux' && 'runs in DevPanel\'s image, see README.md' };
let w;
test.afterEach(async () => { if (w) await w.end(); w = null; });

async function up() {
  w = world(3000, { fromStackRun: true }); // 3000, so that the hand-in is where the team's command looks for it
  w.start();
  await w.up();
}
// What a command of the team prints, and how it ends.
const team = (command) => new Promise((ok) => {
  const child = spawn('bash', ['stack/team.sh', command], { cwd: w.dir, env: { PATH: process.env.PATH } });
  let text = '';
  child.stdout.on('data', (part) => { text += part; });
  child.stderr.on('data', (part) => { text += part; });
  child.on('exit', (code) => ok({ code, text, last: text.trim().split('\n').at(-1) }));
});
const inCopy = (name, text) => w.write(`.team/work/app/${name}`, text);
const ofCopy = (name) => fs.readFileSync(w.file(`.team/work/app/${name}`), 'utf8');
const page = async () => /<body>(.*)<\/body>/.exec((await w.call('/')).d)[1];
const state = async () => (await w.call('/_stack/state')).json();
const undo = async () => (await w.call('/_stack/undo', { method: 'POST', headers: { 'sec-fetch-site': 'same-origin' } })).s;
const days = async () => (await w.list('2026-01')).map(({ description }) => description).sort();

// Asks all the time until told to stop, and answers with what went wrong and the longest wait.
function visitor() {
  const seen = { asked: 0, wrong: [], longest: 0 };
  let on = true;
  const done = (async () => {
    while (on) {
      const at = Date.now();
      const answer = await w.call('/api/expenses?month=2026-01').catch((error) => ({ s: error.code }));
      seen.asked += 1;
      seen.longest = Math.max(seen.longest, Date.now() - at);
      if (answer.s !== 200) seen.wrong.push(answer.s);
      await new Promise((ok) => setTimeout(ok, 20));
    }
    return seen;
  })();
  return () => { on = false; return done; };
}

test('a copy that passes replaces the running app and keeps its data', only, async () => {
  await up();
  await w.add('one');
  const taken = await team('take');
  assert.equal(taken.code, 0, taken.text);
  assert.equal(fs.readlinkSync(w.file('.team/work/app/node_modules')), w.file('.stack/versions/1/node_modules'));
  assert.ok(!fs.existsSync(w.file('.team/work/app/.next')));

  inCopy('page.txt', 'version two');
  inCopy('src/new.ts', 'export {};\n');
  const leave = visitor();
  const answer = await team('hand-in');
  const seen = await leave();
  assert.equal(answer.code, 0, answer.text);
  assert.match(answer.last, /^done: .*page\.txt, src\/new\.ts.*https:\/\/app\.example\.test\//);
  assert.equal(await page(), 'version two');
  assert.equal((await state()).version, 2, 'so that a page which is open knows of it');
  assert.deepEqual(await days(), ['one']);
  assert.deepEqual(seen.wrong, []);
  assert.ok(seen.longest < 10000 && seen.asked > 20, `${seen.longest} ms, ${seen.asked}`);

  // The copy goes on from the version it became. This change brings a package more.
  inCopy('page.txt', 'version three');
  for (const [name, text] of Object.entries(withPackages('one', 'two'))) inCopy(name, text);
  // The team tried it with packages of its own in the place of the link.
  fs.rmSync(w.file('.team/work/app/node_modules'));
  inCopy('node_modules/two/package.json', '{}');
  const third = await team('hand-in');
  assert.equal(third.code, 0, third.text);
  assert.equal(await page(), 'version three');
  assert.ok(fs.existsSync(w.file('.stack/versions/3/node_modules/two/package.json')));
  assert.equal(fs.readlinkSync(w.file('.team/work/app/node_modules')), w.file('.stack/versions/3/node_modules'));
  // Only the running one and the one before are kept.
  assert.deepEqual(fs.readdirSync(w.file('.stack/versions')).sort(), ['2', '3']);
  await w.end();
  w.start();
  await w.up();
  assert.equal(await page(), 'version three');

  const same = await team('hand-in');
  assert.equal(same.code, 1);
  assert.match(same.last, /^refused: .*nothing in it is new/);
});

test('two hand-ins go in one after the other', only, async () => {
  await up();
  await team('take');
  inCopy('page.txt', 'version two');
  const first = team('hand-in');
  await w.until('the first is copied', async () => fs.existsSync(w.file('.stack/versions/2/node_modules')));
  assert.ok((await state()).busy);
  assert.equal((await state()).undo, null);
  inCopy('page.txt', 'another version two');
  assert.equal(await undo(), 409, 'no undo meanwhile');
  const [one, two] = await Promise.all([first, team('hand-in')]);
  assert.match(one.last, /^done: /);
  // It waited, and is another change of a version that does not run any more.
  assert.match(two.text, /waits for the one before it/);
  assert.match(two.last, /^refused: .*version 1.*version 2 runs/);
  assert.equal(await page(), 'version two');
  // Taken anew it goes in. What stood in the folder is kept beside it.
  inCopy('page.txt', 'mine');
  await team('take');
  assert.equal(ofCopy('page.txt'), 'version two');
  assert.equal(fs.readFileSync(w.file('.team/work/app.before/page.txt'), 'utf8'), 'mine');
  inCopy('page.txt', 'version three');
  assert.equal((await team('hand-in')).code, 0);
  assert.equal(await page(), 'version three');
});

test('a change that is in already is answered with done', only, async () => {
  await up();
  await team('take');
  inCopy('page.txt', 'version two');
  assert.match((await team('hand-in')).last, /^done: /);
  // As after a pod that ended when the change was in and the team had not heard of it.
  w.write('.team/work/from', '1\n');
  const again = await team('hand-in');
  assert.equal(again.code, 0, again.text);
  assert.match(again.last, /^done: version 2 runs, with this change in it/);
  assert.equal((await state()).version, 2);
  assert.equal((await state()).undo, 'undo', 'the version before is still there');
  assert.equal(fs.readFileSync(w.file('.team/work/from'), 'utf8'), '2\n');
  // Undone, it is a change like any other again.
  await undo();
  await w.until('undone', async () => await page() === 'version one');
  w.write('.team/work/from', '2\n');
  assert.match((await team('hand-in')).last, /^refused: .*version 2/);
  assert.equal(await page(), 'version one');
});

test('takes nothing from a copy but the app', only, async () => {
  await up();
  await team('take');
  const stack = fs.readFileSync(w.file('stack/front.js'), 'utf8');
  for (const place of ['.team/work', '.team/work/app']) for (const name of ['stack/front.js', 'stack/bar.js', '.devpanel/custom_package_installer.sh', 'team/COMPANY.md']) w.write(`${place}/${name}`, 'not ours');
  inCopy('page.txt', 'version two');
  fs.symlinkSync('page.txt', w.file('.team/work/app/inside.txt'));
  const good = await team('hand-in');
  assert.equal(good.code, 0, good.text);
  assert.equal(fs.readFileSync(w.file('stack/front.js'), 'utf8'), stack);
  assert.ok(!fs.existsSync(w.file('.devpanel')) && !fs.existsSync(w.file('team')));
  assert.match((await w.call('/_stack/bar.js')).d, /The bar above the app/);
  assert.match((await w.call('/', { headers: { accept: 'text/html' } })).d, /--stack-bar/);

  // A link that leads somewhere else is refused by its name, whatever is behind it.
  for (const [name, to] of [['public/all', w.file('.stack/data')], ['up.txt', '../../../.git/config'], ['self', w.file('.team/work/app/page.txt')], ['nowhere', 'not-there']]) {
    fs.mkdirSync(w.file('.team/work/app/public'), { recursive: true });
    fs.symlinkSync(to, w.file(`.team/work/app/${name}`));
    inCopy('page.txt', `version with ${name}`);
    const answer = await team('hand-in');
    assert.equal(answer.code, 1, name);
    assert.match(answer.last, new RegExp(`^refused: .*${name}`), name);
    fs.rmSync(w.file(`.team/work/app/${name}`));
  }
  assert.equal(await page(), 'version two');
  // Nor may the copy itself be a link.
  fs.renameSync(w.file('.team/work/app'), w.file('.team/work/other'));
  fs.symlinkSync('other', w.file('.team/work/app'));
  assert.match((await team('hand-in')).last, /^refused: /);
});

test('a link to a folder inside the app is handed in like a file', only, async () => {
  await up();
  await team('take');
  fs.symlinkSync('src', w.file('.team/work/app/again'));
  assert.match((await team('hand-in')).last, /^done: .*Changed: again\./);
  inCopy('page.txt', 'version three');
  const next = await team('hand-in');
  assert.match(next.last, /^done: .*Changed: page\.txt\./, next.text);
  // The same name that leads to another folder is a change.
  fs.rmSync(w.file('.team/work/app/again'));
  fs.symlinkSync('one', w.file('.team/work/app/again'));
  assert.match((await team('hand-in')).last, /^done: .*Changed: again\./);
});

test('what Claude Code writes for itself into the copy is no part of the change', only, async () => {
  await up();
  await team('take');
  inCopy('.claude/settings.local.json', '{}');
  assert.match((await team('hand-in')).last, /^refused: nothing in it is new/);
  inCopy('page.txt', 'version two');
  assert.match((await team('hand-in')).last, /^done: .*Changed: page\.txt\./);
  assert.ok(!fs.existsSync(w.file('.stack/versions/2/.claude')));
});

test('a copy that fails its tests or its build is never run', only, async () => {
  await up();
  await team('take');
  const [tests, build] = [ofCopy('test.js'), ofCopy('build.js')];
  const kept = async (answer, words, output) => {
    assert.equal(answer.code, 1);
    assert.match(answer.last, words);
    assert.match(answer.text, output);
    assert.equal(await page(), 'version one');
    assert.deepEqual(fs.readdirSync(w.file('.stack/versions')), ['1']);
    assert.doesNotMatch(w.log, /version 2 is up/);
    assert.equal((await state()).undo, null);
  };
  inCopy('page.txt', 'version two');
  inCopy('test.js', "console.log('the total is wrong');\nprocess.exit(1);\n");
  await kept(await team('hand-in'), /^refused: the tests failed.*version 1 runs on/, /the total is wrong/);
  inCopy('test.js', tests);
  inCopy('build.js', "console.error('no such module');\nprocess.exit(1);\n");
  await kept(await team('hand-in'), /^refused: the build failed.*version 1 runs on/, /no such module/);
  // Next.js, killed for its memory, leaves a .next/BUILD_ID like that of a good build.
  inCopy('build.js', `${build}fs.writeFileSync('.next/BUILD_ID', 'x');\nprocess.kill(process.pid, 'SIGKILL');\n`);
  await kept(await team('hand-in'), /^refused: the build failed.*SIGKILL.*memory.*version 1 runs on/, /build/);
  inCopy('build.js', build);
  assert.equal((await team('hand-in')).code, 0);
  assert.equal(await page(), 'version two');
});

test('a copy that does not answer gives way to the one before', only, async () => {
  await up();
  await w.add('one');
  await team('take');
  const server = ofCopy('server.js');
  inCopy('page.txt', 'version two');
  // Never runs at all: found on the copy of the data, and no visitor notices.
  inCopy('server.js', 'process.exit(1);\n');
  let leave = visitor();
  const dead = await team('hand-in');
  assert.match(dead.last, /^refused: the new version does not answer.*version 1 runs on/);
  let seen = await leave();
  assert.deepEqual(seen.wrong, []);
  assert.ok(seen.longest < 1000, `${seen.longest} ms`);

  // Runs on a copy, and on the real data takes everything away and stops.
  inCopy('server.js', `import { DatabaseSync } from 'node:sqlite';\nif (process.env.EXPENSE_DB_PATH.includes('/.stack/data/')) {\n`
    + `  const db = new DatabaseSync(process.env.EXPENSE_DB_PATH);\n  db.exec('DELETE FROM expenses');\n  process.exit(1);\n}\n${server}`);
  leave = visitor();
  const answer = await team('hand-in');
  seen = await leave();
  assert.match(answer.last, /^refused: the new version did not answer in its place.*version 1 runs/);
  assert.equal(await page(), 'version one');
  assert.deepEqual(await days(), ['one']);
  assert.ok(seen.longest < 10000, `${seen.longest} ms`);
  assert.deepEqual(seen.wrong, []);

  // One that starts and hangs is given up in time.
  inCopy('server.js', `if (process.env.EXPENSE_DB_PATH.includes('/.stack/data/')) await new Promise((ok) => setTimeout(ok, 600000));\n${server}`);
  leave = visitor();
  assert.match((await team('hand-in')).last, /^refused: the new version did not answer in its place/);
  seen = await leave();
  assert.ok(seen.longest < 10000, `${seen.longest} ms`);
  assert.deepEqual(seen.wrong, []);
  assert.deepEqual(await days(), ['one']);

  // So is one whose page comes late, whose list never comes and that does not end when told: the five seconds are for all
  // questions together, and a visitor does not wait for its end.
  inCopy('server.js', server.replace("  if (route === '/') answer", `  if (process.env.EXPENSE_DB_PATH.includes('/.stack/data/')) {
    process.on('SIGTERM', () => {});
    if (route === '/') await new Promise((ok) => setTimeout(ok, 3500));
    if (route === '/api/expenses') await new Promise(() => {});
  }
  if (route === '/') answer`));
  leave = visitor();
  assert.match((await team('hand-in')).last, /^refused: the new version did not answer in its place/);
  seen = await leave();
  assert.ok(seen.longest < 8000, `${seen.longest} ms`);
  assert.deepEqual(seen.wrong, []);
  assert.deepEqual(await days(), ['one']);
});

const FIELD = /CREATE INDEX IF NOT EXISTS/;
// What a new version does to the data when it opens it.
const onOpen = (sql) => ofCopy('src/lib/expenses.ts').replace('  return db;\n}', `  try { db.exec(${JSON.stringify(sql)}); } catch { /* done before */ }\n  return db;\n}`);

test('a change after which the version before cannot read the data is refused', only, async () => {
  await up();
  const today = new Date().toISOString().slice(0, 10);
  await w.add('one', today);
  await team('take');
  const own = ofCopy('src/lib/expenses.ts');
  assert.match(own, FIELD);
  const before = await w.list(today.slice(0, 7));
  for (const [what, sql, rewrite, words] of [
    ['a field with another name', 'ALTER TABLE expenses RENAME COLUMN description TO title', (text) => text
      .replaceAll('id, date, description, category, amount_cents AS', 'id, date, title AS description, category, amount_cents AS')
      .replace('(id, date, description, category', '(id, date, title, category')
      .replace('SET date = ?, description = ?', 'SET date = ?, title = ?'), /version before no longer works/],
    ['dollars in the place of cents', 'UPDATE expenses SET amount_cents = amount_cents / 5 WHERE amount_cents > 100', (text) => text, /version before no longer shows every expense/],
  ]) {
    inCopy('src/lib/expenses.ts', rewrite(onOpen(sql)));
    const answer = await team('hand-in');
    assert.equal(answer.code, 1, what);
    assert.match(answer.last, words, what);
    assert.deepEqual(await w.list(today.slice(0, 7)), before, what);
    assert.deepEqual(fs.readdirSync(w.file('.stack')).sort(), ['data', 'holder', 'state.json', 'versions'], what);
    inCopy('src/lib/expenses.ts', own);
  }
});

test('undo brings the version before and keeps the data, also after a change that added a field', only, async () => {
  await up();
  await w.add('before the change');
  assert.equal(await undo(), 409, 'nothing to undo yet');
  await team('take');
  inCopy('page.txt', 'version two');
  inCopy('src/lib/expenses.ts', onOpen("ALTER TABLE expenses ADD COLUMN note TEXT NOT NULL DEFAULT ''"));
  const answer = await team('hand-in');
  assert.equal(answer.code, 0, answer.text);
  await w.add('after the change');
  assert.equal((await state()).undo, 'undo');

  const leave = visitor();
  assert.equal(await undo(), 200);
  const seen = await leave();
  assert.ok(seen.longest < 10000, `${seen.longest} ms`);
  assert.deepEqual(seen.wrong, []);
  assert.equal(await page(), 'version one');
  assert.deepEqual(await days(), ['after the change', 'before the change']);
  await w.add('after the undo');
  assert.equal((await state()).undo, 'redo');
  // It holds over a restart, and the change can come back.
  await w.end();
  w.start();
  await w.up();
  assert.equal(await page(), 'version one');
  assert.equal(await undo(), 200);
  assert.equal(await page(), 'version two');
  assert.equal((await state()).undo, 'undo');
  assert.equal((await days()).length, 3);

  // One step back, not two: after the next change it is that one which goes.
  await team('take');
  inCopy('page.txt', 'version three');
  await team('hand-in');
  assert.equal(await undo(), 200);
  assert.equal(await page(), 'version two');

  // A version that does not come up again leaves things as they were.
  fs.writeFileSync(w.file('.stack/versions/3/server.js'), 'process.exit(1);\n');
  assert.equal(await undo(), 500);
  assert.equal(await page(), 'version two');
  assert.equal((await days()).length, 3);
});

test('a version that goes wrong later can still be undone, also after a restart', only, async () => {
  await up();
  await team('take');
  inCopy('page.txt', 'version two');
  inCopy('server.js', ofCopy('server.js').replace('  res.writeHead(answer.status,', "  if (route === '/' && fs.existsSync('../../wrong')) answer = new Response('<html><head></head><body>gone wrong</body></html>', { status: 500, headers: { 'content-type': 'text/html' } });\n  res.writeHead(answer.status,"));
  const answer = await team('hand-in');
  assert.equal(answer.code, 0, answer.text);
  w.write('.stack/wrong', '');
  await w.end();
  w.start();
  await w.up();
  const wrong = await w.call('/', { headers: { accept: 'text/html' } });
  assert.equal(wrong.s, 500);
  assert.match(wrong.d, /_stack\/bar\.js/);
  assert.equal(await undo(), 200);
  assert.equal(await page(), 'version one');
});

test('a new release waits while a change of the team is in', only, async () => {
  await up();
  await team('take');
  inCopy('page.txt', 'the team\'s');
  await team('hand-in');
  await w.end();
  w.write('app/page.txt', 'the release');
  w.commit();
  const again = async () => { w.start(); await w.up(); };
  await again();
  await w.until('it says so', async () => /release waits/.test(w.log));
  assert.equal(await page(), 'the team\'s');
  // With the change undone there is none in the way any more.
  assert.equal(await undo(), 200);
  await w.end();
  await again();
  await w.until('the release is in', async () => await page() === 'the release');
  assert.equal((await state()).undo, null, 'a release is not undone from the bar');

  // One that cannot be built is not tried for ever, and the app runs on meanwhile.
  await w.end();
  w.write('app/build.js', 'process.exit(1);\n');
  w.commit();
  for (let i = 1; i <= 4; i += 1) {
    await again();
    await w.until('it was tried or left', async () => (w.log.match(/release (could not be taken|is left)/g) || []).length === i);
    assert.equal(await page(), 'the release');
    await w.end();
  }
  assert.equal(w.log.match(/release could not be taken/g).length, 3);
});

test('the one that started last holds the disk', only, async () => {
  await up();
  await team('take');
  inCopy('page.txt', 'version two');
  // The pod of before goes on for half a minute beside the new one. This is the new one's mark.
  const answer = team('hand-in');
  await w.until('it is at work', async () => (await state()).busy);
  fs.writeFileSync(w.file('.stack/holder'), 'another pod');
  assert.match((await answer).last, /^refused: .*started again/);
  assert.equal(w.state().running, 1);
});

test('killed at any step of a change, it comes back whole, with the version before or after', { ...only, timeout: 900000 }, async (t) => {
  w = world(3000, { fromStackRun: true });
  const again = async () => { w.start({}, require.resolve('./kill-at.js')); await w.up(); };
  await again();
  const names = [];
  let text = await page();
  for (const what of ['hand-in', 'undo']) {
    for (let step = 1, killed = true; killed; step += 1) {
      const here = `${what}, killed at step ${step}`;
      names.push(`day ${names.length + 1}`);
      await w.add(names.at(-1));
      let next = `version ${names.length}`;
      if (what === 'hand-in') {
        await team('take');
        inCopy('page.txt', next);
      } else next = fs.readFileSync(w.file(`.stack/versions/${w.state().other}/page.txt`), 'utf8');

      w.write('kill-at', String(step));
      const asked = what === 'hand-in' ? team('hand-in') : undo().catch(() => w.gone);
      killed = await Promise.race([w.gone.then(() => true), asked.then(() => false)]);
      fs.rmSync(w.file('kill-at'));
      // It comes back by itself. Every other time only the program died and left the app's programs behind, as in a crash.
      if (step % 2) await w.end(); else await w.kill();
      await again();

      const answer = await asked;
      const now = await page();
      if (killed) assert.ok(now === text || now === next, `${here}: ${now}`);
      else assert.equal(now, next, here);
      if (what === 'hand-in') assert.equal(answer.code === 0, now === next, `${here}: said "${answer.last}", runs "${now}"`);
      assert.deepEqual(await days(), [...names].sort(), here);
      const { running, other } = w.state();
      await w.until(`${here}: nothing is left lying about`, async () => String(fs.readdirSync(w.file('.stack')).sort()) === 'data,holder,state.json,versions'
        && String(fs.readdirSync(w.file('.stack/versions')).sort()) === String([running, other].filter(Boolean).sort()), 10);
      assert.deepEqual(fs.readdirSync(w.file('.stack/data')), ['expenses.db'], here);
      text = now;
      if (!killed) t.diagnostic(`${what}: ${step - 1} steps`);
    }
  }
});
