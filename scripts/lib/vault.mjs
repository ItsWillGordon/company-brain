// Reads the markdown files that make up the brain and resolves links between them.

import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, posix } from 'node:path';

// Folders the graph and the link checker look at, relative to the repo root.
export const VAULT_DIRS = ['notes', '.claude/skills', 'night/jobs'];

const SKIP_NAMES = new Set(['node_modules', '.git', 'README.md']);
const MAX_FILE_BYTES = 512 * 1024;

export function listMarkdown(root, dirs = VAULT_DIRS) {
  const found = [];
  const walk = (rel) => {
    let entries;
    try {
      entries = readdirSync(join(root, rel), { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (SKIP_NAMES.has(entry.name) || entry.isSymbolicLink()) continue;
      const child = posix.join(rel, entry.name);
      if (entry.isDirectory()) walk(child);
      else if (entry.isFile() && entry.name.endsWith('.md')) found.push(child);
    }
  };
  for (const dir of dirs) walk(dir);
  return found.sort();
}

export function readVault(root, dirs = VAULT_DIRS) {
  const files = [];
  for (const path of listMarkdown(root, dirs)) {
    const full = join(root, path);
    if (statSync(full).size > MAX_FILE_BYTES) continue;
    files.push({ path, text: readFileSync(full, 'utf8') });
  }
  return files;
}

export function nodeId(path) {
  return path.replace(/\.md$/, '');
}

export function slugify(value) {
  return String(value)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

const WIKILINK = /\[\[([^\]|#]+)(?:[|#][^\]]*)?\]\]/g;
const MD_LINK = /\[[^\]]*\]\(([^)#?\s]+\.md)(?:#[^)]*)?\)/g;

// Every [[wikilink]] and relative markdown link in a body, with its line number.
// Code blocks and inline code are skipped so examples in a note don't count as links.
export function extractLinks(body) {
  const links = [];
  let fenced = false;
  for (const [index, line] of String(body).split(/\r?\n/).entries()) {
    if (/^\s*(```|~~~)/.test(line)) {
      fenced = !fenced;
      continue;
    }
    if (fenced) continue;
    const prose = line.replace(/`[^`]*`/g, '');
    for (const re of [WIKILINK, MD_LINK]) {
      re.lastIndex = 0;
      let m;
      while ((m = re.exec(prose)) !== null) {
        const target = m[1].trim();
        if (/^[a-z][a-z0-9+.-]*:/i.test(target)) continue;
        links.push({ target, line: index + 1 });
      }
    }
  }
  return links;
}

// Builds a resolver from a list of known node ids. A reference resolves by
// exact id, then by path relative to the file it sits in, then by file name.
// A note never resolves to itself: a job called weekly-digest that names the
// skill weekly-digest means the skill.
export function makeResolver(ids) {
  const known = new Set(ids);
  const byBase = new Map();
  for (const id of [...known].sort()) {
    const base = slugify(posix.basename(id) === 'SKILL' ? posix.basename(posix.dirname(id)) : posix.basename(id));
    if (!byBase.has(base)) byBase.set(base, []);
    byBase.get(base).push(id);
  }
  return function resolve(ref, contextId) {
    const cleaned = String(ref).trim().replace(/\\/g, '/').replace(/\.md$/, '');
    if (cleaned === '') return null;
    if (known.has(cleaned) && cleaned !== contextId) return cleaned;
    if (contextId) {
      const relative = posix.normalize(posix.join(posix.dirname(contextId), cleaned));
      if (known.has(relative) && relative !== contextId) return relative;
    }
    const sameName = byBase.get(slugify(posix.basename(cleaned))) ?? [];
    return sameName.find((id) => id !== contextId) ?? null;
  };
}
