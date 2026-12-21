#!/usr/bin/env node
// Looks up a capability for this machine.
//
//   node scripts/resolve-capability.mjs mail
//
// Shared skills name a capability ("mail", "chat", "site"). The team's list of
// capabilities, with what each may and may never do, is tools/capabilities.yaml.
// Which connector provides it on this machine is in tools/tools.local.yaml,
// which is git-ignored. This prints both halves as JSON so a skill can act on
// them. Exit 1 when the capability is unknown or not set up here.

import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isMain } from './lib/is-main.mjs';
import { parseYaml } from './lib/yaml-lite.mjs';

export function resolveCapability(name, registry, local) {
  const known = registry?.capabilities?.[name];
  if (!known) {
    return { ok: false, reason: `"${name}" is not in tools/capabilities.yaml. Known: ${Object.keys(registry?.capabilities ?? {}).join(', ')}` };
  }
  const mapped = local?.capabilities?.[name];
  const prefix = typeof mapped?.tool_prefix === 'string' ? mapped.tool_prefix.trim() : '';
  if (prefix === '' || prefix.startsWith('<')) {
    return { ok: false, reason: `"${name}" is not set up on this machine. Fill it in in tools/tools.local.yaml.` };
  }
  const list = (value) => (Array.isArray(value) ? value.map(String) : []);
  return {
    ok: true,
    capability: name,
    tool_prefix: prefix,
    may: list(known.may),
    never: list(known.never),
  };
}

function main(argv) {
  const root = join(dirname(fileURLToPath(import.meta.url)), '..');
  const name = argv[0];
  if (!name || argv.length !== 1) {
    console.error('usage: node scripts/resolve-capability.mjs <capability>');
    return 2;
  }
  const registryFile = join(root, 'tools', 'capabilities.yaml');
  const localFile = join(root, 'tools', 'tools.local.yaml');
  const registry = parseYaml(readFileSync(registryFile, 'utf8'));
  const local = existsSync(localFile) ? parseYaml(readFileSync(localFile, 'utf8')) : null;
  const result = resolveCapability(name, registry, local);
  console.log(JSON.stringify(result, null, 2));
  return result.ok ? 0 : 1;
}

if (isMain(import.meta.url)) {
  process.exitCode = main(process.argv.slice(2));
}
