// The link to the dashboard repo: how requests are signed, and what is sent.

import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { ledgerLine } from '../night/lib/ledger.mjs';
import { canonicalString, sign } from '../scripts/lib/sign.mjs';
import { buildPayloads, buildRequest, checkUrl } from '../scripts/publish-to-dashboard.mjs';
import { repoRoot } from './helpers.mjs';

const script = join(repoRoot, 'scripts', 'publish-to-dashboard.mjs');

// The same worked example is in the dashboard repo's tests (test/hmac.test.ts).
// If either side changes how it signs, one of the two tests fails.
const VECTOR = {
  secret: 'shared-test-vector-secret-0001',
  method: 'POST',
  path: '/api/ingest',
  timestamp: '1800000000000',
  nonce: 'vector-nonce-0001',
  body: '{"kind":"prune"}',
  canonical: 'POST\n/api/ingest\n1800000000000\nvector-nonce-0001\na50a2e3af097c6e27d01312a6bf21af7cb6da619d452c413e32926e0e229a175',
  signature: '81e3e5632190fad8955411e2988cf973769b6be3f9ababd25d64b65d825a7ff9',
};

test('the signature matches the worked example shared with the dashboard', () => {
  const v = VECTOR;
  assert.equal(sign(v.secret, v.method, v.path, v.timestamp, v.nonce, v.body), v.signature);
  assert.equal(canonicalString('post', v.path, v.timestamp, v.nonce, v.body), v.canonical);
  assert.notEqual(sign(v.secret, 'GET', v.path, v.timestamp, v.nonce, v.body), v.signature, 'the method is signed');
  assert.notEqual(sign(v.secret, v.method, '/api/actions', v.timestamp, v.nonce, v.body), v.signature, 'the path is signed');
  assert.notEqual(sign(v.secret, v.method, v.path, v.timestamp, v.nonce, v.body + ' '), v.signature, 'the body is signed');
});

test('only https addresses are accepted, or this machine for local testing', () => {
  assert.equal(checkUrl('https://www.example.com/app/'), 'https://www.example.com/app');
  assert.equal(checkUrl('http://127.0.0.1:3000/app'), 'http://127.0.0.1:3000/app');
  for (const bad of ['', 'http://www.example.com/app', 'ftp://x', 'https://user:pw@example.com/app', 'https://example.com/app?x=1', 'not a url']) {
    assert.equal(checkUrl(bad), null, bad);
  }
});

const rows = [
  JSON.parse(ledgerLine({ run_id: 'n1', job: 'old', date: '2026-12-20', start: '2026-12-20T08:00:00Z', status: 'success', max_turns: 10 })),
  JSON.parse(ledgerLine({ run_id: 'n2', job: 'broken-links', date: '2026-12-21', start: '2026-12-21T08:00:00Z', status: 'success', max_turns: 10 })),
  JSON.parse(ledgerLine({ run_id: 'n2', job: 'weekly-digest', date: '2026-12-21', start: '2026-12-21T08:02:00Z', status: 'no-changes', max_turns: 15 })),
];

test('one night is sent: the graph, then the latest night from the ledger', () => {
  const payloads = buildPayloads({ nodes: [], edges: [] }, rows);
  assert.deepEqual(payloads.map((p) => (p.kind === 'run.finish' ? p.run.job : p.kind)), ['graph.update', 'broken-links', 'weekly-digest']);
  const request = buildRequest('https://www.example.com/app', VECTOR.secret, { kind: 'prune' }, VECTOR.timestamp, VECTOR.nonce);
  assert.equal(request.url, 'https://www.example.com/app/api/ingest');
  assert.equal(request.headers['X-Runner-Signature'], VECTOR.signature);
});

test('with no address configured nothing is sent, and there is no default', () => {
  const run = spawnSync('node', [script, '--dry-run'], { encoding: 'utf8', env: { PATH: process.env.PATH } });
  assert.equal(run.status, 2);
  assert.match(run.stderr, /There is no default/);
});

test('a dry run prints the signed requests and never prints the secret', () => {
  const run = spawnSync('node', [script, '--dry-run'], {
    encoding: 'utf8',
    env: { PATH: process.env.PATH, DASHBOARD_URL: 'https://dashboard.example.com/app', DASHBOARD_INGEST_SECRET: VECTOR.secret },
  });
  assert.equal(run.status, 0, run.stderr);
  assert.match(run.stdout, /would send {2}POST https:\/\/dashboard\.example\.com\/app\/api\/ingest {2}graph\.update/);
  assert.match(run.stdout, /X-Runner-Signature: [0-9a-f]{64}/);
  assert.match(run.stdout, /nothing sent/);
  assert.ok(!run.stdout.includes(VECTOR.secret));
});

test('a send arrives signed the way the dashboard checks it', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'brain-publish-'));
  const received = [];
  const server = createServer((req, res) => {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      received.push({ method: req.method, url: req.url, headers: req.headers, body });
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end('{"ok":true}');
    });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    const ledger = join(dir, 'runs.jsonl');
    writeFileSync(ledger, rows.map((r) => JSON.stringify(r)).join('\n') + '\n');
    const child = spawn('node', [script, '--ledger', ledger], {
      env: { PATH: process.env.PATH, DASHBOARD_URL: `http://127.0.0.1:${server.address().port}/app`, DASHBOARD_INGEST_SECRET: VECTOR.secret },
    });
    const code = await new Promise((resolve) => child.on('close', resolve));
    assert.equal(code, 0);
    assert.equal(received.length, 3);
    for (const r of received) {
      assert.equal(r.url, '/app/api/ingest');
      const expected = sign(VECTOR.secret, r.method, '/api/ingest', r.headers['x-runner-timestamp'], r.headers['x-runner-nonce'], r.body);
      assert.equal(r.headers['x-runner-signature'], expected);
    }
    assert.equal(JSON.parse(received[0].body).kind, 'graph.update');
    assert.ok(JSON.parse(received[0].body).graph.nodes.length >= 40);
  } finally {
    server.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
