import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { resolveCapability } from '../scripts/resolve-capability.mjs';
import { parseYaml } from '../scripts/lib/yaml-lite.mjs';
import { repoRoot } from './helpers.mjs';

const registry = parseYaml(readFileSync(join(repoRoot, 'tools', 'capabilities.yaml'), 'utf8'));
const example = parseYaml(readFileSync(join(repoRoot, 'tools', 'tools.local.example.yaml'), 'utf8'));

test('a mapped capability resolves to a connector and its limits', () => {
  const local = { capabilities: { mail: { tool_prefix: 'example-mail' } } };
  assert.deepEqual(resolveCapability('mail', registry, local), {
    ok: true,
    capability: 'mail',
    tool_prefix: 'example-mail',
    may: ['search', 'read', 'create_draft'],
    never: ['send', 'delete'],
  });
});

test('every capability the team lists forbids something', () => {
  for (const [name, cap] of Object.entries(registry.capabilities)) {
    assert.ok(Array.isArray(cap.never) && cap.never.length > 0, name);
  }
  assert.ok(registry.capabilities.mail.never.includes('send'));
  assert.ok(registry.capabilities.site.never.includes('publish'));
});

test('an unknown capability, a missing mapping and an unfilled placeholder all stop the skill', () => {
  assert.equal(resolveCapability('fax', registry, example).ok, false);
  assert.equal(resolveCapability('mail', registry, null).ok, false);
  assert.match(resolveCapability('mail', registry, example).reason, /not set up on this machine/);
  assert.equal(resolveCapability('files', registry, example).ok, true, 'built-in tools need no setup');
});

test('the command prints JSON and exits 1 when a skill should stop', () => {
  const run = spawnSync('node', [join(repoRoot, 'scripts', 'resolve-capability.mjs'), 'mail'], { encoding: 'utf8' });
  assert.equal(run.status, 1);
  assert.equal(JSON.parse(run.stdout).ok, false);
  assert.equal(spawnSync('node', [join(repoRoot, 'scripts', 'resolve-capability.mjs')], { encoding: 'utf8' }).status, 2);
});

test('the digest skill resolves the mail capability and stops at a draft', () => {
  const skill = readFileSync(join(repoRoot, '.claude', 'skills', 'weekly-digest', 'SKILL.md'), 'utf8');
  assert.match(skill, /node scripts\/resolve-capability\.mjs mail/);
  assert.match(skill, /draft/);
  assert.ok(!/mcp__/.test(skill));
});
