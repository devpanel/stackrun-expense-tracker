# For those who make it

Work goes into `develop`, by pull request. Customers' apps are built from `main`, which gets releases only. This file, `release.js` and `stack/test/whole/` are not in them.

## The whole stack on one computer

`stack/test/whole/run.js` puts the whole stack up on one computer and walks through it: a small Kubernetes of its own with both containers, the real Paperclip, DevPanel's and StackRun's own code, Chrome at two sizes and by keyboard, and an AI that is played, so nothing is paid. It takes about an hour. What it needs is at its top. Run it before a release, and after the commit in `team/paperclip-app` was changed.

## A release

With everything merged and `develop` checked out:

```sh
git fetch origin
node release.js 1.1.0
```

It makes one commit on top of the last release, without the history of the work and in nobody's name, and tags it `v1.1.0`. It pushes nothing: its last line is the command that does.

It holds the files that `release.js` lists, and no others. The release is refused, with the name of the file, when one is on none of its two lists, or when a line looks like a key or names a person, a run, a company, an address of an app or a folder of somebody's computer. Whose names those are it takes from the history. A new kind of file is put on one of the lists by hand: `RELEASED` for customers, `STAYS` for us.
