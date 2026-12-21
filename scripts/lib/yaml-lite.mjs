// A small parser for the YAML subset this repo uses. No dependencies.
//
// Supported: nested maps, block lists ("- item"), lists of maps, inline lists
// ("[a, b]"), quoted and plain scalars, booleans, integers, "#" comments.
// Anything else (multi-line strings, anchors, tabs, inline maps) is an error,
// so a file never parses into something the author didn't mean.

export class YamlError extends Error {}

function stripComment(line) {
  let quote = null;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (quote) {
      if (c === quote) quote = null;
    } else if (c === '"' || c === "'") {
      quote = c;
    } else if (c === '#' && (i === 0 || /\s/.test(line[i - 1]))) {
      return line.slice(0, i);
    }
  }
  return line;
}

export function parseScalar(raw) {
  const s = raw.trim();
  if (s === '' || s === '~' || s === 'null') return null;
  if (s.length >= 2 && ((s[0] === '"' && s.endsWith('"')) || (s[0] === "'" && s.endsWith("'")))) {
    return s.slice(1, -1);
  }
  if (s[0] === '[') {
    if (!s.endsWith(']')) throw new YamlError(`unterminated inline list: ${s}`);
    const inner = s.slice(1, -1).trim();
    if (inner === '') return [];
    return splitInline(inner).map(parseScalar);
  }
  if (/^[|>&*{!%@`]/.test(s)) throw new YamlError(`unsupported YAML syntax: ${s}`);
  if (s === 'true') return true;
  if (s === 'false') return false;
  if (/^-?\d+$/.test(s)) return Number(s);
  return s;
}

function splitInline(inner) {
  const parts = [];
  let quote = null;
  let current = '';
  for (const c of inner) {
    if (quote) {
      current += c;
      if (c === quote) quote = null;
    } else if (c === '"' || c === "'") {
      quote = c;
      current += c;
    } else if (c === ',') {
      parts.push(current);
      current = '';
    } else {
      current += c;
    }
  }
  parts.push(current);
  return parts;
}

// Splits "key: value" at the first colon that is followed by a space or the
// end of the line. Returns null when the text isn't a key line.
function splitKey(text) {
  const m = /^([A-Za-z0-9_.\-/ ]+?):(?:\s+(.*))?$/.exec(text);
  if (!m) return null;
  return { key: m[1].trim(), rest: m[2] === undefined ? '' : m[2] };
}

export function parseYaml(text) {
  const lines = [];
  for (const [index, original] of String(text).split(/\r?\n/).entries()) {
    if (/^\s*\t/.test(original)) throw new YamlError(`line ${index + 1}: tabs are not allowed for indentation`);
    const cleaned = stripComment(original).replace(/\s+$/, '');
    if (cleaned.trim() === '' || cleaned.trim() === '---') continue;
    lines.push({ indent: cleaned.length - cleaned.trimStart().length, text: cleaned.trim(), number: index + 1 });
  }
  if (lines.length === 0) return {};
  const state = { lines, pos: 0 };
  const value = parseBlock(state, lines[0].indent);
  if (state.pos < lines.length) {
    throw new YamlError(`line ${lines[state.pos].number}: unexpected indentation`);
  }
  return value;
}

function parseBlock(state, indent) {
  const first = state.lines[state.pos];
  return first.text.startsWith('- ') || first.text === '-' ? parseList(state, indent) : parseMap(state, indent);
}

function parseMap(state, indent) {
  const map = {};
  while (state.pos < state.lines.length) {
    const line = state.lines[state.pos];
    if (line.indent < indent) break;
    if (line.indent > indent) throw new YamlError(`line ${line.number}: unexpected indentation`);
    const kv = splitKey(line.text);
    if (!kv) throw new YamlError(`line ${line.number}: expected "key: value"`);
    if (Object.prototype.hasOwnProperty.call(map, kv.key)) {
      throw new YamlError(`line ${line.number}: duplicate key "${kv.key}"`);
    }
    state.pos++;
    map[kv.key] = kv.rest === '' ? parseNested(state, indent) : parseScalar(kv.rest);
  }
  return map;
}

// The value of a "key:" line with nothing after the colon: a deeper block, a
// list at the same indent, or null.
function parseNested(state, indent) {
  const next = state.lines[state.pos];
  if (!next) return null;
  if (next.indent > indent) return parseBlock(state, next.indent);
  if (next.indent === indent && next.text.startsWith('- ')) return parseList(state, indent);
  return null;
}

function parseList(state, indent) {
  const list = [];
  while (state.pos < state.lines.length) {
    const line = state.lines[state.pos];
    if (line.indent < indent) break;
    if (line.indent > indent) throw new YamlError(`line ${line.number}: unexpected indentation`);
    if (!(line.text.startsWith('- ') || line.text === '-')) break;
    const body = line.text.slice(1).trim();
    const kv = body.startsWith('"') || body.startsWith("'") || body.startsWith('[') ? null : splitKey(body);
    if (!kv) {
      state.pos++;
      list.push(parseScalar(body));
      continue;
    }
    // "- key: value" starts a map whose other keys sit two columns deeper.
    const itemIndent = indent + 2;
    state.lines[state.pos] = { indent: itemIndent, text: body, number: line.number };
    list.push(parseMap(state, itemIndent));
  }
  return list;
}

// Splits a markdown file into its frontmatter (parsed) and body.
export function parseFrontmatter(text) {
  const source = String(text).replace(/^\uFEFF/, '');
  const m = /^---\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/.exec(source);
  if (!m) return { data: {}, body: source };
  const data = parseYaml(m[1]);
  if (data === null || typeof data !== 'object' || Array.isArray(data)) {
    throw new YamlError('frontmatter must be a map of keys');
  }
  return { data, body: source.slice(m[0].length) };
}
