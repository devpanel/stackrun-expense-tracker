'use strict';
// Meets every visitor of the app first: lets in who came from StackRun, passes them on to the running version, puts the
// bar on top of its pages, and says in plain words what is going on while no version is up.
const fs = require('fs');
const http = require('http');
const net = require('net');
const path = require('path');
const { gate, others } = require('./ticket.js');

const NAME = 'Expense tracker';
const BAR = fs.readFileSync(path.join(__dirname, 'bar.js'));
// Room for the bar from the first moment on, so that nothing moves when it is drawn. 44 px: what a finger can press. An
// app that pins something to the top can put it below var(--stack-bar).
const ROOM = '<style>:root{--stack-bar:44px}html{padding-top:var(--stack-bar)!important;scroll-padding-top:var(--stack-bar)!important}'
  + 'html::before{content:"";position:fixed;inset:0 0 auto;height:var(--stack-bar);z-index:2147483647;background:#fff;box-shadow:inset 0 -1px #d9dde5}</style>';
const LINE = '<script src="/_stack/bar.js" defer></script>\n';
// Chosen: how long the team's container may take to say how it is.
const TEAM_LIMIT = 3000;

const log = (line) => console.log(`[front] ${new Date().toISOString()} ${line}`);
const escaped = (value) => value.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

const PHASES = {
  'setting up': [`${NAME} is being set up`, 'This takes about a minute, the first time only. The page opens by itself.'],
  starting: [`${NAME} is starting`, 'This takes a few seconds. The page opens by itself.'],
};

// `page`: where the way back leads. `again`: the page asks its address again by itself.
function notice(res, status, [title, text], { page, again } = {}) {
  res.writeHead(status, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', ...(again && { 'Retry-After': '5' }) });
  res.end(`<!doctype html>
<html lang="en">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width">
${again ? '<meta http-equiv="refresh" content="5">\n' : ''}<title>${title}</title>
<style>body{font:1.125rem/1.5 system-ui,sans-serif;max-width:32rem;margin:20vh auto;padding:0 1.5rem;color:#17182b;background:#fff}h1{font-size:1.75rem;line-height:1.15}
a{display:inline-flex;align-items:center;min-height:3rem;padding:0 1.5rem;border-radius:999px;background:#17182b;color:#fff;font-weight:600;text-decoration:none}
a:focus-visible{outline:3px solid #2448e8;outline-offset:3px}</style>
<h1>${title}</h1>
<p>${text}</p>
${page ? `<p><a href="${escaped(page)}">Back to StackRun</a></p>\n` : ''}</html>
`);
}

function json(res, status, value) {
  res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(value));
}

// A page that a person opens in a tab: not what the app's own script or a frame asks for.
const opensPage = (req) => req.method === 'GET' && /text\/html/.test(req.headers.accept) && !/^(i?frame|embed|object)$/.test(req.headers['sec-fetch-dest']);

// Asked for by a page of another site, or of another app beside this one: to that one the browser even adds our cookie. It
// says so by itself in Sec-Fetch-Site. Chrome does not when a page opens a WebSocket, and Safari before 16.4 never does:
// there the page's Origin tells, held against Host, which Kong hands on as the browser sent it. A page can make up none of
// the three. A program says nothing.
function isForeign({ headers }) {
  const site = headers['sec-fetch-site'];
  if (site) return /^(same|cross)-site$/.test(site);
  return Boolean(headers.origin) && headers.origin.replace(/^https?:\/\//, '') !== headers.host;
}

// The visitor's headers for the app, without our cookie. What is said about the connection is about the one to us.
function forApp(headers) {
  const { cookie, connection, 'keep-alive': kept, ...sent } = headers;
  const rest = others(cookie);
  return rest ? { ...sent, cookie: rest } : sent;
}

// An answer that is changed here has to come whole and not compressed, never as "304, you have it already".
function whole({ 'if-none-match': tag, 'if-modified-since': since, range, ...headers }) {
  return { ...headers, 'accept-encoding': 'identity' };
}

// rawHeaders is name, value, name, value.
const without = (rawHeaders, names) => rawHeaders.filter((_, i) => !names.test(rawHeaders[i - (i % 2)]));

// The app's headers for another body.
const rewritten = (rawHeaders, body) => [...without(rawHeaders, /^(content-length|transfer-encoding|etag|last-modified)$/i), 'Content-Length', String(body.length)];

// Every other byte stays as it was: latin1 is one character for each. What has no head or no end gets both at the end.
function withBar(body) {
  const page = body.toString('latin1');
  const words = page.toLowerCase();
  const last = words.lastIndexOf('</body>');
  const end = last < 0 ? page.length : last;
  const head = words.indexOf('</head>');
  const start = head < 0 ? end : head;
  return Buffer.from(page.slice(0, start) + ROOM + page.slice(start, end) + LINE + page.slice(end), 'latin1');
}

// app: the running version, as stack/versions.js keeps it. teamPort: where the team's container answers. hash: the SHA-256
// of the owner token, which only a stack from StackRun has. Without it there is no gate, no bar and no team to ask for:
// a team has an owner, and only a ticket says who that is.
module.exports = function front({ app, teamPort, hash }) {
  const tickets = hash ? gate(hash) : null;
  if (tickets?.broken) log(`nobody is let in: ${tickets.broken}`);

  // /_stackrun/team is answered by what stands before Paperclip, /api/health only by Paperclip's own program.
  async function look() {
    try {
      const [said, up] = await Promise.all(['/_stackrun/team', '/api/health'].map(async (address) => {
        const answer = await fetch(`http://127.0.0.1:${teamPort}${address}`, { signal: AbortSignal.timeout(TEAM_LIMIT) });
        const text = await answer.text();
        return answer.ok && JSON.parse(text);
      }));
      return { there: Boolean(up && said.loaded), key: said.key, ownKey: said.ownKey, trouble: said.trouble };
    } catch {
      return { there: false };
    }
  }
  // One question at a time, however many ask.
  let looking = null;
  const team = () => {
    looking ??= look().finally(() => { looking = null; });
    return looking;
  };

  // Anybody can send tickets without end: one line at once, then one a minute at most, and how many there were.
  let refused = 0;
  let last;
  let minute = null;
  function tellRefused() {
    minute = null;
    if (!refused) return;
    log(`${refused} ticket${refused > 1 ? 's' : ''} refused, the last one: ${last}`);
    refused = 0;
    minute = setTimeout(tellRefused, 60000).unref();
  }
  function noteRefused(why) {
    refused += 1;
    last = why;
    if (!minute) tellRefused();
  }

  const own = {
    async ready(req, res) {
      const ready = app.phase === 'running' && (!tickets || (!tickets.broken && (await team()).there));
      json(res, ready ? 200 : 503, { ready });
    },
    ...(tickets && {
      enter(req, res) {
        // The ticket is in the address: it is not handed on.
        res.setHeader('Referrer-Policy', 'no-referrer');
        if (req.method !== 'GET') return res.writeHead(405, { Allow: 'GET' }).end();
        const { cookie, why } = tickets.take(new URLSearchParams(req.url.split('?')[1]).get('t') || '');
        if (cookie) return res.writeHead(303, { Location: '/', 'Set-Cookie': cookie, 'Cache-Control': 'no-store' }).end();
        noteRefused(why);
        return notice(res, 403, ['Open this app from StackRun', 'This link works once, for about a minute. Go back to the page where you started the app and open it from there.'], { page: tickets.entered()?.page });
      },
      async state(req, res, visitor) {
        if (!visitor) return json(res, 403, {});
        // A paperclip-app from before there was a switch says nothing of ownKey: it takes one.
        const { there, key = 'included', ownKey = true, trouble = null } = await team();
        return json(res, 200, {
          left: Math.ceil((visitor.z - Date.now()) / 1000),
          page: visitor.p,
          door: visitor.d,
          team: there ? 'there' : 'away',
          ...app.change(),
          key,
          ownKey,
          trouble: there ? trouble : null,
        });
      },
      async undo(req, res, visitor) {
        if (req.method !== 'POST') return res.writeHead(405, { Allow: 'POST' }).end();
        // The browser says itself which page asks. The cookie alone also comes along from a neighbour's page.
        if (!visitor || req.headers['sec-fetch-site'] !== 'same-origin') return json(res, 403, {});
        return json(res, { done: 200, none: 409, failed: 500 }[await app.undo()], {});
      },
      'bar.js': (req, res) => {
        res.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(BAR);
      },
    }),
  };

  const wait = (res) => notice(res, 503, PHASES[app.phase] || PHASES.starting, { again: true });

  // Behind the gate everything is for one person, and what is kept on the way would be there for the next one who asks.
  // Next.js allows that for a page it has built. Its files with a hash in their name are the same for everybody.
  const forVisitor = (req, rawHeaders) => (tickets && !req.url.startsWith('/_next/static/')
    ? [...without(rawHeaders, /^(connection|keep-alive|cache-control)$/i), 'Cache-Control', 'private, no-store']
    : without(rawHeaders, /^(connection|keep-alive)$/i));

  // Everything goes on as it came, but a page somebody opens: it gets the bar.
  async function pass(req, res) {
    const port = await app.port(res);
    if (res.destroyed) return undefined;
    if (!port) return wait(res);
    const opened = tickets && opensPage(req);
    const sent = forApp(opened ? whole(req.headers) : req.headers);
    const up = http.request({ host: '127.0.0.1', port, method: req.method, path: req.url, headers: sent, agent: false }, (answer) => {
      const kind = answer.headers;
      const headers = forVisitor(req, answer.rawHeaders);
      if (opened && /^text\/html/i.test(kind['content-type']) && !kind['content-disposition'] && /^(identity)?$/i.test(kind['content-encoding'] || '')) {
        const parts = [];
        answer.on('data', (part) => parts.push(part));
        answer.on('error', () => res.destroy());
        answer.on('end', () => {
          const body = withBar(Buffer.concat(parts));
          res.writeHead(answer.statusCode, answer.statusMessage, rewritten(headers, body));
          res.end(body);
        });
        return;
      }
      res.writeHead(answer.statusCode, answer.statusMessage, headers);
      answer.pipe(res);
      answer.on('error', () => res.destroy());
    });
    up.on('error', () => (res.headersSent ? res.destroy() : wait(res)));
    res.on('close', () => up.destroy());
    return req.pipe(up);
  }

  const visitorOf = (req) => (tickets ? tickets.visitor(req.headers.cookie) : {});

  async function answer(req, res) {
    const visitor = visitorOf(req);
    const [address] = req.url.split('?');
    if (address.startsWith('/_stack/')) {
      const name = address.slice('/_stack/'.length);
      if (Object.hasOwn(own, name)) return own[name](req, res, visitor);
      return notice(res, 404, ['Not found', 'There is nothing at this address.']);
    }
    if (isForeign(req) && !/^(GET|HEAD|OPTIONS)$/.test(req.method)) return notice(res, 403, ['Nothing was changed', 'Only the app\'s own pages can write into it.']);
    if (visitor) return pass(req, res);
    const entered = tickets.entered();
    const words = entered && entered.end <= Date.now()
      ? ['The time of this trial is over', 'Its page on StackRun says what happens with it now.']
      : ['Open this app from StackRun', 'It belongs to the person who started it. If that is you, open it from the page on StackRun where you started it.'];
    return notice(res, address === '/' ? 200 : 403, words, { page: entered?.page });
  }

  const server = http.createServer((req, res) => {
    // One request that goes wrong is not the end of the others.
    answer(req, res).catch((error) => {
      // Without its query, in which a ticket can stand.
      log(`failed: ${req.method} ${req.url.split('?')[0]}: ${error.message}`);
      res.destroy();
    });
  });

  // WebSockets: send the request on, without our cookie, and join the two connections.
  server.on('upgrade', async (req, socket, head) => {
    socket.on('error', () => socket.destroy());
    const port = !isForeign(req) && visitorOf(req) && await app.port();
    if (!port) { socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n', () => socket.destroy()); return; }
    const up = net.connect(port, '127.0.0.1', () => {
      let lines = `${req.method} ${req.url} HTTP/1.1\r\n`;
      for (let i = 0; i < req.rawHeaders.length; i += 2) {
        const value = /^cookie$/i.test(req.rawHeaders[i]) ? others(req.rawHeaders[i + 1]) : req.rawHeaders[i + 1];
        if (value) lines += `${req.rawHeaders[i]}: ${value}\r\n`;
      }
      up.write(`${lines}\r\n`);
      up.write(head);
      up.pipe(socket).pipe(up);
    });
    up.on('error', () => socket.destroy());
    socket.on('close', () => up.destroy());
  });

  // Longer than the 60 s for which Kong, in front of this, keeps an idle connection: closing first gives visitors a 502.
  server.keepAliveTimeout = 65000;
  server.headersTimeout = 66000;
  server.requestTimeout = 0; // long uploads and streamed answers are the app's to limit
  return server;
};
