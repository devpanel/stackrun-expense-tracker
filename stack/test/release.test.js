'use strict';
// release.js in a copy of this repository, with a history, a name and mistakes of its own.
const test = require('node:test');
const assert = require('node:assert');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..', '..');
const run = (command, cwd, ...args) => spawnSync(command, args, { cwd, encoding: 'utf8' });
// The folder can belong to somebody else: README.md hands it to a container.
const git = (cwd, ...args) => {
  const r = run('git', cwd, '-c', 'safe.directory=*', '-c', 'user.name=Marlowe Quill', '-c', 'user.email=marlowe@maker.test', '-c', 'core.autocrlf=false', ...args);
  assert.equal(r.status, 0, r.stderr);
  return r.stdout.trim();
};

let dir;
const release = (...args) => {
  const { status, stdout, stderr } = run(process.execPath, dir, 'release.js', ...args);
  return { status, said: stdout + stderr };
};
const write = (file, text) => {
  fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
  fs.writeFileSync(path.join(dir, file), text);
};
const commit = (words) => { git(dir, 'add', '-A'); git(dir, 'commit', '-qm', words); };

test.beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'release-'));
  for (const file of git(ROOT, 'ls-files', '-z', '--cached', '--others', '--exclude-standard').split('\0').filter(Boolean)) {
    if (fs.existsSync(path.join(ROOT, file))) write(file, fs.readFileSync(path.join(ROOT, file)));
  }
  git(dir, 'init', '-q', '-b', 'main');
  commit('The release before');
  git(dir, 'update-ref', 'refs/remotes/origin/main', 'HEAD');
  git(dir, 'checkout', '-qb', 'develop');
  write('stack/more.js', '// one\n');
  commit('Something Marlowe tried');
  write('stack/more.js', '// two\n');
  commit('And tried again');
});
test.afterEach(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 }));

test('a release is one commit with a neutral author', () => {
  const before = git(dir, 'rev-parse', 'HEAD');
  const { status, said } = release('1.1.0');
  assert.equal(status, 0, said);
  assert.equal(git(dir, 'rev-list', '--count', 'origin/main..v1.1.0'), '1');
  assert.equal(git(dir, 'log', '-1', '--format=%B', 'v1.1.0').trim(), 'Expense tracker 1.1.0');
  for (const who of ['%an <%ae>', '%cn <%ce>']) assert.equal(git(dir, 'log', '-1', `--format=${who}`, 'v1.1.0'), 'StackRun <release@stackrun.invalid>');
  // The hour of the day says where somebody sits.
  assert.match(git(dir, 'log', '-1', '--format=%ai %ci', 'v1.1.0'), /^\S+ \S+ \+0000 \S+ \S+ \+0000$/);
  assert.equal(git(dir, 'cat-file', '-t', 'v1.1.0'), 'commit');

  // What it holds: the app as it is now, and nothing that is only for its makers.
  assert.equal(git(dir, 'show', 'v1.1.0:stack/more.js'), '// two');
  const held = git(dir, 'ls-tree', '-r', '--name-only', 'v1.1.0').split('\n');
  for (const file of ['README.md', '.devpanel/beside.sh', 'app/package-lock.json', 'app/src/app/page.tsx', 'stack/main.js', 'team/paperclip-app', 'team/company/.paperclip.yaml']) assert.ok(held.includes(file), file);
  assert.deepEqual(held.filter((file) => /whole|release|MAKING/.test(file)), []);
  assert.equal(git(dir, 'ls-tree', 'v1.1.0', '.devpanel/').includes(git(dir, 'ls-tree', 'HEAD', '.devpanel/beside.sh')), true, 'a program stays one that can be run');

  // It touches neither the branch nor the files somebody works on, and pushes nothing: it says how.
  assert.equal(git(dir, 'rev-parse', 'HEAD'), before);
  assert.equal(git(dir, 'status', '--porcelain'), '');
  assert.match(said, new RegExp(`git push origin v1\\.1\\.0 ${git(dir, 'rev-parse', 'v1.1.0')}:refs/heads/main`));
});

test('refuses a file that is not on the list and a file that looks like a key', () => {
  const key = `sk-ant-api03-${'a1B2'.repeat(8)}`;
  const planted = {
    'notes/idea.md': ['is not on the list', 'an idea\n'],
    'app/src/lib/ask.ts': ['line 2 looks like a key', `// ask\nconst key = "${key}";\n`],
    'app/src/lib/pem.ts': ['line 1 looks like a key', `-----BEGIN ${'PRIVATE'} KEY-----\n`],
    'team/company/tasks/first-wish/TASK.md': ['line 1 names a run or a company', '1f0c9a52-7a1e-4f0b-9c3d-2b6f0d9e8a71\n'],
    'stack/where.js': ['line 1 names an address of an app', `// https://dev-0a1b2c-3d4e5f-abcdefghijkl.${'apps-example'}.click\n`],
    'app/README.md': ['line 3 names a person', 'The app\n\nAsk Marlowe Quill.\n'],
    'app/src/lib/mail.ts': ['line 1 names a person', '// someone@company.test\n'],
    'stack/path.js': ['line 1 names a folder of somebody\'s computer', `// ${'C:'}/Users/someone/work\n`],
  };
  for (const [file, [, text]] of Object.entries(planted)) write(file, text);
  commit('Everything one can forget');
  const { status, said } = release('1.1.0');
  assert.equal(status, 1);
  for (const [file, [why]] of Object.entries(planted)) assert.ok(said.includes(`${file}: ${why}`), `${file}: ${why}\n${said}`);
  assert.equal(said.trim().split('\n').length, Object.keys(planted).length + 1, said);
  assert.ok(!said.includes(key), 'a key is not said aloud');
  assert.equal(git(dir, 'tag'), '');
});

test('refuses what is not committed, a version that is there already and one that holds nothing new', () => {
  write('stack/more.js', '// three\n');
  assert.match(release('1.1.0').said, /refused: stack\/more\.js is not committed/);
  commit('Three');
  for (const version of [undefined, '1.1', 'v1.1.0', '1.1.0;x']) assert.match(release(...(version ? [version] : [])).said, /refused: which version/);
  assert.equal(release('1.1.0').status, 0);
  assert.match(release('1.1.0').said, /refused: v1\.1\.0 is there already/);
  git(dir, 'update-ref', 'refs/remotes/origin/main', 'v1.1.0');
  assert.match(release('1.1.1').said, /refused: nothing is new since the last release/);
  assert.equal(git(dir, 'tag'), 'v1.1.0');
});
