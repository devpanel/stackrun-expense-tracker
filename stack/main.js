'use strict';
// The one program of the app's container: the front that visitors meet, and the keeper of the running version. stack/run.sh
// starts it again when it stops.
const front = require('./front.js');
const handIn = require('./hand-in.js');
const versions = require('./versions.js');

const PORT = Number(process.env.PORT) || 3000;
// The team's container shares this one's network: its Paperclip answers on 3100, and it hands in its changes on 3020.
const server = front({ app: versions, teamPort: PORT + 100, hash: process.env.PAPERCLIP_OWNER_TOKEN_SHA256, beside: process.env.DP_BESIDE_HOSTNAME });
server.listen(PORT, '0.0.0.0');
handIn(versions).listen(PORT + 20, '127.0.0.1');
versions.start();
