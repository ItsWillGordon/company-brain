#!/usr/bin/env node
// A Claude Code PreToolUse hook for the Bash tool. Wired up in .claude/settings.json.
//
// Claude Code sends the pending tool call as JSON on stdin. Exit code 2 blocks
// the call and shows the message on stderr to Claude. Exit 0 lets it through.
// Input that can't be read (bad JSON, too large) is blocked.
//
// It refuses a short list of git and gh commands that would step around
// review. docs/deny-rules.md lists exactly what it catches. It reads the
// command as text: a command built from a variable, hidden in a script, or
// spelled in a way it doesn't know gets through. It is a seatbelt against
// mistakes. The control that counts is a protected main branch on the git host.

import { execFileSync } from 'node:child_process';
import { isMain } from '../scripts/lib/is-main.mjs';

const MAX_INPUT = 1_000_000;
const MAIN = /^(refs\/heads\/)?(main|master)$/;

// Splits a command line into simple commands, each a list of words. Quotes
// are honoured well enough to keep a commit message in one piece.
export function splitCommands(line) {
  const commands = [];
  let words = [];
  let word = '';
  let quote = null;
  let inWord = false;
  const endWord = () => {
    if (inWord) words.push(word);
    word = '';
    inWord = false;
  };
  const endCommand = () => {
    endWord();
    if (words.length) commands.push(words);
    words = [];
  };
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (quote) {
      if (c === quote) quote = null;
      else word += c;
    } else if (c === '"' || c === "'") {
      quote = c;
      inWord = true;
    } else if (c === '\\' && i + 1 < line.length) {
      word += line[++i];
      inWord = true;
    } else if (/\s/.test(c) && c !== '\n') {
      endWord();
    } else if (c === '\n' || c === ';' || c === '|' || c === '&' || c === '(' || c === ')') {
      endCommand();
    } else {
      word += c;
      inWord = true;
    }
  }
  endCommand();
  return commands;
}

function hasShortFlag(args, letter) {
  return args.some((a) => /^-[A-Za-z]+$/.test(a) && a.includes(letter));
}

// git accepts a long flag cut short (--no-verif, --mirr). True when one of
// the arguments is `flag` or an unambiguous-looking start of it.
function hasLongFlag(args, flag) {
  return args.some((a) => {
    const name = a.split('=')[0];
    return name.startsWith('--') && name.length >= 4 && flag.startsWith(name);
  });
}

const MSG_HOOKS = 'The hooks are the gate. Do not skip them.';
const MSG_FORCE = 'Force pushes are not allowed.';
const MSG_MAIN = 'Push a branch and open a pull request. Nothing goes straight to main.';
const MSG_MERGE = 'A person merges pull requests.';

function checkGit(words, currentBranch) {
  // Options that come before the subcommand: -c key=value, -C dir, --git-dir=...
  let i = 1;
  while (i < words.length && words[i].startsWith('-')) {
    const opt = words[i];
    if (opt === '-c' || opt === '--config-env') {
      if (/hookspath/i.test(words[i + 1] ?? '')) return 'The hooks are the gate. Do not point git at other hooks.';
      i += 2;
    } else if (/^--config-env=|^-c./.test(opt)) {
      if (/hookspath/i.test(opt)) return 'The hooks are the gate. Do not point git at other hooks.';
      i += 1;
    } else if (opt === '-C' || opt === '--git-dir' || opt === '--work-tree' || opt === '--namespace') {
      i += 2;
    } else i += 1;
  }
  const sub = words[i];
  const args = words.slice(i + 1);

  if (sub === 'config' && args.some((a) => /core\.hookspath/i.test(a))) return 'The hooks path is set once by a person.';

  if (sub === 'commit') {
    if (hasLongFlag(args, '--no-verify') || hasShortFlag(args.filter((a, n) => args[n - 1] !== '-m'), 'n')) return MSG_HOOKS;
  }

  if (sub === 'push') {
    if (hasLongFlag(args, '--no-verify')) return MSG_HOOKS;
    if (hasLongFlag(args, '--force') || hasLongFlag(args, '--force-with-lease') || hasLongFlag(args, '--force-if-includes') || hasShortFlag(args, 'f')) {
      return MSG_FORCE;
    }
    if (hasLongFlag(args, '--mirror') || hasLongFlag(args, '--all') || hasLongFlag(args, '--branches') || hasLongFlag(args, '--delete') || hasLongFlag(args, '--prune') || hasShortFlag(args, 'd')) {
      return 'Push one branch at a time, and leave deleting branches to a person.';
    }
    const positional = args.filter((a) => !a.startsWith('-'));
    const refspecs = positional.slice(1); // the first is the remote
    const onMain = currentBranch === null || MAIN.test(currentBranch);
    for (const spec of refspecs) {
      if (spec.startsWith('+')) return MSG_FORCE;
      const dest = spec.includes(':') ? spec.slice(spec.indexOf(':') + 1) : spec;
      if (MAIN.test(dest)) return MSG_MAIN;
      // HEAD and @ both mean "the branch I am on".
      if ((dest === 'HEAD' || dest === '@') && onMain) return MSG_MAIN;
    }
    // With no branch named, git pushes the current one.
    if (refspecs.length === 0 && onMain) return MSG_MAIN;
  }
  return null;
}

function checkGh(words) {
  const rest = words.slice(1);
  // Flags such as -R owner/repo can sit anywhere, so look at the whole command.
  if (rest.includes('pr') && rest.includes('merge')) return MSG_MERGE;
  if (rest.includes('api')) {
    if (rest.some((a) => /\/merges?(\/|$|\?)/.test(a))) return MSG_MERGE;
    if (rest.some((a) => /mergePullRequest|mergeBranch|enablePullRequestAutoMerge/i.test(a))) return MSG_MERGE;
  }
  return null;
}

const SHELL_WORDS = new Set(['then', 'do', 'else', 'elif', 'if', 'while', 'until', '!', '{', 'env', 'command', 'exec', 'sudo', 'time', 'nohup']);

// Returns the reason a command is refused, or null when it may run.
// currentBranch is the branch a bare "git push" would push, or null if unknown.
export function refusal(command, currentBranch = null) {
  if (typeof command !== 'string') return 'The command could not be read.';
  for (const words of splitCommands(command)) {
    // Skip leading VAR=value words, shell keywords and common wrappers.
    let start = 0;
    while (start < words.length && (/^[A-Za-z_][A-Za-z0-9_]*=/.test(words[start]) || SHELL_WORDS.has(words[start]))) start++;
    const rest = words.slice(start);
    const name = (rest[0] ?? '').replace(/^.*\//, '');
    let reason = null;
    if (name === 'git') reason = checkGit(rest, currentBranch);
    else if (name === 'gh') reason = checkGh(rest);
    else if (['sh', 'bash', 'zsh'].includes(name)) {
      // sh -c "..." and sh -lc "...": look inside the quoted command.
      const at = rest.findIndex((a) => /^-[a-z]*c$/.test(a));
      if (at > 0) reason = refusal(rest[at + 1] ?? '', currentBranch);
    } else if (name === 'eval') {
      reason = refusal(rest.slice(1).join(' '), currentBranch);
    }
    if (reason) return reason;
  }
  return null;
}

function branchIn(cwd) {
  try {
    return execFileSync('git', ['rev-parse', '--abbrev-ref', 'HEAD'], {
      cwd: typeof cwd === 'string' ? cwd : process.cwd(),
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      timeout: 5000,
    }).trim();
  } catch {
    return null;
  }
}

async function main() {
  let raw = '';
  for await (const chunk of process.stdin) {
    raw += chunk;
    if (raw.length > MAX_INPUT) {
      process.stderr.write('Blocked by hooks/guard-bash.mjs: the hook input was too large to check.\n');
      return 2;
    }
  }
  let call;
  try {
    call = JSON.parse(raw);
  } catch {
    process.stderr.write('Blocked by hooks/guard-bash.mjs: the hook input could not be read.\n');
    return 2;
  }
  if (call?.tool_name !== 'Bash') return 0;
  const reason = refusal(call?.tool_input?.command, branchIn(call?.cwd));
  if (!reason) return 0;
  process.stderr.write(`Blocked by hooks/guard-bash.mjs: ${reason}\n`);
  return 2;
}

if (isMain(import.meta.url)) {
  process.exitCode = await main();
}
