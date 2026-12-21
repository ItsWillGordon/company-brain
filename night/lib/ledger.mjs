#!/usr/bin/env node
// The run ledger: one JSON line per job per night, and a usage summary built from it.
//
//   node night/lib/ledger.mjs line key=value [key=value ...]   print one ledger line
//   node night/lib/ledger.mjs usage <ledger-dir> <YYYY-MM-DD> <budget>   print the usage summary

import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { isMain } from '../../scripts/lib/is-main.mjs';

const FIELDS = ['run_id', 'job', 'date', 'start', 'end', 'model', 'max_turns', 'branch', 'pr_url', 'status', 'error'];
const MAX_ERROR = 200;

// Builds one ledger line. JSON.stringify does the escaping, so an error
// message with quotes or newlines in it can't break the file.
export function ledgerLine(fields) {
  const row = {};
  for (const key of FIELDS) {
    let value = fields[key];
    if (value === undefined || value === '' || value === '-') value = null;
    if (key === 'max_turns') value = value === null ? 0 : Number(value);
    // The note is written by the runner, never copied from what a model said.
    // It is still cut to one short line of plain characters.
    if (key === 'error' && typeof value === 'string') {
      value = value.replace(/[^\x20-\x7e]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, MAX_ERROR);
    }
    row[key] = value;
  }
  if (!Number.isFinite(row.max_turns)) row.max_turns = 0;
  return JSON.stringify(row);
}

export function readLedger(text) {
  const rows = [];
  for (const line of String(text).split(/\r?\n/)) {
    if (line.trim() === '') continue;
    try {
      const row = JSON.parse(line);
      if (row && typeof row === 'object') rows.push(row);
    } catch {
      // A damaged line is skipped. The rest of the ledger still counts.
    }
  }
  return rows;
}

// Turns per night for the seven days ending on `today`, against the nightly
// budget. Only jobs that started count: a skipped job used nothing.
export function usageSummary(rows, today, budget) {
  const end = Date.parse(`${today}T00:00:00Z`);
  const nights = new Map();
  for (const row of rows) {
    if (typeof row.date !== 'string' || typeof row.status !== 'string' || row.status.startsWith('skip')) continue;
    const day = Date.parse(`${row.date}T00:00:00Z`);
    if (Number.isNaN(day) || day > end || end - day >= 7 * 86400000) continue;
    const night = nights.get(row.date) ?? { date: row.date, turns: 0, runs: 0, by_model: {} };
    const turns = Number.isFinite(row.max_turns) ? row.max_turns : 0;
    const model = typeof row.model === 'string' ? row.model : 'unknown';
    night.turns += turns;
    night.runs += 1;
    night.by_model[model] = (night.by_model[model] ?? 0) + turns;
    nights.set(row.date, night);
  }
  const nightly = [...nights.values()].sort((a, b) => (a.date < b.date ? -1 : 1));
  const rolling = { turns: 0, by_model: {} };
  for (const night of nightly) {
    rolling.turns += night.turns;
    for (const [model, turns] of Object.entries(night.by_model)) {
      rolling.by_model[model] = (rolling.by_model[model] ?? 0) + turns;
    }
  }
  return { nightly, rolling7: rolling, budget, as_of: today };
}

function main(argv) {
  if (argv[0] === 'line') {
    const fields = {};
    for (const pair of argv.slice(1)) {
      const at = pair.indexOf('=');
      if (at < 1) {
        console.error(`ledger: expected key=value, got "${pair}"`);
        return 2;
      }
      fields[pair.slice(0, at)] = pair.slice(at + 1);
    }
    console.log(ledgerLine(fields));
    return 0;
  }
  if (argv[0] === 'usage' && argv.length === 4) {
    const [, dir, today, budget] = argv;
    let text = '';
    if (existsSync(dir)) {
      for (const file of readdirSync(dir).sort()) {
        if (/^runs-\d{4}-\d{2}\.jsonl$/.test(file)) text += readFileSync(join(dir, file), 'utf8') + '\n';
      }
    }
    console.log(JSON.stringify(usageSummary(readLedger(text), today, Number(budget)), null, 2));
    return 0;
  }
  console.error('usage: ledger.mjs line key=value ... | ledger.mjs usage <ledger-dir> <YYYY-MM-DD> <budget>');
  return 2;
}

if (isMain(import.meta.url)) {
  process.exitCode = main(process.argv.slice(2));
}
