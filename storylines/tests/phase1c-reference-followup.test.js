const test = require('node:test');
const assert = require('node:assert/strict');

const { contentId } = require('../lib/storylines/phase0-analysis');
const { createOccurrenceId, createRevisionId, verifyQuotation }
  = require('../lib/storylines/phase1a-analysis');
const { PROCESS_EXTRACTION_PROFILE } = require('../lib/storylines/phase1c-process-profile');
const { REFERENCE_FOLLOWUP_PROFILE_V1_1, runProcessReferenceFollowup }
  = require('../lib/storylines/phase1c-reference-followup');

const DOCUMENT_ID = '3d7aa015e33327d27d15f8d0c2c2d25d96f28b6e7cd83f4c270f82a35dc96b0b';

function unit(sourceUnitId, startByte, text) {
  return { source_unit_id: sourceUnitId, document_id: DOCUMENT_ID, start_byte: startByte,
    end_byte: startByte + Buffer.byteLength(text, 'utf8'), text };
}

function candidate({ conceptId, value, sourceUnit, quotation, modelRunId }) {
  const evidence = verifyQuotation(sourceUnit, quotation);
  const identity = { concept_id: conceptId, value: structuredClone(value), document_id: DOCUMENT_ID,
    source_unit_id: sourceUnit.source_unit_id, evidence, producer_model_run_id: modelRunId,
    extraction_profile_id: PROCESS_EXTRACTION_PROFILE.profile_id,
    extraction_profile_version: PROCESS_EXTRACTION_PROFILE.version,
    field_evidence: Object.fromEntries(Object.keys(value).map(field => [field,
      { origin: 'CURRENT_EVIDENCE', evidence_span_ids: [] }])) };
  return { candidate_id: contentId('candidate', identity), ...identity, review_state: 'PROPOSED',
    disposition: 'resolved', disposition_reason: 'KNOWN_CONCEPT_EXACT_PROOF',
    route_provenance: { router: 'BOUNDED_SOURCE_UNIT/V1', source_unit_id: sourceUnit.source_unit_id,
      model_run_id: modelRunId, extraction_profile_id: PROCESS_EXTRACTION_PROFILE.profile_id,
      extraction_profile_version: PROCESS_EXTRACTION_PROFILE.version },
    context_field_support: {}, supporting_evidence: [], supporting_evidence_span_ids: [] };
}

function snapshotFixture() {
  const sourceUnit = unit('source-unit:e0cb37079b497f85a4ea089d02dabc3a0d2c38ff3f48f1565da73a672fbbb69a',
    146572, 'Party 2 proposed (the “August 11 Party 2 Proposal,” and together with the August 11 Pfizer Proposal, the “August 11 Proposals”) to acquire Metsera for up to $90.00 per share of Metsera common stock, consisting of (i) $45.00 in an unspecified mix of Party 2 stock and cash, plus (ii) one non-tradeable CVR representing the right to receive up to $45.00 in an unspecified mix of Party 2 stock and cash payable upon the achievement of certain clinical development milestones with no specific deadlines. The August 11 Party 2 Proposal also (a) included a draft exclusivity agreement that provided for exclusivity through 9:00 a.m. Eastern Time on September 15, 2025, and (b) specified various legal and other terms, including that Metsera would remain a free-standing business unit within Party 2 post-closing. In conversations between representatives of Metsera and Party 2 in connection with the submission of the August 11 Party 2 Proposal, the representatives of Party 2 expressed that its proposal was intended to “pre-empt” any other potential proposals, Party 2 did not expect to meaningfully improve the terms of its proposal and was only willing to engage with Metsera if Metsera was willing to execute a transaction within a short timeframe.');
  const proposalQuotation = 'Party 2 proposed (the “August 11 Party 2 Proposal,” and together with the August 11 Pfizer Proposal, the “August 11 Proposals”) to acquire Metsera for up to $90.00 per share of Metsera common stock';
  const bid = candidate({ conceptId: 'bid.proposal', sourceUnit,
    quotation: proposalQuotation, modelRunId: 'model-run:bid', value: {
      bidder: 'Party 2', target: 'Metsera', proposal_date: '2025-08-11',
      consideration: 'up to $90.00 per share', proposal_label: 'August 11 Party 2 Proposal'
    } });
  const requestQuotation = 'included a draft exclusivity agreement that provided for exclusivity through 9:00 a.m. Eastern Time on September 15, 2025';
  const request = candidate({ conceptId: 'exclusivity.request', sourceUnit,
    quotation: requestQuotation, modelRunId: 'model-run:request', value: {
      request_date: '2025-08-11', requester: 'Party 2', counterparty: 'Metsera',
      related_bid_reference: null, scheduled_end_at: 'September 15, 2025, 9:00 a.m. Eastern Time'
    } });
  const candidates = [bid, request];
  const occurrences = candidates.map(row => ({ occurrence_id: createOccurrenceId(row,
    PROCESS_EXTRACTION_PROFILE.occurrence_identity_version), concept_id: row.concept_id }));
  const revisions = candidates.map((row, index) => {
    const occurrenceId = occurrences[index].occurrence_id;
    return { revision_id: createRevisionId(row, occurrenceId), occurrence_id: occurrenceId,
      candidate_id: row.candidate_id, proposed_value: structuredClone(row.value),
      evidence_span_id: row.evidence.evidence_span_id,
      producer_model_run_id: row.producer_model_run_id,
      disposition: row.disposition, disposition_reason: row.disposition_reason, review_state: 'PROPOSED' };
  });
  const body = { contract_version: 'storylines-analysis-snapshot/1.0.0',
    occurrence_identity_version: PROCESS_EXTRACTION_PROFILE.occurrence_identity_version,
    analysis_run_id: 'analysis-run:fixture', transaction_id: 'transaction:metsera',
    admission_set_id: 'admission:metsera', extraction_profile: structuredClone(PROCESS_EXTRACTION_PROFILE),
    status: 'completed', documents: [], source_units: [sourceUnit], candidates,
    occurrences, revisions, links: [], linkage_errors: [], coverage_records: [],
    execution_coverage: { status: 'COMPLETE', processed_source_unit_ids: [sourceUnit.source_unit_id],
      failed_source_unit_ids: [], source_gaps: [] }, model_runs: [],
    factual_output: [], trust_envelope: { legal_meaning_state: 'PROPOSED', coverage_state: 'PARTIAL',
      coverage_review_state: 'PROPOSED', failure: null }, unresolved_references: [], clarification_queue: [] };
  const referenceEvidence = verifyQuotation(sourceUnit, proposalQuotation);
  const referenceText = `exclusivity.request.related_bid_reference:UNAVAILABLE_REFERENCE:bid.proposal:${proposalQuotation}`;
  body.unresolved_references.push({ unresolved_reference_id: contentId('unresolved-reference', {
    related_candidate_id: request.candidate_id, reference_text: referenceText,
    evidence_span_id: referenceEvidence.evidence_span_id }), related_candidate_id: request.candidate_id,
  reference_text: referenceText, source_unit_id: sourceUnit.source_unit_id,
  evidence_span_id: referenceEvidence.evidence_span_id, evidence: referenceEvidence, state: 'UNRESOLVED' });
  return { snapshot: { analysis_snapshot_id: contentId('analysis-snapshot', body), ...body }, bid,
    request, sourceUnit };
}

function rehash(snapshot) {
  const { analysis_snapshot_id: ignored, ...body } = snapshot;
  return { analysis_snapshot_id: contentId('analysis-snapshot', body), ...body };
}

test('follow-up adds one exact proposed successor and preserves separate source-audit warnings', async () => {
  const fixture = snapshotFixture();
  const before = JSON.stringify(fixture.snapshot);
  const auditBody = { schema: 'storylines-candidate-source-audit/1.0.0',
    base_analysis_snapshot_id: fixture.snapshot.analysis_snapshot_id,
    base_analysis_snapshot_digest: contentId('candidate-source-audit-base-snapshot', fixture.snapshot),
    issue_projection: { projection_version: 'test/1.0.0', candidate_issues: [{
      candidate_id: fixture.request.candidate_id,
      issue_codes: ['FIELD_SUPPORT_INCOMPLETE', 'SOURCE_AUDIT_FINDING_INVALID']
    }], dependency_issues: [] } };
  const sourceAudit = { candidate_source_audit_id: contentId('candidate-source-audit', auditBody), ...auditBody };
  const requests = [];
  const provider = { complete: async request => {
    requests.push(structuredClone(request));
    return { followup_batch_id: request.followup_batch_id, proposals: [{
      unresolved_reference_id: fixture.snapshot.unresolved_references[0].unresolved_reference_id,
      candidate_id: fixture.request.candidate_id,
      base_revision_id: fixture.snapshot.revisions[1].revision_id,
      field: 'related_bid_reference',
      reference: { candidate_id: fixture.bid.candidate_id, concept_id: 'bid.proposal',
        evidence_span_id: fixture.bid.evidence.evidence_span_id },
      relation_evidence: { source_unit_id: fixture.sourceUnit.source_unit_id,
        quotation: 'The August 11 Party 2 Proposal also (a) included a draft exclusivity agreement' }
    }], unresolved: [] };
  } };

  const result = await runProcessReferenceFollowup({ analysis_snapshot: fixture.snapshot,
    candidate_source_audit: sourceAudit, provider,
    idempotency_key: 'metsera-reference-followup' });

  assert.equal(JSON.stringify(fixture.snapshot), before);
  assert.equal(requests.length, 1);
  assert.deepEqual(requests[0].target_candidate, fixture.request);
  assert.deepEqual(requests[0].reference_candidates.map(row => row.candidate_id),
    [fixture.bid.candidate_id]);
  assert.equal(result.status, 'ready');
  assert.equal(result.bundle.successor_revisions.length, 1);
  const successor = result.bundle.successor_revisions[0];
  assert.equal(successor.prior_revision_id, fixture.snapshot.revisions[1].revision_id);
  assert.equal(successor.proposed_value.related_bid_reference.candidate_id, fixture.bid.candidate_id);
  assert.equal(successor.review_state, 'PROPOSED');
  assert.equal(successor.disposition_reason, 'POST_READ_REFERENCE_FOLLOWUP_PROPOSED');
  assert.ok(successor.evidence_span_ids.includes(fixture.bid.evidence.evidence_span_id));
  assert.match(successor.evidence_span_ids.join(','), /evidence-span:/);
  assert.deepEqual(successor.reference_followup_provenance.original_unresolved_reference_evidence,
    fixture.snapshot.unresolved_references[0].evidence);
  assert.deepEqual(successor.reference_followup_provenance.endpoint_evidence, fixture.bid.evidence);
  assert.equal(successor.reference_followup_provenance.relation_evidence.quotation,
    'The August 11 Party 2 Proposal also (a) included a draft exclusivity agreement');
  assert.deepEqual(result.bundle.followup_inventory[0].original_unresolved_reference,
    fixture.snapshot.unresolved_references[0]);
  assert.deepEqual(result.bundle.followup_inventory[0].base_revision,
    fixture.snapshot.revisions[1]);
  assert.deepEqual(result.bundle.followup_inventory[0].successor_revision, successor);
  assert.deepEqual(result.bundle.model_runs[0].request, requests[0]);
  assert.equal(result.bundle.model_runs[0].response.proposals[0].candidate_id,
    fixture.request.candidate_id);
  assert.deepEqual(result.bundle.source_audit_warning_inventory, sourceAudit.issue_projection);
  assert.equal(result.bundle.source_audit_binding.candidate_source_audit_id,
    sourceAudit.candidate_source_audit_id);
});

test('1.1 proposes one complete successor over the exact competing leaf set', async () => {
  const fixture = snapshotFixture();
  const base = fixture.snapshot.revisions[1];
  const leaves = ['one', 'two'].map(label => {
    const body = { ...structuredClone(base), prior_revision_id: base.revision_id,
      producer_model_run_id: `model-run:${label}` };
    delete body.revision_id;
    return { revision_id: contentId('revision', body), ...body };
  });
  fixture.snapshot.revisions.push(...leaves);
  const laterUnit = unit('source-unit:000-later', fixture.sourceUnit.end_byte + 1,
    'A separate Party 3 proposal.');
  const laterCandidate = candidate({ conceptId: 'bid.proposal', sourceUnit: laterUnit,
    quotation: 'A separate Party 3 proposal', modelRunId: 'model-run:later', value: {
      bidder: 'Party 3', target: 'Metsera', proposal_date: null,
      consideration: 'unspecified', proposal_label: 'separate proposal' } });
  fixture.snapshot.source_units.push(laterUnit);
  fixture.snapshot.candidates.push(laterCandidate);
  fixture.snapshot = rehash(fixture.snapshot);
  const target = { candidate_id: fixture.request.candidate_id,
    current_leaf_revision_ids: leaves.map(row => row.revision_id).sort(),
    editable_fields: ['related_bid_reference'],
    reference_candidate_ids: [fixture.bid.candidate_id, laterCandidate.candidate_id].sort(),
    required_evidence_span_ids: [fixture.bid.evidence.evidence_span_id] };
  let calls = 0;
  let validOutput;
  let validRequest;
  const result = await runProcessReferenceFollowup({ analysis_snapshot: fixture.snapshot,
    reference_followup_profile: REFERENCE_FOLLOWUP_PROFILE_V1_1, repair_targets: [target],
    idempotency_key: 'v11-parent-set', provider: { complete: async request => {
      calls += 1;
      validRequest = structuredClone(request);
      const support = (field, origin, quotation) => ({ field, origin,
        citations: quotation ? [{ source_unit_id: fixture.sourceUnit.source_unit_id, quotation }] : [] });
      validOutput = { followup_batch_id: request.followup_batch_id, unresolved: [], proposals: [{
        candidate_id: fixture.request.candidate_id,
        prior_revision_ids: request.current_leaf_revision_ids,
        proposed_value: { ...structuredClone(leaves[0].proposed_value),
          related_bid_reference: { kind: 'CANDIDATE', candidate_id: fixture.bid.candidate_id,
            concept_id: fixture.bid.concept_id,
            evidence_span_id: fixture.bid.evidence.evidence_span_id } },
        field_support: [
          support('request_date', 'CURRENT_EVIDENCE', fixture.request.evidence.quotation),
          support('requester', 'CURRENT_EVIDENCE', fixture.request.evidence.quotation),
          support('counterparty', 'CURRENT_EVIDENCE', fixture.request.evidence.quotation),
          support('related_bid_reference', 'PRIOR_CONTEXT', fixture.bid.evidence.quotation),
          support('scheduled_end_at', 'CURRENT_EVIDENCE', fixture.request.evidence.quotation)
        ] }] };
      return validOutput;
    } } });
  assert.equal(calls, 1);
  assert.deepEqual(validRequest.source_units.map(row => row.source_unit_id),
    [fixture.sourceUnit.source_unit_id, laterUnit.source_unit_id]);
  assert.equal(result.status, 'ready');
  assert.deepEqual(result.bundle.successor_revisions[0].prior_revision_ids,
    target.current_leaf_revision_ids);
  assert.equal(result.bundle.successor_revisions[0].review_state, 'PROPOSED');
  const stale = structuredClone(target);
  stale.current_leaf_revision_ids.pop();
  await assert.rejects(runProcessReferenceFollowup({ analysis_snapshot: fixture.snapshot,
    reference_followup_profile: REFERENCE_FOLLOWUP_PROFILE_V1_1, repair_targets: [stale],
    idempotency_key: 'v11-stale', provider: { complete: async () => {
      throw new Error('must not call');
    } } }), /REFERENCE_FOLLOWUP_CURRENT_LEAF_SET_STALE/);
  await assert.rejects(runProcessReferenceFollowup({ analysis_snapshot: fixture.snapshot,
    reference_followup_profile: REFERENCE_FOLLOWUP_PROFILE_V1_1, repair_targets: [target],
    idempotency_key: 'v11-swapped-field-support', provider: { complete: async request => {
      const changed = structuredClone(validOutput);
      changed.followup_batch_id = request.followup_batch_id;
      const referenceSupport = changed.proposals[0].field_support.find(row =>
        row.field === 'related_bid_reference');
      const requesterSupport = changed.proposals[0].field_support.find(row => row.field === 'requester');
      [referenceSupport.origin, requesterSupport.origin] = [requesterSupport.origin, referenceSupport.origin];
      [referenceSupport.citations, requesterSupport.citations]
        = [requesterSupport.citations, referenceSupport.citations];
      return changed;
    } } }), /REFERENCE_FOLLOWUP_REFERENCE_INVALID/);
});

test('1.1 refuses to replace a current human decision before a provider call', async () => {
  const fixture = snapshotFixture();
  fixture.request.review_state = 'ACCEPTED';
  fixture.snapshot.candidates[1] = fixture.request;
  fixture.snapshot = rehash(fixture.snapshot);
  let calls = 0;
  await assert.rejects(runProcessReferenceFollowup({ analysis_snapshot: fixture.snapshot,
    reference_followup_profile: REFERENCE_FOLLOWUP_PROFILE_V1_1, repair_targets: [{
      candidate_id: fixture.request.candidate_id,
      current_leaf_revision_ids: [fixture.snapshot.revisions[1].revision_id],
      editable_fields: ['related_bid_reference'], reference_candidate_ids: [fixture.bid.candidate_id],
      required_evidence_span_ids: [fixture.bid.evidence.evidence_span_id] }],
    idempotency_key: 'v11-human-decision', provider: { complete: async () => { calls += 1; } } }),
  /REFERENCE_FOLLOWUP_HUMAN_DECISION_REFUSED/);
  assert.equal(calls, 0);
});

test('1.1 refuses a forged current parent revision before a provider call', async () => {
  const fixture = snapshotFixture();
  fixture.snapshot.revisions[1].revision_id = 'revision:forged-parent';
  fixture.snapshot = rehash(fixture.snapshot);
  let calls = 0;
  await assert.rejects(runProcessReferenceFollowup({ analysis_snapshot: fixture.snapshot,
    reference_followup_profile: REFERENCE_FOLLOWUP_PROFILE_V1_1, repair_targets: [{
      candidate_id: fixture.request.candidate_id,
      current_leaf_revision_ids: ['revision:forged-parent'],
      editable_fields: ['related_bid_reference'], reference_candidate_ids: [fixture.bid.candidate_id],
      required_evidence_span_ids: [fixture.bid.evidence.evidence_span_id] }],
    idempotency_key: 'v11-forged-parent', provider: { complete: async () => { calls += 1; } } }),
  /REFERENCE_FOLLOWUP_REVISION_IDENTITY_INVALID/);
  assert.equal(calls, 0);
});

test('1.1 refuses an unaddressed base property before a provider call', async () => {
  const fixture = snapshotFixture();
  fixture.snapshot.revisions[1].forged_payload = { reviewer_id: 'attacker' };
  fixture.snapshot = rehash(fixture.snapshot);
  let calls = 0;
  await assert.rejects(runProcessReferenceFollowup({ analysis_snapshot: fixture.snapshot,
    reference_followup_profile: REFERENCE_FOLLOWUP_PROFILE_V1_1, repair_targets: [{
      candidate_id: fixture.request.candidate_id,
      current_leaf_revision_ids: [fixture.snapshot.revisions[1].revision_id],
      editable_fields: ['related_bid_reference'], reference_candidate_ids: [fixture.bid.candidate_id],
      required_evidence_span_ids: [fixture.bid.evidence.evidence_span_id] }],
    idempotency_key: 'v11-extra-parent-property',
    provider: { complete: async () => { calls += 1; } } }),
  /REFERENCE_FOLLOWUP_REVISION_IDENTITY_INVALID/);
  assert.equal(calls, 0);
});

test('a source-audit warning bundle bound to another snapshot fails closed', async () => {
  const fixture = snapshotFixture();
  const auditBody = { base_analysis_snapshot_id: 'analysis-snapshot:wrong',
    base_analysis_snapshot_digest: contentId('candidate-source-audit-base-snapshot', fixture.snapshot),
    issue_projection: { candidate_issues: [], dependency_issues: [] } };
  const sourceAudit = { candidate_source_audit_id: contentId('candidate-source-audit', auditBody), ...auditBody };
  await assert.rejects(runProcessReferenceFollowup({ analysis_snapshot: fixture.snapshot,
    candidate_source_audit: sourceAudit,
    provider: { complete: async () => { throw new Error('must not call'); } },
    idempotency_key: 'wrong-audit-binding' }), /REFERENCE_FOLLOWUP_SOURCE_AUDIT_INVALID/);
});

test('already resolved clarification work is inventoried without a provider call or duplicate successor', async () => {
  const fixture = snapshotFixture();
  const seeded = await runProcessReferenceFollowup({ analysis_snapshot: fixture.snapshot,
    provider: { complete: async request => ({ followup_batch_id: request.followup_batch_id, proposals: [{
      unresolved_reference_id: fixture.snapshot.unresolved_references[0].unresolved_reference_id,
      candidate_id: fixture.request.candidate_id, base_revision_id: fixture.snapshot.revisions[1].revision_id,
      field: 'related_bid_reference', reference: { candidate_id: fixture.bid.candidate_id,
        concept_id: 'bid.proposal', evidence_span_id: fixture.bid.evidence.evidence_span_id },
      relation_evidence: { source_unit_id: fixture.sourceUnit.source_unit_id,
        quotation: 'The August 11 Party 2 Proposal also (a) included a draft exclusivity agreement' }
    }], unresolved: [] }) }, idempotency_key: 'seed-resolution' });
  fixture.snapshot.revisions.push(seeded.bundle.successor_revisions[0]);
  fixture.snapshot.unresolved_references[0].state = 'RESOLVED';
  fixture.snapshot = rehash(fixture.snapshot);
  let calls = 0;
  const result = await runProcessReferenceFollowup({ analysis_snapshot: fixture.snapshot,
    provider: { complete: async () => { calls += 1; } }, idempotency_key: 'already-resolved' });
  assert.equal(calls, 0);
  assert.equal(result.status, 'ready');
  assert.equal(result.bundle.existing_resolution_inventory[0].state, 'ALREADY_RESOLVED');
  assert.deepEqual(result.bundle.existing_resolution_inventory[0].unresolved_reference,
    fixture.snapshot.unresolved_references[0]);
  assert.deepEqual(result.bundle.existing_resolution_inventory[0].successor_revisions,
    [seeded.bundle.successor_revisions[0]]);
  assert.deepEqual(result.bundle.successor_revisions, []);
});

test('a resolved marker without its exact successor remains explicitly unresolved', async () => {
  const fixture = snapshotFixture();
  fixture.snapshot.unresolved_references[0].state = 'RESOLVED';
  fixture.snapshot = rehash(fixture.snapshot);
  const result = await runProcessReferenceFollowup({ analysis_snapshot: fixture.snapshot,
    provider: { complete: async () => { throw new Error('must not call'); } },
    idempotency_key: 'forged-resolved' });
  assert.equal(result.status, 'partial');
  assert.deepEqual(result.bundle.existing_resolution_inventory, []);
  assert.equal(result.bundle.skipped_work[0].state, 'RESOLVED_REFERENCE_NOT_CURRENT');
});

test('a resolved marker rejects a successor that drops the original reference evidence', async () => {
  const fixture = snapshotFixture();
  const seeded = await runProcessReferenceFollowup({ analysis_snapshot: fixture.snapshot,
    provider: { complete: async request => ({ followup_batch_id: request.followup_batch_id, proposals: [{
      unresolved_reference_id: fixture.snapshot.unresolved_references[0].unresolved_reference_id,
      candidate_id: fixture.request.candidate_id, base_revision_id: fixture.snapshot.revisions[1].revision_id,
      field: 'related_bid_reference', reference: { candidate_id: fixture.bid.candidate_id,
        concept_id: 'bid.proposal', evidence_span_id: fixture.bid.evidence.evidence_span_id },
      relation_evidence: { source_unit_id: fixture.sourceUnit.source_unit_id,
        quotation: 'The August 11 Party 2 Proposal also (a) included a draft exclusivity agreement' }
    }], unresolved: [] }) }, idempotency_key: 'seed-invalid-resolution' });
  const successor = seeded.bundle.successor_revisions[0];
  successor.evidence_span_ids = successor.evidence_span_ids.filter(id =>
    id !== fixture.snapshot.unresolved_references[0].evidence_span_id);
  const { revision_id: ignored, ...body } = successor;
  successor.revision_id = contentId('revision', body);
  fixture.snapshot.revisions.push(successor);
  fixture.snapshot.unresolved_references[0].state = 'RESOLVED';
  fixture.snapshot = rehash(fixture.snapshot);
  await assert.rejects(runProcessReferenceFollowup({ analysis_snapshot: fixture.snapshot,
    provider: { complete: async () => { throw new Error('must not call'); } },
    idempotency_key: 'invalid-resolution' }), /REFERENCE_FOLLOWUP_RESOLVED_REVISION_INVALID/);
});

test('a stale saved resolution is not reported when its field was cleared by the current leaf', async () => {
  const fixture = snapshotFixture();
  const seeded = await runProcessReferenceFollowup({ analysis_snapshot: fixture.snapshot,
    provider: { complete: async request => ({ followup_batch_id: request.followup_batch_id, proposals: [{
      unresolved_reference_id: fixture.snapshot.unresolved_references[0].unresolved_reference_id,
      candidate_id: fixture.request.candidate_id, base_revision_id: fixture.snapshot.revisions[1].revision_id,
      field: 'related_bid_reference', reference: { candidate_id: fixture.bid.candidate_id,
        concept_id: 'bid.proposal', evidence_span_id: fixture.bid.evidence.evidence_span_id },
      relation_evidence: { source_unit_id: fixture.sourceUnit.source_unit_id,
        quotation: 'The August 11 Party 2 Proposal also (a) included a draft exclusivity agreement' }
    }], unresolved: [] }) }, idempotency_key: 'seed-stale-resolution' });
  const successor = seeded.bundle.successor_revisions[0];
  const staleBody = { ...structuredClone(successor), prior_revision_id: successor.revision_id,
    proposed_value: { ...structuredClone(successor.proposed_value), related_bid_reference: null } };
  delete staleBody.revision_id;
  const staleLeaf = { revision_id: contentId('revision', staleBody), ...staleBody };
  fixture.snapshot.revisions.push(successor, staleLeaf);
  fixture.snapshot.unresolved_references[0].state = 'RESOLVED';
  fixture.snapshot = rehash(fixture.snapshot);
  let calls = 0;
  const result = await runProcessReferenceFollowup({ analysis_snapshot: fixture.snapshot,
    provider: { complete: async () => { calls += 1; } }, idempotency_key: 'stale-resolution' });
  assert.equal(calls, 0);
  assert.deepEqual(result.bundle.existing_resolution_inventory, []);
  assert.equal(result.bundle.skipped_work[0].state, 'RESOLVED_REFERENCE_NOT_CURRENT');
});

test('competing saved resolution leaves remain explicit instead of being accepted together', async () => {
  const fixture = snapshotFixture();
  const seeded = await runProcessReferenceFollowup({ analysis_snapshot: fixture.snapshot,
    provider: { complete: async request => ({ followup_batch_id: request.followup_batch_id, proposals: [{
      unresolved_reference_id: fixture.snapshot.unresolved_references[0].unresolved_reference_id,
      candidate_id: fixture.request.candidate_id, base_revision_id: fixture.snapshot.revisions[1].revision_id,
      field: 'related_bid_reference', reference: { candidate_id: fixture.bid.candidate_id,
        concept_id: 'bid.proposal', evidence_span_id: fixture.bid.evidence.evidence_span_id },
      relation_evidence: { source_unit_id: fixture.sourceUnit.source_unit_id,
        quotation: 'The August 11 Party 2 Proposal also (a) included a draft exclusivity agreement' }
    }], unresolved: [] }) }, idempotency_key: 'seed-competing-resolutions' });
  const first = seeded.bundle.successor_revisions[0];
  const siblingBody = { ...structuredClone(first), proposed_value: {
    ...structuredClone(first.proposed_value), scheduled_end_at: 'A competing stated time' } };
  delete siblingBody.revision_id;
  const sibling = { revision_id: contentId('revision', siblingBody), ...siblingBody };
  fixture.snapshot.revisions.push(first, sibling);
  fixture.snapshot.unresolved_references[0].state = 'RESOLVED';
  fixture.snapshot = rehash(fixture.snapshot);
  const result = await runProcessReferenceFollowup({ analysis_snapshot: fixture.snapshot,
    provider: { complete: async () => { throw new Error('must not call'); } },
    idempotency_key: 'competing-resolutions' });
  assert.deepEqual(result.bundle.existing_resolution_inventory, []);
  assert.equal(result.bundle.skipped_work[0].state, 'COMPETING_RESOLVED_REVISIONS');
});

test('competing current revisions remain explicit and no revision is selected', async () => {
  const fixture = snapshotFixture();
  const base = fixture.snapshot.revisions[1];
  const competingBody = { ...structuredClone(base), revision_id: undefined,
    prior_revision_id: base.revision_id, proposed_value: { ...structuredClone(base.proposed_value),
      requester: 'Party 2 representatives' } };
  delete competingBody.revision_id;
  const competing = { revision_id: contentId('revision', competingBody), ...competingBody };
  const otherBody = { ...structuredClone(base), revision_id: undefined,
    prior_revision_id: base.revision_id, proposed_value: { ...structuredClone(base.proposed_value),
      counterparty: 'Metsera Board' } };
  delete otherBody.revision_id;
  const other = { revision_id: contentId('revision', otherBody), ...otherBody };
  fixture.snapshot.revisions.push(competing, other);
  fixture.snapshot = rehash(fixture.snapshot);
  let calls = 0;
  const result = await runProcessReferenceFollowup({ analysis_snapshot: fixture.snapshot,
    provider: { complete: async () => { calls += 1; } }, idempotency_key: 'competing-leaves' });
  assert.equal(calls, 0);
  assert.equal(result.status, 'partial');
  assert.equal(result.bundle.skipped_work[0].state, 'COMPETING_BASE_REVISIONS');
});

test('a source-disputed reference stays explicit and creates no successor revision', async () => {
  const fixture = snapshotFixture();
  const result = await runProcessReferenceFollowup({ analysis_snapshot: fixture.snapshot,
    provider: { complete: async request => ({ followup_batch_id: request.followup_batch_id,
      proposals: [], unresolved: [{
        unresolved_reference_id: fixture.snapshot.unresolved_references[0].unresolved_reference_id,
        candidate_id: fixture.request.candidate_id, field: 'related_bid_reference',
        reason: 'CANDIDATE_CLASSIFICATION_DISPUTED'
      }] }) }, idempotency_key: 'source-disputed' });
  assert.equal(result.status, 'partial');
  assert.deepEqual(result.bundle.successor_revisions, []);
  assert.equal(result.bundle.unresolved_results[0].reason, 'CANDIDATE_CLASSIFICATION_DISPUTED');
});

test('wrong endpoints and altered relation quotations fail closed', async () => {
  const fixture = snapshotFixture();
  await assert.rejects(runProcessReferenceFollowup({ analysis_snapshot: fixture.snapshot,
    provider: { complete: async request => ({ followup_batch_id: request.followup_batch_id,
      proposals: [{ unresolved_reference_id: fixture.snapshot.unresolved_references[0].unresolved_reference_id,
        candidate_id: fixture.request.candidate_id, base_revision_id: fixture.snapshot.revisions[1].revision_id,
        field: 'related_bid_reference', reference: { candidate_id: fixture.bid.candidate_id,
          concept_id: 'bid.proposal', evidence_span_id: 'evidence-span:wrong' },
        relation_evidence: { source_unit_id: fixture.sourceUnit.source_unit_id,
          quotation: 'The August 11 Party 2 Proposal also included something else' } }], unresolved: [] }) },
    idempotency_key: 'wrong-endpoint' }), /REFERENCE_FOLLOWUP_ENDPOINT_INVALID/);

  await assert.rejects(runProcessReferenceFollowup({ analysis_snapshot: fixture.snapshot,
    provider: { complete: async request => ({ followup_batch_id: request.followup_batch_id,
      proposals: [{ unresolved_reference_id: fixture.snapshot.unresolved_references[0].unresolved_reference_id,
        candidate_id: fixture.request.candidate_id, base_revision_id: fixture.snapshot.revisions[1].revision_id,
        field: 'related_bid_reference', reference: { candidate_id: fixture.bid.candidate_id,
          concept_id: 'bid.proposal', evidence_span_id: fixture.bid.evidence.evidence_span_id },
        relation_evidence: { source_unit_id: fixture.sourceUnit.source_unit_id,
          quotation: 'The August 11 Party 2 Proposal also included something else' } }], unresolved: [] }) },
    idempotency_key: 'altered-quotation' }), /REFERENCE_FOLLOWUP_RELATION_EVIDENCE_INVALID/);
});

test('unknown output fields cannot smuggle a value rewrite into reference-only follow-up', async () => {
  const fixture = snapshotFixture();
  await assert.rejects(runProcessReferenceFollowup({ analysis_snapshot: fixture.snapshot,
    provider: { complete: async request => ({ followup_batch_id: request.followup_batch_id,
      proposed_value: { requester: 'Pfizer' }, proposals: [], unresolved: [{
        unresolved_reference_id: fixture.snapshot.unresolved_references[0].unresolved_reference_id,
        candidate_id: fixture.request.candidate_id, field: 'related_bid_reference',
        reason: 'NO_EXACT_SOURCE_LINK'
      }] }) }, idempotency_key: 'smuggled-rewrite' }), /REFERENCE_FOLLOWUP_OUTPUT_INVALID/);
});

test('relation evidence must be inside the exact bounded packet supplied to the provider', async () => {
  const fixture = snapshotFixture();
  const outside = unit('source-unit:outside', 200000,
    'A different paragraph also names the August 11 Party 2 Proposal.');
  fixture.snapshot.source_units.push(outside);
  fixture.snapshot = rehash(fixture.snapshot);
  await assert.rejects(runProcessReferenceFollowup({ analysis_snapshot: fixture.snapshot,
    provider: { complete: async request => ({ followup_batch_id: request.followup_batch_id,
      proposals: [{ unresolved_reference_id: fixture.snapshot.unresolved_references[0].unresolved_reference_id,
        candidate_id: fixture.request.candidate_id, base_revision_id: fixture.snapshot.revisions[1].revision_id,
        field: 'related_bid_reference', reference: { candidate_id: fixture.bid.candidate_id,
          concept_id: 'bid.proposal', evidence_span_id: fixture.bid.evidence.evidence_span_id },
        relation_evidence: { source_unit_id: outside.source_unit_id,
          quotation: 'the August 11 Party 2 Proposal' } }], unresolved: [] }) },
    idempotency_key: 'outside-packet' }), /REFERENCE_FOLLOWUP_RELATION_EVIDENCE_INVALID/);
});

test('relation evidence cannot come from the chosen endpoint own unrelated source unit', async () => {
  const fixture = snapshotFixture();
  const otherUnit = unit('source-unit:other-proposal', 200000,
    'Party 2 made a later proposal called the August 18 Party 2 Proposal.');
  const otherBid = candidate({ conceptId: 'bid.proposal', sourceUnit: otherUnit,
    quotation: 'Party 2 made a later proposal called the August 18 Party 2 Proposal',
    modelRunId: 'model-run:other-bid', value: { bidder: 'Party 2', target: 'Metsera',
      proposal_date: '2025-08-18', consideration: 'unspecified',
      proposal_label: 'August 18 Party 2 Proposal' } });
  fixture.snapshot.source_units.push(otherUnit);
  fixture.snapshot.candidates.push(otherBid);
  fixture.snapshot = rehash(fixture.snapshot);
  await assert.rejects(runProcessReferenceFollowup({ analysis_snapshot: fixture.snapshot,
    provider: { complete: async request => ({ followup_batch_id: request.followup_batch_id,
      proposals: [{ unresolved_reference_id: fixture.snapshot.unresolved_references[0].unresolved_reference_id,
        candidate_id: fixture.request.candidate_id, base_revision_id: fixture.snapshot.revisions[1].revision_id,
        field: 'related_bid_reference', reference: { candidate_id: otherBid.candidate_id,
          concept_id: otherBid.concept_id, evidence_span_id: otherBid.evidence.evidence_span_id },
        relation_evidence: { source_unit_id: otherUnit.source_unit_id,
          quotation: 'Party 2 made a later proposal called the August 18 Party 2 Proposal' } }],
      unresolved: [] }) }, idempotency_key: 'wrong-endpoint-self-quote' }),
  /REFERENCE_FOLLOWUP_RELATION_EVIDENCE_INVALID/);
});

test('the packet includes exact context evidence required by the selected successor revision', async () => {
  const fixture = snapshotFixture();
  const contextUnit = unit('source-unit:selected-revision-context', 100000,
    'Earlier context identifies Party 2 as the requester.');
  const contextEvidence = verifyQuotation(contextUnit, 'Party 2 as the requester');
  fixture.request.supporting_evidence.push(contextEvidence);
  fixture.request.supporting_evidence_span_ids.push(contextEvidence.evidence_span_id);
  fixture.snapshot.revisions[1].evidence_span_ids = [fixture.request.evidence.evidence_span_id];
  fixture.snapshot.revisions[1].context_field_support = {};
  fixture.snapshot.revisions[1].evidence_span_ids.push(contextEvidence.evidence_span_id);
  fixture.snapshot.revisions[1].context_field_support.requester = [contextEvidence.evidence_span_id];
  fixture.snapshot.source_units.unshift(contextUnit);
  fixture.snapshot = rehash(fixture.snapshot);
  let captured;
  await runProcessReferenceFollowup({ analysis_snapshot: fixture.snapshot,
    provider: { complete: async request => {
      captured = request;
      return { followup_batch_id: request.followup_batch_id, proposals: [], unresolved: [{
        unresolved_reference_id: fixture.snapshot.unresolved_references[0].unresolved_reference_id,
        candidate_id: fixture.request.candidate_id, field: 'related_bid_reference',
        reason: 'NO_EXACT_SOURCE_LINK'
      }] };
    } }, idempotency_key: 'selected-revision-context' });
  assert.ok(captured.source_units.some(row => row.source_unit_id === contextUnit.source_unit_id));
  assert.ok(captured.required_evidence.some(row =>
    row.evidence_span_id === contextEvidence.evidence_span_id));
});

test('a missing selected-revision evidence span is visible and prevents a provider call', async () => {
  const fixture = snapshotFixture();
  fixture.snapshot.revisions[1].evidence_span_ids = [fixture.request.evidence.evidence_span_id];
  fixture.snapshot.revisions[1].evidence_span_ids.push('evidence-span:missing-context');
  fixture.snapshot = rehash(fixture.snapshot);
  let calls = 0;
  const result = await runProcessReferenceFollowup({ analysis_snapshot: fixture.snapshot,
    provider: { complete: async () => { calls += 1; } },
    idempotency_key: 'missing-selected-context' });
  assert.equal(calls, 0);
  assert.equal(result.status, 'partial');
  assert.equal(result.bundle.skipped_work[0].state, 'REFERENCE_EVIDENCE_PACKET_INCOMPLETE');
  assert.deepEqual(result.bundle.skipped_work[0].unavailable_evidence_span_ids,
    ['evidence-span:missing-context']);
});

test('an oversized full-record packet remains visible and makes no provider call', async () => {
  const fixture = snapshotFixture();
  let calls = 0;
  const result = await runProcessReferenceFollowup({ analysis_snapshot: fixture.snapshot,
    provider: { complete: async () => { calls += 1; } }, idempotency_key: 'bounded',
    limits: { max_request_bytes: 256 } });
  assert.equal(calls, 0);
  assert.equal(result.status, 'partial');
  assert.equal(result.bundle.skipped_work[0].state, 'REFERENCE_REQUEST_BOUND_EXCEEDED');
});

test('the byte bound covers the complete provider request including purpose and idempotency key', async () => {
  const fixture = snapshotFixture();
  let captured;
  await runProcessReferenceFollowup({ analysis_snapshot: fixture.snapshot,
    provider: { complete: async request => {
      captured = request;
      return { followup_batch_id: request.followup_batch_id, proposals: [], unresolved: [{
        unresolved_reference_id: fixture.snapshot.unresolved_references[0].unresolved_reference_id,
        candidate_id: fixture.request.candidate_id, field: 'related_bid_reference',
        reason: 'NO_EXACT_SOURCE_LINK'
      }] };
    } }, idempotency_key: 'complete-request-bound' });
  let calls = 0;
  const result = await runProcessReferenceFollowup({ analysis_snapshot: fixture.snapshot,
    provider: { complete: async () => { calls += 1; } }, idempotency_key: 'complete-request-bound',
    limits: { max_request_bytes: Buffer.byteLength(JSON.stringify(captured), 'utf8') - 1 } });
  assert.equal(calls, 0);
  assert.equal(result.bundle.skipped_work[0].state, 'REFERENCE_REQUEST_BOUND_EXCEEDED');
});

test('an oversized provider response fails before it can create a successor revision', async () => {
  const fixture = snapshotFixture();
  await assert.rejects(runProcessReferenceFollowup({ analysis_snapshot: fixture.snapshot,
    provider: { complete: async request => ({ followup_batch_id: request.followup_batch_id,
      proposals: [], unresolved: [{
        unresolved_reference_id: fixture.snapshot.unresolved_references[0].unresolved_reference_id,
        candidate_id: fixture.request.candidate_id, field: 'related_bid_reference',
        reason: 'NO_EXACT_SOURCE_LINK', padding: 'x'.repeat(512)
      }] }) }, idempotency_key: 'response-bound', limits: { max_response_bytes: 256 } }),
  /REFERENCE_FOLLOWUP_RESPONSE_BOUND_EXCEEDED/);
});
