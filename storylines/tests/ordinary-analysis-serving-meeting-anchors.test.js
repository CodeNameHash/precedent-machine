'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');

const { projectOrdinaryChronologicalAccount }
  = require('../lib/client/ordinary-chronological-account');
const { selectOrdinaryChronologicalAccountPage }
  = require('../lib/server/ordinary-chronological-account-pages');
const { contentId } = require('../lib/storylines/phase0-analysis');
const { buildOrdinaryAnalysisServingArtifact, createOrdinaryAnalysisServingArtifactReader,
  MANIFEST_SCHEMA_1_2, DERIVATION_VERSION_1_2, DERIVATION_DIGEST_1_2 }
  = require('../lib/server/ordinary-analysis-serving-artifact');

const id = (kind, digit) => `${kind}:${digit.repeat(64)}`;
const ids = { job: id('ordinary-analysis-job', 'a'), run: id('analysis-run', 'b'),
  snapshot: id('analysis-snapshot', 'c'), audit: id('candidate-source-audit', 'd'),
  source: id('local-source-bundle', 'e'), meetingCandidate: id('candidate', '1'),
  decisionCandidate: id('candidate', '2'), meetingOccurrence: id('occurrence', '3'),
  decisionOccurrence: id('occurrence', '4'), meetingRevision: id('revision', '5'),
  decisionRevision: id('revision', '6'), meetingEvidence: id('evidence-span', '7'),
  decisionEvidence: id('evidence-span', '8'), unresolved: id('unresolved-reference', '9'),
  contactAnchorCandidate: id('candidate', 'a'), contactChildCandidate: id('candidate', 'b'),
  contactAnchorOccurrence: id('occurrence', 'c'), contactChildOccurrence: id('occurrence', 'd'),
  contactAnchorRevision: id('revision', 'e'), contactChildRevision: id('revision', 'f') };

function authority() {
  return { schema: 'storylines-ordinary-analysis-serving-authority/1.0.0',
    ordinary_analysis_job_id: ids.job, job_version: 4,
    request_binding: { host_id: 'local', source_bundle_id: ids.source,
      extraction_profile_identity: { profile_id: 'storylines-process-extraction', version: '2.0.0',
        contract_version: 'storylines-process-extraction/2.0.0', digest: '1'.repeat(64) },
      source_audit_profile_identity: { profile_id: 'storylines-candidate-source-audit', version: '2.1.0',
        contract_version: 'storylines-candidate-source-audit/2.1.0', digest: '2'.repeat(64) },
      runner_version: 'ordinary-analysis-runner/1.0.0', provider_settings_digest: '8'.repeat(64),
      assessment_partition: 'DEVELOPMENT' },
    ready_outcome: { analysis_run_id: ids.run, analysis_snapshot_id: ids.snapshot,
      candidate_source_audit_id: ids.audit, completed_source_units: 1, total_source_units: 1 },
    derivation_version: DERIVATION_VERSION_1_2, derivation_digest: DERIVATION_DIGEST_1_2,
    package_files: [{ relative_path: 'local-source-bundle.json', byte_length: 10,
      sha256: '4'.repeat(64) }, { relative_path: 'analysis/phase1a-analysis.json', byte_length: 10,
      sha256: '5'.repeat(64) }, { relative_path: 'analysis/candidate-source-audit.json',
      byte_length: 10, sha256: '6'.repeat(64) }] };
}
function revision(candidate_id, occurrence_id, revision_id, proposed_value, evidence_span_id) {
  return { candidate_id, occurrence_id, revision_id, proposed_value, evidence_span_id,
    producer_model_run_id: id('model-run', 'a'), disposition: 'resolved',
    disposition_reason: 'KNOWN_CONCEPT_EXACT_PROOF', review_state: 'PROPOSED' };
}
function draft() {
  const meeting = { meeting_date: '2025-06-03', meeting_label: 'Board meeting' };
  const decision = { decision_date: '2025-06-03', decision_body: 'Board',
    decision_action: 'Approved next steps', relative_time: 'At the meeting',
    related_event_references: [], conditions: [], subject: 'Next steps' };
  const contact = party => ({ contact_date: '2025-06-03', relative_time: null,
    actors: ['Target advisers', party], contact_form: 'discussions',
    subject: `${party} interest in a transaction`, conditions: [], related_event_references: [] });
  const contactAnchor = contact('Party 1'); const contactChild = contact('Party 2');
  const proposals = [{ candidate_id: ids.meetingCandidate, concept_id: 'meeting.occurrence',
    value: meeting, disposition: 'resolved', review_state: 'PROPOSED',
    evidence_span_ids: [ids.meetingEvidence], revisions: [revision(ids.meetingCandidate,
      ids.meetingOccurrence, ids.meetingRevision, meeting, ids.meetingEvidence)] },
  { candidate_id: ids.decisionCandidate, concept_id: 'governance.decision', value: decision,
    disposition: 'resolved', review_state: 'PROPOSED', evidence_span_ids: [ids.decisionEvidence],
    revisions: [revision(ids.decisionCandidate, ids.decisionOccurrence, ids.decisionRevision,
      decision, ids.decisionEvidence)] },
  { candidate_id: ids.contactAnchorCandidate, concept_id: 'contact.event', value: contactAnchor,
    disposition: 'resolved', review_state: 'PROPOSED', evidence_span_ids: [ids.decisionEvidence],
    revisions: [revision(ids.contactAnchorCandidate, ids.contactAnchorOccurrence,
      ids.contactAnchorRevision, contactAnchor, ids.decisionEvidence)] },
  { candidate_id: ids.contactChildCandidate, concept_id: 'contact.event', value: contactChild,
    disposition: 'resolved', review_state: 'PROPOSED', evidence_span_ids: [ids.decisionEvidence],
    revisions: [revision(ids.contactChildCandidate, ids.contactChildOccurrence,
      ids.contactChildRevision, contactChild, ids.decisionEvidence)] }];
  return { state: 'READY', ordinary_analysis_job_id: ids.job, analysis_run_id: ids.run,
    analysis_snapshot_id: ids.snapshot, result: { schema: 'storylines-read-scope/1.0.0',
      read_scope: { analysis_run_id: ids.run }, scope_kind: 'ANALYSIS_RUN',
      transaction_id: 'transaction:test', analysis_snapshot_id: ids.snapshot, status: 'ready',
      release: null, facts: [], proposals, execution_coverage: { status: 'COMPLETE',
        processed_source_unit_ids: [id('source-unit', '1')], failed_source_unit_ids: [],
        source_gaps: [] }, trust: { excluded_items: [], legal_meaning_state: 'PROPOSED' },
      evidence_span_ids: [ids.meetingEvidence, ids.decisionEvidence].sort() } };
}
function evidence(evidenceSpanId, start) {
  return { schema: 'storylines-scoped-evidence/1.0.0',
    read_scope: { analysis_run_id: ids.run }, evidence_span_id: evidenceSpanId,
    document_id: '1'.repeat(64), source_unit_id: id('source-unit', '1'),
    start_byte: start, end_byte: start + 5, quotation: 'alpha',
    context_start_byte: start, context_end_byte: start + 5, context_text: 'alpha' };
}
function anchors(verifiedDraft) {
  const account = projectOrdinaryChronologicalAccount(verifiedDraft.result);
  return { account, value: { schema: 'storylines-reading-meeting-anchors/1.1.0',
    ordinary_chronological_account_id: selectOrdinaryChronologicalAccountPage(account)
      .ordinary_chronological_account_id,
    analysis_snapshot_id: ids.snapshot, anchors: [{ child_occurrence_id: ids.decisionOccurrence,
      meeting_occurrence_id: ids.meetingOccurrence, child_candidate_id: ids.decisionCandidate,
      meeting_candidate_id: ids.meetingCandidate, document_id: '1'.repeat(64),
      source_unit_id: id('source-unit', '1'), child_evidence_span_id: ids.decisionEvidence,
      meeting_evidence_span_id: ids.meetingEvidence,
      basis: 'EXPLICIT_UNRESOLVED_MEETING_REFERENCE',
      unresolved_reference_id: ids.unresolved }], source_links: [{
      anchor_occurrence_id: ids.contactAnchorOccurrence,
      child_occurrence_id: ids.contactChildOccurrence,
      anchor_candidate_id: ids.contactAnchorCandidate,
      child_candidate_id: ids.contactChildCandidate,
      anchor_concept_id: 'contact.event', child_concept_id: 'contact.event',
      document_id: '1'.repeat(64), source_unit_id: id('source-unit', '1'),
      anchor_evidence_span_id: ids.decisionEvidence,
      child_evidence_span_id: ids.decisionEvidence,
      basis: 'EXPLICIT_EACH_OF_CONTACT_LIST' }] } };
}
function stored(artifact) {
  return new Map(artifact.objects.map(object => [object.object_id, object.readBytes()]));
}
function bytes(value) { return Buffer.from(`${JSON.stringify(value)}\n`); }
function sha256(value) { return createHash('sha256').update(value).digest('hex'); }
function manyAnchors() {
  const selectedId = (kind, number) => `${kind}:${number.toString(16).padStart(64, '0')}`;
  const meeting = { candidate: selectedId('candidate', 100),
    occurrence: selectedId('occurrence', 100), revision: selectedId('revision', 100),
    evidence: selectedId('evidence-span', 100),
    value: { meeting_date: '2025-06-03', meeting_label: 'Board meeting' } };
  const decisions = Array.from({ length: 6 }, (_, index) => ({
    candidate: selectedId('candidate', 101 + index),
    occurrence: selectedId('occurrence', 101 + index),
    revision: selectedId('revision', 101 + index),
    evidence: selectedId('evidence-span', 101 + index),
    value: { decision_date: '2025-06-03', decision_body: 'Board',
      decision_action: `Approved action ${index + 1}`, relative_time: 'At the meeting',
      related_event_references: [], conditions: [], subject: `Action ${index + 1}` } }));
  const proposals = [{ candidate_id: meeting.candidate, concept_id: 'meeting.occurrence',
    value: meeting.value, disposition: 'resolved', review_state: 'PROPOSED',
    evidence_span_ids: [meeting.evidence], revisions: [revision(meeting.candidate,
      meeting.occurrence, meeting.revision, meeting.value, meeting.evidence)] },
  ...decisions.map(row => ({ candidate_id: row.candidate, concept_id: 'governance.decision',
    value: row.value, disposition: 'resolved', review_state: 'PROPOSED',
    evidence_span_ids: [row.evidence], revisions: [revision(row.candidate, row.occurrence,
      row.revision, row.value, row.evidence)] }))];
  const verifiedDraft = { state: 'READY', ordinary_analysis_job_id: ids.job,
    analysis_run_id: ids.run, analysis_snapshot_id: ids.snapshot,
    result: { schema: 'storylines-read-scope/1.0.0',
      read_scope: { analysis_run_id: ids.run }, scope_kind: 'ANALYSIS_RUN',
      transaction_id: 'transaction:test', analysis_snapshot_id: ids.snapshot, status: 'ready',
      release: null, facts: [], proposals, execution_coverage: { status: 'COMPLETE',
        processed_source_unit_ids: [id('source-unit', '1')], failed_source_unit_ids: [],
        source_gaps: [] }, trust: { excluded_items: [], legal_meaning_state: 'PROPOSED' },
      evidence_span_ids: [meeting.evidence, ...decisions.map(row => row.evidence)].sort() } };
  const account = projectOrdinaryChronologicalAccount(verifiedDraft.result);
  const value = { schema: 'storylines-reading-meeting-anchors/1.1.0',
    ordinary_chronological_account_id: selectOrdinaryChronologicalAccountPage(account)
      .ordinary_chronological_account_id,
    analysis_snapshot_id: ids.snapshot, anchors: decisions.map(row => ({
      child_occurrence_id: row.occurrence, meeting_occurrence_id: meeting.occurrence,
      child_candidate_id: row.candidate, meeting_candidate_id: meeting.candidate,
      document_id: '1'.repeat(64), source_unit_id: id('source-unit', '1'),
      child_evidence_span_id: row.evidence, meeting_evidence_span_id: meeting.evidence,
      basis: 'EXPLICIT_MEETING_RELATIVE_TIME', unresolved_reference_id: null
    })).sort((left, right) => left.child_occurrence_id.localeCompare(right.child_occurrence_id)),
    source_links: [] };
  const evidenceValues = [meeting.evidence, ...decisions.map(row => row.evidence)]
    .sort().map((evidenceSpanId, index) => evidence(evidenceSpanId, 10 + (index * 10)));
  return { verifiedDraft, account, value, evidenceValues };
}

test('1.2 serves a separate immutable display-anchor object bound to the draft account', async () => {
  assert.equal(MANIFEST_SCHEMA_1_2, 'storylines-ordinary-analysis-serving-manifest/1.2.0');
  assert.equal(DERIVATION_VERSION_1_2,
    'storylines-ordinary-analysis-serving-derivation/1.2.0');
  assert.equal(DERIVATION_DIGEST_1_2,
    'c20272ae3a0832b7383ff38578819b4f6c8a9bf7b193f5c73ee2c3fa1077a69e');
  const verifiedDraft = draft(); const proof = anchors(verifiedDraft);
  const artifact = buildOrdinaryAnalysisServingArtifact({ authority: authority(),
    verified_draft: verifiedDraft,
    verified_evidence: [evidence(ids.meetingEvidence, 10),
      evidence(ids.decisionEvidence, 20)].sort((a, b) =>
      a.evidence_span_id.localeCompare(b.evidence_span_id)),
    verified_meeting_anchors: proof.value });
  assert.equal(artifact.manifest.schema, MANIFEST_SCHEMA_1_2);
  assert.match(artifact.manifest.meeting_anchors.object_id,
    /^ordinary-analysis-serving-meeting-anchors:/);
  assert.equal(artifact.objects.filter(object => object.kind === 'meeting-anchors').length, 1);
  const objects = stored(artifact);
  const opened = await createOrdinaryAnalysisServingArtifactReader({
    expected_manifest: artifact.manifest_descriptor, expected_authority: authority(),
    read_object: async descriptor => objects.get(
      descriptor.serving_manifest_id || descriptor.object_id) || null }).open();
  assert.deepEqual(await opened.readMeetingAnchors(proof.account), proof.value);
  const returned = await opened.readMeetingAnchors(proof.account);
  returned.anchors.length = 0;
  assert.deepEqual(await opened.readMeetingAnchors(proof.account), proof.value);
});

test('1.2 accepts the exact proposal-calculation display link with an unstated child date', () => {
  const verifiedDraft = draft();
  const proposal = verifiedDraft.result.proposals.find(row => row.candidate_id
    === ids.contactAnchorCandidate);
  const calculation = verifiedDraft.result.proposals.find(row => row.candidate_id
    === ids.contactChildCandidate);
  proposal.concept_id = 'bid.proposal';
  proposal.value = { proposal_date: '2025-06-03', bidder: 'Pfizer',
    consideration: 'Up to $39.00 per share' };
  proposal.revisions[0].proposed_value = structuredClone(proposal.value);
  calculation.concept_id = 'process.consideration_calculation';
  calculation.value = { calculation_kind: 'CONSIDERATION', subject: 'Maximum consideration',
    inputs: [], formula: '$34.00 plus up to $5.00', result_amount: '39.00',
    result_unit: 'MONEY', result_currency: 'USD', result_basis: 'PER_SHARE',
    conversion_inputs: [], conversion_formula: null, result_origin: 'SOURCE_REPORTED',
    related_event_references: [] };
  calculation.revisions[0].proposed_value = structuredClone(calculation.value);
  const proof = anchors(verifiedDraft);
  Object.assign(proof.value.source_links[0], {
    anchor_concept_id: 'bid.proposal', child_concept_id: 'process.consideration_calculation',
    basis: 'EXACT_PROPOSAL_CONSIDERATION_CALCULATION'
  });
  assert.doesNotThrow(() => buildOrdinaryAnalysisServingArtifact({ authority: authority(),
    verified_draft: verifiedDraft,
    verified_evidence: [evidence(ids.meetingEvidence, 10),
      evidence(ids.decisionEvidence, 20)].sort((a, b) =>
      a.evidence_span_id.localeCompare(b.evidence_span_id)),
    verified_meeting_anchors: proof.value }));
});

test('1.2 refuses anchor/account rebinding and malformed proof', async () => {
  const verifiedDraft = draft(); const proof = anchors(verifiedDraft);
  for (const change of [value => { value.ordinary_chronological_account_id = id('ordinary-chronological-account', 'f'); },
    value => { value.anchors[0].child_candidate_id = id('candidate', 'f'); },
    value => { value.anchors[0].basis = 'SAME_DATE'; },
    value => { value.anchors[0].unresolved_reference_id = null; },
    value => { value.source_links[0].child_candidate_id = ids.decisionCandidate; },
    value => { value.source_links[0].basis = 'SAME_EVIDENCE'; },
    value => { value.source_links[0].child_concept_id = 'negotiation.event'; },
    value => { value.source_links[0].document_id = '2'.repeat(64); },
    value => { value.source_links[0].source_unit_id = id('source-unit', '2'); },
    value => { value.anchors[0].document_id = '2'.repeat(64); },
    value => { value.anchors[0].source_unit_id = id('source-unit', '2'); }]) {
    const changed = structuredClone(proof.value); change(changed);
    assert.throws(() => buildOrdinaryAnalysisServingArtifact({ authority: authority(),
      verified_draft: verifiedDraft,
      verified_evidence: [evidence(ids.meetingEvidence, 10),
        evidence(ids.decisionEvidence, 20)].sort((a, b) =>
        a.evidence_span_id.localeCompare(b.evidence_span_id)),
      verified_meeting_anchors: changed }), /MEETING_ANCHORS_INVALID/);
  }
});

test('1.2 refuses unequal valid source spans before creating an object', () => {
  const verifiedDraft = draft();
  verifiedDraft.result.proposals.find(row => row.candidate_id === ids.contactChildCandidate)
    .evidence_span_ids.push(ids.meetingEvidence);
  const proof = anchors(verifiedDraft);
  proof.value.source_links[0].child_evidence_span_id = ids.meetingEvidence;
  assert.throws(() => buildOrdinaryAnalysisServingArtifact({ authority: authority(),
    verified_draft: verifiedDraft,
    verified_evidence: [evidence(ids.meetingEvidence, 10),
      evidence(ids.decisionEvidence, 20)].sort((a, b) =>
      a.evidence_span_id.localeCompare(b.evidence_span_id)),
    verified_meeting_anchors: proof.value }), /MEETING_ANCHORS_INVALID/);
});

test('1.2 reader fails closed for a missing or changed anchor object', async () => {
  const verifiedDraft = draft(); const proof = anchors(verifiedDraft);
  const artifact = buildOrdinaryAnalysisServingArtifact({ authority: authority(),
    verified_draft: verifiedDraft,
    verified_evidence: [evidence(ids.meetingEvidence, 10),
      evidence(ids.decisionEvidence, 20)].sort((a, b) =>
      a.evidence_span_id.localeCompare(b.evidence_span_id)),
    verified_meeting_anchors: proof.value });
  for (const mode of ['missing', 'changed']) {
    const objects = stored(artifact);
    const descriptor = artifact.manifest.meeting_anchors;
    if (mode === 'missing') objects.delete(descriptor.object_id);
    else objects.set(descriptor.object_id, Buffer.from('{}\n'));
    const opened = await createOrdinaryAnalysisServingArtifactReader({
      expected_manifest: artifact.manifest_descriptor, expected_authority: authority(),
      read_object: async row => objects.get(row.serving_manifest_id || row.object_id) || null
    }).open();
    await assert.rejects(opened.readMeetingAnchors(proof.account),
      new RegExp(`SERVING_ARTIFACT_OBJECT_${mode === 'missing' ? 'MISSING' : 'INVALID'}`));
  }
});

test('1.2 reader rejects correctly addressed proof rebound to another source', async () => {
  const verifiedDraft = draft(); const proof = anchors(verifiedDraft);
  const artifact = buildOrdinaryAnalysisServingArtifact({ authority: authority(),
    verified_draft: verifiedDraft,
    verified_evidence: [evidence(ids.meetingEvidence, 10),
      evidence(ids.decisionEvidence, 20)].sort((a, b) =>
      a.evidence_span_id.localeCompare(b.evidence_span_id)),
    verified_meeting_anchors: proof.value });
  for (const field of ['document_id', 'source_unit_id']) {
    const changed = structuredClone(proof.value);
    changed.source_links[0][field] = field === 'document_id'
      ? '2'.repeat(64) : id('source-unit', '2');
    const changedBytes = bytes(changed);
    const objectId = contentId('ordinary-analysis-serving-meeting-anchors', changed);
    const manifest = structuredClone(artifact.manifest);
    manifest.meeting_anchors = { object_id: objectId, byte_length: changedBytes.length,
      sha256: sha256(changedBytes) };
    const { serving_manifest_id: omitted, ...body } = manifest;
    manifest.serving_manifest_id = contentId('ordinary-analysis-serving-manifest', body);
    const manifestBytes = bytes(manifest);
    const descriptor = { serving_manifest_id: manifest.serving_manifest_id,
      byte_length: manifestBytes.length, sha256: sha256(manifestBytes) };
    const objects = stored(artifact);
    objects.set(objectId, changedBytes);
    objects.set(manifest.serving_manifest_id, manifestBytes);
    const opened = await createOrdinaryAnalysisServingArtifactReader({
      expected_manifest: descriptor, expected_authority: authority(),
      read_object: async row => objects.get(row.serving_manifest_id || row.object_id) || null
    }).open();
    await assert.rejects(opened.readMeetingAnchors(proof.account), /OBJECT_INVALID/);
  }
});

test('1.2 reads referenced evidence with at most four concurrent storage operations', async () => {
  const selected = manyAnchors();
  const artifact = buildOrdinaryAnalysisServingArtifact({ authority: authority(),
    verified_draft: selected.verifiedDraft, verified_evidence: selected.evidenceValues,
    verified_meeting_anchors: selected.value });
  const objects = stored(artifact);
  const evidenceObjects = new Set(artifact.manifest.evidence.objects.map(row => row.object_id));
  let active = 0; let maximum = 0;
  const opened = await createOrdinaryAnalysisServingArtifactReader({
    expected_manifest: artifact.manifest_descriptor, expected_authority: authority(),
    read_object: async row => {
      const objectId = row.serving_manifest_id || row.object_id;
      if (evidenceObjects.has(objectId)) {
        active += 1; maximum = Math.max(maximum, active);
        await new Promise(resolve => setImmediate(resolve));
        active -= 1;
      }
      return objects.get(objectId) || null;
    }
  }).open();
  assert.deepEqual(await opened.readMeetingAnchors(selected.account), selected.value);
  assert.ok(maximum <= 4, `observed ${maximum} concurrent evidence reads`);
});

test('1.2 drains started evidence reads before returning the first failure', async () => {
  const selected = manyAnchors();
  const artifact = buildOrdinaryAnalysisServingArtifact({ authority: authority(),
    verified_draft: selected.verifiedDraft, verified_evidence: selected.evidenceValues,
    verified_meeting_anchors: selected.value });
  const objects = stored(artifact);
  const evidenceObjectIds = artifact.manifest.evidence.objects.map(row => row.object_id);
  const evidenceObjects = new Set(evidenceObjectIds);
  const failedObjectId = evidenceObjectIds[0];
  let active = 0; let started = 0; let completed = 0;
  const opened = await createOrdinaryAnalysisServingArtifactReader({
    expected_manifest: artifact.manifest_descriptor, expected_authority: authority(),
    read_object: async row => {
      const objectId = row.serving_manifest_id || row.object_id;
      if (evidenceObjects.has(objectId)) {
        active += 1; started += 1;
        await new Promise(resolve => setImmediate(resolve));
        active -= 1;
        if (objectId === failedObjectId) throw new Error('SELECTED_EVIDENCE_READ_FAILED');
        completed += 1;
      }
      return objects.get(objectId) || null;
    }
  }).open();
  await assert.rejects(opened.readMeetingAnchors(selected.account),
    /SELECTED_EVIDENCE_READ_FAILED/);
  assert.equal(active, 0);
  assert.equal(started, 4);
  assert.equal(completed, 3);
});

test('1.2 requires anchors while older derivations reject the extra object', () => {
  const verifiedDraft = draft(); const proof = anchors(verifiedDraft);
  const v12 = authority();
  assert.throws(() => buildOrdinaryAnalysisServingArtifact({ authority: v12,
    verified_draft: verifiedDraft, verified_evidence: [evidence(ids.meetingEvidence, 10),
      evidence(ids.decisionEvidence, 20)].sort((a, b) =>
      a.evidence_span_id.localeCompare(b.evidence_span_id)) }), /INPUT_INVALID/);
  const v11 = authority();
  const serving = require('../lib/server/ordinary-analysis-serving-artifact');
  v11.derivation_version = serving.DERIVATION_VERSION_1_1;
  v11.derivation_digest = serving.DERIVATION_DIGEST_1_1;
  assert.throws(() => buildOrdinaryAnalysisServingArtifact({ authority: v11,
    verified_draft: verifiedDraft, verified_evidence: [evidence(ids.meetingEvidence, 10),
      evidence(ids.decisionEvidence, 20)].sort((a, b) =>
      a.evidence_span_id.localeCompare(b.evidence_span_id)),
    verified_meeting_anchors: proof.value }), /INPUT_INVALID/);
});
