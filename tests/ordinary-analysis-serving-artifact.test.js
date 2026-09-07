'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');

const { contentId } = require('../lib/storylines/phase0-analysis');
const { projectScopedTrustResult } = require('../lib/server/scoped-trust-report');
const { appendOrdinaryAnalysisDraftPage, startOrdinaryAnalysisDraftAssembly,
  verifyOrdinaryAnalysisDraftPageSet } = require('../lib/client/ordinary-analysis-draft-pages');
const { buildOrdinaryAnalysisServingArtifact,
  createOrdinaryAnalysisServingArtifactReader, DERIVATION_VERSION, DERIVATION_DIGEST }
  = require('../lib/server/ordinary-analysis-serving-artifact');

const ids = {
  job: `ordinary-analysis-job:${'a'.repeat(64)}`,
  run: `analysis-run:${'b'.repeat(64)}`,
  snapshot: `analysis-snapshot:${'c'.repeat(64)}`,
  audit: `candidate-source-audit:${'d'.repeat(64)}`,
  source: `local-source-bundle:${'e'.repeat(64)}`
};

assert.equal(DERIVATION_VERSION, 'storylines-ordinary-analysis-serving-derivation/1.0.0');
assert.equal(DERIVATION_DIGEST,
  'bdd90f48c37239e10299871fae33b376a44da55a0732a7f628645084185bbbfb');

function authority() {
  return {
    schema: 'storylines-ordinary-analysis-serving-authority/1.0.0',
    ordinary_analysis_job_id: ids.job,
    job_version: 4,
    request_binding: {
      host_id: 'local', source_bundle_id: ids.source,
      extraction_profile_identity: { profile_id: 'storylines-process-extraction', version: '2.0.0',
        contract_version: 'storylines-process-extraction/2.0.0', digest: '1'.repeat(64) },
      source_audit_profile_identity: { profile_id: 'storylines-candidate-source-audit', version: '2.1.0',
        contract_version: 'storylines-candidate-source-audit/2.1.0', digest: '2'.repeat(64) },
      runner_version: 'ordinary-analysis-runner/1.0.0',
      provider_settings_digest: '8'.repeat(64), assessment_partition: 'DEVELOPMENT'
    },
    ready_outcome: { analysis_run_id: ids.run, analysis_snapshot_id: ids.snapshot,
      candidate_source_audit_id: ids.audit, completed_source_units: 120,
      total_source_units: 120 },
    derivation_version: DERIVATION_VERSION,
    derivation_digest: DERIVATION_DIGEST,
    package_files: [
      { relative_path: 'local-source-bundle.json', byte_length: 20033849,
        sha256: '4'.repeat(64) },
      { relative_path: 'analysis/phase1a-analysis.json', byte_length: 14411782,
        sha256: '5'.repeat(64) },
      { relative_path: 'analysis/candidate-source-audit.json', byte_length: 4860297,
        sha256: '6'.repeat(64) }
    ]
  };
}

function verifiedDraft(count = 90) {
  const proposals = Array.from({ length: count }, (_value, index) => ({
    candidate_id: `candidate:${index.toString(16).padStart(64, '0')}`,
    concept_id: 'process.material_event', value: { description: 'x'.repeat(4200) },
    disposition: 'resolved', review_state: 'PROPOSED', evidence_span_ids: [], revisions: []
  }));
  return {
    state: 'READY', ordinary_analysis_job_id: ids.job,
    analysis_run_id: ids.run, analysis_snapshot_id: ids.snapshot,
    result: {
      schema: 'storylines-read-scope/1.0.0', read_scope: { analysis_run_id: ids.run },
      scope_kind: 'ANALYSIS_RUN', transaction_id: 'transaction:test',
      analysis_snapshot_id: ids.snapshot, status: 'ready', release: null,
      facts: [], proposals, execution_coverage: {
        status: 'COMPLETE', processed_source_unit_ids: ['source-unit:one'],
        failed_source_unit_ids: [], source_gaps: []
      },
      trust: { excluded_items: [], legal_meaning_state: 'PROPOSED' },
      evidence_span_ids: [`evidence-span:${'7'.repeat(64)}`]
    }
  };
}

function storage(artifact) {
  const rows = new Map(artifact.objects.map(row => [row.object_id, row.readBytes()]));
  const reads = [];
  return { rows, reads, async readObject(descriptor) {
    reads.push(structuredClone(descriptor));
    const objectId = descriptor.serving_manifest_id || descriptor.object_id;
    const bytes = rows.get(objectId);
    return bytes === undefined ? null : Buffer.from(bytes);
  } };
}

function serialise(value) {
  return Buffer.from(`${JSON.stringify(value)}\n`);
}

function manifestDescriptor(servingManifestId, bytes) {
  return { serving_manifest_id: servingManifestId, byte_length: bytes.length,
    sha256: crypto.createHash('sha256').update(bytes).digest('hex') };
}

function resignManifest(value) {
  const body = structuredClone(value);
  delete body.serving_manifest_id;
  return { serving_manifest_id: contentId('ordinary-analysis-serving-manifest', body), ...body };
}

test('authoritative manifest reopens exact bounded pages and trust with no invented evidence', async () => {
  const selectedAuthority = authority();
  const draft = verifiedDraft();
  const artifact = buildOrdinaryAnalysisServingArtifact({
    authority: selectedAuthority, verified_draft: draft
  });
  const saved = storage(artifact);
  const opened = await createOrdinaryAnalysisServingArtifactReader({
    expected_manifest: artifact.manifest_descriptor,
    expected_authority: selectedAuthority,
    read_object: saved.readObject
  }).open();

  const pages = [];
  let cursor = null;
  do {
    const page = await opened.readDraftPage({ cursor });
    pages.push(page);
    cursor = page.result.next_cursor;
  } while (cursor !== null);
  assert.ok(pages.length > 1);
  assert.equal(opened.manifest.draft_page_set.pages.reduce(
    (total, row) => total + row.proposal_count, 0), draft.result.proposals.length);
  let assembled = startOrdinaryAnalysisDraftAssembly(pages[0]);
  for (const page of pages.slice(1)) assembled = appendOrdinaryAnalysisDraftPage(assembled, page);
  const expectedPublic = { status: 'ready', ordinary_analysis_job_id: ids.job,
    analysis_run_id: ids.run, analysis_snapshot_id: ids.snapshot,
    result: structuredClone(draft.result) };
  assert.deepEqual(await verifyOrdinaryAnalysisDraftPageSet(assembled, pages.at(-1)), expectedPublic);
  assert.deepEqual(await opened.readTrust(), projectScopedTrustResult(draft, { job_id: ids.job }));
  assert.deepEqual(opened.manifest.evidence, {
    projection_schema: 'storylines-scoped-evidence/1.0.0',
    allowed_evidence_span_ids: draft.result.evidence_span_ids,
    objects: []
  });
  assert.equal(saved.reads[0].serving_manifest_id, artifact.serving_manifest_id);
});

test('reader requires the authoritative manifest identity before any storage read', async () => {
  let reads = 0;
  assert.throws(() => createOrdinaryAnalysisServingArtifactReader({
    expected_authority: authority(), read_object: async () => { reads++; }
  }), /SERVING_ARTIFACT_INPUT_INVALID/);
  assert.equal(reads, 0);
});

test('reader gives closed failures for a missing or non-object authoritative manifest', async () => {
  const expectedId = `ordinary-analysis-serving-manifest:${'f'.repeat(64)}`;
  await assert.rejects(createOrdinaryAnalysisServingArtifactReader({
    expected_manifest: { serving_manifest_id: expectedId, byte_length: 5,
      sha256: 'f'.repeat(64) }, expected_authority: authority(),
    read_object: async () => null
  }).open(), /SERVING_ARTIFACT_MANIFEST_MISSING/);
  const nonObject = Buffer.from('null\n');
  await assert.rejects(createOrdinaryAnalysisServingArtifactReader({
    expected_manifest: manifestDescriptor(expectedId, nonObject), expected_authority: authority(),
    read_object: async () => nonObject
  }).open(), /SERVING_ARTIFACT_MANIFEST_INVALID/);
});

test('reader refuses wrong authority profiles and derivation after loading the bound manifest', async () => {
  const selectedAuthority = authority();
  const artifact = buildOrdinaryAnalysisServingArtifact({ authority: selectedAuthority,
    verified_draft: verifiedDraft() });
  const saved = storage(artifact);
  for (const mutate of [
    value => { value.request_binding.extraction_profile_identity.digest = '9'.repeat(64); },
    value => { value.request_binding.source_audit_profile_identity.digest = '9'.repeat(64); },
    value => { value.ready_outcome.analysis_snapshot_id = `analysis-snapshot:${'8'.repeat(64)}`; }
  ]) {
    const changed = structuredClone(selectedAuthority); mutate(changed);
    await assert.rejects(createOrdinaryAnalysisServingArtifactReader({
      expected_manifest: artifact.manifest_descriptor,
      expected_authority: changed, read_object: saved.readObject
    }).open(), /SERVING_ARTIFACT_AUTHORITY_MISMATCH/);
  }
  for (const mutate of [
    value => { value.derivation_version = 'storylines-ordinary-analysis-serving-derivation/2.0.0'; },
    value => { value.derivation_digest = '8'.repeat(64); }
  ]) {
    const changed = structuredClone(selectedAuthority); mutate(changed);
    assert.throws(() => createOrdinaryAnalysisServingArtifactReader({
      expected_manifest: artifact.manifest_descriptor,
      expected_authority: changed, read_object: saved.readObject
    }), /SERVING_ARTIFACT_AUTHORITY_INVALID/);
  }
});

test('reader refuses missing, changed and wrongly hashed child bytes', async () => {
  const selectedAuthority = authority();
  const artifact = buildOrdinaryAnalysisServingArtifact({ authority: selectedAuthority,
    verified_draft: verifiedDraft() });
  for (const mode of ['missing', 'changed', 'hash']) {
    const saved = storage(artifact);
    const pageRow = artifact.manifest.draft_page_set.pages[0];
    if (mode === 'missing') saved.rows.delete(pageRow.object_id);
    if (mode === 'changed') saved.rows.set(pageRow.object_id, Buffer.from('changed'));
    if (mode === 'hash') {
      const parsed = JSON.parse(saved.rows.get(pageRow.object_id));
      parsed.result.proposals[0].value.description = 'changed';
      saved.rows.set(pageRow.object_id, serialise(parsed));
    }
    const opened = await createOrdinaryAnalysisServingArtifactReader({
      expected_manifest: artifact.manifest_descriptor,
      expected_authority: selectedAuthority,
      read_object: saved.readObject
    }).open();
    await assert.rejects(opened.readDraftPage({ cursor: null }),
      /SERVING_ARTIFACT_OBJECT_(?:MISSING|INVALID)/);
  }
  const saved = storage(artifact);
  saved.rows.delete(artifact.manifest.trust.object_id);
  const opened = await createOrdinaryAnalysisServingArtifactReader({
    expected_manifest: artifact.manifest_descriptor,
    expected_authority: selectedAuthority, read_object: saved.readObject
  }).open();
  await assert.rejects(opened.readTrust(), /SERVING_ARTIFACT_OBJECT_MISSING/);
});

test('reader refuses invalid manifests under their exact expected byte descriptor', async () => {
  const selectedAuthority = authority();
  const artifact = buildOrdinaryAnalysisServingArtifact({ authority: selectedAuthority,
    verified_draft: verifiedDraft() });
  for (const mutate of [
    value => { [value.draft_page_set.pages[0], value.draft_page_set.pages[1]]
      = [value.draft_page_set.pages[1], value.draft_page_set.pages[0]]; },
    value => { value.draft_page_set.pages[1].cursor = `ordinary-analysis-draft-page-cursor:${'9'.repeat(64)}`; },
    value => { value.unexpected = true; }
  ]) {
    const changed = structuredClone(artifact.manifest); mutate(changed);
    const resigned = resignManifest(changed);
    const bytes = serialise(resigned);
    const saved = storage(artifact);
    saved.rows.set(resigned.serving_manifest_id, bytes);
    await assert.rejects(createOrdinaryAnalysisServingArtifactReader({
      expected_manifest: manifestDescriptor(resigned.serving_manifest_id, bytes),
      expected_authority: selectedAuthority,
      read_object: saved.readObject
    }).open(), /SERVING_ARTIFACT_MANIFEST_INVALID/);
  }
});

test('manifest raw bytes are bound before parse and children are selected lazily', async () => {
  const selectedAuthority = authority();
  const artifact = buildOrdinaryAnalysisServingArtifact({ authority: selectedAuthority,
    verified_draft: verifiedDraft() });
  const saved = storage(artifact);
  const opened = await createOrdinaryAnalysisServingArtifactReader({
    expected_manifest: artifact.manifest_descriptor, expected_authority: selectedAuthority,
    read_object: saved.readObject
  }).open();
  assert.equal(saved.reads.length, 1);
  await opened.readDraftPage();
  assert.equal(saved.reads.length, 2);
  assert.equal(saved.reads[1].object_id, artifact.manifest.draft_page_set.pages[0].object_id);
  assert.notEqual(saved.reads[1].object_id, artifact.manifest.trust.object_id);

  const reordered = { schema: artifact.manifest.schema,
    serving_manifest_id: artifact.manifest.serving_manifest_id,
    authority: artifact.manifest.authority, draft_page_set: artifact.manifest.draft_page_set,
    trust: artifact.manifest.trust, evidence: artifact.manifest.evidence };
  const reorderedBytes = serialise(reordered);
  assert.equal(contentId('ordinary-analysis-serving-manifest', (() => {
    const body = structuredClone(reordered); delete body.serving_manifest_id; return body;
  })()), artifact.serving_manifest_id);
  saved.rows.set(artifact.serving_manifest_id, reorderedBytes);
  await assert.rejects(createOrdinaryAnalysisServingArtifactReader({
    expected_manifest: artifact.manifest_descriptor, expected_authority: selectedAuthority,
    read_object: saved.readObject
  }).open(), /SERVING_ARTIFACT_MANIFEST_INVALID/);

  const changed = structuredClone(artifact.manifest);
  changed.evidence.projection_schema = 'storylines-scoped-evidence/9.0.0';
  const resigned = resignManifest(changed);
  saved.rows.set(artifact.serving_manifest_id, serialise(resigned));
  await assert.rejects(createOrdinaryAnalysisServingArtifactReader({
    expected_manifest: artifact.manifest_descriptor, expected_authority: selectedAuthority,
    read_object: saved.readObject
  }).open(), /SERVING_ARTIFACT_MANIFEST_INVALID/);
});

test('builder enforces closed evidence and draft-only trust', () => {
  const evidenceId = `evidence-span:${'7'.repeat(64)}`;
  const draft = verifiedDraft(1);
  draft.result.proposals[0].evidence_span_ids = [evidenceId];
  draft.result.proposals[0].revisions = [{ revision_id: `revision:${'9'.repeat(64)}`,
    candidate_id: draft.result.proposals[0].candidate_id,
    evidence_span_id: evidenceId, evidence_span_ids: [evidenceId] }];
  assert.doesNotThrow(() => buildOrdinaryAnalysisServingArtifact({
    authority: authority(), verified_draft: draft
  }));
  for (const mutate of [
    value => { value.result.proposals[0].evidence_span_ids =
      [`evidence-span:${'8'.repeat(64)}`]; },
    value => { value.result.proposals[0].revisions[0].evidence_span_id =
      `evidence-span:${'8'.repeat(64)}`; },
    value => { value.result.evidence_span_ids.push(evidenceId); },
    value => { value.result.trust.human_review_scope = { reviewer_id: 'person' }; }
  ]) {
    const changed = structuredClone(draft); mutate(changed);
    assert.throws(() => buildOrdinaryAnalysisServingArtifact({ authority: authority(),
      verified_draft: changed }), /SERVING_ARTIFACT_(?:EVIDENCE_SCOPE|TRUST)_INVALID/);
  }
});

test('artifact bytes are defensive and authority rejects non-data own keys', () => {
  const artifact = buildOrdinaryAnalysisServingArtifact({ authority: authority(),
    verified_draft: verifiedDraft(1) });
  const row = artifact.objects[0];
  assert.equal(Object.isFrozen(artifact.manifest_descriptor), true);
  assert.equal(Object.hasOwn(row, 'bytes'), false);
  const first = row.readBytes(); first[0] = 0;
  assert.notEqual(row.readBytes()[0], 0);
  for (const mutate of [
    value => Object.defineProperty(value, 'hidden', { value: true }),
    value => Object.defineProperty(value, 'job_version', { get() { return 4; }, enumerable: true }),
    value => { value[Symbol('extra')] = true; },
    value => Object.setPrototypeOf(value, { inherited: true }),
    value => { delete value.package_files[1]; }
  ]) {
    const changed = authority(); mutate(changed);
    assert.throws(() => buildOrdinaryAnalysisServingArtifact({ authority: changed,
      verified_draft: verifiedDraft(1) }), /SERVING_ARTIFACT_AUTHORITY_INVALID/);
  }
  const changedDerivation = authority(); changedDerivation.derivation_digest = '3'.repeat(64);
  assert.throws(() => buildOrdinaryAnalysisServingArtifact({ authority: changedDerivation,
    verified_draft: verifiedDraft(1) }), /SERVING_ARTIFACT_AUTHORITY_INVALID/);
});

test('builder rejects identity drift before producing self-addressed objects', () => {
  const selectedAuthority = authority();
  for (const mutate of [
    value => { value.ordinary_analysis_job_id = `ordinary-analysis-job:${'9'.repeat(64)}`; },
    value => { value.analysis_run_id = `analysis-run:${'9'.repeat(64)}`; },
    value => { value.analysis_snapshot_id = `analysis-snapshot:${'9'.repeat(64)}`; }
  ]) {
    const draft = verifiedDraft(); mutate(draft);
    assert.throws(() => buildOrdinaryAnalysisServingArtifact({
      authority: selectedAuthority, verified_draft: draft
    }), /SERVING_ARTIFACT_DRAFT_MISMATCH/);
  }
  const extraAuthority = authority(); extraAuthority.unexpected = true;
  assert.throws(() => buildOrdinaryAnalysisServingArtifact({ authority: extraAuthority,
    verified_draft: verifiedDraft() }), /SERVING_ARTIFACT_AUTHORITY_INVALID/);
  const oversizedAuthority = authority();
  oversizedAuthority.package_files[0].byte_length = 65 * 1024 * 1024;
  assert.throws(() => buildOrdinaryAnalysisServingArtifact({ authority: oversizedAuthority,
    verified_draft: verifiedDraft() }), /SERVING_ARTIFACT_AUTHORITY_INVALID/);
});

test('builder rejects hidden draft properties before cloning or invoking accessors', () => {
  for (const nested of [false, true]) {
    for (const kind of ['symbol', 'hidden', 'accessor']) {
      const draft = verifiedDraft(1);
      const target = nested ? draft.result : draft;
      let getterCalls = 0;
      if (kind === 'symbol') target[Symbol('extra')] = true;
      if (kind === 'hidden') Object.defineProperty(target, 'extra', { value: true });
      if (kind === 'accessor') Object.defineProperty(target, nested ? 'trust' : 'result', {
        enumerable: true, get() { getterCalls++; throw new Error('GETTER_INVOKED'); }
      });
      assert.throws(() => buildOrdinaryAnalysisServingArtifact({ authority: authority(),
        verified_draft: draft }), /SERVING_ARTIFACT_DRAFT_INVALID/);
      assert.equal(getterCalls, 0);
    }
  }
});

test('builder checks nested value, revision and exclusion evidence references', () => {
  const allowed = `evidence-span:${'7'.repeat(64)}`;
  const outside = `evidence-span:${'8'.repeat(64)}`;
  const placements = [
    (result, id) => { result.proposals[0].value.meeting_reference = { evidence_span_id: id }; },
    (result, id) => { result.proposals[0].value.related_event_references = [{ evidence_span_id: id }]; },
    (result, id) => { result.proposals[0].revisions = [{ proposed_value: {
      prior_bid_reference: { evidence_span_id: id }
    } }]; },
    (result, id) => { result.proposals[0].revisions = [{ field_evidence: {
      consideration: { evidence_span_ids: [id] }
    } }]; },
    (result, id) => { result.candidate_exclusions = [{ raw_value: { evidence_span_id: id } }]; },
    (result, id) => { result.trust.excluded_items = [{ detail: { evidence_span_ids: [id] } }]; }
  ];
  for (const place of placements) {
    const draft = verifiedDraft(1);
    place(draft.result, outside);
    assert.throws(() => buildOrdinaryAnalysisServingArtifact({ authority: authority(),
      verified_draft: draft }), /SERVING_ARTIFACT_EVIDENCE_SCOPE_INVALID/);
  }
  const draft = verifiedDraft(1);
  placements[0](draft.result, allowed);
  placements[1](draft.result, allowed);
  assert.doesNotThrow(() => buildOrdinaryAnalysisServingArtifact({ authority: authority(),
    verified_draft: draft }));
});
