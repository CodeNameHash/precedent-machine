'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { createBackgroundSourceFixture, defaultHtml } = require('./helpers/background-section-structure-fixture');
const { buildBackgroundSection } = require('../lib/storylines/background-section-source');
const { createLocalSourceBundle, saveLocalSourceBundle, loadLocalSourceBundle } = require('../lib/storylines/local-source-bundle');
const { createPhase1AAnalysis } = require('../lib/storylines/phase1a-analysis');
const { createModelProvider } = require('../lib/storylines/phase1a-model-provider');
const { PROPOSAL_ORIGIN_PROCESS_PROFILE: profile } = require('../lib/storylines/phase2-proposal-origin-profile');
const { deriveOrdinaryRoleSourceSelection } = require('../lib/storylines/ordinary-role-source-selection');
const { assertCandidateProposalProvenance } = require('../lib/storylines/phase1a-candidate-exclusion');
const { PHASE2_CONCEPT_FIT_SOURCE_AUDIT_PROFILE: auditProfile, planCandidateSourceAuditBatches,
  validateCandidateSourceAuditOutput } = require('../lib/storylines/phase1c-candidate-source-audit');
const role = 'Alice was Group Managing Director of Buyer.';
const current = 'On October 23, 2020, Alice proposed $131 per share to acquire Target.';

async function fixture(t, prior) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'role-field-origin-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const source = await createBackgroundSourceFixture({ html: defaultHtml()
    .replace('On 3 September, Café Alpha made an initial approach.', role)
    .replace('The narrative continued after the page furniture.', current) });
  const section = buildBackgroundSection(source);
  saveLocalSourceBundle({ directory, bundle: createLocalSourceBundle({ transactionId: source.transactionId,
    admissionSetId: source.admissionSetId, packageDocument: [...source.core.store.documents.values()][0],
    sourceUnits: section.source_units, orderedSection: section.ordered_section }) });
  const selected = deriveOrdinaryRoleSourceSelection({ directory, extractionProfile: profile,
    extractionPromptVersion: '1.3.0', assessmentPartition: 'DEVELOPMENT', selectionVersion: 'ordinary-role-source-selection/2' });
  let request, proposal;
  const provider = createModelProvider({ provider: 'synthetic-origin-boundary', model: 'NO_MODEL', complete: async r => {
    if (r.source_unit.text !== current) return { candidates: [], unresolved_references: [], proposed_coverage: { state: 'COMPLETE', concept_ids: [] } };
    request = r;
    const value = { bidder: 'Buyer', target: 'Target', proposal_date: 'October 23, 2020',
      consideration: '$131 per share', source_binding_characterisation: null };
    const field_evidence = Object.fromEntries(Object.keys(value).map(key => [key, { origin: 'CURRENT_EVIDENCE', evidence_span_ids: [] }]));
    if (prior) field_evidence.bidder = { origin: 'PRIOR_CONTEXT', evidence_span_ids: [r.section_context.prior_source_evidence.sources[0].evidence.evidence_span_id] };
    proposal = { concept_id: 'bid.proposal', value, quotation: current, field_evidence };
    return { candidates: [proposal], unresolved_references: [], proposed_coverage: { state: 'COMPLETE', concept_ids: ['bid.proposal'] } };
  } });
  const engine = createPhase1AAnalysis({ sourceCore: loadLocalSourceBundle({ directory }).sourceCore, provider, extractionProfile: profile });
  const start = await engine.startStorylineAnalysis({ transaction_id: source.transactionId, admission_set_id: source.admissionSetId,
    extraction_profile_id: profile.profile_id, extraction_prompt_version: '1.3.0', ordered_section: section.ordered_section,
    idempotency_key: 'synthetic-role-field-boundary', persistent_source_evidence: selected.binding.persistent_source_evidence });
  const result = await engine.resumeStorylineAnalysis(start.analysis_run_id);
  const snapshot = engine.store.getSnapshot(result.analysis_snapshot_id);
  assert.equal(snapshot.candidates.length, 1);
  return { snapshot, candidate: snapshot.candidates[0], request, proposal };
}

test('raw role spans can support bidder provenance and foreign IDs refuse', async t => {
  const x = await fixture(t, true), evidence = x.request.section_context.prior_source_evidence.sources[0].evidence;
  assert.match(x.request.prompt_template.text, /If any field detail relies on prior text, cite eligible PRIOR_CONTEXT spans/);
  assert.equal(evidence.quotation, role);
  assert.deepEqual(x.candidate.context_field_support.bidder, [evidence.evidence_span_id]);
  assert(x.candidate.supporting_evidence.some(row => row.quotation === role));
  const forged = structuredClone(x.proposal); forged.field_evidence.bidder.evidence_span_ids = ['evidence-span:foreign'];
  assert.throws(() => assertCandidateProposalProvenance({ proposal: forged, context_packet: x.request.section_context }), /CONTEXT_FIELD_SUPPORT_INVALID/);
});

test('current structural boundary does not infer an omitted role citation or compare audit origin to extraction origin', async t => {
  const x = await fixture(t, false);
  assert.equal(x.candidate.field_evidence.bidder.origin, 'CURRENT_EVIDENCE');
  assert.deepEqual(x.candidate.context_field_support, {});
  const [batch] = planCandidateSourceAuditBatches({ analysis_snapshot: x.snapshot,
    target_candidate_ids: [x.candidate.candidate_id], profile: auditProfile, rendered_prompt_byte_count: () => 1000 });
  const earlier = batch.source_units.find(unit => unit.text === role);
  assert(earlier);
  const output = { audit_batch_id: batch.audit_batch_id, target_process_profile_binding: batch.target_process_profile_binding,
    findings: [{ candidate_id: x.candidate.candidate_id,
      field_support: ['/bidder', '/target', '/proposal_date', '/consideration'].map(json_pointer => ({
        json_pointer, origin: json_pointer === '/bidder' ? 'OTHER_UNIT_CONTEXT' : 'CANDIDATE_QUOTATION',
        citations: [{ source_unit_id: json_pointer === '/bidder' ? earlier.source_unit_id : x.candidate.source_unit_id,
          quotation: json_pointer === '/bidder' ? role : current }] })), source_findings: [],
      concept_fit: { state: 'SUPPORTED', reason: 'The current offer and earlier role identify the buyer.',
        citations: [{ source_unit_id: x.candidate.source_unit_id, quotation: current }, { source_unit_id: earlier.source_unit_id, quotation: role }] } }], audit_proposals: [] };
  const review = validateCandidateSourceAuditOutput({ batch, output });
  assert.equal(review.findings[0].evidence_state, 'SUPPORTED');
  assert.deepEqual(review.findings[0].validation_errors, []);
  assert.equal(x.candidate.field_evidence.bidder.origin, 'CURRENT_EVIDENCE');
  const comparison = require('../lib/storylines/extraction-audit-field-origin-comparison')
    .compareExtractionAuditFieldOrigins({ batch, output });
  assert.deepEqual(comparison.mismatches.map(row => row.json_pointer), ['/bidder']);
  output.findings[0].field_support[0].origin = 'CANDIDATE_QUOTATION';
  assert(validateCandidateSourceAuditOutput({ batch, output }).findings[0].validation_errors.includes('FIELD_SUPPORT_ORIGIN_INVALID'));
});
