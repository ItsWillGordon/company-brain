#!/usr/bin/env node
// Sends the knowledge graph and the latest night's results to the dashboard
// (the company-brain-dashboard repo), as signed requests to its /api/ingest.
//
//   node scripts/publish-to-dashboard.mjs --dry-run     print what would be sent, send nothing
//   node scripts/publish-to-dashboard.mjs               send
//   options: --graph <file>    default derived/graph.json
//            --ledger <file>   default: the newest night/ledger/runs-*.jsonl
//
// Settings (environment). There is no default address.
//   DASHBOARD_URL             where the app is mounted, e.g. https://www.example.com/app
//   DASHBOARD_INGEST_SECRET   the secret shared with the dashboard
//
// The secret is never printed. A dry run needs no network and no real secret.

import { randomUUID } from 'node:crypto';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readLedger } from '../night/lib/ledger.mjs';
import { isMain } from './lib/is-main.mjs';
import { signedHeaders } from './lib/sign.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const ROUTE = '/api/ingest';

// Only https, or plain http to this machine for local testing.
export function checkUrl(value) {
  let url;
  try {
    url = new URL(value);
  } catch {
    return null;
  }
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && local)) return null;
  if (url.search || url.hash || url.username || url.password) return null;
  return url.toString().replace(/\/+$/, '');
}

// The payloads for one night: the graph, then one line per job of the most
// recent night in the ledger.
export function buildPayloads(graph, ledgerRows) {
  const payloads = [{ kind: 'graph.update', graph }];
  const dates = ledgerRows.map((r) => r.date).filter((d) => typeof d === 'string').sort();
  const latest = dates[dates.length - 1];
  for (const row of ledgerRows.filter((r) => r.date === latest && r.job && r.run_id && r.start)) {
    payloads.push({
      kind: 'run.finish',
      run: {
        run_id: row.run_id,
        job: row.job,
        date: row.date,
        start: row.start,
        end: row.end ?? null,
        model: row.model ?? null,
        max_turns: Number.isInteger(row.max_turns) ? row.max_turns : 0,
        branch: row.branch ?? null,
        pr_url: row.pr_url ?? null,
        status: row.status,
        error: row.error ?? null,
      },
    });
  }
  return payloads;
}

export function buildRequest(base, secret, payload, timestamp = String(Date.now()), nonce = randomUUID()) {
  const body = JSON.stringify(payload);
  return {
    url: `${base}${ROUTE}`,
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...signedHeaders(secret, 'POST', ROUTE, body, timestamp, nonce) },
    body,
  };
}

function newestLedger() {
  const dir = join(root, 'night', 'ledger');
  if (!existsSync(dir)) return null;
  const files = readdirSync(dir).filter((f) => /^runs-\d{4}-\d{2}\.jsonl$/.test(f)).sort();
  return files.length ? join(dir, files[files.length - 1]) : null;
}

async function main(argv) {
  const opt = { graph: join(root, 'derived', 'graph.json'), ledger: null, dryRun: false };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--dry-run') opt.dryRun = true;
    else if ((argv[i] === '--graph' || argv[i] === '--ledger') && argv[i + 1]) opt[argv[i].slice(2)] = argv[++i];
    else {
      console.error(`publish: unknown option ${argv[i]}`);
      return 2;
    }
  }
  const base = checkUrl(process.env.DASHBOARD_URL ?? '');
  const secret = process.env.DASHBOARD_INGEST_SECRET ?? '';
  if (!base) {
    console.error('publish: set DASHBOARD_URL to the https address the dashboard is mounted at. There is no default.');
    return 2;
  }
  if (secret.length < 16) {
    console.error('publish: set DASHBOARD_INGEST_SECRET (16 characters or more).');
    return 2;
  }

  const graph = JSON.parse(readFileSync(opt.graph, 'utf8'));
  const ledgerFile = opt.ledger ?? newestLedger();
  const rows = ledgerFile && existsSync(ledgerFile) ? readLedger(readFileSync(ledgerFile, 'utf8')) : [];
  const payloads = buildPayloads(graph, rows);

  let failed = 0;
  for (const payload of payloads) {
    const request = buildRequest(base, secret, payload);
    const label = payload.kind === 'run.finish' ? `run.finish ${payload.run.job}` : payload.kind;
    if (opt.dryRun) {
      console.log(`would send  ${request.method} ${request.url}  ${label}  ${Buffer.byteLength(request.body)} bytes`);
      for (const [name, value] of Object.entries(request.headers)) {
        if (name.startsWith('X-Runner-')) console.log(`    ${name}: ${value}`);
      }
      continue;
    }
    try {
      const res = await fetch(request.url, {
        method: request.method,
        headers: request.headers,
        body: request.body,
        redirect: 'error',
        signal: AbortSignal.timeout(15_000),
      });
      console.log(`${res.status}  ${label}`);
      if (!res.ok) failed++;
    } catch (err) {
      failed++;
      console.log(`failed  ${label}  ${err instanceof Error ? err.name : 'error'}`);
    }
  }
  if (opt.dryRun) console.log(`dry run: ${payloads.length} request(s) built, nothing sent`);
  return failed === 0 ? 0 : 1;
}

if (isMain(import.meta.url)) {
  process.exitCode = await main(process.argv.slice(2));
}
