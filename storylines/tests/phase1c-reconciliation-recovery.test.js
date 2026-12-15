const test = require('node:test');
const assert = require('node:assert/strict');

const { createMemoryPhase1AStore, createPhase1AAnalysis } = require('../lib/storylines/phase1a-analysis');
const { createModelProvider } = require('../lib/storylines/phase1a-model-provider');
const { PROCESS_EXTRACTION_PROFILE } = require('../lib/storylines/phase1c-process-profile');
const { PHASE2_PROCESS_PROFILE } = require('../lib/storylines/phase2-process-profile');
const { DISCLOSURE_PROCESS_PROFILE } = require('../lib/storylines/phase2-disclosure-profile');
const { sha256 } = require('../lib/storylines/utf8-coordinates');
const { createOrderedSectionFixture, createOrderedSectionSourceCore } = require('./helpers/phase1c-ordered-section-fixture');

const LEGACY_PROCESS_CONTRACT = 'storylines-codex-cli-process-output/1.0.0';

function fixtureFor(text) {
  const fixture = createOrderedSectionFixture({ paragraphCount: 1 });
  fixture.paragraphs = [text];
  fixture.bytes = Buffer.from(text, 'utf8');
  fixture.document.canonical_sha256 = sha256(fixture.bytes);
  fixture.document.canonical_byte_derivation.canonical_byte_length = fixture.bytes.length;
  fixture.source_units = [{ source_unit_id: 'reconciliation-unit:1', document_id: fixture.document.document_id,
    ordinal: 1, start_byte: 0, end_byte: fixture.bytes.length, text, text_sha256: sha256(fixture.bytes) }];
  fixture.orderedSection = { section_id: 'synthetic-section:reconciliation', document_id: fixture.document.document_id,
    start_byte: 0, end_byte: fixture.bytes.length, source_unit_ids: ['reconciliation-unit:1'], structural_segments: [] };
  return fixture;
}

function fixtureForUnits(texts) {
  const fixture = createOrderedSectionFixture({ paragraphCount: texts.length });
  fixture.paragraphs = texts;
  fixture.bytes = Buffer.from(texts.join('\n'), 'utf8');
  fixture.document.canonical_sha256 = sha256(fixture.bytes);
  fixture.document.canonical_byte_derivation.canonical_byte_length = fixture.bytes.length;
  let offset = 0;
  fixture.source_units = texts.map((text, index) => {
    const start_byte = offset;
    offset += Buffer.byteLength(text, 'utf8');
    const unit = { source_unit_id: `reconciliation-unit:${index + 1}`, document_id: fixture.document.document_id,
      ordinal: index + 1, start_byte, end_byte: offset, text, text_sha256: sha256(Buffer.from(text)) };
    offset += 1;
    return unit;
  });
  fixture.orderedSection = { section_id: 'synthetic-section:reconciliation',
    document_id: fixture.document.document_id, start_byte: 0, end_byte: fixture.bytes.length,
    source_unit_ids: fixture.source_units.map(unit => unit.source_unit_id),
    structural_segments: fixture.source_units.slice(0, -1).map(unit => ({ kind: 'separator',
      start_byte: unit.end_byte, end_byte: unit.end_byte + 1, text_sha256: sha256(Buffer.from('\n')) })) };
  return fixture;
}

function current(fields) {
  return Object.fromEntries(fields.map(field => [field, { origin: 'CURRENT_EVIDENCE', evidence_span_ids: [] }]));
}

async function runProcess(complete, key, profile = structuredClone(PROCESS_EXTRACTION_PROFILE),
  outputContract = LEGACY_PROCESS_CONTRACT) {
  const text = 'Pfizer base. Party 1 base. Pfizer terms. Party 1 terms. Meeting base. Meeting date context. Change base. Collective base. the following terms. meeting date.';
  const fixture = fixtureFor(text);
  const provider = createModelProvider({ provider: 'offline-test', model: key,
    parameters: { live_call: false, output_contract_version: outputContract }, complete,
    usageFor: () => ({ input_tokens: 1, output_tokens: 1, cost_usd: 0 }) });
  const store = createMemoryPhase1AStore();
  const analysis = createPhase1AAnalysis({ sourceCore: createOrderedSectionSourceCore(fixture), provider, store,
    extractionProfile: profile });
  const started = await analysis.startStorylineAnalysis({ transaction_id: fixture.transactionId,
    admission_set_id: fixture.admissionSetId, extraction_profile_id: profile.profile_id,
    idempotency_key: key, ordered_section: fixture.orderedSection });
  const result = await analysis.resumeStorylineAnalysis(started.analysis_run_id);
  return { analysis, result, snapshot: store.getSnapshot(result.analysis_snapshot_id) };
}

function extractionOutput() {
  return { candidates: [
    { concept_id: 'bid.proposal', value: { bidder: 'Pfizer', target: 'Metsera',
      proposal_date: '2025-09-08', consideration: null }, quotation: 'Pfizer base.',
    field_evidence: current(['bidder', 'target', 'proposal_date', 'consideration']) },
    { concept_id: 'bid.proposal', value: { bidder: 'Party 1', target: 'Metsera',
      proposal_date: '2025-09-08', consideration: null }, quotation: 'Party 1 base.',
    field_evidence: current(['bidder', 'target', 'proposal_date', 'consideration']) },
    { concept_id: 'process.pfizer_terms', value: { terms: '$50' }, quotation: 'Pfizer terms.',
      field_evidence: current(['terms']) },
    { concept_id: 'process.party_1_terms', value: { terms: '$91' }, quotation: 'Party 1 terms.',
      field_evidence: current(['terms']) },
    { concept_id: 'meeting.occurrence', value: { meeting_date: null, meeting_label: 'Meeting' },
      quotation: 'Meeting base.', field_evidence: current(['meeting_date', 'meeting_label']) },
    { concept_id: 'process.meeting_date_context', value: { date: '2025-09-08' },
      quotation: 'Meeting date context.', field_evidence: current(['date']) },
    { concept_id: 'bid.change', value: { change_date: '2025-09-08', prior_bid_reference: {
      kind: 'SOURCE_ANCHOR', concept_id: 'bid.proposal', quotation: 'Pfizer base.' },
    revised_bid_reference: null, change_type: 'OTHER', description: null }, quotation: 'Change base.',
    field_evidence: current(['change_date', 'prior_bid_reference', 'revised_bid_reference', 'change_type', 'description']) },
    { concept_id: 'bid.collective_offer_label', value: { label: 'Joint bids', member_bid_references: [
      { kind: 'SOURCE_ANCHOR', concept_id: 'bid.proposal', quotation: 'Pfizer base.' },
      { kind: 'SOURCE_ANCHOR', concept_id: 'bid.proposal', quotation: 'Party 1 base.' }
    ] }, quotation: 'Collective base.', field_evidence: current(['label', 'member_bid_references']) }
  ], unresolved_references: [
    { reference_text: 'the following terms', quotation: 'the following terms' },
    { reference_text: 'meeting date', quotation: 'meeting date' }
  ], proposed_coverage: { state: 'COMPLETE', concept_ids: ['bid.proposal', 'meeting.occurrence',
    'process.pfizer_terms', 'process.party_1_terms', 'process.meeting_date_context', 'bid.change',
    'bid.collective_offer_label'] } };
}

function legacyFieldEvidence(candidate, support, fields) {
  return Object.fromEntries(Object.keys(fields).map(field => [field,
    fields[field] === 'PRIOR_CONTEXT'
      ? { kind: 'PRIOR_CONTEXT', evidence_span_id: support.evidence_span_id }
      : { kind: 'CURRENT_EVIDENCE', evidence_span_id: candidate.evidence_span_id }]));
}

test('legacy reconciliation recovers independent groups and allows distinct targets for one reference', async () => {
  let rawResponse;
  let rawBefore;
  const run = await runProcess(async request => {
    if (request.purpose !== 'section-reconciliation') return extractionOutput();
    const ref = Object.fromEntries(request.work_items.map(item => [item.reference_text, item]));
    const byConcept = Object.fromEntries(request.evidence_index.map(item => [item.concept_id, item]));
    const bids = request.evidence_index.filter(item => item.concept_id === 'bid.proposal');
    const meeting = byConcept['meeting.occurrence'];
    rawResponse = { resolved_reference_ids: [ref['the following terms'].unresolved_reference_id,
      ref['meeting date'].unresolved_reference_id], clarifications: [
      ...bids.map((candidate, index) => {
        const support = byConcept[index === 0 ? 'process.pfizer_terms' : 'process.party_1_terms'];
        const revised_value = { ...candidate.value, consideration: index === 0 ? '$50' : '$91' };
        return { unresolved_reference_id: ref['the following terms'].unresolved_reference_id,
          candidate_id: candidate.candidate_id, revised_value,
          field_evidence: legacyFieldEvidence(candidate, support, {
            bidder: 'CURRENT_EVIDENCE', target: 'CURRENT_EVIDENCE', proposal_date: 'CURRENT_EVIDENCE',
            consideration: 'PRIOR_CONTEXT'
          }) };
      }),
      { unresolved_reference_id: ref['meeting date'].unresolved_reference_id,
        candidate_id: meeting.candidate_id,
        revised_value: { meeting_date: '2025-09-08', meeting_label: 'Meeting' },
        field_evidence: {
          meeting_date: { kind: 'CURRENT_EVIDENCE',
            evidence_span_id: byConcept['process.meeting_date_context'].evidence_span_id },
          meeting_label: { kind: 'CURRENT_EVIDENCE', evidence_span_id: meeting.evidence_span_id }
        } }
    ], links: [] };
    rawBefore = structuredClone(rawResponse);
    return rawResponse;
  }, 'legacy-reconciliation-recovery');
  assert.equal(run.result.status, 'ready');
  assert.deepEqual(rawResponse, rawBefore);
  const clarifications = run.snapshot.revisions.filter(revision => revision.prior_revision_id);
  assert.equal(clarifications.length, 2);
  assert.ok(clarifications.every(revision => revision.reconciliation_normalization_version === '1.0.0'));
  assert.ok(clarifications.every(revision => revision.declared_field_evidence));
  const byText = Object.fromEntries(run.snapshot.unresolved_references.map(reference => [reference.reference_text, reference]));
  assert.equal(byText['the following terms'].state, 'RESOLVED');
  assert.equal(byText['meeting date'].state, 'UNRESOLVED');
  assert.equal(run.snapshot.reconciliation_issues.length, 1);
  assert.equal(run.snapshot.reconciliation_issues[0].code, 'CURRENT_EVIDENCE_NOT_CANDIDATE_PRIMARY');
});

test('conflicting duplicate rows for one reference and candidate reject the entire group', async () => {
  const run = await runProcess(async request => {
    if (request.purpose !== 'section-reconciliation') return extractionOutput();
    const reference = request.work_items.find(item => item.reference_text === 'the following terms');
    const candidate = request.evidence_index.find(item => item.concept_id === 'bid.proposal');
    const support = request.evidence_index.find(item => item.concept_id === 'process.pfizer_terms');
    const row = consideration => ({ unresolved_reference_id: reference.unresolved_reference_id,
      candidate_id: candidate.candidate_id, revised_value: { ...candidate.value, consideration },
      field_evidence: legacyFieldEvidence(candidate, support, { bidder: 'CURRENT_EVIDENCE',
        target: 'CURRENT_EVIDENCE', proposal_date: 'CURRENT_EVIDENCE', consideration: 'PRIOR_CONTEXT' }) });
    return { resolved_reference_ids: [reference.unresolved_reference_id],
      clarifications: [row('$50'), row('$51')], links: [] };
  }, 'conflicting-reconciliation-rows');
  assert.equal(run.result.status, 'ready');
  assert.equal(run.snapshot.revisions.some(revision => revision.prior_revision_id), false);
  assert.equal(run.snapshot.unresolved_references.find(reference => reference.reference_text === 'the following terms').state,
    'UNRESOLVED');
  assert.equal(run.snapshot.reconciliation_issues[0].code, 'CONFLICTING_DUPLICATE_CLARIFICATION');
});

test('an out-of-batch resolved ID remains a fatal batch error', async () => {
  const run = await runProcess(async request => request.purpose === 'section-reconciliation'
    ? { resolved_reference_ids: ['unresolved-reference:outside'], clarifications: [], links: [] }
    : extractionOutput(), 'outside-batch-reconciliation');
  assert.equal(run.result.status, 'partial');
  assert.equal(run.analysis.store.getRun(run.result.analysis_run_id).failure.message,
    'RECONCILIATION_REFERENCE_OUTSIDE_BATCH');
});

test('contract 1.1 isolates an invalid candidate-bound group and keeps independent repairs', async () => {
  const run = await runProcess(async request => {
    if (request.purpose !== 'section-reconciliation') {
      const output = extractionOutput();
      output.candidates.push({ concept_id: 'exclusivity.request', quotation: 'Change base.', value: {
        request_date: null, requester: 'Party 1', counterparty: 'Metsera', scheduled_end_at: null,
        related_bid_reference: { kind: 'SOURCE_ANCHOR', concept_id: 'bid.proposal', quotation: 'missing bid' }
      }, field_evidence: current(['request_date', 'requester', 'counterparty', 'scheduled_end_at', 'related_bid_reference']) });
      return output;
    }
    const owner = request.evidence_index.find(row => row.concept_id === 'exclusivity.request');
    const bound = request.work_items.find(row => row.related_candidate_id === owner.candidate_id);
    const meeting = request.evidence_index.find(row => row.concept_id === 'meeting.occurrence');
    const separate = request.work_items.find(row => row.reference_text === 'meeting date');
    const row = (candidate, reference) => ({ candidate_id: candidate.candidate_id,
      unresolved_reference_id: reference.unresolved_reference_id, revised_value: candidate.value,
      field_evidence: current(Object.keys(candidate.value)) });
    const ownRow = row(owner, bound);
    const bid = request.evidence_index.find(item => item.concept_id === 'bid.proposal');
    ownRow.revised_value = { ...owner.value, related_bid_reference: { kind: 'PRIOR_CONTEXT',
      candidate_id: bid.candidate_id, concept_id: bid.concept_id, evidence_span_id: bid.evidence_span_id } };
    ownRow.field_evidence.related_bid_reference = { origin: 'PRIOR_CONTEXT', evidence_span_ids: [bid.evidence_span_id] };
    return { resolved_reference_ids: [bound.unresolved_reference_id, separate.unresolved_reference_id],
      clarifications: [ownRow, row(meeting, bound), row(meeting, separate)], links: [] };
  }, 'canonical-reference-group-isolation', structuredClone(PROCESS_EXTRACTION_PROFILE),
  'storylines-codex-cli-process-output/1.1.0');
  assert.equal(run.result.status, 'ready');
  const revisions = run.snapshot.revisions.filter(row => row.prior_revision_id);
  assert.equal(revisions.length, 1);
  assert.equal(run.snapshot.candidates.find(row => row.candidate_id === revisions[0].candidate_id).concept_id,
    'meeting.occurrence');
  assert.equal(run.snapshot.reconciliation_issues.length, 1,
    JSON.stringify(run.snapshot.reconciliation_issues.map(row => row.code)));
  assert.equal(run.snapshot.reconciliation_issues[0].code, 'RECONCILIATION_CLARIFICATION_INVALID');
  assert.equal(run.snapshot.reconciliation_issues[0].normalization_version, null);
  assert.equal(run.snapshot.unresolved_references.find(row => row.related_candidate_id).state, 'UNRESOLVED');
  assert.equal(run.snapshot.unresolved_references.find(row => row.reference_text === 'meeting date').state, 'RESOLVED');
});

test('current process contracts isolate same-span attendance repairs and keep an independent repair', async () => {
  for (const [version, profile] of [
    ['2.0.0', PHASE2_PROCESS_PROFILE],
    ['2.1.0', DISCLOSURE_PROCESS_PROFILE]
  ]) {
    const run = await runProcess(async request => {
      if (request.purpose !== 'section-reconciliation') {
        const output = extractionOutput();
        if (version === '2.1.0') {
          for (const bid of output.candidates.filter(row => row.concept_id === 'bid.proposal')) {
            bid.value.source_binding_characterisation = null;
            bid.field_evidence.source_binding_characterisation = {
              origin: 'CURRENT_EVIDENCE', evidence_span_ids: []
            };
          }
        }
        output.candidates.push(...['Company management', 'Paul, Weiss', 'Piper Sandler', 'Morgan Stanley']
          .map(attendee_name => ({ concept_id: 'meeting.attendance', quotation: 'Meeting base.', value: {
            meeting_reference: null, attendee_name, attendee_role: null
          }, field_evidence: current(['meeting_reference', 'attendee_name', 'attendee_role']) })));
        output.proposed_coverage.concept_ids.push('meeting.attendance');
        return output;
      }
      const meeting = request.evidence_index.find(row => row.concept_id === 'meeting.occurrence');
      const attendances = request.evidence_index.filter(row => row.concept_id === 'meeting.attendance');
      const bound = request.work_items.find(row => row.related_candidate_id === attendances[0].candidate_id);
      const separate = request.work_items.find(row => row.reference_text === 'meeting date');
      const dateSupport = request.evidence_index.find(row => row.concept_id === 'process.meeting_date_context');
      const attendanceRows = attendances.map(candidate => ({
        unresolved_reference_id: bound.unresolved_reference_id,
        candidate_id: candidate.candidate_id,
        revised_value: { ...candidate.value, meeting_reference: { kind: 'PRIOR_CONTEXT',
          candidate_id: meeting.candidate_id, concept_id: meeting.concept_id,
          evidence_span_id: meeting.evidence_span_id } },
        field_evidence: {
          meeting_reference: { origin: 'PRIOR_CONTEXT', evidence_span_ids: [meeting.evidence_span_id] },
          attendee_name: { origin: 'CURRENT_EVIDENCE', evidence_span_ids: [] },
          attendee_role: { origin: 'CURRENT_EVIDENCE', evidence_span_ids: [] }
        }
      }));
      return { resolved_reference_ids: [bound.unresolved_reference_id, separate.unresolved_reference_id],
        clarifications: [...attendanceRows, {
          unresolved_reference_id: separate.unresolved_reference_id,
          candidate_id: meeting.candidate_id,
          revised_value: { ...meeting.value, meeting_date: '2025-09-08' },
          field_evidence: {
            meeting_date: { origin: 'PRIOR_CONTEXT', evidence_span_ids: [dateSupport.evidence_span_id] },
            meeting_label: { origin: 'CURRENT_EVIDENCE', evidence_span_ids: [] }
          }
        }], links: [] };
    }, `current-same-span-group-isolation-${version}`, structuredClone(profile),
    `storylines-codex-cli-process-output/${version}`);
    assert.equal(run.result.status, 'ready', version);
    assert.equal(run.snapshot.revisions.filter(row => row.prior_revision_id).length, 1, version);
    assert.equal(run.snapshot.reconciliation_issues.length, 4, version);
    assert.deepEqual([...new Set(run.snapshot.reconciliation_issues.map(row => row.code))].sort(),
      ['RECONCILIATION_CLARIFICATION_INVALID', 'RECONCILIATION_SUPPORT_INVALID'], version);
    const issueReferenceIds = new Set(run.snapshot.reconciliation_issues.map(row => row.unresolved_reference_id));
    assert.equal(run.snapshot.unresolved_references.find(row => issueReferenceIds.has(row.unresolved_reference_id)).state,
      'UNRESOLVED', version);
    assert.equal(run.snapshot.unresolved_references.find(row => row.reference_text === 'meeting date').state,
      'RESOLVED', version);
  }
});

test('process group isolation still refuses candidate IDs outside the supplied batch', async () => {
  for (const [version, profile] of [
    ['1.0.0', PROCESS_EXTRACTION_PROFILE],
    ['1.1.0', PROCESS_EXTRACTION_PROFILE],
    ['2.0.0', PHASE2_PROCESS_PROFILE],
    ['2.1.0', DISCLOSURE_PROCESS_PROFILE]
  ]) {
    const run = await runProcess(async request => {
      if (request.purpose !== 'section-reconciliation') {
        const output = extractionOutput();
        if (version === '2.1.0') {
          for (const bid of output.candidates.filter(row => row.concept_id === 'bid.proposal')) {
            bid.value.source_binding_characterisation = null;
            bid.field_evidence.source_binding_characterisation = {
              origin: 'CURRENT_EVIDENCE', evidence_span_ids: []
            };
          }
        }
        return output;
      }
      const referenceId = request.work_items[0].unresolved_reference_id;
      return { resolved_reference_ids: [referenceId], clarifications: [{
        unresolved_reference_id: referenceId, candidate_id: 'candidate:outside',
        revised_value: {}, field_evidence: {}
      }], links: [] };
    }, `candidate-outside-${version}`, structuredClone(profile),
    `storylines-codex-cli-process-output/${version}`);
    assert.equal(run.result.status, 'partial');
    assert.equal(run.analysis.store.getRun(run.result.analysis_run_id).failure.message,
      'RECONCILIATION_CANDIDATE_OUTSIDE_BATCH');
  }
});

async function runReferenceShape({ key, conceptId, revise, fieldEvidence }) {
  return runProcess(async request => {
    if (request.purpose !== 'section-reconciliation') return extractionOutput();
    const reference = request.work_items.find(item => item.reference_text === 'the following terms');
    const candidate = request.evidence_index.find(item => item.concept_id === conceptId);
    return { resolved_reference_ids: [reference.unresolved_reference_id], clarifications: [{
      unresolved_reference_id: reference.unresolved_reference_id, candidate_id: candidate.candidate_id,
      revised_value: revise(structuredClone(candidate.value)),
      field_evidence: fieldEvidence(candidate)
    }], links: [] };
  }, key);
}

test('legacy reference normalisation rejects wrong kinds and unknown scalar or array keys', async () => {
  const scalar = await runReferenceShape({ key: 'wrong-scalar-reference-shape', conceptId: 'bid.change',
    revise: value => ({ ...value, prior_bid_reference: { ...value.prior_bid_reference,
      kind: 'SOURCE_ANCHOR', quotation: 'Pfizer base.' } }),
    fieldEvidence: candidate => Object.fromEntries(Object.keys(candidate.value).map(field => [field,
      { kind: 'CURRENT_EVIDENCE', evidence_span_id: candidate.evidence_span_id }])) });
  assert.equal(scalar.result.status, 'ready');
  assert.equal(scalar.snapshot.reconciliation_issues.length, 1);
  assert.equal(scalar.snapshot.unresolved_references.find(row => row.reference_text === 'the following terms').state,
    'UNRESOLVED');

  const array = await runReferenceShape({ key: 'extra-array-reference-key',
    conceptId: 'bid.collective_offer_label', revise: value => ({ ...value,
      member_bid_references: value.member_bid_references.map((reference, index) => index === 0
        ? { kind: 'PRIOR_CONTEXT', candidate_id: reference.candidate_id, concept_id: reference.concept_id,
          evidence_span_id: reference.evidence_span_id, injected: true }
        : reference) }),
    fieldEvidence: candidate => ({
      label: { kind: 'CURRENT_EVIDENCE', evidence_span_id: candidate.evidence_span_id },
      member_bid_references: { kind: 'CURRENT_EVIDENCE', evidence_span_id: candidate.evidence_span_id }
    }) });
  assert.equal(array.result.status, 'ready');
  assert.equal(array.snapshot.reconciliation_issues.length, 1);
  assert.equal(array.snapshot.unresolved_references.find(row => row.reference_text === 'the following terms').state,
    'UNRESOLVED');
});

test('canonical references pass unchanged while canonical provenance rejects extra keys', async () => {
  const valid = await runReferenceShape({ key: 'canonical-reference-unchanged', conceptId: 'bid.change',
    revise: value => value,
    fieldEvidence: candidate => Object.fromEntries(Object.keys(candidate.value).map(field => [field,
      { origin: 'CURRENT_EVIDENCE', evidence_span_ids: [] }])) });
  assert.equal(valid.result.status, 'ready');
  assert.equal(valid.snapshot.reconciliation_issues.length, 0);
  assert.equal(valid.snapshot.unresolved_references.find(row => row.reference_text === 'the following terms').state,
    'RESOLVED');
  assert.equal(valid.snapshot.revisions.find(row => row.prior_revision_id)
    .proposed_value.prior_bid_reference.kind, 'SOURCE_ANCHOR');

  const extra = await runReferenceShape({ key: 'canonical-provenance-extra-key', conceptId: 'bid.change',
    revise: value => value,
    fieldEvidence: candidate => Object.fromEntries(Object.keys(candidate.value).map((field, index) => [field,
      index === 0 ? { origin: 'CURRENT_EVIDENCE', evidence_span_ids: [], injected: true }
        : { origin: 'CURRENT_EVIDENCE', evidence_span_ids: [] }])) });
  assert.equal(extra.result.status, 'ready');
  assert.equal(extra.snapshot.reconciliation_issues[0].code, 'RECONCILIATION_SUPPORT_INVALID');
  assert.equal(extra.snapshot.unresolved_references.find(row => row.reference_text === 'the following terms').state,
    'UNRESOLVED');
});

test('a partial snapshot preserves accepted reconciliation batches and resume produces the same final projection', async () => {
  const profile = structuredClone(PROCESS_EXTRACTION_PROFILE);
  profile.limits.max_reconciliation_batch_items = 1;
  let pause = true;
  let reconciliationCalls = 0;
  const run = await runProcess(async request => {
    if (request.purpose !== 'section-reconciliation') return extractionOutput();
    reconciliationCalls += 1;
    if (pause && reconciliationCalls === 2) throw new Error('CODEX_CLI_ABORTED');
    const reference = request.work_items[0];
    const candidate = request.evidence_index.find(item => item.concept_id === 'bid.proposal');
    const support = request.evidence_index.find(item => item.concept_id === 'process.pfizer_terms');
    return { resolved_reference_ids: [reference.unresolved_reference_id], clarifications: [{
      unresolved_reference_id: reference.unresolved_reference_id, candidate_id: candidate.candidate_id,
      revised_value: { ...candidate.value, consideration: '$50' },
      field_evidence: legacyFieldEvidence(candidate, support, { bidder: 'CURRENT_EVIDENCE',
        target: 'CURRENT_EVIDENCE', proposal_date: 'CURRENT_EVIDENCE', consideration: 'PRIOR_CONTEXT' })
    }], links: [] };
  }, 'partial-reconciliation-projection', profile);
  assert.equal(run.result.status, 'partial');
  assert.equal(run.snapshot.revisions.filter(row => row.prior_revision_id).length, 1);
  assert.equal(run.snapshot.reference_resolution.resolved_reference_ids.length, 1);
  assert.equal(run.snapshot.reference_resolution.unresolved_reference_ids.length, 1);
  assert.equal(run.snapshot.unresolved_references.filter(row => row.state === 'RESOLVED').length, 1);
  assert.equal(run.snapshot.unresolved_references.filter(row => row.state === 'UNRESOLVED').length, 1);

  pause = false;
  const resumed = await run.analysis.resumeStorylineAnalysis(run.result.analysis_run_id);
  const final = run.analysis.store.getSnapshot(resumed.analysis_snapshot_id);
  assert.equal(resumed.status, 'ready');
  assert.equal(final.revisions.filter(row => row.prior_revision_id).length, 2);
  assert.equal(final.reference_resolution.resolved_reference_ids.length, 2);
  assert.equal(final.reference_resolution.unresolved_reference_ids.length, 0);
});

test('contract 1.1 preserves an existing candidate reference and normalises only a newly filled reference', async () => {
  const fixture = fixtureForUnits([
    'Pfizer offered $50. Party 1 offered $91.',
    'Pfizer later changed its bid, with the revised bid unclear.'
  ]);
  const profile = structuredClone(PROCESS_EXTRACTION_PROFILE);
  const provider = createModelProvider({ provider: 'offline-test', model: 'contract-1.1-reference-preservation',
    parameters: { live_call: false, output_contract_version: 'storylines-codex-cli-process-output/1.1.0' },
    complete: async request => {
      if (request.purpose === 'source-unit-extraction' && request.sequence_index === 0) {
        return { candidates: [
          { concept_id: 'bid.proposal', value: { bidder: 'Pfizer', target: 'Metsera',
            proposal_date: '2025-09-08', consideration: '$50' }, quotation: 'Pfizer offered $50.',
          field_evidence: current(['bidder', 'target', 'proposal_date', 'consideration']) },
          { concept_id: 'bid.proposal', value: { bidder: 'Party 1', target: 'Metsera',
            proposal_date: '2025-09-08', consideration: '$91' }, quotation: 'Party 1 offered $91.',
          field_evidence: current(['bidder', 'target', 'proposal_date', 'consideration']) }
        ], unresolved_references: [], proposed_coverage: { state: 'COMPLETE', concept_ids: ['bid.proposal'] } };
      }
      if (request.purpose === 'source-unit-extraction') {
        const prior = request.section_context.candidates.find(candidate => candidate.value.bidder === 'Pfizer');
        return { candidates: [{ concept_id: 'bid.change', value: { change_date: '2025-09-09',
          prior_bid_reference: { kind: 'PRIOR_CONTEXT', candidate_id: prior.candidate_id,
            concept_id: prior.concept_id, evidence_span_id: prior.evidence_span_id },
          revised_bid_reference: null, change_type: 'OTHER', description: null },
        quotation: 'Pfizer later changed its bid', field_evidence: {
          change_date: { origin: 'CURRENT_EVIDENCE', evidence_span_ids: [] },
          prior_bid_reference: { origin: 'PRIOR_CONTEXT', evidence_span_ids: [prior.evidence_span_id] },
          revised_bid_reference: { origin: 'CURRENT_EVIDENCE', evidence_span_ids: [] },
          change_type: { origin: 'CURRENT_EVIDENCE', evidence_span_ids: [] },
          description: { origin: 'CURRENT_EVIDENCE', evidence_span_ids: [] }
        } }], unresolved_references: [{ reference_text: 'revised bid', quotation: 'revised bid' }],
        proposed_coverage: { state: 'COMPLETE', concept_ids: ['bid.change'] } };
      }
      const change = request.evidence_index.find(candidate => candidate.concept_id === 'bid.change');
      const pfizer = request.evidence_index.find(candidate => candidate.value?.bidder === 'Pfizer');
      const party1 = request.evidence_index.find(candidate => candidate.value?.bidder === 'Party 1');
      const reference = request.work_items[0];
      assert.equal(change.value.prior_bid_reference.kind, 'CANDIDATE');
      return { resolved_reference_ids: [reference.unresolved_reference_id], clarifications: [{
        unresolved_reference_id: reference.unresolved_reference_id, candidate_id: change.candidate_id,
        revised_value: { ...change.value, revised_bid_reference: { kind: 'PRIOR_CONTEXT',
          candidate_id: party1.candidate_id, concept_id: party1.concept_id,
          evidence_span_id: party1.evidence_span_id } },
        field_evidence: {
          change_date: { origin: 'CURRENT_EVIDENCE', evidence_span_ids: [] },
          prior_bid_reference: { origin: 'PRIOR_CONTEXT', evidence_span_ids: [pfizer.evidence_span_id] },
          revised_bid_reference: { origin: 'PRIOR_CONTEXT', evidence_span_ids: [party1.evidence_span_id] },
          change_type: { origin: 'CURRENT_EVIDENCE', evidence_span_ids: [] },
          description: { origin: 'CURRENT_EVIDENCE', evidence_span_ids: [] }
        }
      }], links: [] };
    }, usageFor: () => ({ input_tokens: 1, output_tokens: 1, cost_usd: 0 }) });
  const analysis = createPhase1AAnalysis({ sourceCore: createOrderedSectionSourceCore(fixture), provider,
    store: createMemoryPhase1AStore(), extractionProfile: profile });
  const started = await analysis.startStorylineAnalysis({ transaction_id: fixture.transactionId,
    admission_set_id: fixture.admissionSetId, extraction_profile_id: profile.profile_id,
    idempotency_key: 'contract-1.1-reference-preservation', ordered_section: fixture.orderedSection });
  const result = await analysis.resumeStorylineAnalysis(started.analysis_run_id);
  const snapshot = analysis.store.getSnapshot(result.analysis_snapshot_id);
  assert.equal(result.status, 'ready');
  const revision = snapshot.revisions.find(row => row.prior_revision_id);
  assert.equal(revision.proposed_value.prior_bid_reference.candidate_id,
    snapshot.candidates.find(candidate => candidate.value.bidder === 'Pfizer').candidate_id);
  assert.equal(revision.proposed_value.revised_bid_reference.candidate_id,
    snapshot.candidates.find(candidate => candidate.value.bidder === 'Party 1').candidate_id);
  assert.equal(revision.proposed_value.prior_bid_reference.kind, 'CANDIDATE');
  assert.equal(revision.proposed_value.revised_bid_reference.kind, 'CANDIDATE');
  assert.equal(Object.hasOwn(revision, 'reconciliation_normalization_version'), false);
});
