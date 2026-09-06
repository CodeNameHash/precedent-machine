const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const audit = require('../lib/storylines/phase1c-candidate-source-audit');
const format = require('../lib/storylines/phase1c-candidate-source-audit-format');
const { contentId } = require('../lib/storylines/phase0-analysis');
const { createModelProvider, modelRequestDigest } = require('../lib/storylines/phase1a-model-provider');
const { createCodexCliModelProvider } = require('../lib/storylines/codex-cli-model-provider');
const { createFileCandidateSourceAuditStore } = require('../lib/storylines/phase1c-candidate-source-audit-store');
const { SOURCE_AUDIT_PROMPT, candidateSourceAuditRenderedPromptByteCount,
  runCandidateSourceAudit } = require('../lib/storylines/phase1c-candidate-source-audit-runner');
const { projectCandidateSourceAuditForReview } = require('../lib/storylines/phase1c-source-audit-review');
const { PHASE2_PROCESS_PROFILE } = require('../lib/storylines/phase2-process-profile');
const { CLARIFIED_PROCESS_PROFILE } = require('../lib/storylines/phase2-clarified-profile');
const { renderCandidateSourceAuditPrompt } = require('../lib/storylines/candidate-source-audit-prompt');

function candidate(unit, conceptId, value, label, profile = PHASE2_PROCESS_PROFILE) {
  const evidenceBody = { document_id: unit.document_id, source_unit_id: unit.source_unit_id,
    start_byte: unit.start_byte, end_byte: unit.end_byte, quotation: unit.text,
    quotation_sha256: unit.text_sha256, verification_state: 'EXACT_UNIQUE_MATCH' };
  const body = { concept_id: conceptId, value, document_id: unit.document_id,
    source_unit_id: unit.source_unit_id,
    evidence: { evidence_span_id: contentId('evidence-span', evidenceBody), ...evidenceBody },
    producer_model_run_id: `model-run:${label}`,
    extraction_profile_id: profile.profile_id,
    extraction_profile_version: profile.version };
  return { candidate_id: contentId('candidate', body), ...body,
    supporting_evidence: [], supporting_evidence_span_ids: [] };
}

function clarifiedFixture() {
  const text = 'Thereafter, Goldman Sachs provided advice and analyses concerning various proposals.';
  const unit = { source_unit_id: 'source-unit:clarified', document_id: 'document:clarified',
    sequence_index: 0, start_byte: 0, end_byte: Buffer.byteLength(text), text,
    text_sha256: crypto.createHash('sha256').update(text).digest('hex') };
  const value = Object.fromEntries(Object.entries(
    CLARIFIED_PROCESS_PROFILE.concepts['adviser.advice'].value_schema)
    .map(([field, definition]) => [field, definition.type.endsWith('_array') ? [] : null]));
  Object.assign(value, { relative_time: 'thereafter', adviser: 'Goldman Sachs',
    recipient: 'Metsera', subject: 'various proposals',
    substance_disclosure: 'ADVICE_REPORTED_ONLY', occurrence_scope: 'RECURRING_ACTIVITY',
    attribution_mode: 'ADVISER_ONLY' });
  const candidates = [candidate(unit, 'adviser.advice', value, 'clarified', CLARIFIED_PROCESS_PROFILE)];
  const body = { status: 'completed', extraction_profile: CLARIFIED_PROCESS_PROFILE,
    execution_coverage: { status: 'COMPLETE', processed_source_unit_ids: [unit.source_unit_id],
      failed_source_unit_ids: [], source_gaps: [] },
    section_manifest: { section_manifest_id: 'section-manifest:clarified', units: [{
      source_unit_id: unit.source_unit_id, document_id: unit.document_id, start_byte: unit.start_byte,
      end_byte: unit.end_byte, text_sha256: unit.text_sha256, sequence_index: 0 }] },
    source_units: [unit], candidates };
  return { analysis_snapshot_id: contentId('analysis-snapshot', body), ...body };
}

function fixture() {
  const texts = [
    'On January 4, representatives of Buyer and Target held a meeting.',
    'Such reviews have been accompanied by periodic conversations between senior executives and Board members of Metsera and their counterparts at other companies in such industries regarding such potential transactions and opportunities.'
  ];
  let offset = 0;
  const units = texts.map((text, index) => {
    const start = offset;
    offset += Buffer.byteLength(text) + 1;
    return { source_unit_id: `source-unit:fit-${index}`, document_id: 'document:fit',
      start_byte: start, end_byte: start + Buffer.byteLength(text), text,
      text_sha256: crypto.createHash('sha256').update(text).digest('hex') };
  });
  const candidates = [
    candidate(units[0], 'meeting.occurrence', {
      meeting_date: 'January 4', meeting_label: 'Buyer and Target meeting'
    }, 'meeting'),
    candidate(units[1], 'contact.event', {
      contact_date: null, relative_time: 'periodic conversations accompanying such reviews',
      actors: ['senior executives and Board members of Metsera',
        'their counterparts at other companies in such industries'],
      contact_form: 'conversations',
      subject: 'such potential transactions and opportunities',
      conditions: [], related_event_references: []
    }, 'recurring-contact')
  ];
  const body = { status: 'completed', extraction_profile: PHASE2_PROCESS_PROFILE,
    execution_coverage: { status: 'COMPLETE', processed_source_unit_ids: units.map(row => row.source_unit_id),
      failed_source_unit_ids: [], source_gaps: [] },
    section_manifest: { section_manifest_id: 'section-manifest:fit',
      units: units.map((unit, sequence_index) => ({ source_unit_id: unit.source_unit_id,
        document_id: unit.document_id, start_byte: unit.start_byte, end_byte: unit.end_byte,
        text_sha256: unit.text_sha256, sequence_index })) }, source_units: units, candidates };
  return { analysis_snapshot_id: contentId('analysis-snapshot', body), ...body };
}

function provider() {
  return createModelProvider({ provider: 'concept-fit-fixture', model: 'offline', parameters: {
    output_contract_version: format.PHASE2_CONCEPT_FIT_SOURCE_AUDIT_OUTPUT_CONTRACT_VERSION,
    output_contract_digest: format.PHASE2_CONCEPT_FIT_SOURCE_AUDIT_OUTPUT_CONTRACT_DIGEST
  }, complete: request => ({ audit_batch_id: request.audit_batch_id,
    target_process_profile_binding: request.target_process_profile_binding,
    findings: request.candidates.map(candidateRow => ({ candidate_id: candidateRow.candidate_id,
      field_support: audit.candidateSourceAuditValuePointers(candidateRow.value).map(jsonPointer => ({
        json_pointer: jsonPointer, origin: 'CANDIDATE_QUOTATION', citations: [{
          source_unit_id: candidateRow.source_unit_id, quotation: candidateRow.evidence.quotation }] })),
      source_findings: [], concept_fit: {
        state: candidateRow.concept_id === 'meeting.occurrence' ? 'SUPPORTED' : 'UNSUPPORTED',
        reason: candidateRow.concept_id === 'meeting.occurrence'
          ? 'The passage states one dated meeting.'
          : 'The passage describes recurring discussions, not one disclosed contact.',
        citations: [{ source_unit_id: candidateRow.source_unit_id,
          quotation: candidateRow.evidence.quotation }]
      } })), audit_proposals: [] }) });
}

function plannedBatch(snapshot) {
  return audit.planCandidateSourceAuditBatches({ analysis_snapshot: snapshot,
    target_candidate_ids: snapshot.candidates.map(row => row.candidate_id),
    profile: audit.PHASE2_CONCEPT_FIT_SOURCE_AUDIT_PROFILE,
    rendered_prompt_byte_count: () => 1 })[0];
}

function validOutput(batch, fitState = 'SUPPORTED') {
  return { audit_batch_id: batch.audit_batch_id,
    target_process_profile_binding: batch.target_process_profile_binding,
    findings: batch.candidates.map(candidateRow => ({ candidate_id: candidateRow.candidate_id,
      field_support: audit.candidateSourceAuditValuePointers(candidateRow.value).map(jsonPointer => ({
        json_pointer: jsonPointer, origin: 'CANDIDATE_QUOTATION', citations: [{
          source_unit_id: candidateRow.source_unit_id, quotation: candidateRow.evidence.quotation }] })),
      source_findings: [], concept_fit: { state: fitState, reason: 'The passage fits this concept.',
        citations: [{ source_unit_id: candidateRow.source_unit_id,
          quotation: candidateRow.evidence.quotation }] } })), audit_proposals: [] };
}

test('concept-fit audit is opt-in, source-bound and cold-replayable', async t => {
  const snapshot = fixture();
  const directory = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'concept-fit-audit-')));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const firstProvider = provider();
  const first = await runCandidateSourceAudit({ analysis_snapshot: snapshot,
    profile: audit.PHASE2_CONCEPT_FIT_SOURCE_AUDIT_PROFILE,
    store: createFileCandidateSourceAuditStore({ directory }), provider: firstProvider,
    idempotency_key: 'concept-fit:fixture' });
  assert.equal(first.status, 'ready');
  assert.equal(first.audit.schema, audit.PHASE2_CONCEPT_FIT_SOURCE_AUDIT_CONTRACT_VERSION);
  assert.equal(first.audit.issue_projection.projection_version,
    audit.CONCEPT_FIT_SOURCE_AUDIT_ISSUE_PROJECTION_VERSION);
  const savedRun = createFileCandidateSourceAuditStore({ directory })
    .findRunByIdempotencyKey('concept-fit:fixture');
  assert.equal(savedRun.issue_projection_version,
    audit.CONCEPT_FIT_SOURCE_AUDIT_ISSUE_PROJECTION_VERSION);
  const meeting = first.audit.field_support_assessments.find(row => row.candidate_id
    === snapshot.candidates[0].candidate_id);
  const recurring = first.audit.field_support_assessments.find(row => row.candidate_id
    === snapshot.candidates[1].candidate_id);
  assert.equal(meeting.concept_fit.state, 'SUPPORTED');
  assert.equal(recurring.concept_fit.state, 'UNSUPPORTED');
  assert.equal(recurring.evidence_state, 'SUPPORTED');
  assert.deepEqual(recurring.validation_errors, []);
  assert.deepEqual(first.audit.issue_projection.candidate_issues.find(row => row.candidate_id
    === recurring.candidate_id).issue_codes, ['CONCEPT_FIT_UNSUPPORTED']);
  const review = projectCandidateSourceAuditForReview({ analysis_snapshot: snapshot,
    candidate_source_audit: first.audit, selected_proposals: snapshot.candidates.map(candidateRow => ({
      candidate_id: candidateRow.candidate_id, revision_id: `revision:${candidateRow.candidate_id}`,
      proposed_value: candidateRow.value, clarification_state: 'NONE', is_original_revision: true })) });
  assert.equal(review.item_diagnostics.find(row => row.candidate_id === meeting.candidate_id)
    .original_concept_fit.state, 'SUPPORTED');
  assert.equal(review.item_diagnostics.find(row => row.candidate_id === recurring.candidate_id)
    .original_concept_fit.state, 'UNSUPPORTED');
  let replayCalls = 0;
  const replay = await runCandidateSourceAudit({ analysis_snapshot: snapshot,
    profile: audit.PHASE2_CONCEPT_FIT_SOURCE_AUDIT_PROFILE,
    store: createFileCandidateSourceAuditStore({ directory }), idempotency_key: 'concept-fit:fixture',
    provider: { complete() { replayCalls += 1; throw new Error('UNEXPECTED_MODEL_CALL'); } } });
  assert.equal(replay.audit.candidate_source_audit_id, first.audit.candidate_source_audit_id);
  assert.equal(replayCalls, 0);
});

test('2.1 concept-fit audit accepts only the exact explicitly bound 2.2 target profile', () => {
  const snapshot = clarifiedFixture();
  const batch = plannedBatch(snapshot);
  assert.equal(batch.target_process_profile_binding.process_contract_version,
    CLARIFIED_PROCESS_PROFILE.process_contract_version);
  assert.doesNotThrow(() => audit.validateCandidateSourceAuditOutput({ batch,
    output: validOutput(batch, 'SUPPORTED') }));
  const changed = structuredClone(snapshot);
  changed.extraction_profile.concepts['adviser.advice'].semantics += ' changed';
  const { analysis_snapshot_id: ignored, ...body } = changed;
  changed.analysis_snapshot_id = contentId('analysis-snapshot', body);
  assert.throws(() => plannedBatch(changed), /PROCESS_PROFILE_UNSUPPORTED|PROFILE_BINDING_INVALID/);
});

test('planner and provider render the exact clarified target under the existing audit contract', async () => {
  const snapshot = clarifiedFixture();
  const profile = audit.PHASE2_CONCEPT_FIT_SOURCE_AUDIT_PROFILE;
  const batch = audit.planCandidateSourceAuditBatches({ analysis_snapshot: snapshot,
    target_candidate_ids: snapshot.candidates.map(row => row.candidate_id), profile,
    rendered_prompt_byte_count: candidateBatch => candidateSourceAuditRenderedPromptByteCount({
      analysis_snapshot: snapshot, profile, batch: candidateBatch }) })[0];
  const request = { purpose: 'candidate-source-audit', contract_version: profile.contract_version,
    source_audit_profile: structuredClone(profile), prompt: structuredClone(SOURCE_AUDIT_PROMPT),
    base_analysis_snapshot_id: snapshot.analysis_snapshot_id,
    base_analysis_snapshot_digest: contentId('candidate-source-audit-base-snapshot', snapshot),
    target_scope: 'ORIGINAL_CANDIDATE_PROPOSALS', ...structuredClone(batch) };
  request.request_digest = modelRequestDigest(request);
  let rendered;
  const output = validOutput(batch, 'SUPPORTED');
  const provider = createCodexCliModelProvider({ transport: async input => {
    rendered = input.stdin;
    const lines = [{ type: 'thread.started', thread_id: 'thread:clarified' },
      { type: 'turn.started' },
      { type: 'item.completed', item: { type: 'agent_message', text: JSON.stringify(output) } },
      { type: 'turn.completed', usage: { input_tokens: 1, cached_input_tokens: 0,
        cache_write_input_tokens: 0, output_tokens: 1, reasoning_output_tokens: 0 } }];
    return { exitCode: 0, stdout: lines.map(JSON.stringify).join('\n'), stderr: '' };
  }, nativeFinalReader: async () => ({ state: 'PRESENT', text: JSON.stringify(output) }) });
  const response = await provider.complete(request);
  assert.equal(response.parameters.output_contract_version,
    format.PHASE2_CONCEPT_FIT_SOURCE_AUDIT_OUTPUT_CONTRACT_VERSION);
  assert.match(rendered, /"occurrence_scope":\{"type":"enum"/);
  assert.match(rendered, /occurrence_scope distinguishes one disclosed occurrence/);
  assert.equal(Buffer.byteLength(rendered, 'utf8'), candidateSourceAuditRenderedPromptByteCount({
    analysis_snapshot: snapshot, profile, batch }));
});

test('concept-fit prompt includes canonical semantics and preserves unknown-concept uncertainty', () => {
  const candidates = [{ candidate_id: 'candidate:known', concept_id: 'meeting.occurrence', value: {} },
    { candidate_id: 'candidate:unknown', concept_id: 'process.unknown', value: {} },
    { candidate_id: 'candidate:inherited', concept_id: '__proto__', value: {} }];
  const semantics = format.targetConceptSemanticsGuidance(candidates, PHASE2_PROCESS_PROFILE);
  assert.equal(semantics['candidate:known'].semantics,
    PHASE2_PROCESS_PROFILE.concepts['meeting.occurrence'].semantics);
  assert.equal(semantics['candidate:unknown'].semantics_status, 'UNKNOWN_CONCEPT_NO_SEMANTICS');
  assert.equal(semantics['candidate:inherited'].semantics_status, 'UNKNOWN_CONCEPT_NO_SEMANTICS');
  const prompt = renderCandidateSourceAuditPrompt({ request: { target_process_profile_binding: {} },
    output_contract_version: format.PHASE2_CONCEPT_FIT_SOURCE_AUDIT_OUTPUT_CONTRACT_VERSION,
    output_contract: format.PHASE2_CONCEPT_FIT_SOURCE_AUDIT_OUTPUT_CONTRACT,
    source_audit_mode: 'PHASE2_CONCEPT_FIT', field_support_json_pointers: {}, target_value_schemas: {},
    target_concept_semantics: semantics, value_schema_guidance: format.SOURCE_AUDIT_VALUE_SCHEMA_GUIDANCE });
  assert.match(prompt, /TARGET_CONCEPT_SEMANTICS:/);
  assert.match(prompt, /One disclosed meeting/);
  assert.match(prompt, /Unknown concepts cannot be marked SUPPORTED/);
});

test('unknown concepts cannot be marked as supported concept fit', () => {
  const snapshot = fixture();
  const batch = structuredClone(plannedBatch(snapshot));
  batch.candidates[0].concept_id = 'process.unknown';
  const target = batch.candidates[0];
  const output = { audit_batch_id: batch.audit_batch_id,
    target_process_profile_binding: batch.target_process_profile_binding,
    findings: batch.candidates.map(candidateRow => ({ candidate_id: candidateRow.candidate_id,
      field_support: audit.candidateSourceAuditValuePointers(candidateRow.value).map(jsonPointer => ({
        json_pointer: jsonPointer, origin: 'CANDIDATE_QUOTATION', citations: [{
          source_unit_id: candidateRow.source_unit_id, quotation: candidateRow.evidence.quotation }] })),
      source_findings: [], concept_fit: { state: 'UNCERTAIN', reason: 'Bounded uncertainty.', citations: [{
        source_unit_id: candidateRow.source_unit_id, quotation: candidateRow.evidence.quotation }] } })),
    audit_proposals: [] };
  output.findings.find(row => row.candidate_id === target.candidate_id).concept_fit.state = 'SUPPORTED';
  const result = audit.validateCandidateSourceAuditOutput({ batch, output });
  assert.deepEqual(result.findings[0].validation_errors, []);
  assert.equal(result.findings[0].evidence_state, 'SUPPORTED');
  assert.ok(result.findings[0].concept_fit_validation_errors.includes('CONCEPT_FIT_INVALID'));
});

test('concept-fit validation fails closed without changing literal field support', () => {
  const batch = plannedBatch(fixture());
  const cases = [{ name: 'missing', change(finding) { delete finding.concept_fit; } },
    { name: 'invalid state', change(finding) { finding.concept_fit.state = 'NOT_CHECKED'; } },
    { name: 'oversized reason', change(finding) { finding.concept_fit.reason = 'x'.repeat(2049); } },
    { name: 'outside citation', change(finding) {
      finding.concept_fit.citations = [{ source_unit_id: 'source-unit:outside', quotation: 'outside' }];
    } },
    { name: 'non-unique citation', change(finding) {
      finding.concept_fit.citations = [{ source_unit_id: finding.field_support[0].citations[0].source_unit_id,
        quotation: 'and' }];
    } }];
  for (const item of cases) {
    const output = validOutput(batch);
    item.change(output.findings[1]);
    const result = audit.validateCandidateSourceAuditOutput({ batch, output });
    const finding = result.findings[1];
    assert.equal(finding.evidence_state, 'SUPPORTED', item.name);
    assert.deepEqual(finding.validation_errors, [], item.name);
    assert.ok(finding.concept_fit_validation_errors.length > 0, item.name);
  }
  const uncertain = audit.validateCandidateSourceAuditOutput({ batch,
    output: validOutput(batch, 'UNCERTAIN') });
  assert.equal(uncertain.findings[0].concept_fit.state, 'UNCERTAIN');
  assert.deepEqual(uncertain.findings[0].concept_fit_validation_errors, []);
});

test('concept-fit output contract rejects undeclared keys at every container level', () => {
  const batch = plannedBatch(fixture());
  const mutations = [output => { output.extra = true; },
    output => { output.findings[0].extra = true; },
    output => { output.findings[0].concept_fit.extra = true; },
    output => { output.findings[0].field_support[0].extra = true; },
    output => { output.findings[0].field_support[0].citations[0].extra = true; },
    output => { output.findings[0].source_findings.push({ kind: 'OTHER', value: 'UNKNOWN',
      citations: [], extra: true }); },
    output => { output.audit_proposals.push({ proposal_kind: 'NORMALISED_CANDIDATE_VALUE',
      candidate_id: batch.candidates[0].candidate_id, proposed_value: batch.candidates[0].value,
      field_support: [], consideration_components: [], extra: true }); },
    output => { output.audit_proposals.push({ proposal_kind: 'NORMALISED_CANDIDATE_VALUE',
      candidate_id: batch.candidates[0].candidate_id, proposed_value: batch.candidates[0].value,
      field_support: [], consideration_components: [{ component_key: 'cash', economic_chain_id: 'cash',
        counting_role: 'COUNT_ONCE', citations: [], extra: true }] }); }];
  for (const mutate of mutations) {
    const output = validOutput(batch);
    mutate(output);
    assert.throws(() => audit.validateCandidateSourceAuditOutput({ batch, output }),
      /SOURCE_AUDIT_OUTPUT_SCHEMA_INVALID/);
  }
});

test('Phase 2 audit remains byte-stable and is NOT_CHECKED at review time', () => {
  const snapshot = fixture();
  const profile = audit.PHASE2_CANDIDATE_SOURCE_AUDIT_PROFILE;
  const batch = audit.planCandidateSourceAuditBatches({ analysis_snapshot: snapshot,
    target_candidate_ids: snapshot.candidates.map(row => row.candidate_id), profile,
    rendered_prompt_byte_count: () => 1 })[0];
  const output = validOutput(batch);
  output.findings.forEach(finding => delete finding.concept_fit);
  const bundle = audit.buildCandidateSourceAuditBundle({ analysis_snapshot: snapshot, batches: [batch],
    outputs: [output], profile, rendered_prompt_byte_count: () => 1 });
  const before = JSON.stringify({ snapshot, bundle });
  const review = projectCandidateSourceAuditForReview({ analysis_snapshot: snapshot,
    candidate_source_audit: bundle, selected_proposals: snapshot.candidates.map(candidateRow => ({
      candidate_id: candidateRow.candidate_id, revision_id: `revision:${candidateRow.candidate_id}`,
      proposed_value: candidateRow.value, clarification_state: 'NONE', is_original_revision: true })) });
  assert.ok(review.item_diagnostics.every(row => row.original_concept_fit.state === 'NOT_CHECKED'));
  assert.equal(JSON.stringify({ snapshot, bundle }), before);
});

test('planner and provider use the same complete concept-fit prompt byte count', async () => {
  const snapshot = fixture();
  const profile = audit.PHASE2_CONCEPT_FIT_SOURCE_AUDIT_PROFILE;
  const batch = audit.planCandidateSourceAuditBatches({ analysis_snapshot: snapshot,
    target_candidate_ids: snapshot.candidates.map(row => row.candidate_id), profile,
    rendered_prompt_byte_count: candidateBatch => candidateSourceAuditRenderedPromptByteCount({
      analysis_snapshot: snapshot, profile, batch: candidateBatch }) })[0];
  const request = { purpose: 'candidate-source-audit', contract_version: profile.contract_version,
    source_audit_profile: structuredClone(profile), prompt: structuredClone(SOURCE_AUDIT_PROMPT),
    base_analysis_snapshot_id: snapshot.analysis_snapshot_id,
    base_analysis_snapshot_digest: contentId('candidate-source-audit-base-snapshot', snapshot),
    target_scope: 'ORIGINAL_CANDIDATE_PROPOSALS', ...structuredClone(batch) };
  request.request_digest = modelRequestDigest(request);
  let renderedPrompt;
  const rawProvider = createCodexCliModelProvider({ transport: async input => {
    renderedPrompt = input.stdin;
    const result = validOutput(batch);
    const lines = [{ type: 'thread.started', thread_id: 'thread:fit' }, { type: 'turn.started' },
      { type: 'item.completed', item: { type: 'agent_message', text: JSON.stringify(result) } },
      { type: 'turn.completed', usage: { input_tokens: 1, cached_input_tokens: 0,
        cache_write_input_tokens: 0, output_tokens: 1, reasoning_output_tokens: 0 } }];
    return { exitCode: 0, stdout: lines.map(JSON.stringify).join('\n'), stderr: '' };
  }, nativeFinalReader: async (_path, _maximum, result) => {
    const message = result.stdout.split(/\r?\n/).filter(Boolean).map(JSON.parse)
      .find(event => event.type === 'item.completed' && event.item?.type === 'agent_message');
    return { state: 'PRESENT', text: message.item.text };
  } });
  await rawProvider.complete(request);
  assert.equal(Buffer.byteLength(renderedPrompt, 'utf8'),
    candidateSourceAuditRenderedPromptByteCount({ analysis_snapshot: snapshot, profile, batch }));
});
