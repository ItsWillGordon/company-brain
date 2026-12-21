import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { test } from 'node:test';
import { grade, loadCases, parseCase } from '../evals/run-evals.mjs';
import { repoRoot } from './helpers.mjs';

const runner = join(repoRoot, 'evals', 'run-evals.mjs');
const CASE = ['# Title', '## Input', 'raw notes', '## Checks', '- has_heading: Decisions', '- contains: "June"', '- not_contains: Ravi', '- max_words: 10', '- matches: fri(day)?', '## Recorded output', '## Decisions', '- June prints Friday.'].join('\n');

test('reads a case file', () => {
  const c = parseCase(CASE, 'demo');
  assert.equal(c.input, 'raw notes');
  assert.equal(c.checks.length, 5);
  assert.deepEqual(c.checks[1], { kind: 'contains', arg: 'June' });
  assert.equal(c.recorded, '## Decisions\n- June prints Friday.');
});

test('grades each check on its own', () => {
  const c = parseCase(CASE, 'demo');
  assert.ok(grade(c, c.recorded).pass);
  const bad = grade(c, '## Actions\nRavi will print the poster some time next week, probably on a weekday.');
  assert.equal(bad.pass, false);
  assert.deepEqual(bad.results.map((r) => r.pass), [false, false, false, false, false]);
});

test('a broken case file is an error, never a silent pass', () => {
  assert.throws(() => parseCase('## Input\nx\n', 'c'), /missing "## checks"/);
  assert.throws(() => parseCase('## Input\nx\n## Checks\n- sounds_nice: yes\n', 'c'), /unknown check/);
  assert.throws(() => parseCase('## Input\nx\n## Checks\n- max_words: lots\n', 'c'), /needs a number/);
  assert.throws(() => parseCase('## Input\nx\n## Checks\n\n', 'c'), /no checks/);
});

test('the cases in this repo pass against their recorded outputs', () => {
  const cases = loadCases(join(repoRoot, 'evals'));
  assert.ok(cases.length >= 4);
  for (const c of cases) assert.ok(grade(c, c.recorded).pass, c.name);
  const run = spawnSync('node', [runner], { encoding: 'utf8' });
  assert.equal(run.status, 0, run.stdout);
});

test('with --cmd, fresh output is graded and a bad answer fails', () => {
  const good = spawnSync('node', [runner, '--case', 'weekly-digest/quiet-week', '--cmd', 'cat > /dev/null; echo "Nothing changed this week."'], { encoding: 'utf8' });
  assert.equal(good.status, 0, good.stdout);
  const bad = spawnSync('node', [runner, '--case', 'weekly-digest/quiet-week', '--cmd', 'cat > /dev/null; echo "## Still open"'], { encoding: 'utf8' });
  assert.equal(bad.status, 1);
  assert.match(bad.stdout, /FAIL {2}weekly-digest\/quiet-week/);
  const broken = spawnSync('node', [runner, '--case', 'weekly-digest/quiet-week', '--cmd', 'exit 4'], { encoding: 'utf8' });
  assert.equal(broken.status, 1);
  assert.match(broken.stdout, /command exited 4/);
});
