'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { contentId } = require('../../lib/storylines/phase0-analysis');
const { initialState } = require('../../lib/storylines/phase1b-store');
const { buildBackgroundSection } = require('../../lib/storylines/background-section-source');
const { createLocalSourceBundle, saveLocalSourceBundle }
  = require('../../lib/storylines/local-source-bundle');
const { defaultHtml } = require('./background-section-structure-fixture');
const { createReleasedSharedSourceCore, OFFLINE_VERIFICATION_MODE }
  = require('../../lib/storylines/released-shared-source-core');
const { prepareSavedReleaseComparisonMember, projectSavedReleaseComparisonMember }
  = require('../../lib/server/saved-release-comparison-member');

const identified = (kind, key, body) => ({ [key]: contentId(kind, body), ...body });
const hash = bytes => createHash('sha256').update(bytes).digest('hex');

async function savedReleaseFixture(t, ordinal = 0) {
  const rawBytes = Buffer.from(defaultHtml());
  const core = createReleasedSharedSourceCore({ verificationMode: OFFLINE_VERIFICATION_MODE,
    clock: () => new Date('2026-09-05T12:00:00.000Z'),
    lookup: async () => [{ address: '23.62.25.91', family: 4 }],
    transport: async () => new Response(rawBytes, { status: 200,
      headers: { 'content-type': 'text/html', 'content-length': String(rawBytes.length) } }) });
  const cik = String(ordinal + 1).padStart(10, '0');
  const transactionId = await core.registerTransaction({ target_identity: cik,
    transaction_anchor: { issuer_cik: cik, accession_number: `${cik}-26-000001`,
      document_role: 'MERGER_PROXY_DEFINITIVE' }, announced_transaction_ordinal: 0 });
  const admissionSetId = await core.admitDealSources({ transaction_id: transactionId,
    sources: [{ sec_url: `https://www.sec.gov/Archives/edgar/data/${cik}/${cik}26000001/example.htm`,
      source_role: 'MERGER_PROXY_DEFINITIVE' }] });
  const document = (await core.getAdmissionSet(admissionSetId)).documents[0];
  const source = { core, transactionId, admissionSetId, document,
    canonicalBytes: await core.readCanonicalBytes(document.admitted_source_id), rawBytes };
  const section = buildBackgroundSection(source);
  const bundle = createLocalSourceBundle({ transactionId: source.transactionId,
    admissionSetId: source.admissionSetId, packageDocument: [...source.core.store.documents.values()][0],
    sourceUnits: section.source_units, orderedSection: section.ordered_section });
  const directory = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'saved-comparison-fixture-')));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  saveLocalSourceBundle({ directory, bundle });
  const unit = bundle.source_units.find(row => row.text.startsWith('On 3 September'));
  const evidence = identified('evidence-span', 'evidence_span_id', {
    document_id: unit.document_id, source_unit_id: unit.source_unit_id,
    start_byte: unit.start_byte, end_byte: unit.end_byte, quotation: unit.text,
    quotation_sha256: unit.text_sha256, verification_state: 'EXACT_UNIQUE_MATCH' });
  const occurrence = { occurrence_id: contentId('occurrence', { ordinal, unit: unit.source_unit_id }),
    concept_id: 'contact.event', document_id: unit.document_id, source_unit_id: unit.source_unit_id };
  const candidate = { candidate_id: contentId('candidate', { ordinal, evidence }),
    concept_id: occurrence.concept_id, value: { actors: ['Café Alpha'], contact_date: '3 September',
      subject: 'Initial approach', conditions: [] },
    document_id: unit.document_id, source_unit_id: unit.source_unit_id,
    evidence, supporting_evidence: [], disposition: 'open_world', disposition_reason: null,
    review_state: 'PROPOSED' };
  const revisionBody = { occurrence_id: occurrence.occurrence_id, proposed_value: candidate.value,
    evidence_span_id: evidence.evidence_span_id,
    producer_model_run_id: contentId('model-run', { fixture: ordinal }),
    disposition: 'open_world', disposition_reason: null, review_state: 'PROPOSED' };
  const revision = { ...identified('revision', 'revision_id', revisionBody),
    candidate_id: candidate.candidate_id };
  const snapshot = identified('analysis-snapshot', 'analysis_snapshot_id', {
    contract_version: 'storylines-analysis/1.0.0',
    analysis_run_id: contentId('analysis-run', { fixture: ordinal }),
    transaction_id: bundle.transaction_id, admission_set_id: bundle.admission_set_id,
    extraction_profile: { profile_id: 'synthetic-comparison', version: '1.0.0', concepts: {} },
    status: 'partial', documents: [source.document],
    source_units: bundle.source_units.map(({ paragraph_ref, ...row }) => row),
    candidates: [candidate], occurrences: [occurrence], revisions: [revision], links: [],
    coverage_records: [], execution_coverage: { status: 'PARTIAL',
      processed_source_unit_ids: [unit.source_unit_id], failed_source_unit_ids: [], source_gaps: [] },
    trust_envelope: { legal_meaning_state: 'PROPOSED', coverage_state: 'PARTIAL',
      coverage_review_state: 'PROPOSED' }, factual_output: [] });
  const trust = identified('trust-envelope', 'trust_envelope_id', {
    analysis_snapshot_id: snapshot.analysis_snapshot_id, admission_set_id: snapshot.admission_set_id,
    execution_coverage: snapshot.execution_coverage, coverage_confirmation_ids: [], confirmed_coverage: [],
    source_gaps: [], failed_source_unit_ids: [], excluded_items: [] });
  const reviewed = identified('reviewed-snapshot', 'reviewed_snapshot_id', {
    analysis_snapshot_id: snapshot.analysis_snapshot_id, admission_set_id: snapshot.admission_set_id,
    review_head_id: contentId('review-overlay', { fixture: ordinal }), coverage_confirmation_ids: [],
    trust_envelope_id: trust.trust_envelope_id, narrative_revision_id: null,
    accepted_revisions: [{ occurrence_id: occurrence.occurrence_id, revision_id: revision.revision_id,
      candidate_id: candidate.candidate_id, concept_id: candidate.concept_id, value: candidate.value,
      evidence_span_id: evidence.evidence_span_id, evidence_span_ids: [evidence.evidence_span_id] }],
    sealed_by: 'synthetic-test-reviewer', sealed_at: '2026-09-07T00:00:00.000Z' });
  const release = identified('storyline-release', 'storyline_release_id', {
    transaction_id: snapshot.transaction_id, analysis_snapshot_id: snapshot.analysis_snapshot_id,
    reviewed_snapshot_id: reviewed.reviewed_snapshot_id, parent_release_id: null,
    release_state: 'REVIEWED', published_by: 'synthetic-test-reviewer',
    published_at: '2026-09-07T00:00:00.000Z' });
  const state = initialState(snapshot);
  state.overlay_head_id = reviewed.review_head_id;
  state.trust_envelopes[trust.trust_envelope_id] = trust;
  state.reviewed_snapshots[reviewed.reviewed_snapshot_id] = reviewed;
  state.releases[release.storyline_release_id] = release;
  const workspace = { analysis_snapshot_id: snapshot.analysis_snapshot_id, version: 1, state };
  const workspaceFile = path.join(directory, 'reviewed-workspace.json');
  fs.writeFileSync(workspaceFile, JSON.stringify(workspace));
  const configuration = { directory, workspace_file: workspaceFile,
    scope_key: `synthetic-${ordinal}`, label: `Synthetic reviewed deal ${ordinal}`,
    binding: { workspace_sha256: hash(fs.readFileSync(workspaceFile)),
      source_bundle_sha256: hash(fs.readFileSync(path.join(directory, 'local-source-bundle.json'))),
      source_bundle_id: bundle.bundle_id, analysis_run_id: snapshot.analysis_run_id,
      analysis_snapshot_id: snapshot.analysis_snapshot_id, transaction_id: snapshot.transaction_id,
      storyline_release_id: release.storyline_release_id,
      background_section_id: bundle.ordered_section.section_id } };
  const member = await prepareSavedReleaseComparisonMember(configuration);
  return { configuration, member, release: projectSavedReleaseComparisonMember(member), workspace };
}

module.exports = { savedReleaseFixture };
