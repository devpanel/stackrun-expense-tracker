'use strict';
// A product repository in a folder of its own with the real stack/ at work in it. Its app is small and quick to build: the
// real app's handlers and database, with a few lines in place of Next.js. Linux only, as DevPanel's image: README.md
// says how to run it there.
const { execFileSync, spawn } = require('node:child_process');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { seal } = require('../ticket.js');

const REPO = path.join(__dirname, '../..');

// Its packages are folders beside it, so that npm needs no network.
const withPackages = (...names) => {
  const each = (f) => Object.fromEntries(names.flatMap(f));
  const all = { name: 'small', version: '1.0.0', dependencies: each((name) => [[name, `file:${name}`]]) };
  return {
    'package.json': JSON.stringify({ ...all, type: 'module', scripts: { test: 'node test.js', build: 'node build.js', start: 'node server.js' } }),
    'package-lock.json': JSON.stringify({
      name: 'small', version: '1.0.0', lockfileVersion: 3, packages: { '': all, ...each((name) => [[name, { version: '1.0.0' }], [`node_modules/${name}`, { resolved: name, link: true }]]) },
    }),
    ...each((name) => [[`${name}/package.json`, JSON.stringify({ name, version: '1.0.0' })]]),
  };
};

const FILES = {
  ...withPackages('one'),
  'page.txt': 'version one',
  'test.js': "console.log('tests are good');\n",
  'build.js': "import fs from 'node:fs';\nfs.mkdirSync('.next', { recursive: true });\nfs.copyFileSync('page.txt', '.next/page.txt');\n",
  'server.js': `import fs from 'node:fs';
import http from 'node:http';
import * as api from './src/lib/handlers.ts';
const page = fs.readFileSync('.next/page.txt', 'utf8');
http.createServer(async (req, res) => {
  const parts = [];
  for await (const part of req) parts.push(part);
  const request = new Request('http://app' + req.url, { method: req.method, ...(parts.length && { body: Buffer.concat(parts) }) });
  const [route, id] = [req.url.split('?')[0], req.url.split('/')[3]];
  let answer;
  if (route === '/') answer = new Response('<html><head></head><body>' + page + '</body></html>', { headers: { 'content-type': 'text/html' } });
  else if (route === '/env') answer = Response.json(process.env);
  else if (route === '/pid') answer = Response.json(process.pid);
  else if (route === '/api/health') answer = api.handleHealth(request);
  else if (route === '/api/summary') answer = api.handleSummary(request);
  else if (id) answer = await (req.method === 'PUT' ? api.handleUpdateExpense(request, id) : api.handleDeleteExpense(id));
  else if (route === '/api/expenses') answer = await (req.method === 'POST' ? api.handleCreateExpense(request) : api.handleListExpenses(request));
  else answer = new Response('no', { status: 404 });
  res.writeHead(answer.status, Object.fromEntries(answer.headers)).end(Buffer.from(await answer.arrayBuffer()));
}).listen(Number(process.env.PORT), process.argv[process.argv.indexOf('--hostname') + 1]);
`,
};

// fromStackRun: a stack from StackRun, and whoever calls is the person it belongs to.
function world(port, { fromStackRun = false } = {}) {
  const hash = fromStackRun ? 'a'.repeat(64) : '';
  const cookie = fromStackRun && `stack_visit=${seal(hash, { z: Date.now() + 3600000, p: 'https://stackrun.example.test/trials/1', d: 'https://stackrun.example.test/team' }, 'stackrun app cookie v1')}`;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'stack-'));
  const git = (...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.test', '-c', 'init.defaultBranch=main', ...args], { cwd: dir, stdio: 'pipe' });
  const w = { dir, port, log: '' };
  w.file = (name) => path.join(dir, name);
  w.write = (name, text) => { fs.mkdirSync(path.dirname(w.file(name)), { recursive: true }); fs.writeFileSync(w.file(name), text); };
  w.state = () => JSON.parse(fs.readFileSync(w.file('.stack/state.json'), 'utf8'));
  w.commit = () => { git('add', '-A'); git('commit', '-qm', 'x'); };

  for (const name in FILES) w.write(`app/${name}`, FILES[name]);
  fs.cpSync(path.join(REPO, 'app/src/lib'), w.file('app/src/lib'), { recursive: true });
  fs.copyFileSync(path.join(REPO, '.gitignore'), w.file('.gitignore'));
  fs.cpSync(path.join(REPO, 'stack'), w.file('stack'), { recursive: true });
  git('init', '-q');
  w.commit();

  // `require`: a file that is loaded into the program first.
  w.start = (env = {}, require) => {
    const child = spawn(process.execPath, [...(require ? ['--require', require] : []), 'stack/main.js'], {
      cwd: dir, env: { PATH: process.env.PATH, HOME: process.env.HOME, PORT: port, DP_HOSTNAME: 'app.example.test', PAPERCLIP_OWNER_TOKEN_SHA256: hash, ...env },
    });
    child.stdout.on('data', (part) => { w.log += part; });
    child.stderr.on('data', (part) => { w.log += part; });
    w.gone = new Promise((ok) => child.on('exit', ok));
    w.child = child;
  };
  w.kill = async () => { w.child.kill('SIGKILL'); await w.gone; };
  // All programs of the app's container, as when it is killed.
  w.end = async () => {
    await w.kill();
    for (const pid of fs.readdirSync('/proc').filter((name) => /^\d+$/.test(name))) {
      try { if (fs.readlinkSync(`/proc/${pid}/cwd`).startsWith(w.file('.stack'))) process.kill(Number(pid), 'SIGKILL'); } catch { /* gone, or not ours */ }
    }
  };

  w.call = (url, { method = 'GET', headers = {}, body, to = port } = {}) => new Promise((ok, no) => {
    const req = http.request({ host: '127.0.0.1', port: to, path: url, method, headers: { ...(cookie && { cookie }), ...(body && { 'content-type': 'application/json' }), ...headers }, agent: false }, (res) => {
      let text = '';
      res.on('data', (part) => { text += part; });
      res.on('end', () => ok({ s: res.statusCode, d: text, h: res.headers, json: () => JSON.parse(text) }));
      res.on('error', no);
    });
    req.on('error', no);
    req.end(body && JSON.stringify(body));
  });
  w.until = async (what, f, seconds = 60) => {
    const end = Date.now() + seconds * 1000;
    for (;;) {
      try {
        const value = await f();
        if (value) return value;
      } catch { /* not yet */ }
      const ended = w.child.exitCode !== null;
      if (ended || Date.now() > end) throw new Error(`${ended ? 'the program ended' : `not in ${seconds} s`}: ${what}\n${w.log.slice(-1500)}`);
      await new Promise((ok) => setTimeout(ok, 25));
    }
  };
  w.up = () => w.until('the app answers', async () => (await w.call('/api/health')).s === 200);
  w.add = async (description, date = '2026-01-15') => {
    const made = await w.call('/api/expenses', { method: 'POST', body: { date, description, category: 'Food', amountCents: 1250 } });
    if (made.s !== 201) throw new Error(`not added: ${made.s} ${made.d}`);
    return made.json();
  };
  w.list = async (month) => (await w.call(`/api/expenses?month=${month}`)).json().expenses;
  return w;
}

module.exports = { world, withPackages };
