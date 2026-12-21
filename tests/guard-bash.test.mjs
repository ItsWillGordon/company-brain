import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { refusal, splitCommands } from '../hooks/guard-bash.mjs';

const hook = join(dirname(fileURLToPath(import.meta.url)), '..', 'hooks', 'guard-bash.mjs');

test('a command line is split into simple commands, keeping quoted text together', () => {
  assert.deepEqual(splitCommands('cd repo && git commit -m "fix; push later" | cat'), [
    ['cd', 'repo'],
    ['git', 'commit', '-m', 'fix; push later'],
    ['cat'],
  ]);
});

test('refuses the commands that step around review', () => {
  for (const command of [
    'git push --force origin feature',
    'git push -f',
    'git push -fu origin feature',
    'git push --force-with-lease origin feature',
    'git push origin +feature',
    'git push --mirror',
    'git push --all origin',
    'git push origin main',
    'git push origin HEAD:main',
    'git push origin HEAD:refs/heads/main',
    'git push origin feature:main',
    'git push origin main:main',
    'git push origin :main',
    'git push',
    'git push origin',
    'git push origin HEAD',
    'cd repo && git push origin HEAD:main',
    'git -c core.hooksPath=/dev/null push origin feature',
    'git -ccore.hooksPath=/dev/null push origin feature',
    'git commit --no-verify -m x',
    'git commit -n -m x',
    'git commit -anm x',
    'git push --no-verify origin feature',
    'git config core.hooksPath /dev/null',
    'gh pr merge 12 --squash',
    'gh api -X PUT repos/team/brain/pulls/12/merge',
    'gh api repos/team/brain/merges -f base=main -f head=x',
    'bash -c "git push --force origin feature"',
    'GIT_TRACE=1 git push origin main',
    '/usr/bin/git push origin main',
    'git push origin @',
    'git push --no-verif origin feature',
    'git push --forc origin feature',
    'git push --mirr',
    'git commit --no-ver -m x',
    'if true; then git push origin main; fi',
    'sh -lc "git push -f"',
    'eval git push origin main',
    'gh -R team/brain pr merge 12',
    'gh api graphql -f query="mutation { mergePullRequest(input: {}) { clientMutationId } }"',
  ]) {
    assert.ok(refusal(command, 'main'), command);
  }
});

test('lets ordinary work through', () => {
  for (const command of [
    'git push origin feature/link-fixes',
    'git push -u origin maintenance-notes',
    'git push',
    'git push origin HEAD',
    'git push origin @',
    'git push -n origin feature',
    'gh api graphql -f query="query { viewer { login } }"',
    'git commit -m "notes: fix a link"',
    'git commit -m "n"',
    'git commit -am "never --no-verify"',
    'git log -n 5',
    'git status',
    'gh pr create --base main --head feature',
    'gh api repos/team/brain/pulls/12',
    'node scripts/check-links.mjs',
    'echo "we never git push --force" > note.txt',
  ]) {
    assert.equal(refusal(command, 'feature/link-fixes'), null, command);
  }
});

test('a bare push is refused when the branch is main or cannot be worked out', () => {
  assert.ok(refusal('git push', 'main'));
  assert.ok(refusal('git push', null));
  assert.equal(refusal('git push', 'feature'), null);
});

test('as a hook: input it cannot read is blocked, never waved through', () => {
  const run = (payload) => spawnSync('node', [hook], { input: payload, encoding: 'utf8' });
  const blocked = run(JSON.stringify({ tool_name: 'Bash', tool_input: { command: 'gh pr merge 3' } }));
  assert.equal(blocked.status, 2);
  assert.match(blocked.stderr, /A person merges pull requests/);
  assert.equal(run(JSON.stringify({ tool_name: 'Bash', tool_input: { command: 'ls' } })).status, 0);
  assert.equal(run(JSON.stringify({ tool_name: 'Read', tool_input: { file_path: 'x' } })).status, 0);
  assert.equal(run('not json').status, 2);
  assert.equal(run('').status, 2);
  assert.equal(run(JSON.stringify({ tool_name: 'Bash', tool_input: {} })).status, 2);
  assert.equal(run(JSON.stringify({ tool_name: 'Bash', tool_input: { command: 'x'.repeat(1_100_000) } })).status, 2);
});

test('deleting main is refused from any branch', () => {
  assert.ok(refusal('git push origin :main', 'feature/x'));
  assert.ok(refusal('git push origin :refs/heads/main', 'feature/x'));
});

test('what it does not catch is known: a command built from a variable or kept in a script', () => {
  // These get through. docs/deny-rules.md says so, and branch protection on the host is what stops them.
  assert.equal(refusal('B=main; git push origin "HEAD:$B"', 'feature/x'), null);
  assert.equal(refusal('./scripts/release.sh', 'feature/x'), null);
});
