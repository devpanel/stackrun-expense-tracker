'use strict';
// Where the team hands in its changed copy of the app: POST /hand-in with {"from": <the version it was taken from>}. It
// is told line by line what happens; the last line begins with "done:" or "refused:".
const http = require('http');

module.exports = (versions) => http.createServer(async (req, res) => {
  if (req.method !== 'POST' || req.url !== '/hand-in') { res.writeHead(404).end(); return; }
  let body = '';
  for await (const part of req) body += part;
  res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
  const tell = (text) => res.write(`${text}\n`);
  let from;
  try { from = JSON.parse(body).from; } catch { /* refused below */ }
  // Whoever asked may be gone before it is over: the change goes on.
  tell(await versions.handIn(from, tell));
  res.end();
}).on('connection', (socket) => socket.on('error', () => {}));
