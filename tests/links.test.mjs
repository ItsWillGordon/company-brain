import assert from 'node:assert/strict';
import { test } from 'node:test';
import { findBrokenLinks } from '../scripts/check-links.mjs';
import { extractLinks, makeResolver } from '../scripts/lib/vault.mjs';

test('finds wikilinks and markdown links, skipping code and web addresses', () => {
  const body = ['See [[alpha]] and [[beta|the beta note]].', '`[[not-a-link]]` is an example.', '```', '[[inside-a-fence]]', '```', 'A [file](../playbooks/naming.md#top) and a [site](https://example.com/page.md).'].join('\n');
  assert.deepEqual(extractLinks(body), [
    { target: 'alpha', line: 1 },
    { target: 'beta', line: 1 },
    { target: '../playbooks/naming.md', line: 6 },
  ]);
});

test('resolves by id, by relative path and by file name', () => {
  const resolve = makeResolver(['notes/team/ada', 'notes/playbooks/naming', '.claude/skills/tidy/SKILL']);
  assert.equal(resolve('notes/team/ada', null), 'notes/team/ada');
  assert.equal(resolve('../playbooks/naming.md', 'notes/team/ada'), 'notes/playbooks/naming');
  assert.equal(resolve('Naming', null), 'notes/playbooks/naming');
  assert.equal(resolve('tidy', null), '.claude/skills/tidy/SKILL');
  assert.equal(resolve('nothing', null), null);
  assert.equal(resolve('', null), null);
  // A note never resolves to itself, so a job can share its name with the skill it uses.
  const named = makeResolver(['.claude/skills/digest/SKILL', 'night/jobs/digest']);
  assert.equal(named('digest', 'night/jobs/digest'), '.claude/skills/digest/SKILL');
  assert.equal(makeResolver(['notes/a'])('a', 'notes/a'), null);
});

test('reports a broken link with its file and line, counting frontmatter lines', () => {
  const files = [
    { path: 'notes/a.md', text: '---\ntitle: A\n---\n\nGood: [[b]]\nBad: [[bee]]\n' },
    { path: 'notes/b.md', text: 'B has no links.\n' },
  ];
  assert.deepEqual(findBrokenLinks(files), [{ file: 'notes/a.md', line: 6, target: 'bee' }]);
});
