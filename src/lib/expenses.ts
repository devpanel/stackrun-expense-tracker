import { randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

export const CATEGORIES = [
  "Food",
  "Transport",
  "Housing",
  "Utilities",
  "Other",
] as const;

export type Category = (typeof CATEGORIES)[number];

export interface Expense {
  id: string;
  date: string;
  description: string;
  category: Category;
  amountCents: number;
}

export interface ExpenseInput {
  date: string;
  description: string;
  category: Category;
  amountCents: number;
}

export interface MonthlySummary {
  totalCents: number;
  byCategory: Record<Category, number>;
}

export type ValidationResult<T> =
  | { ok: true; value: T }
  | { ok: false; errors: string[] };

const MONTH_PATTERN = /^(\d{4})-(0[1-9]|1[0-2])$/;
const DATE_PATTERN = /^(\d{4})-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;

const connections = new Map<string, DatabaseSync>();

function isLeapYear(year: number): boolean {
  return year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
}

function daysInMonth(year: number, month: number): number {
  if (month === 2) {
    return isLeapYear(year) ? 29 : 28;
  }
  if ([4, 6, 9, 11].includes(month)) {
    return 30;
  }
  return 31;
}

export function isValidMonth(value: unknown): value is string {
  return (
    typeof value === "string" &&
    MONTH_PATTERN.test(value) &&
    Number(value.slice(0, 4)) >= 1
  );
}

export function isValidDate(value: unknown): value is string {
  if (typeof value !== "string") {
    return false;
  }
  const match = DATE_PATTERN.exec(value);
  if (!match) {
    return false;
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  return year >= 1 && day >= 1 && day <= daysInMonth(year, month);
}

export function validateMonth(value: unknown): ValidationResult<string> {
  if (!isValidMonth(value)) {
    return {
      ok: false,
      errors: ["month must be a valid YYYY-MM value"],
    };
  }
  return { ok: true, value };
}

export function validateExpenseInput(
  value: unknown,
): ValidationResult<ExpenseInput> {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    return {
      ok: false,
      errors: ["request body must be a JSON object"],
    };
  }

  const candidate = value as Record<string, unknown>;
  const errors: string[] = [];
  let date = "";
  let description = "";
  let category: Category | null = null;
  let amountCents = 0;

  if (!isValidDate(candidate.date)) {
    errors.push("date must be a valid calendar date in YYYY-MM-DD format");
  } else {
    date = candidate.date;
  }

  if (typeof candidate.description !== "string") {
    errors.push("description must be a string");
  } else {
    const trimmed = candidate.description.trim();
    if (trimmed.length < 1) {
      errors.push("description must contain 1 to 120 characters after trimming");
    } else if (trimmed.length > 120) {
      errors.push("description must contain 1 to 120 characters after trimming");
    } else {
      description = trimmed;
    }
  }

  if (
    typeof candidate.category === "string" &&
    (CATEGORIES as readonly string[]).includes(candidate.category)
  ) {
    category = candidate.category as Category;
  } else {
    errors.push(`category must be one of: ${CATEGORIES.join(", ")}`);
  }

  if (
    typeof candidate.amountCents !== "number" ||
    !Number.isSafeInteger(candidate.amountCents) ||
    candidate.amountCents <= 0
  ) {
    errors.push("amountCents must be a positive safe integer");
  } else {
    amountCents = candidate.amountCents;
  }

  if (errors.length > 0 || category === null) {
    return { ok: false, errors };
  }

  return {
    ok: true,
    value: {
      date,
      description,
      category,
      amountCents,
    },
  };
}

function openDatabase(dbPath: string): DatabaseSync {
  if (dbPath !== ":memory:" && !dbPath.startsWith("file:")) {
    mkdirSync(path.dirname(path.resolve(dbPath)), { recursive: true });
  }

  const db = new DatabaseSync(dbPath);
  db.exec("PRAGMA busy_timeout = 5000;");
  db.exec(`
    CREATE TABLE IF NOT EXISTS expenses (
      seq INTEGER PRIMARY KEY AUTOINCREMENT,
      id TEXT NOT NULL UNIQUE,
      date TEXT NOT NULL,
      description TEXT NOT NULL,
      category TEXT NOT NULL CHECK (category IN ('Food', 'Transport', 'Housing', 'Utilities', 'Other')),
      amount_cents INTEGER NOT NULL CHECK (amount_cents > 0),
      created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_expenses_date_order
      ON expenses (date DESC, created_at DESC, seq DESC);
  `);
  return db;
}

export function getDatabasePath(): string {
  const configuredPath = process.env.EXPENSE_DB_PATH?.trim();
  return configuredPath || path.join(process.cwd(), "data", "expenses.db");
}

export function getDatabase(): DatabaseSync {
  const dbPath = getDatabasePath();
  const existing = connections.get(dbPath);
  if (existing) {
    return existing;
  }
  const db = openDatabase(dbPath);
  connections.set(dbPath, db);
  return db;
}

export function closeDatabase(): void {
  for (const db of connections.values()) {
    db.close();
  }
  connections.clear();
}

function monthDateBounds(month: string): { start: string; end: string } {
  const match = MONTH_PATTERN.exec(month);
  if (!match) {
    throw new Error("Invalid month");
  }
  const year = Number(match[1]);
  const monthNumber = Number(match[2]);
  const lastDay = String(daysInMonth(year, monthNumber)).padStart(2, "0");
  return {
    start: `${month}-01`,
    end: `${month}-${lastDay}`,
  };
}

interface ExpenseRow {
  id: string;
  date: string;
  description: string;
  category: Category;
  amountCents: number;
}

function mapExpenseRow(row: ExpenseRow): Expense {
  return {
    id: row.id,
    date: row.date,
    description: row.description,
    category: row.category,
    amountCents: Number(row.amountCents),
  };
}

export function listExpenses(month: string): Expense[] {
  const { start, end } = monthDateBounds(month);
  const db = getDatabase();
  const rows = db
    .prepare(
      `SELECT id, date, description, category, amount_cents AS amountCents
       FROM expenses
       WHERE date >= ? AND date <= ?
       ORDER BY date DESC, created_at DESC, seq DESC`,
    )
    .all(start, end) as unknown as ExpenseRow[];
  return rows.map(mapExpenseRow);
}

export function getExpenseById(id: string): Expense | null {
  const db = getDatabase();
  const row = db
    .prepare(
      `SELECT id, date, description, category, amount_cents AS amountCents
       FROM expenses
       WHERE id = ?`,
    )
    .get(id) as unknown as ExpenseRow | undefined;
  return row ? mapExpenseRow(row) : null;
}

export function createExpense(input: ExpenseInput): Expense {
  const id = randomUUID();
  const db = getDatabase();
  db.prepare(
    `INSERT INTO expenses (id, date, description, category, amount_cents, created_at)
     VALUES (?, ?, ?, ?, ?, ?)`,
  ).run(
    id,
    input.date,
    input.description,
    input.category,
    input.amountCents,
    Date.now(),
  );
  return browserSafeExpense(id, input);
}

function browserSafeExpense(id: string, input: ExpenseInput): Expense {
  return {
    id,
    date: input.date,
    description: input.description,
    category: input.category,
    amountCents: input.amountCents,
  };
}

export function updateExpense(
  id: string,
  input: ExpenseInput,
): Expense | null {
  const db = getDatabase();
  const result = db
    .prepare(
      `UPDATE expenses
       SET date = ?, description = ?, category = ?, amount_cents = ?
       WHERE id = ?`,
    )
    .run(
      input.date,
      input.description,
      input.category,
      input.amountCents,
      id,
    );
  if (Number(result.changes) === 0) {
    return null;
  }
  return getExpenseById(id);
}

export function deleteExpense(id: string): boolean {
  const db = getDatabase();
  const result = db.prepare("DELETE FROM expenses WHERE id = ?").run(id);
  return Number(result.changes) > 0;
}

export function getMonthlySummary(month: string): MonthlySummary {
  const { start, end } = monthDateBounds(month);
  const db = getDatabase();
  const rows = db
    .prepare(
      `SELECT category, SUM(amount_cents) AS totalCents
       FROM expenses
       WHERE date >= ? AND date <= ?
       GROUP BY category`,
    )
    .all(start, end) as unknown as Array<{
    category: Category;
    totalCents: number;
  }>;

  const byCategory = Object.fromEntries(
    CATEGORIES.map((category) => [category, 0]),
  ) as Record<Category, number>;
  let totalCents = 0;

  for (const row of rows) {
    const categoryTotal = Number(row.totalCents);
    byCategory[row.category] = categoryTotal;
    totalCents += categoryTotal;
  }

  return { totalCents, byCategory };
}
