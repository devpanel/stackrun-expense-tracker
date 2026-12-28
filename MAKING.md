# For those who make it

Work goes into `develop`, by pull request: choose `develop` as its base, since GitHub offers `main`. Customers' apps are built from `main`, which gets releases only. This file and `release.js` with its test are not in them. This repository is public, `develop` too: nothing goes into it that shows how DevPanel or StackRun work inside.

## A release

Before it, and after the commit in `team/paperclip-app` was changed, a whole stack is walked through with a real Paperclip: that walk is kept elsewhere. With everything merged:

```sh
git fetch origin
git switch --detach origin/develop
node release.js 1.1.0
```

It makes one commit on top of the last release, without the history of the work and in nobody's name, and tags it `v1.1.0`. It pushes nothing: its last line is the command that does. If you do not push it, take the tag away again before the next try: `git tag -d v1.1.0`.

It holds the files that `release.js` lists, and no others. The release is refused, with the name of the file, when one is on none of its two lists, or when a line looks like a key or names a person, a run, a company, an address of an app, a machine inside or a folder of somebody's computer. Whose names those are it takes from the history. A name that stands in no commit is added in your clone: `git config --add release.name "Somebody"`. One in the history that is nobody's, such as that of a program, is left out with `git config --add release.nobody "Something"`. A new kind of file is put on one of the lists by hand: `RELEASED` for customers, `STAYS` for us.
