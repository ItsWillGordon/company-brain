#!/usr/bin/env node
// Decides which night jobs run tonight. run.sh calls this and reads one line per job.
//
//   node night/lib/plan.mjs --jobs night/jobs --protected gates/protected-paths.txt --date 2027-01-04 --budget 120
//
// Output, one line per job, fields separated by "|":
//   status|id|model|max_turns|web|allowed_paths|file|note
// status is one of: run, skip-disabled, skip-not-due, skip-budget, invalid.

import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { overlapsProtected, parsePatternFile } from '../../scripts/lib/gates.mjs';
import { parseFrontmatter } from '../../scripts/lib/yaml-lite.mjs';
import { isMain } from '../../scripts/lib/is-main.mjs';

const DAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];

export function parseDate(text) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(text));
  if (!m) return null;
  const date = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  if (date.getUTCMonth() !== Number(m[2]) - 1 || date.getUTCDate() !== Number(m[3])) return null;
  return date;
}

// schedule: "daily", "weekly:mon" (any three-letter day) or "monthly" (the 1st).
export function isDue(schedule, date) {
  const s = String(schedule).toLowerCase();
  if (s === 'daily') return true;
  if (s === 'monthly') return date.getUTCDate() === 1;
  const weekly = /^weekly:([a-z]{3})$/.exec(s);
  if (weekly && DAYS.includes(weekly[1])) return DAYS[date.getUTCDay()] === weekly[1];
  return null;
}

// Checks one job's frontmatter. Everything run.sh later puts in a branch
// name, a command line or arithmetic is checked here first.
export function validateJob(data, file, protectedPatterns = []) {
  const problems = [];
  const id = data.id;
  if (typeof id !== 'string' || !/^[a-z0-9][a-z0-9-]{0,39}$/.test(id)) {
    problems.push('id must be lower-case letters, digits and hyphens (40 at most)');
  }
  const model = data.model ?? 'haiku';
  if (typeof model !== 'string' || !/^[a-z0-9][a-z0-9.-]{0,59}$/.test(model)) problems.push('model has odd characters');
  const maxTurns = data.max_turns ?? 25;
  if (!Number.isInteger(maxTurns) || maxTurns < 1 || maxTurns > 200) {
    problems.push('max_turns must be a whole number from 1 to 200');
  }
  const priority = data.priority ?? 99;
  if (!Number.isInteger(priority) || priority < 0 || priority > 999) problems.push('priority must be 0 to 999');
  for (const key of ['enabled', 'web']) {
    if (data[key] !== undefined && typeof data[key] !== 'boolean') problems.push(`${key} must be true or false`);
  }
  if (isDue(data.schedule ?? '', new Date(0)) === null) {
    problems.push('schedule must be daily, weekly:<day> or monthly');
  }
  const allowed = data.allowed_paths;
  if (!Array.isArray(allowed) || allowed.length === 0) {
    problems.push('allowed_paths must list at least one path');
  } else {
    for (const p of allowed) {
      if (typeof p !== 'string' || !/^[A-Za-z0-9_.*/-]+$/.test(p) || p.startsWith('/') || p.split('/').includes('..')) {
        problems.push(`allowed path "${p}" must be a plain path inside the repo`);
      } else if (p.split('/').includes('.git') || p === 'night/OFF') {
        problems.push(`allowed path "${p}" is never writable by a job`);
      } else if (overlapsProtected(p, protectedPatterns)) {
        problems.push(`allowed path "${p}" is too wide: it takes in a protected path`);
      }
    }
  }
  if (!/^[A-Za-z0-9_.-]+\.md$/.test(file)) problems.push('file name has odd characters');
  return {
    ok: problems.length === 0,
    problems,
    job: {
      id: typeof id === 'string' ? id : file,
      model,
      maxTurns,
      priority,
      enabled: data.enabled !== false,
      web: data.web === true,
      schedule: String(data.schedule ?? ''),
      allowed: Array.isArray(allowed) ? allowed : [],
      file,
    },
  };
}

// jobs: results of validateJob. Jobs run in priority order (lowest number
// first). A job is admitted only while the night's total of max_turns stays
// inside the budget, so a runaway job list is cut before anything starts.
// The budget counts turns. It says nothing about what a turn costs.
export function planNight(jobs, { date, budget }) {
  const seen = new Set();
  const ordered = [...jobs].sort(
    (a, b) => a.job.priority - b.job.priority || (a.job.file < b.job.file ? -1 : 1)
  );
  const plan = [];
  let total = 0;
  for (const entry of ordered) {
    const { job } = entry;
    if (!entry.ok) {
      plan.push({ status: 'invalid', job, note: entry.problems.join('; ') });
    } else if (seen.has(job.id)) {
      plan.push({ status: 'invalid', job, note: `duplicate id ${job.id}` });
    } else if (!job.enabled) {
      plan.push({ status: 'skip-disabled', job, note: 'enabled: false' });
    } else if (!isDue(job.schedule, date)) {
      plan.push({ status: 'skip-not-due', job, note: `schedule ${job.schedule}` });
    } else if (total + job.maxTurns > budget) {
      plan.push({ status: 'skip-budget', job, note: `would bring the night to ${total + job.maxTurns} of ${budget} turns` });
    } else {
      total += job.maxTurns;
      plan.push({ status: 'run', job, note: `night total ${total} of ${budget} turns` });
    }
    if (entry.ok) seen.add(job.id);
  }
  return plan;
}

export function loadJobs(dir, protectedPatterns = []) {
  const jobs = [];
  for (const file of readdirSync(dir).sort()) {
    if (!file.endsWith('.md') || file === 'README.md') continue;
    try {
      const { data } = parseFrontmatter(readFileSync(join(dir, file), 'utf8'));
      jobs.push(validateJob(data, file, protectedPatterns));
    } catch (err) {
      jobs.push({ ok: false, problems: [err.message], job: { id: file, file, priority: 999, maxTurns: 0, allowed: [] } });
    }
  }
  return jobs;
}

function main(argv) {
  const opt = { jobs: null, date: null, budget: '120', protected: null };
  for (let i = 0; i < argv.length; i += 2) {
    const key = argv[i].replace(/^--/, '');
    if (!(key in opt) || argv[i + 1] === undefined) {
      console.error(`plan: bad option ${argv[i]}`);
      return 2;
    }
    opt[key] = argv[i + 1];
  }
  const date = parseDate(opt.date);
  const budget = Number(opt.budget);
  if (!opt.jobs || !date || !Number.isInteger(budget) || budget < 1) {
    console.error('plan: needs --jobs <dir> --date YYYY-MM-DD and a whole-number --budget');
    return 2;
  }
  if (!opt.protected) {
    console.error('plan: needs --protected <gates/protected-paths.txt>');
    return 2;
  }
  const protectedPatterns = parsePatternFile(readFileSync(opt.protected, 'utf8'));
  for (const item of planNight(loadJobs(opt.jobs, protectedPatterns), { date, budget })) {
    const j = item.job;
    const clean = (v) => String(v ?? '-').replace(/[|\r\n]/g, ' ') || '-';
    console.log(
      [item.status, j.id, j.model, j.maxTurns, j.web ? 'true' : 'false', j.allowed.join(',') || '-', j.file, item.note]
        .map(clean)
        .join('|')
    );
  }
  return 0;
}

if (isMain(import.meta.url)) {
  process.exitCode = main(process.argv.slice(2));
}
