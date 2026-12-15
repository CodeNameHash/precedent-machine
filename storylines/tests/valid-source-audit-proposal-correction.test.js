'use strict';
const test = require('node:test'), assert = require('node:assert/strict'), crypto = require('node:crypto');
const { contentId } = require('../lib/storylines/phase0-analysis');
const { verifyQuotation, createRevisionId } = require('../lib/storylines/phase1a-analysis');
const { modelRequestDigest } = require('../lib/storylines/phase1a-model-provider');
const audit = require('../lib/storylines/phase1c-candidate-source-audit');
const { prepareValidSourceAuditProposalCorrection: prepare } = require('../lib/server/valid-source-audit-proposal-correction');
const seal = (kind, body, key) => ({ [key]: contentId(kind, body), ...body });
function fixture(mutate = () => {}, proseSupport = false, example = {}) {
  const profile = example.profile || require('../lib/storylines/phase2-aggregate-process-profile').AGGREGATE_PROCESS_PROFILE;
  const text = example.text || 'In February 2019, Company and Partner announced a joint venture. Company received cash and a 50% interest in the entity.';
  const unit = { document_id: 'synthetic', start_byte: 0, end_byte: Buffer.byteLength(text), text,
    text_sha256: crypto.createHash('sha256').update(text).digest('hex') };
  unit.source_unit_id = 'source-unit:' + crypto.createHash('sha256').update(`synthetic:0:${unit.end_byte}`).digest('hex');
  const value = example.value || { event_date: 'February 2019', relative_time: null, actors: ['Company', 'Partner'],
    subject: 'Joint venture', description: 'Company received cash and an interest.', conditions: [],
    related_event_references: [], proposal_response_category: null, proposal_response_stated_reason: null };
  const cb = { concept_id: example.concept_id || 'process.material_event', value, document_id: unit.document_id,
    source_unit_id: unit.source_unit_id, evidence: verifyQuotation(unit, text), producer_model_run_id: 'model-run:original',
    extraction_profile_id: profile.profile_id, extraction_profile_version: profile.version };
  const candidate = { ...cb, candidate_id: contentId('candidate', cb), disposition: 'resolved', review_state: 'PROPOSED',
    route_provenance: { model_run_id: cb.producer_model_run_id } };
  const revision = { candidate_id: candidate.candidate_id, occurrence_id: 'occurrence:synthetic', proposed_value: value,
    disposition: 'resolved', review_state: 'PROPOSED', revision_id: createRevisionId(candidate, 'occurrence:synthetic') };
  if (example.held) for (const row of [candidate, revision]) {
    row.disposition = 'review_queue'; row.disposition_reason = example.held;
  }
  const candidates = [candidate], revisions = [revision];
  for (const ownerQuote of [example.owner, example.other_owner].filter(Boolean)) {
    const ownerBody = { ...cb, concept_id: 'meeting.occurrence', value: {
      meeting_date: null, meeting_label: 'Company and Partner meeting shortly thereafter'
    }, evidence: verifyQuotation(unit, ownerQuote) };
    const owner = { ...ownerBody, candidate_id: contentId('candidate', ownerBody), review_state: 'PROPOSED',
      disposition: 'review_queue', disposition_reason: 'KNOWN_CONCEPT_INADEQUATE_PROOF',
      route_provenance: { model_run_id: cb.producer_model_run_id } };
    candidates.push(owner);
    if (example.resolved_owner) {
      owner.disposition = 'resolved'; delete owner.disposition_reason;
    }
    revisions.push({ candidate_id: owner.candidate_id, occurrence_id: 'occurrence:owner', proposed_value: owner.value,
      disposition: owner.disposition, ...(owner.disposition_reason ? { disposition_reason: owner.disposition_reason } : {}), review_state: 'PROPOSED',
      revision_id: createRevisionId(owner, 'occurrence:owner') });
  }
  const section_manifest = seal('ordered-section-manifest', { units: [{ sequence_index: 0,
    source_unit_id: unit.source_unit_id, document_id: unit.document_id, start_byte: 0,
    end_byte: unit.end_byte, text_sha256: unit.text_sha256 }] }, 'section_manifest_id');
  const range = { range_id: 'range:background', range_key: 'BACKGROUND', scope_role: 'BACKGROUND',
    start_byte: 0, end_byte: unit.end_byte, text_sha256: unit.text_sha256 };
  if (example.consumer) {
    for (const row of revisions) {
      row.occurrence_id = contentId('occurrence', { candidate_id: row.candidate_id });
      row.revision_id = createRevisionId(candidates.find(c => c.candidate_id === row.candidate_id), row.occurrence_id);
      row.evidence_span_id = candidates.find(c => c.candidate_id === row.candidate_id).evidence.evidence_span_id;
    }
    delete section_manifest.section_manifest_id;
    Object.assign(section_manifest, { document_id: unit.document_id, ranges: [range],
      source_scope: { state: 'SELECTED_RANGES_ONLY', whole_document_complete: false, selected_range_ids: [range.range_id] },
      unit_provenance: [{ source_unit_id: unit.source_unit_id,
        range_ref: { range_id: range.range_id, range_key: 'BACKGROUND', scope_role: 'BACKGROUND' } }] });
    section_manifest.section_manifest_id = contentId('ordered-section-manifest', section_manifest);
  }
  const original_model_records = proseSupport ? [require('../lib/storylines/phase1a-analysis').createCompletedModelRunRecord({
    analysis_run_id: 'analysis-run:test', purpose: 'source-unit-extraction',
    request: { purpose: 'source-unit-extraction', source_unit: unit, extraction_profile: profile,
      section_manifest_id: section_manifest.section_manifest_id },
    response: { provider: 'offline-test', model: 'fixture', parameters: {}, usage: { input_tokens: 0, output_tokens: 0, cost_usd: 0 },
      output: { candidates: candidates.map(c => ({ concept_id: c.concept_id, value: c.value })), unresolved_references: [] } },
    prompt_template_digest: 'fixture', extraction_profile_version: profile.version,
    source_unit_digest: unit.text_sha256, started_at_ms: 0, completed_at_ms: 1
  })] : undefined;
  const snapshot = seal('analysis-snapshot', { analysis_run_id: 'analysis-run:test', extraction_profile: profile,
    source_units: [unit], candidates, revisions, section_manifest,
    ...(example.consumer ? { transaction_id: 'transaction:fixture',
      documents: [{ document_id: unit.document_id, canonical_sha256: unit.text_sha256,
        canonical_byte_derivation: { canonical_byte_length: unit.end_byte } }],
      source_scope: { state: 'PARTIAL', basis: 'SELECTED_STRUCTURAL_RANGES', whole_filing_complete: false,
        document_id: unit.document_id, selected_source_unit_ids: [unit.source_unit_id], selected_ranges: [range] } } : {}),
    ...(proseSupport ? { model_runs: original_model_records.map(({model_run_id, purpose, request_digest, response_digest}) =>
      ({ model_run_id, purpose, request_digest, response_digest })) } : {}) }, 'analysis_snapshot_id');
  const ap = proseSupport ? audit.PHASE2_PROSE_SUPPORT_SOURCE_AUDIT_PROFILE : audit.PHASE2_CONCEPT_FIT_SOURCE_AUDIT_PROFILE;
  const [batch] = audit.planCandidateSourceAuditBatches({ analysis_snapshot: snapshot, profile: ap, target_candidate_ids: candidates.map(c => c.candidate_id),
    original_model_records,
    rendered_prompt_byte_count: b => require('../lib/storylines/phase1c-candidate-source-audit-runner')
      .candidateSourceAuditRenderedPromptByteCount({ analysis_snapshot: snapshot, profile: ap, batch: b }) });
  const citations = [{ source_unit_id: unit.source_unit_id, quotation: text }];
  const rows = v => audit.candidateSourceAuditValuePointers(v).map(json_pointer => ({ json_pointer, origin: 'CANDIDATE_QUOTATION', citations }));
  const proposed_value = example.proposed ? example.proposed({ value, unit, candidates })
    : { ...value, description: 'Company received cash and a 50% interest in the entity.' };
  const output = { audit_batch_id: batch.audit_batch_id, target_process_profile_binding: batch.target_process_profile_binding,
    findings: candidates.map(c => ({ candidate_id: c.candidate_id, field_support: rows(c.value), source_findings: [],
      concept_fit: { state: 'SUPPORTED', reason: example.concept_id ? 'Express source activity.' : 'Express joint venture.', citations } })),
    audit_proposals: [{ proposal_kind: 'NORMALISED_CANDIDATE_VALUE', candidate_id: candidate.candidate_id,
      proposed_value, field_support: rows(proposed_value), consideration_components: [] }] };
  mutate(output);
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
    ...(proseSupport ? { original_model_records } : {}) };
}
test('audit2.7 description-only proposal preserves its prose-support request and original records', () => {
  const input = fixture(() => {}, true), before = structuredClone(input);
  const correction = prepare(input);
  assert.deepEqual(input, before);
  assert.equal(correction.original_model_run.request.source_audit_profile.version, '2.7.0');
  assert.equal(correction.proposed_value.description, 'Company received cash and a 50% interest in the entity.');
  assert.equal(correction.application, false);
  assert.equal(correction.provider_calls, 0);
  const review = { version: 'ordered-source-repair-review/1', state: 'SOURCE_REVIEWED_NOT_ACCEPTED',
    correction_id: correction.correction_id, request_digest: correction.request_digest, response_digest: correction.response_digest,
    reviewed_operations: [{ candidate_id: input.candidate_id, field: 'valid_audit_proposal', status: 'SOURCE_SUPPORTED',
      evidence_span_ids: correction.evidence.map(e => e.evidence_span_id), explanation: 'The source states the full interest.' }],
    reviewer_kind: 'INDEPENDENT_AGENT_SOURCE_REVIEW', human_acceptance: false, publication: false };
  const select = candidateCorrection => require('../lib/server/draft-correction-selection').prepareDraftCorrectionSelection({
    snapshot: input.snapshot, correction: candidateCorrection, source_review: review,
    expected_review_id: contentId('draft-correction-source-review', review) });
  const selected = select(correction);
  assert.deepEqual(selected.records[0].value, correction.proposed_value);
  assert.deepEqual(selected.records[0].checks, { structural: 'PASS', model: 'NOT_CHECKED', human: 'NOT_REVIEWED' });
  const altered = structuredClone(correction);
  altered.original_model_records[0].response.output.candidates = [];
  assert.throws(() => select(altered));
});
test('audit2.7 refuses resealed prompt, profile and scope substitutions', () => {
  for (const change of [
    r => { r.prompt = require('../lib/storylines/phase1c-candidate-source-audit-runner').SOURCE_AUDIT_PROMPT; },
    r => { r.source_audit_profile = audit.PHASE2_CONCEPT_FIT_SOURCE_AUDIT_PROFILE; },
    r => { r.target_scope = 'ORIGINAL_CANDIDATES_AND_WHOLE_SECTION_OMISSIONS'; }
  ]) {
    const input = fixture(() => {}, true); change(input.model_run.request);
    input.model_run.request.request_digest = modelRequestDigest(input.model_run.request);
    input.model_run.request_digest = input.model_run.request.request_digest;
    const { model_run_id, ...body } = input.model_run;
    input.model_run = seal('candidate-source-audit-model-run', body, 'model_run_id');
    assert.throws(() => prepare(input), /VALID_PROPOSAL_REQUEST_CHANGED/);
  }
});
test('audit2.7 requires unchanged original extraction records for source-window reconstruction', () => {
  for (const change of [
    x => { delete x.original_model_records; },
    x => { x.original_model_records[0].response.output.candidates = []; }
  ]) {
    const input = fixture(() => {}, true); change(input);
    assert.throws(() => prepare(input), /SOURCE_AUDIT_ORIGINAL_RESULTS_INVALID/);
  }
});
test('valid full-value narrative proposal preserves original audit and requires independent review', () => {
  const input = fixture(), before = structuredClone(input), correction = prepare(input);
  assert(!Object.hasOwn(correction, 'original_model_records'));
  assert.deepEqual(prepare({ ...input, original_model_records: undefined }), correction);
  assert.deepEqual(input, before); assert.equal(correction.application, false); assert.equal(correction.provider_calls, 0);
  const review = { version: 'ordered-source-repair-review/1', state: 'SOURCE_REVIEWED_NOT_ACCEPTED',
    correction_id: correction.correction_id, request_digest: correction.request_digest, response_digest: correction.response_digest,
    reviewed_operations: [{ candidate_id: input.candidate_id, field: 'valid_audit_proposal', status: 'SOURCE_SUPPORTED',
      evidence_span_ids: correction.evidence.map(e => e.evidence_span_id), explanation: 'The complete source states the interest.' }],
    reviewer_kind: 'INDEPENDENT_AGENT_SOURCE_REVIEW', human_acceptance: false, publication: false };
  const selected = require('../lib/server/draft-correction-selection').prepareDraftCorrectionSelection({ snapshot: input.snapshot,
    correction, source_review: review, expected_review_id: contentId('draft-correction-source-review', review) });
  assert.deepEqual(selected.records[0].value, correction.proposed_value);
  assert.deepEqual(selected.records[0].checks, { structural: 'PASS', model: 'NOT_CHECKED', human: 'NOT_REVIEWED' });
});
test('unsupported fields, unrelated changes, duplicated proposals and missing support refuse', () => {
  for (const change of [
    o => { o.audit_proposals[0].proposed_value.actors = ['Other']; },
    o => { o.audit_proposals[0].proposed_value.event_date = 'March 2020'; },
    o => { o.audit_proposals[0].proposed_value.related_event_references = [{ candidate_id: 'foreign' }]; },
    o => o.audit_proposals.push(structuredClone(o.audit_proposals[0])),
    o => o.audit_proposals[0].field_support.shift(),
    o => { o.audit_proposals[0].field_support[0].origin = 'UNSUPPORTED'; o.audit_proposals[0].field_support[0].citations = []; }
  ]) assert.throws(() => prepare(fixture(change)));
});
test('resealed changed model output cannot replace the retained audit proposal', () => {
  const input = fixture();
  input.model_run.raw_response.output.audit_proposals[0].proposed_value.description = 'A different narrative.';
  const { model_run_id, ...body } = input.model_run;
  body.response_digest = contentId('model-response', body.raw_response);
  input.model_run = seal('candidate-source-audit-model-run', body, 'model_run_id');
  assert.throws(() => prepare(input));
  const source = fixture();
  source.snapshot.source_units[0].text = source.snapshot.source_units[0].text.replace('50%', '60%');
  const { analysis_snapshot_id, ...sb } = source.snapshot;
  source.snapshot = seal('analysis-snapshot', sb, 'analysis_snapshot_id');
  assert.throws(() => prepare(source));
});
test('complete request reconstruction refuses resealed profile, prompt and scope substitutions', () => {
  for (const change of [
    r => { r.source_audit_profile = { version: 'foreign', instructions: 'changed' }; },
    r => { r.prompt = { instructions: 'changed' }; },
    r => { r.target_scope = 'FOREIGN'; }
  ]) {
    const input = fixture(); change(input.model_run.request);
    input.model_run.request.request_digest = modelRequestDigest(input.model_run.request);
    input.model_run.request_digest = input.model_run.request.request_digest;
    const { model_run_id, ...body } = input.model_run;
    input.model_run = seal('candidate-source-audit-model-run', body, 'model_run_id');
    assert.throws(() => prepare(input), /VALID_PROPOSAL_REQUEST_CHANGED/);
  }
});
test('partial audit, stale original output, held candidate and changed source refuse', () => {
  for (const change of [
    x => { x.prior_audit.coverage.missing_candidate_ids = [x.candidate_id]; },
    x => { x.prior_audit.field_support_assessments = []; },
    x => { x.model_run.raw_response.output.audit_proposals[0].proposed_value.description = 'Forged'; },
    x => { x.snapshot.candidates[0].disposition = 'review_queue'; },
    x => { x.snapshot.source_units[0].text = 'Wrong source'; }
  ]) { const input = fixture(); change(input); assert.throws(() => prepare(input)); }
});
test('resealing cannot conceal incomplete coverage or release numeric proof holds', () => {
  for (const change of [
    x => { x.prior_audit.coverage.missing_candidate_ids = [x.candidate_id]; },
    x => { x.prior_audit.field_support_assessments = []; },
    x => { x.prior_audit.field_support_assessments.push(structuredClone(x.prior_audit.field_support_assessments[0])); }
  ]) {
    const input = fixture(); change(input);
    const { candidate_source_audit_id, ...body } = input.prior_audit;
    input.prior_audit = seal('candidate-source-audit', body, 'candidate_source_audit_id');
    assert.throws(() => prepare(input), /VALID_PROPOSAL_FULL_AUDIT_REQUIRED/);
  }
  for (const held of [true, false]) {
    const input = fixture();
    if (held) input.snapshot.candidates[0].disposition = 'review_queue';
    else input.snapshot.candidates[0].concept_id = 'process.consideration_calculation';
    const { analysis_snapshot_id, ...body } = input.snapshot;
    input.snapshot = seal('analysis-snapshot', body, 'analysis_snapshot_id');
    assert.throws(() => prepare(input), held ? /VALID_PROPOSAL_HELD_CANDIDATE/ : /VALID_PROPOSAL_COMPOSITION_OR_PROOF_REVIEW_REQUIRED/);
  }
  const input = fixture();
  input.snapshot.revisions[0].disposition = 'review_queue';
  const { analysis_snapshot_id, ...body } = input.snapshot;
  input.snapshot = seal('analysis-snapshot', body, 'analysis_snapshot_id');
  assert.throws(() => prepare(input), /VALID_PROPOSAL_HELD_REVISION/);
});

function wholeValueFixture(kind, change = () => {}, overrides = {}) {
  const profile = require('../lib/storylines/phase2-dedicated-meeting-owner-profile').DEDICATED_MEETING_OWNER_PROCESS_PROFILE;
  const contact = { contact_date: 'March 2018', relative_time: null, actors: ['Company', 'Partner'],
    contact_form: 'conversation', subject: 'Continue discussions', conditions: [], related_event_references: [] };
  const examples = {
    continuation: { concept_id: 'contact.event', text: 'In March 2018, Company told Partner it would be better to continue discussions after completion and integration of Target.',
      value: contact, proposed: ({ value }) => ({ ...value,
        subject: 'Company preferred continuing discussions after completion and integration of Target.' }), pointer: '/subject' },
    conditional: { concept_id: 'contact.event', text: 'In March 2018, Company told Partner that if Partner wanted to pursue a transaction, a higher price would be required.',
      value: contact, proposed: ({ value }) => ({ ...value,
        subject: 'If Partner wanted to pursue a transaction, a higher price would be required.' }), pointer: '/subject' },
    standstill: { concept_id: 'process.signing', text: 'On October 10, 2020, Company and Partner executed the NDA with mutual employee non-solicitation and a 180-day standstill applying only to Partner.',
      value: { signing_date: 'October 10, 2020', relative_time: null, parties: ['Company', 'Partner'],
        agreement_name: 'NDA', conditions: ['Mutual employee non-solicitation', 'A mutual 180-day standstill'], related_event_references: [] },
      proposed: ({ value }) => ({ ...value, conditions: ['Mutual employee non-solicitation', 'A 180-day standstill applying only to Partner'] }), pointer: '/conditions/1' },
    meeting: { concept_id: 'process.material_event', text: 'Shortly thereafter, Company met with Partner to discuss products and markets.',
      owner: 'Shortly thereafter, Company met with Partner to discuss products and markets.', held: 'PROCESS_REFERENCE_UNRESOLVED',
      value: { event_date: null, relative_time: 'Shortly thereafter', actors: ['Company', 'Partner'], subject: 'Products and markets',
        description: 'Company and Partner discussed products and markets.', conditions: [], related_event_references: [],
        proposal_response_category: null, proposal_response_stated_reason: null, occurrence_scope: 'MEETING_DETAIL', meeting_reference: null },
      proposed: ({ value, candidates }) => ({ ...value, meeting_reference: { kind: 'CANDIDATE', concept_id: 'meeting.occurrence',
        candidate_id: candidates[1].candidate_id, evidence_span_id: candidates[1].evidence.evidence_span_id } }) }
  };
  const example = examples[kind]; assert(example);
  return fixture(output => {
    if (kind === 'meeting') output.findings[0].concept_fit.state = 'UNCERTAIN';
    else {
      const row = output.findings[0].field_support.find(r => r.json_pointer === example.pointer);
      row.origin = 'UNSUPPORTED'; row.citations = [];
    }
    change(output);
  }, true, { ...example, profile, ...overrides });
}
function selectWholeValue(input, correction, alterReview = () => {}) {
  const review = { version: 'ordered-source-repair-review/1', state: 'SOURCE_REVIEWED_NOT_ACCEPTED',
    correction_id: correction.correction_id, request_digest: correction.request_digest, response_digest: correction.response_digest,
    reviewed_operations: [{ candidate_id: input.candidate_id, field: 'valid_audit_proposal', status: 'SOURCE_SUPPORTED',
      evidence_span_ids: correction.evidence.map(e => e.evidence_span_id),
      explanation: 'The complete synthetic source supports the replacement, including its limits and unknowns.' }],
    reviewer_kind: 'INDEPENDENT_AGENT_SOURCE_REVIEW', human_acceptance: false, publication: false };
  alterReview(review);
  return require('../lib/server/draft-correction-selection').prepareDraftCorrectionSelection({ snapshot: input.snapshot,
    correction, source_review: review, expected_review_id: contentId('draft-correction-source-review', review) });
}
function consumerInput(input) {
  const snapshot = input.snapshot, unit = snapshot.source_units[0];
  const read_scope = { schema: 'storylines-read-scope/1.0.0', scope_kind: 'ANALYSIS_RUN',
    read_scope: { analysis_run_id: snapshot.analysis_run_id }, transaction_id: snapshot.transaction_id,
    analysis_snapshot_id: snapshot.analysis_snapshot_id, status: 'ready', release: null, facts: [],
    proposals: snapshot.candidates.map(c => ({ candidate_id: c.candidate_id, concept_id: c.concept_id,
      value: c.value, disposition: c.disposition, review_state: c.review_state,
      evidence_span_ids: [c.evidence.evidence_span_id], revisions: snapshot.revisions.filter(r => r.candidate_id === c.candidate_id) })) };
  return { snapshot, read_scope, canonical_bytes: Buffer.from(unit.text),
    background_scope: require('../lib/storylines/ordinary-background-record-scope').classifyOrdinaryBackgroundRecordScope({ analysis_snapshot: snapshot }),
    evidence_catalog: [...new Map(snapshot.candidates.map(c => [c.evidence.evidence_span_id,
      { ...c.evidence, schema: 'storylines-scoped-evidence/1.0.0', read_scope: read_scope.read_scope }])).values()] };
}
test('WHOLE_VALUE consumer preserves old findings and refuses extraction or audit-held dependencies', () => {
  const m = require('../lib/server/draft-correction-selection');
  const input = wholeValueFixture('continuation', () => {}, { consumer: true });
  const selection = selectWholeValue(input, prepare({ ...input, correction_scope: 'WHOLE_VALUE' }));
  const args = { base_input: consumerInput(input), selections: [selection], source_review_ids: [selection.source_review_id] };
  const before = structuredClone(input);
  const applied = m.applyDraftCorrectionSelections(args);
  assert.deepEqual(input, before);
  assert.equal(applied.fact_account.records[0].checks.model.state, 'NOT_CHECKED');
  assert.equal(applied.fact_account.records[0].checks.human.state, 'NOT_REVIEWED');
  assert.deepEqual(applied.fact_account.records[0].record.value, selection.records[0].value);
  const held = wholeValueFixture('meeting', () => {}, { consumer: true });
  const heldSelection = selectWholeValue(held, prepare({ ...held, correction_scope: 'WHOLE_VALUE' }));
  assert.throws(() => m.applyDraftCorrectionSelections({ base_input: consumerInput(held), selections: [heldSelection],
    source_review_ids: [heldSelection.source_review_id] }), /DRAFT_CORRECTION_DEPENDENCY_HELD/);
  const linked = wholeValueFixture('continuation', () => {}, { consumer: true, resolved_owner: true,
    owner: 'Company told Partner', proposed: ({ value, candidates }) => ({ ...value, subject: 'Completion and integration of Target.',
      related_event_references: [{ kind: 'CANDIDATE', concept_id: 'meeting.occurrence', candidate_id: candidates[1].candidate_id,
        evidence_span_id: candidates[1].evidence.evidence_span_id }] }) });
  const linkedSelection = selectWholeValue(linked, prepare({ ...linked, correction_scope: 'WHOLE_VALUE' }));
  const base_input = consumerInput(linked), facts = require('../lib/server/combined-fact-account').createCombinedFactAccount(base_input);
  const target = facts.records.find(r => r.record_ref.record_id === linked.snapshot.candidates[1].candidate_id);
  for (const state of ['UNRESOLVED', 'CONFLICTING']) {
    base_input.model_assessments = [{ source_account_id: facts.source_account_id, record_ref: target.record_ref,
      state, assessment_id: 'test-assessment:' + state }];
    assert.throws(() => m.applyDraftCorrectionSelections({ base_input, selections: [linkedSelection],
      source_review_ids: [linkedSelection.source_review_id] }), /DRAFT_CORRECTION_DEPENDENCY_HELD/);
  }
});
test('WHOLE_VALUE keeps old description-only correction identities unchanged', () => {
  assert.equal(prepare(fixture()).correction_id,
    'valid-source-audit-proposal-correction:1f53cdba27df47c69603692a5d2808697b463e8ba30e9f85f35b22274f590b0b');
  assert.equal(prepare(fixture(() => {}, true)).correction_id,
    'valid-source-audit-proposal-correction:042c9caecf1e8582e5fd30550e9f59ce3910ba77944baf0c8772d6a5d1b61f4b');
  assert.throws(() => prepare({ ...fixture(), correction_scope: 'UNRESTRICTED' }));
});
for (const kind of ['continuation', 'conditional', 'standstill', 'meeting']) {
  test(`WHOLE_VALUE ${kind} preserves the historical finding and requires a separate draft source review`, () => {
    const input = wholeValueFixture(kind), before = structuredClone(input);
    assert.deepEqual(input.prior_audit.audit_proposals[0].validation_errors, []);
    const finding = input.prior_audit.field_support_assessments.find(f => f.candidate_id === input.candidate_id);
    assert.equal(kind === 'meeting' ? finding.concept_fit.state : finding.evidence_state,
      kind === 'meeting' ? 'UNCERTAIN' : 'PARTIAL');
    assert.throws(() => prepare(input));
    const correction = prepare({ ...input, correction_scope: 'WHOLE_VALUE' });
    assert.equal(correction.version, 'valid-source-audit-proposal-correction/2');
    assert.equal(correction.correction_scope, 'WHOLE_VALUE');
    assert.deepEqual(correction.proposed_value, input.prior_audit.audit_proposals[0].proposed_value);
    assert.deepEqual(correction.prior_audit, before.prior_audit);
    assert.equal(correction.provider_calls, 0); assert.equal(correction.application, false);
    const selection = selectWholeValue(input, correction);
    assert.equal(selection.state, 'DRAFT'); assert.equal(selection.fact_acceptance, false);
    assert.deepEqual(selection.records[0].target_profile, input.snapshot.extraction_profile);
    assert.deepEqual(selection.records[0].value, correction.proposed_value);
    assert.deepEqual(selection.records[0].checks, { structural: 'PASS', model: 'NOT_CHECKED', human: 'NOT_REVIEWED' });
    assert.throws(() => selectWholeValue(input, correction, r => { r.reviewed_operations[0].evidence_span_ids = []; }));
    if (kind === 'meeting') {
      const owner = input.snapshot.candidates[1];
      assert.equal(owner.value.meeting_date, null); assert.equal(owner.disposition, 'review_queue');
      assert.equal(selection.records.length, 1);
      assert.equal(selection.records[0].value.event_date, null);
      assert.equal(selection.records[0].value.meeting_reference.candidate_id, owner.candidate_id);
      assert.equal(correction.prior_audit.candidates[1].disposition, 'review_queue');
    }
    assert.deepEqual(input, before);
  });
}
test('WHOLE_VALUE rejects unsupported replacement leaves, duplicate proposals and changed owner evidence', () => {
  for (const change of [
    o => { o.audit_proposals[0].field_support[0].origin = 'UNSUPPORTED'; o.audit_proposals[0].field_support[0].citations = []; },
    o => { o.audit_proposals[0].field_support.pop(); },
    o => { o.audit_proposals.push(structuredClone(o.audit_proposals[0])); }
  ]) assert.throws(() => prepare({ ...wholeValueFixture('continuation', change), correction_scope: 'WHOLE_VALUE' }));
  for (const key of ['candidate_id', 'evidence_span_id']) {
    const prefix = key === 'candidate_id' ? 'candidate:' : 'evidence-span:';
    const input = wholeValueFixture('meeting', o => {
      o.audit_proposals[0].proposed_value.meeting_reference[key] = prefix + 'a'.repeat(64);
    });
    assert.deepEqual(input.prior_audit.audit_proposals[0].validation_errors, []);
    assert.throws(() => prepare({ ...input, correction_scope: 'WHOLE_VALUE' }));
  }
  const owner = 'Shortly thereafter, Company met with Partner to discuss products and markets.';
  const other = 'Earlier, Company met with Other to discuss financing.';
  const wrongOwner = wholeValueFixture('meeting', () => {}, {
    text: `${owner} ${other}`, other_owner: other,
    proposed: ({ value, candidates }) => ({ ...value, meeting_reference: {
      kind: 'CANDIDATE', concept_id: 'meeting.occurrence', candidate_id: candidates[2].candidate_id,
      evidence_span_id: candidates[1].evidence.evidence_span_id
    } })
  });
  assert.deepEqual(wrongOwner.prior_audit.audit_proposals[0].validation_errors, []);
  assert.throws(() => prepare({ ...wrongOwner, correction_scope: 'WHOLE_VALUE' }));
});
test('WHOLE_VALUE cannot release a numeric or unrelated original hold', () => {
  for (const reason of ['REPORTED_OCCURRENCE_COMPARISON', 'KNOWN_CONCEPT_INADEQUATE_PROOF']) {
    const input = wholeValueFixture('continuation', () => {}, { held: reason });
    assert.deepEqual(input.prior_audit.candidates, input.snapshot.candidates);
    assert.deepEqual(input.model_run.request.candidates, input.snapshot.candidates);
    assert.deepEqual(input.prior_audit.audit_proposals[0].validation_errors, []);
    assert.throws(() => prepare({ ...input, correction_scope: 'WHOLE_VALUE' }), /VALID_PROPOSAL_HELD_CANDIDATE/);
  }
  const text = 'The proposed price represented approximately 19% premium to the closing price on May 6, 2021.';
  const value = { calculation_kind: 'PREMIUM', subject: 'Premium', inputs: [], formula: null,
    result_amount: '19', result_unit: 'PERCENT', result_currency: null, result_basis: null,
    conversion_inputs: [], conversion_formula: null, result_origin: 'SOURCE_REPORTED', related_event_references: [],
    reported_result_text: text, reported_result_clause: text, reported_comparison_text: 'the closing price on May 6, 2021' };
  for (const held of [undefined, 'REPORTED_OCCURRENCE_COMPARISON']) {
    const input = fixture(() => {}, true, {
      profile: require('../lib/storylines/phase2-dedicated-meeting-owner-profile').DEDICATED_MEETING_OWNER_PROCESS_PROFILE,
      concept_id: 'process.consideration_calculation', text, value, held,
      proposed: ({ value }) => ({ ...value, subject: 'Premium to the May 6, 2021 closing price' })
    });
    assert.deepEqual(input.prior_audit.candidates, input.snapshot.candidates);
    assert.deepEqual(input.model_run.request.candidates, input.snapshot.candidates);
    assert.deepEqual(input.prior_audit.audit_proposals[0].validation_errors, []);
    assert.throws(() => prepare({ ...input, correction_scope: 'WHOLE_VALUE' }),
      held ? /VALID_PROPOSAL_HELD_CANDIDATE/ : /VALID_PROPOSAL_COMPOSITION_OR_PROOF_REVIEW_REQUIRED/);
  }
});
