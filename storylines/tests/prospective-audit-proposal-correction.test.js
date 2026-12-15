'use strict';
const test = require('node:test'), assert = require('node:assert/strict'), crypto = require('node:crypto');
const { contentId } = require('../lib/storylines/phase0-analysis');
const { verifyQuotation, createRevisionId } = require('../lib/storylines/phase1a-analysis');
const { modelRequestDigest } = require('../lib/storylines/phase1a-model-provider');
const audit = require('../lib/storylines/phase1c-candidate-source-audit');
const { prepareProspectiveAuditProposalCorrection: prepare } = require('../lib/server/prospective-audit-proposal-correction');
const seal = (kind, body, key) => ({ [key]: contentId(kind, body), ...body });
function fixture(mutate = () => {}, proseSupport = true, incompleteOriginal = false) {
  const profile = require('../lib/storylines/phase2-dedicated-meeting-owner-profile').DEDICATED_MEETING_OWNER_PROCESS_PROFILE;
  const text = 'On October 28, Adviser delivered its oral opinion to Board that the consideration was fair financially, subject to assumptions, subsequently confirmed in writing.';
  const unit = { document_id: 'synthetic', start_byte: 0, end_byte: Buffer.byteLength(text), text,
    text_sha256: crypto.createHash('sha256').update(text).digest('hex') };
  unit.source_unit_id = 'source-unit:' + crypto.createHash('sha256').update(`synthetic:0:${unit.end_byte}`).digest('hex');
  const value = { opinion_date: 'October 28', relative_time: null, adviser: 'Adviser', recipient: 'Board',
    subject: 'Consideration', disclosed_conclusion: 'Fair financially', opinion_form: 'ORAL_CONFIRMED_IN_WRITING',
    written_opinion_date: null, delivery_state: 'EXPRESSLY_DELIVERED', qualifications: [], advice_reference: null };
  const fullValue = structuredClone(value);
  if (incompleteOriginal) Object.assign(value, { opinion_date: null, recipient: null, opinion_form: null,
    disclosed_conclusion: 'Consideration received was fair' });
  const cb = { concept_id: 'adviser.opinion', value, document_id: unit.document_id,
    source_unit_id: unit.source_unit_id, evidence: verifyQuotation(unit, text), producer_model_run_id: 'model-run:original',
    extraction_profile_id: profile.profile_id, extraction_profile_version: profile.version };
  const candidate = { ...cb, candidate_id: contentId('candidate', cb), disposition: 'review_queue', review_state: 'PROPOSED',
    route_provenance: { model_run_id: cb.producer_model_run_id } };
  const revision = { candidate_id: candidate.candidate_id, occurrence_id: 'occurrence:synthetic', proposed_value: value,
    disposition: 'review_queue', review_state: 'PROPOSED', revision_id: createRevisionId(candidate, 'occurrence:synthetic') };
  const section_manifest = seal('ordered-section-manifest', { units: [{ sequence_index: 0,
    source_unit_id: unit.source_unit_id, document_id: unit.document_id, start_byte: 0,
    end_byte: unit.end_byte, text_sha256: unit.text_sha256 }] }, 'section_manifest_id');
  const original_model_records = proseSupport ? [require('../lib/storylines/phase1a-analysis').createCompletedModelRunRecord({
    analysis_run_id: 'analysis-run:test', purpose: 'source-unit-extraction',
    request: { purpose: 'source-unit-extraction', source_unit: unit, extraction_profile: profile,
      section_manifest_id: section_manifest.section_manifest_id },
    response: { provider: 'offline-test', model: 'fixture', parameters: {}, usage: { input_tokens: 0, output_tokens: 0, cost_usd: 0 },
      output: { candidates: [{ concept_id: candidate.concept_id, value }], unresolved_references: [] } },
    prompt_template_digest: 'fixture', extraction_profile_version: profile.version,
    source_unit_digest: unit.text_sha256, started_at_ms: 0, completed_at_ms: 1
  })] : undefined;
  const snapshot = seal('analysis-snapshot', { analysis_run_id: 'analysis-run:test', extraction_profile: profile,
    source_units: [unit], candidates: [candidate], revisions: [revision], section_manifest,
    ...(proseSupport ? { model_runs: original_model_records.map(({model_run_id, purpose, request_digest, response_digest}) =>
      ({ model_run_id, purpose, request_digest, response_digest })) } : {}) }, 'analysis_snapshot_id');
  const ap = proseSupport ? audit.PHASE2_PROSE_SUPPORT_SOURCE_AUDIT_PROFILE : audit.PHASE2_CONCEPT_FIT_SOURCE_AUDIT_PROFILE;
  const [batch] = audit.planCandidateSourceAuditBatches({ analysis_snapshot: snapshot, profile: ap, target_candidate_ids: [candidate.candidate_id],
    original_model_records,
    rendered_prompt_byte_count: b => require('../lib/storylines/phase1c-candidate-source-audit-runner')
      .candidateSourceAuditRenderedPromptByteCount({ analysis_snapshot: snapshot, profile: ap, batch: b }) });
  const citations = [{ source_unit_id: unit.source_unit_id, quotation: text }];
  const rows = v => audit.candidateSourceAuditValuePointers(v).map(json_pointer => ({ json_pointer, origin: 'CANDIDATE_QUOTATION', citations }));
  const proposed_value = { ...fullValue, qualifications: ['Subject to assumptions'] };
  const output = { audit_batch_id: batch.audit_batch_id, target_process_profile_binding: batch.target_process_profile_binding,
    findings: [{ candidate_id: candidate.candidate_id, field_support: rows(value), source_findings: [],
      concept_fit: { state: 'SUPPORTED', reason: 'Express oral opinion with later written confirmation.', citations } }],
    audit_proposals: [{ proposal_kind: 'NORMALISED_CANDIDATE_VALUE', candidate_id: candidate.candidate_id,
      proposed_value, field_support: rows(proposed_value), consideration_components: [] }] };
  mutate(output);
  if (incompleteOriginal) Object.assign(output.findings[0].field_support.find(row => row.json_pointer === '/disclosed_conclusion'),
    { origin: 'UNSUPPORTED', citations: [] });
  const prior_audit = audit.buildCandidateSourceAuditBundle({ analysis_snapshot: snapshot, batches: [batch], outputs: [output],
    profile: ap, original_model_records, rendered_prompt_byte_count: b => require('../lib/storylines/phase1c-candidate-source-audit-runner')
      .candidateSourceAuditRenderedPromptByteCount({ analysis_snapshot: snapshot, profile: ap, batch: b }) });
  const request = { purpose: 'candidate-source-audit', source_audit_profile: ap,
    prompt: proseSupport ? require('../lib/storylines/phase1c-candidate-source-audit').PROSE_SUPPORT_SOURCE_AUDIT_PROMPT
      : require('../lib/storylines/phase1c-candidate-source-audit-runner').SOURCE_AUDIT_PROMPT,
    target_scope: prior_audit.target_scope, base_analysis_snapshot_id: snapshot.analysis_snapshot_id,
    base_analysis_snapshot_digest: prior_audit.base_analysis_snapshot_digest, ...batch };
  request.request_digest = modelRequestDigest(request);
  const raw_response = { provider: 'offline-test', model: 'fixture', output };
  const model_run = seal('candidate-source-audit-model-run', { status: 'COMPLETED', audit_batch_id: batch.audit_batch_id,
    request, request_digest: request.request_digest, raw_response, response_digest: contentId('model-response', raw_response) }, 'model_run_id');
  return { snapshot, prior_audit, model_run, candidate_id: candidate.candidate_id, revision_id: revision.revision_id,
    proposal_id: prior_audit.audit_proposals[0].audit_proposal_id,
    target_profile: require('../lib/storylines/phase2-oral-confirmation-profile').ORAL_CONFIRMATION_PROCESS_PROFILE,
    ...(proseSupport ? { original_model_records } : {}) };
}

test('prospective opinion qualification preserves original failure and requires independent review', () => {
  const input = fixture(), before = structuredClone(input), correction = prepare(input);
  assert.deepEqual(input, before);
  assert.equal(correction.state, 'SOURCE_REVIEW_REQUIRED');
  assert.equal(correction.provider_calls, 0);
  assert.equal(correction.application, false);
  assert.equal(correction.human_acceptance, false);
  assert.equal(correction.proposed_value.written_opinion_date, null);
  assert.deepEqual(correction.proposed_value, input.prior_audit.audit_proposals[0].proposed_value);
  assert.deepEqual(correction.prior_audit, input.prior_audit);
  assert.deepEqual(correction.prior_audit.audit_proposals[0].validation_errors, ['SOURCE_AUDIT_PROPOSAL_VALUE_INVALID']);
  assert.equal(correction.original_proposal_diagnostic.state, 'INCOMPLETE');
  assert.equal(correction.target_value_complete, true);
  const review = { version: 'ordered-source-repair-review/1', state: 'SOURCE_REVIEWED_NOT_ACCEPTED',
    correction_id: correction.correction_id, request_digest: correction.request_digest, response_digest: correction.response_digest,
    reviewed_operations: [{ candidate_id: input.candidate_id, field: 'prospective_audit_proposal', status: 'SOURCE_SUPPORTED',
      evidence_span_ids: correction.evidence.map(e => e.evidence_span_id), explanation: 'Synthetic complete value review.' }],
    reviewer_kind: 'INDEPENDENT_AGENT_SOURCE_REVIEW', human_acceptance: false, publication: false };
  const selected = require('../lib/server/draft-correction-selection').prepareDraftCorrectionSelection({snapshot: input.snapshot,
    correction, source_review: review, expected_review_id: contentId('draft-correction-source-review', review)});
  assert.deepEqual(selected.records[0].checks, { structural: 'PASS', model: 'NOT_CHECKED', human: 'NOT_REVIEWED' });
  assert.deepEqual(selected.records[0].target_profile, input.target_profile);
  assert.deepEqual(input, before);
});

test('missing original fields and unsupported conclusion remain recorded, not excused by proposed completeness', () => {
  const input = fixture(() => {}, true, true), before = structuredClone(input);
  const correction = prepare(input);
  assert.deepEqual(input, before);
  assert.equal(correction.original_candidate_diagnostic.state, 'INCOMPLETE');
  assert.equal(correction.original_value.opinion_form, null);
  assert.equal(correction.original_value.opinion_date, null);
  assert.equal(correction.original_value.recipient, null);
  assert.equal(correction.original_value.disclosed_conclusion, 'Consideration received was fair');
  assert(correction.original_candidate_issues[0].issue_codes.includes('FIELD_SUPPORT_INCOMPLETE'));
  assert(correction.prior_audit.field_support_assessments[0].field_support.some(row => row.origin === 'UNSUPPORTED'));
  assert.deepEqual(correction.original_dispositions, { candidate: 'review_queue', revision: 'review_queue' });
  assert.equal(correction.state, 'SOURCE_REVIEW_REQUIRED');
  assert.equal(correction.source_support, 'INDEPENDENT_REVIEW_REQUIRED');
});

test('missing proof, extra errors, duplicate proposals and malformed values refuse', () => {
  for (const mutate of [
    o => o.audit_proposals[0].field_support.shift(),
    o => { o.audit_proposals[0].field_support[0].origin = 'UNSUPPORTED'; o.audit_proposals[0].field_support[0].citations = []; },
    o => { o.audit_proposals[0].field_support[0].citations = [{ source_unit_id: 'foreign', quotation: 'Foreign' }]; },
    o => o.audit_proposals.push(structuredClone(o.audit_proposals[0])),
    o => { o.audit_proposals[0].proposed_value.opinion_form = 'ORAL'; },
    o => { o.audit_proposals[0].proposed_value.written_opinion_date = 'October 28'; },
    o => { o.audit_proposals[0].proposed_value.recipient = null; },
    o => { o.audit_proposals[0].proposed_value.extra = true; },
    o => { o.findings[0].field_support[0].citations = [{ source_unit_id: 'foreign', quotation: 'Foreign' }]; }
  ]) assert.throws(() => prepare(fixture(mutate)));
});

test('changed old bindings, source, target profile and saved qualifications refuse', () => {
  for (const mutate of [
    x => { x.target_profile = require('../lib/storylines/phase2-dedicated-meeting-owner-profile').DEDICATED_MEETING_OWNER_PROCESS_PROFILE; },
    x => { x.target_profile.concepts['adviser.opinion'].semantics += 'changed'; },
    x => { x.proposal_id = 'foreign'; },
    x => { x.revision_id = 'foreign'; },
    x => { x.snapshot.source_units[0].text += 'changed'; },
    x => { delete x.original_model_records; },
    x => { x.original_model_records[0].response.output.candidates = []; },
    x => { x.prior_audit.audit_proposals[0].validation_errors = []; },
    x => { x.model_run.raw_response.output.audit_proposals[0].proposed_value.qualifications = []; }
  ]) { const input = structuredClone(fixture()); mutate(input); assert.throws(() => prepare(input)); }
});

test('resealed old prompt and response substitutions cannot replace original checked records', () => {
  for (const mutate of [
    x => { x.model_run.request.prompt = { text: 'changed' }; },
    x => { x.model_run.request.target_scope = 'changed'; },
    x => { x.model_run.raw_response.output.audit_proposals[0].proposed_value.qualifications = []; },
    x => { x.model_run.raw_response.output.audit_proposals[0].proposed_value.advice_reference = { kind: 'SOURCE_ANCHOR',
      concept_id: 'adviser.advice', document_id: 'foreign', source_unit_id: 'foreign', evidence_span_id: 'foreign' }; }
  ]) {
    const input = structuredClone(fixture()); mutate(input);
    input.model_run.request.request_digest = modelRequestDigest(input.model_run.request);
    input.model_run.request_digest = input.model_run.request.request_digest;
    input.model_run.response_digest = contentId('model-response', input.model_run.raw_response);
    const { model_run_id, ...body } = input.model_run;
    input.model_run = seal('candidate-source-audit-model-run', body, 'model_run_id');
    assert.throws(() => prepare(input));
  }
});

function consumerFixture() {
  const seed = fixture(), snapshot = structuredClone(seed.snapshot), unit = snapshot.source_units[0];
  const first = snapshot.candidates[0];
  const secondBody = { ...first, value: { ...first.value, recipient: null, opinion_date: null,
    opinion_form: null, disclosed_conclusion: 'Consideration received was fair' } };
  delete secondBody.candidate_id;
  const candidateId = value => contentId('candidate', Object.fromEntries(Object.entries(value)
    .filter(([key]) => !['disposition', 'review_state', 'route_provenance'].includes(key))));
  const second = { ...secondBody, candidate_id: candidateId(secondBody) };
  const otherBody = { ...first, concept_id: 'contact.event', value: {
    contact_date: 'October 28', relative_time: null, actors: ['Adviser', 'Board'],
    contact_form: 'Oral presentation', subject: 'Opinion presentation', conditions: [], related_event_references: [] } };
  delete otherBody.candidate_id;
  const other = { ...otherBody, candidate_id: candidateId(otherBody) };
  snapshot.candidates = [first, second, other];
  snapshot.revisions = snapshot.candidates.map(candidate => {
    const occurrence_id = contentId('occurrence', { candidate_id: candidate.candidate_id });
    return { candidate_id: candidate.candidate_id, occurrence_id, proposed_value: candidate.value,
      evidence_span_id: candidate.evidence.evidence_span_id,
      disposition: 'review_queue', review_state: 'PROPOSED', revision_id: createRevisionId(candidate, occurrence_id) };
  });
  snapshot.transaction_id = contentId('transaction', { fixture: 'opinion-consumer' });
  snapshot.documents = [{ document_id: unit.document_id, canonical_sha256: unit.text_sha256,
    canonical_byte_derivation: { canonical_byte_length: Buffer.byteLength(unit.text) } }];
  const range = { range_id: 'range:background', range_key: 'BACKGROUND', scope_role: 'BACKGROUND',
    start_byte: 0, end_byte: unit.end_byte, text_sha256: unit.text_sha256 };
  const { section_manifest_id, ...manifest } = snapshot.section_manifest;
  Object.assign(manifest, { document_id: unit.document_id, ranges: [range],
    source_scope: { state: 'SELECTED_RANGES_ONLY', whole_document_complete: false, selected_range_ids: [range.range_id] },
    unit_provenance: [{ source_unit_id: unit.source_unit_id,
      range_ref: { range_id: range.range_id, range_key: 'BACKGROUND', scope_role: 'BACKGROUND' } }] });
  snapshot.section_manifest = seal('ordered-section-manifest', manifest, 'section_manifest_id');
  snapshot.source_scope = { state: 'PARTIAL', basis: 'SELECTED_STRUCTURAL_RANGES', whole_filing_complete: false,
    document_id: unit.document_id, selected_source_unit_ids: [unit.source_unit_id], selected_ranges: [range] };
  const original = seed.original_model_records[0];
  const original_model_records = [require('../lib/storylines/phase1a-analysis').createCompletedModelRunRecord({
    analysis_run_id: snapshot.analysis_run_id, purpose: original.purpose,
    request: { ...original.request, request_digest: undefined, section_manifest_id: snapshot.section_manifest.section_manifest_id },
    response: { ...original.response, output: { candidates: snapshot.candidates.map(c => ({ concept_id: c.concept_id, value: c.value })), unresolved_references: [] } },
    prompt_template_digest: original.prompt_template_digest, extraction_profile_version: snapshot.extraction_profile.version,
    source_unit_digest: unit.text_sha256, started_at_ms: 0, completed_at_ms: 1
  })];
  delete original_model_records[0].request.request_digest;
  snapshot.model_runs = original_model_records.map(({model_run_id, purpose, request_digest, response_digest}) =>
    ({ model_run_id, purpose, request_digest, response_digest }));
  delete snapshot.analysis_snapshot_id;
  snapshot.analysis_snapshot_id = contentId('analysis-snapshot', snapshot);
  const profile = audit.PHASE2_PROSE_SUPPORT_SOURCE_AUDIT_PROFILE;
  const runner = require('../lib/storylines/phase1c-candidate-source-audit-runner');
  const rendered_prompt_byte_count = batch => runner.candidateSourceAuditRenderedPromptByteCount({ analysis_snapshot: snapshot, profile, batch });
  const batches = audit.planCandidateSourceAuditBatches({ analysis_snapshot: snapshot, profile, original_model_records,
    target_candidate_ids: snapshot.candidates.map(c => c.candidate_id), rendered_prompt_byte_count });
  assert.equal(batches.length, 1);
  const batch = batches[0], citations = [{ source_unit_id: unit.source_unit_id, quotation: unit.text }];
  const support = value => audit.candidateSourceAuditValuePointers(value).map(json_pointer => ({ json_pointer, origin: 'CANDIDATE_QUOTATION', citations }));
  const proposed = seed.prior_audit.audit_proposals[0].proposed_value;
  const output = { audit_batch_id: batch.audit_batch_id, target_process_profile_binding: batch.target_process_profile_binding,
    findings: snapshot.candidates.map(c => ({ candidate_id: c.candidate_id, source_findings: [],
      field_support: support(c.value).map(row => c === second && row.json_pointer === '/disclosed_conclusion'
        ? { ...row, origin: 'UNSUPPORTED', citations: [] } : row),
      concept_fit: { state: 'SUPPORTED', reason: 'Synthetic source review.', citations } })),
    audit_proposals: [first, second].map(c => ({ proposal_kind: 'NORMALISED_CANDIDATE_VALUE',
      candidate_id: c.candidate_id, proposed_value: structuredClone(proposed),
      field_support: support(proposed), consideration_components: [] })) };
  const prior_audit = audit.buildCandidateSourceAuditBundle({ analysis_snapshot: snapshot, profile, batches, outputs: [output],
    original_model_records, rendered_prompt_byte_count });
  const request = runner.buildCandidateSourceAuditRequest({ analysis_snapshot: snapshot, profile, batch });
  const raw_response = { provider: 'offline-test', model: 'fixture', output };
  const model_run = seal('candidate-source-audit-model-run', { status: 'COMPLETED', audit_batch_id: batch.audit_batch_id,
    request, request_digest: request.request_digest, raw_response, response_digest: contentId('model-response', raw_response) }, 'model_run_id');
  const inputs = [first, second].map(c => ({ snapshot, prior_audit, model_run, original_model_records,
    candidate_id: c.candidate_id, revision_id: snapshot.revisions.find(r => r.candidate_id === c.candidate_id).revision_id,
    proposal_id: prior_audit.audit_proposals.find(p => p.candidate_id === c.candidate_id).audit_proposal_id,
    target_profile: seed.target_profile }));
  const read_scope = { schema: 'storylines-read-scope/1.0.0', scope_kind: 'ANALYSIS_RUN',
    read_scope: { analysis_run_id: snapshot.analysis_run_id }, transaction_id: snapshot.transaction_id,
    analysis_snapshot_id: snapshot.analysis_snapshot_id, status: 'ready', release: null, facts: [],
    proposals: snapshot.candidates.map(c => ({ candidate_id: c.candidate_id, concept_id: c.concept_id, value: c.value,
      disposition: c.disposition, review_state: c.review_state, evidence_span_ids: [c.evidence.evidence_span_id],
      revisions: snapshot.revisions.filter(r => r.candidate_id === c.candidate_id) })) };
  const base_input = { snapshot, read_scope, canonical_bytes: Buffer.from(unit.text),
    background_scope: require('../lib/storylines/ordinary-background-record-scope').classifyOrdinaryBackgroundRecordScope({ analysis_snapshot: snapshot }),
    evidence_catalog: [{ ...first.evidence, schema: 'storylines-scoped-evidence/1.0.0', read_scope: read_scope.read_scope }] };
  return { inputs, base_input, unrelated_id: other.candidate_id };
}

test('cold synthetic application preserves split opinions, old holds and unrelated records without merging', () => {
  const { inputs, base_input, unrelated_id } = consumerFixture();
  const m = require('../lib/server/draft-correction-selection');
  const facts = require('../lib/server/combined-fact-account').createCombinedFactAccount(base_input);
  assert.equal(facts.records.length, 3, JSON.stringify(facts.held_records));
  base_input.model_assessments = facts.records.map(row => ({ source_account_id: facts.source_account_id,
    record_ref: row.record_ref, state: 'UNRESOLVED', assessment_id: contentId('assessment', row.record_ref) }));
  const originalFacts = require('../lib/server/combined-fact-account').createCombinedFactAccount(base_input);
  const before = JSON.stringify({ inputs, base_input });
  const selections = inputs.map(input => {
    const correction = prepare(input);
    const source_review = { version: 'ordered-source-repair-review/1', state: 'SOURCE_REVIEWED_NOT_ACCEPTED',
      correction_id: correction.correction_id, request_digest: correction.request_digest, response_digest: correction.response_digest,
      reviewed_operations: [{ candidate_id: input.candidate_id, field: 'prospective_audit_proposal', status: 'SOURCE_SUPPORTED',
        evidence_span_ids: correction.evidence.map(e => e.evidence_span_id), explanation: 'Independent synthetic whole-value review.' }],
      reviewer_kind: 'INDEPENDENT_AGENT_SOURCE_REVIEW', human_acceptance: false, publication: false };
    return m.prepareDraftCorrectionSelection({ snapshot: input.snapshot, correction, source_review,
      expected_review_id: contentId('draft-correction-source-review', source_review) });
  });
  const source_review_ids = selections.map(s => s.source_review_id);
  const applied = m.applyDraftCorrectionSelections({ base_input, selections, source_review_ids });
  assert.equal(JSON.stringify({ inputs, base_input }), before);
  assert.equal(applied.fact_account.records.length, 3);
  const unchanged = structuredClone(originalFacts.records.find(r => r.record_ref.record_id === unrelated_id));
  unchanged.history_reference.source_account_id = applied.fact_account.source_account_id;
  assert.deepEqual(applied.fact_account.records.find(r => r.record_ref.record_id === unrelated_id), unchanged);
  const opinions = applied.fact_account.records.filter(r => r.record_ref.concept_id === 'adviser.opinion');
  assert.equal(opinions.length, 2);
  assert.equal(new Set(opinions.map(r => r.record_ref.occurrence_id)).size, 2);
  for (const row of opinions) {
    assert.equal(row.record.value.written_opinion_date, null);
    assert.equal(row.checks.model.state, 'NOT_CHECKED');
    assert.equal(row.checks.human.state, 'NOT_REVIEWED');
    assert.equal(row.draft_correction_lineage.original_checks.model.state, 'UNRESOLVED');
    assert.equal(row.draft_correction_lineage.target_profile.version, '2.15.0');
  }
  assert.throws(() => m.applyDraftCorrectionSelections({ base_input, selections: [selections[0], selections[0]],
    source_review_ids: [source_review_ids[0], source_review_ids[0]] }), /DUPLICATE_TARGET/);
  assert.throws(() => prepare({ ...inputs[0], revision_id: inputs[1].revision_id }));
  const child = require('node:child_process').spawnSync(process.execPath, ['-e', `
    const fs=require('node:fs'),m=require('./lib/server/draft-correction-selection');
    const x=JSON.parse(fs.readFileSync(0,'utf8'));x.base_input.canonical_bytes=Buffer.from(x.base_input.canonical_bytes.data);
    process.stdout.write(JSON.stringify(m.applyDraftCorrectionSelections(x)));
  `], { cwd: require('node:path').resolve(__dirname, '..'), input: JSON.stringify({ base_input, selections, source_review_ids }),
    encoding: 'utf8', timeout: 30000, maxBuffer: 4 * 1024 * 1024 });
  assert.equal(child.status, 0, child.stderr);
  assert.deepEqual(JSON.parse(child.stdout), applied);
});
