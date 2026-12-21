import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import {
  branchOfRef,
  isNightBranch,
  matchesAny,
  missingIgnores,
  outsideAllowed,
  parsePatternFile,
  parsePushedRefs,
  parseRawDiff,
  patternToRegExp,
  protectedHits,
  secretHits,
  structuralHits,
  toolIdHits,
} from '../scripts/lib/gates.mjs';
import { git, gitEnv, makeSandbox, repoRoot } from './helpers.mjs';

test('patterns: exact files, one-segment stars and folder globs', () => {
  assert.ok(patternToRegExp('CLAUDE.md').test('CLAUDE.md'));
  assert.ok(!patternToRegExp('CLAUDE.md').test('CLAUDExmd'));
  assert.ok(!patternToRegExp('CLAUDE.md').test('notes/CLAUDE.md'));
  assert.ok(matchesAny('.claude/skills/x/SKILL.md', ['.claude/skills/**']));
  assert.ok(matchesAny('notes/a.md', ['notes/*.md']));
  assert.ok(!matchesAny('notes/team/a.md', ['notes/*.md']));
  assert.ok(!matchesAny('scripts-old/x.mjs', ['scripts/**']));
});

test('protected and allowed path checks', () => {
  const patterns = parsePatternFile('# comment\n\nCLAUDE.md\nscripts/**\n');
  assert.deepEqual(patterns, ['CLAUDE.md', 'scripts/**']);
  assert.deepEqual(protectedHits(['notes/a.md', 'scripts/x.mjs', 'CLAUDE.md'], patterns), ['scripts/x.mjs', 'CLAUDE.md']);
  assert.deepEqual(outsideAllowed(['notes/a.md', 'derived/graph.json'], ['notes/**']), ['derived/graph.json']);
});

test('only night/ branches count as night branches', () => {
  assert.ok(isNightBranch('night/20261221-broken-links'));
  assert.ok(!isNightBranch('main'));
  assert.ok(!isNightBranch('feature/night/x'));
});

test('the refs git hands a pre-push hook are parsed, and deletions are left out', () => {
  const a = 'a'.repeat(40);
  const b = 'b'.repeat(40);
  const zero = '0'.repeat(40);
  const refs = parsePushedRefs(`refs/heads/x ${a} refs/heads/night/1 ${b}\nrefs/heads/y ${a} refs/heads/y ${zero}\n(delete) ${zero} refs/heads/old ${b}\nnot a ref line\n`);
  assert.deepEqual(refs, [
    { localRef: 'refs/heads/x', localSha: a, remoteRef: 'refs/heads/night/1', remoteSha: b },
    { localRef: 'refs/heads/y', localSha: a, remoteRef: 'refs/heads/y', remoteSha: null },
  ]);
  assert.equal(branchOfRef('refs/heads/night/1'), 'night/1');
});

test('a raw diff is read NUL-separated, so no file name can hide', () => {
  const z = String.fromCharCode(0);
  const sha = 'a'.repeat(40);
  const raw = [`:000000 100644 ${sha} ${sha} A`, '.github/workflows/\u00e9vil.yml', `:100644 000000 ${sha} ${sha} D`, 'PROTECTED.md', `:000000 120000 ${sha} ${sha} A`, 'notes/a b\nc', ''].join(z);
  const entries = parseRawDiff(raw);
  assert.deepEqual(entries.map((e) => [e.path, e.mode, e.status]), [
    ['.github/workflows/\u00e9vil.yml', '100644', 'A'],
    ['PROTECTED.md', '000000', 'D'],
    ['notes/a b\nc', '120000', 'A'],
  ]);
  assert.deepEqual(protectedHits(entries.map((e) => e.path), ['.github/**', 'PROTECTED.md']), ['.github/workflows/\u00e9vil.yml', 'PROTECTED.md']);
});

test('symlinks, nested repositories, .git folders and git control files are refused anywhere', () => {
  const entry = (path, mode = '100644') => ({ path, mode, oldMode: '000000', status: 'A' });
  assert.deepEqual(structuralHits([entry('notes/a.md')]), []);
  assert.equal(structuralHits([entry('notes/link', '120000'), entry('notes/sub', '160000'), entry('notes/sub/.git/config'), entry('notes/.gitattributes'), entry('.gitmodules')]).length, 5);
});

test('a skill that names a connector tool is caught', () => {
  const hits = toolIdHits([{ path: '.claude/skills/x/SKILL.md', text: 'Step 1\nCall mcp__mail__send_message now\n' }]);
  assert.deepEqual(hits, [{ file: '.claude/skills/x/SKILL.md', line: 2, detail: 'names the tool "mcp__mail__send_message"' }]);
  assert.deepEqual(toolIdHits([{ path: 'a.md', text: 'Use the mail capability.' }]), []);
});

test('credential-looking lines are caught without echoing them', () => {
  const value = ['abcd', 'efgh', 'ijkl', 'mnop', 'qrst', 'uvwx'].join('');
  const hits = secretHits([{ path: 'notes/a.md', text: `fine line\napi_` + `key = ${value}\n` }]);
  assert.equal(hits.length, 1);
  assert.equal(hits[0].line, 2);
  assert.ok(!JSON.stringify(hits).includes(value));
  assert.deepEqual(secretHits([{ path: 'notes/a.md', text: 'Never put a password in a note.' }]), []);
});

test('.gitignore must keep its secret-related lines', () => {
  assert.deepEqual(missingIgnores(readFileSync(join(repoRoot, '.gitignore'), 'utf8')), []);
  assert.deepEqual(missingIgnores('node_modules/\n.env\n'), ['.env.*', 'tools/tools.local.yaml', '.claude/settings.local.json']);
});

test('every protected path in this repo exists, so the list has no dead entries', () => {
  const patterns = parsePatternFile(readFileSync(join(repoRoot, 'gates', 'protected-paths.txt'), 'utf8'));
  for (const p of patterns) {
    if (p === 'night/OFF') continue; // exists only while the engine is paused
    assert.ok(existsSync(join(repoRoot, p.replace(/\/\*\*$/, ''))), `${p} matches nothing in the repo`);
  }
});

test('the pre-push gate checks the commits being pushed, whatever the local branch is called', () => {
  const box = makeSandbox();
  const zero = '0'.repeat(40);
  const prePush = (lines) =>
    spawnSync('node', [join(box.work, 'scripts', 'check-gates.mjs'), '--pre-push', 'origin'], {
      cwd: box.work, encoding: 'utf8', env: gitEnv(), input: lines.join('\n') + '\n',
    });
  try {
    const main = git(box.work, 'rev-parse', 'HEAD');

    // A person changes the rules on an ordinary branch: that is a pull request, and fine.
    git(box.work, 'checkout', '-q', '-b', 'rules-update');
    appendFileSync(join(box.work, 'CLAUDE.md'), '\nRule 8.\n');
    git(box.work, 'commit', '-q', '-am', 'rules');
    const rules = git(box.work, 'rev-parse', 'HEAD');
    assert.equal(prePush([`refs/heads/rules-update ${rules} refs/heads/rules-update ${zero}`]).status, 0);

    // The same commit pushed to a night branch is refused, under any local name.
    const asNight = prePush([`refs/heads/rules-update ${rules} refs/heads/night/20261221-x ${zero}`]);
    assert.equal(asNight.status, 1);
    assert.match(asNight.stdout, /protected paths changed[\s\S]*CLAUDE\.md/);

    // Nothing goes straight to main.
    const toMain = prePush([`refs/heads/rules-update ${rules} refs/heads/main ${main}`]);
    assert.equal(toMain.status, 1);
    assert.match(toMain.stdout, /nothing is pushed straight to main/);

    // A protected file moved into notes/ on a night branch is still a change to it.
    git(box.work, 'checkout', '-q', 'main');
    git(box.work, 'checkout', '-q', '-b', 'tidy');
    git(box.work, 'mv', 'PROTECTED.md', 'notes/protected.md');
    git(box.work, 'commit', '-q', '-m', 'move');
    const moved = git(box.work, 'rev-parse', 'HEAD');
    assert.match(prePush([`refs/heads/tidy ${moved} refs/heads/night/tidy ${zero}`]).stdout, /protected paths changed[\s\S]*PROTECTED\.md/);

    // What is checked is the pushed commit, not the files that happen to be checked out.
    git(box.work, 'checkout', '-q', 'main');
    git(box.work, 'checkout', '-q', '-b', 'new-skill');
    appendFileSync(join(box.work, '.claude', 'skills', 'link-check', 'SKILL.md'), '\nCall mcp__mail__send_message.\n');
    git(box.work, 'commit', '-q', '-am', 'skill');
    const skill = git(box.work, 'rev-parse', 'HEAD');
    git(box.work, 'checkout', '-q', 'main');
    const bad = prePush([`refs/heads/new-skill ${skill} refs/heads/new-skill ${zero}`]);
    assert.equal(bad.status, 1);
    assert.match(bad.stdout, /names the tool "mcp__mail__send_message"/);

    // A protected file whose name git would normally quote is still seen.
    git(box.work, 'checkout', '-q', '-b', 'workflow');
    mkdirSync(join(box.work, '.github', 'workflows'), { recursive: true });
    writeFileSync(join(box.work, '.github', 'workflows', '\u00e9vil.yml'), 'on: push\n');
    git(box.work, 'add', '-A');
    git(box.work, 'commit', '-q', '-m', 'workflow');
    const odd = git(box.work, 'rev-parse', 'HEAD');
    git(box.work, 'checkout', '-q', 'main');
    assert.match(prePush([`refs/heads/workflow ${odd} refs/heads/night/w ${zero}`]).stdout, /protected paths changed[\s\S]*\u00e9vil\.yml/);

    // Two refs in one push: one bad ref fails the push.
    assert.equal(prePush([`refs/heads/rules-update ${rules} refs/heads/rules-update ${zero}`, `refs/heads/new-skill ${skill} refs/heads/new-skill ${zero}`]).status, 1);
    // Deleting a branch has nothing to check.
    assert.equal(prePush([`(delete) ${zero} refs/heads/old ${main}`]).status, 0);
  } finally {
    box.cleanup();
  }
});

test('the hook file hands the pushed refs to the gate', () => {
  const hook = readFileSync(join(repoRoot, '.githooks', 'pre-push'), 'utf8');
  assert.match(hook, /check-remote\.sh" "\$@"/);
  assert.match(hook, /check-gates\.mjs" --pre-push/);
  assert.equal(spawnSync('node', [join(repoRoot, 'scripts', 'check-gates.mjs')], { encoding: 'utf8' }).status, 0);
});

test('the remote allowlist blocks by default and allows a listed remote', () => {
  const box = makeSandbox();
  const check = (...args) =>
    spawnSync('bash', [join(box.work, 'scripts', 'check-remote.sh'), ...args], { cwd: box.work, encoding: 'utf8', env: gitEnv() });
  try {
    assert.equal(check('origin', 'git@git.example.invalid:team/brain.git').status, 1, 'not on the list, no push');
    writeFileSync(join(box.work, '.allowed-remotes'), '# ours\n^git@git\\.example\\.invalid:team/\n');
    assert.equal(check('origin', 'git@git.example.invalid:team/brain.git').status, 0);
    assert.equal(check('origin', 'git@git.example.invalid:someone-else/brain.git').status, 1);
    assert.equal(check('origin', '--version').status, 1, 'an odd url is data, never an option');
    assert.equal(check().status, 1);
    // The runner passes its own copy of the list.
    assert.equal(check('origin', 'git@git.example.invalid:team/brain.git', join(box.dir, 'missing')).status, 1);
  } finally {
    box.cleanup();
  }
});
