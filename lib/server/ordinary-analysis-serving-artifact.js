'use strict';

const crypto = require('node:crypto');
const { isDeepStrictEqual } = require('node:util');

const { decodeOrdinaryAnalysisDraftPage }
  = require('../client/ordinary-analysis-draft-pages');
const { contentId } = require('../storylines/phase0-analysis');
const { planOrdinaryAnalysisDraftPages }
  = require('./ordinary-analysis-draft-pages');
const { MAX_FILE_BYTES, MAX_PACKAGE_BYTES }
  = require('./ordinary-analysis-result-limits');
const { projectScopedTrustResult } = require('./scoped-trust-report');

const AUTHORITY_SCHEMA = 'storylines-ordinary-analysis-serving-authority/1.0.0';
const MANIFEST_SCHEMA = 'storylines-ordinary-analysis-serving-manifest/1.0.0';
const EVIDENCE_SCHEMA = 'storylines-scoped-evidence/1.0.0';
const DERIVATION_VERSION = 'storylines-ordinary-analysis-serving-derivation/1.0.0';
const DERIVATION_CONTRACT = Object.freeze({
  authority_schema: AUTHORITY_SCHEMA,
  manifest_schema: MANIFEST_SCHEMA,
  evidence_schema: EVIDENCE_SCHEMA,
  draft_page_schema: 'storylines-ordinary-analysis-draft-page/1.0.0',
  trust_schema: 'storylines-scoped-trust-report/1.0.0'
});
const FILES = Object.freeze([
  'local-source-bundle.json',
  'analysis/phase1a-analysis.json',
  'analysis/candidate-source-audit.json'
]);
const HEX = /^[a-f0-9]{64}$/;
const JOB_ID = /^ordinary-analysis-job:[a-f0-9]{64}$/;
const RUN_ID = /^analysis-run:[a-f0-9]{64}$/;
const SNAPSHOT_ID = /^analysis-snapshot:[a-f0-9]{64}$/;
const AUDIT_ID = /^candidate-source-audit:[a-f0-9]{64}$/;
const SOURCE_ID = /^local-source-bundle:[a-f0-9]{64}$/;
const MANIFEST_ID = /^ordinary-analysis-serving-manifest:[a-f0-9]{64}$/;
const PAGE_OBJECT_ID = /^ordinary-analysis-serving-draft-page:[a-f0-9]{64}$/;
const TRUST_OBJECT_ID = /^ordinary-analysis-serving-trust:[a-f0-9]{64}$/;
const PAGE_SET_ID = /^ordinary-analysis-draft-page-set:[a-f0-9]{64}$/;
const CURSOR = /^ordinary-analysis-draft-page-cursor:[a-f0-9]{64}$/;
const EVIDENCE_ID = /^evidence-span:[a-f0-9]{64}$/;
const SAFE = /^[a-z0-9][a-z0-9._/-]{0,127}$/i;
const MAX_MANIFEST_BYTES = 512 * 1024;
const MAX_CHILD_BYTES = 250001;
const PRIVATE_KEYS = new Set(['binding', 'directory', 'model_runs', 'prompt', 'raw_response',
  'receipt', 'request', 'response', 'reviewer_id', 'stderr', 'stdout', 'verified_artifact']);

function fail(code) { throw new Error(`ORDINARY_ANALYSIS_SERVING_ARTIFACT_${code}`); }
function clone(value) { return value == null ? value : JSON.parse(JSON.stringify(value)); }
function sha256(bytes) { return crypto.createHash('sha256').update(bytes).digest('hex'); }
const DERIVATION_DIGEST = sha256(Buffer.from(JSON.stringify(DERIVATION_CONTRACT)));
function dataPropertiesOnly(value) {
  if (!value || typeof value !== 'object') return true;
  const prototype = Object.getPrototypeOf(value);
  if (Array.isArray(value) ? prototype !== Array.prototype
    : prototype !== Object.prototype && prototype !== null) return false;
  const keys = Reflect.ownKeys(value);
  if (keys.some(key => typeof key !== 'string')) return false;
  if (Array.isArray(value)) {
    const expected = [...value.keys()].map(String).concat('length');
    if (keys.length !== expected.length || keys.some(key => !expected.includes(key))) return false;
  }
  for (const key of keys) {
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (!descriptor || !Object.hasOwn(descriptor, 'value')) return false;
    if (Array.isArray(value) && key === 'length') continue;
    if (!descriptor.enumerable || !dataPropertiesOnly(descriptor.value)) return false;
  }
  return true;
}
function exactKeys(value, keys) {
  return value && typeof value === 'object' && !Array.isArray(value)
    && dataPropertiesOnly(value)
    && Reflect.ownKeys(value).sort().join('\0') === [...keys].sort().join('\0');
}
function serialise(value) { return Buffer.from(`${JSON.stringify(value)}\n`, 'utf8'); }
function deepFreeze(value) {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.values(value).forEach(deepFreeze);
    Object.freeze(value);
  }
  return value;
}
function containsPrivate(value) {
  if (Array.isArray(value)) return value.some(containsPrivate);
  if (!value || typeof value !== 'object') return false;
  return Object.entries(value).some(([key, child]) => PRIVATE_KEYS.has(key) || containsPrivate(child));
}

function assertProfileIdentity(value) {
  return exactKeys(value, ['profile_id', 'version', 'contract_version', 'digest'])
    && SAFE.test(value.profile_id || '') && SAFE.test(value.version || '')
    && SAFE.test(value.contract_version || '') && HEX.test(value.digest || '');
}

function assertAuthority(value) {
  const authorityKeys = ['schema', 'ordinary_analysis_job_id', 'job_version', 'request_binding',
    'ready_outcome', 'derivation_version', 'derivation_digest', 'package_files'];
  const bindingKeys = ['host_id', 'source_bundle_id', 'extraction_profile_identity',
    'source_audit_profile_identity', 'runner_version', 'provider_settings_digest'];
  if (!dataPropertiesOnly(value)) fail('AUTHORITY_INVALID');
  const binding = value?.request_binding;
  const designated = exactKeys(binding, [...bindingKeys, 'assessment_partition']);
  const outcome = value?.ready_outcome;
  if (!exactKeys(value, authorityKeys) || value.schema !== AUTHORITY_SCHEMA
    || !JOB_ID.test(value.ordinary_analysis_job_id || '')
    || !Number.isSafeInteger(value.job_version) || value.job_version < 1
    || (!exactKeys(binding, bindingKeys) && !designated)
    || !SAFE.test(binding.host_id || '') || !SOURCE_ID.test(binding.source_bundle_id || '')
    || !assertProfileIdentity(binding.extraction_profile_identity)
    || !assertProfileIdentity(binding.source_audit_profile_identity)
    || !SAFE.test(binding.runner_version || '') || !HEX.test(binding.provider_settings_digest || '')
    || (designated && !['DEVELOPMENT', 'EVALUATION'].includes(binding.assessment_partition))
    || !exactKeys(outcome, ['analysis_run_id', 'analysis_snapshot_id',
      'candidate_source_audit_id', 'completed_source_units', 'total_source_units'])
    || !RUN_ID.test(outcome.analysis_run_id || '')
    || !SNAPSHOT_ID.test(outcome.analysis_snapshot_id || '')
    || !AUDIT_ID.test(outcome.candidate_source_audit_id || '')
    || !Number.isSafeInteger(outcome.completed_source_units)
    || outcome.completed_source_units < 1
    || outcome.completed_source_units !== outcome.total_source_units
    || value.derivation_version !== DERIVATION_VERSION
    || value.derivation_digest !== DERIVATION_DIGEST
    || !Array.isArray(value.package_files) || value.package_files.length !== FILES.length
    || value.package_files.some((row, index) => !exactKeys(row,
      ['relative_path', 'byte_length', 'sha256']) || row.relative_path !== FILES[index]
      || !Number.isSafeInteger(row.byte_length) || row.byte_length < 1
      || row.byte_length > MAX_FILE_BYTES || !HEX.test(row.sha256 || ''))
    || value.package_files.reduce((total, row) => total + row.byte_length, 0)
      > MAX_PACKAGE_BYTES) fail('AUTHORITY_INVALID');
  return clone(value);
}

function publicDraft(verified, authority) {
  const outcome = authority.ready_outcome;
  if (!exactKeys(verified, ['state', 'ordinary_analysis_job_id', 'analysis_run_id',
    'analysis_snapshot_id', 'result']) || verified.state !== 'READY'
    || verified.ordinary_analysis_job_id !== authority.ordinary_analysis_job_id
    || verified.analysis_run_id !== outcome.analysis_run_id
    || verified.analysis_snapshot_id !== outcome.analysis_snapshot_id
    || verified.result?.schema !== 'storylines-read-scope/1.0.0'
    || verified.result?.scope_kind !== 'ANALYSIS_RUN'
    || verified.result?.analysis_snapshot_id !== outcome.analysis_snapshot_id
    || verified.result?.read_scope?.analysis_run_id !== outcome.analysis_run_id
    || containsPrivate(verified.result)) fail('DRAFT_MISMATCH');
  return { status: 'ready', ordinary_analysis_job_id: verified.ordinary_analysis_job_id,
    analysis_run_id: verified.analysis_run_id, analysis_snapshot_id: verified.analysis_snapshot_id,
    result: clone(verified.result) };
}

function objectRow(kind, value) {
  const bytes = serialise(value);
  return { object_id: contentId(`ordinary-analysis-serving-${kind}`, value), kind,
    byte_length: bytes.length, sha256: sha256(bytes), bytes };
}

function publicObject(row) {
  const bytes = Buffer.from(row.bytes);
  return Object.freeze({ object_id: row.object_id, kind: row.kind,
    byte_length: row.byte_length, sha256: row.sha256,
    readBytes: () => Buffer.from(bytes) });
}

function addEvidenceIds(value, allowed, observed) {
  if (!value || typeof value !== 'object') return;
  if (Object.hasOwn(value, 'evidence_span_id')) {
    if (!EVIDENCE_ID.test(value.evidence_span_id || '')
      || !allowed.has(value.evidence_span_id)) fail('EVIDENCE_SCOPE_INVALID');
    observed.add(value.evidence_span_id);
  }
  if (Object.hasOwn(value, 'evidence_span_ids')) {
    if (!Array.isArray(value.evidence_span_ids)) fail('EVIDENCE_SCOPE_INVALID');
    for (const id of value.evidence_span_ids) {
      if (!EVIDENCE_ID.test(id || '') || !allowed.has(id)) fail('EVIDENCE_SCOPE_INVALID');
      observed.add(id);
    }
  }
  for (const child of Object.values(value)) addEvidenceIds(child, allowed, observed);
}

function assertEvidenceClosure(result, evidenceIds) {
  const allowed = new Set(evidenceIds);
  for (const proposal of result.proposals || []) {
    if (!Array.isArray(proposal.revisions)) fail('EVIDENCE_SCOPE_INVALID');
  }
  addEvidenceIds(result, allowed, new Set());
}

function descriptor(row, page) {
  return {
    start_ordinal: page.result.start_ordinal,
    proposal_count: page.result.proposals.length,
    cursor: page.result.cursor,
    next_cursor: page.result.next_cursor,
    object_id: row.object_id,
    byte_length: row.byte_length,
    sha256: row.sha256
  };
}

function buildOrdinaryAnalysisServingArtifact({ authority, verified_draft: verifiedDraft } = {}) {
  const selectedAuthority = assertAuthority(authority);
  if (!dataPropertiesOnly(verifiedDraft)) fail('DRAFT_INVALID');
  if (verifiedDraft?.result?.trust?.human_review_scope != null) fail('TRUST_INVALID');
  const draft = publicDraft(clone(verifiedDraft), selectedAuthority);
  const evidenceIds = clone(verifiedDraft.result.evidence_span_ids || []);
  if (!Array.isArray(evidenceIds) || evidenceIds.some(id => !EVIDENCE_ID.test(id || ''))
    || new Set(evidenceIds).size !== evidenceIds.length
    || JSON.stringify(evidenceIds) !== JSON.stringify([...evidenceIds].sort())) {
    fail('EVIDENCE_SCOPE_INVALID');
  }
  assertEvidenceClosure(verifiedDraft.result, evidenceIds);
  const planned = planOrdinaryAnalysisDraftPages(draft);
  const pageObjects = planned.pages.map(page => {
    try { decodeOrdinaryAnalysisDraftPage(200, page, selectedAuthority.ordinary_analysis_job_id); }
    catch { fail('DRAFT_INVALID'); }
    return objectRow('draft-page', page);
  });
  let trust;
  try { trust = projectScopedTrustResult(verifiedDraft,
    { job_id: selectedAuthority.ordinary_analysis_job_id }); }
  catch { fail('TRUST_INVALID'); }
  const trustObject = objectRow('trust', trust);
  if (pageObjects.some(row => row.byte_length > MAX_CHILD_BYTES)
    || trustObject.byte_length > MAX_CHILD_BYTES) fail('OBJECT_INVALID');
  const body = {
    schema: MANIFEST_SCHEMA,
    authority: selectedAuthority,
    draft_page_set: {
      page_set_id: planned.page_set_id,
      total_proposals: draft.result.proposals.length,
      pages: planned.pages.map((page, index) => descriptor(pageObjects[index], page))
    },
    trust: { object_id: trustObject.object_id, byte_length: trustObject.byte_length,
      sha256: trustObject.sha256 },
    evidence: { projection_schema: EVIDENCE_SCHEMA,
      allowed_evidence_span_ids: evidenceIds, objects: [] }
  };
  const manifest = { serving_manifest_id: contentId('ordinary-analysis-serving-manifest', body),
    ...body };
  const manifestObject = { ...objectRow('manifest', manifest),
    object_id: manifest.serving_manifest_id };
  if (manifestObject.byte_length > MAX_MANIFEST_BYTES) fail('MANIFEST_INVALID');
  const objects = [manifestObject, ...pageObjects, trustObject].map(publicObject);
  const manifestDescriptor = deepFreeze({ serving_manifest_id: manifest.serving_manifest_id,
    byte_length: manifestObject.byte_length, sha256: manifestObject.sha256 });
  return Object.freeze({ serving_manifest_id: manifest.serving_manifest_id,
    manifest_descriptor: manifestDescriptor, manifest: deepFreeze(clone(manifest)),
    objects: Object.freeze(objects) });
}

function parseBytes(bytes, maximum, code) {
  if (!Buffer.isBuffer(bytes) || bytes.length < 1 || bytes.length > maximum) fail(code);
  let value;
  try { value = JSON.parse(bytes.toString('utf8')); } catch { fail(code); }
  if (!serialise(value).equals(bytes)) fail(code);
  return value;
}

function validDescriptor(row, pageObjectPattern) {
  return exactKeys(row, ['start_ordinal', 'proposal_count', 'cursor', 'next_cursor', 'object_id',
    'byte_length', 'sha256'])
    && Number.isSafeInteger(row.start_ordinal) && row.start_ordinal >= 0
    && Number.isSafeInteger(row.proposal_count) && row.proposal_count >= 0
    && (row.cursor === null || CURSOR.test(row.cursor || ''))
    && (row.next_cursor === null || CURSOR.test(row.next_cursor || ''))
    && pageObjectPattern.test(row.object_id || '')
    && Number.isSafeInteger(row.byte_length) && row.byte_length > 0
    && row.byte_length <= MAX_CHILD_BYTES && HEX.test(row.sha256 || '');
}

function assertManifestDescriptor(value) {
  if (!exactKeys(value, ['serving_manifest_id', 'byte_length', 'sha256'])
    || !MANIFEST_ID.test(value.serving_manifest_id || '')
    || !Number.isSafeInteger(value.byte_length) || value.byte_length < 1
    || value.byte_length > MAX_MANIFEST_BYTES || !HEX.test(value.sha256 || '')) {
    fail('INPUT_INVALID');
  }
  return deepFreeze(clone(value));
}

function assertManifest(value, expectedAuthority, expectedId) {
  if (!exactKeys(value, ['serving_manifest_id', 'schema', 'authority', 'draft_page_set',
    'trust', 'evidence'])) fail('MANIFEST_INVALID');
  const body = clone(value); delete body.serving_manifest_id;
  const pages = value?.draft_page_set?.pages;
  const trust = value?.trust;
  const evidence = value?.evidence;
  if (value.schema !== MANIFEST_SCHEMA
    || value.serving_manifest_id !== expectedId
    || value.serving_manifest_id !== contentId('ordinary-analysis-serving-manifest', body)
    || !isDeepStrictEqual(value.authority, expectedAuthority)
    || !exactKeys(value.draft_page_set, ['page_set_id', 'total_proposals', 'pages'])
    || !PAGE_SET_ID.test(value.draft_page_set.page_set_id || '')
    || !Number.isSafeInteger(value.draft_page_set.total_proposals)
    || value.draft_page_set.total_proposals < 0
    || !Array.isArray(pages) || pages.length < 1
    || pages.some(row => !validDescriptor(row, PAGE_OBJECT_ID))
    || pages[0].start_ordinal !== 0 || pages[0].cursor !== null
    || (value.draft_page_set.total_proposals > 0
      && pages.some(row => row.proposal_count < 1))
    || (value.draft_page_set.total_proposals === 0
      && (pages.length !== 1 || pages[0].proposal_count !== 0))
    || pages.at(-1).next_cursor !== null
    || pages.some((row, index) => index > 0
      && (row.start_ordinal !== pages[index - 1].start_ordinal
        + pages[index - 1].proposal_count
        || row.cursor === null || row.cursor !== pages[index - 1].next_cursor))
    || pages.at(-1).start_ordinal + pages.at(-1).proposal_count
      !== value.draft_page_set.total_proposals
    || new Set(pages.map(row => row.cursor)).size !== pages.length
    || new Set(pages.map(row => row.object_id)).size !== pages.length
    || !exactKeys(trust, ['object_id', 'byte_length', 'sha256'])
    || !TRUST_OBJECT_ID.test(trust.object_id || '')
    || !Number.isSafeInteger(trust.byte_length) || trust.byte_length < 1
    || trust.byte_length > MAX_CHILD_BYTES || !HEX.test(trust.sha256 || '')
    || !exactKeys(evidence, ['projection_schema', 'allowed_evidence_span_ids', 'objects'])
    || evidence.projection_schema !== EVIDENCE_SCHEMA
    || !Array.isArray(evidence.allowed_evidence_span_ids)
    || evidence.allowed_evidence_span_ids.some(id => !EVIDENCE_ID.test(id || ''))
    || new Set(evidence.allowed_evidence_span_ids).size !== evidence.allowed_evidence_span_ids.length
    || JSON.stringify(evidence.allowed_evidence_span_ids)
      !== JSON.stringify([...evidence.allowed_evidence_span_ids].sort())
    || !Array.isArray(evidence.objects) || evidence.objects.length !== 0) fail('MANIFEST_INVALID');
  return value;
}

function assertChild(bytes, row, kind) {
  if (bytes === null) fail('OBJECT_MISSING');
  if (!Buffer.isBuffer(bytes) || bytes.length !== row.byte_length
    || sha256(bytes) !== row.sha256) fail('OBJECT_INVALID');
  const value = parseBytes(bytes, MAX_CHILD_BYTES, 'OBJECT_INVALID');
  if (contentId(`ordinary-analysis-serving-${kind}`, value) !== row.object_id) {
    fail('OBJECT_INVALID');
  }
  return value;
}

function assertTrust(value, authority) {
  const outcome = authority.ready_outcome;
  if (!exactKeys(value, ['schema', 'read_scope', 'scope_kind', 'transaction_id',
    'analysis_snapshot_id', 'status', 'release', 'execution_coverage', 'recorded_exclusions',
    'provenance', 'trust']) || value.schema !== 'storylines-scoped-trust-report/1.0.0'
    || !exactKeys(value.read_scope, ['analysis_run_id'])
    || value.read_scope.analysis_run_id !== outcome.analysis_run_id
    || value.scope_kind !== 'ANALYSIS_RUN'
    || value.analysis_snapshot_id !== outcome.analysis_snapshot_id
    || value.status !== 'ready' || value.release !== null
    || !exactKeys(value.recorded_exclusions,
      ['trust_excluded_items', 'extraction_exclusions'])
    || !Array.isArray(value.recorded_exclusions.trust_excluded_items)
    || !Array.isArray(value.recorded_exclusions.extraction_exclusions)
    || !exactKeys(value.provenance,
      ['machine_draft', 'reviewed_release', 'human_review_scope'])
    || value.provenance.machine_draft !== true || value.provenance.reviewed_release !== false
    || value.provenance.human_review_scope !== null
    || !value.execution_coverage || typeof value.execution_coverage !== 'object'
    || Array.isArray(value.execution_coverage)
    || !value.trust || typeof value.trust !== 'object' || Array.isArray(value.trust)
    || containsPrivate(value)) fail('OBJECT_INVALID');
  let projected;
  try {
    projected = projectScopedTrustResult({
      state: 'READY', ordinary_analysis_job_id: authority.ordinary_analysis_job_id,
      analysis_run_id: outcome.analysis_run_id,
      analysis_snapshot_id: outcome.analysis_snapshot_id,
      result: {
        schema: 'storylines-read-scope/1.0.0', read_scope: clone(value.read_scope),
        scope_kind: value.scope_kind, transaction_id: value.transaction_id,
        analysis_snapshot_id: value.analysis_snapshot_id, status: value.status,
        release: value.release, facts: [], proposals: [],
        execution_coverage: clone(value.execution_coverage), trust: clone(value.trust),
        candidate_exclusions: clone(value.recorded_exclusions.extraction_exclusions),
        evidence_span_ids: []
      }
    }, { job_id: authority.ordinary_analysis_job_id });
  } catch { fail('OBJECT_INVALID'); }
  if (!isDeepStrictEqual(projected, value)) fail('OBJECT_INVALID');
  return value;
}

function createOrdinaryAnalysisServingArtifactReader({ expected_manifest: expectedManifest,
  expected_authority: expectedAuthority, read_object: readObject } = {}) {
  if (typeof readObject !== 'function') fail('INPUT_INVALID');
  const expected = assertManifestDescriptor(expectedManifest);
  const expectedId = expected.serving_manifest_id;
  const authority = assertAuthority(expectedAuthority);
  return Object.freeze({ async open() {
    const bytes = await readObject(expected);
    if (bytes === null) fail('MANIFEST_MISSING');
    if (!Buffer.isBuffer(bytes) || bytes.length !== expected.byte_length
      || sha256(bytes) !== expected.sha256) fail('MANIFEST_INVALID');
    const manifest = parseBytes(bytes, MAX_MANIFEST_BYTES, 'MANIFEST_INVALID');
    if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest)) {
      fail('MANIFEST_INVALID');
    }
    if (!isDeepStrictEqual(manifest.authority, authority)) fail('AUTHORITY_MISMATCH');
    assertManifest(manifest, authority, expectedId);
    return Object.freeze({ manifest: deepFreeze(clone(manifest)),
      async readDraftPage({ cursor = null } = {}) {
        if (cursor !== null && !CURSOR.test(cursor || '')) fail('INPUT_INVALID');
        const matches = manifest.draft_page_set.pages.filter(row => row.cursor === cursor);
        if (matches.length !== 1) fail('OBJECT_MISSING');
        const row = matches[0];
        const page = assertChild(await readObject(deepFreeze(clone(row))), row, 'draft-page');
        try { decodeOrdinaryAnalysisDraftPage(200, page, authority.ordinary_analysis_job_id); }
        catch { fail('OBJECT_INVALID'); }
        if (page.result.page_set_id !== manifest.draft_page_set.page_set_id
          || page.result.total_proposals !== manifest.draft_page_set.total_proposals
          || page.result.start_ordinal !== row.start_ordinal || page.result.cursor !== row.cursor
          || page.result.proposals.length !== row.proposal_count
          || page.result.next_cursor !== row.next_cursor
          || page.analysis_run_id !== authority.ready_outcome.analysis_run_id
          || page.analysis_snapshot_id !== authority.ready_outcome.analysis_snapshot_id) {
          fail('OBJECT_INVALID');
        }
        return clone(page);
      },
      async readTrust() {
        const row = manifest.trust;
        return clone(assertTrust(assertChild(await readObject(deepFreeze(clone(row))), row, 'trust'), authority));
      } });
  } });
}

module.exports = { AUTHORITY_SCHEMA, MANIFEST_SCHEMA, DERIVATION_VERSION, DERIVATION_DIGEST,
  buildOrdinaryAnalysisServingArtifact, createOrdinaryAnalysisServingArtifactReader };
