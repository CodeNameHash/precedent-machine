'use strict';

const crypto = require('node:crypto');
const path = require('node:path');
const { isDeepStrictEqual } = require('node:util');

const { decodeOrdinaryAnalysisDraftPage }
  = require('../client/ordinary-analysis-draft-pages');
const { projectOrdinaryChronologicalAccount }
  = require('../client/ordinary-chronological-account');
const { contentId } = require('../storylines/phase0-analysis');
const { planOrdinaryAnalysisDraftPages }
  = require('./ordinary-analysis-draft-pages');
const { MAX_FILE_BYTES, MAX_PACKAGE_BYTES }
  = require('./ordinary-analysis-result-limits');
const { projectScopedTrustResult } = require('./scoped-trust-report');
const { selectOrdinaryChronologicalAccountPage }
  = require('./ordinary-chronological-account-pages');

const AUTHORITY_SCHEMA = 'storylines-ordinary-analysis-serving-authority/1.0.0';
const MANIFEST_SCHEMA = 'storylines-ordinary-analysis-serving-manifest/1.0.0';
const MANIFEST_SCHEMA_1_1 = 'storylines-ordinary-analysis-serving-manifest/1.1.0';
const MANIFEST_SCHEMA_1_2 = 'storylines-ordinary-analysis-serving-manifest/1.2.0';
const EVIDENCE_SCHEMA = 'storylines-scoped-evidence/1.0.0';
const MEETING_ANCHORS_SCHEMA = 'storylines-reading-meeting-anchors/1.1.0';
const DERIVATION_VERSION = 'storylines-ordinary-analysis-serving-derivation/1.0.0';
const DERIVATION_VERSION_1_1 = 'storylines-ordinary-analysis-serving-derivation/1.1.0';
const DERIVATION_VERSION_1_2 = 'storylines-ordinary-analysis-serving-derivation/1.2.0';
const DERIVATION_CONTRACT = Object.freeze({
  authority_schema: AUTHORITY_SCHEMA,
  manifest_schema: MANIFEST_SCHEMA,
  evidence_schema: EVIDENCE_SCHEMA,
  draft_page_schema: 'storylines-ordinary-analysis-draft-page/1.0.0',
  trust_schema: 'storylines-scoped-trust-report/1.0.0'
});
const DERIVATION_CONTRACT_1_1 = Object.freeze({
  authority_schema: AUTHORITY_SCHEMA,
  manifest_schema: MANIFEST_SCHEMA_1_1,
  evidence_schema: EVIDENCE_SCHEMA,
  evidence_object_domain: 'ordinary-analysis-serving-evidence',
  evidence_context_bytes: Object.freeze({ before: 0, after: 0 }),
  draft_page_schema: 'storylines-ordinary-analysis-draft-page/1.0.0',
  trust_schema: 'storylines-scoped-trust-report/1.0.0'
});
const DERIVATION_CONTRACT_1_2 = Object.freeze({
  authority_schema: AUTHORITY_SCHEMA,
  manifest_schema: MANIFEST_SCHEMA_1_2,
  evidence_schema: EVIDENCE_SCHEMA,
  evidence_object_domain: 'ordinary-analysis-serving-evidence',
  evidence_context_bytes: Object.freeze({ before: 0, after: 0 }),
  draft_page_schema: 'storylines-ordinary-analysis-draft-page/1.0.0',
  trust_schema: 'storylines-scoped-trust-report/1.0.0',
  meeting_anchors_schema: MEETING_ANCHORS_SCHEMA,
  meeting_anchors_object_domain: 'ordinary-analysis-serving-meeting-anchors'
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
const COMBINED_SOURCE_ID = /^combined-local-source-bundle:[a-f0-9]{64}$/;
const MANIFEST_ID = /^ordinary-analysis-serving-manifest:[a-f0-9]{64}$/;
const PAGE_OBJECT_ID = /^ordinary-analysis-serving-draft-page:[a-f0-9]{64}$/;
const TRUST_OBJECT_ID = /^ordinary-analysis-serving-trust:[a-f0-9]{64}$/;
const EVIDENCE_OBJECT_ID = /^ordinary-analysis-serving-evidence:[a-f0-9]{64}$/;
const MEETING_ANCHORS_OBJECT_ID = /^ordinary-analysis-serving-meeting-anchors:[a-f0-9]{64}$/;
const PAGE_SET_ID = /^ordinary-analysis-draft-page-set:[a-f0-9]{64}$/;
const CURSOR = /^ordinary-analysis-draft-page-cursor:[a-f0-9]{64}$/;
const EVIDENCE_ID = /^evidence-span:[a-f0-9]{64}$/;
const CANDIDATE_ID = /^candidate:[a-f0-9]{64}$/;
const OCCURRENCE_ID = /^occurrence:[a-f0-9]{64}$/;
const UNRESOLVED_REFERENCE_ID = /^unresolved-reference:[a-f0-9]{64}$/;
const DOCUMENT_ID = /^[a-f0-9]{64}$/;
const SOURCE_UNIT_ID = /^source-unit:[a-f0-9]{64}$/;
const SAFE = /^[a-z0-9][a-z0-9._/-]{0,127}$/i;
const MAX_MANIFEST_BYTES = 512 * 1024;
const MAX_CHILD_BYTES = 250001;
const EVIDENCE_READ_CONCURRENCY = 4;
const PRIVATE_KEYS = new Set(['binding', 'directory', 'model_runs', 'prompt', 'raw_response',
  'receipt', 'request', 'response', 'reviewer_id', 'stderr', 'stdout', 'verified_artifact']);

function fail(code) { throw new Error(`ORDINARY_ANALYSIS_SERVING_ARTIFACT_${code}`); }
function clone(value) { return value == null ? value : JSON.parse(JSON.stringify(value)); }
function sha256(bytes) { return crypto.createHash('sha256').update(bytes).digest('hex'); }
async function mapBounded(values, operation) {
  const results = new Array(values.length);
  let next = 0; let failed = false; let firstError;
  async function run() {
    while (!failed && next < values.length) {
      const index = next++;
      try { results[index] = await operation(values[index], index); }
      catch (error) {
        if (!failed) { failed = true; firstError = error; }
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(EVIDENCE_READ_CONCURRENCY, values.length) }, run));
  if (failed) throw firstError;
  return results;
}
const DERIVATION_DIGEST = sha256(Buffer.from(JSON.stringify(DERIVATION_CONTRACT)));
const DERIVATION_DIGEST_1_1 = sha256(Buffer.from(JSON.stringify(DERIVATION_CONTRACT_1_1)));
const DERIVATION_DIGEST_1_2 = sha256(Buffer.from(JSON.stringify(DERIVATION_CONTRACT_1_2)));
const DERIVATIONS = Object.freeze({
  [DERIVATION_VERSION]: Object.freeze({
    digest: DERIVATION_DIGEST, manifest_schema: MANIFEST_SCHEMA, evidence_objects: false
  }),
  [DERIVATION_VERSION_1_1]: Object.freeze({
    digest: DERIVATION_DIGEST_1_1, manifest_schema: MANIFEST_SCHEMA_1_1,
    evidence_objects: true, meeting_anchors: false
  }),
  [DERIVATION_VERSION_1_2]: Object.freeze({
    digest: DERIVATION_DIGEST_1_2, manifest_schema: MANIFEST_SCHEMA_1_2,
    evidence_objects: true, meeting_anchors: true
  })
});
function dataPropertiesOnly(value, seen = new WeakSet()) {
  if (value === null) return true;
  if (typeof value !== 'object') return typeof value === 'string'
    || typeof value === 'boolean' || (typeof value === 'number' && Number.isFinite(value));
  if (seen.has(value)) return false;
  seen.add(value);
  try {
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
      if (!descriptor.enumerable || !dataPropertiesOnly(descriptor.value, seen)) return false;
    }
    return true;
  } finally {
    seen.delete(value);
  }
}
function exactKeys(value, keys) {
  return value && typeof value === 'object' && !Array.isArray(value)
    && dataPropertiesOnly(value)
    && Reflect.ownKeys(value).sort().join('\0') === [...keys].sort().join('\0');
}
function exactInputKeys(value, keys) {
  const ownKeys = value && typeof value === 'object' ? Reflect.ownKeys(value) : [];
  if (!value || typeof value !== 'object' || Array.isArray(value)
    || (Object.getPrototypeOf(value) !== Object.prototype
      && Object.getPrototypeOf(value) !== null)
    || ownKeys.some(key => typeof key !== 'string')
    || ownKeys.sort().join('\0') !== [...keys].sort().join('\0')) return false;
  return ownKeys.every(key => {
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    return descriptor && Object.hasOwn(descriptor, 'value') && descriptor.enumerable;
  });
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

function derivationFor(version) {
  return typeof version === 'string' && Object.hasOwn(DERIVATIONS, version)
    ? DERIVATIONS[version] : null;
}

function selectedDerivation(authority) {
  const selected = derivationFor(authority?.derivation_version);
  if (!selected || typeof authority.derivation_digest !== 'string'
    || !HEX.test(authority.derivation_digest)
    || authority.derivation_digest !== selected.digest) fail('AUTHORITY_INVALID');
  return selected;
}

function assertProfileIdentity(value) {
  return exactKeys(value, ['profile_id', 'version', 'contract_version', 'digest'])
    && typeof value.profile_id === 'string' && SAFE.test(value.profile_id)
    && typeof value.version === 'string' && SAFE.test(value.version)
    && typeof value.contract_version === 'string' && SAFE.test(value.contract_version)
    && typeof value.digest === 'string' && HEX.test(value.digest);
}

function validPackageFiles(files, combined) {
  if (!Array.isArray(files) || files.some(row => !exactKeys(row,
    ['relative_path', 'byte_length', 'sha256'])
    || typeof row.relative_path !== 'string'
    || !Number.isSafeInteger(row.byte_length) || row.byte_length < 1
    || row.byte_length > MAX_FILE_BYTES || typeof row.sha256 !== 'string'
    || !HEX.test(row.sha256))) return false;
  const paths = files.map(row => row.relative_path);
  if (!combined) return isDeepStrictEqual(paths, FILES);
  return paths.length >= 5 && paths.length <= 12 && new Set(paths).size === paths.length
    && paths[0] === 'local-source-bundle.json'
    && paths[1] === 'combined-source-bundle.json'
    && paths.at(-2) === 'analysis/phase1a-analysis.json'
    && paths.at(-1) === 'analysis/candidate-source-audit.json'
    && paths.slice(2, -2).every(relativePath => !path.isAbsolute(relativePath)
      && !relativePath.includes('\\') && path.posix.basename(relativePath) === 'local-source-bundle.json'
      && relativePath.split('/').every(part => part && part !== '.' && part !== '..'));
}

function assertAuthority(value) {
  const authorityKeys = ['schema', 'ordinary_analysis_job_id', 'job_version', 'request_binding',
    'ready_outcome', 'derivation_version', 'derivation_digest', 'package_files'];
  const bindingKeys = ['host_id', 'source_bundle_id', 'extraction_profile_identity',
    'source_audit_profile_identity', 'runner_version', 'provider_settings_digest'];
  if (!dataPropertiesOnly(value)) fail('AUTHORITY_INVALID');
  const binding = value?.request_binding;
  const selectedPrompt = binding && Object.hasOwn(binding, 'extraction_prompt_version');
  if (selectedPrompt) bindingKeys.push('extraction_prompt_version');
  const combined = exactKeys(binding,
    [...bindingKeys, 'assessment_partition', 'combined_source_bundle_id']);
  const designated = combined || exactKeys(binding, [...bindingKeys, 'assessment_partition']);
  const outcome = value?.ready_outcome;
  if (!exactKeys(value, authorityKeys) || value.schema !== AUTHORITY_SCHEMA
    || typeof value.ordinary_analysis_job_id !== 'string'
    || !JOB_ID.test(value.ordinary_analysis_job_id)
    || !Number.isSafeInteger(value.job_version) || value.job_version < 1
    || (!exactKeys(binding, bindingKeys) && !designated)
    || (selectedPrompt && (!designated || !['1.2.0', '1.3.0'].includes(binding.extraction_prompt_version)))
    || typeof binding.host_id !== 'string' || !SAFE.test(binding.host_id)
    || typeof binding.source_bundle_id !== 'string'
    || !SOURCE_ID.test(binding.source_bundle_id)
    || (combined && !COMBINED_SOURCE_ID.test(binding.combined_source_bundle_id || ''))
    || !assertProfileIdentity(binding.extraction_profile_identity)
    || !assertProfileIdentity(binding.source_audit_profile_identity)
    || typeof binding.runner_version !== 'string' || !SAFE.test(binding.runner_version)
    || typeof binding.provider_settings_digest !== 'string'
    || !HEX.test(binding.provider_settings_digest)
    || (designated && !['DEVELOPMENT', 'EVALUATION'].includes(binding.assessment_partition))
    || !exactKeys(outcome, ['analysis_run_id', 'analysis_snapshot_id',
      'candidate_source_audit_id', 'completed_source_units', 'total_source_units'])
    || typeof outcome.analysis_run_id !== 'string' || !RUN_ID.test(outcome.analysis_run_id)
    || typeof outcome.analysis_snapshot_id !== 'string'
    || !SNAPSHOT_ID.test(outcome.analysis_snapshot_id)
    || typeof outcome.candidate_source_audit_id !== 'string'
    || !AUDIT_ID.test(outcome.candidate_source_audit_id)
    || !Number.isSafeInteger(outcome.completed_source_units)
    || outcome.completed_source_units < 1
    || outcome.completed_source_units !== outcome.total_source_units
    || !derivationFor(value.derivation_version)
    || typeof value.derivation_digest !== 'string' || !HEX.test(value.derivation_digest)
    || value.derivation_digest !== derivationFor(value.derivation_version)?.digest
    || !validPackageFiles(value.package_files, combined)
    || value.package_files.reduce((total, row) => total + row.byte_length, 0)
      > MAX_PACKAGE_BYTES) fail('AUTHORITY_INVALID');
  return clone(value);
}

function validUtf8String(value) {
  return typeof value === 'string' && Buffer.from(value, 'utf8').toString('utf8') === value;
}

function assertEvidenceValue(value, authority, code = 'EVIDENCE_INVALID') {
  const keys = ['schema', 'read_scope', 'evidence_span_id', 'document_id', 'source_unit_id',
    'start_byte', 'end_byte', 'quotation', 'context_start_byte', 'context_end_byte',
    'context_text'];
  if (!exactKeys(value, keys) || value.schema !== EVIDENCE_SCHEMA
    || !exactKeys(value.read_scope, ['analysis_run_id'])
    || value.read_scope.analysis_run_id !== authority.ready_outcome.analysis_run_id
    || !EVIDENCE_ID.test(value.evidence_span_id || '')
    || !DOCUMENT_ID.test(value.document_id || '')
    || !SOURCE_UNIT_ID.test(value.source_unit_id || '')
    || !Number.isSafeInteger(value.start_byte) || value.start_byte < 0
    || !Number.isSafeInteger(value.end_byte) || value.end_byte <= value.start_byte
    || !validUtf8String(value.quotation) || value.quotation.length < 1
    || Buffer.byteLength(value.quotation, 'utf8') !== value.end_byte - value.start_byte
    || value.context_start_byte !== value.start_byte
    || value.context_end_byte !== value.end_byte
    || value.context_text !== value.quotation
    || containsPrivate(value)) fail(code);
  return value;
}

function assertMeetingAnchors(value, authority, account, code = 'MEETING_ANCHORS_INVALID',
  evidenceValues = null) {
  if (!account || typeof account !== 'object' || Array.isArray(account)) fail(code);
  const accountId = selectOrdinaryChronologicalAccountPage(account)
    .ordinary_chronological_account_id;
  if (!exactKeys(value, ['schema', 'ordinary_chronological_account_id',
    'analysis_snapshot_id', 'anchors', 'source_links']) || value.schema !== MEETING_ANCHORS_SCHEMA
    || value.ordinary_chronological_account_id !== accountId
    || value.analysis_snapshot_id !== authority.ready_outcome.analysis_snapshot_id
    || !Array.isArray(value.anchors) || !Array.isArray(value.source_links)) fail(code);
  const occurrences = [...account.dated_occurrences, ...account.uncertain_occurrences];
  const records = new Map(occurrences.flatMap(occurrence => occurrence.records.map(record =>
    [record.record_id, { occurrence, record }])));
  if (evidenceValues !== null && !Array.isArray(evidenceValues)) fail(code);
  const evidence = evidenceValues === null ? null
    : new Map(evidenceValues.map(row => [row.evidence_span_id, row]));
  if (evidenceValues !== null && evidence.size !== evidenceValues.length) fail(code);
  const anchorKeys = ['child_occurrence_id', 'meeting_occurrence_id', 'child_candidate_id',
    'meeting_candidate_id', 'document_id', 'source_unit_id', 'child_evidence_span_id',
    'meeting_evidence_span_id', 'basis', 'unresolved_reference_id'];
  if (value.anchors.some((row, index) => !exactKeys(row, anchorKeys)
    || !OCCURRENCE_ID.test(row.child_occurrence_id || '')
    || !OCCURRENCE_ID.test(row.meeting_occurrence_id || '')
    || row.child_occurrence_id === row.meeting_occurrence_id
    || !CANDIDATE_ID.test(row.child_candidate_id || '')
    || !CANDIDATE_ID.test(row.meeting_candidate_id || '')
    || !DOCUMENT_ID.test(row.document_id || '') || !SOURCE_UNIT_ID.test(row.source_unit_id || '')
    || !EVIDENCE_ID.test(row.child_evidence_span_id || '')
    || !EVIDENCE_ID.test(row.meeting_evidence_span_id || '')
    || !['EXPLICIT_SOURCE_MEETING_REFERENCE', 'EXPLICIT_UNRESOLVED_MEETING_REFERENCE',
      'EXPLICIT_MEETING_RELATIVE_TIME'].includes(row.basis)
    || (row.basis === 'EXPLICIT_UNRESOLVED_MEETING_REFERENCE'
      ? !UNRESOLVED_REFERENCE_ID.test(row.unresolved_reference_id || '')
      : row.unresolved_reference_id !== null)
    || (index > 0 && value.anchors[index - 1].child_occurrence_id
      >= row.child_occurrence_id))) fail(code);
  const childIds = new Set();
  for (const row of value.anchors) {
    const child = records.get(row.child_candidate_id);
    const meeting = records.get(row.meeting_candidate_id);
    const childEvidence = evidence?.get(row.child_evidence_span_id);
    const meetingEvidence = evidence?.get(row.meeting_evidence_span_id);
    if (childIds.has(row.child_occurrence_id) || !child || !meeting
      || child.occurrence.occurrence_id !== row.child_occurrence_id
      || !['adviser.advice', 'adviser.engagement', 'contact.event', 'governance.decision',
        'meeting.attendance', 'negotiation.event', 'process.consideration_calculation',
        'process.material_event'].includes(child.record.concept_id)
      || !child.record.evidence_span_ids.includes(row.child_evidence_span_id)
      || meeting.occurrence.occurrence_id !== row.meeting_occurrence_id
      || meeting.record.concept_id !== 'meeting.occurrence'
      || !meeting.record.evidence_span_ids.includes(row.meeting_evidence_span_id)
      || (evidence && (!childEvidence || !meetingEvidence
        || childEvidence.document_id !== row.document_id
        || childEvidence.source_unit_id !== row.source_unit_id
        || meetingEvidence.document_id !== row.document_id
        || meetingEvidence.source_unit_id !== row.source_unit_id))) fail(code);
    childIds.add(row.child_occurrence_id);
  }
  const sourceLinkKeys = ['anchor_occurrence_id', 'child_occurrence_id',
    'anchor_candidate_id', 'child_candidate_id', 'anchor_concept_id', 'child_concept_id',
    'document_id', 'source_unit_id', 'anchor_evidence_span_id', 'child_evidence_span_id', 'basis'];
  const sourcePairs = new Map([
    ['EXPLICIT_EACH_OF_CONTACT_LIST', ['contact.event', 'contact.event']],
    ['EXACT_CONTACT_NEGOTIATION_DUPLICATE', ['contact.event', 'negotiation.event']],
    ['EXACT_PROPOSAL_CONSIDERATION_CALCULATION', ['bid.proposal',
      'process.consideration_calculation']],
    ['EXACT_REVISED_PROPOSAL_RECORD', ['bid.proposal', 'bid.change']],
    ['EXPLICIT_PROPOSAL_EXCLUSIVITY_TERM', ['bid.proposal',
      'exclusivity.proposed_term_change']]
  ]);
  if (value.source_links.some((row, index) => !exactKeys(row, sourceLinkKeys)
    || !OCCURRENCE_ID.test(row.anchor_occurrence_id || '')
    || !OCCURRENCE_ID.test(row.child_occurrence_id || '')
    || row.anchor_occurrence_id === row.child_occurrence_id
    || !CANDIDATE_ID.test(row.anchor_candidate_id || '')
    || !CANDIDATE_ID.test(row.child_candidate_id || '')
    || !DOCUMENT_ID.test(row.document_id || '') || !SOURCE_UNIT_ID.test(row.source_unit_id || '')
    || !EVIDENCE_ID.test(row.anchor_evidence_span_id || '')
    || !EVIDENCE_ID.test(row.child_evidence_span_id || '')
    || row.anchor_evidence_span_id !== row.child_evidence_span_id
    || !sourcePairs.has(row.basis)
    || !isDeepStrictEqual([row.anchor_concept_id, row.child_concept_id],
      sourcePairs.get(row.basis))
    || (index > 0 && value.source_links[index - 1].child_occurrence_id
      >= row.child_occurrence_id))) fail(code);
  for (const row of value.source_links) {
    const anchor = records.get(row.anchor_candidate_id);
    const child = records.get(row.child_candidate_id);
    const selectedEvidence = evidence?.get(row.anchor_evidence_span_id);
    if (childIds.has(row.child_occurrence_id) || !anchor || !child
      || anchor.occurrence.occurrence_id !== row.anchor_occurrence_id
      || child.occurrence.occurrence_id !== row.child_occurrence_id
      || anchor.record.concept_id !== row.anchor_concept_id
      || child.record.concept_id !== row.child_concept_id
      || anchor.occurrence.timing.state !== 'EXACT_DATE'
      || (!(child.occurrence.timing.state === 'EXACT_DATE'
        && anchor.occurrence.timing.sort_key === child.occurrence.timing.sort_key)
        && !(row.basis === 'EXACT_PROPOSAL_CONSIDERATION_CALCULATION'
          && child.occurrence.timing.state === 'UNSTATED'
          && child.occurrence.timing.sort_key === null))
      || !anchor.record.evidence_span_ids.includes(row.anchor_evidence_span_id)
      || !child.record.evidence_span_ids.includes(row.child_evidence_span_id)
      || (evidence && (!selectedEvidence || selectedEvidence.document_id !== row.document_id
        || selectedEvidence.source_unit_id !== row.source_unit_id))) fail(code);
    childIds.add(row.child_occurrence_id);
  }
  if (containsPrivate(value)) fail(code);
  return value;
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

function addEvidenceIds(value, allowed, observed, revisions) {
  if (!value || typeof value !== 'object') return;
  if (Object.hasOwn(value, 'evidence_span_id')
    && !(value.evidence_span_id === null && revisions.has(value))) {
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
  for (const child of Object.values(value)) addEvidenceIds(child, allowed, observed, revisions);
}

function assertEvidenceClosure(result, evidenceIds) {
  const allowed = new Set(evidenceIds);
  const revisions = new WeakSet();
  for (const proposal of result.proposals || []) {
    if (!Array.isArray(proposal.revisions)) fail('EVIDENCE_SCOPE_INVALID');
    for (const revision of proposal.revisions) {
      if (proposal.disposition === 'review_queue' && proposal.review_state === 'PROPOSED'
        && exactKeys(revision, ['candidate_id', 'disposition', 'disposition_reason',
          'evidence_span_id', 'occurrence_id', 'producer_model_run_id', 'proposed_value',
          'review_state', 'revision_id'])
        && revision.candidate_id === proposal.candidate_id
        && revision.disposition === 'review_queue' && revision.review_state === 'PROPOSED'
        && ['KNOWN_CONCEPT_INADEQUATE_PROOF', 'UNKNOWN_CONCEPT_INADEQUATE_PROOF']
          .includes(revision.disposition_reason)) revisions.add(revision);
    }
  }
  addEvidenceIds(result, allowed, new Set(), revisions);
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

function evidenceDescriptor(row, evidence) {
  return { evidence_span_id: evidence.evidence_span_id, object_id: row.object_id,
    byte_length: row.byte_length, sha256: row.sha256 };
}

function buildOrdinaryAnalysisServingArtifact(input = {}) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) fail('INPUT_INVALID');
  const candidateAuthority = Object.getOwnPropertyDescriptor(input, 'authority');
  if (!candidateAuthority || !Object.hasOwn(candidateAuthority, 'value')) fail('INPUT_INVALID');
  const authority = candidateAuthority.value;
  const selectedAuthority = assertAuthority(authority);
  const derivation = selectedDerivation(selectedAuthority);
  const inputKeys = ['authority', 'verified_draft',
    ...(derivation.evidence_objects ? ['verified_evidence'] : []),
    ...(derivation.meeting_anchors ? ['verified_meeting_anchors'] : [])];
  if (!exactInputKeys(input, inputKeys)) fail('INPUT_INVALID');
  const verifiedDraft = input.verified_draft;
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
  let evidenceValues = [];
  if (derivation.evidence_objects) {
    if (!dataPropertiesOnly(input.verified_evidence)
      || !Array.isArray(input.verified_evidence)
      || input.verified_evidence.length !== evidenceIds.length) fail('EVIDENCE_INVALID');
    evidenceValues = input.verified_evidence.map((value, index) => {
      assertEvidenceValue(value, selectedAuthority);
      if (value.evidence_span_id !== evidenceIds[index]) fail('EVIDENCE_SCOPE_INVALID');
      return clone(value);
    });
  }
  const evidenceObjects = evidenceValues.map(value => objectRow('evidence', value));
  let meetingAnchors = null;
  if (derivation.meeting_anchors) {
    let account;
    try { account = projectOrdinaryChronologicalAccount(draft.result); } catch { fail('DRAFT_INVALID'); }
    meetingAnchors = clone(assertMeetingAnchors(input.verified_meeting_anchors,
      selectedAuthority, account, 'MEETING_ANCHORS_INVALID', evidenceValues));
  }
  const meetingAnchorsObject = meetingAnchors && objectRow('meeting-anchors', meetingAnchors);
  if (evidenceObjects.some(row => row.byte_length > MAX_CHILD_BYTES)
    || meetingAnchorsObject?.byte_length > MAX_CHILD_BYTES) fail('OBJECT_INVALID');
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
    schema: derivation.manifest_schema,
    authority: selectedAuthority,
    draft_page_set: {
      page_set_id: planned.page_set_id,
      total_proposals: draft.result.proposals.length,
      pages: planned.pages.map((page, index) => descriptor(pageObjects[index], page))
    },
    trust: { object_id: trustObject.object_id, byte_length: trustObject.byte_length,
      sha256: trustObject.sha256 },
    evidence: { projection_schema: EVIDENCE_SCHEMA,
      allowed_evidence_span_ids: evidenceIds,
      objects: evidenceObjects.map((row, index) => evidenceDescriptor(row, evidenceValues[index])) },
    ...(meetingAnchorsObject ? { meeting_anchors: {
      object_id: meetingAnchorsObject.object_id, byte_length: meetingAnchorsObject.byte_length,
      sha256: meetingAnchorsObject.sha256 } } : {})
  };
  const manifest = { serving_manifest_id: contentId('ordinary-analysis-serving-manifest', body),
    ...body };
  const manifestObject = { ...objectRow('manifest', manifest),
    object_id: manifest.serving_manifest_id };
  if (manifestObject.byte_length > MAX_MANIFEST_BYTES) fail('MANIFEST_INVALID');
  const objects = [manifestObject, ...pageObjects, trustObject,
    ...(meetingAnchorsObject ? [meetingAnchorsObject] : []), ...evidenceObjects].map(publicObject);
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

function validEvidenceDescriptor(row) {
  return exactKeys(row, ['evidence_span_id', 'object_id', 'byte_length', 'sha256'])
    && EVIDENCE_ID.test(row.evidence_span_id || '')
    && EVIDENCE_OBJECT_ID.test(row.object_id || '')
    && Number.isSafeInteger(row.byte_length) && row.byte_length > 0
    && row.byte_length <= MAX_CHILD_BYTES && HEX.test(row.sha256 || '');
}

function assertManifestDescriptor(value) {
  if (!exactKeys(value, ['serving_manifest_id', 'byte_length', 'sha256'])
    || typeof value.serving_manifest_id !== 'string'
    || !MANIFEST_ID.test(value.serving_manifest_id)
    || !Number.isSafeInteger(value.byte_length) || value.byte_length < 1
    || value.byte_length > MAX_MANIFEST_BYTES || typeof value.sha256 !== 'string'
    || !HEX.test(value.sha256)) {
    fail('INPUT_INVALID');
  }
  return deepFreeze(clone(value));
}

function validateOrdinaryAnalysisServingMetadata(input = {}) {
  if (!exactInputKeys(input, ['authority', 'manifest_descriptor'])) fail('INPUT_INVALID');
  const authorityDescriptor = Object.getOwnPropertyDescriptor(input, 'authority');
  const manifestDescriptor = Object.getOwnPropertyDescriptor(input, 'manifest_descriptor');
  if (!authorityDescriptor || !manifestDescriptor
    || !Object.hasOwn(authorityDescriptor, 'value')
    || !Object.hasOwn(manifestDescriptor, 'value')) fail('INPUT_INVALID');
  return deepFreeze({ authority: assertAuthority(authorityDescriptor.value),
    manifest_descriptor: assertManifestDescriptor(manifestDescriptor.value) });
}

function assertManifest(value, expectedAuthority, expectedId) {
  const derivation = selectedDerivation(expectedAuthority);
  if (!exactKeys(value, ['serving_manifest_id', 'schema', 'authority', 'draft_page_set',
    'trust', 'evidence', ...(derivation.meeting_anchors ? ['meeting_anchors'] : [])])) {
    fail('MANIFEST_INVALID');
  }
  const body = clone(value); delete body.serving_manifest_id;
  const pages = value?.draft_page_set?.pages;
  const trust = value?.trust;
  const evidence = value?.evidence;
  if (value.schema !== derivation.manifest_schema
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
    || !Array.isArray(evidence.objects)
    || (derivation.evidence_objects
      ? evidence.objects.length !== evidence.allowed_evidence_span_ids.length
        || evidence.objects.some(row => !validEvidenceDescriptor(row))
        || JSON.stringify(evidence.objects.map(row => row.evidence_span_id))
          !== JSON.stringify(evidence.allowed_evidence_span_ids)
        || new Set(evidence.objects.map(row => row.object_id)).size !== evidence.objects.length
      : evidence.objects.length !== 0)
    || (derivation.meeting_anchors
      ? !exactKeys(value.meeting_anchors, ['object_id', 'byte_length', 'sha256'])
        || !MEETING_ANCHORS_OBJECT_ID.test(value.meeting_anchors.object_id || '')
        || !Number.isSafeInteger(value.meeting_anchors.byte_length)
        || value.meeting_anchors.byte_length < 1
        || value.meeting_anchors.byte_length > MAX_CHILD_BYTES
        || !HEX.test(value.meeting_anchors.sha256 || '')
      : Object.hasOwn(value, 'meeting_anchors'))) fail('MANIFEST_INVALID');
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
    const opened = { manifest: deepFreeze(clone(manifest)),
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
      } };
    if (selectedDerivation(authority).evidence_objects) {
      opened.readEvidence = async evidenceSpanId => {
        if (!EVIDENCE_ID.test(evidenceSpanId || '')) fail('EVIDENCE_NOT_ALLOWED');
        const matches = manifest.evidence.objects.filter(
          row => row.evidence_span_id === evidenceSpanId);
        if (matches.length !== 1) fail('EVIDENCE_NOT_ALLOWED');
        const row = matches[0];
        const value = assertChild(await readObject(deepFreeze(clone(row))), row, 'evidence');
        assertEvidenceValue(value, authority, 'OBJECT_INVALID');
        if (value.evidence_span_id !== row.evidence_span_id) fail('OBJECT_INVALID');
        return clone(value);
      };
    }
    if (selectedDerivation(authority).meeting_anchors) {
      opened.readMeetingAnchors = async account => {
        const row = manifest.meeting_anchors;
        const value = assertChild(await readObject(deepFreeze(clone(row))), row,
          'meeting-anchors');
        assertMeetingAnchors(value, authority, account, 'OBJECT_INVALID');
        const evidenceIds = [...new Set([...value.anchors.flatMap(anchor =>
          [anchor.child_evidence_span_id, anchor.meeting_evidence_span_id]),
        ...value.source_links.flatMap(link =>
          [link.anchor_evidence_span_id, link.child_evidence_span_id])])].sort();
        const evidenceValues = await mapBounded(evidenceIds, evidenceSpanId =>
          opened.readEvidence(evidenceSpanId));
        return clone(assertMeetingAnchors(value, authority, account, 'OBJECT_INVALID',
          evidenceValues));
      };
    }
    return Object.freeze(opened);
  } });
}

module.exports = { AUTHORITY_SCHEMA, MANIFEST_SCHEMA, DERIVATION_VERSION, DERIVATION_DIGEST,
  MANIFEST_SCHEMA_1_1, DERIVATION_VERSION_1_1, DERIVATION_DIGEST_1_1,
  MANIFEST_SCHEMA_1_2, DERIVATION_VERSION_1_2, DERIVATION_DIGEST_1_2,
  buildOrdinaryAnalysisServingArtifact, createOrdinaryAnalysisServingArtifactReader,
  validateOrdinaryAnalysisServingMetadata };
