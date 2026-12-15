#!/usr/bin/env node
// Print the extraction run ledger: per-deal batch progress, events stored,
// guard pass rate, ETA, plus the quarantine queue. Reads .extract-runs/ only
// (no DB, no LLM) so it is safe to run while an extraction is in flight.
// Usage: node scripts/extract-status.js [--dir <ledger-dir>] [--json]

const { createRunLedger, DEFAULT_DIR } = require('../lib/extract/ledger');
const { EXTRACTOR_VERSION } = require('../lib/extract/constants');

function parseArgs(argv) {
  const args = { dir: DEFAULT_DIR, json: false };
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--dir') args.dir = argv[++i];
    else if (argv[i] === '--json') args.json = true;
  }
  return args;
}

function fmtEta(s) {
  if (s == null) return '';
  if (s <= 0) return '-';
  if (s < 90) return `${s}s`;
  return `${Math.round(s / 60)}m`;
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  const ledger = createRunLedger({ dir: args.dir, extractorVersion: EXTRACTOR_VERSION });
  const { deals = {}, updated_at: updatedAt } = ledger.readLedger();
  const queue = ledger.readQueue();

  if (args.json) {
    console.log(JSON.stringify({ updated_at: updatedAt, deals, retry_queue: queue }, null, 2));
    return;
  }

  const names = Object.keys(deals);
  if (names.length === 0) {
    console.log(`No ledger at ${args.dir}/ledger.json — no extraction has run with checkpointing yet.`);
    return;
  }

  console.log(`Extraction ledger (${args.dir}/, last update ${updatedAt || 'n/a'})\n`);
  const rows = names.map((name) => {
    const d = deals[name];
    return {
      deal: name,
      status: d.status || '?',
      batches: `${d.batches_done ?? 0}/${d.batches_total ?? '?'}${d.batches_quarantined ? ` (+${d.batches_quarantined} quarantined)` : ''}`,
      events: d.events_stored ?? 0,
      dupes: d.events_duplicate ?? 0,
      guard_pass: d.guard_pass_rate != null ? `${Math.round(d.guard_pass_rate * 100)}%` : '',
      eta: d.status === 'running' ? fmtEta(d.eta_s) : '-',
      updated: d.updated_at ? d.updated_at.replace(/\.\d+Z$/, 'Z') : '',
    };
  });
  console.table(rows);

  const totals = names.reduce((t, n) => {
    const d = deals[n];
    t.events += d.events_stored || 0;
    t.verified += d.verified || 0;
    t.unverified += d.unverified || 0;
    return t;
  }, { events: 0, verified: 0, unverified: 0 });
  const rate = totals.events ? Math.round((totals.verified / totals.events) * 100) : 0;
  console.log(`Totals: ${totals.events} events, ${totals.verified} verified / ${totals.unverified} unverified (${rate}% guard pass)`);

  if (queue.length) {
    console.log(`\nRetry queue (${queue.length} quarantined batch${queue.length === 1 ? '' : 'es'}):`);
    for (const q of queue.slice(-20)) {
      console.log(`  [${q.at}] ${q.deal} ${q.kind} batch @${q.batch_start} (${q.batch_paras} paras): ${q.error || ''}`);
    }
    console.log('Re-run the extraction command to retry quarantined batches (done batches are skipped).');
  } else {
    console.log('\nRetry queue: empty');
  }
}

main();
