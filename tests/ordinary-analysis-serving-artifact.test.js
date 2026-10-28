'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');

const { contentId } = require('../lib/storylines/phase0-analysis');
const { projectScopedTrustResult } = require('../lib/server/scoped-trust-report');
const { appendOrdinaryAnalysisDraftPage, startOrdinaryAnalysisDraftAssembly,
  verifyOrdinaryAnalysisDraftPageSet } = require('../lib/client/ordinary-analysis-draft-pages');
const { buildOrdinaryAnalysisServingArtifact,
  createOrdinaryAnalysisServingArtifactReader, DERIVATION_VERSION, DERIVATION_DIGEST,
  MANIFEST_SCHEMA_1_1, DERIVATION_VERSION_1_1, DERIVATION_DIGEST_1_1,
  validateOrdinaryAnalysisServingMetadata }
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
assert.equal(MANIFEST_SCHEMA_1_1, 'storylines-ordinary-analysis-serving-manifest/1.1.0');
assert.equal(DERIVATION_VERSION_1_1,
  'storylines-ordinary-analysis-serving-derivation/1.1.0');
assert.equal(DERIVATION_DIGEST_1_1,
  '3838bebde07aec8b66ab032bbab25d600e1f006964061f6151c8f74ebf969498');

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

function authorityV1_1() {
  const value = authority();
  value.derivation_version = DERIVATION_VERSION_1_1;
  value.derivation_digest = DERIVATION_DIGEST_1_1;
  return value;
}

function evidence(id = `evidence-span:${'7'.repeat(64)}`) {
  return {
    schema: 'storylines-scoped-evidence/1.0.0', read_scope: { analysis_run_id: ids.run },
    evidence_span_id: id, document_id: '1'.repeat(64),
    source_unit_id: `source-unit:${'2'.repeat(64)}`, start_byte: 10, end_byte: 15,
    quotation: 'alpha', context_start_byte: 10, context_end_byte: 15,
    context_text: 'alpha'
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

test('serving metadata validator returns detached exact authority and manifest data', () => {
  const selectedAuthority = authorityV1_1();
  const selectedManifest = { serving_manifest_id:
    `ordinary-analysis-serving-manifest:${'f'.repeat(64)}`, byte_length: 100,
  sha256: '1'.repeat(64) };
  const validated = validateOrdinaryAnalysisServingMetadata({ authority: selectedAuthority,
    manifest_descriptor: selectedManifest });
  assert.deepEqual(validated, { authority: selectedAuthority,
    manifest_descriptor: selectedManifest });
  assert.equal(Object.isFrozen(validated.authority.package_files), true);
  selectedAuthority.package_files[0].byte_length = 1;
  selectedManifest.byte_length = 1;
  assert.equal(validated.authority.package_files[0].byte_length, 20033849);
  assert.equal(validated.manifest_descriptor.byte_length, 100);
  const cyclic = authorityV1_1(); cyclic.self = cyclic;
  assert.throws(() => validateOrdinaryAnalysisServingMetadata({ authority: cyclic,
    manifest_descriptor: selectedManifest }), /SERVING_ARTIFACT_AUTHORITY_INVALID/);
  for (const key of ['serving_manifest_id', 'sha256']) {
    assert.throws(() => validateOrdinaryAnalysisServingMetadata({ authority: authorityV1_1(),
      manifest_descriptor: { ...selectedManifest, [key]: [selectedManifest[key]] } }),
    /SERVING_ARTIFACT_INPUT_INVALID/);
  }
  const arrayHash = authorityV1_1();
  arrayHash.package_files[0].sha256 = [arrayHash.package_files[0].sha256];
  assert.throws(() => validateOrdinaryAnalysisServingMetadata({ authority: arrayHash,
    manifest_descriptor: selectedManifest }), /SERVING_ARTIFACT_AUTHORITY_INVALID/);
});

for (const promptVersion of ['1.2.0', '1.3.0']) test('serving metadata preserves selected prompt identity: '+promptVersion, () => {
  const selectedAuthority = authorityV1_1();
  selectedAuthority.request_binding.extraction_prompt_version = promptVersion;
  const descriptor = { serving_manifest_id:
    `ordinary-analysis-serving-manifest:${'f'.repeat(64)}`, byte_length: 100,
  sha256: '1'.repeat(64) };
  assert.deepEqual(validateOrdinaryAnalysisServingMetadata({ authority: selectedAuthority,
    manifest_descriptor: descriptor }).authority, selectedAuthority);
  for (const version of [null, '1.0.0', 1.2, ['1.2.0']]) {
    const invalid = structuredClone(selectedAuthority);
    invalid.request_binding.extraction_prompt_version = version;
    assert.throws(() => validateOrdinaryAnalysisServingMetadata({ authority: invalid,
      manifest_descriptor: descriptor }), /SERVING_ARTIFACT_AUTHORITY_INVALID/);
  }
  const invalid = structuredClone(selectedAuthority);
  delete invalid.request_binding.assessment_partition;
  assert.throws(() => validateOrdinaryAnalysisServingMetadata({ authority: invalid,
    manifest_descriptor: descriptor }), /SERVING_ARTIFACT_AUTHORITY_INVALID/);
});

test('serving metadata accepts the exact combined package inventory only with combined authority', () => {
  const selectedAuthority = authorityV1_1();
  selectedAuthority.request_binding.combined_source_bundle_id =
    `combined-local-source-bundle:${'3'.repeat(64)}`;
  selectedAuthority.package_files = [selectedAuthority.package_files[0],
    { relative_path: 'combined-source-bundle.json', byte_length: 101, sha256: '7'.repeat(64) },
    { relative_path: 'prior/one/local-source-bundle.json', byte_length: 102,
      sha256: '8'.repeat(64) }, ...selectedAuthority.package_files.slice(1)];
  const descriptor = { serving_manifest_id:
    `ordinary-analysis-serving-manifest:${'f'.repeat(64)}`, byte_length: 100,
  sha256: '1'.repeat(64) };
  assert.deepEqual(validateOrdinaryAnalysisServingMetadata({ authority: selectedAuthority,
    manifest_descriptor: descriptor }).authority, selectedAuthority);
  const missingBinding = structuredClone(selectedAuthority);
  delete missingBinding.request_binding.combined_source_bundle_id;
  assert.throws(() => validateOrdinaryAnalysisServingMetadata({ authority: missingBinding,
    manifest_descriptor: descriptor }), /SERVING_ARTIFACT_AUTHORITY_INVALID/);
  const traversal = structuredClone(selectedAuthority);
  traversal.package_files[2].relative_path = '../local-source-bundle.json';
  assert.throws(() => validateOrdinaryAnalysisServingMetadata({ authority: traversal,
    manifest_descriptor: descriptor }), /SERVING_ARTIFACT_AUTHORITY_INVALID/);
  const excessive = structuredClone(selectedAuthority);
  excessive.package_files.splice(2, 1, ...Array.from({ length: 9 }, (_, index) => ({
    relative_path: `prior/${index}/local-source-bundle.json`, byte_length: 102,
    sha256: '8'.repeat(64) })));
  assert.throws(() => validateOrdinaryAnalysisServingMetadata({ authority: excessive,
    manifest_descriptor: descriptor }), /SERVING_ARTIFACT_AUTHORITY_INVALID/);
});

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

test('1.1 manifest serves one immutable default-context object for every allowed evidence ID', async () => {
  const selectedAuthority = authorityV1_1();
  const draft = verifiedDraft(1);
  const projection = evidence();
  const artifact = buildOrdinaryAnalysisServingArtifact({
    authority: selectedAuthority, verified_draft: draft, verified_evidence: [projection]
  });
  assert.equal(artifact.manifest.schema, MANIFEST_SCHEMA_1_1);
  assert.deepEqual(artifact.manifest.evidence.objects.map(row => row.evidence_span_id),
    draft.result.evidence_span_ids);
  assert.equal(artifact.objects.at(-1).kind, 'evidence');
  const saved = storage(artifact);
  const frozenDescriptors = [];
  const opened = await createOrdinaryAnalysisServingArtifactReader({
    expected_manifest: artifact.manifest_descriptor,
    expected_authority: selectedAuthority, read_object: descriptor => {
      frozenDescriptors.push(Object.isFrozen(descriptor));
      return saved.readObject(descriptor);
    }
  }).open();
  assert.deepEqual(await opened.readEvidence(projection.evidence_span_id), projection);
  assert.deepEqual(frozenDescriptors, [true, true]);
  const evidenceRow = artifact.objects.at(-1);
  const changedBytes = evidenceRow.readBytes(); changedBytes[0] = 0;
  assert.equal(JSON.parse(evidenceRow.readBytes()).evidence_span_id, projection.evidence_span_id);
  const returned = await opened.readEvidence(projection.evidence_span_id);
  returned.context_text = 'changed';
  assert.deepEqual(await opened.readEvidence(projection.evidence_span_id), projection);
});

test('1.0 bytes and opened-reader interface stay on the legacy path', async () => {
  const selectedAuthority = authority();
  const draft = verifiedDraft(1);
  const first = buildOrdinaryAnalysisServingArtifact({
    authority: selectedAuthority, verified_draft: draft
  });
  const second = buildOrdinaryAnalysisServingArtifact({
    authority: selectedAuthority, verified_draft: structuredClone(draft)
  });
  assert.equal(first.serving_manifest_id, second.serving_manifest_id);
  assert.deepEqual(first.objects.map(row => row.readBytes()),
    second.objects.map(row => row.readBytes()));
  assert.throws(() => buildOrdinaryAnalysisServingArtifact({
    authority: selectedAuthority, verified_draft: draft, verified_evidence: [evidence()]
  }), /SERVING_ARTIFACT_INPUT_INVALID/);
  const saved = storage(first);
  const opened = await createOrdinaryAnalysisServingArtifactReader({
    expected_manifest: first.manifest_descriptor,
    expected_authority: selectedAuthority, read_object: saved.readObject
  }).open();
  assert.deepEqual(Object.keys(opened).sort(), ['manifest', 'readDraftPage', 'readTrust']);
});

test('1.1 builder requires exact ordered evidence closure and plain exact values', () => {
  const firstId = `evidence-span:${'6'.repeat(64)}`;
  const secondId = `evidence-span:${'7'.repeat(64)}`;
  const draft = verifiedDraft(1);
  draft.result.evidence_span_ids = [firstId, secondId];
  const selectedAuthority = authorityV1_1();
  const values = [evidence(firstId), evidence(secondId)];
  assert.doesNotThrow(() => buildOrdinaryAnalysisServingArtifact({
    authority: selectedAuthority, verified_draft: draft, verified_evidence: values
  }));
  for (const changed of [[values[1], values[0]], [values[0]],
    [values[0], values[1], evidence(`evidence-span:${'8'.repeat(64)}`)]]) {
    assert.throws(() => buildOrdinaryAnalysisServingArtifact({
      authority: selectedAuthority, verified_draft: draft, verified_evidence: changed
    }), /SERVING_ARTIFACT_EVIDENCE_(?:INVALID|SCOPE_INVALID)/);
  }
  for (const mutate of [
    value => { value.extra = true; },
    value => { value.read_scope.extra = true; },
    value => { value.context_start_byte -= 1; },
    value => { value.context_end_byte += 1; },
    value => { value.context_text = 'different'; },
    value => { value.end_byte -= 1; },
    value => { value.quotation = '\ud800'; value.end_byte = value.start_byte + 3;
      value.context_end_byte = value.end_byte; value.context_text = value.quotation; },
    value => { value.read_scope.analysis_run_id = `analysis-run:${'9'.repeat(64)}`; },
    value => { value.schema = 'storylines-scoped-evidence/9.0.0'; }
  ]) {
    const changed = evidence(firstId); mutate(changed);
    assert.throws(() => buildOrdinaryAnalysisServingArtifact({
      authority: selectedAuthority, verified_draft: draft,
      verified_evidence: [changed, values[1]]
    }), /SERVING_ARTIFACT_EVIDENCE_INVALID/);
  }
  for (const kind of ['hidden', 'symbol', 'accessor']) {
    const changed = evidence(firstId);
    let getterCalls = 0;
    if (kind === 'hidden') Object.defineProperty(changed, 'hidden', { value: true });
    if (kind === 'symbol') changed[Symbol('hidden')] = true;
    if (kind === 'accessor') Object.defineProperty(changed, 'quotation', {
      enumerable: true, get() { getterCalls++; throw new Error('GETTER_INVOKED'); }
    });
    assert.throws(() => buildOrdinaryAnalysisServingArtifact({
      authority: selectedAuthority, verified_draft: draft,
      verified_evidence: [changed, values[1]]
    }), /SERVING_ARTIFACT_EVIDENCE_INVALID/);
    assert.equal(getterCalls, 0);
  }
});

test('1.1 reader rejects unknown and cross-manifest evidence before child storage read', async () => {
  const selectedAuthority = authorityV1_1();
  const artifact = buildOrdinaryAnalysisServingArtifact({ authority: selectedAuthority,
    verified_draft: verifiedDraft(1), verified_evidence: [evidence()] });
  const saved = storage(artifact);
  const opened = await createOrdinaryAnalysisServingArtifactReader({
    expected_manifest: artifact.manifest_descriptor,
    expected_authority: selectedAuthority, read_object: saved.readObject
  }).open();
  assert.equal(saved.reads.length, 1);
  for (const evidenceId of ['bad', `evidence-span:${'8'.repeat(64)}`]) {
    await assert.rejects(opened.readEvidence(evidenceId),
      /SERVING_ARTIFACT_EVIDENCE_NOT_ALLOWED/);
    assert.equal(saved.reads.length, 1);
  }
});

test('1.1 artifact serves all 357 ordered default-context projections lazily', async () => {
  const selectedAuthority = authorityV1_1();
  const draft = verifiedDraft(1);
  const values = Array.from({ length: 357 }, (_value, index) => {
    const evidenceId = `evidence-span:${index.toString(16).padStart(64, '0')}`;
    return evidence(evidenceId);
  });
  draft.result.evidence_span_ids = values.map(value => value.evidence_span_id);
  const artifact = buildOrdinaryAnalysisServingArtifact({
    authority: selectedAuthority, verified_draft: draft, verified_evidence: values
  });
  assert.equal(artifact.manifest.evidence.objects.length, 357);
  const saved = storage(artifact);
  const opened = await createOrdinaryAnalysisServingArtifactReader({
    expected_manifest: artifact.manifest_descriptor,
    expected_authority: selectedAuthority, read_object: saved.readObject
  }).open();
  assert.equal(saved.reads.length, 1);
  const projected = [];
  for (const value of values) projected.push(await opened.readEvidence(value.evidence_span_id));
  assert.deepEqual(projected, values);
  assert.equal(saved.reads.length, 358);
});

test('1.1 reader revalidates evidence body identity and scope after byte verification', async () => {
  const selectedAuthority = authorityV1_1();
  const draft = verifiedDraft(1);
  const artifact = buildOrdinaryAnalysisServingArtifact({ authority: selectedAuthority,
    verified_draft: draft, verified_evidence: [evidence()] });
  for (const mutate of [
    value => { value.evidence_span_id = `evidence-span:${'8'.repeat(64)}`; },
    value => { value.read_scope.analysis_run_id = `analysis-run:${'9'.repeat(64)}`; },
    value => { value.extra = true; },
    value => { value.context_text = 'other'; }
  ]) {
    const body = evidence(); mutate(body);
    const childBytes = serialise(body);
    const manifest = structuredClone(artifact.manifest);
    const row = manifest.evidence.objects[0];
    row.object_id = contentId('ordinary-analysis-serving-evidence', body);
    row.byte_length = childBytes.length;
    row.sha256 = crypto.createHash('sha256').update(childBytes).digest('hex');
    const resigned = resignManifest(manifest);
    const manifestBytes = serialise(resigned);
    const rows = new Map([
      [resigned.serving_manifest_id, manifestBytes], [row.object_id, childBytes]
    ]);
    const opened = await createOrdinaryAnalysisServingArtifactReader({
      expected_manifest: manifestDescriptor(resigned.serving_manifest_id, manifestBytes),
      expected_authority: selectedAuthority,
      read_object: async descriptor => rows.get(
        descriptor.serving_manifest_id || descriptor.object_id) || null
    }).open();
    await assert.rejects(opened.readEvidence(evidence().evidence_span_id),
      /SERVING_ARTIFACT_OBJECT_INVALID/);
  }
  const saved = storage(artifact);
  const evidenceRow = artifact.manifest.evidence.objects[0];
  saved.rows.set(evidenceRow.object_id, Buffer.from('changed'));
  const opened = await createOrdinaryAnalysisServingArtifactReader({
    expected_manifest: artifact.manifest_descriptor,
    expected_authority: selectedAuthority, read_object: saved.readObject
  }).open();
  await assert.rejects(opened.readEvidence(evidence().evidence_span_id),
    /SERVING_ARTIFACT_OBJECT_INVALID/);
});

test('1.1 evidence supports UTF-8 byte coordinates and remains individually bounded', () => {
  const selectedAuthority = authorityV1_1();
  const draft = verifiedDraft(1);
  const utf8 = evidence();
  utf8.quotation = '\u00e9'; utf8.context_text = '\u00e9';
  utf8.end_byte = utf8.start_byte + 2; utf8.context_end_byte = utf8.end_byte;
  assert.doesNotThrow(() => buildOrdinaryAnalysisServingArtifact({
    authority: selectedAuthority, verified_draft: draft, verified_evidence: [utf8]
  }));
  const oversized = evidence();
  oversized.quotation = 'x'.repeat(250000); oversized.context_text = oversized.quotation;
  oversized.end_byte = oversized.start_byte + 250000;
  oversized.context_end_byte = oversized.end_byte;
  assert.throws(() => buildOrdinaryAnalysisServingArtifact({
    authority: selectedAuthority, verified_draft: draft, verified_evidence: [oversized]
  }), /SERVING_ARTIFACT_OBJECT_INVALID/);
});

test('1.1 manifest enforces exact descriptor closure and derivation pairing', async () => {
  const selectedAuthority = authorityV1_1();
  const artifact = buildOrdinaryAnalysisServingArtifact({ authority: selectedAuthority,
    verified_draft: verifiedDraft(1), verified_evidence: [evidence()] });
  for (const mutate of [
    value => { value.evidence.objects = []; },
    value => { value.evidence.objects.push(structuredClone(value.evidence.objects[0])); },
    value => { value.evidence.objects[0].evidence_span_id = `evidence-span:${'8'.repeat(64)}`; },
    value => { value.evidence.objects[0].extra = true; },
    value => { value.schema = 'storylines-ordinary-analysis-serving-manifest/1.0.0'; }
  ]) {
    const changed = structuredClone(artifact.manifest); mutate(changed);
    const resigned = resignManifest(changed);
    const bytes = serialise(resigned);
    const saved = storage(artifact);
    saved.rows.set(resigned.serving_manifest_id, bytes);
    await assert.rejects(createOrdinaryAnalysisServingArtifactReader({
      expected_manifest: manifestDescriptor(resigned.serving_manifest_id, bytes),
      expected_authority: selectedAuthority, read_object: saved.readObject
    }).open(), /SERVING_ARTIFACT_MANIFEST_INVALID/);
  }
  for (const [version, digest] of [[DERIVATION_VERSION, DERIVATION_DIGEST_1_1],
    [DERIVATION_VERSION_1_1, DERIVATION_DIGEST],
    ['storylines-ordinary-analysis-serving-derivation/9.0.0', DERIVATION_DIGEST_1_1]]) {
    const changed = authorityV1_1();
    changed.derivation_version = version; changed.derivation_digest = digest;
    assert.throws(() => createOrdinaryAnalysisServingArtifactReader({
      expected_manifest: artifact.manifest_descriptor,
      expected_authority: changed, read_object: async () => null
    }), /SERVING_ARTIFACT_AUTHORITY_INVALID/);
  }
});

test('derivation selection rejects inherited keys before building or reading', () => {
  for (const version of ['__proto__', 'constructor', 'toString']) {
    for (const digest of [undefined, '9'.repeat(64), null]) {
      const changed = authorityV1_1();
      changed.derivation_version = version;
      if (digest === null) delete changed.derivation_digest;
      else changed.derivation_digest = digest;
      assert.throws(() => buildOrdinaryAnalysisServingArtifact({
        authority: changed, verified_draft: verifiedDraft(1), verified_evidence: [evidence()]
      }), /SERVING_ARTIFACT_AUTHORITY_INVALID/);
      let reads = 0;
      assert.throws(() => createOrdinaryAnalysisServingArtifactReader({
        expected_manifest: { serving_manifest_id:
          `ordinary-analysis-serving-manifest:${'1'.repeat(64)}`,
        byte_length: 1, sha256: '2'.repeat(64) }, expected_authority: changed,
        read_object: async () => { reads += 1; return null; }
      }), /SERVING_ARTIFACT_AUTHORITY_INVALID/);
      assert.equal(reads, 0);
    }
  }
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

test('serving pages preserve an unreviewed revision with no primary evidence', async () => {
  const draft = verifiedDraft(1);
  const proposal = draft.result.proposals[0];
  proposal.disposition = 'review_queue';
  proposal.revisions = [{
    revision_id: `revision:${'1'.repeat(64)}`,
    occurrence_id: `occurrence:${'2'.repeat(64)}`,
    candidate_id: proposal.candidate_id,
    proposed_value: structuredClone(proposal.value),
    evidence_span_id: null,
    producer_model_run_id: `model-run:${'3'.repeat(64)}`,
    disposition: 'review_queue',
    disposition_reason: 'KNOWN_CONCEPT_INADEQUATE_PROOF',
    review_state: 'PROPOSED'
  }];
  const selectedAuthority = authorityV1_1();
  const artifact = buildOrdinaryAnalysisServingArtifact({ authority: selectedAuthority,
    verified_draft: draft, verified_evidence: [evidence()] });
  const saved = storage(artifact);
  const reader = createOrdinaryAnalysisServingArtifactReader({
    expected_manifest: artifact.manifest_descriptor, expected_authority: selectedAuthority,
    read_object: saved.readObject });
  const opened = await reader.open();
  const page = await opened.readDraftPage({ cursor: null });
  assert.deepEqual(page.result.proposals, draft.result.proposals);
  assert.deepEqual(page.result.facts, []);
  assert.deepEqual(page.result.evidence_span_ids, draft.result.evidence_span_ids);
  for (const reason of ['KNOWN_CONCEPT_INADEQUATE_PROOF', 'UNKNOWN_CONCEPT_INADEQUATE_PROOF']) {
    const copy = structuredClone(draft);
    copy.result.proposals[0].revisions[0].disposition_reason = reason;
    assert.doesNotThrow(() => buildOrdinaryAnalysisServingArtifact({ authority: selectedAuthority,
      verified_draft: copy, verified_evidence: [evidence()] }));
  }
  for (const mutate of [
    proposal => { proposal.disposition = 'resolved'; },
    proposal => { proposal.review_state = 'ACCEPTED'; },
    proposal => { proposal.revisions[0].disposition = 'resolved'; },
    proposal => { proposal.revisions[0].review_state = 'ACCEPTED'; },
    proposal => { proposal.revisions[0].disposition_reason = 'KNOWN_CONCEPT_EXACT_PROOF'; },
    proposal => { proposal.revisions[0].candidate_id = `candidate:${'f'.repeat(64)}`; },
    proposal => { delete proposal.revisions[0].revision_id; },
    proposal => { proposal.revisions[0].unexpected = true; }
  ]) {
    const copy = structuredClone(draft);
    mutate(copy.result.proposals[0]);
    assert.throws(() => buildOrdinaryAnalysisServingArtifact({ authority: selectedAuthority,
      verified_draft: copy, verified_evidence: [evidence()] }),
    /SERVING_ARTIFACT_EVIDENCE_SCOPE_INVALID/);
  }
});

test('builder checks nested value, revision and exclusion evidence references', () => {
  const allowed = `evidence-span:${'7'.repeat(64)}`;
  const outside = `evidence-span:${'8'.repeat(64)}`;
  const placements = [
    (result, id) => { result.proposals[0].value.meeting_reference = { evidence_span_id: id }; },
    (result, id) => { result.proposals[0].value.related_event_references = [{ evidence_span_id: id }]; },
    (result, id) => { result.proposals[0].revisions = [{ evidence_span_id: id }]; },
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
  for (const invalid of ['', false, 0, [], null]) {
    const draft = verifiedDraft(1);
    placements[0](draft.result, invalid);
    assert.throws(() => buildOrdinaryAnalysisServingArtifact({ authority: authority(),
      verified_draft: draft }), /SERVING_ARTIFACT_EVIDENCE_SCOPE_INVALID/);
  }
  for (const invalid of ['', false, 0, []]) {
    const draft = verifiedDraft(1);
    placements[2](draft.result, invalid);
    assert.throws(() => buildOrdinaryAnalysisServingArtifact({ authority: authority(),
      verified_draft: draft }), /SERVING_ARTIFACT_EVIDENCE_SCOPE_INVALID/);
  }
  const draft = verifiedDraft(1);
  placements[0](draft.result, allowed);
  placements[1](draft.result, allowed);
  assert.doesNotThrow(() => buildOrdinaryAnalysisServingArtifact({ authority: authority(),
    verified_draft: draft }));
});
