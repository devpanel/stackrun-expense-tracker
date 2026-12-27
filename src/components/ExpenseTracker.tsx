"use client";

import {
  type FormEvent,
  useEffect,
  useRef,
  useState,
} from "react";
import {
  CATEGORIES,
  currentUtcMonth,
  defaultExpenseDate,
  emptyCategoryTotals,
  extractApiErrorMessage,
  formatAmountInput,
  formatUsd,
  isValidMonth,
  normalizeExpense,
  normalizeExpensesResponse,
  normalizeSummary,
  validateExpenseForm,
  type Category,
  type Expense,
  type ExpenseFormField,
  type ExpenseFormValues,
  type ExpenseSummary,
} from "./expense-utils";

const FIELD_ORDER: ExpenseFormField[] = [
  "date",
  "description",
  "category",
  "amount",
];

class ApiRequestError extends Error {
  status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = "ApiRequestError";
    this.status = status;
  }
}

function isAbortError(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "name" in error &&
    (error as { name?: unknown }).name === "AbortError"
  );
}

function describeError(error: unknown, fallback: string): string {
  if (error instanceof Error && error.message.trim()) {
    return error.message;
  }
  return fallback;
}

async function readApiError(response: Response): Promise<string> {
  const fallback = `Request failed with status ${response.status}.`;
  let body = "";
  try {
    body = await response.text();
  } catch {
    return fallback;
  }

  if (!body.trim()) {
    return fallback;
  }

  try {
    const payload: unknown = JSON.parse(body);
    return extractApiErrorMessage(payload) ?? fallback;
  } catch {
    return body.trim().slice(0, 300) || fallback;
  }
}

async function apiRequest<T>(url: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  if (!headers.has("Accept")) {
    headers.set("Accept", "application/json");
  }

  let response: Response;
  try {
    response = await fetch(url, { ...init, headers });
  } catch (error) {
    if (isAbortError(error)) {
      throw error;
    }
    throw new Error(
      "Network error. Check that the app is running and try again.",
    );
  }

  if (!response.ok) {
    throw new ApiRequestError(await readApiError(response), response.status);
  }

  if (response.status === 204) {
    return undefined as T;
  }

  try {
    return (await response.json()) as T;
  } catch {
    throw new Error("The server returned an invalid JSON response.");
  }
}

function makeEmptyForm(month: string): ExpenseFormValues {
  return {
    date: defaultExpenseDate(month),
    description: "",
    category: "Food",
    amount: "",
  };
}

function categorySlug(category: Category): string {
  return category.toLowerCase();
}

export default function ExpenseTracker() {
  const [selectedMonth, setSelectedMonth] = useState(() => currentUtcMonth());
  const [expenses, setExpenses] = useState<Expense[]>([]);
  const [summary, setSummary] = useState<ExpenseSummary | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [reloadToken, setReloadToken] = useState(0);

  const [formValues, setFormValues] = useState<ExpenseFormValues>(() =>
    makeEmptyForm(currentUtcMonth()),
  );
  const [formErrors, setFormErrors] = useState<
    Partial<Record<ExpenseFormField, string>>
  >({});
  const [formError, setFormError] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [listError, setListError] = useState<string | null>(null);

  const descriptionRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!isValidMonth(selectedMonth)) {
      setExpenses([]);
      setSummary(null);
      setLoadError("Select a valid month in YYYY-MM format.");
      setIsLoading(false);
      return;
    }

    const controller = new AbortController();
    let active = true;
    const query = `month=${encodeURIComponent(selectedMonth)}`;

    setIsLoading(true);
    setLoadError(null);
    setListError(null);

    Promise.all([
      apiRequest<unknown>(`/api/expenses?${query}`, {
        signal: controller.signal,
      }),
      apiRequest<unknown>(`/api/summary?${query}`, {
        signal: controller.signal,
      }),
    ])
      .then(([expensesPayload, summaryPayload]) => {
        if (!active) {
          return;
        }
        const nextExpenses = normalizeExpensesResponse(expensesPayload);
        const nextSummary = normalizeSummary(summaryPayload);
        setExpenses(nextExpenses);
        setSummary(nextSummary);
        setIsLoading(false);
      })
      .catch((error: unknown) => {
        if (!active || isAbortError(error)) {
          return;
        }
        setExpenses([]);
        setSummary(null);
        setLoadError(
          describeError(
            error,
            "Could not load expenses for this month. Please try again.",
          ),
        );
        setIsLoading(false);
      });

    return () => {
      active = false;
      controller.abort();
    };
  }, [selectedMonth, reloadToken]);

  const monthIsValid = isValidMonth(selectedMonth);
  const categoryTotals = summary?.byCategory ?? emptyCategoryTotals();
  const maxCategoryCents = Math.max(
    1,
    ...CATEGORIES.map((category) => categoryTotals[category]),
  );
  const totalText = isLoading
    ? "Loading…"
    : loadError
      ? "Unavailable"
      : formatUsd(summary?.totalCents ?? 0);

  function handleMonthChange(value: string) {
    setSelectedMonth(value);
    setEditingId(null);
    setFormErrors({});
    setFormError(null);
    setStatusMessage(null);
    setListError(null);
    if (isValidMonth(value)) {
      setFormValues((current) => ({
        ...current,
        date: defaultExpenseDate(value),
      }));
    }
  }

  function updateField(field: ExpenseFormField, value: string) {
    setFormValues((current) => ({ ...current, [field]: value }));
    setFormErrors((current) => {
      if (!(field in current)) {
        return current;
      }
      const next = { ...current };
      delete next[field];
      return next;
    });
    setFormError(null);
  }

  function resetForm(month: string) {
    setFormValues(makeEmptyForm(month));
    setFormErrors({});
    setFormError(null);
  }

  function handleEdit(expense: Expense) {
    setEditingId(expense.id);
    setFormValues({
      date: expense.date,
      description: expense.description,
      category: expense.category,
      amount: formatAmountInput(expense.amountCents),
    });
    setFormErrors({});
    setFormError(null);
    setStatusMessage(null);
    setListError(null);
    window.requestAnimationFrame(() => descriptionRef.current?.focus());
  }

  function handleCancelEdit() {
    setEditingId(null);
    resetForm(selectedMonth);
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (isSaving) {
      return;
    }
    setFormError(null);
    setStatusMessage(null);

    const validation = validateExpenseForm(formValues);
    if (!validation.ok) {
      setFormErrors(validation.errors);
      const firstInvalid = FIELD_ORDER.find(
        (field) => validation.errors[field],
      );
      if (firstInvalid) {
        document.getElementById(`expense-${firstInvalid}`)?.focus();
      }
      return;
    }

    setFormErrors({});
    setIsSaving(true);
    const editingIdAtSubmit = editingId;
    const wasEditing = editingIdAtSubmit !== null;
    const requestUrl =
      editingIdAtSubmit !== null
        ? `/api/expenses/${encodeURIComponent(editingIdAtSubmit)}`
        : "/api/expenses";

    try {
      const payload = await apiRequest<unknown>(requestUrl, {
        method: wasEditing ? "PUT" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(validation.value),
      });
      const savedExpense = normalizeExpense(payload);
      const savedMonth = savedExpense.date.slice(0, 7);
      const targetMonth = isValidMonth(savedMonth)
        ? savedMonth
        : selectedMonth;

      setEditingId(null);
      setFormValues(makeEmptyForm(targetMonth));
      setStatusMessage(wasEditing ? "Expense updated." : "Expense added.");
      if (targetMonth !== selectedMonth) {
        setSelectedMonth(targetMonth);
      }
      setReloadToken((token) => token + 1);
    } catch (error) {
      setFormError(
        describeError(
          error,
          wasEditing
            ? "Could not update the expense. Please try again."
            : "Could not add the expense. Please try again.",
        ),
      );
    } finally {
      setIsSaving(false);
    }
  }

  async function handleDelete(expense: Expense) {
    const confirmed = window.confirm(
      "Delete this expense? This action cannot be undone.",
    );
    if (!confirmed) {
      return;
    }

    setDeletingId(expense.id);
    setListError(null);
    setStatusMessage(null);

    try {
      await apiRequest<void>(
        `/api/expenses/${encodeURIComponent(expense.id)}`,
        { method: "DELETE" },
      );
      if (editingId === expense.id) {
        handleCancelEdit();
      }
      setStatusMessage("Expense deleted.");
      setReloadToken((token) => token + 1);
    } catch (error) {
      setListError(
        describeError(
          error,
          "Could not delete the expense. Please try again.",
        ),
      );
    } finally {
      setDeletingId(null);
    }
  }

  return (
    <main className="app-shell">
      <header className="hero">
        <p className="eyebrow">Local expense tracking</p>
        <h1>Expense tracker</h1>
        <p className="hero-copy">
          Record expenses, review a month at a glance, and understand where
          your money is going.
        </p>
      </header>

      <section className="panel month-panel" aria-labelledby="month-heading">
        <div className="month-control">
          <label htmlFor="month">Month</label>
          <input
            id="month"
            name="month"
            type="month"
            value={selectedMonth}
            onChange={(event) => handleMonthChange(event.target.value)}
            aria-invalid={!monthIsValid}
            aria-describedby="month-help"
          />
        </div>
        <div className="month-summary-copy">
          <h2 id="month-heading">Selected month</h2>
          <p id="month-help">
            {monthIsValid
              ? `Showing expenses and totals for ${selectedMonth}.`
              : "Enter a valid month in YYYY-MM format."}
          </p>
        </div>
      </section>

      <div className="workspace-grid">
        <section
          className="panel form-panel"
          aria-labelledby="expense-form-heading"
        >
          <div className="panel-heading">
            <p className="eyebrow">{editingId ? "Update" : "New expense"}</p>
            <h2 id="expense-form-heading">
              {editingId ? "Edit expense" : "Add an expense"}
            </h2>
            <p>
              Fields marked as required must be completed before saving.
            </p>
          </div>

          <form
            className="expense-form"
            onSubmit={handleSubmit}
            noValidate
            aria-busy={isSaving}
          >
            <div className="field">
              <label htmlFor="expense-date">Date</label>
              <input
                id="expense-date"
                name="date"
                type="date"
                value={formValues.date}
                onChange={(event) => updateField("date", event.target.value)}
                required
                aria-invalid={Boolean(formErrors.date)}
                aria-describedby={
                  formErrors.date ? "expense-date-error" : undefined
                }
              />
              {formErrors.date && (
                <p className="field-error" id="expense-date-error">
                  {formErrors.date}
                </p>
              )}
            </div>

            <div className="field">
              <label htmlFor="expense-description">Description</label>
              <input
                ref={descriptionRef}
                id="expense-description"
                name="description"
                type="text"
                value={formValues.description}
                onChange={(event) =>
                  updateField("description", event.target.value)
                }
                placeholder="e.g. Grocery run"
                autoComplete="off"
                required
                aria-invalid={Boolean(formErrors.description)}
                aria-describedby={
                  formErrors.description
                    ? "expense-description-hint expense-description-error"
                    : "expense-description-hint"
                }
              />
              <p className="field-hint" id="expense-description-hint">
                1–120 characters after trimming.
              </p>
              {formErrors.description && (
                <p className="field-error" id="expense-description-error">
                  {formErrors.description}
                </p>
              )}
            </div>

            <div className="field">
              <label htmlFor="expense-category">Category</label>
              <select
                id="expense-category"
                name="category"
                value={formValues.category}
                onChange={(event) =>
                  updateField("category", event.target.value)
                }
                required
                aria-invalid={Boolean(formErrors.category)}
                aria-describedby={
                  formErrors.category ? "expense-category-error" : undefined
                }
              >
                {CATEGORIES.map((category) => (
                  <option key={category} value={category}>
                    {category}
                  </option>
                ))}
              </select>
              {formErrors.category && (
                <p className="field-error" id="expense-category-error">
                  {formErrors.category}
                </p>
              )}
            </div>

            <div className="field">
              <label htmlFor="expense-amount">Amount</label>
              <div className="amount-input-wrap">
                <span className="amount-prefix" aria-hidden="true">
                  $
                </span>
                <input
                  id="expense-amount"
                  name="amount"
                  type="text"
                  inputMode="decimal"
                  value={formValues.amount}
                  onChange={(event) =>
                    updateField("amount", event.target.value)
                  }
                  placeholder="0.00"
                  autoComplete="off"
                  required
                  aria-invalid={Boolean(formErrors.amount)}
                  aria-describedby={
                    formErrors.amount
                      ? "expense-amount-hint expense-amount-error"
                      : "expense-amount-hint"
                  }
                />
              </div>
              <p className="field-hint" id="expense-amount-hint">
                Positive USD amount with at most 2 decimals.
              </p>
              {formErrors.amount && (
                <p className="field-error" id="expense-amount-error">
                  {formErrors.amount}
                </p>
              )}
            </div>

            {formError && (
              <p className="form-alert" role="alert">
                {formError}
              </p>
            )}

            <div className="form-actions">
              <button className="button primary" type="submit" disabled={isSaving}>
                {editingId ? "Save expense" : "Add expense"}
              </button>
              {editingId && (
                <button
                  className="button secondary"
                  type="button"
                  onClick={handleCancelEdit}
                  disabled={isSaving}
                >
                  Cancel edit
                </button>
              )}
            </div>

            {statusMessage && (
              <p className="status-message" role="status">
                {statusMessage}
              </p>
            )}
          </form>
        </section>

        <div className="insights-column">
          <section
            className="panel summary-panel"
            aria-labelledby="summary-heading"
            aria-busy={isLoading}
          >
            <div>
              <p className="eyebrow">Month at a glance</p>
              <h2 id="summary-heading">Monthly total</h2>
            </div>
            <p className="total-amount" aria-live="polite">
              {totalText}
            </p>
          </section>

          <section
            className="panel chart-panel"
            aria-labelledby="chart-heading"
          >
            <div className="panel-heading compact-heading">
              <h2 id="chart-heading">Spending by category</h2>
              <p>
                Compare category totals for the selected month. Each bar links
                to the expense list.
              </p>
            </div>

            {isLoading ? (
              <p className="panel-state">Loading category totals…</p>
            ) : loadError ? (
              <p className="panel-state">Category totals are unavailable.</p>
            ) : (
              <div className="category-chart">
                {CATEGORIES.map((category) => {
                  const amountCents = categoryTotals[category];
                  const barWidth =
                    amountCents > 0
                      ? Math.max((amountCents / maxCategoryCents) * 100, 2)
                      : 0;

                  return (
                    <a
                      className="chart-row"
                      href="#expenses-list"
                      key={category}
                      data-category={category}
                      aria-label={`${category}: ${formatUsd(amountCents)}`}
                    >
                      <span className="chart-category">{category}</span>
                      <span className="bar-track" aria-hidden="true">
                        <span
                          className={`bar-fill bar-${categorySlug(category)}`}
                          style={{ width: `${barWidth}%` }}
                        />
                      </span>
                      <span className="chart-amount">
                        {formatUsd(amountCents)}
                      </span>
                    </a>
                  );
                })}
              </div>
            )}
          </section>
        </div>
      </div>

      <section
        className="panel expenses-panel"
        id="expenses-list"
        aria-labelledby="expenses-heading"
      >
        <div className="panel-heading expenses-heading">
          <div>
            <p className="eyebrow">Selected month</p>
            <h2 id="expenses-heading">Expenses</h2>
          </div>
          {!isLoading && !loadError && (
            <p className="expense-count" aria-live="polite">
              {expenses.length} {expenses.length === 1 ? "expense" : "expenses"}
            </p>
          )}
        </div>

        {listError && (
          <p className="form-alert" role="alert">
            {listError}
          </p>
        )}

        {isLoading ? (
          <p className="panel-state" role="status">
            Loading expenses…
          </p>
        ) : loadError ? (
          <div className="panel-state error-state">
            <p role="alert">{loadError}</p>
            <button
              className="button secondary"
              type="button"
              onClick={() => setReloadToken((token) => token + 1)}
            >
              Retry
            </button>
          </div>
        ) : expenses.length === 0 ? (
          <div className="empty-state">
            <p className="empty-title">No expenses for this month.</p>
            <p>Add an expense using the form above to start tracking.</p>
          </div>
        ) : (
          <div className="table-wrap">
            <table className="expense-table">
              <caption className="visually-hidden">
                Expenses for {selectedMonth}, in the order returned by date
                descending
              </caption>
              <thead>
                <tr>
                  <th scope="col">Date</th>
                  <th scope="col">Description</th>
                  <th scope="col">Category</th>
                  <th scope="col">Amount</th>
                  <th scope="col">Actions</th>
                </tr>
              </thead>
              <tbody>
                {expenses.map((expense) => (
                  <tr
                    key={expense.id}
                    className={editingId === expense.id ? "is-editing" : undefined}
                  >
                    <td>{expense.date}</td>
                    <td className="description-cell">{expense.description}</td>
                    <td>
                      <span className={`category-pill category-${categorySlug(expense.category)}`}>
                        {expense.category}
                      </span>
                    </td>
                    <td className="amount-cell">
                      {formatUsd(expense.amountCents)}
                    </td>
                    <td>
                      <div className="row-actions">
                        <button
                          className="button small secondary"
                          type="button"
                          onClick={() => handleEdit(expense)}
                          aria-pressed={editingId === expense.id}
                        >
                          Edit
                        </button>
                        <button
                          className="button small danger"
                          type="button"
                          onClick={() => handleDelete(expense)}
                          disabled={deletingId === expense.id}
                          aria-busy={deletingId === expense.id}
                        >
                          Delete
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </main>
  );
}
