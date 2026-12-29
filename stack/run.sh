#!/bin/bash
# Keeps stack/main.js running.
cd "$APP_ROOT" || exit 1
mkdir -p .logs

# The log is on the disk that is kept: above 5 MB only the last 1 MB stays. It is cut in
# place, so that whoever has it open goes on writing to it.
trim_log() {
  [ "$(stat -c %s .logs/app.log 2> /dev/null || echo 0)" -gt 5242880 ] || return
  local kept
  kept=$(mktemp) || return
  # The cut lands inside a line, which is left out.
  { echo "[stack] $(date -u +%FT%TZ) the log was over 5 MB: this is the last 1 MB of it"
    tail -c 1048576 .logs/app.log | tail -n +2; } > "$kept" && cat "$kept" > .logs/app.log
  rm -f "$kept"
}
trim_log

# To a file for the code editor, and to the container's own output, which the app's
# page "Logs" in DevPanel shows.
console=/proc/1/fd/1
{ true > $console; } 2> /dev/null || console=/dev/null
exec > >(tee -a .logs/app.log > $console) 2>&1
# Chosen: every five minutes. The app can run for weeks without a restart.
while true; do sleep 300; trim_log; done &

while true; do
  node stack/main.js
  echo "[stack] $(date -u +%FT%TZ) stopped with code $?, again in 2 s"
  sleep 2
done
