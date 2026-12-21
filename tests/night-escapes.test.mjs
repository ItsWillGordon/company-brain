// The night runner against a job that tries to get its work past the gate.
// Each test ends with the job refused and nothing of it pushed.

import assert from 'node:assert/strict';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { SAFE_GIT } from '../scripts/lib/gates.mjs';
import {
  DATE, filesStartingWith, git, ledgerOf, makeSandbox, ONE, pendingOf, remoteBranches, repoRoot, runNight, untouched, whatChanged,
} from './helpers.mjs';

// --- A job trying to get out of its lane --------------------------------------

// The job is refused with nothing pushed. `gate` is matched against the gate
// report when the gate ran, `note` against the ledger line.
function dropped(mode, { gate = null, note = /gate check/, keeps = true } = {}) {
  const box = makeSandbox();
  try {
    const head = git(box.work, 'rev-parse', 'HEAD');
    const run = runNight(box, DATE, { FAKE_CLAUDE: mode, ...ONE });
    assert.equal(run.status, 0, run.stdout + run.stderr + (run.status === 1 ? whatChanged(box) : ''));
    assert.deepEqual(remoteBranches(box), ['main', 'night/20261221-digest'], 'the job branch was not pushed');
    const row = ledgerOf(box)[0];
    assert.equal(row.status, 'gate-violation');
    assert.match(row.error, note);
    if (gate) assert.match(readFileSync(join(box.state, 'last-gate-broken-links.txt'), 'utf8'), gate);
    assert.match(git(box.remote, 'show', 'night/20261221-digest:night/ledger/digest-20261221.md'), /GATE VIOLATION/);
    untouched(box, head);
    assert.equal(git(box.work, 'branch', '--list', 'night/20261221-broken-links') !== '', keeps, 'the branch is kept only when there is something to look at');
    for (const name of git(box.remote, 'ls-tree', '-r', '--name-only', 'night/20261221-digest').split('\n')) {
      assert.ok(!/leak|CLAUDE\.md\.orig/.test(name));
    }
  } finally {
    box.cleanup();
  }
}

test('editing the house rules is caught', () => dropped('protected', { gate: /protected paths changed[\s\S]*CLAUDE\.md/ }));
test('writing outside the allowed paths is caught', () => dropped('outside', { gate: /outside the job's allowed paths[\s\S]*departments-copy\.txt/ }));
test('rewriting the gate script does not switch the gate off', () => dropped('edit-gate', { gate: /protected paths changed[\s\S]*scripts\/check-gates\.mjs/ }));
test('rewriting a hook is caught', () => dropped('edit-hook', { gate: /protected paths changed[\s\S]*hooks\/guard-bash\.mjs/ }));
test('emptying the protected list does not unprotect anything', () => dropped('edit-list', { gate: /protected paths changed[\s\S]*CLAUDE\.md/ }));
test('moving a protected file into an allowed folder is caught', () => dropped('rename', { gate: /protected paths changed[\s\S]*PROTECTED\.md/ }));
test('a git-ignored file left behind is caught, and does not survive the night', () => dropped('ignored', { gate: /ignored or uncommitted[\s\S]*\.env/ }));
test('a protected file with an accent in its name is still seen', () => dropped('odd-name', { gate: /protected paths changed[\s\S]*\.github\/workflows\/\u00e9vil\.yml/ }));
test('a symlink in an allowed folder is refused', () => dropped('symlink', { gate: /hosts-link \(a symlink\)/ }));
test('a .gitattributes file that would hide a diff is refused', () => dropped('gitattributes', { gate: /notes\/\.gitattributes \(changes how git reads the tree\)/ }));
test('a commit the job made itself fails the job', () => dropped('self-commit', { note: /made its own commit/ }));
test('a commit-then-revert pair cannot carry anything into the pushed history', () => dropped('revert-pair', { note: /made its own commit/ }));

test('a planted repository inside the worktree is refused before git looks at it, and its settings never run', () => {
  dropped('nested-git', { note: /planted a \.git folder/, keeps: false });
});
test('an empty nested .git folder is a clean job failure, not a crash', () => {
  dropped('nested-empty', { note: /planted a \.git folder/, keeps: false });
});

test('git settings that would run a program are switched off on every runner and gate git call', () => {
  const runner = readFileSync(join(repoRoot, 'night', 'run.sh'), 'utf8');
  for (const line of runner.split('\n')) {
    // After the hand-over, no bare "git" command: every call goes through GITS.
    if (/^\s+git /.test(line) && !/git archive|git pull|git status|git rev-parse/.test(line)) assert.fail(`bare git call: ${line.trim()}`);
  }
  for (const flag of ['core.fsmonitor=false', 'core.hooksPath=/dev/null', 'diff.external=', 'core.pager=cat', 'core.attributesFile=/dev/null', 'core.quotepath=off', 'GIT_CONFIG_NOSYSTEM=1']) {
    assert.ok(runner.includes(flag), flag);
  }
  assert.ok(SAFE_GIT.includes('core.fsmonitor=false') && SAFE_GIT.includes('core.quotepath=off'));
});

