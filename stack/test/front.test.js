'use strict';
// The front as visitors, StackRun and DevPanel meet it: the real one, with stand-ins for the app and for the team behind
// it, and the bar's own script run in a stand-in for the browser, with a clock of its own.
const test = require('node:test');
const assert = require('node:assert');
const crypto = require('node:crypto');
const fs = require('node:fs');
const http = require('node:http');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const zlib = require('node:zlib');

// Loaded late, so that a missing file fails each test with its own name.
const seal = (...args) => require('../ticket.js').seal(...args);
const front = (...args) => require('../front.js')(...args);
const BAR = path.join(__dirname, '../bar.js');

const sha = (value) => crypto.createHash('sha256').update(value).digest('hex');
const TOKEN = 'owner-token-of-this-app';
const HASH = sha(TOKEN);
const PAGE = 'https://stackrun.example.test/trials/1';
const DOOR = 'https://stackrun.example.test/api/v1/trials/1/team';
const HOUR = 3600000;
const HOST = 'app.example.test';
const HTML = '<!DOCTYPE html>\n<html lang="en"><head><title>Expense tracker</title></head>\n<body><h1>é</h1>\n</body></html>\n';
// What Next.js says of a file whose name changes with what is in it.
const FOREVER = 'public, max-age=31536000, immutable';
const LINE = '<script src="/_stack/bar.js" defer></script>\n</body>';

const ticket = (change, { hash = HASH, use = 'stackrun app v1' } = {}) => seal(hash, {
  t: TOKEN, z: Date.now() + HOUR, p: PAGE, d: DOOR, i: Date.now(), n: crypto.randomBytes(16).toString('base64url'), ...change,
}, use);

const listen = (server, port = 0) => new Promise((ok) => server.listen(port, '127.0.0.1', () => ok(server.address().port)));
const close = (server) => { server.closeAllConnections(); return new Promise((ok) => server.close(ok)); };

// One world for each test: the app, the team and the front, all on ports of their own.
let world;
async function open({ gate = true, hash = gate ? HASH : '' } = {}) {
  const w = { asked: [], change: { undo: null, busy: false, version: 1 }, undone: 'done', phase: 'running' };
  world = w;
  w.app = http.createServer((req, res) => {
    let body = '';
    req.on('data', (part) => { body += part; });
    req.on('end', () => {
      w.asked.push({ url: req.url, headers: req.headers, body });
      const html = { 'content-type': 'text/html; charset=utf-8', etag: 'W/"abc"', 'x-of-the-app': 'yes' };
      if (req.url === '/script.js') return res.writeHead(200, { 'content-type': 'text/javascript', 'content-encoding': 'gzip' }).end(zlib.gzipSync('x()'));
      if (req.url === '/download') return res.writeHead(200, { ...html, 'content-disposition': 'attachment' }).end(HTML);
      if (req.url === '/not-there') return res.writeHead(404, html).end(HTML);
      if (req.url.startsWith('/_next/static/')) return res.writeHead(200, { 'content-type': 'text/css', 'cache-control': FOREVER }).end('a{}');
      if (req.url === '/built') return res.writeHead(200, { ...html, 'cache-control': 's-maxage=31536000' }).end(HTML);
      if (req.url.startsWith('/api/')) return res.writeHead(200, { 'content-type': 'application/json' }).end('{"ok":true}');
      return res.writeHead(200, html).end(HTML);
    });
  });
  w.app.on('upgrade', (req, socket) => {
    w.asked.push({ url: req.url, headers: req.headers });
    socket.on('error', () => {});
    socket.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n\r\n');
    socket.pipe(socket);
  });
  w.appPort = await listen(w.app);
  // The team's container: Paperclip's program can be away while the port still answers, or nothing answers at all.
  w.team = { loaded: true, key: 'included', trouble: null };
  w.paperclip = 200;
  w.teamServer = http.createServer((req, res) => {
    w.teamAsked = req;
    if (req.url === '/api/health') return res.writeHead(w.paperclip).end('{}');
    assert.equal(req.url, '/_stackrun/team');
    return res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(w.team));
  });
  w.teamPort = await listen(w.teamServer);
  const app = {
    get phase() { return w.phase; },
    port: async () => {
      if (w.phase === 'broken') throw new Error('no port');
      return w.phase === 'running' ? w.appPort : null;
    },
    change: () => w.change,
    undo: async () => { w.undos = (w.undos || 0) + 1; return w.undone; },
  };
  w.start = async () => {
    w.front = front({ app, teamPort: w.teamPort, hash });
    w.port = await listen(w.front);
  };
  await w.start();
  w.call = (url, { method = 'GET', headers = {}, body } = {}) => new Promise((ok, no) => {
    const req = http.request({ port: w.port, path: url, method, headers, agent: false }, (res) => {
      const parts = [];
      res.on('data', (part) => parts.push(part));
      res.on('end', () => { const raw = Buffer.concat(parts); ok({ s: res.statusCode, h: res.headers, raw, d: String(raw) }); });
    });
    req.on('error', no);
    req.end(body);
  });
  w.enter = async (change) => (await w.call(`/_stack/enter?t=${ticket(change)}`)).h['set-cookie'][0].split(';')[0];
  return w;
}
const browser = { accept: 'text/html,application/xhtml+xml,*/*;q=0.8', 'accept-encoding': 'gzip, br', 'sec-fetch-dest': 'document' };

test.beforeEach(() => process.chdir(fs.mkdtempSync(path.join(os.tmpdir(), 'front-'))));
test.afterEach(async () => {
  for (const server of [world?.front, world?.app, world?.teamServer]) if (server?.listening) await close(server);
  world = null;
});

// A browser as far as the bar uses it. Its clock moves only when the test says; what it fetches comes from the real front.
function visit(w, cookie) {
  const page = { reloads: 0 };
  let now = 0;
  let timers = [];
  let ids = 0;
  let pending = 0;
  const element = (tag) => ({
    tag, children: [], attributes: {}, listeners: {}, textContent: '', className: '', hidden: false, isConnected: false,
    setAttribute(name, value) { this.attributes[name] = String(value); },
    append(...more) { this.children.push(...more); },
    addEventListener(name, f) { this.listeners[name] = f; },
    attachShadow() { this.shadow = element('#shadow'); return this.shadow; },
    focus() {},
  });
  const root = element('html');
  root.insertBefore = (node) => { node.isConnected = true; root.children.push(node); };
  const context = {
    document: { documentElement: root, readyState: 'complete', visibilityState: 'visible', adoptedStyleSheets: [], createElement: element, addEventListener() {} },
    CSSStyleSheet: class { replaceSync() {} },
    ResizeObserver: class { observe() {} },
    location: { reload: () => { page.reloads += 1; } },
    performance: { now: () => now },
    AbortSignal: { timeout: () => undefined },
    addEventListener() {},
    setTimeout: (f, ms) => { ids += 1; timers.push({ id: ids, at: now + ms, f }); return ids; },
    clearTimeout: (id) => { timers = timers.filter((timer) => timer.id !== id); },
    fetch: async (url, { method } = {}) => {
      pending += 1;
      try {
        const answer = await w.call(url, { method, headers: { cookie, 'sec-fetch-site': 'same-origin' } });
        return { ok: answer.s < 300, status: answer.s, json: async () => JSON.parse(answer.d) };
      } finally {
        pending -= 1;
      }
    },
  };
  context.window = context;
  context.top = context;
  const settle = async () => { do await new Promise((ok) => setImmediate(ok)); while (pending); await new Promise((ok) => setImmediate(ok)); };
  page.open = async () => {
    vm.runInNewContext(fs.readFileSync(BAR, 'utf8'), context);
    await page.pass(1);
  };
  // Lets the seconds pass, one timer after another.
  page.pass = async (seconds) => {
    const until = now + seconds * 1000;
    for (;;) {
      await settle();
      timers.sort((a, b) => a.at - b.at);
      if (!timers.length || timers[0].at > until) break;
      const next = timers.shift();
      now = next.at;
      next.f();
    }
    now = until;
  };
  const shown = (node) => (node.hidden ? [] : [node, ...node.children.flatMap(shown), ...(node.shadow ? shown(node.shadow) : [])]);
  page.text = () => shown(root).map((node) => node.textContent).filter(Boolean).join(' | ');
  page.links = () => shown(root).map((node) => node.href).filter(Boolean);
  page.find = (words) => shown(root).find((node) => /^(a|button)$/.test(node.tag) && node.textContent === words);
  page.press = async (words) => { page.find(words).listeners.click(); await settle(); };
  return page;
}

test('without a ticket there is no app', async () => {
  const w = await open();
  const home = await w.call('/', { headers: browser });
  // DevPanel waits for 200 or 404 when it wakes an app.
  assert.equal(home.s, 200);
  assert.match(home.d, /Open this app from StackRun/);
  assert.doesNotMatch(home.d, /expense/i);
  assert.equal(home.h['cache-control'], 'no-store');
  for (const url of ['/api/expenses?month=2026-12', '/_next/static/a.js', '/x', '/_stack/state', '//', '/?a=b/../api']) {
    const answer = await w.call(url, { headers: browser });
    assert.equal(answer.s, url.startsWith('/?') ? 200 : 403, url);
    assert.doesNotMatch(answer.d, /<h1>é|"ok"/, url);
  }
  const socket = await upgrade(w, '');
  assert.doesNotMatch(socket, /101/);
  assert.deepEqual(w.asked, []);
  // Once somebody came with a ticket, the page can name the trial's own page.
  await w.enter();
  assert.match((await w.call('/')).d, /href="https:&#47;&#47;stackrun\.example\.test&#47;trials&#47;1"|href="https:\/\/stackrun\.example\.test\/trials\/1"/);
  assert.deepEqual(w.asked, []);
});

test('a ticket works once, for a minute, at its own address', async () => {
  const w = await open();
  const good = ticket();
  const first = await w.call(`/_stack/enter?t=${good}`);
  assert.equal(first.s, 303);
  assert.equal(first.h.location, '/');
  assert.equal(first.h['cache-control'], 'no-store');
  assert.equal(first.h['referrer-policy'], 'no-referrer');
  const [cookie] = first.h['set-cookie'];
  for (const word of ['HttpOnly', 'Secure', 'SameSite=Lax', 'Path=/']) assert.match(cookie, new RegExp(`; ${word}(;|$)`));
  assert.doesNotMatch(cookie, /Domain/i);
  assert.match((await w.call('/', { headers: { cookie: cookie.split(';')[0] } })).d, /<h1>é/);

  const minute = 60000;
  const refused = {
    'used before': good,
    'too old, both clocks at their worst': ticket({ i: Date.now() - 2 * minute - 1000 }),
    'from the future': ticket({ i: Date.now() + minute + 5000 }),
    'for the team\'s address': ticket({}, { use: 'stackrun enter v1' }),
    'of another stack': ticket({ t: 'another-token' }, { hash: sha('another-token') }),
    'made from the app\'s settings, without the token': ticket({ t: HASH }),
    'without an end': ticket({ z: undefined }),
    'after the end': ticket({ z: Date.now() - 1 }),
    'with a page that is no page': ticket({ p: 'javascript:alert(1)' }),
    'with a door that is no page': ticket({ d: 'javascript:alert(1)' }),
    'without a random value': ticket({ n: '' }),
    'changed on the way': `${good.slice(0, -3)}abc`,
    nothing: '',
  };
  for (const [what, value] of Object.entries(refused)) {
    const answer = await w.call(`/_stack/enter?t=${value}`);
    assert.equal(answer.s, 403, what);
    assert.equal(answer.h['set-cookie'], undefined, what);
    assert.match(answer.d, /StackRun/, what);
  }
  assert.match((await w.call(`/_stack/enter?t=${good}`)).d, /href="https/, 'the way back');
  assert.equal((await w.call(`/_stack/enter?t=${ticket()}`, { method: 'POST' })).s, 405);
  // A minute old by both clocks is still good.
  assert.equal((await w.call(`/_stack/enter?t=${ticket({ i: Date.now() - 100000 })}`)).s, 303);
  // Used is used, also after a restart.
  await close(w.front);
  await w.start();
  assert.equal((await w.call(`/_stack/enter?t=${good}`)).s, 403, 'after a restart');
  // When it is not known which were used, none from before is taken.
  await close(w.front);
  fs.writeFileSync('.stack/used.json', '{');
  await w.start();
  assert.equal((await w.call(`/_stack/enter?t=${ticket()}`)).s, 403, 'with a list that cannot be read');
});

test('refused tickets fill no log: one line a minute at most, with their number', async (t) => {
  const w = await open();
  const print = t.mock.method(console, 'log', () => {});
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const refused = async (times) => { for (let i = 0; i < times; i += 1) assert.equal((await w.call('/_stack/enter?t=no')).s, 403); };
  const lines = () => print.mock.calls.map(({ arguments: [line] }) => line);
  await refused(5);
  assert.equal(lines().length, 1);
  assert.match(lines()[0], /^\[front\] 20\S+Z 1 ticket refused, the last one: not made for this app$/);
  // The rest when the minute is over, also when no more of them come.
  t.mock.timers.tick(60000);
  assert.equal(lines().length, 2);
  assert.match(lines()[1], / 4 tickets refused/);
  t.mock.timers.tick(120000);
  assert.equal(lines().length, 2);
  await refused(1);
  assert.match(lines()[2], / 1 ticket refused/);
});

test('a request that goes wrong ends alone, and the log names it without its query', async (t) => {
  const w = await open();
  const cookie = await w.enter();
  const print = t.mock.method(console, 'log', () => {});
  w.phase = 'broken';
  await assert.rejects(w.call('/api/expenses?t=a-ticket', { method: 'POST', headers: { cookie } }));
  assert.equal(print.mock.callCount(), 1);
  assert.match(print.mock.calls[0].arguments[0], /^\[front\] 20\S+Z failed: POST \/api\/expenses: no port$/);
  w.phase = 'running';
  assert.equal((await w.call('/', { headers: { cookie } })).s, 200);
});

test('a made-up cookie, one of another stack and one after the end open nothing', async () => {
  const w = await open();
  const name = (await w.enter()).split('=')[0];
  const stay = (change, hash = HASH) => seal(hash, { z: Date.now() + HOUR, p: PAGE, d: DOOR, ...change }, 'stackrun app cookie v1');
  const get = async (cookie) => (await w.call('/api/health', { headers: { cookie } })).s;
  assert.equal(await get(`${name}=${stay()}`), 200, 'the form of a good one');
  for (const [what, value] of Object.entries({
    'made up': 'v1.abc', empty: '', 'another stack': stay({}, sha('another-token')), 'after the end': stay({ z: Date.now() - 1 }), 'a ticket': ticket(),
  })) assert.equal(await get(`${name}=${value}`), 403, what);
  // A neighbour under the same parent domain can put one of its own beside ours.
  assert.equal(await get(`${name}=v1.abc; ${name}=${stay()}`), 200, 'beside one that is not ours');
  // The hour ends while the page is open.
  const short = await w.enter({ z: Date.now() + 300 });
  assert.equal(await get(short), 200);
  await new Promise((ok) => setTimeout(ok, 350));
  assert.equal(await get(short), 403, 'the end has come');
  assert.match((await w.call('/', { headers: { cookie: short } })).d, /is over/);
});

test('a damaged checksum of the owner token lets nobody in, and the log says why', async (t) => {
  const print = t.mock.method(console, 'log', () => {});
  for (const hash of [HASH.toUpperCase(), HASH.slice(1), `${HASH}\n`, 'none', ' ']) {
    print.mock.resetCalls();
    const w = await open({ hash });
    const said = print.mock.calls.map(({ arguments: [line] }) => line).join('\n');
    assert.match(said, /PAPERCLIP_OWNER_TOKEN_SHA256/, hash);
    assert.ok(!said.includes(hash.trim() || '" "'), hash);
    // Sealed with what is there: a key made of too few bytes could be guessed.
    const stay = `stack_visit=${seal(hash, { z: Date.now() + HOUR, p: PAGE, d: DOOR }, 'stackrun app cookie v1')}`;
    for (const cookie of ['', stay]) {
      const home = await w.call('/', { headers: { ...browser, cookie } });
      assert.match(home.d, /Open this app from StackRun/, hash);
      assert.equal((await w.call('/api/expenses', { headers: { cookie } })).s, 403, hash);
      assert.equal((await w.call('/_stack/state', { headers: { cookie } })).s, 403, hash);
    }
    for (const value of [ticket(), ticket({}, { hash }), ticket({ t: hash }, { hash })]) assert.equal((await w.call(`/_stack/enter?t=${value}`)).s, 403, hash);
    // DevPanel hands out what is ready, and replaces what is not.
    const ready = await w.call('/_stack/ready');
    assert.deepEqual([ready.s, ready.d], [503, '{"ready":false}'], hash);
    assert.deepEqual(w.asked, []);
    for (const server of [w.front, w.app, w.teamServer]) await close(server);
  }
});

test('the app never sees the front\'s cookie', async () => {
  const w = await open();
  const cookie = await w.enter();
  await w.call('/api/a', { headers: { cookie } });
  assert.equal(w.asked.at(-1).headers.cookie, undefined);
  await w.call('/api/b', { headers: { cookie: `a=1; ${cookie}; b=2` } });
  assert.equal(w.asked.at(-1).headers.cookie, 'a=1; b=2');
  await w.call('/x', { headers: { ...browser, cookie: `${cookie}; a=1` } });
  assert.equal(w.asked.at(-1).headers.cookie, 'a=1');
  const answer = await upgrade(w, `a=1; ${cookie}`);
  assert.match(answer, /101[^]*ping/);
  assert.equal(w.asked.at(-1).headers.cookie, 'a=1');
  assert.ok(!JSON.stringify(w.asked).includes(cookie.split('=')[1]));
});

test('a page of another site, or of another app beside this one, cannot write into the app', async () => {
  const w = await open();
  const cookie = await w.enter();
  const ask = async (method, said) => (await w.call('/api/expenses', { method, headers: { host: HOST, cookie, ...said } })).s;
  const foreign = ['https://other.example.test', `https://${HOST}.example.com`, `https://${HOST}:8443`, 'null'];
  // Safari before 16.4 says only the page's origin.
  for (const said of [{ 'sec-fetch-site': 'same-site' }, { 'sec-fetch-site': 'cross-site' }, ...foreign.map((origin) => ({ origin }))]) {
    for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) assert.equal(await ask(method, said), 403, `${method} ${JSON.stringify(said)}`);
  }
  for (const origin of foreign) assert.doesNotMatch(await upgrade(w, cookie, origin), /101/, `a socket, ${origin}`);
  assert.deepEqual(w.asked, []);
  // A link that leads here from elsewhere does, and the app's own pages write. A program does not say where it comes from.
  for (const method of ['GET', 'HEAD', 'OPTIONS']) assert.equal(await ask(method, { 'sec-fetch-site': 'cross-site', origin: foreign[0] }), 200, method);
  for (const said of [{ 'sec-fetch-site': 'same-origin' }, { 'sec-fetch-site': 'none' }, { origin: `https://${HOST}` }, {}]) assert.equal(await ask('POST', said), 200, JSON.stringify(said));
  assert.match(await upgrade(w, cookie), /101/);
  assert.match(await upgrade(w, cookie, ''), /101/, 'a program');
});

// As Chrome opens a WebSocket: with the cookie and the origin of the page, and without Sec-Fetch-Site.
function upgrade(w, cookie, origin = `https://${HOST}`) {
  return new Promise((ok) => {
    let text = '';
    const socket = net.connect(w.port, '127.0.0.1', () => socket.write(`GET /ws HTTP/1.1\r\nHost: ${HOST}\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n${cookie && `Cookie: ${cookie}\r\n`}${origin && `Origin: ${origin}\r\n`}\r\n`));
    socket.on('data', (part) => {
      if (!text) socket.write('ping');
      text += part;
      if (text.includes('ping') || !text.includes(' 101 ')) socket.destroy();
    });
    socket.on('error', () => {});
    socket.on('close', () => ok(text));
  });
}

test('a page of the app carries the bar and is otherwise as the app sent it', async () => {
  const w = await open();
  const cookie = await w.enter();
  const page = await w.call('/a?b=c', { headers: { ...browser, cookie, 'if-none-match': 'W/"abc"' } });
  assert.equal(page.s, 200);
  assert.equal(w.asked.at(-1).url, '/a?b=c');
  const [, room] = /(<style>[^<]*<\/style>)<\/head>/.exec(page.d);
  assert.match(room, /44px/);
  assert.equal(page.d, HTML.replace('</head>', `${room}</head>`).replace('</body>', LINE));
  assert.equal(Number(page.h['content-length']), page.raw.length);
  assert.equal(page.h['x-of-the-app'], 'yes');
  assert.equal(page.h.etag, undefined, 'it is another page now');
  assert.match((await w.call('/not-there', { headers: { ...browser, cookie } })).d, /bar\.js/, 'a page that says "not found"');

  // Whatever is not a page that a person opens goes through untouched, both ways.
  const asIs = await w.call('/script.js', { headers: { cookie, 'accept-encoding': 'gzip' } });
  assert.equal(String(zlib.gunzipSync(asIs.raw)), 'x()');
  assert.equal(w.asked.at(-1).headers['accept-encoding'], 'gzip');
  assert.equal((await w.call('/download', { headers: { ...browser, cookie } })).d, HTML);
  assert.equal((await w.call('/', { headers: { cookie, accept: '*/*' } })).d, HTML);
  assert.equal((await w.call('/', { headers: { ...browser, cookie, 'sec-fetch-dest': 'iframe' } })).d, HTML);
  await w.call('/api/expenses', { method: 'POST', headers: { cookie, 'content-type': 'application/json' }, body: '{"a":1}' });
  assert.equal(w.asked.at(-1).body, '{"a":1}');

  const script = await w.call('/_stack/bar.js', { headers: { cookie } });
  assert.equal(script.d, fs.readFileSync(BAR, 'utf8'));
  assert.match(script.h['content-type'], /javascript/);
  assert.equal(script.h['cache-control'], 'no-store');

  // Until the app is there, a page that opens it by itself.
  for (const [phase, words] of [['setting up', /being set up/], ['starting', /is starting/]]) {
    w.phase = phase;
    const wait = await w.call('/', { headers: { ...browser, cookie } });
    assert.equal(wait.s, 503);
    assert.match(wait.d, words);
    assert.match(wait.d, /http-equiv="refresh"/);
  }
});

test('nothing behind the gate is kept on the way, but the files that are the same for everybody', async () => {
  const w = await open();
  const cookie = await w.enter();
  const kept = async (url, headers) => (await w.call(url, { headers: { cookie, ...headers } })).h['cache-control'];
  assert.equal(await kept('/built', browser), 'private, no-store', 'a page');
  assert.equal(await kept('/built', { accept: '*/*' }), 'private, no-store', 'the same, asked for by the app itself');
  assert.equal(await kept('/api/expenses?month=2026-12'), 'private, no-store', 'data');
  assert.equal(await kept('/_next/static/a.css'), FOREVER);
  for (const server of [w.front, w.app, w.teamServer]) await close(server);
  // Without a gate the app decides.
  await open({ gate: false });
  assert.equal((await world.call('/built', { headers: browser })).h['cache-control'], 's-maxage=31536000');
});

test('the connection to the visitor and the one to the app have nothing to do with each other', async () => {
  const w = await open();
  const cookie = await w.enter();
  for (const headers of [browser, {}]) {
    const { h } = await w.call('/', { headers: { ...headers, cookie, connection: 'keep-alive', 'keep-alive': 'timeout=7' } });
    assert.equal(w.asked.at(-1).headers.connection, 'close');
    assert.equal(w.asked.at(-1).headers['keep-alive'], undefined);
    assert.equal(h.connection, 'keep-alive');
    assert.equal(h['keep-alive'], 'timeout=65', 'the front\'s own');
  }
});

test('a stack that did not come from StackRun is the app alone, without a gate and without a bar', async () => {
  const w = await open({ gate: false });
  assert.equal((await w.call('/', { headers: browser })).d, HTML);
  assert.equal((await w.call('/_stack/ready')).d, '{"ready":true}');
  // Its Paperclip has no team to ask for.
  assert.equal(w.teamAsked, undefined);
  for (const url of ['/_stack/state', `/_stack/enter?t=${ticket()}`, '/_stack/bar.js']) assert.equal((await w.call(url)).s, 404, url);
  assert.equal((await w.call('/_stack/undo', { method: 'POST', headers: { 'sec-fetch-site': 'same-origin' } })).s, 404);
  w.phase = 'setting up';
  assert.equal((await w.call('/')).s, 503);
  assert.equal((await w.call('/_stack/ready')).s, 503);
});

test('the ready address says ready or not, and nothing else', async () => {
  const w = await open();
  const ready = async () => {
    const answer = await w.call('/_stack/ready');
    assert.equal(answer.h['cache-control'], 'no-store');
    assert.equal(answer.h['set-cookie'], undefined);
    return `${answer.s} ${answer.d}`;
  };
  const yes = '200 {"ready":true}';
  const no = '503 {"ready":false}';
  assert.equal(await ready(), yes);
  // Paperclip answers this only to a caller of the same pod that was not passed on.
  assert.equal(w.teamAsked.headers['x-forwarded-for'], undefined);
  assert.equal(w.teamAsked.headers.cookie, undefined);
  w.team = { loaded: false, key: 'included', trouble: null };
  assert.equal(await ready(), no, 'the team is not loaded');
  w.team = { loaded: true, key: 'own', trouble: 'dollar' };
  assert.equal(await ready(), yes, 'nothing of a trouble');
  w.paperclip = 503;
  assert.equal(await ready(), no, 'Paperclip is not up');
  w.paperclip = 200;
  w.phase = 'starting';
  assert.equal(await ready(), no, 'the app is not up');
  w.phase = 'running';
  await close(w.teamServer);
  assert.equal(await ready(), no, 'nothing answers at the team\'s port');
});

test('the bar says when the team is away and when it is back, and the app answers all the time', async () => {
  const w = await open();
  const cookie = await w.enter();
  const page = visit(w, cookie);
  await page.open();
  assert.doesNotMatch(page.text(), /away/);
  assert.equal(page.find('Change it with your AI team').href, DOOR);
  const app = async () => assert.match((await w.call('/', { headers: { ...browser, cookie } })).d, /<h1>é/);

  for (const [what, off, on] of [
    ['Paperclip\'s program ends', () => { w.paperclip = 503; }, () => { w.paperclip = 200; }],
    ['nothing answers', () => close(w.teamServer), () => listen(w.teamServer, w.teamPort)],
  ]) {
    await off();
    await app();
    await page.pass(30);
    assert.match(page.text(), /AI team is away/, what);
    assert.equal(page.find('Change it with your AI team'), undefined, what);
    await app();
    await on();
    await page.pass(30);
    assert.doesNotMatch(page.text(), /away/, what);
    assert.ok(page.find('Change it with your AI team'), what);
  }

  // One that takes the question and never answers it.
  w.teamServer.removeAllListeners('request');
  const asked = Date.now();
  assert.equal(JSON.parse((await w.call('/_stack/state', { headers: { cookie } })).d).team, 'away');
  assert.ok(Date.now() - asked < 5000);
  await app();
});

test('the bar says when the time is over', async () => {
  const w = await open();
  const cookie = await w.enter({ z: Date.now() + 7 * 60000 });
  const page = visit(w, cookie);
  await page.open();
  assert.match(page.text(), /7 min left/);
  // From here on the front has nothing more to say: the clock runs in the page.
  w.call = async () => { throw new TypeError('no answer'); };
  await page.pass(3 * 60);
  assert.match(page.text(), /4 min left/);
  await page.pass(5 * 60);
  assert.match(page.text(), /time is over/);
  assert.doesNotMatch(page.text(), /min left|AI team/);
  assert.equal(page.find('Back to StackRun').href, PAGE);
});

test('the bar takes the front\'s word when it ends the time earlier', async () => {
  const w = await open();
  const page = visit(w, await w.enter());
  await page.open();
  assert.match(page.text(), /60 min left/);
  const { call } = w;
  w.call = (url, options) => call(url, { ...options, headers: { ...options.headers, cookie: '' } });
  await page.pass(30);
  assert.match(page.text(), /time is over/);
  assert.ok(page.find('Back to StackRun'));
});

test('the bar says that the dollar is used up and leads to the key page', async () => {
  const w = await open();
  const page = visit(w, await w.enter());
  await page.open();
  assert.equal(page.find('Use your own key').href, `${DOOR}?to=key`);
  for (const [trouble, words, link] of [['dollar', /included AI dollar is used up/, 'Use your own key'], ['refused', /key was refused/, 'Your AI key'], ['no money', /no money/, 'Your AI key']]) {
    w.team = { loaded: true, key: trouble === 'dollar' ? 'included' : 'own', trouble };
    await page.pass(30);
    assert.match(page.text(), words, trouble);
    assert.equal(page.find(link).href, `${DOOR}?to=key`, trouble);
  }
  w.team = { loaded: true, key: 'own', trouble: 'not started' };
  await page.pass(30);
  assert.match(page.text(), /not started yet/);
  w.team = { loaded: true, key: 'own', trouble: null };
  await page.pass(30);
  assert.doesNotMatch(page.text(), /dollar|refused|money|started|Use your own key/);
  assert.ok(page.find('Your AI key'));
});

test('with own keys switched off the bar names no key page and leads to StackRun when the dollar is used up', async () => {
  const w = await open();
  w.team.ownKey = false;
  const page = visit(w, await w.enter());
  await page.open();
  assert.doesNotMatch(page.text(), /key/);
  assert.deepEqual(page.links(), [DOOR]);
  w.team.trouble = 'dollar';
  await page.pass(30);
  assert.match(page.text(), /The AI dollar of your trial is used up, but the app goes on\./);
  assert.equal(page.find('Your trial on StackRun').href, PAGE);
  // The last wish and what became of it stand there.
  assert.equal(page.find('Your AI team').href, DOOR);
  assert.deepEqual(page.links(), [PAGE, DOOR]);
  // Beside a change that came in before, too.
  w.change = { undo: 'undo', busy: false, version: 2 };
  await page.pass(30);
  assert.match(page.text(), /The app has changed\. The AI dollar of your trial is used up/);
  assert.ok(page.find('Show it') && page.find('Undo'));
  assert.deepEqual(page.links(), [PAGE]);
  assert.doesNotMatch(page.text(), /key/);
});

test('undo is offered only when there is something to undo', async () => {
  const w = await open();
  const cookie = await w.enter();
  const page = visit(w, cookie);
  await page.open();
  assert.equal(page.find('Undo'), undefined);
  w.change = { ...w.change, busy: true };
  await page.pass(30);
  assert.match(page.text(), /change is being put in/);
  assert.equal(page.find('Undo'), undefined);

  w.change = { ...w.change, undo: 'undo', busy: false };
  await page.pass(30);
  await page.press('Undo');
  assert.match(page.text(), /Undo the last change\? Your expenses stay\./);
  await page.press('No');
  assert.equal(w.undos, undefined, 'nothing without a yes');
  await page.press('Undo');
  await page.press('Yes');
  assert.equal(w.undos, 1);
  assert.equal(page.reloads, 1);

  w.change = { ...w.change, undo: 'redo' };
  const after = visit(w, cookie);
  await after.open();
  w.undone = 'failed';
  await after.press('Redo');
  assert.match(after.text(), /Bring the change back\?/);
  await after.press('Yes');
  assert.match(after.text(), /did not work/);
  assert.equal(after.reloads, 0);

  // Only from the app's own pages: a neighbour's page under the same parent domain has the cookie sent along.
  const post = async (headers) => (await w.call('/_stack/undo', { method: 'POST', headers: { cookie, ...headers } })).s;
  for (const site of ['cross-site', 'same-site', 'none', undefined]) assert.equal(await post(site && { 'sec-fetch-site': site }), 403, site);
  assert.equal(await post({ cookie: '', 'sec-fetch-site': 'same-origin' }), 403, 'without the cookie');
  assert.equal((await w.call('/_stack/undo', { headers: { cookie } })).s, 405);
  assert.equal(w.undos, 2);
  for (const [answer, status] of [['done', 200], ['none', 409], ['failed', 500]]) {
    w.undone = answer;
    assert.equal(await post({ 'sec-fetch-site': 'same-origin' }), status, answer);
  }
});

test('the bar says that a change is in, and shows it when asked', async () => {
  const w = await open();
  const cookie = await w.enter();
  const page = visit(w, cookie);
  await page.open();
  w.change = { undo: null, busy: true, version: 1 };
  await page.pass(30);
  assert.equal(page.find('Show it'), undefined);

  w.change = { undo: 'undo', busy: false, version: 2 };
  await page.pass(60);
  assert.match(page.text(), /The app has changed\./);
  assert.ok(page.find('Undo') && page.find('Change it with your AI team'));
  assert.equal(page.reloads, 0, 'somebody may be typing');
  await page.press('Show it');
  assert.equal(page.reloads, 1);

  // The page as it is now has nothing to show.
  const after = visit(w, cookie);
  await after.open();
  assert.doesNotMatch(after.text(), /changed|Show it/);
  // The way to another key stays, and at the end only the way back.
  w.change = { undo: 'redo', busy: false, version: 1 };
  w.team.trouble = 'dollar';
  await after.pass(30);
  assert.ok(after.find('Show it') && after.find('Use your own key'));
  assert.match(after.text(), /The app has changed\. The included AI dollar is used up\./);
  w.change = { ...w.change, busy: true, version: 2 };
  await after.pass(30);
  assert.match(after.text(), /A change is being put in\. The included AI dollar is used up\./);
  w.call = async () => { throw new TypeError('no answer'); };
  await after.pass(3600);
  assert.equal(after.find('Show it'), undefined);
});
