#!/usr/bin/env node
// A small eval harness for shared skills.
//
//   node evals/run-evals.mjs                       grade the recorded outputs (no model needed)
//   node evals/run-evals.mjs --skill meeting-notes  one skill only
//   node evals/run-evals.mjs --case weekly-digest/quiet-week   one case only
//   node evals/run-evals.mjs --cmd '<command>'      get fresh output from a command, then grade it
//
// With --cmd, each case's prompt goes to the command on stdin and its stdout is
// graded. For example: --cmd 'claude -p --max-turns 5'
//
// A case is a markdown file, evals/<skill>/cases/<name>.md, with three parts:
//   ## Input            what the skill is given
//   ## Checks           one check per line (see CHECKS below)
//   ## Recorded output  a reference answer, used when no --cmd is given

import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isMain } from '../scripts/lib/is-main.mjs';

const TIMEOUT_MS = 120_000;
const MAX_OUTPUT = 1024 * 1024;

const words = (text) => text.trim().split(/\s+/).filter(Boolean).length;

// Each check takes the output and the check's argument and returns true or false.
export const CHECKS = {
  contains: (out, arg) => out.toLowerCase().includes(arg.toLowerCase()),
  not_contains: (out, arg) => !out.toLowerCase().includes(arg.toLowerCase()),
  has_heading: (out, arg) =>
    out.split(/\r?\n/).some((l) => /^#{1,6}\s/.test(l) && l.replace(/^#+\s*/, '').trim().toLowerCase() === arg.toLowerCase()),
  max_words: (out, arg) => words(out) <= Number(arg),
  min_words: (out, arg) => words(out) >= Number(arg),
  matches: (out, arg) => new RegExp(arg, 'im').test(out),
};

export function parseCase(text, name = 'case') {
  const sections = {};
  let current = null;
  for (const line of String(text).split(/\r?\n/)) {
    const heading = /^##\s+(.+?)\s*$/.exec(line);
    if (heading && ['input', 'checks', 'recorded output'].includes(heading[1].toLowerCase())) {
      current = heading[1].toLowerCase();
      sections[current] = [];
    } else if (current) {
      sections[current].push(line);
    }
  }
  for (const part of ['input', 'checks']) {
    if (!sections[part]) throw new Error(`${name}: missing "## ${part}" section`);
  }
  const checks = [];
  for (const line of sections.checks) {
    const m = /^-\s+([a-z_]+):\s*(.+?)\s*$/.exec(line);
    if (!m) {
      if (line.trim() !== '') throw new Error(`${name}: can't read check "${line.trim()}"`);
      continue;
    }
    if (!CHECKS[m[1]]) throw new Error(`${name}: unknown check "${m[1]}"`);
    if (/^(max|min)_words$/.test(m[1]) && !/^\d+$/.test(m[2])) throw new Error(`${name}: ${m[1]} needs a number`);
    if (m[1] === 'matches') new RegExp(m[2]);
    checks.push({ kind: m[1], arg: m[2].replace(/^"(.*)"$/, '$1') });
  }
  if (checks.length === 0) throw new Error(`${name}: no checks`);
  return {
    name,
    input: sections.input.join('\n').trim(),
    checks,
    recorded: sections['recorded output'] ? sections['recorded output'].join('\n').trim() : null,
  };
}

export function grade(evalCase, output) {
  const results = evalCase.checks.map((c) => ({ ...c, pass: CHECKS[c.kind](output, c.arg) }));
  return { name: evalCase.name, pass: results.every((r) => r.pass), results };
}

export function loadCases(evalsDir, onlySkill = null) {
  const cases = [];
  for (const skill of readdirSync(evalsDir).sort()) {
    const dir = join(evalsDir, skill, 'cases');
    if (!existsSync(dir) || (onlySkill && skill !== onlySkill)) continue;
    for (const file of readdirSync(dir).sort()) {
      if (!file.endsWith('.md')) continue;
      const parsed = parseCase(readFileSync(join(dir, file), 'utf8'), `${skill}/${file.replace(/\.md$/, '')}`);
      cases.push({ ...parsed, skill });
    }
  }
  return cases;
}

function freshOutput(cmd, evalCase, root) {
  const prompt = `Follow the skill in .claude/skills/${evalCase.skill}/SKILL.md. Reply with the result only.\n\n${evalCase.input}\n`;
  const run = spawnSync('sh', ['-c', cmd], {
    cwd: root,
    input: prompt,
    encoding: 'utf8',
    timeout: TIMEOUT_MS,
    maxBuffer: MAX_OUTPUT,
  });
  if (run.error || run.status !== 0) {
    return { error: run.error ? run.error.message : `command exited ${run.status}` };
  }
  return { output: run.stdout };
}

function main(argv) {
  const opt = { skill: null, case: null, cmd: null };
  for (let i = 0; i < argv.length; i += 2) {
    const key = argv[i].replace(/^--/, '');
    if (!(key in opt) || argv[i + 1] === undefined) {
      console.error(`run-evals: bad option ${argv[i]}`);
      return 2;
    }
    opt[key] = argv[i + 1];
  }
  const evalsDir = dirname(fileURLToPath(import.meta.url));
  const root = join(evalsDir, '..');
  let cases;
  try {
    cases = loadCases(evalsDir, opt.skill).filter((c) => !opt.case || c.name === opt.case);
  } catch (err) {
    console.error(`run-evals: ${err.message}`);
    return 2;
  }
  console.log(`run-evals: ${cases.length} cases, grading ${opt.cmd ? 'fresh output from --cmd' : 'recorded outputs'}`);
  let failed = 0;
  for (const c of cases) {
    let output = c.recorded;
    if (opt.cmd) {
      const fresh = freshOutput(opt.cmd, c, root);
      if (fresh.error) {
        failed++;
        console.log(`FAIL  ${c.name}  (${fresh.error})`);
        continue;
      }
      output = fresh.output;
    }
    if (output === null) {
      failed++;
      console.log(`FAIL  ${c.name}  (no recorded output, and no --cmd given)`);
      continue;
    }
    const result = grade(c, output);
    if (!result.pass) failed++;
    console.log(`${result.pass ? 'pass' : 'FAIL'}  ${c.name}  (${result.results.filter((r) => r.pass).length}/${result.results.length} checks)`);
    for (const r of result.results.filter((r) => !r.pass)) console.log(`        failed: ${r.kind}: ${r.arg}`);
  }
  console.log(failed === 0 ? 'run-evals: all cases passed' : `run-evals: ${failed} case(s) failed`);
  return failed === 0 ? 0 : 1;
}

if (isMain(import.meta.url)) {
  process.exitCode = main(process.argv.slice(2));
}
