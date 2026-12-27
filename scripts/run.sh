#!/bin/bash
# Builds the app when its commit is new, and keeps it running. What it keeps is in
# data/: git ignores that folder, so a deployment leaves it alone.
cd "$APP_ROOT" || exit 1
mkdir -p .logs data
# To a file for the code editor, and to the container's own output, which the app's
# page "Logs" in DevPanel shows.
console=/proc/1/fd/1
{ true > $console; } 2> /dev/null || console=/dev/null
exec > >(tee .logs/app.log > $console) 2>&1
export NEXT_TELEMETRY_DISABLED=1 PORT="${PORT:-3000}"
export EXPENSE_DB_PATH="${EXPENSE_DB_PATH:-$PWD/data/expenses.db}"
say() { echo "[expense-tracker] $(date -u +%FT%TZ) $*"; }

# The folder may belong to another user, which git refuses unless told.
commit=$(git -c safe.directory='*' rev-parse HEAD)
if [ ! -f .next/BUILD_ID ] || [ "$commit" != "$(cat .next/commit 2> /dev/null)" ]; then
  node scripts/waiting.js &
  waiting=$!
  until say "building $commit" && npm ci --include=dev --no-audit --no-fund && npm run build; do
    say "could not be built, again in 30 s"
    sleep 30
  done
  echo "$commit" > .next/commit
  kill "$waiting"
  wait "$waiting"
fi

while true; do
  say "starting"
  node_modules/.bin/next start
  say "stopped with code $?, again in 5 s"
  sleep 5
done
