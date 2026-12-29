'use strict';
// Loaded before the stack's program: ends it as a killed container ends, before the n-th thing that it does to the disk
// or starts, counted from when there is a file "kill-at" with this n in it.
const childProcess = require('child_process');
const fs = require('fs');
const { DatabaseSync } = require('node:sqlite');

const { existsSync, readFileSync } = fs;
let left;
const before = (owner, name) => {
  const real = owner[name];
  owner[name] = function counted(...args) {
    if (existsSync('kill-at')) left = (left ?? Number(readFileSync('kill-at', 'utf8'))) - 1;
    if (left === 0) process.kill(process.pid, 'SIGKILL');
    return real.apply(this, args);
  };
};
for (const name of ['writeFileSync', 'renameSync', 'rmSync', 'cpSync', 'mkdirSync', 'copyFileSync']) before(fs, name);
for (const name of ['rm', 'cp']) before(fs.promises, name);
before(childProcess, 'spawn');
before(DatabaseSync.prototype, 'prepare');
