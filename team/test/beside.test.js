// .devpanel/beside.sh with a repository on this machine in the place of GitHub's.
import test from 'node:test';
import assert from 'node:assert';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..', '..');
const slash = (p) => p.replace(/\\/g, '/');
const posix = (p) => slash(p).replace(/^([A-Za-z]):/, (_, d) => `/${d.toLowerCase()}`);
const git = (at, ...args) => {
  const r = spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.test', '-C', at, ...args], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  return r.stdout.trim();
};

let dir;
let app;
let github;
test.beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'beside-'));
  app = path.join(dir, 'app');
  github = path.join(dir, 'github');
  fs.cpSync(path.join(ROOT, 'team'), path.join(app, 'team'), { recursive: true });
  fs.mkdirSync(path.join(github, 'scripts'), { recursive: true });
  git(github, 'init', '-q');
});
test.afterEach(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 }));

// A version of paperclip-app that says how it was started. Returns its commit.
function version(name) {
  fs.writeFileSync(path.join(github, 'scripts', 'run.sh'), `echo "${name} APP_ROOT=$APP_ROOT PORT=$PORT URL=$PAPERCLIP_PUBLIC_URL DIR=$PAPERCLIP_TEAM_DIR WORK=$PAPERCLIP_TEAM_WORK HOME_OF=$PAPERCLIP_TEAM_HOME OWN_KEY=$PAPERCLIP_TEAM_OWN_KEY IN=$PWD"\n`);
  git(github, 'add', '.');
  git(github, 'commit', '-q', '-m', name);
  return git(github, 'rev-parse', 'HEAD');
}
const pin = (commit) => fs.writeFileSync(path.join(app, 'team', 'paperclip-app'), `${commit}\n`);

// What DevPanel gives the container.
const env = () => ({
  ...process.env, APP_ROOT: posix(app), PORT: '3000', DP_HOSTNAME: 'app.example.test', DP_BESIDE_HOSTNAME: 'cs-app.example.test',
  GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: `url.file:///${slash(github).replace(/^\//, '')}.insteadOf`, GIT_CONFIG_VALUE_0: 'https://github.com/devpanel/paperclip-app',
});

// Git Bash has no sessions of processes: there, only what needs none is tried. In the image all of it is.
const WINDOWS = process.platform === 'win32';

// `away`: how many times GitHub does not answer. A wait of the script ends at once here. `settings`: more of the container's.
function beside({ away = 0, settings = {} } = {}) {
  const bin = path.join(dir, 'bin');
  fs.mkdirSync(bin, { recursive: true });
  fs.writeFileSync(path.join(bin, 'sleep'), `#!/bin/bash\necho x >> "${posix(dir)}/waits"\n[ "$(wc -l < "${posix(dir)}/waits")" -lt ${away} ] || mv "${posix(github)}.away" "${posix(github)}" 2> /dev/null\nexit 0\n`, { mode: 0o755 });
  if (WINDOWS) for (const [name, does] of [['setsid', 'exec "$@"'], ['pkill', 'exit 1'], ['pgrep', 'exit 1']]) fs.writeFileSync(path.join(bin, name), `#!/bin/bash\n${does}\n`, { mode: 0o755 });
  fs.rmSync(path.join(dir, 'waits'), { force: true });
  if (away) fs.renameSync(github, `${github}.away`);
  const r = spawnSync('bash', ['-c', `export PATH="${posix(bin)}:$PATH"; bash "${slash(path.join(ROOT, '.devpanel', 'beside.sh'))}"; sleep 0`], {
    encoding: 'utf8',
    timeout: 60000,
    env: { ...env(), ...settings },
  });
  const waits = fs.existsSync(path.join(dir, 'waits')) ? fs.readFileSync(path.join(dir, 'waits'), 'utf8').length / 2 - 1 : 0;
  return { log: r.stdout + r.stderr, waits };
}

test('starts the pinned paperclip-app in .team, with the team and both addresses', () => {
  pin(version('one'));
  version('two');
  const { log } = beside();
  const at = posix(app);
  assert.match(log, new RegExp(`^one APP_ROOT=${at}/.team/paperclip PORT=3100 URL=https://cs-app.example.test DIR=${at}/team/company WORK=${at}/.team/work/app HOME_OF=https://app.example.test OWN_KEY=off IN=${at}/.team/paperclip$`, 'm'));
  assert.match(fs.readFileSync(path.join(app, '.team', 'paperclip', '.logs', 'paperclip.log'), 'utf8'), /^one /m);
  assert.deepEqual(fs.readdirSync(app).sort(), ['.team', 'team']);
  // A trial takes no key of its owner's own, unless the stack is told so in one word.
  for (const [set, taken] of [['on', 'on'], ['', 'off'], ['false', 'off'], ['OFF', 'off']]) {
    assert.match(beside({ settings: { PAPERCLIP_TEAM_OWN_KEY: set } }).log, new RegExp(` OWN_KEY=${taken} `), `"${set}"`);
  }
});

test('fetches a version once, waits for GitHub, and takes the next one over what is there', () => {
  pin(version('one'));
  let run = beside({ away: 3 });
  assert.match(run.log, /^one /m);
  assert.equal(run.waits, 3);
  const kept = path.join(app, '.team', 'paperclip', '.paperclip', 'auth.secret');
  fs.mkdirSync(path.dirname(kept));
  fs.writeFileSync(kept, 'kept');

  // A stack that wakes up while GitHub does not answer.
  fs.renameSync(github, `${github}.gone`);
  run = beside();
  assert.match(run.log, /^one /m);
  assert.equal(run.waits, 0);
  fs.renameSync(`${github}.gone`, github);

  // Cut off in the middle of the next fetch: git leaves its lock behind.
  pin(version('two'));
  fs.writeFileSync(path.join(app, '.team', 'paperclip', '.git', 'index.lock'), '');
  assert.match(beside().log, /^two /m);
  assert.equal(fs.readFileSync(kept, 'utf8'), 'kept');
});

test('an invitation that Paperclip prints stays out of the log and of the output', () => {
  fs.writeFileSync(path.join(github, 'scripts', 'run.sh'), `printf 'Invite URL: \\033[36mhttps://cs-app.example.test/invite/${'pcp'}_bootstrap_0123-made-up\\033[39m\\nand on\\n'\n`);
  git(github, 'add', '.');
  git(github, 'commit', '-q', '-m', 'invites');
  pin(git(github, 'rev-parse', 'HEAD'));
  for (const text of [beside().log, fs.readFileSync(path.join(app, '.team', 'paperclip', '.logs', 'paperclip.log'), 'utf8')]) {
    assert.match(text, /Invite URL.*\/invite\/\*\*\*/);
    assert.match(text, /^and on$/m);
    assert.doesNotMatch(text, /pcp_bootstrap/);
  }
});

test('told to stop, it tells Paperclip once and waits until that is done', { skip: WINDOWS && 'needs the image' }, async () => {
  // As the real one: started by npm, which hands the word on; the first word is heard, the second ends it.
  fs.mkdirSync(path.join(github, 'node_modules', '.bin'), { recursive: true });
  fs.writeFileSync(path.join(github, 'node_modules', '.bin', 'paperclipai'), "process.once('SIGTERM', () => setTimeout(() => { console.log('Paperclip stopped'); process.exit(0); }, 1500)); setInterval(() => {}, 1000); console.log('Paperclip is up');");
  fs.writeFileSync(path.join(github, 'npm.js'), "const child = require('child_process').spawn('node', [process.cwd() + '/node_modules/.bin/paperclipai'], { stdio: 'inherit' }); process.on('SIGTERM', () => child.kill('SIGTERM')); child.on('exit', () => process.exit(0));");
  fs.mkdirSync(path.join(github, 'scripts'), { recursive: true });
  fs.writeFileSync(path.join(github, 'scripts', 'run.sh'), 'while true; do node npm.js; sleep 10; done\n');
  git(github, 'add', '-f', '.');
  git(github, 'commit', '-q', '-m', 'stops');
  pin(git(github, 'rev-parse', 'HEAD'));
  // DevPanel's loop tells the whole group.
  const child = spawn('bash', [path.join(ROOT, '.devpanel', 'beside.sh')], { detached: true, env: env(), stdio: ['ignore', 'pipe', 'pipe'] });
  let log = '';
  child.stdout.on('data', (part) => { log += part; });
  child.stderr.on('data', (part) => { log += part; });
  const ended = new Promise((ok) => child.on('exit', ok));
  for (const end = Date.now() + 20000; !/is up/.test(log) && Date.now() < end;) await new Promise((ok) => setTimeout(ok, 50));
  process.kill(-child.pid, 'SIGTERM');
  await ended;
  assert.match(fs.readFileSync(path.join(app, '.team', 'paperclip', '.logs', 'paperclip.log'), 'utf8'), /is up\nPaperclip stopped\n$/);
  assert.equal(spawnSync('pgrep', ['-f', 'npm.js|scripts/run.sh']).status, 1, 'nothing of it is left');
});

const company = path.join(ROOT, 'team', 'company');
const names = () => fs.readdirSync(path.join(company, 'agents')).map((slug) => /^name: (.+)$/m.exec(fs.readFileSync(path.join(company, 'agents', slug, 'AGENTS.md'), 'utf8'))[1]).sort();

test('the team is one of five, on the one model of the key, and nobody in it hires', () => {
  const yaml = fs.readFileSync(path.join(company, '.paperclip.yaml'), 'utf8');
  assert.deepEqual(names(), ['Architect', 'CEO', 'Developer', 'Independent code reviewer', 'QA tester']);
  assert.deepEqual(yaml.match(/model: .+/g), Array(5).fill('model: claude-haiku-5-5'));
  assert.equal(yaml.match(/canCreateAgents: false/g).length, 5);
  // What an agent runs shares its container's memory with Paperclip, and a hand-in can take long.
  assert.equal(yaml.match(/npm_config_node_options: .*--max-old-space-size=1024/g).length, 5);
  assert.equal(yaml.match(/BASH_DEFAULT_TIMEOUT_MS: .*"600000"/g).length, 5);
  // Every word in {{ }} is one that paperclip-app fills in.
  const words = fs.readdirSync(company, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).flatMap((e) => fs.readFileSync(path.join(e.parentPath, e.name), 'utf8').match(/{{\w+}}/g) ?? []);
  assert.deepEqual([...new Set(words)].sort(), ['{{app}}', '{{connection}}', '{{grant}}']);
});

test('the first task has a line for each of the team, says who gets what one writes, and leads to the page that shows them', () => {
  const text = fs.readFileSync(path.join(company, 'tasks', 'first-wish', 'TASK.md'), 'utf8');
  assert.deepEqual([...text.matchAll(/^- \*\*(.+?)\*\*/gm)].map((line) => line[1]).sort(), names());
  assert.match(text, /^- \*\*CEO\*\* gets what you write below, gives the others their part/m);
  // Paperclip itself puts the company's prefix in front, whatever it is.
  assert.match(text, /\]\(\/agents\/all\)/);
});

test('the team tries a copy where only its own stack reaches it, and compares it with the version it was taken from', () => {
  const told = (slug) => fs.readFileSync(path.join(ROOT, 'team', 'company', 'agents', slug, 'AGENTS.md'), 'utf8');
  assert.match(told('qa-tester'), /`[^`]*npm run dev -- [^`]*--hostname 127\.0\.0\.1`/);
  // Where stack/team.sh notes it.
  assert.match(told('code-reviewer'), /\/var\/www\/html\/\.team\/work\/from`/);
});
