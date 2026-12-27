import test from "node:test";
import assert from "node:assert/strict";
import {
  CATEGORIES,
  currentUtcDate,
  currentUtcMonth,
  defaultExpenseDate,
  emptyCategoryTotals,
  extractApiErrorMessage,
  formatAmountInput,
  formatUsd,
  isValidIsoDate,
  isValidMonth,
  normalizeExpense,
  normalizeExpensesResponse,
  normalizeSummary,
  parseAmountToCents,
  validateExpenseForm,
} from "../src/components/expense-utils.ts";

const fixedNow = new Date("2026-12-26T03:27:54.000Z");

test("category contract contains the five required categories", () => {
  assert.deepEqual(CATEGORIES, [
    "Food",
    "Transport",
    "Housing",
    "Utilities",
    "Other",
  ]);
  assert.deepEqual(emptyCategoryTotals(), {
    Food: 0,
    Transport: 0,
    Housing: 0,
    Utilities: 0,
    Other: 0,
  });
});

test("UTC month and date helpers use ISO-style zero padding", () => {
  assert.equal(currentUtcMonth(fixedNow), "2026-12");
  assert.equal(currentUtcDate(fixedNow), "2026-12-26");
  assert.equal(currentUtcMonth(new Date("2026-01-02T00:00:00Z")), "2026-01");
});

test("month validation accepts YYYY-MM and rejects malformed months", () => {
  assert.equal(isValidMonth("2026-01"), true);
  assert.equal(isValidMonth("2026-12"), true);
  assert.equal(isValidMonth("2026-00"), false);
  assert.equal(isValidMonth("2026-13"), false);
  assert.equal(isValidMonth("2026-1"), false);
  assert.equal(isValidMonth("2026-01-01"), false);
  assert.equal(isValidMonth(""), false);
});

test("ISO date validation checks real calendar dates", () => {
  assert.equal(isValidIsoDate("2024-02-29"), true);
  assert.equal(isValidIsoDate("2026-02-29"), false);
  assert.equal(isValidIsoDate("2026-04-31"), false);
  assert.equal(isValidIsoDate("2026-12-26"), true);
  assert.equal(isValidIsoDate("2026-13-01"), false);
  assert.equal(isValidIsoDate("2026-1-2"), false);
  assert.equal(isValidIsoDate("not-a-date"), false);
});

test("USD formatting always shows currency and two decimals", () => {
  assert.equal(formatUsd(0), "$0.00");
  assert.equal(formatUsd(5), "$0.05");
  assert.equal(formatUsd(123456), "$1,234.56");
  assert.equal(formatAmountInput(0), "0.00");
  assert.equal(formatAmountInput(5), "0.05");
  assert.equal(formatAmountInput(1234), "12.34");
});

test("amount parsing converts positive USD strings to integer cents", () => {
  const valid = new Map<string, number>([
    ["12.34", 1234],
    ["0.99", 99],
    [".5", 50],
    ["5", 500],
    [" 1.5 ", 150],
    ["001.05", 105],
  ]);
  for (const [input, expected] of valid) {
    assert.deepEqual(parseAmountToCents(input), { ok: true, cents: expected });
  }
});

test("amount parsing rejects zero, negatives, excess precision, and junk", () => {
  const invalid = [
    "",
    " ",
    "0",
    "0.00",
    "-1",
    "+1",
    "1.234",
    "1e3",
    "12,34",
    "$12.34",
    "abc",
    "999999999999999999999999",
  ];
  for (const input of invalid) {
    assert.equal(parseAmountToCents(input).ok, false, input);
  }
});

test("form validation trims description and returns a complete API payload", () => {
  assert.deepEqual(
    validateExpenseForm({
      date: "2026-12-26",
      description: "  Weekly groceries  ",
      category: "Food",
      amount: "45.60",
    }),
    {
      ok: true,
      value: {
        date: "2026-12-26",
        description: "Weekly groceries",
        category: "Food",
        amountCents: 4560,
      },
    },
  );
});

test("form validation reports all invalid fields with useful errors", () => {
  const result = validateExpenseForm({
    date: "2026-02-30",
    description: "   ",
    category: "Savings",
    amount: "10.999",
  });
  assert.equal(result.ok, false);
  if (!result.ok) {
    assert.deepEqual(Object.keys(result.errors).sort(), [
      "amount",
      "category",
      "date",
      "description",
    ]);
  }
});

test("form validation enforces the 120-character description limit", () => {
  const base = {
    date: "2026-12-26",
    category: "Other",
    amount: "1.00",
  };
  assert.equal(
    validateExpenseForm({ ...base, description: "a".repeat(120) }).ok,
    true,
  );
  const tooLong = validateExpenseForm({
    ...base,
    description: "a".repeat(121),
  });
  assert.equal(tooLong.ok, false);
  if (!tooLong.ok) {
    assert.match(tooLong.errors.description ?? "", /120/);
  }
});

test("default expense date prefers today inside the selected month", () => {
  assert.equal(defaultExpenseDate("2026-12", fixedNow), "2026-12-26");
  assert.equal(defaultExpenseDate("2026-11", fixedNow), "2026-11-01");
  assert.equal(defaultExpenseDate("", fixedNow), "2026-12-26");
});

test("expense list normalization preserves server order and shape", () => {
  const rows = [
    {
      id: "b",
      date: "2026-12-20",
      description: "Later",
      category: "Food",
      amountCents: 1200,
    },
    {
      id: "a",
      date: "2026-12-20",
      description: "Earlier",
      category: "Other",
      amountCents: 300,
    },
  ];
  assert.deepEqual(normalizeExpensesResponse({ expenses: rows }), rows);
  assert.deepEqual(normalizeExpense(rows[0]), rows[0]);
  assert.throws(() => normalizeExpensesResponse({ expenses: null }), /invalid/i);
  assert.throws(
    () =>
      normalizeExpensesResponse({
        expenses: [{ ...rows[0], amountCents: 12.5 }],
      }),
    /invalid/i,
  );
});

test("summary normalization ensures every required category exists", () => {
  assert.deepEqual(
    normalizeSummary({
      totalCents: 450,
      byCategory: {
        Food: 450,
        Transport: 0,
        Housing: 0,
        Utilities: 0,
        Other: 0,
      },
    }),
    {
      totalCents: 450,
      byCategory: {
        Food: 450,
        Transport: 0,
        Housing: 0,
        Utilities: 0,
        Other: 0,
      },
    },
  );
  assert.throws(
    () => normalizeSummary({ totalCents: 1, byCategory: { Food: 1 } }),
    /invalid Transport subtotal/i,
  );
});

test("API error extraction handles common backend error payloads", () => {
  assert.equal(
    extractApiErrorMessage({ error: "Amount must be positive" }),
    "Amount must be positive",
  );
  assert.equal(
    extractApiErrorMessage({ error: { message: "Invalid date" } }),
    "Invalid date",
  );
  assert.equal(
    extractApiErrorMessage({ fieldErrors: { date: "Bad date" } }),
    "Bad date",
  );
  assert.equal(extractApiErrorMessage("Plain failure"), "Plain failure");
  assert.equal(extractApiErrorMessage({}), null);
});
