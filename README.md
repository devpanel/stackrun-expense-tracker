# Expense tracker, a finished app for DevPanel

A small expense tracker that runs as soon as it is deployed. An AI team wrote it. It can have a team of its own beside it, that changes it when its owner asks.

| Folder | What is in it |
|---|---|
| `app/` | the app itself: Next.js, React, SQLite. [Its own README](app/README.md) says how to work on it |
| `stack/` | one Node.js program without packages that runs beside the app in its container: it meets every visitor, keeps the app running, and draws the bar on top of it |
| `.devpanel/` | what DevPanel starts |

## Set it up

Create a project in DevPanel of type Node.js with this repository as its source, and an application in it with the image `devpanel/nodejs:24-base`, 1 CPU and 2 GB of memory. It needs no database, no key and no other app. Open its address: for about a minute, the first time only, it says "Expense tracker is being set up", then the app opens by itself.

- **Data.** The expenses are in `.stack/data/`, over restarts, pauses and new deployments. An app that was made before there was this folder had them in `data/`: they move at the first start. A new app begins with sample expenses for this month and the one before, put in once.
- **A new commit** is taken at the next start: deploy it, then press **Pause** and **Unpause**. Only what is new in `app/` is built.
- **Who can see it.** Anybody who has the address can read and change the expenses. Switch **Basic authentication** on for the application if that is not wanted. An app that StackRun started opens only for the person who started it.
- **When something is wrong,** the end of `.logs/app.log` in the code editor says what; the app's page "Logs" in DevPanel shows the same.

## What the container is told

DevPanel sets these. Without them the app runs by itself, without a sign-in and without a bar.

| Name | Meaning |
|---|---|
| `PAPERCLIP_OWNER_TOKEN_SHA256` | for a stack from StackRun: the SHA-256 of its owner token. Only a ticket that StackRun makes with the token opens the app |
| `DP_BESIDE_HOSTNAME` | the address of the app's AI team, for an app that has one |

The app itself gets none of the container's settings, only its port and where its data is.

## Tests

`stack/test/front.test.js` runs on any computer: `node --test stack/test/front.test.js`. The others start programs as DevPanel's image has them, so all of them together run in it:

```sh
docker run --rm --init --network none -v "$PWD:/src:ro" -w /src --entrypoint node \
  devpanel/nodejs:24-base --test stack/test/*.test.js
```

The app's own tests are run in `app/`, with `npm test`.
