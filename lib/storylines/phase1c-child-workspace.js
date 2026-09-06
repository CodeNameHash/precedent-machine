'use strict';

const { contentId } = require('./phase0-analysis');
const { verifyQuotation } = require('./phase1a-analysis');
const { sha256, sliceUtf8 } = require('./utf8-coordinates');

function clone(value) {
  return value == null ? value : JSON.parse(JSON.stringify(value));
}

function contentAddress(kind, field, value) {
  const body = clone(value);
  delete body[field];
  return contentId(kind, body);
}

function canonicalJson(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  return `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${canonicalJson(value[key])}`).join(',')}}`;
}

function sharedSourceContentId(domain, payload) {
  const domainBytes = Buffer.from(domain, 'utf8');
  return sha256(Buffer.concat([
    Buffer.from('CANONICAL_CONTENT_ID/V1\0', 'utf8'),
    Buffer.from(String(domainBytes.length), 'ascii'), Buffer.from(':', 'ascii'), domainBytes,
    Buffer.from('\0', 'utf8'), Buffer.from(canonicalJson(payload), 'utf8')
  ]));
}

function assertExpectedParent(parent, parentWorkspaceKey, expected) {
  if (!parent || parent.workspace_key !== parentWorkspaceKey) throw new Error('PARENT_WORKSPACE_NOT_FOUND');
  if (parent.analysis_snapshot_id !== expected.analysis_snapshot_id) throw new Error('PARENT_SNAPSHOT_MISMATCH');
  if (parent.version !== expected.version) throw new Error('PARENT_WORKSPACE_STALE');
  if (parent.state.overlay_head_id !== expected.overlay_head_id) throw new Error('PARENT_OVERLAY_HEAD_MISMATCH');
  if (parent.state.release_pointer?.active_release_id !== expected.active_release_id) {
    throw new Error('PARENT_RELEASE_MISMATCH');
  }
}

function verifyPublishedBase(parent, expected) {
  const snapshot = parent.state.analysis_snapshot;
  const release = parent.state.releases?.[expected.active_release_id];
  if (!release || release.release_state !== 'REVIEWED'
    || release.analysis_snapshot_id !== snapshot.analysis_snapshot_id
    || release.transaction_id !== snapshot.transaction_id
    || contentAddress('storyline-release', 'storyline_release_id', release) !== release.storyline_release_id) {
    throw new Error('PARENT_RELEASE_MISMATCH');
  }
  const reviewed = parent.state.reviewed_snapshots?.[release.reviewed_snapshot_id];
  if (!reviewed || reviewed.analysis_snapshot_id !== snapshot.analysis_snapshot_id
    || reviewed.review_head_id !== parent.state.overlay_head_id) {
    throw new Error('PARENT_REVIEWED_SNAPSHOT_MISMATCH');
  }
  const trust = parent.state.trust_envelopes?.[reviewed.trust_envelope_id];
  if (!trust || trust.analysis_snapshot_id !== snapshot.analysis_snapshot_id
    || trust.admission_set_id !== snapshot.admission_set_id
    || contentAddress('trust-envelope', 'trust_envelope_id', trust) !== trust.trust_envelope_id) {
    throw new Error('PARENT_TRUST_ENVELOPE_MISMATCH');
  }
  if (contentAddress('reviewed-snapshot', 'reviewed_snapshot_id', reviewed) !== reviewed.reviewed_snapshot_id) {
    throw new Error('PARENT_REVIEWED_SNAPSHOT_MISMATCH');
  }
  return { snapshot, release, reviewed, trust };
}

function invalidChildSource() {
  throw new Error('CHILD_SOURCE_INTEGRITY_MISMATCH');
}

function candidateReferences(value, found = []) {
  if (Array.isArray(value)) value.forEach(row => candidateReferences(row, found));
  else if (value && typeof value === 'object') {
    if (value.kind === 'CANDIDATE') found.push(value);
    else Object.values(value).forEach(row => candidateReferences(row, found));
  }
  return found;
}

function isHttpsUrl(value) {
  try {
    return new URL(value).protocol === 'https:';
  } catch {
    return false;
  }
}

function verifyChildSourceIntegrity(parentSnapshot, childSnapshot, reviewed) {
  if (typeof childSnapshot.admission_set_id !== 'string' || childSnapshot.admission_set_id.length === 0) {
    throw new Error('CHILD_ADMISSION_LINEAGE_MISMATCH');
  }
  if (childSnapshot.admission_lineage != null) {
    const lineage = childSnapshot.admission_lineage;
    if (!lineage || typeof lineage !== 'object' || Array.isArray(lineage)
      || !Array.isArray(lineage.prior_admission_set_ids)
      || !lineage.prior_admission_set_ids.includes(parentSnapshot.admission_set_id)) {
      throw new Error('CHILD_ADMISSION_LINEAGE_MISMATCH');
    }
  }
  if (childSnapshot.status !== 'completed' || !Array.isArray(childSnapshot.documents)
    || childSnapshot.documents.length === 0 || !Array.isArray(childSnapshot.source_units)
    || childSnapshot.source_units.length === 0 || !Array.isArray(childSnapshot.candidates)
    || !Array.isArray(childSnapshot.occurrences) || !Array.isArray(childSnapshot.revisions)
    || !Array.isArray(childSnapshot.links) || !Array.isArray(childSnapshot.unresolved_references)) invalidChildSource();
  if (childSnapshot.documents.length !== 1) throw new Error('CHILD_MULTI_DOCUMENT_INSTALL_UNSUPPORTED');
  const documents = new Map();
  for (const document of childSnapshot.documents) {
    const derivation = document.canonical_byte_derivation;
    if (typeof document.document_id !== 'string' || documents.has(document.document_id)
      || !isHttpsUrl(document.requested_sec_url)
      || !isHttpsUrl(document.validated_final_url)
      || !document.retrieval_headers || Array.isArray(document.retrieval_headers)
      || Object.keys(document.retrieval_headers).length === 0
      || !Number.isFinite(Date.parse(document.retrieved_at || ''))
      || !/^[a-f0-9]{64}$/.test(document.raw_sha256 || '')
      || !/^[a-f0-9]{64}$/.test(document.canonical_sha256 || '')
      || typeof document.shared_component_version !== 'string'
      || !/^[a-f0-9]{64}$/.test(document.component_code_digest || '')
      || !document.source_map || typeof document.source_map !== 'object'
      || Object.keys(document.source_map).length === 0
      || typeof document.canonicalisation_profile_version !== 'string'
      || (typeof derivation !== 'string' && (!derivation || typeof derivation !== 'object'))
      || (typeof derivation === 'object'
        && (derivation.profile_version !== document.canonicalisation_profile_version
          || !/^[a-f0-9]{64}$/.test(derivation.profile_digest || '')
          || !/^[a-f0-9]{64}$/.test(derivation.profile_config_digest || '')))) invalidChildSource();
    documents.set(document.document_id, document);
  }
  const firstDocument = childSnapshot.documents[0];
  if (childSnapshot.documents.some(document => document.shared_component_version !== firstDocument.shared_component_version
      || document.component_code_digest !== firstDocument.component_code_digest)
    || childSnapshot.admission_set_id !== sharedSourceContentId('SHARED_SOURCE_ADMISSION_SET/V1', {
      schema_version: 'SHARED_SOURCE_ADMISSION_SET/V1',
      transaction_id: childSnapshot.transaction_id,
      document_ids: childSnapshot.documents.map(document => document.document_id),
      component_version: firstDocument.shared_component_version,
      component_digest: firstDocument.component_code_digest
    })) throw new Error('CHILD_ADMISSION_ID_MISMATCH');
  const units = new Map();
  for (const unit of childSnapshot.source_units) {
    if (typeof unit.source_unit_id !== 'string' || units.has(unit.source_unit_id)
      || !documents.has(unit.document_id) || !Number.isSafeInteger(unit.start_byte)
      || !Number.isSafeInteger(unit.end_byte) || unit.start_byte < 0 || unit.end_byte < unit.start_byte
      || typeof unit.text !== 'string' || Buffer.byteLength(unit.text, 'utf8') !== unit.end_byte - unit.start_byte
      || sha256(Buffer.from(unit.text, 'utf8')) !== unit.text_sha256) invalidChildSource();
    units.set(unit.source_unit_id, unit);
  }
  const execution = childSnapshot.execution_coverage;
  const processed = new Set(execution?.processed_source_unit_ids || []);
  if (execution?.status !== 'COMPLETE' || !Array.isArray(execution.processed_source_unit_ids)
    || processed.size !== childSnapshot.source_units.length
    || childSnapshot.source_units.some(unit => !processed.has(unit.source_unit_id))
    || !Array.isArray(execution.failed_source_unit_ids) || execution.failed_source_unit_ids.length !== 0
    || !Array.isArray(execution.source_gaps) || execution.source_gaps.length !== 0) invalidChildSource();
  function verifyEvidence(evidence, candidate) {
    const unit = units.get(evidence?.source_unit_id || candidate?.source_unit_id);
    if (!unit || evidence?.verification_state !== 'EXACT_UNIQUE_MATCH'
      || (evidence.document_id || candidate?.document_id) !== unit.document_id
      || !Number.isSafeInteger(evidence.start_byte) || !Number.isSafeInteger(evidence.end_byte)
      || evidence.start_byte < unit.start_byte || evidence.end_byte > unit.end_byte) invalidChildSource();
    let exact;
    try {
      exact = sliceUtf8(unit.text, evidence.start_byte - unit.start_byte,
        evidence.end_byte - unit.start_byte).text;
    } catch {
      invalidChildSource();
    }
    if (exact !== evidence.quotation) invalidChildSource();
  }
  const candidates = new Map();
  const evidenceIds = new Set();
  const inheritedCandidateIds = new Set((reviewed.accepted_revisions || []).map(row => row.candidate_id));
  for (const candidate of childSnapshot.candidates || []) {
    if (typeof candidate.candidate_id !== 'string' || candidates.has(candidate.candidate_id)
      || inheritedCandidateIds.has(candidate.candidate_id) || candidate.review_state !== 'PROPOSED'
      || !units.has(candidate.source_unit_id) || candidate.document_id !== units.get(candidate.source_unit_id).document_id) {
      throw new Error(inheritedCandidateIds.has(candidate.candidate_id)
        ? 'CHILD_INHERITED_FACT_REFUSED' : 'CHILD_SOURCE_INTEGRITY_MISMATCH');
    }
    verifyEvidence(candidate.evidence, candidate);
    evidenceIds.add(candidate.evidence.evidence_span_id);
    const candidateEvidenceIds = new Set();
    for (const evidence of candidate.supporting_evidence || []) {
      verifyEvidence(evidence, candidate);
      evidenceIds.add(evidence.evidence_span_id);
      candidateEvidenceIds.add(evidence.evidence_span_id);
    }
    const declaredSupportingIds = candidate.supporting_evidence_span_ids || [];
    if (!Array.isArray(declaredSupportingIds)
      || declaredSupportingIds.length !== (candidate.supporting_evidence || []).length
      || declaredSupportingIds.some((id, index) => id !== candidate.supporting_evidence[index].evidence_span_id)) {
      invalidChildSource();
    }
    for (const provenance of Object.values(candidate.field_evidence || {})) {
      if (!['CURRENT_EVIDENCE', 'PRIOR_CONTEXT'].includes(provenance.origin)
        || !Array.isArray(provenance.evidence_span_ids)
        || (provenance.origin === 'CURRENT_EVIDENCE' && provenance.evidence_span_ids.length !== 0)
        || (provenance.origin === 'PRIOR_CONTEXT' && provenance.evidence_span_ids.length === 0)
        || provenance.evidence_span_ids.some(id => !candidateEvidenceIds.has(id))) invalidChildSource();
    }
    candidates.set(candidate.candidate_id, candidate);
  }
  const occurrenceRows = childSnapshot.occurrences || [];
  const occurrences = new Map(occurrenceRows.map(row => [row.occurrence_id, row]));
  if (occurrences.size !== occurrenceRows.length || occurrenceRows.some(row => row.review_state !== 'PROPOSED'
      || !units.has(row.source_unit_id) || row.document_id !== units.get(row.source_unit_id).document_id)) invalidChildSource();
  for (const reference of childSnapshot.unresolved_references || []) {
    verifyEvidence(reference.evidence, null);
    evidenceIds.add(reference.evidence.evidence_span_id);
  }
  const references = new Map(childSnapshot.unresolved_references.map(row => [row.unresolved_reference_id, row]));
  if (references.size !== childSnapshot.unresolved_references.length) invalidChildSource();
  const revisionRows = childSnapshot.revisions || [];
  const revisions = new Map(revisionRows.map(row => [row.revision_id, row]));
  if (revisions.size !== revisionRows.length) invalidChildSource();
  for (const revision of revisionRows) {
    const provenance = revision.reference_followup_provenance;
    if (provenance == null) continue;
    const candidate = candidates.get(revision.candidate_id);
    const reference = references.get(revision.unresolved_reference_id);
    if (!candidate || !reference || !revision.prior_revision_id || revision.review_state !== 'PROPOSED'
      || revision.revision_id !== contentAddress('revision', 'revision_id', revision)
      || Object.keys(provenance).sort().join(',')
        !== 'endpoint_evidence,original_unresolved_reference_evidence,relation_evidence'
      || canonicalJson(provenance.original_unresolved_reference_evidence) !== canonicalJson(reference.evidence)
      || provenance.relation_evidence?.source_unit_id !== reference.source_unit_id
      || provenance.relation_evidence?.source_unit_id !== candidate.source_unit_id
      || !Array.isArray(revision.evidence_span_ids)) invalidChildSource();
    const provenanceEvidence = [provenance.original_unresolved_reference_evidence,
      provenance.endpoint_evidence, provenance.relation_evidence];
    for (const evidence of provenanceEvidence) {
      verifyEvidence(evidence, null);
      const unit = units.get(evidence.source_unit_id);
      const reproduced = verifyQuotation(unit, evidence.quotation);
      if (canonicalJson(reproduced) !== canonicalJson(evidence)
        || !revision.evidence_span_ids.includes(evidence.evidence_span_id)) invalidChildSource();
    }
    const endpointMatches = candidateReferences(revision.proposed_value).filter(value => {
      if (Object.keys(value).sort().join(',') !== 'candidate_id,concept_id,evidence_span_id,kind') return false;
      const endpoint = candidates.get(value.candidate_id);
      return endpoint && value.concept_id === endpoint.concept_id
        && value.evidence_span_id === endpoint.evidence.evidence_span_id
        && canonicalJson(endpoint.evidence) === canonicalJson(provenance.endpoint_evidence);
    });
    if (endpointMatches.length !== 1) invalidChildSource();
    provenanceEvidence.forEach(evidence => evidenceIds.add(evidence.evidence_span_id));
  }
  const revisionIds = new Set();
  for (const revision of revisionRows) {
    const candidate = candidates.get(revision.candidate_id);
    const occurrence = occurrences.get(revision.occurrence_id);
    if (revisionIds.has(revision.revision_id) || !candidate || !occurrence
      || occurrence.concept_id !== candidate.concept_id || occurrence.source_unit_id !== candidate.source_unit_id
      || revision.review_state !== 'PROPOSED'
      || revision.evidence_span_id !== candidate.evidence.evidence_span_id
      || (revision.evidence_span_ids || []).some(id => !evidenceIds.has(id))) invalidChildSource();
    if (revision.prior_revision_id != null) {
      const prior = revisions.get(revision.prior_revision_id);
      const reference = references.get(revision.unresolved_reference_id);
      if (!prior || prior.candidate_id !== revision.candidate_id || !reference
        || revision.unresolved_reference_evidence_span_id !== reference.evidence_span_id
        || !(revision.evidence_span_ids || []).includes(reference.evidence_span_id)) invalidChildSource();
    }
    for (const provenance of Object.values(revision.field_evidence || {})) {
      if (!Array.isArray(provenance.evidence_span_ids)
        || provenance.evidence_span_ids.some(id => !(revision.evidence_span_ids || []).includes(id))) invalidChildSource();
    }
    revisionIds.add(revision.revision_id);
  }
  if ([...candidates.keys()].some(candidateId => !(childSnapshot.revisions || [])
    .some(revision => revision.candidate_id === candidateId))) invalidChildSource();
  for (const link of childSnapshot.links || []) {
    if (link.review_state !== 'PROPOSED' || !candidates.has(link.candidate_id)
      || !candidates.has(link.related_candidate_id)) invalidChildSource();
  }
  const clarificationRows = revisionRows.filter(revision => revision.prior_revision_id != null);
  for (const reference of references.values()) {
    const hasClarification = clarificationRows.some(revision =>
      revision.unresolved_reference_id === reference.unresolved_reference_id);
    if (!['RESOLVED', 'UNRESOLVED'].includes(reference.state)
      || (reference.state === 'RESOLVED') !== hasClarification) invalidChildSource();
  }
  const queuedRows = childSnapshot.clarification_queue || [];
  const queuedIds = new Set(queuedRows.map(row => row.clarification_revision_id));
  if (queuedIds.size !== queuedRows.length || queuedRows.length !== clarificationRows.length
    || clarificationRows.some(revision => !queuedIds.has(revision.revision_id))) invalidChildSource();
  for (const queued of queuedRows) {
    const revision = revisions.get(queued.clarification_revision_id);
    if (!revision || revision.candidate_id !== queued.candidate_id
      || revision.prior_revision_id !== queued.prior_revision_id
      || revision.unresolved_reference_id !== queued.unresolved_reference_id
      || revision.unresolved_reference_evidence_span_id !== queued.unresolved_reference_evidence_span_id
      || queued.review_state !== 'PROPOSED') invalidChildSource();
  }
}

function prepareChildWorkspaceInstallation(input, parent) {
  const { parent_workspace_key: parentWorkspaceKey, expected_parent: expected,
    child_workspace_key: childWorkspaceKey, child_analysis_snapshot: childSnapshot } = input || {};
  if (!parentWorkspaceKey || !childWorkspaceKey || !expected || !childSnapshot) {
    throw new TypeError('CHILD_WORKSPACE_INSTALL_INPUT_REQUIRED');
  }
  assertExpectedParent(parent, parentWorkspaceKey, expected);
  const base = verifyPublishedBase(parent, expected);
  if (childSnapshot.transaction_id !== base.snapshot.transaction_id) throw new Error('CHILD_TRANSACTION_MISMATCH');
  verifyChildSourceIntegrity(base.snapshot, childSnapshot, base.reviewed);
  if (contentAddress('analysis-snapshot', 'analysis_snapshot_id', childSnapshot) !== childSnapshot.analysis_snapshot_id) {
    throw new Error('CHILD_ANALYSIS_SNAPSHOT_ID_MISMATCH');
  }
  const baseReleaseBody = {
    schema: 'storylines-base-release-ref/1.0.0',
    parent_workspace_key: parentWorkspaceKey,
    analysis_snapshot_id: base.snapshot.analysis_snapshot_id,
    storyline_release_id: base.release.storyline_release_id,
    release_digest: contentId('release-content', base.release),
    reviewed_snapshot_id: base.reviewed.reviewed_snapshot_id,
    reviewed_snapshot_digest: contentId('reviewed-snapshot-content', base.reviewed),
    trust_envelope_id: base.trust.trust_envelope_id,
    trust_envelope_digest: contentId('trust-envelope-content', base.trust)
  };
  const checkpointBody = {
    schema: 'storylines-parent-install-checkpoint/1.0.0',
    parent_workspace_key: parentWorkspaceKey,
    analysis_snapshot_id: base.snapshot.analysis_snapshot_id,
    version: parent.version,
    overlay_head_id: parent.state.overlay_head_id,
    active_release_id: base.release.storyline_release_id,
    base_release_ref_digest: contentId('base-release-ref-content', baseReleaseBody)
  };
  return {
    child_workspace_key: childWorkspaceKey,
    child_analysis_snapshot: clone(childSnapshot),
    base_release_ref: baseReleaseBody,
    parent_install_checkpoint: {
      parent_install_checkpoint_id: contentId('parent-install-checkpoint', checkpointBody),
      ...checkpointBody
    }
  };
}

module.exports = { prepareChildWorkspaceInstallation };
