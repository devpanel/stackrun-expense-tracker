#!/bin/bash
# The two commands with which the team changes the app. They run in the team's container, which can read all of this
# folder and write only to .team/.
#   take      puts the source of the running version into .team/work/app
#   hand-in   tests, builds and tries what is there now, and puts it in the place of the running version
cd "$(dirname "$0")/.." || exit 1
work=.team/work
running() { node -p 'JSON.parse(fs.readFileSync(".stack/state.json")).running'; }
# The packages are those of the version, not a copy: 350 MB.
based_on() { rm -rf $work/app/node_modules && ln -s "$PWD/.stack/versions/$1/node_modules" $work/app/node_modules && echo "$1" > $work/from; }

case $1 in
take)
  n=$(running) || { echo "The app has no version yet."; exit 1; }
  # The folder itself stays: somebody may be standing in it.
  rm -rf $work/app.before
  mkdir -p $work/app $work/app.before
  find $work/app -mindepth 1 -maxdepth 1 -exec mv -t $work/app.before {} +
  rsync -a --exclude=/node_modules --exclude=/.next ".stack/versions/$n/" $work/app/ && based_on "$n" || exit 1
  echo "Version $n is in $PWD/$work/app. What was there before is in $PWD/$work/app.before."
  echo "Change it, try it with: npm test. For a new package: rm node_modules && npm install <name>."
  echo "Then: bash $PWD/stack/team.sh hand-in"
  ;;
hand-in)
  from=$(cat $work/from 2> /dev/null) || { echo "refused: there is no copy yet. First: bash $PWD/stack/team.sh take"; exit 1; }
  while IFS= read -r line; do echo "$line"; last=$line; done < <(curl -sSN --data "{\"from\":$from}" http://127.0.0.1:3020/hand-in 2>&1)
  if [[ $last != done:* && $last != refused:* ]]; then
    # The app's container was started again in the middle, for example because the build took too much memory. The
    # minute is chosen: which version runs is on the disk, also when the app is not back by then.
    echo "The app was started again in the middle. Waiting for it."
    for _ in {1..60}; do curl -s -o /dev/null http://127.0.0.1:3020/ && break; sleep 1; done
    if [ "$(running)" = "$from" ]; then last="refused: the app was started again in the middle, and version $from runs on. Hand it in again"; else last="done: version $(running) runs"; fi
    echo "$last"
  fi
  [[ $last == done:* ]] && based_on "$(running)"
  ;;
*)
  echo "Usage: bash stack/team.sh take | hand-in"
  exit 2
  ;;
esac
