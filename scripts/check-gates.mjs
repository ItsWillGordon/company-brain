#!/usr/bin/env node
// The approval gate. Three ways to run it:
//
//   node scripts/check-gates.mjs
//       By hand or in CI. Checks the files in the working tree.
//
//   node scripts/check-gates.mjs --pre-push <remote name> < refs-from-git
//       From .githooks/pre-push. Reads the pushed refs from stdin and checks
//       what is in the commits being pushed, whatever the branch is called.
//
//   node scripts/check-gates.mjs --job --root <worktree> --base <sha> --head <sha> --branch <name> --allowed "a/**,b/**"
//       From the night runner, after a job. The runner starts this from its
//       own locked copy of the scripts, never from the job's worktree, and
//       pushes exactly the commit named by --head.
//
// Checks:
//   1. Nothing is pushed straight to main (pre-push).
//   2. A night branch changes no protected path (gates/protected-paths.txt),
//      and adds no symlink, nested repository, .gitattributes or .gitmodules.
//   3. A night job changes nothing outside its allowed paths, leaves no
//      ignored or uncommitted file behind and stays on its own branch (--job).
//   4. Skills and night jobs name capabilities, never a connector's tool id.
//   5. Notes, skills and jobs hold nothing that looks like a credential.
//   6. .gitignore still keeps per-machine files and secrets out of git.
//
// Renames are compared as a delete plus an add, so moving a protected file
// somewhere else counts as changing it. File names are read NUL-separated,
// so an accent or a space in a name can't hide it from a pattern.
//
// Exit 0 when everything passes, 1 when anything fails, 2 on a usage error.

import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  branchOfRef,
  isNightBranch,
  MAIN_REFS,
  missingIgnores,
  outsideAllowed,
  parsePatternFile,
  parsePushedRefs,
  parseRawDiff,
  protectedHits,
  SAFE_GIT,
  secretHits,
  structuralHits,
  toolIdHits,
} from './lib/gates.mjs';
import { readVault, VAULT_DIRS } from './lib/vault.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const EMPTY_TREE = '4b825dc642cb6eb9a060e54bf8d69288fbee4904';

// Every git call goes through here, with the settings that stop a tree's own
// files from making git run a program.
function tryGit(root, args) {
  try {
    return execFileSync('git', [...SAFE_GIT, ...args], {
      cwd: root,
      encoding: 'utf8',
      env: { ...process.env, GIT_CONFIG_NOSYSTEM: '1', GIT_TERMINAL_PROMPT: '0' },
      stdio: ['ignore', 'pipe', 'ignore'],
      maxBuffer: 32 * 1024 * 1024,
    });
  } catch {
    return null;
  }
}

const line = (out) => (out === null ? null : out.replace(/\n$/, ''));

function parseArgs(argv) {
  const args = { job: false, prePush: false, root: null, base: null, head: null, branch: null, allowed: null, protected: null };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--job') args.job = true;
    else if (a === '--pre-push') {
      args.prePush = true;
      if (argv[i + 1] && !argv[i + 1].startsWith('--')) i++; // the remote name git passes along
    } else if (['--root', '--base', '--head', '--branch', '--allowed', '--protected'].includes(a)) {
      if (argv[i + 1] === undefined) throw new Error(`${a} needs a value`);
      args[a.slice(2)] = argv[++i];
    } else throw new Error(`unknown option: ${a}`);
  }
  if (args.job && !(args.root && args.base && args.head && args.branch && args.allowed)) {
    throw new Error('--job needs --root, --base, --head, --branch and --allowed');
  }
  for (const sha of [args.base, args.head]) {
    if (sha !== null && !/^[0-9a-f]{40,64}$/.test(sha)) throw new Error('--base and --head must be full commit ids');
  }
  return args;
}

// What changed between two commits: [{ path, mode, status }].
function changes(root, base, head) {
  const raw = tryGit(root, ['diff', '--raw', '-z', '--no-renames', '--no-abbrev', '--no-textconv', '--no-ext-diff', base, head]);
  return raw === null ? null : parseRawDiff(raw);
}

// The notes, skills and jobs as they are in one commit.
function readVaultAt(root, sha) {
  const listing = tryGit(root, ['ls-tree', '-r', '-z', '--name-only', sha, '--', ...VAULT_DIRS]);
  if (listing === null) return null;
  const files = [];
  for (const path of listing.split('\0').filter((p) => p.endsWith('.md'))) {
    const text = tryGit(root, ['show', '--no-textconv', '--no-ext-diff', `${sha}:${path}`]);
    if (text !== null) files.push({ path, text });
  }
  return files;
}

function main() {
  let args;
  try {
    args = parseArgs(process.argv.slice(2));
  } catch (err) {
    console.error(`check-gates: ${err.message}`);
    return 2;
  }
  const root = resolve(args.root ?? join(here, '..'));
  let failures = 0;
  const pass = (msg) => console.log(`[pass] ${msg}`);
  const fail = (msg, lines = []) => {
    failures++;
    console.log(`[FAIL] ${msg}`);
    // Control characters in a file name are shown as codes, so a name can't rewrite the report.
    for (const l of lines.slice(0, 20)) {
      console.log(`       ${String(l).replace(/[\u0000-\u001f\u007f]/g, (c) => `\\x${c.charCodeAt(0).toString(16).padStart(2, '0')}`)}`);
    }
  };

  // In --job mode the list comes from beside this script, which the runner
  // keeps out of the job's way. It is never read from the tree being checked.
  const listFile = resolve(args.protected ?? join(args.job ? join(here, '..') : root, 'gates', 'protected-paths.txt'));
  const protectedPatterns = existsSync(listFile) ? parsePatternFile(readFileSync(listFile, 'utf8')) : null;
  if (!protectedPatterns || protectedPatterns.length === 0) fail('gates/protected-paths.txt is missing or empty');

  const contentChecks = (files, label) => {
    const shared = files.filter((f) => !f.path.startsWith('notes/'));
    const tools = toolIdHits(shared);
    if (tools.length) {
      fail(`${label}: skills and jobs must name a capability from tools/capabilities.yaml`, tools.map((h) => `${h.file}:${h.line} ${h.detail}`));
    } else pass(`${label}: no connector tool ids in ${shared.length} skill and job files`);
    const secrets = secretHits(files);
    if (secrets.length) fail(`${label}: possible credentials`, secrets.map((h) => `${h.file}:${h.line} ${h.detail}`));
    else pass(`${label}: nothing that looks like a credential in ${files.length} files`);
  };

  // The checks every night branch gets, from a hook or from the runner.
  const nightChecks = (entries, label) => {
    const paths = entries.map((e) => e.path);
    const hits = protectedPatterns ? protectedHits(paths, protectedPatterns) : paths;
    if (hits.length) fail(`${label}: protected paths changed (a person makes these changes)`, hits);
    else pass(`${label}: no protected path changed (${paths.length} files changed)`);
    const structural = structuralHits(entries);
    if (structural.length) fail(`${label}: changes no night job may make`, structural);
    else pass(`${label}: no symlink, nested repository or git control file added`);
  };

  if (args.prePush) {
    const refs = parsePushedRefs(readFileSync(0, 'utf8'));
    console.log(`check-gates: ${refs.length} ref(s) being pushed`);
    for (const ref of refs) {
      const name = branchOfRef(ref.remoteRef);
      if (MAIN_REFS.includes(ref.remoteRef)) {
        fail(`${name}: nothing is pushed straight to ${name}. Push a branch and open a pull request.`);
        continue;
      }
      if (isNightBranch(name)) {
        // Compare with what the remote already has, or with main for a new branch.
        const mainSha = line(tryGit(root, ['rev-parse', '--verify', '--quiet', 'origin/main'])) ?? line(tryGit(root, ['rev-parse', '--verify', '--quiet', 'main']));
        const base = (ref.remoteSha && tryGit(root, ['cat-file', '-e', ref.remoteSha]) !== null ? ref.remoteSha : null)
          ?? (mainSha ? line(tryGit(root, ['merge-base', mainSha, ref.localSha])) : null)
          ?? EMPTY_TREE;
        const entries = changes(root, base, ref.localSha);
        if (entries === null) fail(`${name}: could not work out what this push changes`);
        else nightChecks(entries, name);
      }
      const files = readVaultAt(root, ref.localSha);
      if (files === null) fail(`${name}: could not read the pushed commit`);
      else contentChecks(files, name);
    }
  } else if (args.job) {
    console.log(`check-gates: job branch ${args.branch} at ${args.head.slice(0, 12)}`);
    const branch = line(tryGit(root, ['rev-parse', '--abbrev-ref', 'HEAD']));
    if (branch !== args.branch) fail(`the worktree is on "${branch}", expected "${args.branch}"`);
    const dirty = tryGit(root, ['status', '--porcelain', '--ignored', '-z']);
    if (dirty === null) fail('could not read the worktree status');
    else if (dirty !== '') fail('files were left behind that are ignored or uncommitted', dirty.split('\0').filter(Boolean));
    else pass('nothing ignored or uncommitted is left in the worktree');
    const entries = changes(root, args.base, args.head);
    if (entries === null) fail(`could not compare ${args.head.slice(0, 12)} with ${args.base.slice(0, 12)}`);
    else {
      nightChecks(entries, 'job');
      const allowed = args.allowed.split(',').map((s) => s.trim()).filter(Boolean);
      const outside = outsideAllowed(entries.map((e) => e.path), allowed);
      if (outside.length) fail(`changes fall outside the job's allowed paths (${allowed.join(', ')})`, outside);
      else pass("every change is inside the job's allowed paths");
    }
    const files = readVaultAt(root, args.head);
    if (files === null) fail('could not read the commit to be pushed');
    else contentChecks(files, 'commit');
  } else {
    console.log('check-gates: working tree');
    contentChecks(readVault(root), 'working tree');
  }

  if (!args.prePush) {
    const ignoreText = args.job ? tryGit(root, ['show', `${args.head}:.gitignore`]) : existsSync(join(root, '.gitignore')) ? readFileSync(join(root, '.gitignore'), 'utf8') : null;
    const missing = ignoreText === null ? ['.gitignore itself'] : missingIgnores(ignoreText);
    if (missing.length) fail('.gitignore no longer ignores', missing);
    else pass('.gitignore keeps secrets and per-machine files out');
  }

  console.log(failures === 0 ? 'check-gates: all checks passed' : `check-gates: ${failures} check(s) failed`);
  return failures === 0 ? 0 : 1;
}

process.exitCode = main();
