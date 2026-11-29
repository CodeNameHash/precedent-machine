'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');

const { DEAL_JUMP_PROCESS_PROFILE } = require('../lib/storylines/phase2-deal-jump-profile');
const { PROPOSAL_RESPONSE_PROCESS_PROFILE, PROPOSAL_RESPONSE_PROCESS_CONTRACT_VERSION,
  validateProposalResponseProcessValue, isProposalResponseProcessValueComplete }
  = require('../lib/storylines/phase2-proposal-response-profile');
const runtime = require('../lib/storylines/process-profile-runtime');
const audit = require('../lib/storylines/phase1c-candidate-source-audit');
const { createCodexCliModelProvider } = require('../lib/storylines/codex-cli-model-provider');
const { resolveOrdinaryAnalysisProfiles, resolveOrdinaryAnalysisProfilesForBinding }
  = require('../lib/server/ordinary-analysis-profile-resolver');
const { ordinaryAnalysisProfileIdentity }
  = require('../lib/storylines/ordinary-analysis-worker');
const { createPhase1AAnalysis, createMemoryPhase1AStore }
  = require('../lib/storylines/phase1a-analysis');
const { createStorylineReadScopeReader }
  = require('../lib/storylines/read-scope');
const { createModelProvider } = require('../lib/storylines/phase1a-model-provider');
const { createReviewWorkflow } = require('../lib/storylines/phase1b-review');
const { createMemoryPhase1BStore } = require('../lib/storylines/phase1b-store');
const { createOrderedSectionFixture, createOrderedSectionSourceCore }
  = require('./helpers/phase1c-ordered-section-fixture');
const { fieldSupportPointerGuidance, targetValueSchemaGuidance }
  = require('../lib/storylines/phase1c-candidate-source-audit-format');
const { renderCandidateSourceAuditPrompt }
  = require('../lib/storylines/candidate-source-audit-prompt');
const { projectOrdinaryChronologicalAccount }
  = require('../lib/client/ordinary-chronological-account');
const { searchOrdinaryAnalysis }
  = require('../lib/storylines/ordinary-analysis-search');
const { decodeOrdinaryAnalysisSearchResult }
  = require('../lib/client/ordinary-analysis-search-client');

function stable(value) {
  if (Array.isArray(value)) return value.map(stable);
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(Object.keys(value).sort().map(key => [key, stable(value[key])]));
}

function digest(value) {
  return crypto.createHash('sha256').update(JSON.stringify(stable(value))).digest('hex');
}

function proposalReference(overrides = {}) {
  return { kind: 'CANDIDATE', concept_id: 'bid.proposal',
    candidate_id: 'candidate:proposal', evidence_span_id: 'evidence-span:proposal', ...overrides };
}

function decision(overrides = {}) {
  return { decision_date: '2025-01-23', relative_time: null, decision_body: 'the Board',
    decision_action: 'Determined not to proceed with the proposal on its stated terms.',
    subject: 'Response to the Party 1 proposal', conditions: [],
    related_event_references: [proposalReference()],
    proposal_response_category: 'OUTRIGHT_REJECTION',
    proposal_response_stated_reason: 'The proposed value was insufficient.', ...overrides };
}

function materialEvent(overrides = {}) {
  return { event_date: '2025-01-23', relative_time: null, actors: ['the Board'],
    subject: 'Party 1 proposal',
    description: 'The Board discussed concern about closing certainty.', conditions: [],
    related_event_references: [proposalReference()],
    proposal_response_category: 'CONCERN_WITHOUT_REJECTION',
    proposal_response_stated_reason: 'The Board raised concern about closing certainty.',
    ...overrides };
}

function binding(profile) {
  return { profile_id: profile.profile_id, version: profile.version,
    process_contract_version: profile.process_contract_version,
    occurrence_identity_version: profile.occurrence_identity_version,
    concepts_digest: digest(profile.concepts) };
}

test('2.4 adds source-backed proposal response fields without changing 2.3', () => {
  assert.equal(PROPOSAL_RESPONSE_PROCESS_PROFILE.version, '2.4.0');
  assert.equal(PROPOSAL_RESPONSE_PROCESS_CONTRACT_VERSION,
    'storylines-process-extraction/2.4.0');
  assert.equal(digest(DEAL_JUMP_PROCESS_PROFILE.concepts),
    'b42924d0d5346642ed6fb28effdb7ef76fe311967051ee562cd2cc84e6809931');
  assert.equal(Object.hasOwn(DEAL_JUMP_PROCESS_PROFILE.concepts['governance.decision']
    .value_schema, 'proposal_response_category'), false);
  const definition = PROPOSAL_RESPONSE_PROCESS_PROFILE.concepts['governance.decision'];
  assert.deepEqual(definition.value_schema.proposal_response_category.values,
    ['OUTRIGHT_REJECTION', 'CONDITIONAL_REFUSAL', 'CONCERN_WITHOUT_REJECTION']);
  const materialDefinition = PROPOSAL_RESPONSE_PROCESS_PROFILE.concepts['process.material_event'];
  assert.deepEqual(materialDefinition.value_schema.proposal_response_category.values,
    ['CONCERN_WITHOUT_REJECTION']);
  assert.match(definition.semantics, /unconditional refusal of an identified proposal/i);
  assert.match(definition.semantics, /refusal unless a stated change or condition/i);
  assert.match(definition.semantics, /expressly discloses concern/i);
  assert.match(definition.semantics, /does not by itself establish any category/i);
  assert.match(definition.semantics, /truncated source scope/i);
  assert.match(materialDefinition.semantics, /no Board or committee decision/i);
  assert.match(materialDefinition.semantics, /emit only governance\.decision/i);
  assert.match(materialDefinition.semantics, /Do not infer the category from keywords/i);
  assert.match(materialDefinition.semantics, /truncated source scope/i);
  assert.match(materialDefinition.semantics, /exact candidate or checked source-evidence reference/i);
});

test('2.4 validates the three categories, preserves an uncertain stated reason and requires a proposal reference', () => {
  for (const category of ['OUTRIGHT_REJECTION', 'CONDITIONAL_REFUSAL',
    'CONCERN_WITHOUT_REJECTION']) {
    const value = decision({ proposal_response_category: category });
    assert.deepEqual(validateProposalResponseProcessValue('governance.decision', value), value);
    assert.equal(isProposalResponseProcessValueComplete('governance.decision', value), true);
  }
  const uncertain = decision({ proposal_response_category: null,
    proposal_response_stated_reason: 'The Board discussed closing certainty.' });
  assert.deepEqual(validateProposalResponseProcessValue('governance.decision', uncertain), uncertain);
  assert.equal(isProposalResponseProcessValueComplete('governance.decision', uncertain), true);
  assert.deepEqual(validateProposalResponseProcessValue('process.material_event', materialEvent()),
    materialEvent());
  assert.equal(isProposalResponseProcessValueComplete('process.material_event', materialEvent()), true);
  assert.throws(() => validateProposalResponseProcessValue('process.material_event', materialEvent({
    proposal_response_category: 'OUTRIGHT_REJECTION'
  })), /PROPOSAL_RESPONSE_PROCESS_VALUE_INVALID/);
  for (const invalid of [
    decision({ proposal_response_category: 'INADEQUATE' }),
    decision({ related_event_references: [], proposal_response_category: 'OUTRIGHT_REJECTION' }),
    decision({ related_event_references: [proposalReference({ concept_id: 'meeting.occurrence' })] }),
    decision({ related_event_references: [proposalReference({ kind: 'PRIOR_CONTEXT' })] }),
    { ...decision(), inferred_rejection: true }
  ]) {
    assert.throws(() => validateProposalResponseProcessValue('governance.decision', invalid),
      /PROPOSAL_RESPONSE_PROCESS_VALUE_INVALID/);
  }
});

test('2.4 is registered without moving category or reason into occurrence identity', () => {
  assert.equal(runtime.isSupportedProcessProfile(PROPOSAL_RESPONSE_PROCESS_PROFILE), true);
  assert.strictEqual(runtime.getProcessProfileDefinition(PROPOSAL_RESPONSE_PROCESS_PROFILE),
    PROPOSAL_RESPONSE_PROCESS_PROFILE);
  assert.deepEqual(runtime.validateProcessValueForProfile(PROPOSAL_RESPONSE_PROCESS_PROFILE,
    'governance.decision', decision()), decision());
  const first = runtime.processOccurrenceDiscriminatorForProfile(
    PROPOSAL_RESPONSE_PROCESS_PROFILE, { concept_id: 'governance.decision', value: decision() });
  const changed = runtime.processOccurrenceDiscriminatorForProfile(
    PROPOSAL_RESPONSE_PROCESS_PROFILE, { concept_id: 'governance.decision', value: decision({
      proposal_response_category: 'CONDITIONAL_REFUSAL',
      proposal_response_stated_reason: 'Closing certainty was insufficient.'
    }) });
  assert.deepEqual(changed, first);
  assert.doesNotThrow(() => audit.assertPhase2BatchBinding(
    binding(PROPOSAL_RESPONSE_PROCESS_PROFILE)));
});

test('2.4 reaches the existing extraction prompt and exact profile resolver only when selected', async () => {
  let call;
  const output = { candidates: [], unresolved_references: [],
    proposed_coverage: { state: 'COMPLETE', concept_ids: [] } };
  const provider = createCodexCliModelProvider({ transport: async input => {
    call = input;
    return { exitCode: 0, stdout: [
      { type: 'thread.started', thread_id: 'thread-2.4' }, { type: 'turn.started' },
      { type: 'item.completed', item: { type: 'agent_message', text: JSON.stringify(output) } },
      { type: 'turn.completed', usage: { input_tokens: 1, cached_input_tokens: 0,
        cache_write_input_tokens: 0, output_tokens: 1, reasoning_output_tokens: 0 } }
    ].map(JSON.stringify).join('\n'), stderr: '' };
  }, nativeFinalReader: async () => ({ state: 'PRESENT', text: JSON.stringify(output) }) });
  await provider.complete({ purpose: 'source-unit-extraction',
    extraction_profile: PROPOSAL_RESPONSE_PROCESS_PROFILE,
    prompt_template: { text: 'Read source.' }, source_unit: { text: 'Source.' } });
  assert.match(call.stdin, /proposal_response_category/);
  assert.match(call.stdin, /OUTRIGHT_REJECTION/);
  assert.match(call.stdin, /does not by itself establish any category/i);
  assert.match(renderCandidateSourceAuditPrompt({ request: {
    contract_version: 'storylines-candidate-source-audit/2.2.0', candidates: [],
    target_process_profile_binding: binding(PROPOSAL_RESPONSE_PROCESS_PROFILE)
  }, output_contract_version: 'test', output_contract: {},
  source_audit_mode: 'PHASE2_CONCEPT_FIT_WITH_OMISSION_CHECK',
  field_support_json_pointers: {}, target_value_schemas: {}, target_concept_semantics: {},
  process_concept_catalogue: {}, value_schema_guidance: 'test' }),
  /post-signing approach to the target by a party other than the signed-up buyer/i);

  const profiles = resolveOrdinaryAnalysisProfiles({
    extractionProfileKey: 'phase2-proposal-response/2.4',
    sourceAuditProfileKey: 'phase2-concept-fit/2.1-six-candidate-96k'
  });
  assert.deepEqual(profiles.extractionProfile, structuredClone(PROPOSAL_RESPONSE_PROCESS_PROFILE));
  assert.deepEqual(resolveOrdinaryAnalysisProfilesForBinding({
    extraction_profile_identity: ordinaryAnalysisProfileIdentity(profiles.extractionProfile),
    source_audit_profile_identity: ordinaryAnalysisProfileIdentity(profiles.sourceAuditProfile)
  }), profiles);
  assert.equal(resolveOrdinaryAnalysisProfiles({
    extractionProfileKey: 'phase2-proposal-response/2.4',
    sourceAuditProfileKey: 'phase2-concept-fit/2.1'
  }), null);
});

test('2.4 extraction and review preserve machine and human provenance without a live provider', async () => {
  const fixture = createOrderedSectionFixture();
  fixture.document.document_id = 'd'.repeat(64);
  fixture.source_units.forEach((unit, index) => {
    unit.document_id = fixture.document.document_id;
    unit.source_unit_id = `source-unit:${(index + 1).toString(16).padStart(64, '0')}`;
  });
  fixture.orderedSection.document_id = fixture.document.document_id;
  fixture.orderedSection.source_unit_ids = fixture.source_units.map(unit => unit.source_unit_id);
  const proposalText = 'Paragraph one records an initial approach';
  const response = materialEvent({ related_event_references: [{ kind: 'SOURCE_ANCHOR',
    concept_id: 'bid.proposal', quotation: proposalText }] });
  const provider = createModelProvider({ provider: 'synthetic-recorded-provider',
    model: 'synthetic-proposal-response', parameters: { live_call: false },
    complete: async request => {
      if (request.purpose === 'section-reconciliation') {
        return { resolved_reference_ids: [], clarifications: [], links: [] };
      }
      const candidates = request.sequence_index === 0 ? [
        { concept_id: 'bid.proposal', value: { bidder: 'Party 1', target: 'Target',
          proposal_date: '2025-01-23', consideration: '$20 per share',
          proposal_label: 'Party 1 proposal', source_binding_characterisation: 'non-binding' },
        quotation: proposalText,
        field_evidence: Object.fromEntries(['bidder', 'target', 'proposal_date', 'consideration',
          'proposal_label', 'source_binding_characterisation'].map(field => [field,
          { origin: 'CURRENT_EVIDENCE', evidence_span_ids: [] }])) },
        { concept_id: 'process.material_event', value: response,
          quotation: request.source_unit.text,
          field_evidence: Object.fromEntries(Object.keys(response).map(field => [field,
            { origin: 'CURRENT_EVIDENCE', evidence_span_ids: [] }])) }
      ] : [];
      return { candidates, unresolved_references: [], proposed_coverage: { state: 'COMPLETE',
        concept_ids: [...new Set(candidates.map(row => row.concept_id))] } };
    } });
  const store = createMemoryPhase1AStore();
  const sourceCore = createOrderedSectionSourceCore(fixture);
  const analysis = createPhase1AAnalysis({ sourceCore,
    store, provider, extractionProfile: PROPOSAL_RESPONSE_PROCESS_PROFILE });
  const started = await analysis.startStorylineAnalysis({ transaction_id: fixture.transactionId,
    admission_set_id: fixture.admissionSetId,
    extraction_profile_id: PROPOSAL_RESPONSE_PROCESS_PROFILE.profile_id,
    idempotency_key: 'synthetic-proposal-response', ordered_section: fixture.orderedSection });
  const ready = await analysis.resumeStorylineAnalysis(started.analysis_run_id);
  assert.equal(ready.status, 'ready');
  const snapshot = store.getSnapshot(ready.analysis_snapshot_id);
  const candidate = snapshot.candidates.find(row => row.concept_id === 'process.material_event');
  assert.equal(candidate.value.proposal_response_category, 'CONCERN_WITHOUT_REJECTION');
  const savedProposalReference = candidate.value.related_event_references.find(reference =>
    reference.concept_id === 'bid.proposal');
  assert.equal(savedProposalReference.kind, 'SOURCE_ANCHOR');
  assert.equal(typeof savedProposalReference.document_id, 'string');
  assert.equal(typeof savedProposalReference.source_unit_id, 'string');
  assert.match(savedProposalReference.evidence_span_id, /^evidence-span:/);
  assert.equal(candidate.extraction_profile_version, '2.4.0');
  assert.match(candidate.producer_model_run_id, /^model-run:/);
  assert.equal(provider.parameters.live_call, false);
  const pointers = fieldSupportPointerGuidance([candidate])[candidate.candidate_id];
  assert.ok(pointers.includes('/proposal_response_category'));
  assert.ok(pointers.includes('/proposal_response_stated_reason'));
  assert.deepEqual(targetValueSchemaGuidance([candidate], PROPOSAL_RESPONSE_PROCESS_PROFILE)
    [candidate.candidate_id].value_schema.proposal_response_category.values,
  ['CONCERN_WITHOUT_REJECTION']);

  const auditBatch = audit.planCandidateSourceAuditBatches({ analysis_snapshot: snapshot,
    target_candidate_ids: snapshot.candidates.map(row => row.candidate_id),
    profile: audit.PHASE2_CONCEPT_FIT_SOURCE_AUDIT_PROFILE,
    rendered_prompt_byte_count: () => 1 })[0];
  const auditOutput = { audit_batch_id: auditBatch.audit_batch_id,
    target_process_profile_binding: auditBatch.target_process_profile_binding,
    findings: auditBatch.candidates.map(row => ({ candidate_id: row.candidate_id,
      field_support: audit.candidateSourceAuditValuePointers(row.value).map(json_pointer => ({
        json_pointer, origin: 'CANDIDATE_QUOTATION', citations: [{
          source_unit_id: row.source_unit_id, quotation: row.evidence.quotation }] })),
      source_findings: [], concept_fit: { state: 'SUPPORTED',
        reason: 'The complete passage supports the stated event and its exact proposal reference.',
        citations: [{ source_unit_id: row.source_unit_id, quotation: row.evidence.quotation }] } })),
    audit_proposals: [] };
  const auditBundle = audit.buildCandidateSourceAuditBundle({ analysis_snapshot: snapshot,
    profile: audit.PHASE2_CONCEPT_FIT_SOURCE_AUDIT_PROFILE,
    rendered_prompt_byte_count: () => 1, batches: [auditBatch], outputs: [auditOutput] });
  const assessment = auditBundle.field_support_assessments.find(row =>
    row.candidate_id === candidate.candidate_id);
  assert.equal(assessment.evidence_state, 'SUPPORTED');
  assert.deepEqual(assessment.validation_errors, []);
  assert.ok(assessment.field_support.some(row =>
    row.json_pointer === '/proposal_response_category'));
  const missingCategory = structuredClone(auditOutput);
  missingCategory.findings.find(row => row.candidate_id === candidate.candidate_id).field_support
    = missingCategory.findings.find(row => row.candidate_id === candidate.candidate_id).field_support
      .filter(row => row.json_pointer !== '/proposal_response_category');
  const incompleteAudit = audit.buildCandidateSourceAuditBundle({ analysis_snapshot: snapshot,
    profile: audit.PHASE2_CONCEPT_FIT_SOURCE_AUDIT_PROFILE,
    rendered_prompt_byte_count: () => 1, batches: [auditBatch], outputs: [missingCategory] });
  assert.ok(incompleteAudit.field_support_assessments.find(row =>
    row.candidate_id === candidate.candidate_id).validation_errors
    .includes('FIELD_SUPPORT_INCOMPLETE'));

  const savedReader = createStorylineReadScopeReader({ analysisStore: store,
    reviewStore: { async readByStorylineReleaseId() { return null; } },
    loadCanonicalSource: async ({ document_id }) => {
      assert.equal(document_id, fixture.document.document_id);
      return { document: structuredClone(fixture.document), canonicalBytes: Buffer.from(fixture.bytes) };
    } });
  const savedDraft = await savedReader.read({ analysis_run_id: started.analysis_run_id });
  const account = projectOrdinaryChronologicalAccount(savedDraft);
  const accountRows = [...account.dated_occurrences, ...account.uncertain_occurrences]
    .flatMap(occurrence => occurrence.records.map(record => ({ occurrence, record })));
  const proposal = snapshot.candidates.find(row => row.concept_id === 'bid.proposal');
  const proposalRow = accountRows.find(row => row.record.record_id === proposal.candidate_id);
  const responseRow = accountRows.find(row => row.record.record_id === candidate.candidate_id);
  assert.ok(proposalRow); assert.ok(responseRow);
  const proposalSourceBindings = snapshot.candidates.filter(row => row.concept_id === 'bid.proposal')
    .map(row => ({ candidate_id: row.candidate_id, document_id: row.evidence.document_id,
      source_unit_id: row.evidence.source_unit_id,
      evidence_span_id: row.evidence.evidence_span_id }));
  assert.deepEqual(savedProposalReference, { kind: 'SOURCE_ANCHOR', concept_id: 'bid.proposal',
    ...Object.fromEntries(Object.entries(proposalSourceBindings[0])
      .filter(([key]) => key !== 'candidate_id')) });
  const searchScope = { scope_key: 'synthetic-proposal-response',
    label: 'Synthetic saved proposal response', lane: 'DRAFT',
    ordinary_analysis_job_id: `ordinary-analysis-job:${'a'.repeat(64)}`,
    storyline_release_id: null,
    background_record_ids: accountRows.map(row => row.record.record_id),
    proposal_source_bindings: proposalSourceBindings, account };
  const searchQuery = { schema: 'storylines-ordinary-analysis-search-query/1.2.0',
    scope_keys: [searchScope.scope_key], bidder: 'Party 1', event: 'process.material_event',
    date_from: null, date_to: null, cursor: null, limit: 20, text: null,
    topic: 'PROPOSAL_RESPONSE', response_category: 'CONCERN_WITHOUT_REJECTION' };
  const searchResult = searchOrdinaryAnalysis({ scopes: [searchScope], query: searchQuery });
  assert.equal(searchResult.lanes.draft.length, 1);
  const responseResult = searchResult.lanes.draft[0].proposal_responses[0];
  assert.equal(responseResult.category, candidate.value.proposal_response_category);
  assert.equal(responseResult.stated_reason, candidate.value.proposal_response_stated_reason);
  assert.equal(responseResult.action, candidate.value.description);
  assert.equal(responseResult.source_links[0].evidence_span_id,
    candidate.evidence.evidence_span_id);
  assert.equal(responseResult.referenced_proposals[0].occurrence_id,
    proposalRow.occurrence.occurrence_id);
  assert.equal(responseResult.referenced_proposals[0].source_link.evidence_span_id,
    proposal.evidence.evidence_span_id);
  const catalogue = { scopes: [{ scope_key: searchScope.scope_key, result_locator: {
    transaction_id: account.transaction_id,
    ordinary_analysis_job_id: searchScope.ordinary_analysis_job_id,
    storyline_release_id: null } }] };
  assert.deepEqual(decodeOrdinaryAnalysisSearchResult(searchResult, searchQuery, catalogue),
    searchResult);
  const outsideProposal = { ...searchScope,
    background_record_ids: searchScope.background_record_ids.filter(id =>
      id !== proposal.candidate_id) };
  assert.equal(searchOrdinaryAnalysis({ scopes: [outsideProposal], query: searchQuery })
    .lanes.draft.length, 0);

  const review = createReviewWorkflow({ store: createMemoryPhase1BStore({
    analysisSnapshots: [snapshot] }) });
  const editedValue = { ...candidate.value,
    proposal_response_stated_reason: 'The Board raised concern about closing certainty.' };
  const overlay = await review.appendReviewDecision({
    analysis_snapshot_id: snapshot.analysis_snapshot_id,
    candidate_id: candidate.candidate_id, decision: 'EDIT', edited_value: editedValue,
    expected_overlay_head_id: null, reviewer_id: 'synthetic-lawyer',
    reason: 'Synthetic review correction.'
  });
  assert.equal(overlay.review_state, 'ACCEPTED');
  assert.equal(overlay.reviewer_id, 'synthetic-lawyer');
  assert.deepEqual(overlay.reviewed_value, editedValue);
  assert.equal(snapshot.candidates.find(row => row.candidate_id === candidate.candidate_id)
    .producer_model_run_id, candidate.producer_model_run_id);
  assert.deepEqual(runtime.processOccurrenceDiscriminatorForProfile(PROPOSAL_RESPONSE_PROCESS_PROFILE,
    { concept_id: candidate.concept_id, value: overlay.reviewed_value }),
  runtime.processOccurrenceDiscriminatorForProfile(PROPOSAL_RESPONSE_PROCESS_PROFILE,
    { concept_id: candidate.concept_id, value: candidate.value }));
});
