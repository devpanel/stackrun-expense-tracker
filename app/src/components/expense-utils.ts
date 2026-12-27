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

export interface ExpenseFormValues {
  date: string;
  description: string;
  category: string;
  amount: string;
}

export interface ExpenseSummary {
  totalCents: number;
  byCategory: Record<Category, number>;
}

export type ExpenseFormField = "date" | "description" | "category" | "amount";

export type FormValidationResult =
  | { ok: true; value: ExpenseInput }
  | { ok: false; errors: Partial<Record<ExpenseFormField, string>> };

export type AmountParseResult =
  | { ok: true; cents: number }
  | { ok: false; error: string };

const usdFormatter = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

export function currentUtcMonth(now: Date = new Date()): string {
  return `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, "0")}`;
}

export function currentUtcDate(now: Date = new Date()): string {
  return `${currentUtcMonth(now)}-${String(now.getUTCDate()).padStart(2, "0")}`;
}

export function isValidMonth(value: string): boolean {
  return /^\d{4}-(0[1-9]|1[0-2])$/.test(value);
}

export function isValidIsoDate(value: string): boolean {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) {
    return false;
  }

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);

  if (year < 1 || year > 9999 || month < 1 || month > 12 || day < 1) {
    return false;
  }

  const leapYear = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  const daysInMonth = [
    31,
    leapYear ? 29 : 28,
    31,
    30,
    31,
    30,
    31,
    31,
    30,
    31,
    30,
    31,
  ];

  return day <= daysInMonth[month - 1];
}

export function isCategory(value: string): value is Category {
  return (CATEGORIES as readonly string[]).includes(value);
}

export function formatUsd(amountCents: number): string {
  return usdFormatter.format(amountCents / 100);
}

export function formatAmountInput(amountCents: number): string {
  const safeCents = Math.max(0, Math.trunc(amountCents));
  return `${Math.floor(safeCents / 100)}.${String(safeCents % 100).padStart(2, "0")}`;
}

export function parseAmountToCents(input: string): AmountParseResult {
  const normalized = input.trim();
  if (!normalized) {
    return { ok: false, error: "Enter an amount." };
  }

  const match = /^(?:(\d+)(?:\.(\d{1,2}))?|\.(\d{1,2}))$/.exec(normalized);
  if (!match) {
    return {
      ok: false,
      error: "Enter a positive USD amount with at most 2 decimal places.",
    };
  }

  const wholePart = match[1] ?? "0";
  const fractionPart = match[2] ?? match[3] ?? "";
  const whole = Number(wholePart);
  const fraction = Number((fractionPart + "00").slice(0, 2));
  const cents = whole * 100 + fraction;

  if (!Number.isSafeInteger(cents) || cents <= 0) {
    return {
      ok: false,
      error: "Enter a positive USD amount within the supported range.",
    };
  }

  return { ok: true, cents };
}

export function validateExpenseForm(
  values: ExpenseFormValues,
): FormValidationResult {
  const errors: Partial<Record<ExpenseFormField, string>> = {};
  const date = values.date.trim();
  const description = values.description.trim();
  const category = values.category.trim();

  if (!isValidIsoDate(date)) {
    errors.date = "Enter a valid calendar date in YYYY-MM-DD format.";
  }

  if (description.length < 1 || description.length > 120) {
    errors.description = "Description must be between 1 and 120 characters.";
  }

  if (!isCategory(category)) {
    errors.category = "Choose one of the listed categories.";
  }

  const amount = parseAmountToCents(values.amount);
  if (!amount.ok) {
    errors.amount = amount.error;
  }

  if (
    Object.keys(errors).length > 0 ||
    !isCategory(category) ||
    !amount.ok
  ) {
    return { ok: false, errors };
  }

  return {
    ok: true,
    value: {
      date,
      description,
      category,
      amountCents: amount.cents,
    },
  };
}

export function defaultExpenseDate(
  month: string,
  now: Date = new Date(),
): string {
  const today = currentUtcDate(now);
  if (isValidMonth(month) && today.startsWith(`${month}-`)) {
    return today;
  }
  return isValidMonth(month) ? `${month}-01` : today;
}

export function emptyCategoryTotals(): Record<Category, number> {
  return {
    Food: 0,
    Transport: 0,
    Housing: 0,
    Utilities: 0,
    Other: 0,
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function normalizeExpensesResponse(payload: unknown): Expense[] {
  if (!isRecord(payload) || !Array.isArray(payload.expenses)) {
    throw new Error("The server returned an invalid expense list.");
  }

  return payload.expenses.map((item) => {
    if (
      !isRecord(item) ||
      typeof item.id !== "string" ||
      typeof item.date !== "string" ||
      typeof item.description !== "string" ||
      typeof item.category !== "string" ||
      !isCategory(item.category) ||
      typeof item.amountCents !== "number" ||
      !Number.isSafeInteger(item.amountCents) ||
      item.amountCents <= 0
    ) {
      throw new Error("The server returned an invalid expense record.");
    }

    return {
      id: item.id,
      date: item.date,
      description: item.description,
      category: item.category,
      amountCents: item.amountCents,
    };
  });
}

export function normalizeSummary(payload: unknown): ExpenseSummary {
  const rawByCategory = isRecord(payload) ? payload.byCategory : undefined;
  if (
    !isRecord(payload) ||
    typeof payload.totalCents !== "number" ||
    !Number.isSafeInteger(payload.totalCents) ||
    payload.totalCents < 0 ||
    !isRecord(rawByCategory)
  ) {
    throw new Error("The server returned an invalid summary.");
  }

  const byCategory = emptyCategoryTotals();
  for (const category of CATEGORIES) {
    const amount = rawByCategory[category];
    if (
      typeof amount !== "number" ||
      !Number.isSafeInteger(amount) ||
      amount < 0
    ) {
      throw new Error(`The server returned an invalid ${category} subtotal.`);
    }
    byCategory[category] = amount;
  }

  return {
    totalCents: payload.totalCents,
    byCategory,
  };
}

export function normalizeExpense(payload: unknown): Expense {
  if (
    !isRecord(payload) ||
    typeof payload.id !== "string" ||
    typeof payload.date !== "string" ||
    typeof payload.description !== "string" ||
    typeof payload.category !== "string" ||
    !isCategory(payload.category) ||
    typeof payload.amountCents !== "number" ||
    !Number.isSafeInteger(payload.amountCents) ||
    payload.amountCents <= 0
  ) {
    throw new Error("The server returned an invalid expense record.");
  }

  return {
    id: payload.id,
    date: payload.date,
    description: payload.description,
    category: payload.category,
    amountCents: payload.amountCents,
  };
}

export function extractApiErrorMessage(payload: unknown): string | null {
  if (typeof payload === "string") {
    const message = payload.trim();
    return message || null;
  }

  if (!isRecord(payload)) {
    return null;
  }

  for (const key of ["error", "message", "detail"]) {
    const value = payload[key];
    if (typeof value === "string" && value.trim()) {
      return value.trim();
    }
    if (isRecord(value)) {
      const nested = extractApiErrorMessage(value);
      if (nested) {
        return nested;
      }
    }
  }

  if (isRecord(payload.fieldErrors)) {
    const messages = Object.values(payload.fieldErrors).filter(
      (value): value is string =>
        typeof value === "string" && value.trim().length > 0,
    );
    if (messages.length > 0) {
      return messages.join(" ");
    }
  }

  return null;
}
