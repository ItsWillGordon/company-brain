import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseFrontmatter, parseYaml, YamlError } from '../scripts/lib/yaml-lite.mjs';

test('parses maps, scalars, booleans and numbers', () => {
  const doc = parseYaml('id: broken-links\nenabled: true\nmax_turns: 10\nname: "Quoted: value"  # note\n');
  assert.deepEqual(doc, { id: 'broken-links', enabled: true, max_turns: 10, name: 'Quoted: value' });
});

test('parses inline and block lists', () => {
  assert.deepEqual(parseYaml('tags: [a, "b, c", d]\npaths:\n  - notes/**\n  - night/reports/**\n'), {
    tags: ['a', 'b, c', 'd'],
    paths: ['notes/**', 'night/reports/**'],
  });
});

test('parses a list of maps with nested lists, as departments.yaml uses', () => {
  const doc = parseYaml(
    ['departments:', '  - name: Design', '    description: Draws things', '    members:', '      - marcus', '  - name: Delivery', '    members: [sofia, theo]'].join('\n')
  );
  assert.deepEqual(doc, {
    departments: [
      { name: 'Design', description: 'Draws things', members: ['marcus'] },
      { name: 'Delivery', members: ['sofia', 'theo'] },
    ],
  });
});

test('refuses syntax it does not support', () => {
  assert.throws(() => parseYaml('text: |\n  block'), YamlError);
  assert.throws(() => parseYaml('a: 1\na: 2'), /duplicate key/);
  assert.throws(() => parseYaml('a:\n\t- b'), /tabs/);
  assert.throws(() => parseYaml('a: [1, 2'), /unterminated/);
  assert.throws(() => parseYaml('a: 1\n    b: 2'), /indentation/);
});

test('splits frontmatter from the body', () => {
  const { data, body } = parseFrontmatter('---\ntitle: A note\n---\n\n# Heading\n\n---\n\nmore\n');
  assert.deepEqual(data, { title: 'A note' });
  assert.equal(body, '\n# Heading\n\n---\n\nmore\n');
  assert.deepEqual(parseFrontmatter('# No frontmatter\n'), { data: {}, body: '# No frontmatter\n' });
});
