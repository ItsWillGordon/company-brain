// The rules behind scripts/check-gates.mjs, as pure functions.

// Branch prefixes the night engine uses. A branch with one of these prefixes
// is treated as written by a machine.
export const NIGHT_PREFIXES = ['night/'];

export function isNightBranch(branch) {
  return NIGHT_PREFIXES.some((p) => String(branch).startsWith(p));
}

// Reads a pattern file: one pattern per line, "#" comments and blank lines ignored.
export function parsePatternFile(text) {
  return String(text)
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l !== '' && !l.startsWith('#'));
}

// Turns "dir/**", "dir/*.md" or an exact path into a RegExp.
// "**" crosses folders, "*" stays inside one path segment.
export function patternToRegExp(pattern) {
  let source = '';
  for (let i = 0; i < pattern.length; i++) {
    const c = pattern[i];
    if (c === '*' && pattern[i + 1] === '*') {
      source += '.*';
      i++;
    } else if (c === '*') {
      source += '[^/]*';
    } else {
      source += c.replace(/[.+?^${}()|[\]\\]/g, '\\$&');
    }
  }
  return new RegExp(`^${source}$`);
}

export function matchesAny(path, patterns) {
  return patterns.some((p) => patternToRegExp(p).test(path));
}

// Files in `changed` that match a protected pattern.
export function protectedHits(changed, protectedPatterns) {
  return changed.filter((f) => matchesAny(f, protectedPatterns));
}

// Files in `changed` that fall outside every allowed pattern.
export function outsideAllowed(changed, allowedPatterns) {
  return changed.filter((f) => !matchesAny(f, allowedPatterns));
}

// A skill or job that names a connector's tool directly ("mcp__server__tool")
// only works on the machine it was written on, and can name a send tool.
// Shared files name a capability from tools/capabilities.yaml instead.
const TOOL_ID = /\bmcp__[A-Za-z0-9_-]+/;

export function toolIdHits(files) {
  const hits = [];
  for (const file of files) {
    for (const [i, line] of file.text.split(/\r?\n/).entries()) {
      const m = TOOL_ID.exec(line);
      if (m) hits.push({ file: file.path, line: i + 1, detail: `names the tool "${m[0]}"` });
    }
  }
  return hits;
}

const SECRET_PATTERNS = [
  [/(?:api[_-]?key|apikey)\s*[:=]\s*['"]?[A-Za-z0-9_-]{20,}/i, 'API key'],
  [/(?:secret|password|passwd)\s*[:=]\s*['"]?[A-Za-z0-9_-]{8,}/i, 'password or secret'],
  [/(?:bearer|authorization|token)\s*[:=]\s*['"]?[A-Za-z0-9_.-]{20,}/i, 'token'],
  [/-----BEGIN [A-Z ]*PRIVATE KEY-----/, 'private key'],
];

// The line itself is never echoed back, only where it is and what it looks like.
export function secretHits(files) {
  const hits = [];
  for (const file of files) {
    for (const [i, line] of file.text.split(/\r?\n/).entries()) {
      const found = SECRET_PATTERNS.find(([re]) => re.test(line));
      if (found) hits.push({ file: file.path, line: i + 1, detail: `looks like a ${found[1]}` });
    }
  }
  return hits;
}

// Lines .gitignore must keep, so per-machine files and secrets stay out of git.
export const REQUIRED_IGNORES = ['.env', '.env.*', 'tools/tools.local.yaml', '.claude/settings.local.json'];

export function missingIgnores(gitignoreText) {
  const lines = new Set(parsePatternFile(gitignoreText));
  return REQUIRED_IGNORES.filter((l) => !lines.has(l));
}

// Branches nobody pushes to directly. Changes arrive through a pull request.
export const MAIN_REFS = ['refs/heads/main', 'refs/heads/master'];

const ZERO = /^0+$/;

// Parses what git gives a pre-push hook on stdin, one pushed ref per line:
//   <local ref> <local sha> <remote ref> <remote sha>
// A deleted remote branch has an all-zero local sha and is left out.
export function parsePushedRefs(text) {
  const refs = [];
  for (const line of String(text).split(/\r?\n/)) {
    const parts = line.trim().split(/\s+/);
    if (parts.length !== 4) continue;
    const [localRef, localSha, remoteRef, remoteSha] = parts;
    if (!/^[0-9a-f]{40,64}$/.test(localSha) || !/^[0-9a-f]{40,64}$/.test(remoteSha)) continue;
    if (ZERO.test(localSha)) continue;
    refs.push({ localRef, localSha, remoteRef, remoteSha: ZERO.test(remoteSha) ? null : remoteSha });
  }
  return refs;
}

// "refs/heads/night/20270104-x" -> "night/20270104-x"
export function branchOfRef(ref) {
  return String(ref).replace(/^refs\/heads\//, '');
}

// Arguments put in front of every git command the gate and the night runner
// run on a tree a job has written to. They switch off the ways a repository's
// own files can make git run a program: the file-system monitor, hooks, an
// external diff, a pager, a custom ssh command and attribute-driven filters.
// File names are printed as they are, never quoted.
export const SAFE_GIT = [
  '-c', 'core.fsmonitor=false',
  '-c', 'core.hooksPath=/dev/null',
  '-c', 'core.sshCommand=ssh',
  '-c', 'diff.external=',
  '-c', 'core.pager=cat',
  '-c', 'core.attributesFile=/dev/null',
  '-c', 'core.quotepath=off',
];

// Reads `git diff --raw -z` output into [{ path, mode, status }]. NUL
// separated, so a file name with accents, spaces or newlines comes through
// exactly as it is.
export function parseRawDiff(text) {
  const parts = String(text).split('\0');
  const entries = [];
  for (let i = 0; i + 1 < parts.length; i += 2) {
    const m = /^:(\d{6}) (\d{6}) [0-9a-f]+ [0-9a-f]+ ([A-Z])\d*$/.exec(parts[i]);
    if (!m) continue;
    entries.push({ path: parts[i + 1], oldMode: m[1], mode: m[2], status: m[3] });
  }
  return entries;
}

// Changes no night job may make, wherever they are: a symlink, a nested
// repository, anything inside a folder called .git, and the two files that
// change how git itself treats the tree.
export function structuralHits(entries) {
  const hits = [];
  for (const e of entries) {
    const parts = e.path.split('/');
    const name = parts[parts.length - 1];
    if (e.mode === '120000') hits.push(`${e.path} (a symlink)`);
    else if (e.mode === '160000') hits.push(`${e.path} (a nested repository)`);
    else if (parts.includes('.git')) hits.push(`${e.path} (inside a .git folder)`);
    else if (name === '.gitattributes' || name === '.gitmodules') hits.push(`${e.path} (changes how git reads the tree)`);
  }
  return hits;
}

// True when an allowed-path pattern could let a job write a protected path.
export function overlapsProtected(allowedPattern, protectedPatterns) {
  const prefix = allowedPattern.split('*')[0].replace(/\/+$/, '');
  if (prefix === '') return true;
  const allowed = patternToRegExp(allowedPattern);
  for (const p of protectedPatterns) {
    const base = p.replace(/\/\*\*$/, '');
    if (allowed.test(base) || allowed.test(`${base}/x`)) return true;
    if (patternToRegExp(p).test(prefix)) return true;
    if (prefix.startsWith(`${base}/`) || base.startsWith(`${prefix}/`)) return true;
  }
  return false;
}
