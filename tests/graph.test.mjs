import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { buildGraph, classify, coveredLabels, declutter, excerptOf, forceLayout } from '../scripts/lib/graph.mjs';
import { readVault } from '../scripts/lib/vault.mjs';
import { parseYaml } from '../scripts/lib/yaml-lite.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const builder = join(root, 'scripts', 'build-graph.mjs');

const FILES = [
  { path: 'notes/team/ada.md', text: '---\ntitle: Ada\n---\nAda leads the studio and reviews every pull request.\n' },
  { path: 'notes/projects/sign.md', text: '---\nowner: ada\nrelated: [naming]\n---\n# Sign project\n\nSee [[naming]] and [[naming]] again, and [[missing-note]].\n' },
  { path: 'notes/playbooks/naming.md', text: '# Naming\n\nFiles are named in lower case with a version number.\n' },
  { path: '.claude/skills/tidy/SKILL.md', text: '---\nname: tidy\n---\nA skill that tidies notes when asked to.\n' },
];
const DEPTS = { departments: [{ name: 'Direction', description: 'Runs things', members: ['ada'] }] };

test('classifies notes by folder, and lets frontmatter override', () => {
  assert.equal(classify('notes/team/ada.md'), 'person');
  assert.equal(classify('.claude/skills/tidy/SKILL.md'), 'skill');
  assert.equal(classify('night/jobs/x.md'), 'job');
  assert.equal(classify('notes/reference/paper.md'), 'reference');
  assert.equal(classify('notes/other.md'), 'reference');
  assert.equal(classify('notes/other.md', 'playbook'), 'playbook');
  assert.equal(classify('notes/other.md', 'not-a-type'), 'reference');
});

test('builds nodes and typed edges', () => {
  const { graph, errors } = buildGraph(FILES, DEPTS);
  assert.deepEqual(errors, []);
  assert.equal(graph.meta.counts.nodes, 5);
  const edge = (s, t, k) => graph.edges.find((e) => e.source === s && e.target === t && e.kind === k);
  assert.equal(edge('notes/projects/sign', 'notes/playbooks/naming', 'mentions').weight, 2);
  assert.ok(edge('notes/projects/sign', 'notes/team/ada', 'owned_by'));
  assert.ok(edge('notes/projects/sign', 'notes/playbooks/naming', 'related'));
  assert.ok(edge('notes/team/ada', 'dept:direction', 'in_dept'));
  assert.equal(graph.meta.unresolvedLinks, 1);
  assert.equal(graph.nodes.find((n) => n.id === 'notes/projects/sign').label, 'Sign project');
  assert.equal(graph.nodes.find((n) => n.id === '.claude/skills/tidy/SKILL').label, 'tidy');
});

test('every edge joins two nodes that exist, and every node has both layouts', () => {
  const { graph } = buildGraph(FILES, DEPTS);
  const ids = new Set(graph.nodes.map((n) => n.id));
  for (const e of graph.edges) assert.ok(ids.has(e.source) && ids.has(e.target));
  for (const n of graph.nodes) {
    for (const key of ['x', 'y', 'hx', 'hy', 'size']) assert.ok(Number.isFinite(n[key]), `${n.id}.${key}`);
  }
});

test('the same input gives the same graph, in any file order', () => {
  const a = JSON.stringify(buildGraph(FILES, DEPTS).graph);
  const b = JSON.stringify(buildGraph([...FILES].reverse(), DEPTS).graph);
  assert.equal(a, b);
});

test('the layout keeps nodes apart and keeps unlinked groups in view', () => {
  const { graph } = buildGraph(readVault(root), parseYaml(readFileSync(join(root, 'departments.yaml'), 'utf8')));
  const pts = graph.nodes.map((n) => ({ x: n.x, y: n.y }));
  let nearest = Infinity;
  for (let i = 0; i < pts.length; i++) {
    for (let j = i + 1; j < pts.length; j++) {
      nearest = Math.min(nearest, Math.hypot(pts[i].x - pts[j].x, pts[i].y - pts[j].y));
    }
  }
  const furthest = Math.max(...pts.map((p) => Math.hypot(p.x, p.y)));
  assert.ok(nearest > 40, `two notes sit ${nearest.toFixed(0)} apart`);
  assert.ok(furthest < 900, `a note sits ${furthest.toFixed(0)} from the centre`);
  assert.ok(graph.nodes.length >= 40, 'the demo studio is big enough to look like one');
  assert.equal(forceLayout([], []).size, 0);
  assert.equal(forceLayout(['solo'], []).size, 1);
});

test('no note sits on top of another note\'s label', () => {
  // Two notes side by side: the second is inside the first one's label.
  const crowded = [{ x: 0, y: 0 }, { x: 60, y: 4 }, { x: 500, y: 0 }];
  const lengths = [20, 5, 5];
  assert.equal(coveredLabels(crowded, lengths).length, 1);
  const tidy = declutter(crowded, lengths);
  assert.deepEqual(coveredLabels(tidy, lengths), []);
  assert.deepEqual(tidy[2], crowded[2], 'a note that was fine is left where it was');

  const { graph } = buildGraph(readVault(root), parseYaml(readFileSync(join(root, 'departments.yaml'), 'utf8')));
  assert.deepEqual(coveredLabels(graph.nodes, graph.nodes.map((n) => n.label.length)), []);
});

test('an excerpt that looks like a credential is hidden', () => {
  const line = 'The staging ' + 'pass' + 'word: example-value-only for the test site';
  assert.equal(excerptOf(`# Title\n\n${line}\n`), '[hidden: looks like a credential]');
  assert.equal(excerptOf('# Title\n\nA plain sentence about how files are named here.\n'), 'A plain sentence about how files are named here.');
});

test('a note with bad frontmatter is reported, and a bad department member too', () => {
  const { errors } = buildGraph([{ path: 'notes/x.md', text: '---\na: |\n---\nbody' }], {
    departments: [{ name: 'D', members: ['nobody'] }],
  });
  assert.equal(errors.length, 2);
});

test('the committed graph matches the notes and holds no machine paths', () => {
  const check = spawnSync('node', [builder, '--check'], { encoding: 'utf8' });
  assert.equal(check.status, 0, check.stdout + check.stderr);
  const text = readFileSync(join(root, 'derived', 'graph.json'), 'utf8');
  assert.ok(!text.includes(root), 'no absolute path in the graph');
  assert.ok(!/generatedAt/.test(text), 'no timestamp, so a rebuild changes nothing');
  const direct = buildGraph(readVault(root), parseYaml(readFileSync(join(root, 'departments.yaml'), 'utf8')));
  assert.equal(JSON.stringify(direct.graph, null, 2) + '\n', text);
});

test('the builder refuses to overwrite a graph that shrank by more than 40%', () => {
  const dir = mkdtempSync(join(tmpdir(), 'brain-graph-'));
  try {
    const out = join(dir, 'graph.json');
    writeFileSync(out, JSON.stringify({ meta: { counts: { nodes: 500 } } }));
    const refused = spawnSync('node', [builder, '--out', out], { encoding: 'utf8' });
    assert.equal(refused.status, 2);
    assert.match(refused.stderr, /refused/);
    const forced = spawnSync('node', [builder, '--out', out, '--force'], { encoding: 'utf8' });
    assert.equal(forced.status, 0);
    assert.ok(JSON.parse(readFileSync(out, 'utf8')).nodes.length > 0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
