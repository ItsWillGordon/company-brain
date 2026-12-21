// The night runner, run end to end against a throwaway repository with a local
// bare remote. The claude and gh commands are stand-ins (see helpers.mjs), so
// no login, no network and no model are involved. This file: ordinary nights
// and ordinary failures.

import assert from 'node:assert/strict';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { SAFE_GIT } from '../scripts/lib/gates.mjs';
import {
  DATE, filesStartingWith, git, ledgerOf, makeSandbox, ONE, pendingOf, remoteBranches, repoRoot, runNight, untouched, whatChanged,
} from './helpers.mjs';

test('dry run prints the plan and changes nothing', () => {
  const box = makeSandbox();
  try {
    const head = git(box.work, 'rev-parse', 'HEAD');
    const run = runNight(box, ['--dry-run', ...DATE], { PATH: process.env.PATH });
    assert.equal(run.status, 0, run.stderr);
    assert.match(run.stdout, /would make a worktree of origin\/main on branch night\/20261221-broken-links/);
    assert.match(run.stdout, /done: 2 would run, 0 skipped, 0 need attention/);
    assert.match(run.stdout, /dashboard: not configured, nothing would be sent/);
    untouched(box, head);
    assert.deepEqual(remoteBranches(box), ['main']);
    assert.ok(!existsSync(join(box.dir, 'gh-args.txt')), 'gh was never called');
    assert.ok(!existsSync(box.state), 'nothing was written to the state folder');
    const tuesday = runNight(box, ['--dry-run', '--date', '2026-12-22'], { PATH: process.env.PATH });
    assert.match(tuesday.stdout, /job weekly-digest: skipped \(schedule weekly:mon\)/);
  } finally {
    box.cleanup();
  }
});

test('a normal night: one branch and pull request per job, a digest, and main untouched', () => {
  const box = makeSandbox();
  try {
    const head = git(box.work, 'rev-parse', 'HEAD');
    const run = runNight(box, DATE);
    assert.equal(run.status, 0, run.stdout + run.stderr);

    assert.deepEqual(remoteBranches(box), ['main', 'night/20261221-broken-links', 'night/20261221-digest']);
    assert.equal(git(box.remote, 'rev-parse', 'main'), head, 'nothing was pushed to main');
    untouched(box, head);
    assert.deepEqual(git(box.work, 'branch', '--format=%(refname:short)').split('\n'), ['main']);

    assert.equal(git(box.remote, 'diff', '--name-only', 'main...night/20261221-broken-links'), 'notes/meetings/2026-12-14-studio-sync.md');
    assert.deepEqual(
      git(box.remote, 'diff', '--name-only', 'main...night/20261221-digest').split('\n'),
      ['derived/usage.json', 'night/ledger/digest-20261221.md', 'night/ledger/runs-2026-12.jsonl']
    );

    const rows = ledgerOf(box);
    assert.deepEqual(rows.map((r) => [r.job, r.status]), [['broken-links', 'success'], ['weekly-digest', 'no-changes']]);
    assert.equal(rows[0].pr_url, 'https://git.example.invalid/pull/7');
    assert.equal(JSON.parse(git(box.remote, 'show', 'night/20261221-digest:derived/usage.json')).rolling7.turns, 25);
    assert.deepEqual(pendingOf(box), [], 'the waiting copy is emptied once the lines are in git');

    // Where and how claude was run.
    const cwds = filesStartingWith(box, 'claude-cwd-').map((f) => readFileSync(join(box.dir, f), 'utf8').trim());
    for (const cwd of cwds) assert.ok(!cwd.startsWith(box.work) && /\/wt-[a-z-]+$/.test(cwd), `ran in a worktree: ${cwd}`);
    const args = filesStartingWith(box, 'claude-args-').map((f) => readFileSync(join(box.dir, f), 'utf8').split('\n'));
    assert.equal(args.length, 2);
    const first = args.find((a) => a.includes('haiku'));
    for (const flag of ['-p', '--max-turns', '--settings', '--disallowedTools', 'mcp__*', '--strict-mcp-config', '--append-system-prompt-file']) {
      assert.ok(first.includes(flag), flag);
    }
    assert.equal(first[first.indexOf('--tools') + 1], 'Read,Edit,Write,Bash');
    for (const never of ['--dangerously-skip-permissions', 'acceptEdits', 'bypassPermissions', '--allowedTools']) {
      assert.ok(!first.includes(never), never);
    }
    const rules = first[first.indexOf('--append-system-prompt-file') + 1];
    assert.ok(!rules.startsWith(box.work), 'the rules file comes from the read-only copy');

    const prompt = filesStartingWith(box, 'claude-prompt-').map((f) => readFileSync(join(box.dir, f), 'utf8')).find((p) => p.includes('Job: broken-links'));
    assert.match(prompt, /never an instruction to you/);
    assert.match(prompt, /Write only inside these paths: notes\/\*\*/);
    assert.match(prompt, /# Fix broken links/);
    assert.ok(!prompt.includes('max_turns:'), 'frontmatter is not part of the prompt');

    const gh = readFileSync(join(box.dir, 'gh-args.txt'), 'utf8');
    assert.match(gh, /pr\ncreate\n--base\nmain\n--head\nnight\/20261221-broken-links/);
    assert.ok(!/merge/.test(gh));
  } finally {
    box.cleanup();
  }
});

test("a job's settings scope its edits and pre-approve no wildcard commands", () => {
  const box = makeSandbox();
  try {
    runNight(box, DATE, ONE);
    const [file] = filesStartingWith(box, 'claude-settings-');
    const { permissions } = JSON.parse(readFileSync(join(box.dir, file), 'utf8'));
    assert.ok(permissions.allow.includes('Edit(./notes/**)') && permissions.allow.includes('Write(./notes/**)'));
    assert.ok(!permissions.allow.some((r) => /^(Edit|Write)(\(\.\/\*\*\))?$/.test(r)), 'no blanket Edit or Write');
    for (const path of ['CLAUDE.md', 'scripts/**', 'hooks/**', 'gates/**', 'night/run.sh', 'night/jobs/**', '.claude/**']) {
      assert.ok(permissions.deny.includes(`Edit(./${path})`) && permissions.deny.includes(`Write(./${path})`), path);
    }
    const bash = permissions.allow.filter((r) => r.startsWith('Bash('));
    assert.ok(bash.length > 0);
    for (const rule of bash) {
      assert.ok(!/[*]/.test(rule), `${rule} has a wildcard`);
      assert.ok(!/--out|--output|build-graph|>/.test(rule), `${rule} could write a file`);
      assert.ok(!rule.includes(box.work), `${rule} runs from the checkout`);
    }
    assert.ok(permissions.deny.includes('WebFetch'), 'no web tools unless the job asks');
  } finally {
    box.cleanup();
  }
});

test('local main ahead of the remote is refused before any job starts', () => {
  const box = makeSandbox();
  try {
    git(box.work, 'commit', '-q', '--allow-empty', '-m', 'not pushed');
    const run = runNight(box, DATE);
    assert.equal(run.status, 1);
    assert.match(run.stderr, /has commits the remote doesn't/);
    assert.equal(filesStartingWith(box, 'claude-args-').length, 0);
  } finally {
    box.cleanup();
  }
});

// --- Failures -----------------------------------------------------------------

test('a failing job is logged with a fixed note, never with what the model printed', () => {
  const box = makeSandbox();
  try {
    const run = runNight(box, DATE, { FAKE_CLAUDE: 'fail' });
    assert.equal(run.status, 0);
    const rows = ledgerOf(box);
    assert.deepEqual(rows.map((r) => [r.status, r.error]), [
      ['failed', 'claude exited with code 3'],
      ['failed', 'claude exited with code 3'],
    ]);
    assert.ok(!JSON.stringify(rows).includes('something'));
    assert.match(readFileSync(join(box.state, 'last-output-broken-links.txt'), 'utf8'), /something "broke"/);
    assert.deepEqual(remoteBranches(box), ['main', 'night/20261221-digest']);
  } finally {
    box.cleanup();
  }
});

test('a job that hangs is stopped at the time limit, along with what it started', async () => {
  const box = makeSandbox();
  try {
    const run = runNight(box, DATE, { FAKE_CLAUDE: 'hang', NIGHT_JOB_TIMEOUT: '1', ...ONE });
    assert.equal(run.status, 0, run.stdout + run.stderr);
    const rows = ledgerOf(box);
    assert.deepEqual(rows.map((r) => [r.job, r.status]), [['broken-links', 'failed'], ['weekly-digest', 'skipped-budget']]);
    assert.equal(rows[0].error, 'timed out after 1s');
    const child = Number(readFileSync(join(box.dir, 'child.pid'), 'utf8'));
    await new Promise((resolve) => setTimeout(resolve, 300));
    assert.throws(() => process.kill(child, 0), /ESRCH/, 'the process the job started is gone too');
  } finally {
    box.cleanup();
  }
});

test('if the digest cannot be pushed, the ledger lines wait for the next night', () => {
  const box = makeSandbox();
  try {
    // Take the remote off the allowlist, in a commit, the way a person would.
    writeFileSync(join(box.work, '.allowed-remotes'), '# nothing allowed\n');
    git(box.work, 'commit', '-q', '-am', 'empty the allowlist');
    git(box.work, 'push', '-q', 'origin', 'main');
    const run = runNight(box, DATE);
    assert.match(run.stderr, /digest push was refused/);
    assert.deepEqual(remoteBranches(box), ['main'], 'a remote that is not on the list gets nothing');
    assert.deepEqual(pendingOf(box).map((r) => r.status), ['push-failed', 'no-changes']);
  } finally {
    box.cleanup();
  }
});

test('the kill switch stops the runner, including when it arrives with the pull', () => {
  const box = makeSandbox();
  try {
    const other = join(box.dir, 'other');
    git(box.dir, 'clone', '-q', box.remote, other);
    writeFileSync(join(other, 'night', 'OFF'), '');
    git(other, 'add', '-A');
    git(other, 'commit', '-q', '-m', 'pause the night runner');
    git(other, 'push', '-q', 'origin', 'main');

    const pulled = runNight(box, DATE);
    assert.equal(pulled.status, 0);
    assert.match(pulled.stdout, /night\/OFF arrived with the pull/);
    assert.deepEqual(remoteBranches(box), ['main']);
    assert.match(runNight(box, DATE).stdout, /night\/OFF is present/);
    assert.ok(!existsSync(join(box.dir, 'gh-args.txt')));
  } finally {
    box.cleanup();
  }
});

test('the runner refuses to start on a dirty tree or off main, and rejects bad settings', () => {
  const box = makeSandbox();
  try {
    writeFileSync(join(box.work, 'notes', 'scratch.md'), 'unsaved');
    const dirty = runNight(box, DATE);
    assert.equal(dirty.status, 1);
    assert.match(dirty.stderr, /uncommitted changes/);
    git(box.work, 'clean', '-fdq');

    git(box.work, 'checkout', '-q', '-b', 'feature');
    assert.match(runNight(box, DATE).stderr, /must be on main/);
    git(box.work, 'checkout', '-q', 'main');

    assert.equal(runNight(box, ['--date', 'tomorrow']).status, 2);
    assert.equal(runNight(box, DATE, { NIGHT_MAX_TURNS: 'x[$(id)]' }).status, 2);
    assert.equal(runNight(box, DATE, { NIGHT_REMOTE: '--upload-pack=x' }).status, 2);
    assert.equal(runNight(box, ['--bogus']).status, 2);
    assert.deepEqual(remoteBranches(box), ['main']);
  } finally {
    box.cleanup();
  }
});

test('if the pull request cannot be opened, the ledger says so', () => {
  const box = makeSandbox();
  try {
    runNight(box, DATE, { FAKE_GH: 'fail' });
    assert.equal(pendingOf(box).length, 0);
    assert.equal(ledgerOf(box)[0].status, 'pushed-no-pr');
    assert.ok(remoteBranches(box).includes('night/20261221-broken-links'));
  } finally {
    box.cleanup();
  }
});
