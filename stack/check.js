'use strict';
// What a version of this app has to answer before visitors get it, and what the one before still has to answer on data
// that a new version has worked with.

// As the app counts them: 0 is this month, 1 the one before.
const month = (back) => {
  const now = new Date();
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - back, 1)).toISOString().slice(0, 7);
};

// Chosen: how long one question may take while there is time left.
const QUESTION = 5000;

// Rejects with the first thing that a visitor would not get over. The home page alone says little: Next.js sends it
// also when the data cannot be read. A 400 or a 404 is no fault here: a change may move an address or ask for more.
// Answers with what it saw: `statuses` by question, and `expenses` of these two months. `write`: also adds, changes and
// takes out one expense; only ever on a copy of the data. `end`: when all of it has to be answered.
async function check(port, end, write) {
  const statuses = {};
  const expenses = [];
  const ask = async (what, address, method = 'GET', body) => {
    const answer = await fetch(`http://127.0.0.1:${port}${address}`, {
      method, signal: AbortSignal.timeout(Math.max(0, Math.min(QUESTION, end - Date.now()))), ...(body && { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }),
    });
    const text = await answer.text();
    if (answer.status >= 500 || (address === '/' && !answer.ok)) throw Object.assign(new Error(`${what} was answered with ${answer.status}`), { answered: true });
    statuses[what] = answer.status;
    try { return JSON.parse(text); } catch { return null; }
  };
  await ask('the home page', '/');
  for (const back of [0, 1]) {
    const list = await ask('the list of expenses', `/api/expenses?month=${month(back)}`);
    for (const expense of list?.expenses ?? []) expenses.push(JSON.stringify(expense));
    await ask('the month\'s total', `/api/summary?month=${month(back)}`);
  }
  if (write) {
    const expense = { date: `${month(0)}-01`, description: 'Check', category: 'Other', amountCents: 100 };
    const added = await ask('adding an expense', '/api/expenses', 'POST', expense);
    await ask('changing an expense', `/api/expenses/${added?.id}`, 'PUT', expense);
    await ask('taking an expense out', `/api/expenses/${added?.id}`, 'DELETE');
  }
  return { statuses, expenses };
}

module.exports = { check, month };
