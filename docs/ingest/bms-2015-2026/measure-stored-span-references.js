'use strict';

// Offline transformation of the exact Claude CLI messages persisted for a run.
// --run performs paged SELECTs. Neither path starts a worker or a provider.
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { resolveRunRows } = require('../../../lib/product/run-rows');
const { withExactSpanReferences } = require('../../../lib/product/span-text-references');
const { decode } = require('./compare-span-encodings');

function sha256(text) {
  return createHash('sha256').update(text, 'utf8').digest('hex');
}

function measureCall(row) {
  const { model_call_id: id, call_kind: kind, request } = row;
  assert.ok(id && kind && typeof request?.system === 'string', 'missing recorded CLI request');
  assert.equal(request.messages?.length, 1, id + ': unexpected message count');
  const [{ role, content }] = request.messages;
  assert.ok(role === 'user' && typeof content === 'string', id + ': unexpected message format');
  const message = JSON.parse(content);
  assert.equal(message.call_kind, kind, id + ': inconsistent stage');
  const packed = kind === 'EXTRACTION' ? withExactSpanReferences(message) : message;
  const changed = packed !== message;
  const encodedText = changed ? JSON.stringify(packed) : content;
  // For changed calls, decode from only the serialized candidate. The original
  // is an assertion oracle, never an input to the decoder.
  const restored = changed ? JSON.stringify(decode(JSON.parse(encodedText))) : encodedText;
  assert.ok(restored === content, id + ': round trip changed recorded UTF-8 input');
  const baseline = Buffer.byteLength(request.system) + Buffer.byteLength(content);
  const encoded = Buffer.byteLength(request.system) + Buffer.byteLength(encodedText);
  assert.ok(changed ? encoded < baseline : encoded === baseline, id + ': unprofitable input');
  const pointers = changed ? Object.values(packed.source_closure).flat()
    .filter(span => span && typeof span === 'object' && Object.hasOwn(span, 'same_text_as')).length : 0;
  return { id, kind, baseline, encoded, changed, pointers,
    fingerprint: [id, sha256(request.system), sha256(content)].join(':') };
}

function summarize(rows) {
  const sum = key => rows.reduce((total, row) => total + Number(row[key]), 0);
  const baseline = sum('baseline'), encoded = sum('encoded');
  return {
    calls: rows.length, changed_calls: sum('changed'), references: sum('pointers'),
    original_utf8_bytes: baseline, encoded_utf8_bytes: encoded, saved_utf8_bytes: baseline - encoded,
    savings_percent: baseline ? Number(((baseline - encoded) * 100 / baseline).toFixed(3)) : null,
    verified_round_trips: rows.length, original_sha256: sha256(rows.map(row => row.fingerprint).join('\n')),
  };
}

async function main() {
  const [mode, value, expectedDigest, ...rest] = process.argv.slice(2);
  if (!['--run', '--snapshot'].includes(mode) || !value || rest.length ||
      (expectedDigest && !/^[0-9a-f]{64}$/.test(expectedDigest))) {
    throw new Error('usage: node measure-stored-span-references.js (--run id | --snapshot file) [expected_sha256]');
  }
  const [run] = await resolveRunRows({
    runIds: mode === '--run' ? [value] : [], snapshotFiles: mode === '--snapshot' ? [value] : [],
    tables: { product_model_calls: {columns: 'model_call_id,call_kind,request,resumed_from_model_call_id', pageSize: 12} },
  });
  const rows = run.tables.product_model_calls.map(measureCall)
    .sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
  assert.ok(rows.length && rows.length === new Set(rows.map(row => row.id)).size, 'empty run or repeated call ID');
  const overall = summarize(rows);
  if (expectedDigest) assert.equal(overall.original_sha256, expectedDigest, 'historical request set changed');
  const stages = Object.fromEntries([...new Set(rows.map(row => row.kind))].sort()
    .map(kind => [kind, summarize(rows.filter(row => row.kind === kind))]));
  // Older snapshots omit the resume marker. They can verify logical requests
  // but cannot distinguish reused answers from actual provider traffic.
  const stored = run.tables.product_model_calls;
  const sentIds = new Set(stored.filter(row => !row.resumed_from_model_call_id).map(row => row.model_call_id));
  const provider = stored.every(row => Object.hasOwn(row, 'resumed_from_model_call_id'))
    ? summarize(rows.filter(row => sentIds.has(row.id))) : null;
  console.log(JSON.stringify({run_id: run.run_id, overall, stages, provider}, null, 2));
}

if (require.main === module) main().catch(error => { console.error(error.message); process.exitCode = 1; });
