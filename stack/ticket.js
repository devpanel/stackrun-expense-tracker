'use strict';
// Who may see the app of a trial. StackRun sends a person here with a ticket and the front gives them a cookie for it.
// StackRun has the owner token, the app only its SHA-256, so the app's own settings are not enough to make a ticket: the
// token itself has to be inside. Nothing of a ticket or a cookie is ever logged.
const crypto = require('crypto');
const fs = require('fs');
const save = require('./save.js');

// A ticket is good for 60 s, and StackRun's clock and ours may differ by 60 s.
const LIFE = 60000;
const CLOCKS = 60000;
// The random values of the tickets used, so that a restart does not forget them.
const USED = '.stack/used.json';
// What the last good ticket said, for the way back of somebody who comes without one.
const ENTERED = '.stack/entered.json';
const COOKIE = 'stack_visit';

const sha = (value) => crypto.createHash('sha256').update(value).digest('hex');

// ---- Sealed as in scripts/enter.js of paperclip-app: "v1." and base64url of 12 bytes iv, the AES-256-GCM ciphertext and
// 16 bytes tag, under a key of its own for each use. A ticket says, as JSON: t owner token, z end of the hour (ms),
// p the trial's page, d the door to the team, i made at (ms), n 16 random bytes. The cookie keeps z, p and d.
const ENTER = 'stackrun app v1';
const STAY = 'stackrun app cookie v1';
const keyFrom = (hash, use) => Buffer.from(crypto.hkdfSync('sha256', Buffer.from(hash, 'hex'), Buffer.alloc(0), use, 32));

function seal(hash, data, use) {
  const iv = crypto.randomBytes(12);
  const box = crypto.createCipheriv('aes-256-gcm', keyFrom(hash, use), iv);
  const sealed = Buffer.concat([box.update(JSON.stringify(data), 'utf8'), box.final()]);
  return `v1.${Buffer.concat([iv, sealed, box.getAuthTag()]).toString('base64url')}`;
}

// What is inside, or null when it was not sealed for this app and this use, or was changed on the way.
function open(hash, text, use) {
  const bytes = Buffer.from(text.slice(3), 'base64url');
  try {
    const box = crypto.createDecipheriv('aes-256-gcm', keyFrom(hash, use), bytes.subarray(0, 12), { authTagLength: 16 });
    box.setAuthTag(bytes.subarray(-16));
    return JSON.parse(Buffer.concat([box.update(bytes.subarray(12, -16)), box.final()]));
  } catch {
    return null;
  }
}

const isPage = (value) => {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' || (url.protocol === 'http:' && url.hostname === 'localhost');
  } catch {
    return false;
  }
};

const cookies = (header = '') => header.split(';').map((one) => one.trim()).filter(Boolean);
const isOurs = (one) => one.startsWith(`${COOKIE}=`);

// The visitor's cookies without ours, for the app.
const others = (header) => cookies(header).filter((one) => !isOurs(one)).join('; ');

function gate(hash) {
  // Damaged on the way, it would open the app to everybody, or make a key that can be guessed: so to nobody.
  if (!/^[0-9a-f]{64}$/.test(hash)) {
    const why = 'PAPERCLIP_OWNER_TOKEN_SHA256 is not a SHA-256 of 64 lower-case hexadecimal digits';
    return { broken: why, take: () => ({ why }), visitor: () => null, entered: () => null };
  }

  // Tickets made up to `not` are refused: when the list cannot be read, any of them could be a used one.
  let not = 0;
  let used = new Map();
  try {
    const kept = JSON.parse(fs.readFileSync(USED, 'utf8'));
    not = kept.not;
    used = new Map(kept.used);
  } catch (error) {
    if (error.code !== 'ENOENT') not = Date.now() + CLOCKS;
  }
  let entered = null;
  try { entered = JSON.parse(fs.readFileSync(ENTERED, 'utf8')); } catch { /* nobody came yet */ }

  // The cookie for a good ticket, or why it is none.
  function take(ticket) {
    const now = Date.now();
    const data = open(hash, ticket, ENTER);
    if (!data || typeof data.t !== 'string' || sha(data.t) !== hash) return { why: 'not made for this app' };
    const { z, p, d, i, n } = data;
    if (!Number.isFinite(z) || !Number.isFinite(i) || !isPage(p) || !isPage(d) || typeof n !== 'string' || !n) return { why: 'something is missing in it' };
    if (z <= now) return { why: 'its hour is over' };
    if (now - i > LIFE + CLOCKS) return { why: 'too old' };
    if (i - now > CLOCKS) return { why: 'from the future' };
    if (i <= not) return { why: 'what was used before is not known' };
    if (used.has(n)) return { why: 'used before' };
    for (const [old, until] of used) if (now > until) used.delete(old);
    used.set(n, i + LIFE + CLOCKS);
    entered = { end: z, page: p };
    // Noted before it opens anything. Without the note it opens nothing.
    try {
      save(USED, { not, used: [...used] });
      save(ENTERED, entered);
    } catch (error) {
      return { why: `its use cannot be noted: ${error.code}` };
    }
    return { cookie: `${COOKIE}=${seal(hash, { z, p, d }, STAY)}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${Math.ceil((z - now) / 1000)}` };
  }

  // What the visitor's cookie says, or null. There can be a second one of the same name, put there by a neighbour under
  // the same parent domain.
  function visitor(header) {
    for (const one of cookies(header).filter(isOurs)) {
      const data = open(hash, one.slice(COOKIE.length + 1), STAY);
      if (data && data.z > Date.now()) return data;
    }
    return null;
  }

  return { take, visitor, entered: () => entered };
}

module.exports = { gate, others, seal };
