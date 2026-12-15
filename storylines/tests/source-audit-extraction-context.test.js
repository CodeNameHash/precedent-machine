'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createOrderedSectionFixture, createOrderedSectionSourceCore } = require('./helpers/phase1c-ordered-section-fixture');
const { createPhase1AAnalysis } = require('../lib/storylines/phase1a-analysis');
const { createModelProvider } = require('../lib/storylines/phase1a-model-provider');
const { PROPOSAL_ORIGIN_PROCESS_PROFILE: profile } = require('../lib/storylines/phase2-proposal-origin-profile');
const { sourceAuditExtractionContext } = require('../lib/storylines/source-audit-extraction-context');
const { VERSION } = require('../lib/storylines/persistent-source-evidence');

async function fixture() {
  const source = createOrderedSectionFixture({ paragraphCount: 5 });
  const first = source.source_units[0];
  const provider = createModelProvider({ provider: 'offline-test', model: 'none', complete: async request => {
    const selected = request.source_unit.source_unit_id === source.source_units.at(-1).source_unit_id;
    return { candidates: selected ? [{ concept_id: 'contact.event', value: {
      contact_date: null, relative_time: null, actors: ['A'], contact_form: null, subject: 'Process fact',
      conditions: [], related_event_references: [] }, quotation: 'one further process fact',
      field_evidence: Object.fromEntries(['contact_date', 'relative_time', 'actors', 'contact_form', 'subject', 'conditions', 'related_event_references']
        .map(key => [key, { origin: 'CURRENT_EVIDENCE', evidence_span_ids: [] }])) }] : [],
    unresolved_references: [], proposed_coverage: { state: 'COMPLETE', concept_ids: selected ? ['contact.event'] : [] } };
  } });
  const engine = createPhase1AAnalysis({ sourceCore: createOrderedSectionSourceCore(source), extractionProfile: profile, provider });
  const started = await engine.startStorylineAnalysis({ transaction_id: source.transactionId,
    admission_set_id: source.admissionSetId, extraction_profile_id: profile.profile_id,
    idempotency_key: 'audit-context-test', extraction_prompt_version: '1.3.0', ordered_section: source.orderedSection,
    persistent_source_evidence: { version: VERSION, sources: [{ transaction_id: source.transactionId,
      admission_set_id: source.admissionSetId, ...Object.fromEntries(['document_id', 'source_unit_id', 'start_byte', 'end_byte', 'text_sha256'].map(key => [key, first[key]])) }] }
  });
  const result = await engine.resumeStorylineAnalysis(started.analysis_run_id);
  const run = engine.store.getRun(started.analysis_run_id);
  const snapshot = engine.store.getSnapshot(result.analysis_snapshot_id || run.analysis_snapshot_id);
  assert(snapshot, JSON.stringify(result));
  assert.equal(snapshot.candidates.length, 1, JSON.stringify({ result, failure: run.failure }));
  return { snapshot, candidate: snapshot.candidates[0], first };
}

test('public engine snapshot binds original complete earlier delivery to its producer request', async () => {
  const { snapshot, candidate, first } = await fixture();
  assert.deepEqual(sourceAuditExtractionContext(snapshot)(candidate), [first.source_unit_id]);
  assert.deepEqual(snapshot.audit_extraction_context.common_request.extraction_profile, profile);
  assert(snapshot.audit_extraction_context.requests.every(row => !Object.hasOwn(row.request, 'extraction_profile')));
  assert.equal(sourceAuditExtractionContext({}), null);
});

test('ordinary audit adds distant mandatory context and refuses overflow, without enlarging its window', async () => {
  const { snapshot, candidate, first } = await fixture();
  const { planCandidateSourceAuditBatches, PHASE2_CONCEPT_FIT_SOURCE_AUDIT_PROFILE: auditProfile } = require('../lib/storylines/phase1c-candidate-source-audit');
  const args = { analysis_snapshot: snapshot, target_candidate_ids: [candidate.candidate_id],
    profile: auditProfile, rendered_prompt_byte_count: () => 1000 };
  const batches = planCandidateSourceAuditBatches(args);
  assert.equal(batches.length, 1);
  assert(batches[0].source_units.some(unit => unit.source_unit_id === first.source_unit_id && unit.text === first.text));
  assert(batches[0].source_units.find(unit => unit.source_unit_id === candidate.source_unit_id).text.length > candidate.evidence.quotation.length);
  assert.deepEqual(batches[0].candidates[0].value, candidate.value);
  assert.throws(() => planCandidateSourceAuditBatches({ ...args, profile: { ...auditProfile,
    limits: { ...auditProfile.limits, max_source_units_per_batch: 1 } } }), /SOURCE_AUDIT_BATCH_BOUND_EXCEEDED/);
  assert.throws(() => planCandidateSourceAuditBatches({ ...args, rendered_prompt_byte_count: () => 128 * 1024 + 1 }), /SOURCE_AUDIT_RENDERED_PROMPT_BOUND_EXCEEDED/);
});

test('missing requests, changed quote, foreign selection and wrong producer refuse', async () => {
  const original = await fixture();
  for (const mutate of [
    s => { delete s.audit_extraction_context; },
    s => { s.source_units.push(s.source_units[0]); },
    s => { s.section_manifest.units.push(s.section_manifest.units[0]); },
    s => { s.model_runs.push(s.model_runs[0]); },
    s => { s.audit_extraction_context.requests.pop(); },
    s => { s.audit_extraction_context.requests.at(-1).request.section_context.prior_source_evidence.sources[0].evidence.quotation = 'Changed'; },
    s => { s.audit_extraction_context.selection.sources[0].document_id = 'foreign'; },
    s => { s.source_units[0].text = 'Changed'; }
  ]) {
    const snapshot = structuredClone(original.snapshot); mutate(snapshot);
    assert.throws(() => sourceAuditExtractionContext(snapshot)(original.candidate), /SOURCE_AUDIT_EXTRACTION_CONTEXT_INVALID/);
  }
  assert.throws(() => sourceAuditExtractionContext(original.snapshot)({ ...original.candidate,
    route_provenance: { model_run_id: 'foreign' } }), /SOURCE_AUDIT_EXTRACTION_CONTEXT_INVALID/);
  assert.throws(() => sourceAuditExtractionContext(original.snapshot)({ ...original.candidate,
    producer_model_run_id: 'foreign' }), /SOURCE_AUDIT_EXTRACTION_CONTEXT_INVALID/);
});

test('missing required delivery or future evidence refuses even after updating request hash', async () => {
  const { snapshot } = await fixture();
  const { modelRequestDigest } = require('../lib/storylines/phase1a-model-provider');
  for (const kind of ['missing', 'future']) {
    const copy = structuredClone(snapshot);
    const row = kind === 'missing' ? copy.audit_extraction_context.requests.at(-1)
      : copy.audit_extraction_context.requests[0];
    if (kind === 'missing') row.request.section_context.prior_source_evidence.sources = [];
    else row.request.section_context.prior_source_evidence = { sources: [{ evidence: {
      source_unit_id: copy.source_units.at(-1).source_unit_id } }] };
    row.request.request_digest = modelRequestDigest({ ...copy.audit_extraction_context.common_request, ...row.request });
    copy.model_runs.find(run => run.model_run_id === row.model_run_id).request_digest = row.request.request_digest;
    assert.throws(() => sourceAuditExtractionContext(copy), /SOURCE_AUDIT_EXTRACTION_CONTEXT_INVALID/);
  }
});
