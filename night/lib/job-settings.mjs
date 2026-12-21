#!/usr/bin/env node
// Writes the Claude Code settings one night job runs under.
//
//   node night/lib/job-settings.mjs --allowed "notes/**" --protected gates/protected-paths.txt \
//        --toolkit /path/to/read-only/scripts [--web]
//
// What a job gets:
//   - Read inside its own working folder.
//   - Edit and Write inside its allowed paths only, and never on a protected path.
//   - A short list of exact Bash commands. None ends in a wildcard and none
//     takes an output path, so a job can't use one of them to write a file.
//   - The link checker, run from the runner's read-only copy.
//   - Web fetch and search only when the job file says web: true.

import { readFileSync } from 'node:fs';
import { isMain } from '../../scripts/lib/is-main.mjs';
import { parsePatternFile } from '../../scripts/lib/gates.mjs';

export function jobSettings({ allowed, protectedPatterns, toolkit, web }) {
  const allow = ['Read(./**)'];
  for (const pattern of allowed) allow.push(`Edit(./${pattern})`, `Write(./${pattern})`);
  allow.push('Bash(git status)', 'Bash(git diff)', `Bash(node ${toolkit}/scripts/check-links.mjs --root .)`);
  if (web) allow.push('WebFetch', 'WebSearch');

  const deny = ['Read(./.env)', 'Read(./.env.*)'];
  for (const pattern of protectedPatterns) deny.push(`Edit(./${pattern})`, `Write(./${pattern})`);
  if (!web) deny.push('WebFetch', 'WebSearch');

  return { permissions: { allow, deny } };
}

function main(argv) {
  const opt = { allowed: null, protected: null, toolkit: null, web: false };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--web') opt.web = true;
    else {
      const key = argv[i].replace(/^--/, '');
      if (!(key in opt) || argv[i + 1] === undefined) {
        console.error(`job-settings: bad option ${argv[i]}`);
        return 2;
      }
      opt[key] = argv[++i];
    }
  }
  if (!opt.allowed || !opt.protected || !opt.toolkit) {
    console.error('job-settings: needs --allowed, --protected and --toolkit');
    return 2;
  }
  const settings = jobSettings({
    allowed: opt.allowed.split(',').map((s) => s.trim()).filter(Boolean),
    protectedPatterns: parsePatternFile(readFileSync(opt.protected, 'utf8')),
    toolkit: opt.toolkit,
    web: opt.web,
  });
  console.log(JSON.stringify(settings, null, 2));
  return 0;
}

if (isMain(import.meta.url)) {
  process.exitCode = main(process.argv.slice(2));
}
