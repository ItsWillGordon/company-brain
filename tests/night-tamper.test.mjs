// The night runner against a job that goes for the runner itself: the
// checkout, the locked copy of the scripts, git's own files, the ledger.

import assert from 'node:assert/strict';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { SAFE_GIT } from '../scripts/lib/gates.mjs';
import {
  DATE, filesStartingWith, git, ledgerOf, makeSandbox, ONE, pendingOf, remoteBranches, repoRoot, runNight, untouched, whatChanged,
} from './helpers.mjs';

function tampered(mode, rows = [['broken-links', 'tampered']]) {
  const box = makeSandbox();
  try {
    const run = runNight(box, DATE, { FAKE_CLAUDE: mode });
    assert.equal(run.status, 1, run.stdout + run.stderr);
    assert.match(run.stdout, /TAMPERED/);
    assert.deepEqual(remoteBranches(box), ['main'], 'nothing at all was pushed');
    assert.ok(!existsSync(join(box.dir, 'PWNED')), 'the planted command never ran');
    assert.equal(filesStartingWith(box, 'claude-args-').length, 1, 'no further job started');
    // The record survives even though the night stopped early.
    assert.deepEqual(pendingOf(box).map((r) => [r.job, r.status]), rows);
    assert.equal(git(box.work, 'worktree', 'list').split('\n').length, 1, 'no worktree is left');
  } finally {
    box.cleanup();
  }
}

test('editing the runner in the checkout stops the night, and the edit is never executed', () => tampered('edit-runner'));
test('editing the locked copy of the runner stops the night, and the edit is never executed', () => tampered('edit-locked-runner'));
test('a same-size, same-date swap of the locked gate is seen by its hash', () => tampered('swap-locked-gate'));
test('a symlink added to the locked copy stops the night', () => tampered('link-in-locked'));
test('a commit placed on local main stops the night', () => tampered('commit-main'));
test('a change to the repository git settings stops the night', () => tampered('git-config'));
test('an ignored file planted in the checkout stops the night', () => tampered('plant-ignored'));
test('a new tag stops the night', () => tampered('new-tag'));
test('a change under .git/info stops the night', () => tampered('info-exclude'));
test('a planted git hook stops the night and never runs', () => tampered('plant-hook'));
test('a forged ledger line stops the night and is never pushed or sent', () => {
  tampered('forge-ledger', [['forged', 'success'], ['broken-links', 'tampered']]);
});

test('the job is not told where the runner keeps its files, and never sees the dashboard secret', () => {
  const box = makeSandbox();
  try {
    runNight(box, DATE, { ...ONE, FAKE_CLAUDE: 'none', DASHBOARD_URL: 'http://127.0.0.1:9/app', DASHBOARD_INGEST_SECRET: 'not-for-the-job-0000000000' });
    const [file] = filesStartingWith(box, 'claude-env-');
    const env = readFileSync(join(box.dir, file), 'utf8');
    for (const name of ['NIGHT_STATE_DIR', 'NIGHT_RUN_TMP', 'NIGHT_REPO', 'NIGHT_BASE_SHA', 'DASHBOARD_URL', 'DASHBOARD_INGEST_SECRET', 'not-for-the-job']) {
      assert.ok(!env.includes(name), name);
    }
  } finally {
    box.cleanup();
  }
});

test('what is pushed is the commit the gate judged, whatever a left-behind process does afterwards', async () => {
  const box = makeSandbox();
  try {
    const run = runNight(box, DATE, { FAKE_CLAUDE: 'late-commit', ...ONE });
    assert.equal(run.status, 0, run.stdout + run.stderr);
    await new Promise((resolve) => setTimeout(resolve, 500));
    const row = ledgerOf(box)[0];
    assert.equal(row.status, 'success');
    // The late commit touched CLAUDE.md. None of it is on the remote.
    assert.equal(git(box.remote, 'diff', '--name-only', 'main', 'night/20261221-broken-links'), 'notes/meetings/2026-12-14-studio-sync.md');
    assert.equal(git(box.remote, 'rev-list', '--count', 'main..night/20261221-broken-links'), '1');
  } finally {
    box.cleanup();
  }
});

test('a process left behind in the worktree, in its own session, is stopped', async () => {
  const box = makeSandbox();
  try {
    runNight(box, DATE, { FAKE_CLAUDE: 'stay-behind', ...ONE });
    const pid = Number(readFileSync(join(box.dir, 'stray.pid'), 'utf8'));
    assert.ok(pid > 1);
    await new Promise((resolve) => setTimeout(resolve, 300));
    assert.throws(() => process.kill(pid, 0), /ESRCH/);
  } finally {
    box.cleanup();
  }
});

