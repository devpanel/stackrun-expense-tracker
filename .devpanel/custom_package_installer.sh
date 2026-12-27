#!/bin/bash
# DevPanel runs this at every start of the container and once more while it makes
# the app, and waits for it. So it only starts the app in the background; the lock
# keeps the second call from starting a second one.
cd "$APP_ROOT" || exit 1
setsid nohup flock -n /tmp/expense-tracker.lock bash scripts/run.sh > /dev/null 2>&1 < /dev/null &
exit 0
