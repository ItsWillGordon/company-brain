#!/usr/bin/env node
// Finds links between notes that point at nothing.
//
//   node scripts/check-links.mjs           list broken links, exit 1 if any
//   node scripts/check-links.mjs --json    the same as JSON
//   node scripts/check-links.mjs --root d  check a different brain

import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { extractLinks, makeResolver, nodeId, readVault } from './lib/vault.mjs';
import { parseFrontmatter } from './lib/yaml-lite.mjs';
import { isMain } from './lib/is-main.mjs';

export function findBrokenLinks(files) {
  const resolveRef = makeResolver(files.map((f) => nodeId(f.path)));
  const broken = [];
  for (const file of files) {
    let body = file.text;
    let offset = 0;
    try {
      const parsed = parseFrontmatter(file.text);
      body = parsed.body;
      offset = file.text.slice(0, file.text.length - body.length).split('\n').length - 1;
    } catch {
      // A file with bad frontmatter is still checked as plain text.
    }
    for (const link of extractLinks(body)) {
      if (!resolveRef(link.target, nodeId(file.path))) {
        broken.push({ file: file.path, line: link.line + offset, target: link.target });
      }
    }
  }
  return broken;
}

function main() {
  const argv = process.argv.slice(2);
  const json = argv.includes('--json');
  const rootIndex = argv.indexOf('--root');
  const root = resolve(
    rootIndex >= 0 && argv[rootIndex + 1] ? argv[rootIndex + 1] : join(dirname(fileURLToPath(import.meta.url)), '..')
  );
  const files = readVault(root);
  const broken = findBrokenLinks(files);
  if (json) {
    console.log(JSON.stringify({ checked: files.length, broken }, null, 2));
  } else {
    console.log(`check-links: ${files.length} files checked, ${broken.length} broken`);
    for (const b of broken) console.log(`  ${b.file}:${b.line}  [[${b.target}]] matches no note`);
  }
  return broken.length === 0 ? 0 : 1;
}

if (isMain(import.meta.url)) {
  process.exitCode = main();
}
