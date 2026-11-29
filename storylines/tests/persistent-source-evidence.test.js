'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { VERSION, verifiedPersistentSourceUnits, persistentSourceContext } = require('../lib/storylines/persistent-source-evidence');
const { PROPOSAL_ORIGIN_PROCESS_PROFILE: profile } = require('../lib/storylines/phase2-proposal-origin-profile');

function fixture() {
  const texts = ['A is the chief executive of Target.', 'An unrelated passage.', 'A requested improved terms.'];
  const bytes = Buffer.from(texts.join('\n')); let offset = 0;
  const sourceUnits = texts.map((text, i) => {
    const start = offset; offset += Buffer.byteLength(text) + 1;
    return { source_unit_id: `unit:${i}`, document_id: 'document:one', start_byte: start,
      end_byte: offset - 1, text, text_sha256: createHash('sha256').update(text).digest('hex') };
  });
  const { text, ...descriptor } = sourceUnits[0];
  return { profile, input: { transaction_id: 'transaction:one', admission_set_id: 'admission:one',
    extraction_prompt_version: '1.3.0', ordered_section: { document_id: 'document:one', start_byte: 0,
      end_byte: bytes.length, source_unit_ids: sourceUnits.map(u => u.source_unit_id) },
    persistent_source_evidence: { version: VERSION, sources: [{ ...descriptor,
      transaction_id: 'transaction:one', admission_set_id: 'admission:one' }] } },
    admission: { sourceUnits, documentBytes: new Map([['document:one', bytes]]) },
    currentSourceUnitId: 'unit:2', verifyQuotation: (unit, quotation) => ({ ...unit, quotation,
      evidence_span_id: `evidence:${unit.source_unit_id}`, verification_state: 'EXACT_UNIQUE_MATCH' }) };
}
test('delivers complete earlier source without candidate ranking or inferred roles; excludes current/future selected units', () => {
  const args = fixture(); const original = structuredClone(args.input);
  assert.equal(verifiedPersistentSourceUnits(args).length, 1);
  assert.equal(persistentSourceContext(args).sources[0].evidence.quotation, args.admission.sourceUnits[0].text);
  assert.equal(persistentSourceContext({ ...args, currentSourceUnitId: 'unit:0' }), undefined);
  assert.deepEqual(args.input, original);
});
test('refuses changed canonical bytes, descriptors, foreign/outside Background and duplicate/reordered selection', () => {
  for (const mutate of [a => { a.admission.documentBytes.set('document:one', Buffer.from('changed')); },
    a => { a.input.persistent_source_evidence.sources[0].text_sha256 = '0'.repeat(64); },
    a => { a.input.persistent_source_evidence.sources[0].transaction_id = 'foreign'; },
    a => { a.input.ordered_section.source_unit_ids.shift(); },
    a => { a.input.persistent_source_evidence.sources.push(a.input.persistent_source_evidence.sources[0]); },
    a => { a.input.persistent_source_evidence.sources[0].role = 'Buyer'; },
    a => { a.input.ordered_section.start_byte = 1; }]) {
    const args = fixture(); mutate(args);
    assert.throws(() => verifiedPersistentSourceUnits(args), /PERSISTENT_SOURCE_EVIDENCE_/);
  }
});
test('old profiles refuse explicit selection and absence remains byte-neutral', () => {
  const args = fixture(); delete args.input.persistent_source_evidence;
  const old = { sources: ['existing'] }; assert.equal(persistentSourceContext({ ...args, priorSourceEvidence: old }), old);
  assert.throws(() => verifiedPersistentSourceUnits({ ...fixture(), profile: { ...profile, process_contract_version: 'storylines-process-extraction/2.8.0' } }), /PROFILE_NOT_SUPPORTED/);
});
test('combined required sources refuse budget excess instead of truncating quotations', () => {
  const args = fixture(); const prior = { sources: [{ evidence: { source_unit_id: 'prior:outside' } }] };
  assert.throws(() => persistentSourceContext({ ...args, priorSourceEvidence: prior,
    profile: { ...profile, limits: { ...profile.limits, max_context_items: 1 } } }), /BOUND_EXCEEDED/);
  assert.throws(() => persistentSourceContext({ ...args,
    profile: { ...profile, limits: { ...profile.limits, max_context_bytes: 20 } } }), /BOUND_EXCEEDED/);
});

test('current and future selections remain absent until strictly later units; reordered choices refuse', () => {
  const args = fixture();
  const descriptor = unit => ({ transaction_id: args.input.transaction_id, admission_set_id: args.input.admission_set_id,
    ...Object.fromEntries(['document_id', 'source_unit_id', 'start_byte', 'end_byte', 'text_sha256'].map(k => [k, unit[k]])) });
  args.input.persistent_source_evidence.sources = args.admission.sourceUnits.map(descriptor);
  const middle = persistentSourceContext({ ...args, currentSourceUnitId: 'unit:1' });
  assert.deepEqual(middle.sources.map(s => s.evidence.source_unit_id), ['unit:0']);
  assert(!JSON.stringify(middle).includes(args.admission.sourceUnits[2].text));
  args.input.persistent_source_evidence.sources.reverse();
  assert.throws(() => verifiedPersistentSourceUnits(args), /SOURCE_MISMATCH/);
});

test('persistent source cannot silently displace mandatory unresolved direct-reference context', () => {
  const { reconstructSectionContext } = require('../lib/storylines/phase1a-section-context');
  const { assertPersistentContextDelivery } = require('../lib/storylines/persistent-source-evidence');
  const args = fixture(); const prior = persistentSourceContext(args);
  const manifest = { section_manifest_id: 'manifest:test', units: args.admission.sourceUnits.map((u, i) => ({ ...u, sequence_index: i })),
    prior_source_evidence: prior };
  const context = reconstructSectionContext({ manifest, nextSequenceIndex: 2,
    unitResults: { 'unit:1': { candidates: [], unresolved_references: [] }, 'unit:0': { candidates: [], unresolved_references: [{ unresolved_reference_id: 'reference:one',
      source_unit_id: 'unit:0', reference_text: 'earlier proposal', state: 'UNRESOLVED' }] } },
    currentUnit: args.admission.sourceUnits[2], selectorVersion: 'ordered-section-context/2.0.0',
    limits: { ...profile.limits, max_context_items: 1 } });
  assert.equal(context.packet.delivery_summary.mandatory_items_omitted, 1);
  assert.throws(() => assertPersistentContextDelivery(context.packet, { ...profile.limits, max_context_items: 1 }),
    /MANDATORY_CONTEXT_BOUND_EXCEEDED/);
});

test('public engine delivers distant raw evidence, pins checkpoints and refuses changed replay selection', async () => {
  const { createOrderedSectionFixture, createOrderedSectionSourceCore } = require('./helpers/phase1c-ordered-section-fixture');
  const { createPhase1AAnalysis } = require('../lib/storylines/phase1a-analysis');
  const { createModelProvider } = require('../lib/storylines/phase1a-model-provider');
  const fixture = createOrderedSectionFixture(); const requests = [];
  const first = fixture.source_units[0];
  const selected = { version: VERSION, sources: [{ transaction_id: fixture.transactionId,
    admission_set_id: fixture.admissionSetId, ...Object.fromEntries(['document_id', 'source_unit_id', 'start_byte', 'end_byte', 'text_sha256'].map(k => [k, first[k]])) }] };
  const input = { transaction_id: fixture.transactionId, admission_set_id: fixture.admissionSetId,
    extraction_profile_id: profile.profile_id, idempotency_key: 'persistent-test',
    extraction_prompt_version: '1.3.0', ordered_section: fixture.orderedSection,
    persistent_source_evidence: selected };
  const provider = createModelProvider({ provider: 'offline-test', model: 'none', complete: async request => {
    requests.push(request); return { candidates: [], unresolved_references: [], proposed_coverage: { state: 'COMPLETE', concept_ids: [] } };
  } });
  const engine = createPhase1AAnalysis({ sourceCore: createOrderedSectionSourceCore(fixture), extractionProfile: profile, provider });
  const started = await engine.startStorylineAnalysis(input);
  assert.equal((await engine.resumeStorylineAnalysis(started.analysis_run_id)).status, 'ready');
  assert.equal(requests[0].section_context.prior_source_evidence, undefined);
  assert.equal(requests.at(-1).section_context.prior_source_evidence.sources[0].evidence.quotation, first.text);
  assert(requests.at(-1).preceding_context_checkpoint.prior_source_evidence_digest);
  const { assertPersistentContextDelivery } = require('../lib/storylines/persistent-source-evidence');
  const packet = requests.at(-1).section_context;
  const bytes = Buffer.byteLength(JSON.stringify(packet));
  assert.doesNotThrow(() => assertPersistentContextDelivery(packet, { max_context_bytes: bytes, max_context_items: 1 }));
  assert.throws(() => assertPersistentContextDelivery(packet, { max_context_bytes: bytes - 1, max_context_items: 1 }), /PACKET_BOUND_EXCEEDED/);
  assert.throws(() => assertPersistentContextDelivery({ ...packet,
    delivery_summary: { ...packet.delivery_summary, mandatory_items_omitted: 1 } },
  { max_context_bytes: bytes + 100, max_context_items: 1 }), /MANDATORY_CONTEXT_BOUND_EXCEEDED/);
  assert.throws(() => assertPersistentContextDelivery({ ...packet,
    adjacent_source_evidence: { sources: [{}] } },
  { max_context_bytes: bytes + 100, max_context_items: 1 }), /MANDATORY_CONTEXT_BOUND_EXCEEDED/);
  const changed = structuredClone(input); delete changed.persistent_source_evidence;
  await assert.rejects(engine.startStorylineAnalysis(changed), /IDEMPOTENCY_KEY_CONFLICT/);
  const run = engine.store.getRun(started.analysis_run_id);
  engine.store.updateRun(run.analysis_run_id, run.status, { persistent_source_evidence: undefined });
  await assert.rejects(engine.resumeStorylineAnalysis(run.analysis_run_id), /BINDING_INVALID/);
});
