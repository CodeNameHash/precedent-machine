'use strict';

const { contentId } = require('./phase0-analysis');
const { verifyQuotation } = require('./phase1a-analysis');
const { validateProcessValueForProfile } = require('./process-profile-runtime');
const { sha256, sliceUtf8 } = require('./utf8-coordinates');
const { analyseRevisionLineage, revisionParents } = require('./revision-lineage');
const { REFERENCE_FOLLOWUP_PROFILE_V1_1, verifyProcessReferenceFollowupBundle }
  = require('./phase1c-reference-followup');

const BASE_REVISION_FIELDS = Object.freeze(['candidate_id', 'disposition', 'disposition_reason',
  'evidence_span_id', 'occurrence_id', 'producer_model_run_id', 'proposed_value', 'review_state',
  'revision_id']);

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

function exactKeys(value, fields) {
  return value && typeof value === 'object' && !Array.isArray(value)
    && Object.keys(value).sort().join('\0') === [...fields].sort().join('\0');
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

function verifyReferenceFollowupResult(childSnapshot) {
  const bundle = childSnapshot.process_reference_followup;
  if (bundle == null) return;
  if (bundle.schema !== 'storylines-process-reference-followup/1.1.0'
    || !['ready', 'partial'].includes(bundle.status)
    || bundle.target_scope !== 'EXPLICIT_SOURCE_BACKED_CORRECTIONS'
    || !Array.isArray(bundle.repair_targets) || !Array.isArray(bundle.successor_revisions)
    || !Array.isArray(bundle.unresolved_results)
    || !Array.isArray(bundle.model_runs) || !Array.isArray(bundle.batch_ids)
    || (bundle.status === 'ready' && bundle.unresolved_results.length !== 0)
    || (bundle.status === 'partial' && bundle.unresolved_results.length === 0)
    || bundle.successor_revisions.length + bundle.unresolved_results.length === 0
    || bundle.process_reference_followup_id !== contentAddress('process-reference-followup',
      'process_reference_followup_id', bundle)) invalidChildSource();
  const successorIds = bundle.successor_revisions.map(row => row?.revision_id);
  if (new Set(successorIds).size !== successorIds.length
    || successorIds.some(id => typeof id !== 'string')) invalidChildSource();
  const embedded = childSnapshot.revisions.filter(row => successorIds.includes(row.revision_id));
  if (embedded.length !== successorIds.length
    || bundle.successor_revisions.some(row => !embedded.some(saved => canonicalJson(saved) === canonicalJson(row)))) {
    invalidChildSource();
  }
  const base = clone(childSnapshot);
  delete base.analysis_snapshot_id;
  delete base.process_reference_followup;
  base.revisions = base.revisions.filter(row => !successorIds.includes(row.revision_id));
  if (base.process_reference_followup_history != null) {
    if (!Array.isArray(base.process_reference_followup_history)
      || base.process_reference_followup_history.length === 0) invalidChildSource();
    base.process_reference_followup = base.process_reference_followup_history.pop();
    if (base.process_reference_followup_history.length === 0) {
      delete base.process_reference_followup_history;
    }
  }
  const baseId = contentId('analysis-snapshot', base);
  base.analysis_snapshot_id = baseId;
  if (bundle.base_analysis_snapshot_id !== baseId
    || bundle.base_analysis_snapshot_digest !== contentId('process-reference-followup-base-snapshot', base)) {
    invalidChildSource();
  }
  try { verifyProcessReferenceFollowupBundle({ analysis_snapshot: base, bundle }); } catch {
    invalidChildSource();
  }
  verifyReferenceFollowupResult(base);
  const baseV11Ids = base.revisions.filter(row => row.reference_followup_provenance?.contract_version
    === 'storylines-process-reference-followup/1.1.0').map(row => row.revision_id);
  const v11Ids = childSnapshot.revisions.filter(row => row.reference_followup_provenance?.contract_version
    === 'storylines-process-reference-followup/1.1.0').map(row => row.revision_id).sort();
  if (canonicalJson(v11Ids) !== canonicalJson([...baseV11Ids, ...successorIds].sort())) {
    invalidChildSource();
  }
  const outcomes = new Map();
  for (const successor of bundle.successor_revisions) {
    if (!Array.isArray(successor.prior_revision_ids)) invalidChildSource();
    outcomes.set(successor.candidate_id, { candidate_id: successor.candidate_id,
      prior_revision_ids: successor.prior_revision_ids });
  }
  for (const unresolved of bundle.unresolved_results) {
    if (!exactKeys(unresolved, ['candidate_id', 'prior_revision_ids', 'reason'])
      || !Array.isArray(unresolved.prior_revision_ids)
      || !['NO_EXACT_SOURCE_SUPPORT', 'AMBIGUOUS_SOURCE_SUPPORT',
        'COMPLETE_VALUE_UNAVAILABLE'].includes(unresolved.reason)
      || outcomes.has(unresolved.candidate_id)) invalidChildSource();
    outcomes.set(unresolved.candidate_id, unresolved);
  }
  if (outcomes.size !== bundle.repair_targets.length
    || bundle.repair_targets.some(target => canonicalJson(outcomes.get(target.candidate_id)?.prior_revision_ids)
      !== canonicalJson(target.current_leaf_revision_ids))) invalidChildSource();
}

function projectReferenceFollowupForPublic(snapshot) {
  if (snapshot == null) return null;
  verifyReferenceFollowupResult(snapshot);
  const bundle = snapshot.process_reference_followup;
  if (bundle == null) return null;
  const candidates = new Map(snapshot.candidates.map(row => [row.candidate_id, row]));
  return {
    schema: 'storylines-public-reference-followup/1.0.0',
    process_reference_followup_id: bundle.process_reference_followup_id,
    status: bundle.status,
    successor_revision_ids: bundle.successor_revisions.map(row => row.revision_id),
    unresolved_results: bundle.unresolved_results.map(row => {
      const candidate = candidates.get(row.candidate_id);
      if (!candidate || typeof candidate.source_unit_id !== 'string'
        || typeof candidate.evidence?.evidence_span_id !== 'string') invalidChildSource();
      return { candidate_id: row.candidate_id, prior_revision_ids: clone(row.prior_revision_ids),
        reason: row.reason, source_unit_id: candidate.source_unit_id,
        evidence_span_id: candidate.evidence.evidence_span_id };
    })
  };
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
  verifyReferenceFollowupResult(childSnapshot);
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
    let reproduced;
    try { reproduced = verifyQuotation(unit, evidence.quotation); } catch { invalidChildSource(); }
    if (exact !== evidence.quotation || canonicalJson(reproduced) !== canonicalJson(evidence)) {
      invalidChildSource();
    }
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
  const boundEvidenceById = new Map();
  const bindEvidence = evidence => {
    if (!evidence?.evidence_span_id) return;
    const values = boundEvidenceById.get(evidence.evidence_span_id) || new Set();
    values.add(canonicalJson(evidence));
    boundEvidenceById.set(evidence.evidence_span_id, values);
  };
  for (const candidate of candidates.values()) {
    [candidate.evidence, ...(candidate.supporting_evidence || [])].forEach(bindEvidence);
  }
  for (const reference of references.values()) bindEvidence(reference.evidence);
  const revisionRows = childSnapshot.revisions || [];
  const revisions = new Map(revisionRows.map(row => [row.revision_id, row]));
  if (revisions.size !== revisionRows.length) invalidChildSource();
  for (const revision of revisionRows) {
    const provenance = revision.reference_followup_provenance;
    if (provenance == null) continue;
    const candidate = candidates.get(revision.candidate_id);
    if (provenance.contract_version === 'storylines-process-reference-followup/1.1.0') {
      if (!candidate || revision.review_state !== 'PROPOSED'
        || !Object.hasOwn(revision, 'prior_revision_ids')
        || revision.revision_id !== contentAddress('revision', 'revision_id', revision)
        || Object.keys(provenance).sort().join(',')
          !== 'bound_parent_revision_ids,contract_version,editable_fields,evidence,field_evidence,reference_candidate_ids,reference_followup_profile,required_evidence'
        || canonicalJson(provenance.reference_followup_profile)
          !== canonicalJson(REFERENCE_FOLLOWUP_PROFILE_V1_1)
        || canonicalJson(provenance.bound_parent_revision_ids) !== canonicalJson(revision.prior_revision_ids)
        || canonicalJson(provenance.field_evidence) !== canonicalJson(revision.field_evidence)
        || !Array.isArray(provenance.editable_fields) || provenance.editable_fields.length === 0
        || !Array.isArray(provenance.reference_candidate_ids)
        || provenance.reference_candidate_ids.includes(revision.candidate_id)
        || provenance.reference_candidate_ids.some(id => !candidates.has(id))
        || !Array.isArray(provenance.required_evidence)
        || !Array.isArray(provenance.evidence) || !Array.isArray(revision.evidence_span_ids)) {
        invalidChildSource();
      }
      for (const required of provenance.required_evidence) {
        const shapes = boundEvidenceById.get(required?.evidence_span_id);
        if (!shapes || shapes.size !== 1 || !shapes.has(canonicalJson(required))) invalidChildSource();
      }
      const provenanceEvidenceIds = new Set();
      const provenanceEvidenceById = new Map();
      for (const evidence of provenance.evidence) {
        verifyEvidence(evidence, null);
        if (provenanceEvidenceIds.has(evidence.evidence_span_id)
          || !revision.evidence_span_ids.includes(evidence.evidence_span_id)) invalidChildSource();
        provenanceEvidenceIds.add(evidence.evidence_span_id);
        provenanceEvidenceById.set(evidence.evidence_span_id, evidence);
        evidenceIds.add(evidence.evidence_span_id);
      }
      let proposedValue;
      try {
        proposedValue = validateProcessValueForProfile(childSnapshot.extraction_profile,
          candidate.concept_id, revision.proposed_value);
      } catch { invalidChildSource(); }
      if (canonicalJson(proposedValue) !== canonicalJson(revision.proposed_value)
        || Object.keys(revision.field_evidence || {}).sort().join(',')
          !== Object.keys(revision.proposed_value).sort().join(',')
        || [...new Set(provenance.editable_fields)].sort().join(',')
          !== provenance.editable_fields.join(',')
        || provenance.editable_fields.some(field => !Object.hasOwn(revision.proposed_value, field))
        || [...new Set(provenance.reference_candidate_ids)].sort().join(',')
          !== provenance.reference_candidate_ids.join(',')) invalidChildSource();
      const priorOwners = [...provenance.required_evidence,
        ...provenance.reference_candidate_ids.flatMap(id => {
          const endpoint = candidates.get(id);
          return [endpoint.evidence, ...(endpoint.supporting_evidence || [])];
        })];
      const expectedContext = {};
      const usedEvidenceIds = new Set();
      for (const [field, fieldEvidence] of Object.entries(revision.field_evidence)) {
        const value = revision.proposed_value[field];
        const empty = value == null || (Array.isArray(value) && value.length === 0);
        if (!['CURRENT_EVIDENCE', 'PRIOR_CONTEXT'].includes(fieldEvidence?.origin)
          || !Array.isArray(fieldEvidence.evidence_span_ids)
          || [...new Set(fieldEvidence.evidence_span_ids)].sort().join(',')
            !== fieldEvidence.evidence_span_ids.join(',')
          || empty !== (fieldEvidence.evidence_span_ids.length === 0)) invalidChildSource();
        for (const id of fieldEvidence.evidence_span_ids) {
          usedEvidenceIds.add(id);
          const item = provenanceEvidenceById.get(id);
          const current = item && item.source_unit_id === candidate.evidence.source_unit_id
            && item.start_byte >= candidate.evidence.start_byte
            && item.end_byte <= candidate.evidence.end_byte;
          const prior = item && priorOwners.some(owner => item.source_unit_id === owner.source_unit_id
            && item.start_byte >= owner.start_byte && item.end_byte <= owner.end_byte);
          if (!item || (fieldEvidence.origin === 'CURRENT_EVIDENCE' ? !current : !prior)) {
            invalidChildSource();
          }
        }
        if (fieldEvidence.origin === 'PRIOR_CONTEXT') {
          expectedContext[field] = fieldEvidence.evidence_span_ids;
        }
      }
      if (canonicalJson(expectedContext) !== canonicalJson(revision.context_field_support)) {
        invalidChildSource();
      }
      if (canonicalJson([...usedEvidenceIds].sort())
          !== canonicalJson([...provenanceEvidenceIds].sort())
        || canonicalJson([...new Set([candidate.evidence.evidence_span_id,
          ...usedEvidenceIds])].sort())
          !== canonicalJson(revision.evidence_span_ids)) invalidChildSource();
      const parents = revision.prior_revision_ids.map(id => revisions.get(id));
      if (parents.some(parent => parent.occurrence_id !== revision.occurrence_id)) invalidChildSource();
      for (const field of Object.keys(revision.proposed_value)
        .filter(field => !provenance.editable_fields.includes(field))) {
        if (parents.some(parent => canonicalJson(parent.proposed_value[field])
            !== canonicalJson(parents[0].proposed_value[field]))
          || canonicalJson(revision.proposed_value[field])
            !== canonicalJson(parents[0].proposed_value[field])) invalidChildSource();
      }
      for (const [field, value] of Object.entries(revision.proposed_value)) {
        for (const referenceValue of candidateReferences(value)) {
          const endpoint = candidates.get(referenceValue.candidate_id);
          const fieldEvidence = revision.field_evidence?.[field];
          if (Object.keys(referenceValue).sort().join(',')
              !== 'candidate_id,concept_id,evidence_span_id,kind'
            || !endpoint || endpoint.concept_id !== referenceValue.concept_id
            || !provenance.reference_candidate_ids.includes(referenceValue.candidate_id)
            || endpoint.evidence.evidence_span_id !== referenceValue.evidence_span_id
            || fieldEvidence?.origin !== 'PRIOR_CONTEXT'
            || !fieldEvidence.evidence_span_ids.includes(referenceValue.evidence_span_id)
            || !provenanceEvidenceIds.has(referenceValue.evidence_span_id)) invalidChildSource();
        }
      }
      provenance.evidence.forEach(bindEvidence);
      continue;
    }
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
    provenanceEvidence.forEach(evidence => {
      evidenceIds.add(evidence.evidence_span_id);
      bindEvidence(evidence);
    });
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
    let parents;
    try { parents = revisionParents(revision); } catch { invalidChildSource(); }
    if (parents.length === 0) {
      const expectedBaseId = contentId('revision', {
        occurrence_id: revision.occurrence_id,
        proposed_value: revision.proposed_value,
        evidence_span_id: revision.evidence_span_id,
        producer_model_run_id: revision.producer_model_run_id,
        disposition: revision.disposition,
        disposition_reason: revision.disposition_reason,
        review_state: revision.review_state
      });
      if (!exactKeys(revision, BASE_REVISION_FIELDS)
        || revision.revision_id !== expectedBaseId) invalidChildSource();
    } else if (Object.hasOwn(revision, 'prior_revision_ids')) {
      if (parents.some(parentId => revisions.get(parentId)?.candidate_id !== revision.candidate_id)) {
        invalidChildSource();
      }
    } else if (revision.prior_revision_id != null) {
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
  for (const candidateId of candidates.keys()) {
    let lineage;
    try { lineage = analyseRevisionLineage(revisionRows, candidateId); } catch { invalidChildSource(); }
    const rows = revisionRows.filter(row => row.candidate_id === candidateId);
    const currentLeaves = new Set([lineage.bases[0].revision_id]);
    for (const row of rows) {
      if (row === lineage.bases[0]) continue;
      let parents;
      try { parents = revisionParents(row); } catch { invalidChildSource(); }
      if (Object.hasOwn(row, 'prior_revision_ids')
        && canonicalJson([...currentLeaves].sort()) !== canonicalJson(parents)) invalidChildSource();
      parents.forEach(id => currentLeaves.delete(id));
      currentLeaves.add(row.revision_id);
    }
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

module.exports = { prepareChildWorkspaceInstallation, projectReferenceFollowupForPublic,
  verifyReferenceFollowupResult };
