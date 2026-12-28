# Expense tracker, a finished app for DevPanel

A small expense tracker that runs as soon as it is deployed. An AI team wrote it. It can have a team of its own beside it, that changes it when its owner asks.

| Folder | What is in it |
|---|---|
| `app/` | the app itself: Next.js, React, SQLite. [Its own README](app/README.md) says how to work on it |
| `stack/` | one Node.js program without packages that runs beside the app in its container: it meets every visitor, keeps the app running, draws the bar on top of it, and puts the changes of the team in |
| `team/` | the AI team of a stack from StackRun: `company/` holds its five agents, its project and the task it waits with, as files that Paperclip loads; `paperclip-app` holds one commit of [devpanel/paperclip-app](https://github.com/devpanel/paperclip-app), the program that runs the team in the container beside the app |
| `.devpanel/` | what DevPanel starts: the app in its container, and `beside.sh` in the one beside it |

## Set it up

Create a project in DevPanel of type Node.js with this repository as its source, and an application in it with the image `devpanel/nodejs:24-base`, 1 CPU and 2 GB of memory. It needs no database, no key and no other app. Open its address: for about a minute, the first time only, it says "Expense tracker is being set up", then the app opens by itself.

- **Data.** The expenses are in `.stack/data/`, over restarts, pauses and new deployments. An app that was made before there was this folder had them in `data/`: they move at the first start. A new app begins with sample expenses for this month and the one before, put in once.
- **A new commit** is taken at the next start: deploy it, then press **Pause** and **Unpause**. Only what is new in `app/` is built, beside the app that runs, and tried before it takes over. While a change of the team is in, a new commit waits: `.logs/app.log` says so.
- **Back to the version before there was a `stack/`,** commit `910808a`: deploy it, run `mv .stack/data data && rm -rf .stack` in the app's folder, then press **Pause** and **Unpause**. The data has to be there before that version starts, or it begins with none. That version has no sign-in: whoever has the address gets in.
- **Who can see it.** Anybody who has the address can read and change the expenses. Switch **Basic authentication** on for the application if that is not wanted. An app that StackRun started opens only for the person who started it, and only such a one has a bar and an AI team: when somebody makes one with a team's container in DevPanel's console, there is an empty Paperclip beside the app, with a sign-in of its own. Its page tells you to open the code editor, which such an app does not have: the link that makes you its owner is in the file `.team/paperclip/owner-link.txt` on the app's disk. To try the team, start the app from StackRun.
- **When something is wrong,** the end of `.logs/app.log` in the code editor says what; the app's page "Logs" in DevPanel shows the same.

## How the team changes the app

The team works in a copy, never in the app that runs. Two commands, both run in the team's container:

```sh
bash stack/team.sh take      # the source of the running version, into .team/work/app
bash stack/team.sh hand-in   # test it, build it, try it, and put it in the place of the running version
```

`hand-in` takes about a minute, and longer when it brings a new package: run it with a time limit of ten minutes. Its last line begins with `done:` or with `refused:` and the reason. A refused change leaves everything as it was. It is refused when

- its tests or its build fail, or it is killed because it takes too much memory,
- it does not answer on a copy of the data, or in its place within five seconds,
- the version before no longer works on the data after it, or no longer shows every expense as it was: then Undo would break the app. So a change may add to the stored data, and not rename or rewrite what is there,
- a link in it leads out of the app, nothing in it is new, or it was made from a version that no longer runs.

Only the files of the app are taken from the copy, without `node_modules` and `.next`. While the versions change places, visitors wait a few seconds and nobody is refused.

**Undo** in the bar puts the version before in its place again, with the data as it is now, and then offers the change once more. It goes back one change. What was running when the container was killed is found again at the next start: `.stack/versions/` holds the running version and the one before, `.stack/state.json` says which is which.

**To move the team to another version of `paperclip-app`,** write its commit into the file `team/paperclip-app`, all 40 digits. It has to be on GitHub already: `beside.sh` fetches it from there, once, at the next start of the team's container, and starts nothing before it has it. What the team's Paperclip keeps stays where it is, in `.team/paperclip/.paperclip/`. The tests below play that program, so also try a whole stack with it: does the team load, and does a wish become a change?

## What the container is told

DevPanel sets the first two. Without the first of them the app runs by itself, without a sign-in and without a bar.

| Name | Meaning |
|---|---|
| `PAPERCLIP_OWNER_TOKEN_SHA256` | for a stack from StackRun: the SHA-256 of its owner token. Only a ticket that StackRun makes with the token opens the app. With a damaged value nothing does, and the log says so |
| `DP_BESIDE_HOSTNAME` | the address of the container beside the app. Only `.devpanel/beside.sh`, which starts the team there, goes by it |
| `PAPERCLIP_TEAM_OWN_KEY` | whether the owner may put the team on an AI key of their own. It is set as a variable of the application or of its template in DevPanel. Only `on` opens the page for such a key, and the bar leads to it. With anything else, or without it, the team works on the trial's included dollar |

The app itself gets none of the container's settings, only its port and where its data is.

## Tests

`stack/test/front.test.js` runs on any computer, and `team/test/beside.test.js`, which plays GitHub and `paperclip-app` to `.devpanel/beside.sh`, also on Windows with Git Bash: `node --test stack/test/front.test.js team/test/beside.test.js`. There it leaves out how the team is stopped, which runs only in DevPanel's image. The others start programs as the image has them, so all of them together run in it, in about five minutes:

```sh
docker run --rm --init --network none -v "$PWD:/src:ro" -w /src --entrypoint node \
  devpanel/nodejs:24-base --test --test-concurrency=1 stack/test/*.test.js team/test/*.test.js
```

`stack/test/whole/run.js` puts the whole stack up on one computer and walks through it: a small Kubernetes of its own with both containers, the real Paperclip, DevPanel's and StackRun's own code, Chrome at two sizes and by keyboard, and an AI that is played, so nothing is paid. It takes about an hour. What it needs is at its top.

The app's own tests are run in `app/`, with `npm test`.
