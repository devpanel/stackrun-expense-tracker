'use strict';
// Expenses for somebody who opens the app for the first time: day, what, category, cents.
const { month } = require('./check.js');

const BEFORE = [
  [1, 'Rent', 'Housing', 124000], [2, 'Groceries', 'Food', 8640], [4, 'Monthly bus pass', 'Transport', 6500],
  [6, 'Electricity', 'Utilities', 7215], [9, 'Dinner with friends', 'Food', 4380], [12, 'Internet', 'Utilities', 4500],
  [15, 'Groceries', 'Food', 9275], [18, 'Taxi to the airport', 'Transport', 3860], [21, 'Birthday present', 'Other', 3500],
  [24, 'Desk lamp', 'Housing', 4290], [27, 'Groceries', 'Food', 7105],
];
const NOW = [
  [1, 'Rent', 'Housing', 124000], [2, 'Groceries', 'Food', 7930], [3, 'Monthly bus pass', 'Transport', 6500],
  [5, 'Electricity', 'Utilities', 6890], [8, 'Lunch at work', 'Food', 1345], [11, 'Internet', 'Utilities', 4500],
  [14, 'Groceries', 'Food', 8820], [17, 'Cinema tickets', 'Other', 2400], [20, 'Train tickets', 'Transport', 4150],
];

// Through the app's own address, so that its own rules hold for them.
module.exports = async function samples(port) {
  const today = new Date().getUTCDate();
  const put = async (days, back, last) => {
    for (const [day, description, category, amountCents] of days) {
      const date = `${month(back)}-${String(Math.min(day, last)).padStart(2, '0')}`;
      const answer = await fetch(`http://127.0.0.1:${port}/api/expenses`, {
        method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ date, description, category, amountCents }),
      });
      if (!answer.ok) throw new Error(`"${description}" was answered with ${answer.status}`);
    }
  };
  await put(BEFORE, 1, 28);
  await put(NOW, 0, today); // none from the future
};
