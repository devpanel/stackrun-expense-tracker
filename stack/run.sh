#!/bin/bash
# Keeps stack/main.js running.
cd "$APP_ROOT" || exit 1
mkdir -p .logs
# To a file for the code editor, and to the container's own output, which the app's
# page "Logs" in DevPanel shows.
console=/proc/1/fd/1
{ true > $console; } 2> /dev/null || console=/dev/null
exec > >(tee .logs/app.log > $console) 2>&1

while true; do
  node stack/main.js
  echo "[stack] $(date -u +%FT%TZ) stopped with code $?, again in 2 s"
  sleep 2
done
