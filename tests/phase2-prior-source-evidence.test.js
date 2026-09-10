'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createPhase1AAnalysis, createMemoryPhase1AStore }
  = require('../lib/storylines/phase1a-analysis');
const { createModelProvider, modelRequestDigest } = require('../lib/storylines/phase1a-model-provider');
const { DEAL_JUMP_PROCESS_PROFILE } = require('../lib/storylines/phase2-deal-jump-profile');
const { createCodexCliModelProvider, DISCLOSURE_PROCESS_OUTPUT_CONTRACT_DIGEST,
  DISCLOSURE_PROCESS_OUTPUT_CONTRACT_VERSION, PRIOR_SOURCE_PROCESS_OUTPUT_CONTRACT_VERSION }
  = require('../lib/storylines/codex-cli-model-provider');
const { resolveProcessValuesForProfile } = require('../lib/storylines/process-profile-runtime');
const { planCandidateSourceAuditBatches, PHASE2_CONCEPT_FIT_SOURCE_AUDIT_PROFILE,
  PHASE2_OMISSION_SOURCE_AUDIT_PROFILE }
  = require('../lib/storylines/phase1c-candidate-source-audit');
const { reconstructSectionContext } = require('../lib/storylines/phase1a-section-context');
const { createOrdinaryGovernedSourceDescriptor }
  = require('../lib/storylines/ordinary-governed-source-descriptor');
const { SOURCE_AUDIT_PROMPT } = require('../lib/storylines/phase1c-candidate-source-audit-runner');
const { sha256 } = require('../lib/storylines/utf8-coordinates');
const { contentId } = require('../lib/storylines/phase0-analysis');
const { createOrderedSectionFixture }
  = require('./helpers/phase1c-ordered-section-fixture');

const SIGNING = 'Following the conclusion of the September 21 Board meeting, Metsera, Pfizer and Merger Sub executed and delivered the Merger Agreement.';
const APPROACH = 'On October 25, 2025, Novo Nordisk sent to Metsera an unsolicited non-binding proposal to acquire Metsera.';

function oneUnitFixture(text, suffix) {
  const fixture = createOrderedSectionFixture({ paragraphCount: 1 });
  fixture.transactionId = 'transaction:metsera';
  fixture.admissionSetId = `admission:${suffix}`;
  fixture.document.document_id = `document:${suffix}`;
  fixture.document.admitted_source_id = fixture.document.document_id;
  fixture.document.requested_sec_url = `https://example.test/${suffix}`;
  fixture.document.validated_final_url = fixture.document.requested_sec_url;
  fixture.bytes = Buffer.from(text);
  fixture.document.canonical_sha256 = sha256(fixture.bytes);
  fixture.document.canonical_byte_derivation.canonical_byte_length = fixture.bytes.length;
  fixture.source_units = [{ source_unit_id: `source-unit:${suffix}`,
    document_id: fixture.document.document_id, ordinal: 1, start_byte: 0,
    end_byte: fixture.bytes.length, text, text_sha256: sha256(fixture.bytes) }];
  fixture.orderedSection = { section_id: `section:${suffix}`,
    document_id: fixture.document.document_id, start_byte: 0, end_byte: fixture.bytes.length,
    source_unit_ids: [fixture.source_units[0].source_unit_id], structural_segments: [] };
  return fixture;
}

function asStructuralRangeFixture(fixture) {
  const selectedEnd = fixture.bytes.length;
  fixture.bytes = Buffer.concat([fixture.bytes, Buffer.from('Terminal')]);
  fixture.document.canonical_sha256 = sha256(fixture.bytes);
  fixture.document.canonical_byte_derivation.canonical_byte_length = fixture.bytes.length;
  const boundary = (kind, label, start, end) => ({ boundary_kind: kind, label,
    canonical_start_byte: start, canonical_end_byte: end, raw_start_byte: start + 1,
    raw_end_byte: end + 1, tag_name: 'p', structural_signature: `${kind}:${start}`,
    named_anchor: null });
  const rangeBody = { document_id: fixture.document.document_id, range_key: 'supplement-update',
    scope_role: 'SUPPLEMENT_UPDATE', start_byte: 0, end_byte: selectedEnd,
    text_sha256: fixture.source_units[0].text_sha256, start_heading: fixture.source_units[0].text,
    source_unit_ids: [fixture.source_units[0].source_unit_id], structural_segments: [],
    structural_provenance: { locator_version: 'pinned-structural-range/1.1.0',
      start_boundary: boundary('HEADING', fixture.source_units[0].text, 0, selectedEnd),
      end_boundary: boundary('HEADING', 'Terminal', selectedEnd, fixture.bytes.length) } };
  const range = { range_id: contentId('structural-range', rangeBody), ...rangeBody };
  const exclusionBody = { document_id: fixture.document.document_id, start_byte: selectedEnd,
    end_byte: fixture.bytes.length,
    text_sha256: sha256(fixture.bytes.subarray(selectedEnd)),
    classification: 'SUBSTANTIVE_NOT_SELECTED', opening_heading: 'Terminal' };
  const exclusion = { exclusion_id: contentId('structural-range-exclusion', exclusionBody),
    ...exclusionBody };
  const paragraphRef = { paragraph_id: 'paragraph:supplement-update', start_byte: 0,
    end_byte: selectedEnd, fragment_index: 0, fragment_count: 1, text_kind: 'paragraph' };
  const rangeRef = { range_id: range.range_id, range_key: range.range_key,
    scope_role: range.scope_role,
    structural_heading: { label: fixture.source_units[0].text, start_byte: 0,
      end_byte: selectedEnd, text_sha256: sha256(fixture.bytes.subarray(0, selectedEnd)) },
    noncontiguous_with_prior_selected_range: false, preceding_exclusion_ids: [] };
  const sectionBody = { collection_version: 'storylines-ordered-structural-range-collection/1.0.0',
    selection_profile_id: 'metsera-supplement', selection_profile_version: '1.0.0',
    selection_profile_digest: sha256(Buffer.from('metsera-supplement')), document_id: fixture.document.document_id,
    start_byte: 0, end_byte: fixture.bytes.length, ranges: [range], exclusions: [exclusion],
    source_unit_ids: [fixture.source_units[0].source_unit_id],
    unit_provenance: [{ source_unit_id: fixture.source_units[0].source_unit_id,
      paragraph_ref: paragraphRef, range_ref: rangeRef }] };
  fixture.orderedSection = {
    section_id: contentId('ordered-structural-range-collection', sectionBody), ...sectionBody };
  return fixture;
}

function combinedSourceCore(current, prior, { reversed = false,
  admissionSetId = 'admission:combined' } = {}) {
  const documents = reversed ? [current.document, prior.document] : [prior.document, current.document];
  const sourceUnits = reversed
    ? [...current.source_units, ...prior.source_units]
    : [...prior.source_units, ...current.source_units];
  return { admissionSetId, core: {
    state: 'READY', componentVersion: current.document.shared_component_version,
    componentCodeDigest: current.document.component_code_digest,
    canonicalisationProfileVersion: current.document.canonicalisation_profile_version,
    canonicalisationProfileDigest: current.document.canonical_byte_derivation.profile_digest,
    canonicalisationConfigDigest: current.document.canonical_byte_derivation.profile_config_digest,
    async getAdmissionSet(id) {
      if (id !== admissionSetId) throw new Error('SYNTHETIC_ADMISSION_ID_REFUSED');
      return { admission_set_id: id, transaction_id: current.transactionId,
        documents: structuredClone(documents),
        source_units: structuredClone(sourceUnits),
        source_gaps: [] };
    },
    async readCanonicalBytes(id) {
      if (id === current.document.document_id) return Buffer.from(current.bytes);
      if (id === prior.document.document_id) return Buffer.from(prior.bytes);
      throw new Error('SYNTHETIC_DOCUMENT_ID_REFUSED');
    }
  } };
}

function analysisInput(current, prior, admissionSetId) {
  return { transaction_id: current.transactionId, admission_set_id: admissionSetId,
    extraction_profile_id: DEAL_JUMP_PROCESS_PROFILE.profile_id,
    idempotency_key: 'metsera-prior-source-evidence-test', ordered_section: current.orderedSection,
    prior_source_evidence: { version: 'storylines-phase1a-prior-source-context/1.0.0', sources: [{
      transaction_id: prior.transactionId, admission_set_id: admissionSetId,
      document_id: prior.document.document_id, source_unit_id: prior.source_units[0].source_unit_id,
      start_byte: 0, end_byte: prior.bytes.length, text_sha256: sha256(prior.bytes)
    }] } };
}

test('a verified prior filing can support a deal jump without a pre-existing signing candidate', async () => {
  const current = asStructuralRangeFixture(oneUnitFixture(APPROACH, 'supplement'));
  const prior = oneUnitFixture(SIGNING, 'original-proxy');
  const combined = combinedSourceCore(current, prior);
  const requests = [];
  const provider = createModelProvider({ provider: 'recorded-test', model: 'injected',
    parameters: { live_call: false }, complete: async request => {
      requests.push(structuredClone(request));
      const evidence = request.section_context.prior_source_evidence.sources[0].evidence;
      return { candidates: [{ concept_id: 'process.deal_jump', value: {
        approach_date: '2025-10-25', relative_time: null, target: 'Metsera',
        approaching_party: 'Novo Nordisk', signed_up_buyer: 'Pfizer',
        post_signing_basis: 'After Metsera, Pfizer and Merger Sub executed and delivered the Merger Agreement.',
        approach_description: 'Novo Nordisk sent Metsera an unsolicited non-binding acquisition proposal.',
        conditions: [], signed_agreement_reference: {
          kind: 'SOURCE_ANCHOR', concept_id: 'process.signing',
          document_id: evidence.document_id, source_unit_id: evidence.source_unit_id,
          evidence_span_id: evidence.evidence_span_id
        }, related_event_references: []
      }, quotation: APPROACH, field_evidence: {
        approach_date: { origin: 'CURRENT_EVIDENCE', evidence_span_ids: [] },
        relative_time: { origin: 'CURRENT_EVIDENCE', evidence_span_ids: [] },
        target: { origin: 'CURRENT_EVIDENCE', evidence_span_ids: [] },
        approaching_party: { origin: 'CURRENT_EVIDENCE', evidence_span_ids: [] },
        signed_up_buyer: { origin: 'PRIOR_CONTEXT', evidence_span_ids: [evidence.evidence_span_id] },
        post_signing_basis: { origin: 'PRIOR_CONTEXT', evidence_span_ids: [evidence.evidence_span_id] },
        approach_description: { origin: 'CURRENT_EVIDENCE', evidence_span_ids: [] },
        conditions: { origin: 'CURRENT_EVIDENCE', evidence_span_ids: [] },
        signed_agreement_reference: { origin: 'PRIOR_CONTEXT', evidence_span_ids: [evidence.evidence_span_id] },
        related_event_references: { origin: 'CURRENT_EVIDENCE', evidence_span_ids: [] }
      } }], unresolved_references: [],
      proposed_coverage: { state: 'COMPLETE', concept_ids: ['process.deal_jump'] } };
    }, usageFor: () => ({ input_tokens: 1, output_tokens: 1, cost_usd: 0 }) });
  const store = createMemoryPhase1AStore();
  const analysis = createPhase1AAnalysis({ sourceCore: combined.core, provider, store,
    extractionProfile: DEAL_JUMP_PROCESS_PROFILE });
  const input = analysisInput(current, prior, combined.admissionSetId);
  const started = await analysis.startStorylineAnalysis(input);
  const result = await analysis.resumeStorylineAnalysis(started.analysis_run_id);
  assert.equal(result.status, 'ready');
  assert.equal(requests.length, 1);
  const snapshot = store.getSnapshot(result.analysis_snapshot_id);
  const candidate = snapshot.candidates.find(row => row.concept_id === 'process.deal_jump');
  assert.ok(candidate);
  assert.equal(candidate.value.signed_agreement_reference.kind, 'SOURCE_ANCHOR');
  assert.deepEqual(candidate.supporting_evidence, [
    requests[0].section_context.prior_source_evidence.sources[0].evidence]);
  assert.ok(snapshot.documents.some(row => row.document_id === prior.document.document_id));
  assert.ok(snapshot.source_units.some(row => row.source_unit_id === prior.source_units[0].source_unit_id));
  assert.equal(snapshot.trust_envelope.coverage_state, 'PARTIAL');
  assert.deepEqual(snapshot.prior_source_evidence_scope.source_unit_ids,
    [prior.source_units[0].source_unit_id]);
  const [auditBatch] = planCandidateSourceAuditBatches({ analysis_snapshot: snapshot,
    target_candidate_ids: [candidate.candidate_id],
    profile: PHASE2_CONCEPT_FIT_SOURCE_AUDIT_PROFILE,
    rendered_prompt_byte_count: () => 1 });
  assert.ok(auditBatch.source_units.some(row =>
    row.source_unit_id === prior.source_units[0].source_unit_id));
  assert.deepEqual(auditBatch.coverage.checked_source_unit_ids,
    [current.source_units[0].source_unit_id]);
  const omissionBatches = planCandidateSourceAuditBatches({ analysis_snapshot: snapshot,
    target_candidate_ids: [candidate.candidate_id],
    profile: PHASE2_OMISSION_SOURCE_AUDIT_PROFILE,
    rendered_prompt_byte_count: () => 1 });
  const omissionBatch = omissionBatches.find(batch =>
    batch.omission_target_source_unit_ids?.includes(current.source_units[0].source_unit_id));
  assert.ok(omissionBatch);
  assert.ok(omissionBatch.source_units.some(row =>
    row.source_unit_id === prior.source_units[0].source_unit_id));
  const auditRequest = { purpose: 'candidate-source-audit',
    contract_version: PHASE2_CONCEPT_FIT_SOURCE_AUDIT_PROFILE.contract_version,
    source_audit_profile: structuredClone(PHASE2_CONCEPT_FIT_SOURCE_AUDIT_PROFILE),
    prompt: structuredClone(SOURCE_AUDIT_PROMPT),
    base_analysis_snapshot_id: snapshot.analysis_snapshot_id,
    base_analysis_snapshot_digest: contentId('candidate-source-audit-base-snapshot', snapshot),
    target_scope: 'ORIGINAL_CANDIDATE_PROPOSALS', ...structuredClone(auditBatch) };
  auditRequest.request_digest = modelRequestDigest(auditRequest);
  assert.doesNotThrow(() => createCodexCliModelProvider({ transport: async () => {
    throw new Error('TRANSPORT_MUST_NOT_RUN');
  } }).describeRequestIdentity(auditRequest));
  const reordered = structuredClone(snapshot);
  reordered.prior_source_evidence_scope = Object.fromEntries(
    Object.entries(reordered.prior_source_evidence_scope).reverse());
  const reorderedBody = structuredClone(reordered);
  delete reorderedBody.analysis_snapshot_id;
  reordered.analysis_snapshot_id = contentId('analysis-snapshot', reorderedBody);
  assert.equal(planCandidateSourceAuditBatches({ analysis_snapshot: reordered,
    target_candidate_ids: [candidate.candidate_id],
    profile: PHASE2_CONCEPT_FIT_SOURCE_AUDIT_PROFILE,
    rendered_prompt_byte_count: () => 1 }).length, 1);
  const tampered = structuredClone(snapshot);
  tampered.prior_source_evidence_scope.source_unit_ids[0] = 'source-unit:other';
  const tamperedBody = structuredClone(tampered);
  delete tamperedBody.analysis_snapshot_id;
  tampered.analysis_snapshot_id = contentId('analysis-snapshot', tamperedBody);
  assert.throws(() => planCandidateSourceAuditBatches({ analysis_snapshot: tampered,
    target_candidate_ids: [candidate.candidate_id],
    profile: PHASE2_CONCEPT_FIT_SOURCE_AUDIT_PROFILE,
    rendered_prompt_byte_count: () => 1 }), /SOURCE_AUDIT_PRIOR_SOURCE_EVIDENCE_INVALID/);
  const cli = createCodexCliModelProvider({ transport: async () => {
    throw new Error('TRANSPORT_MUST_NOT_RUN');
  } });
  assert.equal(cli.describeRequestIdentity(requests[0]).provider_invocation.output_contract_version,
    PRIOR_SOURCE_PROCESS_OUTPUT_CONTRACT_VERSION);
  const invalid = structuredClone(requests[0]);
  invalid.section_context.prior_source_evidence.version = 'unknown';
  assert.throws(() => cli.describeRequestIdentity(invalid),
    /CODEX_CLI_PRIOR_SOURCE_EVIDENCE_INVALID/);
  const legacy = structuredClone(requests[0]);
  delete legacy.section_context.prior_source_evidence;
  const legacyInvocation = cli.describeRequestIdentity(legacy).provider_invocation;
  assert.equal(legacyInvocation.output_contract_version,
    DISCLOSURE_PROCESS_OUTPUT_CONTRACT_VERSION);
  assert.equal(legacyInvocation.output_contract_digest,
    DISCLOSURE_PROCESS_OUTPUT_CONTRACT_DIGEST);
  assert.deepEqual(await analysis.resumeStorylineAnalysis(started.analysis_run_id), result);
  assert.equal(requests.length, 1);
});

test('a location anchor not supplied in prior source context stays unresolved', () => {
  const value = {
    approach_date: '2025-10-25', relative_time: null, target: 'Metsera',
    approaching_party: 'Novo Nordisk', signed_up_buyer: 'Pfizer',
    post_signing_basis: 'After signing.', approach_description: 'An approach.', conditions: [],
    signed_agreement_reference: { kind: 'SOURCE_ANCHOR', concept_id: 'process.signing',
      document_id: 'document:wrong', source_unit_id: 'source-unit:wrong',
      evidence_span_id: 'evidence-span:wrong' }, related_event_references: []
  };
  const result = resolveProcessValuesForProfile({ profile: DEAL_JUMP_PROCESS_PROFILE,
    proposals: [{ concept_id: 'process.deal_jump', value, quotation: APPROACH }],
    unit: { document_id: 'document:supplement', source_unit_id: 'source-unit:supplement',
      start_byte: 0, end_byte: Buffer.byteLength(APPROACH), text: APPROACH },
    contextPacket: { prior_source_evidence: { version: 'storylines-phase1a-prior-source-context/1.0.0',
      sources: [] } }, verifyQuotation: () => { throw new Error('UNEXPECTED_QUOTATION_CHECK'); } });
  assert.equal(result.values[0].signed_agreement_reference, null);
  assert.deepEqual(result.unresolved_owner_indexes, [0]);
});

test('prior source and ordinary context share one item bound', () => {
  const evidence = { evidence_span_id: 'evidence-span:prior-candidate',
    document_id: 'document:current', source_unit_id: 'source-unit:0', start_byte: 0,
    end_byte: 1, quotation: 'A', quotation_sha256: sha256(Buffer.from('A')),
    verification_state: 'EXACT_UNIQUE_MATCH' };
  const manifest = { section_manifest_id: 'section-manifest:test', units: [
    { source_unit_id: 'source-unit:0', document_id: 'document:current',
      start_byte: 0, end_byte: 1, text_sha256: sha256(Buffer.from('A')), sequence_index: 0 },
    { source_unit_id: 'source-unit:1', document_id: 'document:current',
      start_byte: 1, end_byte: 2, text_sha256: sha256(Buffer.from('B')), sequence_index: 1 }
  ], prior_source_evidence: { version: 'storylines-phase1a-prior-source-context/1.0.0',
    sources: [{ transaction_id: 'transaction:test', admission_set_id: 'admission:test', evidence }] } };
  const context = reconstructSectionContext({ manifest, nextSequenceIndex: 1,
    limits: { max_context_items: 1, max_context_bytes: 65536 },
    currentUnit: { source_unit_id: 'source-unit:1', text: 'B' },
    selectorVersion: 'ordered-section-context/2.0.0', unitResults: {
      'source-unit:0': { candidates: [{ candidate_id: 'candidate:0', concept_id: 'process.signing',
        value: { agreement_name: 'A' }, source_unit_id: 'source-unit:0', evidence,
        field_evidence: {}, supporting_evidence: [] }], unresolved_references: [] }
    } });
  assert.equal(context.packet.prior_source_evidence.sources.length, 1);
  assert.equal(context.packet.candidates.length, 0);
});

test('recorded Metsera deal-jump support stays outside selected-range evidence scope', () => {
  const recordedSigning = 'Following the conclusion of the September 21 Board meeting, Metsera, Pfizer and Merger Sub executed and delivered the Merger Agreement and Metsera, Pfizer and the stockholder parties thereto executed and delivered the Voting and Support Agreements.';
  const recordedApproach = 'On October 25, 2025, Novo Nordisk sent to Metsera an unsolicited non-binding proposal (which we refer to as the “October 25 Novo Nordisk Proposal”) to acquire Metsera for up to $77.75 per share of Metsera common stock';
  const recordedIntro = 'On or about October 24, 2025, we mailed to you a definitive proxy statement (which we refer to as the “definitive proxy statement” and together with this proxy supplement, the “proxy statement”) relating to a special meeting (including any adjournments or postponements thereof, which we refer to as the “Special Meeting”) of stockholders of Metsera, Inc., a Delaware corporation (which we refer to as “Metsera”, the “Company”, “we”, “us” and “our”), to be held virtually via live webcast on November 13, 2025, beginning at 9:00 a.m. Eastern Time, to consider and vote on (a) a proposal to adopt the Agreement and Plan of Merger, dated as of September 21, 2025 (which we refer to as the “Original Merger Agreement”), by and among Pfizer Inc., a Delaware corporation (which we refer to as “Parent” or “Pfizer”), Mayfair Merger Sub, Inc., a Delaware corporation and a wholly-owned subsidiary of Parent (which we refer to as “Merger Sub”), and Metsera, including the form of contingent value rights agreement (which we refer to as the “CVR Agreement”) to be entered into at or immediately prior to the Effective Time (which we define below), by Parent and a rights agent determined in accordance with the Original Merger Agreement (which we refer to as the “Merger Agreement Proposal”) and (b) a proposal to adjourn the Special Meeting, if necessary or appropriate, to solicit additional proxies if there are insufficient votes to adopt the Original Merger Agreement at the time of the Special Meeting (which we refer to as the “Adjournment Proposal”).';
  const priorEvidence = {
    evidence_span_id: 'evidence-span:22a40554761440e9c32b4de8bede78991623566884bffdcb200d6b54b15e90cd',
    document_id: '3d7aa015e33327d27d15f8d0c2c2d25d96f28b6e7cd83f4c270f82a35dc96b0b',
    source_unit_id: 'source-unit:b466704aa1d2cfcf0c36757bd12ada01d873df65947d20b61d8e258cd0ef3a09',
    start_byte: 196092, end_byte: 196340, quotation: recordedSigning,
    quotation_sha256: sha256(Buffer.from(recordedSigning)), verification_state: 'EXACT_UNIQUE_MATCH'
  };
  const currentEvidence = {
    evidence_span_id: 'evidence-span:7cdcb38b44a93c8361bdad7b8ddddf6b3c33edb1fdbd3aafdaacd4017179e1e2',
    document_id: '62b58e4a1b3dc883447bd9a78aa8f4eb4a358a8104c5fe935edb6b565cb7727e',
    source_unit_id: 'source-unit:9ff67a22fe584ac399d7d6050c2fbbb92f080f3b692a988f7e4069e7b825970c',
    start_byte: 60268, end_byte: 60489, quotation: recordedApproach,
    quotation_sha256: 'ff00115a29e87f22b9cc4898259a58be2a9245d64f9d4e3f9c6473e47538b3fa',
    verification_state: 'EXACT_UNIQUE_MATCH'
  };
  const introEvidence = {
    evidence_span_id: 'evidence-span:eedc6d33704a58e3f1cd8a607425d4bb3e6c9c0a0488b31d1dda5304825ed7c3',
    document_id: currentEvidence.document_id,
    source_unit_id: 'source-unit:f39ea55aee23415374319a5a2f7b78ae23b31798d006ca6ed5f53cedf685d18f',
    start_byte: 997, end_byte: 2606, quotation: recordedIntro,
    quotation_sha256: '155a92986f207a1ffca0bee7df6793c992825131807b36a54d386c44e0c293a8',
    verification_state: 'EXACT_UNIQUE_MATCH'
  };
  for (const evidence of [priorEvidence, currentEvidence, introEvidence]) {
    const { evidence_span_id: evidenceSpanId, ...body } = evidence;
    assert.equal(contentId('evidence-span', body), evidenceSpanId);
    assert.equal(Buffer.byteLength(evidence.quotation), evidence.end_byte - evidence.start_byte);
  }
  const rangeRef = { range_id: 'structural-range:current', range_key: 'SUPPLEMENT_UPDATE',
    scope_role: 'SUPPLEMENT_UPDATE', structural_heading: { label: 'Update', start_byte: 997,
      end_byte: 1003, text_sha256: sha256(Buffer.from('Update')) },
    noncontiguous_with_prior_selected_range: false, preceding_exclusion_ids: [] };
  const introRangeRef = { ...rangeRef, range_id: 'structural-range:intro',
    range_key: 'SUPPLEMENT_SIGNING_CONTEXT', scope_role: 'SUPPLEMENT_SIGNING_CONTEXT' };
  const manifest = { collection_version: 'storylines-ordered-structural-range-collection/1.0.0',
    section_manifest_id: 'section-manifest:recorded-metsera', exclusions: [],
    source_scope: { state: 'SELECTED_RANGES_ONLY', whole_document_complete: false,
      selected_range_ids: [introRangeRef.range_id, rangeRef.range_id], excluded_range_ids: [] }, units: [
      { source_unit_id: introEvidence.source_unit_id, document_id: introEvidence.document_id,
        start_byte: 997, end_byte: 2913,
        text_sha256: 'e806bcf6cd11e80a45c8598647f490d1afaa2c3776280e1d5ddf66a77181970e',
        sequence_index: 0 },
      { source_unit_id: currentEvidence.source_unit_id, document_id: currentEvidence.document_id,
        start_byte: 60268, end_byte: 61482,
        text_sha256: '2fa635f5cf41b599c183773835e563551414396d16e8ad301a945932a15b3904',
        sequence_index: 1 },
      { source_unit_id: 'source-unit:next', document_id: currentEvidence.document_id,
        start_byte: 61483, end_byte: 61487, text_sha256: sha256(Buffer.from('Next')),
        sequence_index: 2 }
    ], unit_provenance: [
      { source_unit_id: introEvidence.source_unit_id,
        paragraph_ref: { paragraph_id: 'paragraph:intro' }, range_ref: introRangeRef },
      { source_unit_id: currentEvidence.source_unit_id,
        paragraph_ref: { paragraph_id: 'paragraph:0' }, range_ref: rangeRef },
      { source_unit_id: 'source-unit:next', paragraph_ref: { paragraph_id: 'paragraph:1' },
        range_ref: rangeRef }
    ], prior_source_evidence: { version: 'storylines-phase1a-prior-source-context/1.0.0',
      sources: [{ transaction_id: 'transaction:metsera', admission_set_id: 'admission:combined',
        evidence: priorEvidence }] } };
  const unitResults = {
    [introEvidence.source_unit_id]: { candidates: [], unresolved_references: [] },
    [currentEvidence.source_unit_id]: { candidates: [{ kind: 'candidate', sequence_index: 1,
      candidate_id: 'candidate:c72114dc7209e4fe835c8dbc968931580d56ba1eb65337ea3446b0318756e0c7',
      concept_id: 'process.deal_jump',
      value: { approaching_party: 'Novo Nordisk', signed_up_buyer: 'Pfizer' },
      source_unit_id: currentEvidence.source_unit_id, evidence: currentEvidence,
      field_evidence: { signed_up_buyer: { origin: 'PRIOR_CONTEXT',
        evidence_span_ids: [priorEvidence.evidence_span_id] } },
      supporting_evidence: [priorEvidence, introEvidence] }], unresolved_references: [] }
  };
  const reconstruct = selectedResults => reconstructSectionContext({ manifest, nextSequenceIndex: 2,
    limits: { max_context_items: 64, max_context_bytes: 65536 },
    currentUnit: { source_unit_id: 'source-unit:next', text: 'Next' },
    selectorVersion: 'ordered-structural-range-context/1.0.0', unitResults: selectedResults });
  const result = reconstruct(unitResults);
  assert.equal(result.packet.candidates.length, 1);
  assert.deepEqual(result.packet.evidence_scope_index.map(row => row.evidence_span_id),
    [currentEvidence.evidence_span_id, introEvidence.evidence_span_id]);
  assert.deepEqual(result.packet.prior_source_evidence.sources[0].evidence, priorEvidence);
  const forged = structuredClone(unitResults);
  forged[currentEvidence.source_unit_id].candidates[0].supporting_evidence[0].quotation += ' changed';
  assert.throws(() => reconstruct(forged), /ORDERED_RANGE_EVIDENCE_SCOPE_INVALID/);
});

test('prior source evidence fails closed before transport when its admission binding is not exact', async () => {
  const cases = [
    ['unknown version', input => { input.prior_source_evidence.version = 'unknown'; }],
    ['foreign transaction', input => { input.prior_source_evidence.sources[0].transaction_id = 'transaction:other'; }],
    ['foreign admission', input => { input.prior_source_evidence.sources[0].admission_set_id = 'admission:other'; }],
    ['wrong document', input => { input.prior_source_evidence.sources[0].document_id = 'document:other'; }],
    ['changed coordinates', input => { input.prior_source_evidence.sources[0].end_byte -= 1; }],
    ['changed hash', input => { input.prior_source_evidence.sources[0].text_sha256 = '0'.repeat(64); }],
    ['duplicate descriptor', input => {
      input.prior_source_evidence.sources.push(structuredClone(input.prior_source_evidence.sources[0]));
    }],
    ['current selected unit', (input, current) => {
      Object.assign(input.prior_source_evidence.sources[0], {
        document_id: current.document.document_id,
        source_unit_id: current.source_units[0].source_unit_id,
        start_byte: current.source_units[0].start_byte,
        end_byte: current.source_units[0].end_byte,
        text_sha256: current.source_units[0].text_sha256
      });
    }]
  ];
  for (const [name, mutate] of cases) {
    const current = oneUnitFixture(APPROACH, `supplement-${name}`);
    const prior = oneUnitFixture(SIGNING, `prior-${name}`);
    const combined = combinedSourceCore(current, prior);
    const input = analysisInput(current, prior, combined.admissionSetId);
    mutate(input, current, prior);
    let calls = 0;
    const analysis = createPhase1AAnalysis({ sourceCore: combined.core,
      provider: { async complete() { calls += 1; throw new Error('TRANSPORT_MUST_NOT_RUN'); } },
      extractionProfile: DEAL_JUMP_PROCESS_PROFILE });
    await assert.rejects(() => analysis.startStorylineAnalysis(input), /PRIOR_SOURCE_/,
      name);
    assert.equal(calls, 0, name);
  }
});

test('prior source descriptors must remain in canonical source order', async () => {
  const current = oneUnitFixture(APPROACH, 'ordered-supplement');
  const prior = oneUnitFixture(SIGNING, 'ordered-prior');
  const midpoint = Math.floor(prior.bytes.length / 2);
  prior.source_units = [[0, midpoint], [midpoint, prior.bytes.length]].map(([start, end], index) => {
    const text = prior.bytes.subarray(start, end).toString('utf8');
    return { source_unit_id: `source-unit:ordered-prior-${index}`,
      document_id: prior.document.document_id, ordinal: index + 1, start_byte: start,
      end_byte: end, text, text_sha256: sha256(Buffer.from(text)) };
  });
  const combined = combinedSourceCore(current, prior);
  const input = analysisInput(current, prior, combined.admissionSetId);
  input.prior_source_evidence.sources = prior.source_units.map(unit => ({
    transaction_id: prior.transactionId, admission_set_id: combined.admissionSetId,
    document_id: prior.document.document_id, source_unit_id: unit.source_unit_id,
    start_byte: unit.start_byte, end_byte: unit.end_byte, text_sha256: unit.text_sha256
  })).reverse();
  let calls = 0;
  const analysis = createPhase1AAnalysis({ sourceCore: combined.core,
    provider: { async complete() { calls += 1; } }, extractionProfile: DEAL_JUMP_PROCESS_PROFILE });
  await assert.rejects(() => analysis.startStorylineAnalysis(input),
    /PRIOR_SOURCE_EVIDENCE_MISMATCH/);
  assert.equal(calls, 0);
});

test('a combined run preserves the primary governed source admission and unit scope', async () => {
  const current = oneUnitFixture(APPROACH, 'governed-supplement');
  const prior = oneUnitFixture(SIGNING, 'governed-prior');
  const transactionId = sha256(Buffer.from('governed transaction'));
  for (const fixture of [current, prior]) fixture.transactionId = transactionId;
  for (const [fixture, label] of [[current, 'current'], [prior, 'prior']]) {
    fixture.document.document_id = sha256(Buffer.from(`governed ${label} document`));
    fixture.document.admitted_source_id = fixture.document.document_id;
    fixture.source_units[0].document_id = fixture.document.document_id;
    fixture.source_units[0].source_unit_id = `source-unit:${sha256(Buffer.from(`governed ${label} unit`))}`;
  }
  current.orderedSection.document_id = current.document.document_id;
  current.orderedSection.source_unit_ids = [current.source_units[0].source_unit_id];
  current.orderedSection.section_id = `background-section:${sha256(Buffer.from('governed section'))}`;
  const primaryAdmissionId = sha256(Buffer.from('primary admission'));
  const combinedAdmissionId = sha256(Buffer.from('combined admission'));
  const scope = { status: 'SOURCE_SCOPE_SATISFIED',
    ordinary_source_intake_id: `ordinary-source-intake:${sha256(Buffer.from('intake'))}`,
    request_digest: sha256(Buffer.from('request')), transaction_id: transactionId,
    admission_set_id: primaryAdmissionId,
    source_policy: { policy_id: 'governed-test', version: '1.0.0',
      digest: sha256(Buffer.from('policy')) },
    expected_source_roles: ['MERGER_AGREEMENT'], present_source_roles: ['MERGER_AGREEMENT'],
    source_gaps: [] };
  const governed = createOrdinaryGovernedSourceDescriptor({ scope,
    sourceUnits: current.source_units, orderedSection: current.orderedSection });
  const combined = combinedSourceCore(current, prior, { admissionSetId: combinedAdmissionId });
  const input = analysisInput(current, prior, combined.admissionSetId);
  input.governed_source_descriptor = governed;
  const analysis = createPhase1AAnalysis({ sourceCore: combined.core,
    provider: { async complete() { throw new Error('TRANSPORT_MUST_NOT_RUN'); } },
    extractionProfile: DEAL_JUMP_PROCESS_PROFILE });
  const started = await analysis.startStorylineAnalysis(input);
  const run = analysis.store.getRun(started.analysis_run_id);
  assert.equal(run.admission_set_id, combinedAdmissionId);
  assert.equal(run.governed_source_descriptor.admission_set_id, primaryAdmissionId);
  assert.deepEqual(run.governed_source_descriptor.governed_source_unit_ids,
    [current.source_units[0].source_unit_id]);
});

test('a no-prior ordered run keeps the legacy full admission snapshot projection', async () => {
  const current = oneUnitFixture(APPROACH, 'legacy-current');
  const other = oneUnitFixture(SIGNING, 'legacy-other');
  const combined = combinedSourceCore(current, other);
  const input = analysisInput(current, other, combined.admissionSetId);
  delete input.prior_source_evidence;
  const provider = createModelProvider({ provider: 'recorded-test', model: 'injected',
    parameters: { live_call: false }, complete: async () => ({ candidates: [],
      unresolved_references: [], proposed_coverage: { state: 'COMPLETE', concept_ids: [] } }),
    usageFor: () => ({ input_tokens: 1, output_tokens: 1, cost_usd: 0 }) });
  const store = createMemoryPhase1AStore();
  const analysis = createPhase1AAnalysis({ sourceCore: combined.core, provider, store,
    extractionProfile: DEAL_JUMP_PROCESS_PROFILE });
  const started = await analysis.startStorylineAnalysis(input);
  const result = await analysis.resumeStorylineAnalysis(started.analysis_run_id);
  const snapshot = store.getSnapshot(result.analysis_snapshot_id);
  assert.deepEqual(snapshot.documents.map(row => row.document_id),
    [other.document.document_id, current.document.document_id]);
  assert.deepEqual(snapshot.source_units.map(row => row.source_unit_id),
    [other.source_units[0].source_unit_id, current.source_units[0].source_unit_id]);
  assert.equal(Object.hasOwn(snapshot, 'prior_source_evidence_scope'), false);
});

test('a document after the selected section cannot enter prior source context', async () => {
  const current = oneUnitFixture(APPROACH, 'reversed-supplement');
  const prior = oneUnitFixture(SIGNING, 'reversed-prior');
  const combined = combinedSourceCore(current, prior, { reversed: true });
  let calls = 0;
  const analysis = createPhase1AAnalysis({ sourceCore: combined.core,
    provider: { async complete() { calls += 1; } }, extractionProfile: DEAL_JUMP_PROCESS_PROFILE });
  await assert.rejects(() => analysis.startStorylineAnalysis(
    analysisInput(current, prior, combined.admissionSetId)), /PRIOR_SOURCE_EVIDENCE_MISMATCH/);
  assert.equal(calls, 0);
});

test('prior source context has an independent serialised byte bound', async () => {
  const current = oneUnitFixture(APPROACH, 'bounded-supplement');
  const prior = oneUnitFixture(SIGNING, 'bounded-prior');
  prior.bytes = Buffer.from(Array.from({ length: 5 }, (_, index) =>
    `${index}${'x'.repeat(13999)}`).join(''));
  prior.document.canonical_sha256 = sha256(prior.bytes);
  prior.document.canonical_byte_derivation.canonical_byte_length = prior.bytes.length;
  prior.source_units = Array.from({ length: 5 }, (_, index) => {
    const start = index * 14000;
    const text = prior.bytes.subarray(start, start + 14000).toString('utf8');
    return { source_unit_id: `source-unit:bounded-prior-${index}`,
      document_id: prior.document.document_id, ordinal: index + 1, start_byte: start,
      end_byte: start + 14000, text, text_sha256: sha256(Buffer.from(text)) };
  });
  const combined = combinedSourceCore(current, prior);
  const input = analysisInput(current, prior, combined.admissionSetId);
  input.prior_source_evidence.sources = prior.source_units.map(unit => ({
    transaction_id: prior.transactionId, admission_set_id: combined.admissionSetId,
    document_id: prior.document.document_id, source_unit_id: unit.source_unit_id,
    start_byte: unit.start_byte, end_byte: unit.end_byte, text_sha256: unit.text_sha256
  }));
  let calls = 0;
  const analysis = createPhase1AAnalysis({ sourceCore: combined.core,
    provider: { async complete() { calls += 1; } }, extractionProfile: DEAL_JUMP_PROCESS_PROFILE });
  await assert.rejects(() => analysis.startStorylineAnalysis(input),
    /PRIOR_SOURCE_EVIDENCE_BOUND_EXCEEDED/);
  assert.equal(calls, 0);
});
