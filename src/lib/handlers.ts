import {
  createExpense,
  deleteExpense,
  getMonthlySummary,
  listExpenses,
  updateExpense,
  validateExpenseInput,
  validateMonth,
  type ExpenseInput,
} from "./expenses.ts";

const JSON_HEADERS = {
  "Content-Type": "application/json",
  "Cache-Control": "no-store",
};

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: JSON_HEADERS,
  });
}

function errorResponse(status: number, error: string): Response {
  return jsonResponse({ error }, status);
}

function internalErrorResponse(): Response {
  return errorResponse(500, "Internal server error");
}

async function readExpenseInput(
  request: Request,
): Promise<
  { ok: true; value: ExpenseInput } | { ok: false; response: Response }
> {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return {
      ok: false,
      response: errorResponse(400, "request body must be valid JSON"),
    };
  }

  const validated = validateExpenseInput(body);
  if (!validated.ok) {
    return {
      ok: false,
      response: errorResponse(400, validated.errors.join("; ")),
    };
  }
  return { ok: true, value: validated.value };
}

function requestedMonth(request: Request): string | null {
  const month = new URL(request.url).searchParams.get("month");
  return validateMonth(month).ok ? month : null;
}

export function handleHealth(): Response {
  return jsonResponse({ ok: true });
}

export function handleListExpenses(request: Request): Response {
  const month = requestedMonth(request);
  if (month === null) {
    return errorResponse(400, "month must be a valid YYYY-MM value");
  }

  try {
    return jsonResponse({ expenses: listExpenses(month) });
  } catch {
    return internalErrorResponse();
  }
}

export async function handleCreateExpense(request: Request): Promise<Response> {
  const parsed = await readExpenseInput(request);
  if (!parsed.ok) {
    return parsed.response;
  }

  try {
    return jsonResponse(createExpense(parsed.value), 201);
  } catch {
    return internalErrorResponse();
  }
}

export async function handleUpdateExpense(
  request: Request,
  id: string,
): Promise<Response> {
  const parsed = await readExpenseInput(request);
  if (!parsed.ok) {
    return parsed.response;
  }

  try {
    const expense = updateExpense(id, parsed.value);
    if (expense === null) {
      return errorResponse(404, "expense not found");
    }
    return jsonResponse(expense);
  } catch {
    return internalErrorResponse();
  }
}

export function handleDeleteExpense(id: string): Response {
  try {
    if (!deleteExpense(id)) {
      return errorResponse(404, "expense not found");
    }
    return new Response(null, { status: 204, headers: JSON_HEADERS });
  } catch {
    return internalErrorResponse();
  }
}

export function handleSummary(request: Request): Response {
  const month = requestedMonth(request);
  if (month === null) {
    return errorResponse(400, "month must be a valid YYYY-MM value");
  }

  try {
    return jsonResponse(getMonthlySummary(month));
  } catch {
    return internalErrorResponse();
  }
}
