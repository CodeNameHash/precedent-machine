const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { PGlite } = require('@electric-sql/pglite');

const { contentId } = require('../lib/storylines/phase0-analysis');
const { createFilePhase1BStore, createMemoryPhase1BStore,
  initialState } = require('../lib/storylines/phase1b-store');
const { analysisSnapshot } = require('./helpers/phase1b-fixture');
const { createPhase1BReviewRuntime, createSupabasePhase1BStore,
  METSERA_PHASE1C_WORKSPACE_KEY } = require('../lib/server/phase1b-review-store');
const { createOrderedSectionFixture, createOrderedSectionProvider,
  createOrderedSectionSourceCore } = require('./helpers/phase1c-ordered-section-fixture');
const { createMemoryPhase1AStore, createOccurrenceId, createPhase1AAnalysis, createRevisionId,
  verifyQuotation } = require('../lib/storylines/phase1a-analysis');
const { createModelProvider } = require('../lib/storylines/phase1a-model-provider');
const { PROCESS_EXTRACTION_PROFILE } = require('../lib/storylines/phase1c-process-profile');
const { REFERENCE_FOLLOWUP_PROFILE_V1_1, runProcessReferenceFollowup }
  = require('../lib/storylines/phase1c-reference-followup');
const { buildReferenceFollowupChildSnapshot }
  = require('../lib/storylines/phase1c-reference-followup-child');
const { createReviewWorkflow } = require('../lib/storylines/phase1b-review');

const PARENT_KEY = 'metsera-phase1b-bid-refinement';
const CHILD_KEY = 'metsera-phase1c-process';

function identified(domain, field, body) {
  return { [field]: contentId(domain, body), ...body };
}

function sharedAdmissionId(transactionId, documents) {
  function canonical(value) {
    if (value === null || typeof value !== 'object') return JSON.stringify(value);
    if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
    return `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${canonical(value[key])}`).join(',')}}`;
  }
  const domain = Buffer.from('SHARED_SOURCE_ADMISSION_SET/V1');
  const body = { schema_version: 'SHARED_SOURCE_ADMISSION_SET/V1', transaction_id: transactionId,
    document_ids: documents.map(document => document.document_id),
    component_version: documents[0].shared_component_version,
    component_digest: documents[0].component_code_digest };
  return crypto.createHash('sha256').update(Buffer.concat([
    Buffer.from('CANONICAL_CONTENT_ID/V1\0'), Buffer.from(String(domain.length)), Buffer.from(':'), domain,
    Buffer.from('\0'), Buffer.from(canonical(body))
  ])).digest('hex');
}

function readdressSnapshot(snapshot) {
  const body = structuredClone(snapshot);
  delete body.analysis_snapshot_id;
  return identified('analysis-snapshot', 'analysis_snapshot_id', body);
}

function childSnapshot(parent, suffix = '') {
  const fixture = createOrderedSectionFixture();
  if (suffix) {
    fixture.document.document_id = `${fixture.document.document_id}:${suffix}`;
    fixture.document.admitted_source_id = fixture.document.document_id;
    fixture.source_units = fixture.source_units.map(unit => ({ ...unit, document_id: fixture.document.document_id }));
  }
  const body = {
    contract_version: 'storylines-phase1a-analysis/1.0.0',
    transaction_id: parent.transaction_id,
    admission_set_id: sharedAdmissionId(parent.transaction_id, [fixture.document]),
    status: 'completed',
    extraction_profile: structuredClone(PROCESS_EXTRACTION_PROFILE),
    documents: [fixture.document],
    source_units: fixture.source_units,
    candidates: [], occurrences: [], revisions: [], links: [], unresolved_references: [],
    coverage_records: [], execution_coverage: { status: 'COMPLETE',
      processed_source_unit_ids: fixture.source_units.map(unit => unit.source_unit_id),
      failed_source_unit_ids: [], source_gaps: [] },
    factual_output: []
  };
  return identified('analysis-snapshot', 'analysis_snapshot_id', body);
}

async function engineChildSnapshot(parent) {
  const fixture = createOrderedSectionFixture();
  fixture.transactionId = parent.transaction_id;
  fixture.admissionSetId = sharedAdmissionId(fixture.transactionId, [fixture.document]);
  const profile = structuredClone(PROCESS_EXTRACTION_PROFILE);
  const provider = createModelProvider({ provider: 'recorded-test', model: 'recorded-test-model',
    parameters: { live_call: false }, usageFor: () => ({ input_tokens: 1, output_tokens: 1, cost_usd: 0 }),
    complete: async request => request.purpose === 'section-reconciliation'
      ? { resolved_reference_ids: [], clarifications: [], links: [] }
      : request.sequence_index === 0 ? { candidates: [{ concept_id: 'meeting.occurrence',
        value: { meeting_date: null, meeting_label: 'initial approach' },
        quotation: request.source_unit.text,
        field_evidence: {
          meeting_date: { origin: 'CURRENT_EVIDENCE', evidence_span_ids: [] },
          meeting_label: { origin: 'CURRENT_EVIDENCE', evidence_span_ids: [] }
        } }], unresolved_references: [], proposed_coverage: {
        state: 'COMPLETE', concept_ids: ['meeting.occurrence']
      } } : { candidates: [], unresolved_references: [],
        proposed_coverage: { state: 'COMPLETE', concept_ids: [] } } });
  const analysis = createPhase1AAnalysis({ sourceCore: createOrderedSectionSourceCore(fixture), provider,
    store: createMemoryPhase1AStore(), extractionProfile: profile });
  const started = await analysis.startStorylineAnalysis({ transaction_id: fixture.transactionId,
    admission_set_id: fixture.admissionSetId, extraction_profile_id: profile.profile_id,
    idempotency_key: 'child-install-engine-shape', ordered_section: fixture.orderedSection });
  const result = await analysis.resumeStorylineAnalysis(started.analysis_run_id);
  return analysis.store.getSnapshot(result.analysis_snapshot_id);
}

async function engineClarifiedChildSnapshot(parent) {
  const fixture = createOrderedSectionFixture();
  fixture.transactionId = parent.transaction_id;
  fixture.admissionSetId = sharedAdmissionId(fixture.transactionId, [fixture.document]);
  const analysis = createPhase1AAnalysis({ sourceCore: createOrderedSectionSourceCore(fixture),
    provider: createOrderedSectionProvider({ forwardReference: true }), store: createMemoryPhase1AStore(),
    extractionProfile: fixture.profile });
  const started = await analysis.startStorylineAnalysis({ transaction_id: fixture.transactionId,
    admission_set_id: fixture.admissionSetId, extraction_profile_id: fixture.profile.profile_id,
    idempotency_key: 'child-install-clarification-shape', ordered_section: fixture.orderedSection });
  const result = await analysis.resumeStorylineAnalysis(started.analysis_run_id);
  return analysis.store.getSnapshot(result.analysis_snapshot_id);
}

function processCandidate(conceptId, value, sourceUnit, quotation, modelRunId) {
  const evidence = verifyQuotation(sourceUnit, quotation);
  const identity = { concept_id: conceptId, value: structuredClone(value),
    document_id: sourceUnit.document_id, source_unit_id: sourceUnit.source_unit_id, evidence,
    producer_model_run_id: modelRunId, extraction_profile_id: PROCESS_EXTRACTION_PROFILE.profile_id,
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

async function producedReferenceFollowupChild(parent) {
  let child = childSnapshot(parent);
  child.extraction_profile = structuredClone(PROCESS_EXTRACTION_PROFILE);
  const sourceUnit = child.source_units[0];
  const bid = processCandidate('bid.proposal', { bidder: 'Party A', target: 'Target',
    proposal_date: '2026-09-05', consideration: 'unspecified', proposal_label: 'initial approach' },
  sourceUnit, 'initial approach', 'model-run:bid');
  const request = processCandidate('exclusivity.request', { request_date: '2026-09-05', requester: 'Party A',
    counterparty: 'Target', related_bid_reference: null, scheduled_end_at: 'not stated' },
  sourceUnit, 'timing not stated', 'model-run:request');
  child.candidates = [bid, request];
  child.occurrences = child.candidates.map(candidate => ({
    occurrence_id: createOccurrenceId(candidate, PROCESS_EXTRACTION_PROFILE.occurrence_identity_version),
    concept_id: candidate.concept_id, document_id: candidate.document_id,
    source_unit_id: candidate.source_unit_id, review_state: 'PROPOSED'
  }));
  child.revisions = child.candidates.map((candidate, index) => ({
    revision_id: createRevisionId(candidate, child.occurrences[index].occurrence_id),
    occurrence_id: child.occurrences[index].occurrence_id, candidate_id: candidate.candidate_id,
    proposed_value: structuredClone(candidate.value), evidence_span_id: candidate.evidence.evidence_span_id,
    producer_model_run_id: candidate.producer_model_run_id,
    disposition: candidate.disposition, disposition_reason: candidate.disposition_reason, review_state: 'PROPOSED'
  }));
  const referenceEvidence = verifyQuotation(sourceUnit, 'initial approach');
  const referenceText = 'exclusivity.request.related_bid_reference:UNAVAILABLE_REFERENCE:bid.proposal:initial approach';
  const referenceBody = { reference_text: referenceText, related_candidate_id: request.candidate_id,
    document_id: sourceUnit.document_id, source_unit_id: sourceUnit.source_unit_id,
    evidence_span_id: referenceEvidence.evidence_span_id };
  child.unresolved_references = [{ unresolved_reference_id: contentId('unresolved-reference', referenceBody),
    ...referenceBody,
    evidence: referenceEvidence, state: 'UNRESOLVED' }];
  child.clarification_queue = [];
  child = readdressSnapshot(child);
  const produced = await runProcessReferenceFollowup({ analysis_snapshot: child,
    idempotency_key: 'child-workspace-real-producer', provider: { complete: async providerRequest => ({
      followup_batch_id: providerRequest.followup_batch_id, proposals: [{
        unresolved_reference_id: child.unresolved_references[0].unresolved_reference_id,
        candidate_id: request.candidate_id, base_revision_id: child.revisions[1].revision_id,
        field: 'related_bid_reference', reference: { candidate_id: bid.candidate_id,
          concept_id: bid.concept_id, evidence_span_id: bid.evidence.evidence_span_id },
        relation_evidence: { source_unit_id: sourceUnit.source_unit_id,
          quotation: 'an initial approach, with timing not stated' }
      }], unresolved: []
    }) } });
  const successor = produced.bundle.successor_revisions[0];
  child.revisions.push(successor);
  child.unresolved_references[0].state = 'RESOLVED';
  child.clarification_queue.push({ clarification_revision_id: successor.revision_id,
    candidate_id: successor.candidate_id, prior_revision_id: successor.prior_revision_id,
    unresolved_reference_id: successor.unresolved_reference_id,
    unresolved_reference_evidence_span_id: successor.unresolved_reference_evidence_span_id,
    review_state: 'PROPOSED' });
  return { child: readdressSnapshot(child), produced };
}

function releasedParent(snapshot) {
  const state = initialState(snapshot);
  const trust = identified('trust-envelope', 'trust_envelope_id', {
    analysis_snapshot_id: snapshot.analysis_snapshot_id,
    admission_set_id: snapshot.admission_set_id,
    confirmed_coverage: [], excluded_items: []
  });
  const reviewed = identified('reviewed-snapshot', 'reviewed_snapshot_id', {
    analysis_snapshot_id: snapshot.analysis_snapshot_id,
    admission_set_id: snapshot.admission_set_id,
    review_head_id: 'review-overlay:parent',
    coverage_confirmation_ids: [], trust_envelope_id: trust.trust_envelope_id,
    narrative_revision_id: null, accepted_revisions: [{
      occurrence_id: snapshot.occurrences[0].occurrence_id,
      revision_id: snapshot.revisions[0].revision_id,
      candidate_id: snapshot.candidates[0].candidate_id,
      concept_id: snapshot.candidates[0].concept_id,
      value: snapshot.revisions[0].proposed_value,
      evidence_span_id: snapshot.candidates[0].evidence.evidence_span_id
    }], sealed_by: 'lawyer-ben',
    sealed_at: '2026-09-05T18:58:42.000Z'
  });
  const release = identified('storyline-release', 'storyline_release_id', {
    transaction_id: snapshot.transaction_id,
    analysis_snapshot_id: snapshot.analysis_snapshot_id,
    reviewed_snapshot_id: reviewed.reviewed_snapshot_id,
    parent_release_id: null, release_state: 'REVIEWED', published_by: 'lawyer-ben',
    published_at: '2026-09-05T18:58:42.536Z'
  });
  state.overlay_head_id = reviewed.review_head_id;
  state.review_overlays.push({ review_overlay_id: reviewed.review_head_id, review_state: 'ACCEPTED' });
  state.review_comments.push({ review_comment_id: 'review-comment:parent', comment: 'Parent only' });
  state.trust_envelopes[trust.trust_envelope_id] = trust;
  state.reviewed_snapshots[reviewed.reviewed_snapshot_id] = reviewed;
  state.releases[release.storyline_release_id] = release;
  state.release_pointer = { active_release_id: release.storyline_release_id,
    former_release_id: null, activated_by: 'lawyer-ben', activated_at: '2026-09-05T18:58:49.406Z' };
  return { state, trust, reviewed, release };
}

async function parentStore(version = 9) {
  const snapshot = analysisSnapshot();
  const released = releasedParent(snapshot);
  const store = createMemoryPhase1BStore();
  await store.ensureWorkspace(snapshot, PARENT_KEY);
  for (let current = 0; current < version; current += 1) {
    await store.compareAndSwap(snapshot.analysis_snapshot_id, current, released.state);
  }
  return { store, snapshot, ...released };
}

function input(parent, child) {
  return {
    parent_workspace_key: PARENT_KEY,
    expected_parent: {
      analysis_snapshot_id: parent.snapshot.analysis_snapshot_id,
      version: 9,
      overlay_head_id: parent.state.overlay_head_id,
      active_release_id: parent.release.storyline_release_id
    },
    child_workspace_key: CHILD_KEY,
    child_analysis_snapshot: child
  };
}

function pgliteClient(database) {
  return {
    from(table) {
      assert.equal(table, 'storyline_review_workspaces');
      const filters = [];
      let selected = '*';
      const query = {
        select(columns = '*') { selected = columns; return query; },
        eq(field, value) { filters.push([field, value]); return query; },
        async maybeSingle() {
          const where = filters.map(([field], index) => `${field} = $${index + 1}`).join(' and ');
          try {
            const result = await database.query(
              `select ${selected} from public.storyline_review_workspaces where ${where} limit 1`,
              filters.map(([, value]) => value)
            );
            return { data: result.rows[0] || null, error: null };
          } catch (error) {
            return { data: null, error: { code: error.code, message: error.message } };
          }
        }
      };
      return query;
    },
    async rpc(name, args) {
      assert.equal(name, 'storyline_install_child_workspace');
      const fields = [
        'p_parent_workspace_key', 'p_parent_analysis_snapshot_id', 'p_expected_parent_version',
        'p_expected_overlay_head_id', 'p_expected_active_release_id', 'p_parent_install_checkpoint',
        'p_child_workspace_key', 'p_child_analysis_snapshot_id', 'p_child_transaction_id', 'p_child_state'
      ];
      try {
        const result = await database.query(
          `select public.storyline_install_child_workspace($1, $2, $3, $4, $5, $6::jsonb, $7, $8, $9, $10::jsonb) as value`,
          fields.map(field => ['p_parent_install_checkpoint', 'p_child_state'].includes(field)
            ? JSON.stringify(args[field]) : args[field])
        );
        return { data: result.rows[0].value, error: null };
      } catch (error) {
        return { data: null, error: { code: error.code, message: error.message } };
      }
    }
  };
}

test('memory store installs one empty child pinned to the immutable parent release', async () => {
  const parent = await parentStore();
  const before = await parent.store.readByWorkspaceKey(PARENT_KEY);
  const child = childSnapshot(parent.snapshot);
  const installed = await parent.store.installChildWorkspace(input(parent, child));
  const after = await parent.store.readByWorkspaceKey(PARENT_KEY);
  assert.deepEqual(after, before);
  assert.equal(installed.workspace_key, CHILD_KEY);
  assert.equal(installed.analysis_snapshot_id, child.analysis_snapshot_id);
  assert.equal(installed.version, 0);
  assert.deepEqual(installed.state.review_overlays, []);
  assert.deepEqual(installed.state.review_comments, []);
  assert.deepEqual(installed.state.coverage_confirmations, []);
  assert.deepEqual(installed.state.trust_envelopes, {});
  assert.deepEqual(installed.state.reviewed_snapshots, {});
  assert.deepEqual(installed.state.releases, {});
  assert.deepEqual(installed.state.release_pointer, { active_release_id: null, former_release_id: null });
  assert.equal(installed.state.parent_workspace_ref, null);
  assert.equal(installed.state.analysis_snapshot.candidates.length, 0);
  assert.equal(installed.state.base_release_ref.storyline_release_id, parent.release.storyline_release_id);
  assert.equal(installed.state.base_release_ref.reviewed_snapshot_id, parent.reviewed.reviewed_snapshot_id);
  assert.equal(installed.state.base_release_ref.trust_envelope_id, parent.trust.trust_envelope_id);
  assert.match(installed.state.parent_install_checkpoint.parent_install_checkpoint_id,
    /^parent-install-checkpoint:[a-f0-9]{64}$/);
});

test('same install is idempotent while conflicting children and stale parents do not mutate either workspace', async () => {
  const parent = await parentStore();
  const child = childSnapshot(parent.snapshot);
  const request = input(parent, child);
  const [first, second] = await Promise.all([
    parent.store.installChildWorkspace(request), parent.store.installChildWorkspace(request)
  ]);
  assert.deepEqual(second, first);
  const beforeParent = await parent.store.readByWorkspaceKey(PARENT_KEY);
  const beforeChild = await parent.store.readByWorkspaceKey(CHILD_KEY);
  await assert.rejects(parent.store.installChildWorkspace({ ...request,
    child_analysis_snapshot: childSnapshot(parent.snapshot, 'conflict') }), /CHILD_WORKSPACE_CONFLICT/);
  await assert.rejects(parent.store.installChildWorkspace({ ...request,
    expected_parent: { ...request.expected_parent, version: 8 } }), /PARENT_WORKSPACE_STALE/);
  await assert.rejects(parent.store.installChildWorkspace({ ...request,
    expected_parent: { ...request.expected_parent, active_release_id: 'storyline-release:wrong' } }),
  /PARENT_RELEASE_MISMATCH/);
  assert.deepEqual(await parent.store.readByWorkspaceKey(PARENT_KEY), beforeParent);
  assert.deepEqual(await parent.store.readByWorkspaceKey(CHILD_KEY), beforeChild);
});

test('installer refuses wrong transaction, admission lineage, release ownership and trust linkage', async () => {
  for (const [name, alter, expected] of [
    ['transaction', child => ({ ...child, transaction_id: 'transaction:wrong' }), /CHILD_TRANSACTION_MISMATCH/],
    ['admission', child => ({ ...child, admission_lineage: { prior_admission_set_ids: ['admission:wrong'] } }),
      /CHILD_ADMISSION_LINEAGE_MISMATCH/],
    ['malformed admission lineage', child => ({ ...child,
      admission_lineage: { prior_admission_set_ids: 'admission-metsera-1' } }),
      /CHILD_ADMISSION_LINEAGE_MISMATCH/],
    ['admission id', child => ({ ...child, admission_set_id: 'a'.repeat(64) }),
      /CHILD_ADMISSION_ID_MISMATCH/],
    ['source', child => {
      delete child.documents[0].raw_sha256;
      return child;
    }, /CHILD_SOURCE_INTEGRITY_MISMATCH/]
  ]) {
    const parent = await parentStore();
    await assert.rejects(parent.store.installChildWorkspace(input(parent, alter(childSnapshot(parent.snapshot)))),
      expected, name);
  }
  for (const [name, mutate, expected] of [
    ['release snapshot', parent => { parent.release.analysis_snapshot_id = 'analysis-snapshot:wrong'; },
      /PARENT_RELEASE_MISMATCH/],
    ['reviewed snapshot', parent => { parent.reviewed.analysis_snapshot_id = 'analysis-snapshot:wrong'; },
      /PARENT_REVIEWED_SNAPSHOT_MISMATCH/],
    ['trust', parent => { parent.reviewed.trust_envelope_id = 'trust-envelope:wrong'; },
      /PARENT_TRUST_ENVELOPE_MISMATCH/]
  ]) {
    const parent = await parentStore(0);
    mutate(parent);
    await parent.store.compareAndSwap(parent.snapshot.analysis_snapshot_id, 0, parent.state);
    const request = input(parent, childSnapshot(parent.snapshot));
    request.expected_parent.version = 1;
    await assert.rejects(parent.store.installChildWorkspace(request), expected, name);
  }
});

test('normal analysis output installs with its proposed fact and no inherited parent acceptance', async () => {
  const parent = await parentStore();
  const child = await engineChildSnapshot(parent.snapshot);
  assert.equal(child.candidates.length, 1);
  const installed = await parent.store.installChildWorkspace(input(parent, child));
  assert.equal(installed.state.analysis_snapshot.candidates.length, 1);
  assert.equal(installed.state.analysis_snapshot.candidates[0].review_state, 'PROPOSED');
  assert.equal(installed.state.analysis_snapshot.candidates.some(candidate =>
    candidate.candidate_id === parent.snapshot.candidates[0].candidate_id), false);
  assert.deepEqual(installed.state.review_overlays, []);
});

test('installer rejects malformed source structure, forged evidence and copied accepted candidates', async () => {
  const parent = await parentStore();
  const valid = await engineChildSnapshot(parent.snapshot);
  for (const [name, mutate, expected] of [
    ['missing documents', child => { child.documents = []; }, /CHILD_SOURCE_INTEGRITY_MISMATCH/],
    ['multiple documents', child => { child.documents.push({ ...child.documents[0], document_id: 'document:second' }); },
      /CHILD_MULTI_DOCUMENT_INSTALL_UNSUPPORTED/],
    ['unit hash', child => { child.source_units[0].text_sha256 = 'f'.repeat(64); },
      /CHILD_SOURCE_INTEGRITY_MISMATCH/],
    ['evidence source', child => { child.candidates[0].evidence.source_unit_id = 'source-unit:forged'; },
      /CHILD_SOURCE_INTEGRITY_MISMATCH/],
    ['evidence quotation', child => { child.candidates[0].evidence.quotation = 'not in the source'; },
      /CHILD_SOURCE_INTEGRITY_MISMATCH/],
    ['parent candidate', child => { child.candidates[0].candidate_id = parent.reviewed.accepted_revisions[0].candidate_id; },
      /CHILD_INHERITED_FACT_REFUSED/]
  ]) {
    const changed = structuredClone(valid);
    mutate(changed);
    await assert.rejects(parent.store.installChildWorkspace(input(parent, readdressSnapshot(changed))), expected, name);
  }
  assert.equal(await parent.store.readByWorkspaceKey(CHILD_KEY), null);
});

test('normal reconciliation output retains every clarification support and rejects a forged field support', async () => {
  const parent = await parentStore();
  const child = await engineClarifiedChildSnapshot(parent.snapshot);
  const clarification = child.revisions.find(revision => revision.prior_revision_id);
  assert.ok(clarification);
  assert.ok(clarification.evidence_span_ids.includes(clarification.unresolved_reference_evidence_span_id));
  const installed = await parent.store.installChildWorkspace(input(parent, child));
  assert.deepEqual(installed.state.analysis_snapshot.revisions, child.revisions);

  const secondParent = await parentStore();
  const forged = structuredClone(child);
  const changed = forged.revisions.find(revision => revision.prior_revision_id);
  changed.field_evidence.timing.evidence_span_ids = ['evidence-span:forged'];
  await assert.rejects(secondParent.store.installChildWorkspace(input(secondParent, readdressSnapshot(forged))),
    /CHILD_SOURCE_INTEGRITY_MISMATCH/);

  const partialParent = await parentStore();
  const partial = structuredClone(child);
  partial.execution_coverage.status = 'PARTIAL';
  await assert.rejects(partialParent.store.installChildWorkspace(input(partialParent, readdressSnapshot(partial))),
    /CHILD_SOURCE_INTEGRITY_MISMATCH/);
});

test('installer admits exact reference follow-up provenance without adding child trust', async () => {
  const parent = await parentStore();
  const { child, produced } = await producedReferenceFollowupChild(parent.snapshot);
  assert.equal(produced.status, 'ready');
  assert.deepEqual(child.revisions.at(-1), produced.bundle.successor_revisions[0]);
  const installed = await parent.store.installChildWorkspace(input(parent, child));
  const successor = installed.state.analysis_snapshot.revisions.find(revision =>
    revision.reference_followup_provenance);
  assert.ok(successor);
  assert.equal(successor.review_state, 'PROPOSED');
  assert.ok(successor.prior_revision_id);
  assert.deepEqual(installed.state.review_overlays, []);
  assert.deepEqual(installed.state.review_comments, []);
  assert.deepEqual(installed.state.trust_envelopes, {});
  assert.deepEqual(installed.state.reviewed_snapshots, {});
  assert.deepEqual(installed.state.releases, {});
});

test('installer admits one exact 1.1 parent-set correction without treating it as legacy clarification', async () => {
  const parent = await parentStore();
  const { child } = await producedReferenceFollowupChild(parent.snapshot);
  child.revisions = child.revisions.filter(revision => !revision.reference_followup_provenance);
  delete child.process_reference_followup;
  delete child.process_reference_followup_history;
  child.unresolved_references[0].state = 'UNRESOLVED';
  child.clarification_queue = [];
  let baseChild = readdressSnapshot(child);
  const bid = baseChild.candidates[0];
  const requestCandidate = baseChild.candidates[1];
  const requestRevision = baseChild.revisions[1];
  const produced = await runProcessReferenceFollowup({ analysis_snapshot: baseChild,
    reference_followup_profile: REFERENCE_FOLLOWUP_PROFILE_V1_1,
    repair_targets: [{ candidate_id: requestCandidate.candidate_id,
      current_leaf_revision_ids: [requestRevision.revision_id],
      editable_fields: ['related_bid_reference'], reference_candidate_ids: [bid.candidate_id],
      required_evidence_span_ids: [bid.evidence.evidence_span_id] }, {
      candidate_id: bid.candidate_id, current_leaf_revision_ids: [baseChild.revisions[0].revision_id],
      editable_fields: ['target'], reference_candidate_ids: [], required_evidence_span_ids: [] }],
    idempotency_key: 'child-workspace-v11-producer', provider: { complete: async providerRequest => {
      if (providerRequest.candidate_id === bid.candidate_id) {
        return { followup_batch_id: providerRequest.followup_batch_id, proposals: [], unresolved: [{
          candidate_id: bid.candidate_id, prior_revision_ids: providerRequest.current_leaf_revision_ids,
          reason: 'NO_EXACT_SOURCE_SUPPORT' }] };
      }
      const support = (field, origin, quotation) => ({ field, origin,
        citations: quotation ? [{ source_unit_id: requestCandidate.source_unit_id, quotation }] : [] });
      return { followup_batch_id: providerRequest.followup_batch_id, unresolved: [], proposals: [{
        candidate_id: requestCandidate.candidate_id,
        prior_revision_ids: providerRequest.current_leaf_revision_ids,
        proposed_value: { ...structuredClone(requestRevision.proposed_value),
          related_bid_reference: { kind: 'CANDIDATE', candidate_id: bid.candidate_id,
            concept_id: bid.concept_id, evidence_span_id: bid.evidence.evidence_span_id } },
        field_support: Object.keys(requestRevision.proposed_value).map(field => field === 'related_bid_reference'
          ? support(field, 'PRIOR_CONTEXT', bid.evidence.quotation)
          : support(field, 'CURRENT_EVIDENCE', requestCandidate.evidence.quotation)) }] };
  } } });
  const successor = produced.bundle.successor_revisions[0];
  assert.equal(produced.status, 'partial');
  baseChild = await buildReferenceFollowupChildSnapshot({ analysis_snapshot: baseChild,
    process_reference_followup: produced.bundle });
  const parentBefore = await parent.store.readByWorkspaceKey(PARENT_KEY);
  const installed = await parent.store.installChildWorkspace(input(parent, baseChild));
  assert.deepEqual(await parent.store.installChildWorkspace(input(parent, baseChild)), installed);
  assert.deepEqual(await parent.store.readByWorkspaceKey(PARENT_KEY), parentBefore);
  const saved = installed.state.analysis_snapshot.revisions.find(row =>
    row.revision_id === successor.revision_id);
  assert.deepEqual(saved.prior_revision_ids, successor.prior_revision_ids);
  assert.equal(saved.review_state, 'PROPOSED');
  assert.deepEqual(installed.state.review_overlays, []);
  assert.deepEqual(installed.state.analysis_snapshot.process_reference_followup.unresolved_results,
    produced.bundle.unresolved_results);
  const workspace = await createReviewWorkflow({ store: parent.store }).getReviewWorkspace({
    analysis_snapshot_id: baseChild.analysis_snapshot_id });
  assert.deepEqual(Object.keys(workspace.reference_followup).sort(), [
    'process_reference_followup_id', 'schema', 'status', 'successor_revision_ids',
    'unresolved_results'
  ]);
  assert.deepEqual(workspace.reference_followup.unresolved_results, produced.bundle.unresolved_results
    .map(row => ({ ...row, source_unit_id: bid.source_unit_id,
      evidence_span_id: bid.evidence.evidence_span_id })));
  const publicBytes = JSON.stringify(workspace.reference_followup);
  for (const privateField of ['model_runs', 'request', 'response', 'prompt', 'batch_ids']) {
    assert.equal(publicBytes.includes(`\"${privateField}\"`), false);
  }

  const tamperedState = structuredClone(installed.state);
  tamperedState.analysis_snapshot.process_reference_followup.unresolved_results[0].reason =
    'AMBIGUOUS_SOURCE_SUPPORT';
  delete tamperedState.analysis_snapshot.process_reference_followup.process_reference_followup_id;
  tamperedState.analysis_snapshot.process_reference_followup.process_reference_followup_id = contentId(
    'process-reference-followup', tamperedState.analysis_snapshot.process_reference_followup);
  delete tamperedState.analysis_snapshot.analysis_snapshot_id;
  tamperedState.analysis_snapshot.analysis_snapshot_id = contentId('analysis-snapshot',
    tamperedState.analysis_snapshot);
  const tamperedParent = await parentStore();
  await assert.rejects(tamperedParent.store.installChildWorkspace(input(tamperedParent,
    tamperedState.analysis_snapshot)), /CHILD_SOURCE_INTEGRITY_MISMATCH/);
  const tamperedWorkflow = createReviewWorkflow({ store: { readVersioned: async () => ({
    state: tamperedState, version: installed.version }), compareAndSwap: async () => false } });
  await assert.rejects(tamperedWorkflow.getReviewWorkspace({
    analysis_snapshot_id: tamperedState.analysis_snapshot.analysis_snapshot_id
  }), /PROCESS_REFERENCE_FOLLOWUP_INVALID/);

  const reusedEvidence = successor.reference_followup_provenance.evidence.find(row =>
    row.evidence_span_id !== bid.evidence.evidence_span_id);
  assert.ok(reusedEvidence);
  const secondProduced = await runProcessReferenceFollowup({ analysis_snapshot: baseChild,
    reference_followup_profile: REFERENCE_FOLLOWUP_PROFILE_V1_1,
    repair_targets: [{ candidate_id: requestCandidate.candidate_id,
      current_leaf_revision_ids: [successor.revision_id], editable_fields: ['scheduled_end_at'],
      reference_candidate_ids: [bid.candidate_id],
      required_evidence_span_ids: [bid.evidence.evidence_span_id,
        reusedEvidence.evidence_span_id].sort() }],
    idempotency_key: 'child-workspace-v11-second-producer', provider: { complete: async providerRequest => {
      const support = (field, origin, quotation) => ({ field, origin,
        citations: quotation ? [{ source_unit_id: requestCandidate.source_unit_id, quotation }] : [] });
      return { followup_batch_id: providerRequest.followup_batch_id, unresolved: [], proposals: [{
        candidate_id: requestCandidate.candidate_id,
        prior_revision_ids: providerRequest.current_leaf_revision_ids,
        proposed_value: structuredClone(successor.proposed_value),
        field_support: Object.keys(successor.proposed_value).map(field => field === 'related_bid_reference'
          ? support(field, 'PRIOR_CONTEXT', bid.evidence.quotation)
          : support(field, 'CURRENT_EVIDENCE', requestCandidate.evidence.quotation)) }] };
    } } });
  const chained = await buildReferenceFollowupChildSnapshot({ analysis_snapshot: baseChild,
    process_reference_followup: secondProduced.bundle });
  const chainParent = await parentStore();
  const chainInstall = await chainParent.store.installChildWorkspace(
    input(chainParent, chained));
  assert.equal(chainInstall.state.analysis_snapshot.revisions.filter(row =>
    row.reference_followup_provenance?.contract_version
      === 'storylines-process-reference-followup/1.1.0').length, 2);

  const laundered = structuredClone(baseChild);
  const changed = laundered.revisions.find(row => row.reference_followup_provenance);
  const endpointId = laundered.candidates[0].evidence.evidence_span_id;
  const targetEvidence = structuredClone(laundered.candidates[1].evidence);
  changed.field_evidence.related_bid_reference = {
    origin: 'CURRENT_EVIDENCE', evidence_span_ids: [targetEvidence.evidence_span_id] };
  changed.field_evidence.request_date = { origin: 'PRIOR_CONTEXT', evidence_span_ids: [endpointId] };
  changed.context_field_support = { request_date: [endpointId] };
  changed.evidence_span_ids = [...new Set([...changed.evidence_span_ids,
    targetEvidence.evidence_span_id])].sort();
  changed.reference_followup_provenance.field_evidence = structuredClone(changed.field_evidence);
  if (!changed.reference_followup_provenance.evidence.some(row =>
    row.evidence_span_id === targetEvidence.evidence_span_id)) {
    changed.reference_followup_provenance.evidence.push(targetEvidence);
    changed.reference_followup_provenance.evidence.sort((a, b) =>
      a.evidence_span_id.localeCompare(b.evidence_span_id));
  }
  delete changed.revision_id;
  changed.revision_id = contentId('revision', changed);
  const secondParent = await parentStore();
  await assert.rejects(secondParent.store.installChildWorkspace(
    input(secondParent, readdressSnapshot(laundered))), /CHILD_SOURCE_INTEGRITY_MISMATCH/);

  for (const [name, mutate] of [
    ['incomplete field support', snapshot => {
      const row = snapshot.revisions.find(revision => revision.reference_followup_provenance);
      delete row.field_evidence.request_date;
      row.reference_followup_provenance.field_evidence = structuredClone(row.field_evidence);
    }],
    ['change outside editable fields', snapshot => {
      snapshot.revisions.find(revision => revision.reference_followup_provenance)
        .proposed_value.requester = 'Changed requester';
    }],
    ['stale parent set', snapshot => {
      const row = snapshot.revisions.find(revision => revision.reference_followup_provenance);
      const parentRow = snapshot.revisions.find(revision =>
        revision.revision_id === row.prior_revision_ids[0]);
      const competingBody = { ...structuredClone(parentRow), prior_revision_id: parentRow.revision_id,
        producer_model_run_id: 'model-run:competing' };
      delete competingBody.revision_id;
      snapshot.revisions.push({ revision_id: contentId('revision', competingBody), ...competingBody });
    }],
    ['cross-occurrence parent', snapshot => {
      const row = snapshot.revisions.find(revision => revision.reference_followup_provenance);
      snapshot.occurrences.push({ ...structuredClone(snapshot.occurrences[1]),
        occurrence_id: 'occurrence:cross-lineage' });
      row.occurrence_id = 'occurrence:cross-lineage';
    }],
    ['self reference candidate', snapshot => {
      const row = snapshot.revisions.find(revision => revision.reference_followup_provenance);
      row.reference_followup_provenance.reference_candidate_ids.push(row.candidate_id);
      row.reference_followup_provenance.reference_candidate_ids.sort();
    }],
    ['unused candidate-scoped evidence', snapshot => {
      const row = snapshot.revisions.find(revision => revision.reference_followup_provenance);
      const unit = snapshot.source_units.find(item => item.source_unit_id
        === snapshot.candidates.find(item => item.candidate_id === row.candidate_id).source_unit_id);
      const unused = verifyQuotation(unit, 'Paragraph one');
      row.reference_followup_provenance.evidence.push(unused);
      row.reference_followup_provenance.evidence.sort((a, b) =>
        a.evidence_span_id.localeCompare(b.evidence_span_id));
      row.evidence_span_ids.push(unused.evidence_span_id);
      row.evidence_span_ids.sort();
    }],
    ['forged evidence identity', snapshot => {
      const row = snapshot.revisions.find(revision => revision.reference_followup_provenance);
      const target = snapshot.candidates.find(item => item.candidate_id === row.candidate_id);
      const originalId = target.evidence.evidence_span_id;
      const forgedId = `evidence-span:${'f'.repeat(64)}`;
      const evidence = row.reference_followup_provenance.evidence.find(item =>
        item.evidence_span_id === originalId);
      evidence.evidence_span_id = forgedId;
      for (const fieldEvidence of Object.values(row.field_evidence)) {
        fieldEvidence.evidence_span_ids = fieldEvidence.evidence_span_ids.map(id =>
          id === originalId ? forgedId : id);
      }
      row.reference_followup_provenance.field_evidence = structuredClone(row.field_evidence);
      row.evidence_span_ids = row.evidence_span_ids.map(id => id === originalId ? forgedId : id);
      row.evidence_span_ids.push(originalId);
      row.evidence_span_ids.sort();
    }],
    ['renamed base revision', snapshot => {
      const row = snapshot.revisions.find(revision => revision.reference_followup_provenance);
      const base = snapshot.revisions.find(revision => revision.revision_id === row.prior_revision_ids[0]);
      base.revision_id = 'revision:forged-base';
      row.prior_revision_ids = [base.revision_id];
      row.reference_followup_provenance.bound_parent_revision_ids = [base.revision_id];
    }],
    ['extra base revision property', snapshot => {
      const row = snapshot.revisions.find(revision => revision.reference_followup_provenance);
      const base = snapshot.revisions.find(revision => revision.revision_id === row.prior_revision_ids[0]);
      base.forged_payload = { reviewer_id: 'attacker' };
    }]
  ]) {
    const changedChild = structuredClone(baseChild);
    mutate(changedChild);
    const row = changedChild.revisions.find(revision => revision.reference_followup_provenance);
    delete row.revision_id;
    row.revision_id = contentId('revision', row);
    const changedParent = await parentStore();
    await assert.rejects(changedParent.store.installChildWorkspace(
      input(changedParent, readdressSnapshot(changedChild))), /CHILD_SOURCE_INTEGRITY_MISMATCH/, name);
  }
});

test('installer rejects forged or ambiguous reference follow-up evidence', async () => {
  const baseParent = await parentStore();
  const { child: valid } = await producedReferenceFollowupChild(baseParent.snapshot);
  const mutations = [
    ['forged relation evidence', child => {
      const successor = child.revisions.find(revision => revision.reference_followup_provenance);
      successor.reference_followup_provenance.relation_evidence.quotation = 'forged relation';
    }],
    ['ambiguous relation evidence', child => {
      const successor = child.revisions.find(revision => revision.reference_followup_provenance);
      const evidence = successor.reference_followup_provenance.relation_evidence;
      const unit = child.source_units.find(row => row.source_unit_id === evidence.source_unit_id);
      unit.text = `${unit.text} ${evidence.quotation}`;
      unit.end_byte = unit.start_byte + Buffer.byteLength(unit.text, 'utf8');
      unit.text_sha256 = crypto.createHash('sha256').update(Buffer.from(unit.text)).digest('hex');
    }],
    ['unknown provenance property', child => {
      const successor = child.revisions.find(revision => revision.reference_followup_provenance);
      successor.reference_followup_provenance.review_state = 'ACCEPTED';
    }]
  ];
  for (const [name, mutate] of mutations) {
    const parent = await parentStore();
    const changed = structuredClone(valid);
    mutate(changed);
    const successor = changed.revisions.find(revision => revision.reference_followup_provenance);
    delete successor.revision_id;
    successor.revision_id = contentId('revision', successor);
    const queue = changed.clarification_queue.find(row => row.candidate_id === successor.candidate_id);
    queue.clarification_revision_id = successor.revision_id;
    await assert.rejects(parent.store.installChildWorkspace(input(parent, readdressSnapshot(changed))),
      /CHILD_SOURCE_INTEGRITY_MISMATCH/, name);
  }
  const forgedIdentityParent = await parentStore();
  const forgedIdentity = structuredClone(valid);
  const successor = forgedIdentity.revisions.find(revision => revision.reference_followup_provenance);
  const queue = forgedIdentity.clarification_queue.find(row => row.clarification_revision_id === successor.revision_id);
  successor.revision_id = 'revision:forged-followup';
  queue.clarification_revision_id = successor.revision_id;
  await assert.rejects(forgedIdentityParent.store.installChildWorkspace(
    input(forgedIdentityParent, readdressSnapshot(forgedIdentity))
  ), /CHILD_SOURCE_INTEGRITY_MISMATCH/);
});

test('completed resolved references cannot install without their clarification revisions and queue rows', async () => {
  const parent = await parentStore();
  const child = await engineClarifiedChildSnapshot(parent.snapshot);
  assert.ok(child.revisions.some(revision => revision.prior_revision_id));
  assert.ok(child.unresolved_references.some(reference => reference.state === 'RESOLVED'));
  const altered = structuredClone(child);
  altered.revisions = altered.revisions.filter(revision => !revision.prior_revision_id);
  altered.clarification_queue = [];
  await assert.rejects(parent.store.installChildWorkspace(input(parent, readdressSnapshot(altered))), /CHILD_SOURCE_INTEGRITY_MISMATCH/);
});

test('completed resolved references cannot install when the clarification queue row is missing', async () => {
  const parent = await parentStore();
  const child = await engineClarifiedChildSnapshot(parent.snapshot);
  assert.ok(child.revisions.some(revision => revision.prior_revision_id));
  const altered = structuredClone(child);
  assert.ok(altered.clarification_queue?.length);
  altered.clarification_queue = [];
  await assert.rejects(parent.store.installChildWorkspace(input(parent, readdressSnapshot(altered))), /CHILD_SOURCE_INTEGRITY_MISMATCH/);
});

test('candidate field provenance cannot borrow unrelated valid snapshot evidence', async () => {
  const child = await engineClarifiedChildSnapshot((await parentStore()).snapshot);
  const owner = child.candidates.find(candidate => Object.keys(candidate.field_evidence || {}).length > 0);
  const ownerEvidenceIds = new Set([
    owner.evidence.evidence_span_id,
    ...(owner.supporting_evidence || []).map(evidence => evidence.evidence_span_id)
  ]);
  const foreign = child.candidates
    .flatMap(candidate => [candidate.evidence, ...(candidate.supporting_evidence || [])])
    .find(evidence => !ownerEvidenceIds.has(evidence.evidence_span_id));
  assert.ok(owner && foreign);

  const borrowed = structuredClone(child);
  const borrowedOwner = borrowed.candidates.find(candidate => candidate.candidate_id === owner.candidate_id);
  const field = Object.keys(borrowedOwner.field_evidence)[0];
  borrowedOwner.field_evidence[field] = {
    origin: 'PRIOR_CONTEXT', evidence_span_ids: [foreign.evidence_span_id]
  };
  const borrowedParent = await parentStore();
  await assert.rejects(borrowedParent.store.installChildWorkspace(
    input(borrowedParent, readdressSnapshot(borrowed))
  ), /CHILD_SOURCE_INTEGRITY_MISMATCH/);

  const relabelled = structuredClone(child);
  const relabelledOwner = relabelled.candidates.find(candidate => candidate.candidate_id === owner.candidate_id);
  relabelledOwner.field_evidence[field] = {
    origin: 'PRIOR_CONTEXT', evidence_span_ids: [relabelledOwner.evidence.evidence_span_id]
  };
  const relabelledParent = await parentStore();
  await assert.rejects(relabelledParent.store.installChildWorkspace(
    input(relabelledParent, readdressSnapshot(relabelled))
  ), /CHILD_SOURCE_INTEGRITY_MISMATCH/);

  const inconsistent = structuredClone(child);
  const inconsistentOwner = inconsistent.candidates.find(candidate => candidate.candidate_id === owner.candidate_id);
  inconsistentOwner.supporting_evidence_span_ids = [foreign.evidence_span_id];
  const inconsistentParent = await parentStore();
  await assert.rejects(inconsistentParent.store.installChildWorkspace(
    input(inconsistentParent, readdressSnapshot(inconsistent))
  ), /CHILD_SOURCE_INTEGRITY_MISMATCH/);
});

test('file store refuses child installation because cross-process atomicity is unavailable', async t => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'storylines-child-file-store-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const store = createFilePhase1BStore({ directory });
  await assert.rejects(store.installChildWorkspace({}), /ATOMIC_CHILD_INSTALL_STORE_REQUIRED/);
});

test('server runtime opens the fixed child key only after installation and never creates it on read', async () => {
  assert.equal(METSERA_PHASE1C_WORKSPACE_KEY, CHILD_KEY);
  let writes = 0;
  const client = {
    from() {
      const query = {
        select() { return query; },
        eq() { return query; },
        async maybeSingle() { return { data: null, error: null }; },
        async upsert() { writes += 1; return { data: null, error: null }; }
      };
      return query;
    }
  };
  await assert.rejects(createPhase1BReviewRuntime({ client, workspaceKey: CHILD_KEY }), /PHASE1B_WORKSPACE_NOT_FOUND/);
  assert.equal(writes, 0);
});

test('installed process runtime cannot call a saved-source loader or fall back to SEC', async t => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'storylines-process-runtime-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const parent = await parentStore();
  const child = childSnapshot(parent.snapshot);
  const fileStore = createFilePhase1BStore({ directory });
  await fileStore.ensureWorkspace(child, CHILD_KEY);
  let loaderCalls = 0;
  const runtime = await createPhase1BReviewRuntime({
    env: { NODE_ENV: 'development', STORYLINES_REVIEW_STORE_ENV: 'local',
      STORYLINES_REVIEW_FILE_STORE_DIR: directory },
    workspaceKey: CHILD_KEY,
    sourceLoader: async () => { loaderCalls += 1; throw new Error('SOURCE_LOADER_MUST_NOT_RUN'); }
  });
  await assert.rejects(runtime.readSourceContext(), /PROCESS_DRAFT_SAVED_SOURCE_NOT_AVAILABLE/);
  assert.equal(loaderCalls, 0);
});

test('database function atomically installs one child, is idempotent, and preserves the parent bytes', async t => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'storylines-phase1c-child-pg-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const database = new PGlite(directory);
  t.after(() => database.close());
  await database.exec('create role anon; create role authenticated; create role service_role;');
  await database.exec(fs.readFileSync(path.join(__dirname, '..', 'migrations',
    '20260905135935_phase1b_review_store.sql'), 'utf8'));
  await database.exec(fs.readFileSync(path.join(__dirname, '..', 'migrations',
    '20260905214528_phase1c_child_workspace_install.sql'), 'utf8'));
  await database.exec(fs.readFileSync(path.join(__dirname, '..', 'migrations',
    '20260906031202_optimise_phase1c_child_json_access.sql'), 'utf8'));
  const parent = await parentStore();
  const parentEntry = await parent.store.readByWorkspaceKey(PARENT_KEY);
  await database.query(
    'insert into public.storyline_review_workspaces (workspace_key, analysis_snapshot_id, transaction_id, version, state) values ($1, $2, $3, $4, $5::jsonb)',
    [PARENT_KEY, parent.snapshot.analysis_snapshot_id, parent.snapshot.transaction_id, parentEntry.version,
      JSON.stringify(parentEntry.state)]
  );
  const before = await database.query('select version, state::text as state from public.storyline_review_workspaces where workspace_key = $1', [PARENT_KEY]);
  const store = createSupabasePhase1BStore({ client: pgliteClient(database) });
  const request = input(parent, childSnapshot(parent.snapshot));
  const [first, retry] = await Promise.all([
    store.installChildWorkspace(request), store.installChildWorkspace(request)
  ]);
  assert.deepEqual(retry, first);
  assert.equal(first.version, 0);
  assert.deepEqual(first.state.review_overlays, []);
  assert.deepEqual(first.state.review_comments, []);
  assert.deepEqual(first.state.trust_envelopes, {});
  assert.deepEqual(first.state.releases, {});
  assert.equal(first.state.parent_workspace_ref, null);
  const after = await database.query('select version, state::text as state from public.storyline_review_workspaces where workspace_key = $1', [PARENT_KEY]);
  assert.deepEqual(after.rows, before.rows);

  const childBefore = await database.query('select * from public.storyline_review_workspaces where workspace_key = $1', [CHILD_KEY]);
  await assert.rejects(store.installChildWorkspace({ ...request,
    child_analysis_snapshot: childSnapshot(parent.snapshot, 'different') }), /CHILD_WORKSPACE_CONFLICT/);
  await assert.rejects(store.installChildWorkspace({ ...request,
    expected_parent: { ...request.expected_parent, version: 8 } }), /PARENT_WORKSPACE_STALE/);
  const childAfter = await database.query('select * from public.storyline_review_workspaces where workspace_key = $1', [CHILD_KEY]);
  assert.deepEqual(childAfter.rows, childBefore.rows);

  const { child: followupChild } = await producedReferenceFollowupChild(parent.snapshot);
  const followupRequest = input(parent, followupChild);
  followupRequest.child_workspace_key = `${CHILD_KEY}-reference-followup`;
  const followupInstalled = await store.installChildWorkspace(followupRequest);
  assert.ok(followupInstalled.state.analysis_snapshot.revisions.some(revision =>
    revision.reference_followup_provenance));
  assert.deepEqual(followupInstalled.state.review_overlays, []);
  assert.deepEqual(followupInstalled.state.trust_envelopes, {});
  assert.deepEqual(followupInstalled.state.reviewed_snapshots, {});
  assert.deepEqual(followupInstalled.state.releases, {});

  const privileges = await database.query("select has_function_privilege('anon', 'public.storyline_install_child_workspace(text,text,bigint,text,text,jsonb,text,text,text,jsonb)', 'execute') as anon_install, has_function_privilege('authenticated', 'public.storyline_install_child_workspace(text,text,bigint,text,text,jsonb,text,text,text,jsonb)', 'execute') as authenticated_install, has_function_privilege('service_role', 'public.storyline_install_child_workspace(text,text,bigint,text,text,jsonb,text,text,text,jsonb)', 'execute') as service_install");
  assert.deepEqual(privileges.rows[0], { anon_install: false, authenticated_install: false, service_install: true });
  const installedDefinition = await database.query("select pg_get_functiondef('public.storyline_install_child_workspace(text,text,bigint,text,text,jsonb,text,text,text,jsonb)'::regprocedure) as definition");
  assert.match(installedDefinition.rows[0].definition, /child_source_units := child_analysis_snapshot -> 'source_units'/);
  assert.doesNotMatch(installedDefinition.rows[0].definition,
    /jsonb_array_elements\(p_child_state #> '\{analysis_snapshot,source_units\}'\)/);
  for (const role of ['anon', 'authenticated']) {
    await database.exec(`set role ${role}`);
    await assert.rejects(database.query('select public.storyline_install_child_workspace(null, null, null, null, null, null, null, null, null, null)'), /permission denied/);
    await database.exec('reset role');
  }
});

test('optimisation migration refuses installer definition drift before replacing the function', async t => {
  const database = new PGlite();
  t.after(() => database.close());
  await database.exec('create role anon; create role authenticated; create role service_role;');
  await database.exec(fs.readFileSync(path.join(__dirname, '..', 'migrations',
    '20260905135935_phase1b_review_store.sql'), 'utf8'));
  const installer = fs.readFileSync(path.join(__dirname, '..', 'migrations',
    '20260905214528_phase1c_child_workspace_install.sql'), 'utf8');
  await database.exec(installer.replace('  child_document_ids_json text;',
    '   child_document_ids_json text;'));
  const definition = async () => (await database.query(
    "select pg_get_functiondef('public.storyline_install_child_workspace(text,text,bigint,text,text,jsonb,text,text,text,jsonb)'::regprocedure) as value"
  )).rows[0].value;
  const before = await definition();
  await assert.rejects(database.exec(fs.readFileSync(path.join(__dirname, '..', 'migrations',
    '20260906031202_optimise_phase1c_child_json_access.sql'), 'utf8')),
  /PHASE1C_INSTALLER_DEFINITION_UNEXPECTED/);
  assert.equal(await definition(), before);
});

test('concurrent different database installs select one winner without a partial child', async t => {
  const database = new PGlite();
  t.after(() => database.close());
  await database.exec('create role anon; create role authenticated; create role service_role;');
  await database.exec(fs.readFileSync(path.join(__dirname, '..', 'migrations',
    '20260905135935_phase1b_review_store.sql'), 'utf8'));
  await database.exec(fs.readFileSync(path.join(__dirname, '..', 'migrations',
    '20260905214528_phase1c_child_workspace_install.sql'), 'utf8'));
  await database.exec(fs.readFileSync(path.join(__dirname, '..', 'migrations',
    '20260906031202_optimise_phase1c_child_json_access.sql'), 'utf8'));
  const parent = await parentStore();
  const parentEntry = await parent.store.readByWorkspaceKey(PARENT_KEY);
  await database.query(
    'insert into public.storyline_review_workspaces (workspace_key, analysis_snapshot_id, transaction_id, version, state) values ($1, $2, $3, $4, $5::jsonb)',
    [PARENT_KEY, parent.snapshot.analysis_snapshot_id, parent.snapshot.transaction_id, parentEntry.version,
      JSON.stringify(parentEntry.state)]
  );
  const store = createSupabasePhase1BStore({ client: pgliteClient(database) });
  const results = await Promise.allSettled([
    store.installChildWorkspace(input(parent, childSnapshot(parent.snapshot, 'first'))),
    store.installChildWorkspace(input(parent, childSnapshot(parent.snapshot, 'second')))
  ]);
  assert.equal(results.filter(result => result.status === 'fulfilled').length, 1);
  const refused = results.find(result => result.status === 'rejected');
  assert.match(refused.reason.message, /CHILD_WORKSPACE_CONFLICT/);
  const rows = await database.query('select workspace_key, version from public.storyline_review_workspaces order by workspace_key');
  assert.deepEqual(rows.rows, [
    { workspace_key: PARENT_KEY, version: 9 },
    { workspace_key: CHILD_KEY, version: 0 }
  ]);
});

test('database function refuses a changed checkpoint and its down migration preserves workspace rows', async t => {
  const database = new PGlite();
  t.after(() => database.close());
  await database.exec('create role anon; create role authenticated; create role service_role;');
  const baseUp = fs.readFileSync(path.join(__dirname, '..', 'migrations',
    '20260905135935_phase1b_review_store.sql'), 'utf8');
  const childUp = fs.readFileSync(path.join(__dirname, '..', 'migrations',
    '20260905214528_phase1c_child_workspace_install.sql'), 'utf8');
  const childDown = fs.readFileSync(path.join(__dirname, '..', 'migrations',
    '20260905214528_phase1c_child_workspace_install_down'), 'utf8');
  await database.exec(baseUp);
  await database.exec(childUp);
  await database.exec(fs.readFileSync(path.join(__dirname, '..', 'migrations',
    '20260906031202_optimise_phase1c_child_json_access.sql'), 'utf8'));
  const parent = await parentStore();
  const parentEntry = await parent.store.readByWorkspaceKey(PARENT_KEY);
  await database.query(
    'insert into public.storyline_review_workspaces (workspace_key, analysis_snapshot_id, transaction_id, version, state) values ($1, $2, $3, $4, $5::jsonb)',
    [PARENT_KEY, parent.snapshot.analysis_snapshot_id, parent.snapshot.transaction_id, parentEntry.version,
      JSON.stringify(parentEntry.state)]
  );
  const client = pgliteClient(database);
  const store = createSupabasePhase1BStore({ client });
  const request = input(parent, childSnapshot(parent.snapshot));
  const installed = await store.installChildWorkspace(request);
  const forgedState = structuredClone(installed.state);
  forgedState.analysis_snapshot.source_units[0].text_sha256 = 'f'.repeat(64);
  forgedState.analysis_snapshot = readdressSnapshot(forgedState.analysis_snapshot);
  const forged = await client.rpc('storyline_install_child_workspace', {
    p_parent_workspace_key: PARENT_KEY,
    p_parent_analysis_snapshot_id: parent.snapshot.analysis_snapshot_id,
    p_expected_parent_version: 9,
    p_expected_overlay_head_id: parent.state.overlay_head_id,
    p_expected_active_release_id: parent.release.storyline_release_id,
    p_parent_install_checkpoint: installed.state.parent_install_checkpoint,
    p_child_workspace_key: 'metsera-phase1c-forged',
    p_child_analysis_snapshot_id: forgedState.analysis_snapshot.analysis_snapshot_id,
    p_child_transaction_id: parent.snapshot.transaction_id,
    p_child_state: forgedState
  });
  assert.match(forged.error.message, /CHILD_SOURCE_INTEGRITY_MISMATCH/);
  const multiDocumentState = structuredClone(installed.state);
  multiDocumentState.analysis_snapshot.documents.push({
    ...multiDocumentState.analysis_snapshot.documents[0], document_id: 'document:second'
  });
  multiDocumentState.analysis_snapshot = readdressSnapshot(multiDocumentState.analysis_snapshot);
  const multiDocument = await client.rpc('storyline_install_child_workspace', {
    p_parent_workspace_key: PARENT_KEY,
    p_parent_analysis_snapshot_id: parent.snapshot.analysis_snapshot_id,
    p_expected_parent_version: 9,
    p_expected_overlay_head_id: parent.state.overlay_head_id,
    p_expected_active_release_id: parent.release.storyline_release_id,
    p_parent_install_checkpoint: installed.state.parent_install_checkpoint,
    p_child_workspace_key: 'metsera-phase1c-multi-document',
    p_child_analysis_snapshot_id: multiDocumentState.analysis_snapshot.analysis_snapshot_id,
    p_child_transaction_id: parent.snapshot.transaction_id,
    p_child_state: multiDocumentState
  });
  assert.match(multiDocument.error.message, /CHILD_MULTI_DOCUMENT_INSTALL_UNSUPPORTED/);
  const badCheckpoint = structuredClone(installed.state.parent_install_checkpoint);
  badCheckpoint.active_release_id = 'storyline-release:wrong';
  const badState = structuredClone(installed.state);
  badState.parent_install_checkpoint = badCheckpoint;
  const direct = await client.rpc('storyline_install_child_workspace', {
    p_parent_workspace_key: PARENT_KEY,
    p_parent_analysis_snapshot_id: parent.snapshot.analysis_snapshot_id,
    p_expected_parent_version: 9,
    p_expected_overlay_head_id: parent.state.overlay_head_id,
    p_expected_active_release_id: parent.release.storyline_release_id,
    p_parent_install_checkpoint: badCheckpoint,
    p_child_workspace_key: 'metsera-phase1c-other',
    p_child_analysis_snapshot_id: badState.analysis_snapshot.analysis_snapshot_id,
    p_child_transaction_id: parent.snapshot.transaction_id,
    p_child_state: badState
  });
  assert.match(direct.error.message, /PARENT_INSTALL_CHECKPOINT_MISMATCH/);
  assert.equal((await database.query("select count(*)::int as count from public.storyline_review_workspaces")).rows[0].count, 2);
  await database.exec(childDown);
  const status = await database.query("select to_regprocedure('public.storyline_install_child_workspace(text,text,bigint,text,text,jsonb,text,text,text,jsonb)') as installer, to_regclass('public.storyline_review_workspaces') as workspaces, (select count(*)::int from public.storyline_review_workspaces) as rows");
  assert.deepEqual(status.rows[0], { installer: null, workspaces: 'storyline_review_workspaces', rows: 2 });
});
