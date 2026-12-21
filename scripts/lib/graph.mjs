// Turns the brain's markdown files into a graph: nodes, typed edges and two layouts.
// A note outside the known folders is drawn as a reference note.
// Pure functions only. The command-line wrapper is scripts/build-graph.mjs.

import { posix } from 'node:path';
import { parseFrontmatter } from './yaml-lite.mjs';
import { extractLinks, makeResolver, nodeId, slugify } from './vault.mjs';

export const NODE_TYPES = ['department', 'person', 'project', 'playbook', 'meeting', 'reference', 'skill', 'job'];

// Anything that looks like a credential is kept out of excerpts.
const SECRET_LIKE = /(?:api[_-]?key|secret|password|passwd|token|bearer|authorization)\s*[:=]\s*\S+/i;

export function classify(path, kind) {
  if (typeof kind === 'string' && NODE_TYPES.includes(kind)) return kind;
  if (/^notes\/team\//.test(path)) return 'person';
  if (/^notes\/projects\//.test(path)) return 'project';
  if (/^notes\/playbooks\//.test(path)) return 'playbook';
  if (/^notes\/meetings\//.test(path)) return 'meeting';
  if (/^\.claude\/skills\/[^/]+\/SKILL\.md$/.test(path)) return 'skill';
  if (/^night\/jobs\//.test(path)) return 'job';
  return 'reference';
}

export function excerptOf(body, max = 140) {
  const plain = String(body)
    .replace(/\[\[([^\]|#]+)(?:[|#][^\]]*)?\]\]/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/[_*`]/g, '');
  const line = plain
    .split(/\r?\n/)
    .map((l) => l.trim())
    .find((l) => l.length > 20 && !l.startsWith('#') && !l.startsWith('|') && !l.startsWith('- ['));
  const text = (line ?? '').slice(0, max);
  return SECRET_LIKE.test(text) ? '[hidden: looks like a credential]' : text;
}

function labelOf(path, data, body) {
  for (const key of ['title', 'name']) {
    if (typeof data[key] === 'string' && data[key].trim() !== '') return data[key].trim();
  }
  const heading = /^#\s+(.+)$/m.exec(body);
  if (heading) return heading[1].trim();
  const id = nodeId(path);
  const base = posix.basename(id) === 'SKILL' ? posix.basename(posix.dirname(id)) : posix.basename(id);
  return base.replace(/-/g, ' ');
}

function listOf(value) {
  if (value === null || value === undefined || value === '') return [];
  return Array.isArray(value) ? value : [value];
}

// files: [{ path, text }]. departments: the parsed departments.yaml (or null).
export function buildGraph(files, departments) {
  const errors = [];
  const nodes = new Map();
  const frontmatter = new Map();
  const bodies = new Map();

  for (const dept of listOf(departments?.departments)) {
    if (!dept || typeof dept.name !== 'string') {
      errors.push('departments.yaml: every department needs a name');
      continue;
    }
    const id = `dept:${slugify(dept.name)}`;
    nodes.set(id, {
      id,
      type: 'department',
      label: dept.name,
      dept: slugify(dept.name),
      path: null,
      excerpt: typeof dept.description === 'string' ? dept.description : '',
      tags: [],
    });
  }

  for (const file of [...files].sort((a, b) => (a.path < b.path ? -1 : 1))) {
    let parsed;
    try {
      parsed = parseFrontmatter(file.text);
    } catch (err) {
      errors.push(`${file.path}: ${err.message}`);
      continue;
    }
    const id = nodeId(file.path);
    nodes.set(id, {
      id,
      type: classify(file.path, parsed.data.kind),
      label: labelOf(file.path, parsed.data, parsed.body),
      dept: parsed.data.department ? slugify(parsed.data.department) : null,
      path: file.path,
      excerpt: excerptOf(parsed.body),
      tags: listOf(parsed.data.tags).map(String),
    });
    frontmatter.set(id, parsed.data);
    bodies.set(id, parsed.body);
  }

  const resolve = makeResolver([...nodes.keys()].filter((id) => !id.startsWith('dept:')));
  const edges = new Map();
  let unresolved = 0;

  const addEdge = (source, target, kind, weight = 1) => {
    if (!source || !target || source === target) return;
    if (!nodes.has(source) || !nodes.has(target)) return;
    const key = `${source}|${target}|${kind}`;
    const existing = edges.get(key);
    if (existing) existing.weight = Math.min(5, existing.weight + weight);
    else edges.set(key, { source, target, kind, weight: Math.min(5, weight) });
  };

  for (const [id, body] of bodies) {
    const counts = new Map();
    for (const link of extractLinks(body)) {
      const target = resolve(link.target, id);
      if (target) counts.set(target, (counts.get(target) ?? 0) + 1);
      else unresolved++;
    }
    for (const [target, count] of counts) addEdge(id, target, 'mentions', count);
  }

  const relations = [
    ['owner', 'owned_by'],
    ['uses_skills', 'uses'],
    ['skill', 'uses'],
    ['attendees', 'attended_by'],
    ['related', 'related'],
  ];
  for (const [id, data] of frontmatter) {
    for (const [key, kind] of relations) {
      for (const ref of listOf(data[key])) {
        const target = resolve(String(ref), id);
        if (target) addEdge(id, target, kind);
        else unresolved++;
      }
    }
    if (data.department) addEdge(id, `dept:${slugify(data.department)}`, 'in_dept');
  }

  for (const dept of listOf(departments?.departments)) {
    if (!dept || typeof dept.name !== 'string') continue;
    for (const member of listOf(dept.members)) {
      const target = resolve(String(member), null);
      if (target) {
        addEdge(target, `dept:${slugify(dept.name)}`, 'in_dept');
        const node = nodes.get(target);
        if (!node.dept) node.dept = slugify(dept.name);
      } else {
        errors.push(`departments.yaml: member "${member}" of ${dept.name} matches no note`);
      }
    }
  }

  const nodeList = [...nodes.values()];
  const edgeList = [...edges.values()];

  const degree = new Map();
  for (const e of edgeList) {
    degree.set(e.source, (degree.get(e.source) ?? 0) + 1);
    degree.set(e.target, (degree.get(e.target) ?? 0) + 1);
  }
  for (const n of nodeList) {
    n.size = Math.max(4, Math.min(20, Math.round(4 + Math.sqrt(degree.get(n.id) ?? 0) * 2)));
  }

  const laidOut = forceLayout(nodeList.map((n) => n.id), edgeList);
  const tidy = declutter(nodeList.map((n) => laidOut.get(n.id)), nodeList.map((n) => n.label.length));
  const force = new Map(nodeList.map((n, i) => [n.id, tidy[i]]));
  const org = orgLayout(nodeList, edgeList);
  const round = (v) => Math.round(v * 100) / 100;

  const graph = {
    nodes: nodeList.map((n) => ({
      id: n.id,
      type: n.type,
      label: n.label,
      x: round(force.get(n.id).x),
      y: round(force.get(n.id).y),
      hx: round(org.get(n.id).x),
      hy: round(org.get(n.id).y),
      size: n.size,
      dept: n.dept ?? null,
      path: n.path,
      excerpt: n.excerpt,
      tags: n.tags,
    })),
    edges: edgeList,
    meta: {
      counts: {
        nodes: nodeList.length,
        edges: edgeList.length,
        byType: countBy(nodeList, (n) => n.type),
        byEdgeKind: countBy(edgeList, (e) => e.kind),
      },
      unresolvedLinks: unresolved,
      generatedBy: 'scripts/build-graph.mjs',
    },
  };
  return { graph, errors };
}

function countBy(items, keyOf) {
  const out = {};
  for (const item of items) {
    const key = keyOf(item);
    out[key] = (out[key] ?? 0) + 1;
  }
  return out;
}

// A small force-directed layout (Fruchterman and Reingold's method). It uses
// only + - * / and sqrt, and a fixed integer seed, so the same notes give the
// same coordinates on every machine and the committed graph doesn't churn.
//
// Two adjustments keep a small graph readable. A link pulls less when its ends
// have many links, so a busy note doesn't drag everything into one clump. And
// every note is pulled to the centre, so unlinked groups stay in view.
export function forceLayout(ids, edges, iterations = 400) {
  const n = ids.length;
  const positions = new Map();
  if (n === 0) return positions;
  let seed = 20260101;
  const next = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  const K = 100; // the distance two linked notes settle at
  const GRAVITY = 2;
  const STRETCH = 1.7;
  const span = K * Math.sqrt(n);
  const pts = ids.map(() => ({ x: (next() - 0.5) * span, y: (next() - 0.5) * span, dx: 0, dy: 0 }));
  const index = new Map(ids.map((id, i) => [id, i]));
  const degree = new Array(n).fill(0);
  for (const e of edges) {
    if (!index.has(e.source) || !index.has(e.target)) continue;
    degree[index.get(e.source)]++;
    degree[index.get(e.target)]++;
  }
  let temperature = span / 6;
  const cooling = temperature / (iterations + 1);

  for (let step = 0; step < iterations; step++) {
    for (const p of pts) {
      p.dx = 0;
      p.dy = 0;
    }
    for (let i = 0; i < n; i++) {
      for (let j = i + 1; j < n; j++) {
        let dx = pts[i].x - pts[j].x;
        let dy = pts[i].y - pts[j].y;
        let dist = Math.sqrt(dx * dx + dy * dy);
        if (dist < 0.01) {
          dx = 0.01 * (i + 1);
          dy = 0.01 * (j + 1);
          dist = Math.sqrt(dx * dx + dy * dy);
        }
        const push = (K * K) / dist;
        pts[i].dx += (dx / dist) * push;
        pts[i].dy += (dy / dist) * push;
        pts[j].dx -= (dx / dist) * push;
        pts[j].dy -= (dy / dist) * push;
      }
    }
    for (const e of edges) {
      const i = index.get(e.source);
      const j = index.get(e.target);
      if (i === undefined || j === undefined) continue;
      const a = pts[i];
      const b = pts[j];
      const dx = a.x - b.x;
      const dy = a.y - b.y;
      const dist = Math.max(0.01, Math.sqrt(dx * dx + dy * dy));
      const pull = (dist * dist) / (K * Math.sqrt(degree[i] * degree[j]));
      a.dx -= (dx / dist) * pull;
      a.dy -= (dy / dist) * pull;
      b.dx += (dx / dist) * pull;
      b.dy += (dy / dist) * pull;
    }
    for (const p of pts) {
      p.dx -= p.x * GRAVITY;
      p.dy -= p.y * GRAVITY;
      const len = Math.max(0.01, Math.sqrt(p.dx * p.dx + p.dy * p.dy));
      const move = Math.min(len, temperature);
      p.x += (p.dx / len) * move;
      p.y += (p.dy / len) * move;
    }
    temperature -= cooling;
  }
  // Labels are wide and short, so the finished layout is stretched sideways
  // to give them room.
  for (const [i, id] of ids.entries()) positions.set(id, { x: pts[i].x * STRETCH, y: pts[i].y });
  return positions;
}

// A label is drawn to the right of its note. This nudges notes up or down
// until none sits on top of another note's label. Sizes are in layout units
// and are rough on purpose: a character is about 9 units wide and a line of
// text about 30 high at the zoom the whole graph fits at.
export const LABEL_CHAR = 9;
export const LABEL_HEIGHT = 30;

export function coveredLabels(points, labelLengths) {
  const pairs = [];
  for (let a = 0; a < points.length; a++) {
    const width = 14 + labelLengths[a] * LABEL_CHAR;
    for (let b = 0; b < points.length; b++) {
      if (a === b) continue;
      const dx = points[b].x - points[a].x;
      const dy = points[b].y - points[a].y;
      if (dx > 0 && dx < width && Math.abs(dy) < LABEL_HEIGHT) pairs.push([a, b]);
    }
  }
  return pairs;
}

export function declutter(points, labelLengths, rounds = 200) {
  const pts = points.map((p) => ({ ...p }));
  for (let round = 0; round < rounds; round++) {
    const pairs = coveredLabels(pts, labelLengths);
    if (pairs.length === 0) break;
    for (const [a, b] of pairs) {
      const dy = pts[b].y - pts[a].y;
      const direction = dy > 0 || (dy === 0 && a < b) ? 1 : -1;
      const push = (LABEL_HEIGHT - Math.abs(dy)) / 2 + 1;
      pts[a].y -= direction * push;
      pts[b].y += direction * push;
    }
  }
  return pts;
}

// An org-chart layout: departments in a row, their people under them, and
// everything else in rows by type underneath.
export function orgLayout(nodes, edges) {
  const X = 200;
  const Y = 150;
  const positions = new Map();
  const members = new Map();
  for (const e of edges) {
    if (e.kind !== 'in_dept') continue;
    if (!members.has(e.target)) members.set(e.target, []);
    members.get(e.target).push(e.source);
  }
  let cursor = 0;
  for (const dept of nodes.filter((n) => n.type === 'department')) {
    const people = (members.get(dept.id) ?? []).filter((id) => !positions.has(id)).sort();
    const columns = Math.max(1, people.length);
    positions.set(dept.id, { x: cursor + ((columns - 1) * X) / 2, y: 0 });
    for (const [i, id] of people.entries()) positions.set(id, { x: cursor + i * X, y: Y });
    cursor += columns * X + X / 2;
  }
  const width = Math.max(cursor - X / 2, X);
  let row = 2;
  for (const type of NODE_TYPES) {
    const rest = nodes.filter((n) => n.type === type && !positions.has(n.id));
    if (rest.length === 0) continue;
    const step = rest.length > 1 ? Math.min(X, width / (rest.length - 1)) : 0;
    const start = (width - step * (rest.length - 1)) / 2 - X / 2;
    for (const [i, n] of rest.entries()) positions.set(n.id, { x: start + i * step, y: row * Y });
    row++;
  }
  return positions;
}
