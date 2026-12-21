import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isDue, parseDate, planNight, validateJob } from '../night/lib/plan.mjs';
import { ledgerLine, readLedger, usageSummary } from '../night/lib/ledger.mjs';

const job = (over = {}) => ({
  id: 'tidy', schedule: 'daily', priority: 5, model: 'haiku', max_turns: 10, allowed_paths: ['notes/**'], ...over,
});
const monday = parseDate('2026-12-21');

test('dates and schedules', () => {
  assert.equal(parseDate('2026-02-30'), null);
  assert.equal(parseDate('21-12-2026'), null);
  assert.equal(isDue('daily', monday), true);
  assert.equal(isDue('weekly:mon', monday), true);
  assert.equal(isDue('Weekly:TUE', monday), false);
  assert.equal(isDue('monthly', monday), false);
  assert.equal(isDue('monthly', parseDate('2026-12-01')), true);
  assert.equal(isDue('hourly', monday), null);
  assert.equal(isDue('weekly:xyz', monday), null);
});

test('a good job passes and gets defaults', () => {
  const v = validateJob({ id: 'tidy', schedule: 'daily', allowed_paths: ['notes/**'] }, 'tidy.md');
  assert.ok(v.ok, v.problems.join());
  assert.deepEqual(
    { model: v.job.model, maxTurns: v.job.maxTurns, priority: v.job.priority, enabled: v.job.enabled, web: v.job.web },
    { model: 'haiku', maxTurns: 25, priority: 99, enabled: true, web: false }
  );
});

test('anything that would end up in a branch name or a command is checked', () => {
  const bad = [
    { id: 'Tidy Up' },
    { id: 'x; rm -rf .' },
    { id: '../main' },
    { model: 'haiku --dangerously-skip-permissions' },
    { max_turns: 0 },
    { max_turns: 'a[$(id)]' },
    { max_turns: 1000 },
    { schedule: 'whenever' },
    { enabled: 'yes' },
    { allowed_paths: [] },
    { allowed_paths: undefined },
    { allowed_paths: ['/etc/**'] },
    { allowed_paths: ['notes/../CLAUDE.md'] },
    { allowed_paths: ['notes/**,CLAUDE.md'] },
    { allowed_paths: ['a|b'] },
  ];
  for (const over of bad) assert.equal(validateJob(job(over), 'tidy.md').ok, false, JSON.stringify(over));
  assert.equal(validateJob(job(), 'bad name.md').ok, false);
});

test('allowed paths that are too wide, or take in a protected path, are refused', () => {
  const protectedPatterns = ['CLAUDE.md', 'scripts/**', 'night/jobs/**', 'night/OFF', '.github/**'];
  const check = (paths) => validateJob(job({ allowed_paths: paths }), 'tidy.md', protectedPatterns).ok;
  for (const bad of ['**', '*', '*.md', '.git/**', 'notes/.git/hooks/**', 'night/OFF', 'night/**', 'night/jobs/x.md', 'scripts/lib/**', 'CLAUDE.md', '.github/workflows/**', 'night/*']) {
    assert.equal(check([bad]), false, bad);
  }
  for (const good of ['notes/**', 'night/reports/**', 'derived/usage.json', 'notes/meetings/*.md']) {
    assert.equal(check([good]), true, good);
  }
  assert.equal(check(['notes/**', 'scripts/**']), false, 'one bad pattern spoils the job');
});

test('the night is planned in priority order and cut at the budget before anything starts', () => {
  const jobs = [
    validateJob(job({ id: 'c', priority: 3, max_turns: 30 }), 'c.md'),
    validateJob(job({ id: 'a', priority: 1, max_turns: 30 }), 'a.md'),
    validateJob(job({ id: 'b', priority: 2, max_turns: 40 }), 'b.md'),
    validateJob(job({ id: 'off', enabled: false }), 'off.md'),
    validateJob(job({ id: 'tue', schedule: 'weekly:tue' }), 'tue.md'),
    validateJob(job({ id: 'BAD' }), 'bad.md'),
    validateJob(job({ id: 'a', priority: 9 }), 'a2.md'),
  ];
  const plan = planNight(jobs, { date: monday, budget: 60 });
  const status = Object.fromEntries(plan.map((p) => [p.job.file, p.status]));
  assert.deepEqual(status, {
    'a.md': 'run',
    'b.md': 'skip-budget',
    'c.md': 'run',
    'off.md': 'skip-disabled',
    'tue.md': 'skip-not-due',
    'bad.md': 'invalid',
    'a2.md': 'invalid',
  });
  assert.deepEqual(plan.filter((p) => p.status === 'run').map((p) => p.job.id), ['a', 'c']);
});

test('a ledger line survives quotes, newlines and long errors', () => {
  const line = ledgerLine({ run_id: 'r1', job: 'tidy', date: '2026-12-21', max_turns: '10', status: 'failed', error: 'he said "no"\nand\tleft \u0007\u001b[31m' + 'x'.repeat(500), pr_url: '' });
  const row = JSON.parse(line);
  assert.equal(line.includes('\n'), false);
  assert.equal(row.max_turns, 10);
  assert.equal(row.pr_url, null);
  assert.equal(row.error.length, 200);
  assert.ok(row.error.startsWith('he said "no" and left [31mxxx'), 'control characters are dropped');
});

test('usage counts the last seven days and ignores jobs that never started', () => {
  const rows = readLedger(
    [
      ledgerLine({ job: 'a', date: '2026-12-21', model: 'haiku', max_turns: 10, status: 'success' }),
      ledgerLine({ job: 'b', date: '2026-12-21', model: 'sonnet', max_turns: 15, status: 'failed' }),
      ledgerLine({ job: 'c', date: '2026-12-21', model: 'sonnet', max_turns: 50, status: 'skipped-budget' }),
      ledgerLine({ job: 'a', date: '2026-12-15', model: 'haiku', max_turns: 10, status: 'no-changes' }),
      ledgerLine({ job: 'a', date: '2026-12-14', model: 'haiku', max_turns: 10, status: 'success' }),
      'this line is damaged {',
    ].join('\n')
  );
  assert.equal(rows.length, 5);
  assert.deepEqual(usageSummary(rows, '2026-12-21', 120), {
    nightly: [
      { date: '2026-12-15', turns: 10, runs: 1, by_model: { haiku: 10 } },
      { date: '2026-12-21', turns: 25, runs: 2, by_model: { haiku: 10, sonnet: 15 } },
    ],
    rolling7: { turns: 35, by_model: { haiku: 20, sonnet: 15 } },
    budget: 120,
    as_of: '2026-12-21',
  });
});
