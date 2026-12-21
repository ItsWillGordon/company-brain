#!/usr/bin/env node
// Builds derived/graph.json from the notes, skills, night jobs and departments.yaml.
//
//   node scripts/build-graph.mjs            write derived/graph.json
//   node scripts/build-graph.mjs --check    exit 1 if the committed file is out of date
//   node scripts/build-graph.mjs --out f    write somewhere else
//   node scripts/build-graph.mjs --root d   read a different brain
//   node scripts/build-graph.mjs --force    write even if the graph shrank by over 40%
//
// Exit codes: 0 ok, 1 parse errors or out of date, 2 refused (shrink guard).

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildGraph } from './lib/graph.mjs';
import { readVault } from './lib/vault.mjs';
import { parseYaml } from './lib/yaml-lite.mjs';

function parseArgs(argv) {
  const args = { check: false, force: false, root: null, out: null };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--check') args.check = true;
    else if (a === '--force') args.force = true;
    else if (a === '--root' || a === '--out') {
      if (!argv[i + 1]) throw new Error(`${a} needs a path`);
      args[a.slice(2)] = argv[++i];
    } else throw new Error(`unknown option: ${a}`);
  }
  return args;
}

function main() {
  let args;
  try {
    args = parseArgs(process.argv.slice(2));
  } catch (err) {
    console.error(`build-graph: ${err.message}`);
    return 1;
  }
  const root = resolve(args.root ?? join(dirname(fileURLToPath(import.meta.url)), '..'));
  const out = resolve(args.out ?? join(root, 'derived', 'graph.json'));

  let departments = null;
  const errors = [];
  const deptFile = join(root, 'departments.yaml');
  if (existsSync(deptFile)) {
    try {
      departments = parseYaml(readFileSync(deptFile, 'utf8'));
    } catch (err) {
      errors.push(`departments.yaml: ${err.message}`);
    }
  }

  const files = readVault(root);
  const result = buildGraph(files, departments);
  errors.push(...result.errors);
  const json = JSON.stringify(result.graph, null, 2) + '\n';
  const counts = result.graph.meta.counts;

  console.log(`build-graph: read ${files.length} markdown files`);
  console.log(`  nodes: ${counts.nodes} ${JSON.stringify(counts.byType)}`);
  console.log(`  edges: ${counts.edges} ${JSON.stringify(counts.byEdgeKind)}`);
  if (result.graph.meta.unresolvedLinks > 0) {
    console.log(`  links that point nowhere: ${result.graph.meta.unresolvedLinks} (run scripts/check-links.mjs)`);
  }
  for (const e of errors) console.error(`  error: ${e}`);
  if (errors.length > 0) return 1;

  const previous = existsSync(out) ? readFileSync(out, 'utf8') : null;
  if (args.check) {
    if (previous === json) {
      console.log('  derived/graph.json is up to date');
      return 0;
    }
    console.error('  derived/graph.json is out of date. Run: node scripts/build-graph.mjs');
    return 1;
  }

  if (previous && !args.force) {
    let before = 0;
    try {
      before = JSON.parse(previous).meta?.counts?.nodes ?? 0;
    } catch {
      before = 0;
    }
    if (before > 0 && counts.nodes < before * 0.6) {
      console.error(`  refused: nodes dropped from ${before} to ${counts.nodes}. Use --force if that is right.`);
      return 2;
    }
  }
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, json);
  console.log(`  wrote ${args.out ?? 'derived/graph.json'}`);
  return 0;
}

process.exitCode = main();
