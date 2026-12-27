import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, test } from "node:test";

import {
  CATEGORIES,
  closeDatabase,
  getDatabasePath,
  validateExpenseInput,
} from "../src/lib/expenses.ts";
import {
  handleCreateExpense,
  handleDeleteExpense,
  handleHealth,
  handleListExpenses,
  handleSummary,
  handleUpdateExpense,
} from "../src/lib/handlers.ts";

let tempDirectory = "";
let previousDbPath: string | undefined;

beforeEach(() => {
  closeDatabase();
  previousDbPath = process.env.EXPENSE_DB_PATH;
  tempDirectory = mkdtempSync(path.join(tmpdir(), "expense-tracker-test-"));
  process.env.EXPENSE_DB_PATH = path.join(tempDirectory, "expenses.db");
});

afterEach(() => {
  closeDatabase();
  if (previousDbPath === undefined) {
    delete process.env.EXPENSE_DB_PATH;
  } else {
    process.env.EXPENSE_DB_PATH = previousDbPath;
  }
  rmSync(tempDirectory, { recursive: true, force: true });
});

const validInput = {
  date: "2025-02-14",
  description: "  Team lunch  ",
  category: "Food",
  amountCents: 2599,
};

function jsonRequest(
  method: string,
  pathAndQuery: string,
  body?: unknown,
): Request {
  return new Request(`http://localhost${pathAndQuery}`, {
    method,
    headers:
      body === undefined ? undefined : { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

async function createThroughApi(input: Record<string, unknown>) {
  const response = await handleCreateExpense(
    jsonRequest("POST", "/api/expenses", input),
  );
  const body = await response.json();
  return { response, body };
}

test("uses EXPENSE_DB_PATH when configured", () => {
  assert.equal(getDatabasePath(), process.env.EXPENSE_DB_PATH);
});

test("health endpoint returns JSON ok response", async () => {
  const response = handleHealth();
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("content-type"), "application/json");
  assert.deepEqual(await response.json(), { ok: true });
});

test("validates expense fields on the server", async () => {
  const invalidBodies: unknown[] = [
    null,
    [],
    { ...validInput, date: "2025-02-29" },
    { ...validInput, date: "2024-04-31" },
    { ...validInput, date: "0000-01-01" },
    { ...validInput, date: "2025-2-14" },
    { ...validInput, description: "   " },
    { ...validInput, description: "x".repeat(121) },
    { ...validInput, category: "Travel" },
    { ...validInput, amountCents: 0 },
    { ...validInput, amountCents: -100 },
    { ...validInput, amountCents: 12.5 },
    { ...validInput, amountCents: "2599" },
    { ...validInput, amountCents: Number.MAX_SAFE_INTEGER + 1 },
  ];

  for (const body of invalidBodies) {
    const response = await handleCreateExpense(
      jsonRequest("POST", "/api/expenses", body),
    );
    assert.equal(response.status, 400, JSON.stringify(body));
    assert.equal(response.headers.get("content-type"), "application/json");
    const payload = await response.json();
    assert.equal(typeof payload.error, "string");
    assert.ok(payload.error.length > 0);
  }

  const leapDay = await createThroughApi({
    ...validInput,
    date: "2024-02-29",
    description: "  Corrected description  ",
  });
  assert.equal(leapDay.response.status, 201);
  assert.equal(leapDay.body.description, "Corrected description");
  assert.equal(leapDay.body.date, "2024-02-29");
});

test("rejects malformed JSON bodies", async () => {
  const response = await handleCreateExpense(
    new Request("http://localhost/api/expenses", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{not json",
    }),
  );
  assert.equal(response.status, 400);
  assert.equal((await response.json()).error, "request body must be valid JSON");
});

test("validation helper trims and enforces exact categories", () => {
  const validated = validateExpenseInput(validInput);
  assert.equal(validated.ok, true);
  if (validated.ok) {
    assert.deepEqual(validated.value, {
      date: "2025-02-14",
      description: "Team lunch",
      category: "Food",
      amountCents: 2599,
    });
  }
});

test("lists expenses by month sorted descending with stable ties", async () => {
  const first = await createThroughApi({
    ...validInput,
    date: "2025-01-15",
    description: "First",
    amountCents: 100,
  });
  const second = await createThroughApi({
    ...validInput,
    date: "2025-02-01",
    description: "Second",
    amountCents: 200,
  });
  const third = await createThroughApi({
    ...validInput,
    date: "2025-01-15",
    description: "Third",
    amountCents: 300,
  });

  assert.equal(first.response.status, 201);
  assert.equal(second.response.status, 201);
  assert.equal(third.response.status, 201);
  assert.deepEqual(Object.keys(first.body).sort(), [
    "amountCents",
    "category",
    "date",
    "description",
    "id",
  ]);

  const response = handleListExpenses(
    jsonRequest("GET", "/api/expenses?month=2025-01"),
  );
  assert.equal(response.status, 200);
  const payload = await response.json();
  assert.equal(payload.expenses.length, 2);
  assert.deepEqual(
    payload.expenses.map((expense: { description: string }) => expense.description),
    ["Third", "First"],
  );

  const repeatedPayload = await handleListExpenses(
    jsonRequest("GET", "/api/expenses?month=2025-01"),
  ).json();
  assert.deepEqual(
    repeatedPayload.expenses.map((expense: { id: string }) => expense.id),
    payload.expenses.map((expense: { id: string }) => expense.id),
  );
});

test("rejects invalid or missing month on list and summary endpoints", async () => {
  for (const month of [undefined, "", "0000-01", "2025-1", "2025-00", "2025-13", "2025-01-01"]) {
    const query = month === undefined ? "" : `?month=${encodeURIComponent(month)}`;
    const listResponse = handleListExpenses(
      jsonRequest("GET", `/api/expenses${query}`),
    );
    assert.equal(listResponse.status, 400, String(month));
    assert.equal(listResponse.headers.get("content-type"), "application/json");

    const summaryResponse = handleSummary(
      jsonRequest("GET", `/api/summary${query}`),
    );
    assert.equal(summaryResponse.status, 400, String(month));
    assert.equal(summaryResponse.headers.get("content-type"), "application/json");
  }
});

test("summarizes selected month with every category including zeros", async () => {
  await createThroughApi({
    ...validInput,
    date: "2025-03-01",
    category: "Food",
    amountCents: 1250,
  });
  await createThroughApi({
    ...validInput,
    date: "2025-03-20",
    category: "Food",
    amountCents: 750,
  });
  await createThroughApi({
    ...validInput,
    date: "2025-03-10",
    category: "Utilities",
    amountCents: 4000,
  });
  await createThroughApi({
    ...validInput,
    date: "2025-04-01",
    category: "Housing",
    amountCents: 99999,
  });

  const marchResponse = handleSummary(
    jsonRequest("GET", "/api/summary?month=2025-03"),
  );
  assert.equal(marchResponse.status, 200);
  assert.deepEqual(await marchResponse.json(), {
    totalCents: 6000,
    byCategory: {
      Food: 2000,
      Transport: 0,
      Housing: 0,
      Utilities: 4000,
      Other: 0,
    },
  });

  const emptyResponse = handleSummary(
    jsonRequest("GET", "/api/summary?month=2030-01"),
  );
  const emptyPayload = await emptyResponse.json();
  assert.deepEqual(emptyPayload, {
    totalCents: 0,
    byCategory: {
      Food: 0,
      Transport: 0,
      Housing: 0,
      Utilities: 0,
      Other: 0,
    },
  });
  assert.deepEqual(Object.keys(emptyPayload.byCategory), CATEGORIES);
});

test("updates existing expenses, validates updates, and returns 404 for unknown ids", async () => {
  const created = await createThroughApi(validInput);
  const id = created.body.id;

  const updateResponse = await handleUpdateExpense(
    jsonRequest("PUT", `/api/expenses/${id}`, {
      date: "2025-05-05",
      description: "  Updated rent  ",
      category: "Housing",
      amountCents: 150000,
    }),
    id,
  );
  assert.equal(updateResponse.status, 200);
  assert.deepEqual(await updateResponse.json(), {
    id,
    date: "2025-05-05",
    description: "Updated rent",
    category: "Housing",
    amountCents: 150000,
  });

  const invalidUpdate = await handleUpdateExpense(
    jsonRequest("PUT", `/api/expenses/${id}`, {
      ...validInput,
      amountCents: 0,
    }),
    id,
  );
  assert.equal(invalidUpdate.status, 400);

  const missingUpdate = await handleUpdateExpense(
    jsonRequest("PUT", "/api/expenses/missing-id", validInput),
    "missing-id",
  );
  assert.equal(missingUpdate.status, 404);
  assert.equal(missingUpdate.headers.get("content-type"), "application/json");
  assert.equal((await missingUpdate.json()).error, "expense not found");
});

test("deletes existing expenses and returns 404 for unknown ids", async () => {
  const created = await createThroughApi(validInput);
  const id = created.body.id;

  const deleteResponse = handleDeleteExpense(id);
  assert.equal(deleteResponse.status, 204);
  assert.equal(deleteResponse.headers.get("content-type"), "application/json");
  assert.equal(await deleteResponse.text(), "");

  const repeatedDelete = handleDeleteExpense(id);
  assert.equal(repeatedDelete.status, 404);
  assert.equal(repeatedDelete.headers.get("content-type"), "application/json");
  assert.equal((await repeatedDelete.json()).error, "expense not found");
});

test("persists expenses when the database connection is reopened", async () => {
  const created = await createThroughApi(validInput);
  assert.equal(created.response.status, 201);

  closeDatabase();

  const response = handleListExpenses(
    jsonRequest("GET", "/api/expenses?month=2025-02"),
  );
  assert.equal(response.status, 200);
  assert.deepEqual((await response.json()).expenses, [created.body]);
});

test("stores SQL metacharacters literally through parameterized statements", async () => {
  const description = `x'); DROP TABLE expenses; --`;
  const created = await createThroughApi({ ...validInput, description });
  assert.equal(created.response.status, 201);
  assert.equal(created.body.description, description);

  const listed = await handleListExpenses(
    jsonRequest("GET", "/api/expenses?month=2025-02"),
  ).json();
  assert.equal(listed.expenses[0].description, description);
});
