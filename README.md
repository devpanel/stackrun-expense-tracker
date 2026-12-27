# Expense Tracker

A single-user local expense tracker built with Node.js 24, Next.js, React,
TypeScript, and SQLite. It uses only local fake data and has no authentication or
external integrations.

## Requirements

- Node.js 24
- npm 11

## Setup

```sh
npm install
```

Dependencies are pinned by `package-lock.json`. SQLite storage uses Node's
built-in `node:sqlite` module, so there is no native SQLite dependency to compile.

## Database

Set `EXPENSE_DB_PATH` to the SQLite database file to use:

```sh
EXPENSE_DB_PATH=/tmp/expense-tracker/expenses.db npm start
```

The parent directory is created automatically, and the schema is initialized on
the first database access. If `EXPENSE_DB_PATH` is not set, the app uses
`./data/expenses.db`. A fresh database starts empty. Data persists across server
restarts at the same path.

Amounts are stored and returned as integer cents (`amountCents`). All SQL values
are passed through parameterized statements.

## Scripts

```sh
npm run dev        # Development server
npm run build      # Production build
npm start          # Start the production build
npm test           # Backend unit and handler tests
npm run typecheck  # TypeScript checking
```

`npm start` serves the production build on port 3000 by default and respects
Next.js/Node port configuration.

## API

All API responses use `Content-Type: application/json` and require no
authentication.

### `GET /api/health`

Returns `200` with `{"ok":true}`.

### `GET /api/expenses?month=YYYY-MM`

Returns `200` with `{"expenses":[...]}` for the selected month, sorted by date
descending with a deterministic tie order. A missing or invalid month returns
`400`.

### `POST /api/expenses`

Request body:

```json
{
  "date": "2025-02-14",
  "description": "Team lunch",
  "category": "Food",
  "amountCents": 2599
}
```

Returns `201` with the created expense. Invalid input returns `400`.

### `PUT /api/expenses/{id}`

Accepts the same full request body as `POST`. Returns `200` with the updated
expense, `400` for invalid input, or `404` when the id does not exist.

### `DELETE /api/expenses/{id}`

Returns `204` when deleted or `404` when the id does not exist.

### `GET /api/summary?month=YYYY-MM`

Returns `200` with the month's total and every category subtotal:

```json
{
  "totalCents": 2599,
  "byCategory": {
    "Food": 2599,
    "Transport": 0,
    "Housing": 0,
    "Utilities": 0,
    "Other": 0
  }
}
```

### Expense shape

```json
{
  "id": "string",
  "date": "YYYY-MM-DD",
  "description": "trimmed string of 1 to 120 characters",
  "category": "Food | Transport | Housing | Utilities | Other",
  "amountCents": 2599
}
```

Server validation requires a real calendar date (`YYYY-MM-DD`), trims the
description and limits it to 1–120 characters, accepts only the five listed
categories, and requires `amountCents` to be a positive safe integer. Invalid
JSON or validation failures return a JSON error message with status `400`.

## Tests

```sh
npm test
```

The backend test suite covers input validation, malformed JSON, health and CRUD
handlers, month filtering, sorting and deterministic tie order, summaries with
zero categories, update/delete/404 behavior, SQL parameterization, and database
persistence after reopening the connection.

## On DevPanel

The app runs as a Node.js application of its own: no database, no key and no other
app is needed. DevPanel starts `.devpanel/custom_package_installer.sh`, which installs,
builds and starts it. The first start takes about a minute; the expenses are kept in
`data/`, over restarts, pauses and new deployments. A new commit is taken at the
next start: deploy it, then press **Pause** and **Unpause**.

Anybody who has the address can read and change the expenses. Switch **Basic
authentication** on for the application if that is not wanted.
