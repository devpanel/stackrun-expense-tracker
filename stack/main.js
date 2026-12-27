'use strict';
// The one program of the app's container: the front that visitors meet, and the keeper of the running version. stack/run.sh
// starts it again when it stops.
const front = require('./front.js');
const versions = require('./versions.js');

const PORT = Number(process.env.PORT) || 3000;
// The team's container shares this one's network and answers on 3100.
const server = front({ app: versions, teamPort: PORT + 100, hash: process.env.PAPERCLIP_OWNER_TOKEN_SHA256, beside: process.env.DP_BESIDE_HOSTNAME });
server.listen(PORT, '0.0.0.0');
versions.start();
