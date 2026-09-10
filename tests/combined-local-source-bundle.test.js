'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { buildBackgroundSection } = require('../lib/storylines/background-section-source');
const { contentId } = require('../lib/storylines/phase0-analysis');
const { createFilePhase1AStore } = require('../lib/storylines/phase1a-store');
const { createModelProvider } = require('../lib/storylines/phase1a-model-provider');
const { createOrdinaryAnalysisJob } = require('../lib/storylines/ordinary-analysis-job');
const { DEAL_JUMP_PROCESS_PROFILE } = require('../lib/storylines/phase2-deal-jump-profile');
const { candidateSourceAuditValuePointers, PHASE2_CONCEPT_FIT_SOURCE_AUDIT_PROFILE }
  = require('../lib/storylines/phase1c-candidate-source-audit');
const { PRIOR_SOURCE_PROCESS_OUTPUT_CONTRACT_DIGEST,
  PRIOR_SOURCE_PROCESS_OUTPUT_CONTRACT_VERSION }
  = require('../lib/storylines/codex-cli-model-provider');
const { PHASE2_CONCEPT_FIT_SOURCE_AUDIT_OUTPUT_CONTRACT_DIGEST,
  PHASE2_CONCEPT_FIT_SOURCE_AUDIT_OUTPUT_CONTRACT_VERSION }
  = require('../lib/storylines/phase1c-candidate-source-audit-format');
const { readLocalStorylineStatus, runLocalStorylineAnalysis }
  = require('../lib/storylines/local-analysis-runner');
const { prepareOrdinaryAnalysisResultPackage, reopenOrdinaryAnalysisResultPackage }
  = require('../lib/server/ordinary-analysis-result-package');
const { createSavedStorylineReadScopeReader }
  = require('../lib/server/storyline-read-scope');
const {
  createLocalSourceBundle,
  loadCombinedLocalSourceBundle,
  saveLocalSourceBundle
} = require('../lib/storylines/local-source-bundle');
const {
  OFFLINE_VERIFICATION_MODE,
  createReleasedSharedSourceCore
} = require('../lib/storylines/released-shared-source-core');
const { defaultHtml } = require('./helpers/background-section-structure-fixture');

const TRANSACTION_IDENTITY = Object.freeze({
  target_identity: '0000000001',
  transaction_anchor: {
    issuer_cik: '0000000001',
    accession_number: '0000000001-26-000001',
    document_role: 'MERGER_AGREEMENT'
  },
  announced_transaction_ordinal: 0
});

const SOURCES = Object.freeze([
  {
    sec_url: 'https://www.sec.gov/Archives/edgar/data/1/000000000126000001/prior.htm',
    source_role: 'MERGER_PROXY_DEFINITIVE',
    retrieved_at: '2026-09-05T12:00:00.000Z'
  },
  {
    sec_url: 'https://www.sec.gov/Archives/edgar/data/1/000000000126000002/current.htm',
    source_role: 'PROXY_SUPPLEMENT',
    retrieved_at: '2026-09-06T12:00:00.000Z'
  }
]);

function coreFor(source, rawBytes) {
  return createReleasedSharedSourceCore({
    verificationMode: OFFLINE_VERIFICATION_MODE,
    clock: () => new Date(source.retrieved_at),
    lookup: async () => [{ address: '23.62.25.91', family: 4 }],
    transport: async () => new Response(rawBytes, {
      status: 200,
      headers: { 'content-type': 'text/html', 'content-length': String(rawBytes.length) }
    })
  });
}

async function oneDocumentBundle(source, text) {
  const rawBytes = Buffer.from(defaultHtml().replace(
    'On 3 September, Café Alpha made an initial approach.', text), 'utf8');
  const core = coreFor(source, rawBytes);
  const transactionId = await core.registerTransaction(TRANSACTION_IDENTITY);
  const admissionSetId = await core.admitDealSources({
    transaction_id: transactionId,
    sources: [{ sec_url: source.sec_url, source_role: source.source_role }]
  });
  const admission = await core.getAdmissionSet(admissionSetId);
  const document = admission.documents[0];
  const canonicalBytes = await core.readCanonicalBytes(document.document_id);
  const section = buildBackgroundSection({ core, transactionId, admissionSetId,
    document, canonicalBytes, rawBytes });
  const packageDocument = [...core.store.documents.values()][0];
  const bundle = createLocalSourceBundle({ transactionId, admissionSetId, packageDocument,
    sourceUnits: section.source_units, orderedSection: section.ordered_section });
  return { bundle, document, section };
}

async function combinedAdmission(primary, prior) {
  const packages = [prior.bundle.package_document, primary.bundle.package_document];
  const byUrl = new Map(packages.map(document => [document.requested_url, document]));
  let activeDocument = null;
  const core = createReleasedSharedSourceCore({
    verificationMode: OFFLINE_VERIFICATION_MODE,
    lookup: async () => [{ address: '23.62.25.91', family: 4 }],
    clock: () => new Date(activeDocument.response_metadata.retrieved_at),
    transport: async url => {
      activeDocument = byUrl.get(url);
      if (!activeDocument) throw new Error('NETWORK_MUST_NOT_RUN');
      return new Response(Buffer.from(activeDocument.exact_response_bytes_base64, 'base64'), {
        status: activeDocument.response_metadata.status,
        headers: activeDocument.response_metadata.headers
      });
    }
  });
  const transactionId = await core.registerTransaction(TRANSACTION_IDENTITY);
  const admissionSetId = await core.admitDealSources({ transaction_id: transactionId,
    sources: packages.map(document => ({ sec_url: document.requested_url,
      source_role: document.sec_identity.source_role })) });
  return { core, transactionId, admissionSetId,
    admission: await core.getAdmissionSet(admissionSetId) };
}

function writeCombinedDescriptor(directory, body) {
  const descriptor = { combined_source_bundle_id:
    contentId('combined-local-source-bundle', body), ...body };
  fs.writeFileSync(path.join(directory, 'combined-source-bundle.json'),
    `${JSON.stringify(descriptor)}\n`, { mode: 0o600 });
  return descriptor;
}

function resignCombinedDescriptor(value) {
  const { combined_source_bundle_id: omitted, ...body } = value;
  return { combined_source_bundle_id: contentId('combined-local-source-bundle', body), ...body };
}

function loadedPriorProjection(priorSourceEvidence, unit) {
  const evidenceBody = { document_id: unit.document_id, source_unit_id: unit.source_unit_id,
    start_byte: unit.start_byte, end_byte: unit.end_byte, quotation: unit.text,
    quotation_sha256: unit.text_sha256, verification_state: 'EXACT_UNIQUE_MATCH' };
  return { version: priorSourceEvidence.version, sources: [{
    transaction_id: priorSourceEvidence.sources[0].transaction_id,
    admission_set_id: priorSourceEvidence.sources[0].admission_set_id,
    evidence: { evidence_span_id: contentId('evidence-span', evidenceBody), ...evidenceBody }
  }] };
}

function profileIdentity(profile) {
  return { profile_id: profile.profile_id, version: profile.version,
    contract_version: profile.process_contract_version || profile.contract_version,
    digest: contentId('ordinary-analysis-profile', profile).split(':')[1] };
}

function resealReceipt(receipt) {
  const { receipt_id: omitted, ...body } = receipt;
  return { receipt_id: contentId('ordinary-analysis-result-package-receipt', body), ...body };
}

test('combined local source reopens two unchanged bundles as one exact shared admission', async t => {
  const prior = await oneDocumentBundle(SOURCES[0],
    'On 1 September, Alpha and Buyer executed and delivered the Merger Agreement.');
  const primary = await oneDocumentBundle(SOURCES[1],
    'On 3 September, Party B made an unsolicited approach to Alpha.');
  const genuine = await combinedAdmission(primary, prior);
  const directory = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'combined-source-')));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  saveLocalSourceBundle({ directory, bundle: primary.bundle });
  const priorDirectory = path.join(directory, 'prior-source');
  saveLocalSourceBundle({ directory: priorDirectory, bundle: prior.bundle });
  const priorUnit = prior.bundle.source_units[0];
  const priorSourceEvidence = {
    version: 'storylines-phase1a-prior-source-context/1.0.0',
    sources: [{ transaction_id: genuine.transactionId,
      admission_set_id: genuine.admissionSetId,
      document_id: priorUnit.document_id,
      source_unit_id: priorUnit.source_unit_id,
      start_byte: priorUnit.start_byte,
      end_byte: priorUnit.end_byte,
      text_sha256: priorUnit.text_sha256 }]
  };
  const descriptor = writeCombinedDescriptor(directory, {
    schema: 'storylines-combined-local-source-bundle/1.0.0',
    transaction_identity: TRANSACTION_IDENTITY,
    transaction_id: genuine.transactionId,
    admission_set_id: genuine.admissionSetId,
    primary_source_bundle: {
      bundle_id: primary.bundle.bundle_id,
      relative_path: 'local-source-bundle.json'
    },
    prior_source_bundles: [{
      bundle_id: prior.bundle.bundle_id,
      relative_path: 'prior-source/local-source-bundle.json'
    }],
    prior_source_evidence: priorSourceEvidence
  });
  const before = {
    primary: fs.readFileSync(path.join(directory, 'local-source-bundle.json')),
    prior: fs.readFileSync(path.join(priorDirectory, 'local-source-bundle.json'))
  };

  const loaded = await loadCombinedLocalSourceBundle({ directory });
  const admission = await loaded.sourceCore.getAdmissionSet(genuine.admissionSetId);

  assert.equal(loaded.combinedSourceBundle.combined_source_bundle_id,
    descriptor.combined_source_bundle_id);
  assert.equal(loaded.bundle.bundle_id, primary.bundle.bundle_id);
  assert.deepEqual(loaded.priorSourceEvidence, priorSourceEvidence);
  assert.equal(admission.admission_set_id, genuine.admissionSetId);
  assert.deepEqual(admission.documents.map(document => document.document_id),
    genuine.admission.documents.map(document => document.document_id));
  assert.deepEqual(new Set(admission.source_units.map(unit => unit.source_unit_id)),
    new Set([priorUnit.source_unit_id, ...primary.bundle.source_units.map(unit => unit.source_unit_id)]));
  assert.deepEqual(fs.readFileSync(path.join(directory, 'local-source-bundle.json')), before.primary);
  assert.deepEqual(fs.readFileSync(path.join(priorDirectory, 'local-source-bundle.json')), before.prior);
});

test('local runner binds the combined admission and prior evidence while processing only the primary manifest', async t => {
  const prior = await oneDocumentBundle(SOURCES[0],
    'On 1 September, Alpha and Buyer executed and delivered the Merger Agreement.');
  const primary = await oneDocumentBundle(SOURCES[1],
    'On 3 September, Party B made an unsolicited approach to Alpha.');
  const genuine = await combinedAdmission(primary, prior);
  const directory = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'combined-runner-')));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  saveLocalSourceBundle({ directory, bundle: primary.bundle });
  saveLocalSourceBundle({ directory: path.join(directory, 'prior-source'), bundle: prior.bundle });
  const priorUnit = prior.bundle.source_units[0];
  const priorSourceEvidence = {
    version: 'storylines-phase1a-prior-source-context/1.0.0',
    sources: [{ transaction_id: genuine.transactionId,
      admission_set_id: genuine.admissionSetId,
      document_id: priorUnit.document_id,
      source_unit_id: priorUnit.source_unit_id,
      start_byte: priorUnit.start_byte,
      end_byte: priorUnit.end_byte,
      text_sha256: priorUnit.text_sha256 }]
  };
  const combined = writeCombinedDescriptor(directory, {
    schema: 'storylines-combined-local-source-bundle/1.0.0',
    transaction_identity: TRANSACTION_IDENTITY,
    transaction_id: genuine.transactionId,
    admission_set_id: genuine.admissionSetId,
    primary_source_bundle: { bundle_id: primary.bundle.bundle_id,
      relative_path: 'local-source-bundle.json' },
    prior_source_bundles: [{ bundle_id: prior.bundle.bundle_id,
      relative_path: 'prior-source/local-source-bundle.json' }],
    prior_source_evidence: priorSourceEvidence
  });
  const requests = [];
  const extractionProvider = createModelProvider({ provider: 'offline-test', model: 'fixture',
    parameters: { output_contract_version: PRIOR_SOURCE_PROCESS_OUTPUT_CONTRACT_VERSION,
      output_contract_digest: PRIOR_SOURCE_PROCESS_OUTPUT_CONTRACT_DIGEST },
    complete: async request => {
      requests.push(structuredClone(request));
      const evidence = request.section_context.prior_source_evidence.sources[0].evidence;
      const value = { approach_date: '2026-09-03', relative_time: null, target: 'Alpha',
        approaching_party: 'Party B', signed_up_buyer: 'Buyer',
        post_signing_basis: 'After Alpha and Buyer executed and delivered the Merger Agreement.',
        approach_description: 'Party B made an unsolicited approach to Alpha.', conditions: [],
        signed_agreement_reference: { kind: 'SOURCE_ANCHOR', concept_id: 'process.signing',
          document_id: evidence.document_id, source_unit_id: evidence.source_unit_id,
          evidence_span_id: evidence.evidence_span_id }, related_event_references: [] };
      return { candidates: [{ concept_id: 'process.deal_jump', value,
        quotation: request.source_unit.text,
        field_evidence: Object.fromEntries(Object.keys(value).map(field => [field,
          ['signed_up_buyer', 'post_signing_basis', 'signed_agreement_reference'].includes(field)
            ? { origin: 'PRIOR_CONTEXT', evidence_span_ids: [evidence.evidence_span_id] }
            : { origin: 'CURRENT_EVIDENCE', evidence_span_ids: [] }])) }],
        unresolved_references: [], proposed_coverage: { state: 'COMPLETE',
          concept_ids: ['process.deal_jump'] } };
    } });
  const auditProvider = createModelProvider({ provider: 'offline-test', model: 'audit-fixture',
    parameters: {
      output_contract_version: PHASE2_CONCEPT_FIT_SOURCE_AUDIT_OUTPUT_CONTRACT_VERSION,
      output_contract_digest: PHASE2_CONCEPT_FIT_SOURCE_AUDIT_OUTPUT_CONTRACT_DIGEST
    }, complete: async request => ({ audit_batch_id: request.audit_batch_id,
      target_process_profile_binding: request.target_process_profile_binding,
      findings: request.candidates.map(candidate => ({ candidate_id: candidate.candidate_id,
        field_support: candidateSourceAuditValuePointers(candidate.value).map(jsonPointer => ({
          json_pointer: jsonPointer, origin: 'CANDIDATE_QUOTATION', citations: [{
            source_unit_id: candidate.source_unit_id,
            quotation: candidate.evidence.quotation }] })),
        source_findings: [], concept_fit: { state: 'UNCERTAIN',
          reason: 'Synthetic persistence fixture. No legal conclusion is claimed.',
          citations: [{ source_unit_id: candidate.source_unit_id,
            quotation: candidate.evidence.quotation }] } })),
      audit_proposals: [] }) });
  const provider = { complete: request => request.purpose === 'candidate-source-audit'
    ? auditProvider.complete(request) : extractionProvider.complete(request) };

  let mismatchedCalls = 0;
  await assert.rejects(runLocalStorylineAnalysis({ directory,
    extractionProfile: DEAL_JUMP_PROCESS_PROFILE,
    sourceAuditProfile: PHASE2_CONCEPT_FIT_SOURCE_AUDIT_PROFILE,
    expectedCombinedSourceBundleId: `combined-local-source-bundle:${'0'.repeat(64)}`,
    provider: { async complete() { mismatchedCalls += 1; } } }),
  /LOCAL_RUN_SOURCE_BINDING_MISMATCH/);
  assert.equal(mismatchedCalls, 0);

  const result = await runLocalStorylineAnalysis({ directory,
    extractionProfile: DEAL_JUMP_PROCESS_PROFILE,
    sourceAuditProfile: PHASE2_CONCEPT_FIT_SOURCE_AUDIT_PROFILE,
    expectedCombinedSourceBundleId: combined.combined_source_bundle_id,
    provider });
  const store = createFilePhase1AStore({ directory: path.join(directory, 'analysis'),
    readOnly: true });
  const run = store.getRun(result.analysis_run_id);
  const snapshot = store.getSnapshot(result.analysis_snapshot_id);

  assert.equal(result.status, 'ready', JSON.stringify(result));
  assert.equal(requests.length, primary.bundle.ordered_section.source_unit_ids.length);
  assert.deepEqual(requests[0].section_context.prior_source_evidence,
    loadedPriorProjection(priorSourceEvidence, priorUnit));
  assert.equal(run.admission_set_id, genuine.admissionSetId);
  assert.deepEqual(run.prior_source_evidence, priorSourceEvidence);
  assert.equal(run.combined_source_bundle_id, combined.combined_source_bundle_id);
  assert.deepEqual(snapshot.documents.map(document => document.document_id),
    genuine.admission.documents.map(document => document.document_id));
  assert.deepEqual(snapshot.section_manifest.prior_source_evidence,
    requests[0].section_context.prior_source_evidence);
  assert.deepEqual(snapshot.prior_source_evidence_scope.source_unit_ids,
    [priorUnit.source_unit_id]);
  assert.ok(snapshot.source_units.some(unit => unit.source_unit_id === priorUnit.source_unit_id));
  assert.deepEqual(run.completed_source_unit_ids, primary.bundle.ordered_section.source_unit_ids);
  assert.equal(result.total_source_units, primary.bundle.ordered_section.source_unit_ids.length);
  const status = readLocalStorylineStatus({ directory });
  assert.equal(status.combined_source_bundle_id, combined.combined_source_bundle_id);
  assert.equal(status.runs[0].analysis_run_id, result.analysis_run_id);

  const binding = { host_id: 'test-host', source_bundle_id: primary.bundle.bundle_id,
    combined_source_bundle_id: combined.combined_source_bundle_id,
    extraction_profile_identity: profileIdentity(DEAL_JUMP_PROCESS_PROFILE),
    source_audit_profile_identity: profileIdentity(PHASE2_CONCEPT_FIT_SOURCE_AUDIT_PROFILE),
    runner_version: 'storylines-local-analysis-runner/1.0.0',
    provider_settings_digest: 'd'.repeat(64), assessment_partition: 'DEVELOPMENT' };
  const queued = createOrdinaryAnalysisJob({ request: { selection_key: 'combined-persistence',
    request_nonce: '11111111-1111-4111-8111-111111111111' },
  catalogue: { resolve: () => binding }, clock: () => '2026-09-06T10:00:00.000Z' });
  const job = { ...structuredClone(queued), status: 'READY', version: 3,
    updated_at: '2026-09-06T10:05:00.000Z', outcome: {
      analysis_run_id: result.analysis_run_id,
      analysis_snapshot_id: result.analysis_snapshot_id,
      candidate_source_audit_id: result.source_audit.candidate_source_audit_id,
      completed_source_units: result.completed_source_units,
      total_source_units: result.total_source_units } };
  const outputDirectory = `${directory}-package`;
  const movedDirectory = `${directory}-moved-package`;
  t.after(() => fs.rmSync(outputDirectory, { recursive: true, force: true }));
  t.after(() => fs.rmSync(movedDirectory, { recursive: true, force: true }));
  const callsBeforePackage = extractionProvider.callCount + auditProvider.callCount;
  const originalFetch = global.fetch;
  global.fetch = async () => { throw new Error('NETWORK_MUST_NOT_RUN'); };
  try {
    const receipt = await prepareOrdinaryAnalysisResultPackage({ job,
      sourceDirectory: directory, outputDirectory,
      extractionProfile: DEAL_JUMP_PROCESS_PROFILE,
      sourceAuditProfile: PHASE2_CONCEPT_FIT_SOURCE_AUDIT_PROFILE });
    assert.equal(receipt.schema, 'storylines-ordinary-analysis-result-package/1.1.0');
    assert.deepEqual(receipt.files.map(row => row.relative_path), [
      'local-source-bundle.json', 'combined-source-bundle.json',
      'prior-source/local-source-bundle.json', 'analysis/phase1a-analysis.json',
      'analysis/candidate-source-audit.json'
    ]);
    fs.renameSync(outputDirectory, movedDirectory);
    const reopened = await reopenOrdinaryAnalysisResultPackage({ job,
      directory: movedDirectory, receipt, extractionProfile: DEAL_JUMP_PROCESS_PROFILE,
      sourceAuditProfile: PHASE2_CONCEPT_FIT_SOURCE_AUDIT_PROFILE });
    assert.equal(reopened.combined_source_bundle_id, combined.combined_source_bundle_id);
    const sourceReader = createSavedStorylineReadScopeReader({ directory: movedDirectory,
      reviewStore: { readByStorylineReleaseId: async () => null } });
    const priorEvidence = requests[0].section_context.prior_source_evidence.sources[0].evidence;
    const reopenedPriorEvidence = await sourceReader.readEvidence({
      analysis_run_id: result.analysis_run_id }, priorEvidence.evidence_span_id);
    assert.deepEqual(Object.fromEntries(['evidence_span_id', 'document_id', 'source_unit_id',
      'start_byte', 'end_byte', 'quotation'].map(field =>
      [field, reopenedPriorEvidence[field]])),
    Object.fromEntries(['evidence_span_id', 'document_id', 'source_unit_id', 'start_byte',
      'end_byte', 'quotation'].map(field => [field, priorEvidence[field]])));
    assert.equal(reopenedPriorEvidence.context_text, priorEvidence.quotation);

    const priorFile = path.join(movedDirectory, 'prior-source/local-source-bundle.json');
    const retained = path.join(movedDirectory, 'prior-source/retained.json');
    fs.renameSync(priorFile, retained);
    await assert.rejects(reopenOrdinaryAnalysisResultPackage({ job, directory: movedDirectory,
      receipt, extractionProfile: DEAL_JUMP_PROCESS_PROFILE,
      sourceAuditProfile: PHASE2_CONCEPT_FIT_SOURCE_AUDIT_PROFILE }),
    /RESULT_PACKAGE_FILE_INVENTORY_INVALID/);
    fs.renameSync(retained, priorFile);
    fs.mkdirSync(path.join(movedDirectory, 'extra'), { mode: 0o700 });
    await assert.rejects(reopenOrdinaryAnalysisResultPackage({ job, directory: movedDirectory,
      receipt, extractionProfile: DEAL_JUMP_PROCESS_PROFILE,
      sourceAuditProfile: PHASE2_CONCEPT_FIT_SOURCE_AUDIT_PROFILE }),
    /RESULT_PACKAGE_FILE_INVENTORY_INVALID/);
    fs.rmdirSync(path.join(movedDirectory, 'extra'));
    const reordered = structuredClone(receipt);
    [reordered.files[1], reordered.files[2]] = [reordered.files[2], reordered.files[1]];
    await assert.rejects(reopenOrdinaryAnalysisResultPackage({ job, directory: movedDirectory,
      receipt: resealReceipt(reordered), extractionProfile: DEAL_JUMP_PROCESS_PROFILE,
      sourceAuditProfile: PHASE2_CONCEPT_FIT_SOURCE_AUDIT_PROFILE }),
    /RESULT_PACKAGE_RECEIPT_INVALID/);
    const substituted = structuredClone(receipt);
    substituted.files[2].relative_path = 'other/local-source-bundle.json';
    await assert.rejects(reopenOrdinaryAnalysisResultPackage({ job, directory: movedDirectory,
      receipt: resealReceipt(substituted), extractionProfile: DEAL_JUMP_PROCESS_PROFILE,
      sourceAuditProfile: PHASE2_CONCEPT_FIT_SOURCE_AUDIT_PROFILE }),
    /RESULT_PACKAGE_FILE_INVENTORY_INVALID/);
  } finally {
    global.fetch = originalFetch;
  }
  assert.equal(extractionProvider.callCount + auditProvider.callCount, callsBeforePackage);
});

test('combined source descriptor rejects changed identity, evidence, admission and paths', async t => {
  const prior = await oneDocumentBundle(SOURCES[0],
    'On 1 September, Alpha and Buyer executed and delivered the Merger Agreement.');
  const primary = await oneDocumentBundle(SOURCES[1],
    'On 3 September, Party B made an unsolicited approach to Alpha.');
  const genuine = await combinedAdmission(primary, prior);
  const directory = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'combined-tamper-')));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  saveLocalSourceBundle({ directory, bundle: primary.bundle });
  saveLocalSourceBundle({ directory: path.join(directory, 'prior-source'), bundle: prior.bundle });
  const priorUnit = prior.bundle.source_units[0];
  const original = writeCombinedDescriptor(directory, {
    schema: 'storylines-combined-local-source-bundle/1.0.0',
    transaction_identity: TRANSACTION_IDENTITY,
    transaction_id: genuine.transactionId,
    admission_set_id: genuine.admissionSetId,
    primary_source_bundle: { bundle_id: primary.bundle.bundle_id,
      relative_path: 'local-source-bundle.json' },
    prior_source_bundles: [{ bundle_id: prior.bundle.bundle_id,
      relative_path: 'prior-source/local-source-bundle.json' }],
    prior_source_evidence: { version: 'storylines-phase1a-prior-source-context/1.0.0',
      sources: [{ transaction_id: genuine.transactionId,
        admission_set_id: genuine.admissionSetId, document_id: priorUnit.document_id,
        source_unit_id: priorUnit.source_unit_id, start_byte: priorUnit.start_byte,
        end_byte: priorUnit.end_byte, text_sha256: priorUnit.text_sha256 }] }
  });
  const file = path.join(directory, 'combined-source-bundle.json');
  const write = value => fs.writeFileSync(file, `${JSON.stringify(value)}\n`, { mode: 0o600 });

  write({ ...original, admission_set_id: '0'.repeat(64) });
  await assert.rejects(loadCombinedLocalSourceBundle({ directory }),
    /COMBINED_SOURCE_BUNDLE_IDENTITY_INVALID/);

  const wrongEvidence = structuredClone(original);
  wrongEvidence.prior_source_evidence.sources[0].start_byte += 1;
  write(resignCombinedDescriptor(wrongEvidence));
  await assert.rejects(loadCombinedLocalSourceBundle({ directory }),
    /COMBINED_SOURCE_PRIOR_EVIDENCE_MISMATCH/);

  const wrongAdmission = structuredClone(original);
  wrongAdmission.admission_set_id = '0'.repeat(64);
  wrongAdmission.prior_source_evidence.sources[0].admission_set_id = '0'.repeat(64);
  write(resignCombinedDescriptor(wrongAdmission));
  await assert.rejects(loadCombinedLocalSourceBundle({ directory }),
    /COMBINED_SOURCE_ADMISSION_ID_MISMATCH/);

  const traversal = structuredClone(original);
  traversal.prior_source_bundles[0].relative_path = '../prior-source/local-source-bundle.json';
  write(resignCombinedDescriptor(traversal));
  await assert.rejects(loadCombinedLocalSourceBundle({ directory }),
    /COMBINED_SOURCE_BUNDLE_BINDING_INVALID/);

  fs.symlinkSync(path.join(directory, 'prior-source'), path.join(directory, 'linked-prior'));
  const symlink = structuredClone(original);
  symlink.prior_source_bundles[0].relative_path = 'linked-prior/local-source-bundle.json';
  write(resignCombinedDescriptor(symlink));
  await assert.rejects(loadCombinedLocalSourceBundle({ directory }),
    /COMBINED_SOURCE_BUNDLE_PATH_INVALID/);
});
