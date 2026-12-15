// Checkpoint/resume + quarantine tests for the WP3 extractor (no live LLM,
// no live DB — fake in-memory supabase client + fixtured backend).

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { extractFilingVersion } = require('../lib/extract/extractor');
const { createRunLedger, batchKey } = require('../lib/extract/ledger');
const { EXTRACTOR_VERSION } = require('../lib/extract/constants');

const FV_ID = 'fv-test-0001';

// --- fixture text: 2 paragraphs sized so planBatches makes 2 batches -------

function makeCorpus() {
  const paras = [];
  let text = '';
  for (let i = 0; i < 2; i += 1) {
    const body = `Acme Corp discussed batch ${i} with Zenith Inc. ${'filler text '.repeat(330)}`.trim();
    paras.push({ para_index: i, char_start: text.length, char_end: text.length + body.length, classification: 'event_paragraph' });
    text += body;
  }
  return { text, paras };
}

// --- fake supabase client ---------------------------------------------------

function makeState() {
  const { text, paras } = makeCorpus();
  return {
    text,
    paras,
    events: [],
    event_actors: [],
    ingest_log: [],
    actors: [],
    seq: 0,
    eventsUpsertError: null, // in-band {message} returned once when set
  };
}

function makeFakeClient(state) {
  const conflictKey = (r) => `${r.filing_version_id}|${r.char_start}|${r.char_end}|${r.event_type}`;
  return {
    storage: {
      from: () => ({
        download: async () => ({
          data: { arrayBuffer: async () => new TextEncoder().encode(state.text).buffer },
          error: null,
        }),
      }),
    },
    from(table) {
      switch (table) {
        case 'filing_versions':
          return { select: () => ({ eq: () => ({ single: async () => ({
            data: { id: FV_ID, normalized_text_url: 'storage://filings/normalized/t.txt', section_map: { background: { found: true } } },
            error: null,
          }) }) }) };
        case 'section_paragraphs':
          return { select: () => ({ eq: () => ({ eq: () => ({ order: async () => ({ data: state.paras, error: null }) }) }) }) };
        case 'actors':
          return {
            select: () => ({ or: async () => ({ data: state.actors, error: null }) }),
            insert: (row) => ({ select: () => ({ single: async () => {
              const created = { id: `actor-${(state.seq += 1)}`, ...row };
              state.actors.push(created);
              return { data: created, error: null };
            } }) }),
          };
        case 'actor_aliases':
          return {
            select: () => ({ in: async () => ({ data: [], error: null }) }),
            upsert: async () => ({ error: null }),
            insert: async () => ({ error: null }),
          };
        case 'events':
          return { upsert: (rows) => ({ select: async () => {
            if (state.eventsUpsertError) {
              const error = state.eventsUpsertError;
              state.eventsUpsertError = null;
              return { data: null, error };
            }
            const existing = new Set(state.events.map(conflictKey));
            const fresh = [];
            for (const r of rows) {
              if (existing.has(conflictKey(r))) continue;
              existing.add(conflictKey(r));
              const stored = { id: `evt-${(state.seq += 1)}`, ...r };
              state.events.push(stored);
              fresh.push({ id: stored.id, char_start: r.char_start, char_end: r.char_end, event_type: r.event_type });
            }
            return { data: fresh, error: null };
          } }) };
        case 'event_actors':
          return { insert: async (rows) => { state.event_actors.push(...rows); return { error: null }; } };
        case 'ingest_log':
          return { insert: async (row) => { state.ingest_log.push(row); return { error: null }; } };
        default:
          return { insert: async () => ({ error: null }) };
      }
    },
  };
}

function makeFakeBackend(callLog) {
  return {
    name: 'fake',
    model: 'fake-model',
    complete: async ({ prompt }) => {
      callLog.push(prompt.length);
      const m = /Acme Corp discussed batch \d+ with Zenith Inc\./.exec(prompt);
      return JSON.stringify({ events: [{
        paragraph_index: 0,
        event_type: 'negotiation_meeting',
        verbatim_span: m[0],
        narrative_summary: 'Fixture meeting.',
        confidence: 0.9,
        actors: [{ name: 'Acme Corp', role: 'target' }],
      }] });
    },
  };
}

function throwingBackend() {
  return { name: 'fake', model: 'fake-model', complete: async () => { throw new Error('should not be called on resume'); } };
}

const ctx = { dealId: 'deal-test', formType: 'DEFM14A', filingDate: '2026-01-01', targetName: 'Acme Corp', acquirerName: 'Zenith Inc' };

function tmpLedger() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ds-ledger-'));
  return createRunLedger({ dir, extractorVersion: EXTRACTOR_VERSION });
}

// --- ledger unit behavior ----------------------------------------------------

test('ledger: batchKey is stable and offset-derived', () => {
  const batch = [{ char_start: 100, char_end: 900 }, { char_start: 901, char_end: 2000 }];
  assert.equal(batchKey(batch), '100-2000-2');
  assert.equal(batchKey(batch), batchKey(batch.map((p) => ({ ...p }))));
});

test('ledger: markBatchDone persists across instances; version bump invalidates', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ds-ledger-'));
  const a = createRunLedger({ dir, extractorVersion: 'v1' });
  a.markBatchDone('fv1', '0-100-1', { events: 3 });
  assert.equal(a.isBatchDone('fv1', '0-100-1'), true);

  const b = createRunLedger({ dir, extractorVersion: 'v1' });
  assert.equal(b.isBatchDone('fv1', '0-100-1'), true);
  assert.equal(b.isBatchDone('fv1', '101-200-1'), false);

  const c = createRunLedger({ dir, extractorVersion: 'v2' }); // prompt changed
  assert.equal(c.isBatchDone('fv1', '0-100-1'), false);
});

test('ledger: quarantine appends to the retry queue; updateDeal merges', () => {
  const l = tmpLedger();
  l.quarantine({ kind: 'db_error', deal: 'X', batch_key: '0-9-1' });
  l.quarantine({ kind: 'llm_error', deal: 'X', batch_key: '10-19-1' });
  const q = l.readQueue();
  assert.equal(q.length, 2);
  assert.equal(q[1].kind, 'llm_error');

  l.updateDeal('X', { batches_total: 5, batches_done: 1 });
  l.updateDeal('X', { batches_done: 2 });
  const d = l.readLedger().deals.X;
  assert.equal(d.batches_total, 5);
  assert.equal(d.batches_done, 2);
});

// --- extractor resume behavior -----------------------------------------------

test('resume: completed batches are checkpointed and skipped on re-run', async () => {
  const state = makeState();
  const client = makeFakeClient(state);
  const ledger = tmpLedger();
  const calls = [];

  const first = await extractFilingVersion({ client, backend: makeFakeBackend(calls), filingVersionId: FV_ID, ctx, ledger });
  assert.equal(first.batches, 2);
  assert.equal(first.llm_calls, 2);
  assert.equal(first.events_stored, 2);
  assert.equal(first.verified, 2);
  assert.equal(state.event_actors.length, 2);

  // Re-run with the same ledger dir: no LLM calls, no new rows — pure resume.
  const ledger2 = createRunLedger({ dir: ledger.dir, extractorVersion: EXTRACTOR_VERSION });
  const second = await extractFilingVersion({ client, backend: throwingBackend(), filingVersionId: FV_ID, ctx, ledger: ledger2 });
  assert.equal(second.batches_skipped, 2);
  assert.equal(second.llm_calls, 0);
  assert.equal(second.events_stored, 0);
  assert.equal(state.events.length, 2); // untouched

  const entry = ledger2.readLedger().deals['Acme Corp'];
  assert.equal(entry.batches_done, 2);
  assert.equal(entry.status, 'done');
});

test('replay without a ledger is idempotent via the events unique constraint', async () => {
  const state = makeState();
  const client = makeFakeClient(state);
  const calls = [];
  await extractFilingVersion({ client, backend: makeFakeBackend(calls), filingVersionId: FV_ID, ctx });
  const rerun = await extractFilingVersion({ client, backend: makeFakeBackend(calls), filingVersionId: FV_ID, ctx });
  assert.equal(rerun.events_stored, 0);
  assert.equal(rerun.events_duplicate, 2);
  assert.equal(state.events.length, 2);
  assert.equal(state.event_actors.length, 2); // child rows written once
});

test('quarantine: permanent DB error isolates the batch, run survives, re-run retries it', async () => {
  const state = makeState();
  const client = makeFakeClient(state);
  const ledger = tmpLedger();
  const calls = [];

  state.eventsUpsertError = { message: 'insert or update on table "events" violates foreign key constraint' };
  const first = await extractFilingVersion({ client, backend: makeFakeBackend(calls), filingVersionId: FV_ID, ctx, ledger });
  assert.equal(first.batches_quarantined, 1);
  assert.equal(first.events_stored, 1); // the other batch landed
  assert.equal(ledger.readQueue().length, 1);
  assert.equal(ledger.readQueue()[0].kind, 'db_error');
  assert.ok(state.ingest_log.some((r) => r.status === 'batch_quarantined'));

  // Re-run: done batch skipped, quarantined batch retried and now lands.
  const ledger2 = createRunLedger({ dir: ledger.dir, extractorVersion: EXTRACTOR_VERSION });
  const callsAfter = calls.length;
  const second = await extractFilingVersion({ client, backend: makeFakeBackend(calls), filingVersionId: FV_ID, ctx, ledger: ledger2 });
  assert.equal(second.batches_skipped, 1);
  assert.equal(calls.length, callsAfter + 1); // only the failed batch re-ran
  assert.equal(second.events_stored, 1);
  assert.equal(state.events.length, 2);
});

test('quarantine: LLM failure is quarantined without killing the run', async () => {
  const state = makeState();
  const client = makeFakeClient(state);
  const ledger = tmpLedger();
  let n = 0;
  const flaky = {
    name: 'fake', model: 'fake-model',
    complete: async ({ prompt }) => {
      n += 1;
      if (/discussed batch 0/.test(prompt)) throw new Error('Anthropic API 400: bad request'); // permanent
      const m = /Acme Corp discussed batch \d+ with Zenith Inc\./.exec(prompt);
      return JSON.stringify({ events: [{ paragraph_index: 0, event_type: 'negotiation_meeting', verbatim_span: m[0], confidence: 0.9, actors: [{ name: 'Acme Corp', role: 'target' }] }] });
    },
  };
  const stats = await extractFilingVersion({ client, backend: flaky, filingVersionId: FV_ID, ctx, ledger });
  assert.equal(stats.batches_quarantined, 1);
  assert.equal(stats.events_stored, 1);
  assert.equal(ledger.readQueue()[0].kind, 'llm_error');
});
