const test = require('node:test');
const assert = require('node:assert/strict');

const {
  TRANSPORT_SCHEMA,
  decodePhase1CReviewTransport,
  encodePhase1CReviewTransport
} = require('../lib/storylines/phase1c-review-transport');

function item(candidateId, text) {
  return { candidate_id: candidateId, proposal: { concept_id: 'meeting.occurrence',
    evidence: { quotation: text } }, current_value: { text }, machine_source_audit: {
    evidence_state: 'SUPPORTED', raw_issue_codes: [] } };
}

function workspace() {
  const first = item('candidate:first', 'The Board met.');
  const second = item('candidate:second', 'Management attended.');
  const queueOnly = item('candidate:queue-only', 'A separate item.');
  return {
    analysis_snapshot_id: 'analysis-snapshot:process', review_comments: [],
    review_queue: [first, queueOnly, second], workspace_mode: 'process_draft',
    draft_items: [first, second], unverified_draft_items: [],
    proposed_trust_envelope: { excluded_items: [{ candidate_id: 'candidate:excluded' }] },
    publication_summary: { excluded_items: [{ candidate_id: 'candidate:first' }] }
  };
}

test('process transport deduplicates only exact queue records and restores the full workspace', () => {
  const input = workspace();
  const before = structuredClone(input);
  const encoded = encodePhase1CReviewTransport(input);
  assert.equal(encoded.schema, TRANSPORT_SCHEMA);
  assert.deepEqual(encoded.workspace.review_queue.items.map(row => row.kind),
    ['DRAFT_ITEM_REFERENCE', 'INLINE_ITEM', 'DRAFT_ITEM_REFERENCE']);
  assert.deepEqual(decodePhase1CReviewTransport(encoded), input);
  assert.deepEqual(input, before);
  assert.ok(Buffer.byteLength(JSON.stringify(encoded)) < Buffer.byteLength(JSON.stringify(input)));
});

test('a queue item with the same candidate but different content stays inline', () => {
  const input = workspace();
  input.review_queue[0] = { ...input.review_queue[0], current_value: { text: 'Changed.' } };
  const encoded = encodePhase1CReviewTransport(input);
  assert.equal(encoded.workspace.review_queue.items[0].kind, 'INLINE_ITEM');
  assert.deepEqual(decodePhase1CReviewTransport(encoded), input);
});

test('legacy transport is unchanged and malformed or unknown process transport fails closed', () => {
  const legacy = { schema: 'unrelated-legacy-record/1.0.0', workspace_mode: 'legacy_review',
    review_queue: [{ candidate_id: 'candidate:bid' }] };
  assert.equal(encodePhase1CReviewTransport(legacy), legacy);
  assert.equal(decodePhase1CReviewTransport(legacy), legacy);
  assert.throws(() => decodePhase1CReviewTransport(workspace()), /SCHEMA_REQUIRED/);
  assert.throws(() => decodePhase1CReviewTransport({ schema: 'storylines-phase1c-review-transport/2.0.0',
    workspace: {} }), /SCHEMA_INVALID/);
  const encoded = encodePhase1CReviewTransport(workspace());
  encoded.workspace.review_queue.items[0].draft_item_index = 1;
  assert.throws(() => decodePhase1CReviewTransport(encoded), /REFERENCE_INVALID/);
  const extra = encodePhase1CReviewTransport(workspace());
  extra.unexpected = true;
  assert.throws(() => decodePhase1CReviewTransport(extra), /PAYLOAD_INVALID/);
  const duplicate = encodePhase1CReviewTransport(workspace());
  duplicate.workspace.review_queue.items.push(duplicate.workspace.review_queue.items[0]);
  assert.throws(() => decodePhase1CReviewTransport(duplicate), /REFERENCE_INVALID/);
});
