'use strict';
// What a version of this app has to answer before visitors get it.

// As the app counts them: 0 is this month, 1 the one before.
const month = (back) => {
  const now = new Date();
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - back, 1)).toISOString().slice(0, 7);
};

// Rejects with the first thing that a visitor would not get over. The home page alone says little: Next.js sends it
// also when the data cannot be read.
async function check(port) {
  const ask = async (address) => {
    const answer = await fetch(`http://127.0.0.1:${port}${address}`, { signal: AbortSignal.timeout(5000) });
    await answer.text();
    if (answer.status >= 500 || (address === '/' && !answer.ok)) throw new Error(`${address} answered ${answer.status}`);
  };
  await ask('/');
  await ask(`/api/expenses?month=${month(0)}`);
  await ask(`/api/summary?month=${month(0)}`);
}

module.exports = { check, month };
