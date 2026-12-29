'use strict';
// What customers get, in one command:
//
//   node release.js 1.1.0
//
// It makes one commit on top of the last release, tagged v1.1.0, that holds only what is on the list below, and says how
// it is put on GitHub. It pushes nothing, and touches neither the branch nor the files somebody works on.
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');

// DevPanel builds customers' apps from this branch. The work is merged into the other one.
const BRANCH = 'main';
const WORK = 'develop';
const LAST = `refs/remotes/origin/${BRANCH}`;
// No name and no address of anybody: ".invalid" belongs to nobody for good. The hour is in UTC.
const [NAME, EMAIL] = ['StackRun', 'release@stackrun.invalid'];

// A file of a new kind or in a new place stops the release until somebody has put it on one of these two lists.
const RELEASED = [
  /^(README\.md|\.gitattributes|\.gitignore)$/,
  /^\.devpanel\/\w+\.sh$/,
  /^app\/(README\.md|package(-lock)?\.json|tsconfig\.json|next\.config\.ts|next-env\.d\.ts)$/,
  /^app\/src\/.+\.(tsx?|css|svg)$/,
  /^app\/tests\/[\w-]+\.test\.ts$/,
  /^stack\/(test\/)?[\w.-]+\.js$/,
  /^stack\/[\w-]+\.sh$/,
  /^team\/(paperclip-app|company\/(\.paperclip\.yaml|COMPANY\.md)|test\/[\w.-]+\.js)$/,
  /^team\/company\/(agents|projects|tasks)\/[\w-]+\/(AGENTS|PROJECT|TASK)\.md$/,
];
// Only for those who make it.
const STAYS = [/^(MAKING\.md|release\.js)$/, /^stack\/test\/release\.test\.js$/];

// Tests may make up a person at these.
const NOBODY = /@example\.(com|test)$/i;
// The last three are what a value looks like that nobody would make up: a password in an address, and long random text.
const KEYS = [
  /\bsk[-_][\w-]{16,}|\bgh[a-z]_\w{20,}|\bgithub_pat_\w{20,}|\bglpat-[\w-]{16,}|\bAKIA[0-9A-Z]{16}\b|\bAIza[\w-]{30,}|\bhvs\.[\w-]{20,}|\bnpm_\w{30,}/,
  /\bxox[a-z]-[\w-]{10,}|hooks\.slack\.com\/services\/\w|\bpcp_\w{12,}|\beyJ[\w-]{10,}\.[\w-]{10,}|\bv1\.[\w-]{40,}|BEGIN [A-Z ]*PRIVATE KEY|\b(Bearer|Basic) (?=\S*\d)[\w.~+/-]{12,}/,
  /\w:\/\/[^\s:/@]+:[^\s@/$]+@/,
  /\b[0-9a-f]{48,}\b/i,
  /(?<![\w+/.-])(?=[\w+-]*[a-z])(?=[\w+-]*[A-Z])(?=[\w+-]*\d)[\w+-]{40,}={0,2}(?![\w+/.-])/,
];
const FORBIDDEN = [
  ['looks like a key', ...KEYS],
  ['names a run or a company', /\b[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}\b/i],
  ['names an address of an app', /\bdev-\w+-\w+-\w+\.[\w-]+\.\w+/],
  ['names a folder of somebody\'s computer', /(?<!\w)[A-Za-z]:[\\/]+\w|\/home\/[\w.-]+\/[\w.-]|\/Users\/\w/],
  ['names a machine inside', /(?<![\w.])(?!127\.|0\.0\.0\.0)\d{1,3}(\.\d{1,3}){3}(?![\w.])|\.devpanel\.com\b|\bgitlab\.com\b/],
];

const fail = (reasons) => {
  for (const reason of reasons) console.error(`refused: ${reason}`);
  if (reasons.length > 1) console.error('Nothing was released.');
  process.exit(1);
};
const git = (args, { input, env } = {}) => {
  const r = spawnSync('git', args, { cwd: __dirname, input, env: { ...process.env, ...env }, encoding: 'utf8', maxBuffer: 2 ** 27 });
  if (r.status !== 0) fail([`git ${args[0]}: ${r.stderr.trim()}`]);
  return r.stdout;
};
const isThere = (ref) => spawnSync('git', ['rev-parse', '-q', '--verify', ref], { cwd: __dirname }).status === 0;
const matches = (list, file) => list.some((one) => one.test(file));
const escaped = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const version = process.argv[2] ?? '';
if (!/^\d+\.\d+\.\d+$/.test(version)) fail(['which version? For example: node release.js 1.1.0']);
const tag = `v${version}`;
if (isThere(`refs/tags/${tag}`)) fail([`${tag} is there already`]);
const open = git(['status', '--porcelain', '-z']).split('\0').filter(Boolean);
if (open.length) fail([`${open[0].slice(3)} is not committed`]);
for (const branch of [BRANCH, WORK]) if (!isThere(`refs/remotes/origin/${branch}`)) fail([`origin/${branch} is not known here: git fetch origin`]);
if (git(['rev-parse', 'HEAD']) !== git(['rev-parse', `refs/remotes/origin/${WORK}`])) fail([`what is checked out is not origin/${WORK}`]);

// Everybody who worked on it, by the history itself, and whom "git config release.name" names in this clone, so that no
// name has to be written down here. GitHub signs what is merged there; "release.nobody" names others that are no person.
const set = (key) => spawnSync('git', ['config', '--get-all', key], { cwd: __dirname, encoding: 'utf8' }).stdout.split('\n');
const nobody = [NAME, EMAIL, 'GitHub', 'noreply@github.com', ...set('release.nobody')];
const people = [...new Set([...git(['log', '--format=%an%n%ae%n%cn%n%ce']).split('\n'), ...set('release.name')])]
  .filter((who) => who.length > 2 && !nobody.includes(who));
// A file's name writes a space as "-" or "_".
const person = new RegExp(`(?<![a-z0-9.])(${people.map((who) => escaped(who).replace(/ /g, '[ _-]')).join('|')})(?![a-z0-9])`, 'i');
const emails = /[\w.+-]+@[\w-]+(\.[\w-]+)*\.[a-z]{2,}/gi;
const saysWho = (line) => person.test(line) || (line.match(emails) ?? []).some((email) => !NOBODY.test(email));

// Mode, kind, content and place of every file of the commit.
const files = git(['ls-tree', '-r', '-z', 'HEAD']).split('\0').filter(Boolean).map((line) => /^(\d+) (\w+) (\w+)\t(.*)$/s.exec(line).slice(1));
// The line itself is not said: it may be a key.
const whatIsIn = (text) => {
  // The checksum of a package.
  const line = text.replace(/^\s*"integrity": "sha512-[\w+/=]+",?$/, '');
  return FORBIDDEN.find(([, ...looks]) => looks.some((one) => one.test(line)))?.[0] ?? (saysWho(line) ? 'names a person' : null);
};
const wrong = [];
const taken = [];
for (const [mode, kind, id, file] of files) {
  if (matches(STAYS, file)) continue;
  if (!matches(RELEASED, file) || kind !== 'blob' || !mode.startsWith('100')) { wrong.push(`${file}: is not on the list`); continue; }
  if (whatIsIn(file)) wrong.push(`${file}: its own name ${whatIsIn(file)}`);
  git(['cat-file', 'blob', id]).split('\n').forEach((line, i) => {
    const why = whatIsIn(line);
    if (why) wrong.push(`${file}: line ${i + 1} ${why}`);
  });
  taken.push(`${mode} ${id}\t${file}\0`);
}
if (wrong.length) fail(wrong);

const index = { GIT_INDEX_FILE: `${git(['rev-parse', '--absolute-git-dir']).trim()}/release-index` };
git(['read-tree', '--empty'], { env: index });
git(['update-index', '-z', '--index-info'], { env: index, input: taken.join('') });
const tree = git(['write-tree'], { env: index }).trim();
fs.rmSync(index.GIT_INDEX_FILE);
if (git(['rev-parse', `${LAST}^{tree}`]).trim() === tree) fail(['nothing is new since the last release']);
const now = `${Math.floor(Date.now() / 1000)} +0000`;
const made = git(['commit-tree', tree, '-p', LAST, '-m', `Expense tracker ${version}`], {
  env: { GIT_AUTHOR_NAME: NAME, GIT_AUTHOR_EMAIL: EMAIL, GIT_AUTHOR_DATE: now, GIT_COMMITTER_NAME: NAME, GIT_COMMITTER_EMAIL: EMAIL, GIT_COMMITTER_DATE: now },
}).trim();
git(['update-ref', `refs/tags/${tag}`, made]);
console.log(`${tag} holds ${taken.length} files; ${files.length - taken.length} stay here. Look at it: git show --stat ${tag}`);
console.log(`Then: git push origin ${tag} ${made}:refs/heads/${BRANCH}`);
