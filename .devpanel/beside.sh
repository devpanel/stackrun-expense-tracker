#!/bin/bash
# DevPanel's template runs this in the container beside the app, and again when it ends. It starts the AI team of the
# stack: Paperclip, with the team that team/company describes. Of the app's disk only .team/ can be written to here.
app=$APP_ROOT
export APP_ROOT="$app/.team/paperclip" PORT=3100 PAPERCLIP_PUBLIC_URL="https://$DP_BESIDE_HOSTNAME"
export PAPERCLIP_TEAM_DIR="$app/team/company" PAPERCLIP_TEAM_WORK="$app/.team/work/app" PAPERCLIP_TEAM_HOME="https://$DP_HOSTNAME"
# A trial works on its included dollar and takes no key of its owner's own. Only "on" opens the page for one: paperclip-app
# itself opens it for every word but "off", so whoever writes "false" would have opened it.
[ "${PAPERCLIP_TEAM_OWN_KEY:-}" = on ] || PAPERCLIP_TEAM_OWN_KEY=off
export PAPERCLIP_TEAM_OWN_KEY
mkdir -p "$APP_ROOT/.logs" && cd "$APP_ROOT" || exit 1
# To a file, which scripts/run.sh keeps small, and to the container's own output, which more people can read than may own
# this Paperclip: when it sets itself up on a database that is there already, it prints a link that makes its reader the
# owner. To the last word: see stop.
exec > >(trap '' TERM; sed -u 's#/invite/[A-Za-z0-9_-]*#/invite/***#g' | tee -a .logs/paperclip.log) 2>&1

# The commit of paperclip-app that this team was tried with. It is fetched once: a stack that wakes up needs no GitHub.
# From an empty .git each time, because a fetch that was cut off leaves locks behind. The 30 s between two tries are chosen.
want=$(cat "$app/team/paperclip-app")
until [ "$(git rev-parse HEAD 2> /dev/null)" = "$want" ]; do
  rm -rf .git
  git init -q && git fetch -q --depth 1 https://github.com/devpanel/paperclip-app "$want" && git checkout -q --force --detach FETCH_HEAD && break
  echo "[team] $(date -u +%FT%TZ) paperclip-app could not be fetched, again in 30 s"
  sleep 30
done

# When the container is told to stop, the word comes to this script. Paperclip gets it from here, closes what its agents are
# doing and is waited for. It has a session of its own because it may hear the word only once: at the second it ends at once,
# and npm, which started it, hands it on as well.
stop() {
  pkill -TERM -s "$team" -f node_modules/.bin/paperclipai
  while pgrep -s "$team" -f node_modules/.bin/paperclipai > /dev/null; do sleep 0.2; done
  kill -- "-$team" 2> /dev/null
  exit
}
trap stop TERM
setsid bash scripts/run.sh &
team=$!
wait "$team"
stop
