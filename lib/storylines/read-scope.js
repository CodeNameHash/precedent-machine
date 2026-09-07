'use strict';

const { isDeepStrictEqual } = require('node:util');
const { contentId } = require('./phase0-analysis');
const { sha256 } = require('./utf8-coordinates');
const { assertCandidateExclusion, assertCandidateExclusionCoverage, candidateExclusionEvidenceSpanIds }
  = require('./phase1a-candidate-exclusion');

const READ_SCOPE_SCHEMA = 'storylines-read-scope/1.0.0';
const MAX_CONTEXT_SIDE_BYTES = 8192;
const ACCEPTED_REVISION_FIELDS = Object.freeze(['candidate_id', 'concept_id', 'evidence_span_id',
  'evidence_span_ids', 'occurrence_id', 'revision_id', 'value']);
const BASE_REVISION_FIELDS = Object.freeze(['candidate_id', 'disposition', 'disposition_reason',
  'evidence_span_id', 'occurrence_id', 'producer_model_run_id', 'proposed_value', 'review_state',
  'revision_id']);
const EXCLUDED_ITEM_FIELDS = Object.freeze(['candidate_id', 'concept_id', 'disposition',
  'disposition_reason', 'occurrence_id', 'review_state']);
const TRUST_FIELDS = Object.freeze(['admission_set_id', 'confirmed_coverage',
  'coverage_confirmation_ids', 'excluded_items', 'execution_coverage', 'failed_source_unit_ids',
  'source_gaps', 'trust_envelope_id', 'analysis_snapshot_id']);
const SELECTED_TRUST_FIELDS = Object.freeze([...TRUST_FIELDS, 'human_review_scope', 'source_scope']);
const RELEASE_FIELDS = Object.freeze(['analysis_snapshot_id', 'parent_release_id', 'published_at',
  'published_by', 'release_state', 'reviewed_snapshot_id', 'storyline_release_id', 'transaction_id']);

function clone(value) {
  return value == null ? value : JSON.parse(JSON.stringify(value));
}

function requiredId(value, code) {
  if (typeof value !== 'string' || value.trim().length === 0) throw new Error(code);
}

function exactKeys(value, fields) {
  return value && typeof value === 'object' && !Array.isArray(value)
    && Object.keys(value).sort().join('\0') === [...fields].sort().join('\0');
}

function isNonblankString(value) {
  return typeof value === 'string' && value.trim().length > 0;
}

function isStringArray(value) {
  return Array.isArray(value) && value.every(isNonblankString);
}

function assertReadScope(scope) {
  if (!scope || typeof scope !== 'object' || Array.isArray(scope)) throw new Error('READ_SCOPE_INVALID');
  const keys = Object.keys(scope);
  if (keys.length !== 1 || !['analysis_run_id', 'storyline_release_id'].includes(keys[0])) {
    throw new Error('READ_SCOPE_INVALID');
  }
  requiredId(scope[keys[0]], 'READ_SCOPE_INVALID');
  return keys[0] === 'analysis_run_id' ? 'ANALYSIS_RUN' : 'STORYLINE_RELEASE';
}

function withoutId(value, field) {
  const copy = clone(value);
  delete copy[field];
  return copy;
}

function assertSnapshotIdentity(snapshot) {
  if (!snapshot || !Array.isArray(snapshot.documents) || !Array.isArray(snapshot.source_units)
    || !Array.isArray(snapshot.candidates) || !Array.isArray(snapshot.revisions)
    || !Array.isArray(snapshot.occurrences) || !Array.isArray(snapshot.links)
    || snapshot.analysis_snapshot_id !== contentId('analysis-snapshot',
      withoutId(snapshot, 'analysis_snapshot_id'))) {
    throw new Error('READ_SCOPE_ANALYSIS_SNAPSHOT_IDENTITY_INVALID');
  }
}

function assertUniqueIds(rows, field) {
  const ids = rows.map(row => row?.[field]);
  if (ids.some(id => typeof id !== 'string' || id.trim().length === 0)
    || new Set(ids).size !== ids.length) {
    throw new Error('READ_SCOPE_ANALYSIS_SNAPSHOT_STRUCTURE_INVALID');
  }
}

function exactOccurrence(rows, id, code) {
  const matches = rows.filter(row => row?.occurrence_id === id);
  if (matches.length === 0 || matches.some(row => !isDeepStrictEqual(row, matches[0]))) {
    throw new Error(code);
  }
  return matches[0];
}

function assertOccurrenceRows(rows) {
  const ids = rows.map(row => row?.occurrence_id);
  if (ids.some(id => typeof id !== 'string' || id.trim().length === 0)) {
    throw new Error('READ_SCOPE_ANALYSIS_SNAPSHOT_STRUCTURE_INVALID');
  }
  for (const id of new Set(ids)) {
    exactOccurrence(rows, id, 'READ_SCOPE_ANALYSIS_SNAPSHOT_STRUCTURE_INVALID');
  }
}

function assertSnapshotStructure(snapshot) {
  assertUniqueIds(snapshot.documents, 'document_id');
  assertUniqueIds(snapshot.source_units, 'source_unit_id');
  assertUniqueIds(snapshot.candidates, 'candidate_id');
  assertOccurrenceRows(snapshot.occurrences);
  assertUniqueIds(snapshot.revisions, 'revision_id');
  if (snapshot.candidate_exclusions != null) {
    if (!Array.isArray(snapshot.candidate_exclusions)) {
      throw new Error('READ_SCOPE_ANALYSIS_SNAPSHOT_STRUCTURE_INVALID');
    }
    assertUniqueIds(snapshot.candidate_exclusions, 'candidate_exclusion_id');
    const sources = new Map(snapshot.source_units.map(row => [row.source_unit_id, row]));
    const allowedPriorEvidenceSpanIds = snapshot.candidates.flatMap(candidate => [
      candidate.evidence?.evidence_span_id,
      ...(candidate.supporting_evidence || []).map(evidence => evidence.evidence_span_id)
    ]).concat((snapshot.unresolved_references || []).filter(row => row.evidence_role !== 'CONTEXT_ONLY'
      && row.evidence?.verification_state === 'EXACT_UNIQUE_MATCH').map(row => row.evidence.evidence_span_id));
    for (const exclusion of snapshot.candidate_exclusions) {
      try {
        assertCandidateExclusion({ exclusion, source_unit: sources.get(exclusion.source_unit_id),
          extraction_profile: snapshot.extraction_profile,
          allowed_prior_evidence_span_ids: allowedPriorEvidenceSpanIds });
      } catch {
        throw new Error('READ_SCOPE_ANALYSIS_SNAPSHOT_STRUCTURE_INVALID');
      }
    }
    try {
      assertCandidateExclusionCoverage({ candidate_exclusions: snapshot.candidate_exclusions,
        semantic_coverage: snapshot.semantic_coverage });
    } catch {
      throw new Error('READ_SCOPE_ANALYSIS_SNAPSHOT_STRUCTURE_INVALID');
    }
    if (snapshot.trust_envelope?.semantic_coverage_state !== 'PARTIAL'
      || JSON.stringify(snapshot.trust_envelope.candidate_exclusion_ids)
        !== JSON.stringify(snapshot.candidate_exclusions.map(row => row.candidate_exclusion_id))) {
      throw new Error('READ_SCOPE_ANALYSIS_SNAPSHOT_STRUCTURE_INVALID');
    }
  }
  const revisions = new Map(snapshot.revisions.map(revision => [revision.revision_id, revision]));
  for (const revision of snapshot.revisions) {
    const candidate = exactRecord(snapshot.candidates, 'candidate_id', revision.candidate_id,
      'READ_SCOPE_ANALYSIS_SNAPSHOT_STRUCTURE_INVALID');
    const occurrence = exactOccurrence(snapshot.occurrences, revision.occurrence_id,
      'READ_SCOPE_ANALYSIS_SNAPSHOT_STRUCTURE_INVALID');
    if (candidate.concept_id !== occurrence.concept_id
      || candidate.document_id !== occurrence.document_id
      || candidate.source_unit_id !== occurrence.source_unit_id
      || revision.evidence_span_id !== candidate.evidence?.evidence_span_id) {
      throw new Error('READ_SCOPE_ANALYSIS_SNAPSHOT_STRUCTURE_INVALID');
    }
    if (revision.prior_revision_id == null) {
      if (!exactKeys(revision, BASE_REVISION_FIELDS)
        || revision.revision_id !== contentId('revision', {
          occurrence_id: revision.occurrence_id,
          proposed_value: revision.proposed_value,
          evidence_span_id: revision.evidence_span_id,
          producer_model_run_id: revision.producer_model_run_id,
          disposition: revision.disposition,
          disposition_reason: revision.disposition_reason,
          review_state: revision.review_state
        })) throw new Error('READ_SCOPE_ANALYSIS_REVISION_IDENTITY_INVALID');
    } else {
      const prior = revisions.get(revision.prior_revision_id);
      const reference = (snapshot.unresolved_references || [])
        .find(row => row.unresolved_reference_id === revision.unresolved_reference_id);
      if (revision.revision_id !== contentId('revision', withoutId(revision, 'revision_id'))
        || !prior || prior.candidate_id !== revision.candidate_id || !reference
        || revision.unresolved_reference_evidence_span_id !== reference.evidence?.evidence_span_id
        || !revisionEvidenceIds(revision).includes(reference.evidence.evidence_span_id)) {
        throw new Error('READ_SCOPE_ANALYSIS_REVISION_IDENTITY_INVALID');
      }
    }
    revisionEvidenceIds(revision).forEach(id => uniqueEvidence(snapshot, id));
  }
}

function assertManifestIdentity(manifest) {
  if (manifest == null) return;
  if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest)
    || manifest.section_manifest_id !== contentId('ordered-section-manifest',
      withoutId(manifest, 'section_manifest_id'))) {
    throw new Error('READ_SCOPE_SECTION_MANIFEST_IDENTITY_INVALID');
  }
}

function expectedAnalysisRunId(run) {
  const profile = run.extraction_profile;
  if (!profile || typeof profile.version !== 'string') return null;
  const body = {
    contract_version: run.contract_version,
    transaction_id: run.transaction_id,
    admission_set_id: run.admission_set_id,
    extraction_profile_id: run.extraction_profile_id,
    idempotency_key: run.idempotency_key,
    ...(run.source_bundle_id == null ? {} : { source_bundle_id: run.source_bundle_id }),
    ...(run.ordered_section == null ? {} : { ordered_section: run.ordered_section }),
    extraction_profile_version: profile.version,
    extraction_profile_digest: contentId('extraction-profile', profile),
    occurrence_identity_version: run.occurrence_identity_version,
    ...(run.section_manifest?.section_manifest_id
      ? { section_manifest_id: run.section_manifest.section_manifest_id } : {})
  };
  return contentId('analysis-run', body);
}

function assertRunIdentity(run, requestedId) {
  assertManifestIdentity(run?.section_manifest);
  if (!run || run.analysis_run_id !== requestedId
    || run.extraction_profile?.profile_id !== run.extraction_profile_id
    || (run.extraction_profile?.occurrence_identity_version != null
      && run.extraction_profile.occurrence_identity_version !== run.occurrence_identity_version)
    || expectedAnalysisRunId(run) !== requestedId
    || !['queued', 'running', 'partial', 'failed', 'ready'].includes(run.status)) {
    throw new Error('READ_SCOPE_ANALYSIS_RUN_IDENTITY_INVALID');
  }
}

function candidateEvidenceIds(candidate) {
  return [...new Set([candidate.evidence?.evidence_span_id,
    ...(candidate.supporting_evidence || []).map(row => row?.evidence_span_id)].filter(Boolean))].sort();
}

function candidateScopedEvidenceIds(snapshot, candidate) {
  return [...new Set([
    ...candidateEvidenceIds(candidate),
    ...snapshot.revisions.filter(row => row.candidate_id === candidate.candidate_id)
      .flatMap(revisionEvidenceIds)
  ])].sort();
}

function revisionEvidenceIds(revision) {
  return [...new Set([revision.evidence_span_id,
    ...(Array.isArray(revision.evidence_span_ids) ? revision.evidence_span_ids : [])]
    .filter(Boolean))].sort();
}

function evidenceRecords(snapshot) {
  return snapshot.candidates.flatMap(candidate => [candidate.evidence,
    ...(candidate.supporting_evidence || [])])
    .concat((snapshot.unresolved_references || []).map(row => row.evidence))
    .concat((snapshot.links || []).map(row => row.relation_evidence))
    .concat((snapshot.candidate_exclusions || []).map(row => row.evidence))
    .filter(Boolean);
}

function exactRecord(rows, field, id, code) {
  const matches = rows.filter(row => row?.[field] === id);
  if (matches.length !== 1) throw new Error(code);
  return matches[0];
}

function uniqueEvidence(snapshot, evidenceSpanId) {
  const rows = evidenceRecords(snapshot).filter(row => row.evidence_span_id === evidenceSpanId);
  const unique = [...new Map(rows.map(row => [JSON.stringify(row), row])).values()];
  if (unique.length !== 1) throw new Error('READ_SCOPE_EVIDENCE_IDENTITY_INVALID');
  const evidence = unique[0];
  if (evidence.verification_state !== 'EXACT_UNIQUE_MATCH'
    || evidence.evidence_span_id !== contentId('evidence-span', withoutId(evidence, 'evidence_span_id'))) {
    throw new Error('READ_SCOPE_EVIDENCE_IDENTITY_INVALID');
  }
  return evidence;
}

function analysisProjection(scope, run, snapshot) {
  if (snapshot) assertSnapshotStructure(snapshot);
  const evidenceSpanIds = snapshot ? [...new Set([
    ...snapshot.candidates.flatMap(candidateEvidenceIds),
    ...snapshot.revisions.flatMap(revisionEvidenceIds),
    ...(snapshot.candidate_exclusions || []).flatMap(candidateExclusionEvidenceSpanIds)
  ])].sort() : [];
  evidenceSpanIds.forEach(id => uniqueEvidence(snapshot, id));
  return {
    schema: READ_SCOPE_SCHEMA,
    read_scope: clone(scope),
    scope_kind: 'ANALYSIS_RUN',
    transaction_id: run.transaction_id,
    analysis_snapshot_id: snapshot?.analysis_snapshot_id || null,
    status: run.status,
    release: null,
    facts: [],
    proposals: snapshot ? snapshot.candidates.map(candidate => ({
      candidate_id: candidate.candidate_id,
      concept_id: candidate.concept_id,
      value: clone(candidate.value),
      disposition: candidate.disposition,
      review_state: candidate.review_state,
      evidence_span_ids: [...new Set([
        ...candidateScopedEvidenceIds(snapshot, candidate)
      ])].sort(),
      revisions: snapshot.revisions.filter(row => row.candidate_id === candidate.candidate_id).map(clone)
    })) : [],
    ...(snapshot?.candidate_exclusions?.length > 0 ? {
      candidate_exclusions: snapshot.candidate_exclusions.map(exclusion => ({
        candidate_exclusion_id: exclusion.candidate_exclusion_id,
        output_candidate_index: exclusion.output_candidate_index,
        concept_id: exclusion.concept_id,
        validation_error: exclusion.validation_error,
        validation_stage: exclusion.validation_stage,
        raw_value: clone(exclusion.raw_candidate.value),
        evidence_span_id: exclusion.evidence.evidence_span_id,
        evidence_span_ids: candidateExclusionEvidenceSpanIds(exclusion),
        source_unit_id: exclusion.source_unit_id,
        candidate_identity_state: exclusion.candidate_identity_state,
        occurrence_identity_state: exclusion.occurrence_identity_state,
        source_audit_scope: exclusion.source_audit_scope
      })),
      semantic_coverage: clone(snapshot.semantic_coverage)
    } : {}),
    execution_coverage: clone(snapshot?.execution_coverage || null),
    trust: clone(snapshot?.trust_envelope || null),
    evidence_span_ids: evidenceSpanIds
  };
}

function assertReleaseChain(entry, requestedId) {
  if (!entry || entry.state?.schema !== 'storylines-phase1b-review-store/1.0.0') {
    throw new Error('READ_SCOPE_RELEASE_NOT_FOUND');
  }
  const state = entry.state;
  const snapshot = state.analysis_snapshot;
  assertSnapshotIdentity(snapshot);
  assertSnapshotStructure(snapshot);
  if (entry.analysis_snapshot_id !== snapshot.analysis_snapshot_id) {
    throw new Error('READ_SCOPE_RELEASE_LOCATION_INVALID');
  }
  const release = state.releases?.[requestedId];
  if (!exactKeys(release, RELEASE_FIELDS) || release.storyline_release_id !== requestedId
    || release.release_state !== 'REVIEWED'
    || ![release.storyline_release_id, release.transaction_id, release.analysis_snapshot_id,
      release.reviewed_snapshot_id, release.published_by, release.published_at].every(isNonblankString)
    || (release.parent_release_id !== null && !isNonblankString(release.parent_release_id))
    || release.storyline_release_id !== contentId('storyline-release',
      withoutId(release, 'storyline_release_id'))
    || release.analysis_snapshot_id !== snapshot.analysis_snapshot_id
    || release.transaction_id !== snapshot.transaction_id) {
    throw new Error('READ_SCOPE_RELEASE_IDENTITY_INVALID');
  }
  const reviewed = state.reviewed_snapshots?.[release.reviewed_snapshot_id];
  if (!reviewed || reviewed.reviewed_snapshot_id !== contentId('reviewed-snapshot',
    withoutId(reviewed, 'reviewed_snapshot_id'))
    || reviewed.reviewed_snapshot_id !== release.reviewed_snapshot_id
    || reviewed.analysis_snapshot_id !== snapshot.analysis_snapshot_id
    || reviewed.admission_set_id !== snapshot.admission_set_id) {
    throw new Error('READ_SCOPE_REVIEWED_SNAPSHOT_IDENTITY_INVALID');
  }
  const trust = state.trust_envelopes?.[reviewed.trust_envelope_id];
  if (!trust || trust.trust_envelope_id !== contentId('trust-envelope',
    withoutId(trust, 'trust_envelope_id'))
    || trust.trust_envelope_id !== reviewed.trust_envelope_id
    || trust.analysis_snapshot_id !== snapshot.analysis_snapshot_id
    || trust.admission_set_id !== snapshot.admission_set_id) {
    throw new Error('READ_SCOPE_TRUST_ENVELOPE_IDENTITY_INVALID');
  }
  if (!Array.isArray(reviewed.accepted_revisions) || !Array.isArray(trust.excluded_items)) {
    throw new Error('READ_SCOPE_RELEASE_STRUCTURE_INVALID');
  }
  assertTrustStructure(trust);
  for (const accepted of reviewed.accepted_revisions) {
    const candidate = exactRecord(snapshot.candidates, 'candidate_id', accepted.candidate_id,
      'READ_SCOPE_ACCEPTED_REVISION_INVALID');
    const occurrence = exactOccurrence(snapshot.occurrences, accepted.occurrence_id,
      'READ_SCOPE_ACCEPTED_REVISION_INVALID');
    const candidateEvidence = new Set(candidateScopedEvidenceIds(snapshot, candidate));
    const hasEvidenceSet = Object.hasOwn(accepted, 'evidence_span_ids');
    const acceptedEvidence = hasEvidenceSet ? accepted.evidence_span_ids : [accepted.evidence_span_id];
    const legacyFields = ACCEPTED_REVISION_FIELDS.filter(field => field !== 'evidence_span_ids');
    if (!(exactKeys(accepted, ACCEPTED_REVISION_FIELDS) || exactKeys(accepted, legacyFields))
      || !candidate || !occurrence || candidate.concept_id !== accepted.concept_id
      || occurrence.concept_id !== accepted.concept_id
      || !snapshot.revisions.some(revision => revision.candidate_id === accepted.candidate_id
        && revision.occurrence_id === accepted.occurrence_id)
      || ![accepted.candidate_id, accepted.concept_id, accepted.evidence_span_id,
        accepted.occurrence_id, accepted.revision_id].every(isNonblankString)
      || !Array.isArray(acceptedEvidence) || acceptedEvidence.length === 0
      || !acceptedEvidence.every(isNonblankString)
      || !acceptedEvidence.includes(accepted.evidence_span_id)
      || acceptedEvidence.some(id => !candidateEvidence.has(id))) {
      throw new Error('READ_SCOPE_ACCEPTED_REVISION_INVALID');
    }
    acceptedEvidence.forEach(id => uniqueEvidence(snapshot, id));
  }
  assertSelectedReviewRelease(state, snapshot, reviewed, trust);
  return { state, snapshot, release, reviewed, trust };
}

function assertTrustStructure(trust) {
  const executionFields = ['failed_source_unit_ids', 'processed_source_unit_ids', 'source_gaps', 'status'];
  const coverageFields = ['concept_id', 'coverage_state', 'governed_source_unit_ids', 'sec_cutoff',
    'source_roles'];
  const selectedScope = Object.hasOwn(trust || {}, 'human_review_scope');
  if (!(exactKeys(trust, TRUST_FIELDS) || (selectedScope && exactKeys(trust, SELECTED_TRUST_FIELDS)))
    || ![trust.trust_envelope_id, trust.analysis_snapshot_id,
      trust.admission_set_id].every(isNonblankString)
    || !exactKeys(trust.execution_coverage, executionFields)
    || !['COMPLETE', 'PARTIAL'].includes(trust.execution_coverage.status)
    || !isStringArray(trust.execution_coverage.processed_source_unit_ids)
    || !isStringArray(trust.execution_coverage.failed_source_unit_ids)
    || new Set(trust.execution_coverage.failed_source_unit_ids).size
      !== trust.execution_coverage.failed_source_unit_ids.length
    || !isStringArray(trust.coverage_confirmation_ids)
    || !Array.isArray(trust.confirmed_coverage)
    || !Array.isArray(trust.source_gaps)
    || !isStringArray(trust.failed_source_unit_ids)
    || new Set(trust.failed_source_unit_ids).size !== trust.failed_source_unit_ids.length
    || !Array.isArray(trust.execution_coverage.source_gaps)
    || !Array.isArray(trust.execution_coverage.failed_source_unit_ids)
    || !isDeepStrictEqual(trust.source_gaps, trust.execution_coverage.source_gaps)
    || !isDeepStrictEqual(trust.failed_source_unit_ids,
      trust.execution_coverage.failed_source_unit_ids)
    || (!selectedScope && (trust.source_gaps.length !== 0
      || trust.failed_source_unit_ids.length !== 0))
    || trust.confirmed_coverage.some(row => !exactKeys(row, coverageFields)
      || ![row.concept_id, row.coverage_state, row.sec_cutoff].every(isNonblankString)
      || !['PARTIAL', 'COMPLETE'].includes(row.coverage_state)
      || !isStringArray(row.source_roles) || !isStringArray(row.governed_source_unit_ids))
    || trust.excluded_items.some(row => !exactKeys(row, EXCLUDED_ITEM_FIELDS)
      || ![row.candidate_id, row.concept_id, row.disposition, row.occurrence_id,
        row.review_state].every(isNonblankString)
      || (row.disposition_reason !== null && !isNonblankString(row.disposition_reason)))) {
    throw new Error('READ_SCOPE_TRUST_ENVELOPE_STRUCTURE_INVALID');
  }
}

function sameUniqueStrings(values, expected) {
  return isStringArray(values) && new Set(values).size === values.length
    && isDeepStrictEqual([...values].sort(), [...expected].sort());
}

function assertSelectedReviewRelease(state, snapshot, reviewed, trust) {
  const provenance = reviewed.selected_review_provenance;
  const human = trust.human_review_scope;
  if (provenance === undefined && human === undefined) return;
  const provenanceFields = ['schema', 'selected_review_batch_ids', 'items'];
  const itemFields = ['candidate_id', 'review_overlay_id', 'revision_id'];
  const humanFields = ['absence_confirmed', 'carried_candidate_ids', 'coverage_state',
    'included_revision_ids', 'legal_coverage_confirmed', 'prior_outcomes',
    'qualification_effect', 'relationship_outcomes', 'schema', 'selected_excluded_candidate_ids',
    'selected_included_candidate_ids', 'selected_review_batch_id', 'unselected_candidate_ids'];
  const priorFields = ['candidate_id', 'current_review_state', 'current_revision_id',
    'outcome', 'prior_revision_id'];
  const relationshipFields = ['candidate_id', 'candidate_included', 'link_review_state',
    'related_candidate_id', 'related_candidate_included', 'relationship'];
  const candidateIds = snapshot.candidates.map(row => row.candidate_id);
  const candidateSet = new Set(candidateIds);
  if (!exactKeys(provenance, provenanceFields)
    || provenance.schema !== 'storylines-selected-review-provenance/1.0.0'
    || !isStringArray(provenance.selected_review_batch_ids)
    || provenance.selected_review_batch_ids.some(id =>
      !/^ordinary-selected-review-batch:[a-f0-9]{64}$/.test(id))
    || new Set(provenance.selected_review_batch_ids).size !== provenance.selected_review_batch_ids.length
    || !Array.isArray(provenance.items)
    || !exactKeys(human, humanFields)
    || human.schema !== 'storylines-selected-human-review-scope/1.0.0'
    || !/^ordinary-selected-review-batch:[a-f0-9]{64}$/.test(human.selected_review_batch_id || '')
    || !provenance.selected_review_batch_ids.includes(human.selected_review_batch_id)
    || human.qualification_effect !== 'NONE' || human.coverage_state !== 'PARTIAL'
    || human.legal_coverage_confirmed !== false || human.absence_confirmed !== false
    || !Array.isArray(human.prior_outcomes) || !Array.isArray(human.relationship_outcomes)
    || trust.coverage_confirmation_ids.length !== 0 || trust.confirmed_coverage.length !== 0
    || !isDeepStrictEqual(trust.execution_coverage, snapshot.execution_coverage)
    || !isDeepStrictEqual(trust.source_scope,
      snapshot.source_scope ?? snapshot.trust_envelope?.source_scope ?? null)) {
    throw new Error('READ_SCOPE_SELECTED_REVIEW_SCOPE_INVALID');
  }
  if (human.prior_outcomes.some(row => !exactKeys(row, priorFields)
    || !candidateSet.has(row.candidate_id)
    || ![row.prior_revision_id, row.current_revision_id].every(isNonblankString)
    || !['ACCEPTED', 'REJECTED', 'DEFERRED', 'PROPOSED'].includes(row.current_review_state)
    || !['CARRIED_CURRENT_ACCEPTED_REVISION', 'RECONFIRMED_BY_CURRENT_SELECTION',
      'EXCLUDED_BY_CURRENT_DECISION', 'REPLACED_BY_CURRENT_REVIEW',
      'NEEDS_REVIEW_CHANGED_REVISION'].includes(row.outcome))
    || human.relationship_outcomes.some(row => !exactKeys(row, relationshipFields)
      || !candidateSet.has(row.candidate_id) || !candidateSet.has(row.related_candidate_id)
      || typeof row.candidate_included !== 'boolean'
      || typeof row.related_candidate_included !== 'boolean'
      || !isNonblankString(row.relationship)
      || !['PROPOSED', 'ACCEPTED', 'REJECTED', 'DEFERRED'].includes(row.link_review_state))) {
    throw new Error('READ_SCOPE_SELECTED_REVIEW_SCOPE_INVALID');
  }
  const acceptedCandidates = reviewed.accepted_revisions.map(row => row.candidate_id);
  const acceptedRevisions = reviewed.accepted_revisions.map(row => row.revision_id);
  const selectedIncluded = human.selected_included_candidate_ids;
  const carried = human.carried_candidate_ids;
  const selectedExcluded = human.selected_excluded_candidate_ids;
  const unselected = human.unselected_candidate_ids;
  if (![selectedIncluded, carried, selectedExcluded, unselected]
    .every(values => isStringArray(values) && new Set(values).size === values.length)) {
    throw new Error('READ_SCOPE_SELECTED_REVIEW_SCOPE_INVALID');
  }
  const listed = [...selectedIncluded, ...carried, ...selectedExcluded, ...unselected];
  if (new Set(listed).size !== listed.length
    || !sameUniqueStrings(listed, candidateIds)
    || !sameUniqueStrings([...selectedIncluded, ...carried], acceptedCandidates)
    || !sameUniqueStrings(human.included_revision_ids, acceptedRevisions)
    || provenance.items.length !== reviewed.accepted_revisions.length
    || !sameUniqueStrings(trust.excluded_items.map(row => row.candidate_id),
      [...selectedExcluded, ...unselected])) {
    throw new Error('READ_SCOPE_SELECTED_REVIEW_SCOPE_INVALID');
  }
  const seen = new Set();
  for (const item of provenance.items) {
    const fact = reviewed.accepted_revisions.find(row => row.candidate_id === item?.candidate_id);
    const overlays = state.review_overlays.filter(row => row.review_overlay_id === item?.review_overlay_id);
    const overlay = overlays[0];
    const { review_overlay_id: overlayId, review_state: omittedState, ...overlayBody } = overlay || {};
    void omittedState;
    if (!exactKeys(item, itemFields) || seen.has(item.candidate_id)
      || !fact || fact.revision_id !== item.revision_id || overlays.length !== 1
      || overlayId !== contentId('review-overlay', overlayBody)
      || overlay.candidate_id !== item.candidate_id
      || overlay.reviewed_revision_id !== item.revision_id
      || overlay.occurrence_id !== fact.occurrence_id
      || overlay.reviewed_value == null
      || !isDeepStrictEqual(overlay.reviewed_value, fact.value)
      || overlay.evidence_span_id !== fact.evidence_span_id
      || !isDeepStrictEqual(overlay.evidence_span_ids,
        fact.evidence_span_ids || [fact.evidence_span_id])
      || overlay.review_state !== 'ACCEPTED') {
      throw new Error('READ_SCOPE_SELECTED_REVIEW_PROVENANCE_INVALID');
    }
    seen.add(item.candidate_id);
  }
}

function acceptedFactProjection(accepted) {
  return Object.fromEntries(ACCEPTED_REVISION_FIELDS.filter(field => Object.hasOwn(accepted, field))
    .map(field => [field, clone(accepted[field])]));
}

function releaseMetadataProjection(release) {
  return Object.fromEntries(RELEASE_FIELDS.map(field => [field, clone(release[field])]));
}

function releaseProjection(scope, resolved) {
  const { snapshot, release, reviewed, trust } = resolved;
  const evidenceSpanIds = [...new Set([
    ...reviewed.accepted_revisions.flatMap(row => row.evidence_span_ids || [row.evidence_span_id])
  ])].sort();
  evidenceSpanIds.forEach(id => uniqueEvidence(snapshot, id));
  return {
    schema: READ_SCOPE_SCHEMA,
    read_scope: clone(scope),
    scope_kind: 'STORYLINE_RELEASE',
    transaction_id: release.transaction_id,
    analysis_snapshot_id: snapshot.analysis_snapshot_id,
    status: 'ready',
    release: releaseMetadataProjection(release),
    facts: reviewed.accepted_revisions.map(acceptedFactProjection),
    proposals: [],
    execution_coverage: clone(trust.execution_coverage || null),
    trust: clone(trust),
    evidence_span_ids: evidenceSpanIds
  };
}

function boundedSide(value, field) {
  const selected = value == null ? 0 : value;
  if (!Number.isSafeInteger(selected) || selected < 0 || selected > MAX_CONTEXT_SIDE_BYTES) {
    throw new Error(`READ_SCOPE_${field.toUpperCase()}_INVALID`);
  }
  return selected;
}

function utf8Start(bytes, offset) {
  let selected = offset;
  while (selected < bytes.length && (bytes[selected] & 0xc0) === 0x80) selected += 1;
  return selected;
}

function utf8End(bytes, offset) {
  let selected = offset;
  while (selected > 0 && selected < bytes.length && (bytes[selected] & 0xc0) === 0x80) selected -= 1;
  return selected;
}

function isUtf8Boundary(bytes, offset) {
  return offset === 0 || offset === bytes.length || (bytes[offset] & 0xc0) !== 0x80;
}

function createStorylineReadScopeReader({ analysisStore, reviewStore, loadCanonicalSource } = {}) {
  if (!analysisStore || typeof analysisStore.getRun !== 'function'
    || typeof analysisStore.getSnapshot !== 'function') throw new Error('READ_SCOPE_ANALYSIS_STORE_REQUIRED');
  if (!reviewStore || typeof reviewStore.readByStorylineReleaseId !== 'function') {
    throw new Error('READ_SCOPE_REVIEW_STORE_REQUIRED');
  }
  if (typeof loadCanonicalSource !== 'function') throw new Error('READ_SCOPE_SOURCE_LOADER_REQUIRED');

  async function resolve(scope) {
    const kind = assertReadScope(scope);
    if (kind === 'ANALYSIS_RUN') {
      const run = await analysisStore.getRun(scope.analysis_run_id);
      if (!run) throw new Error('READ_SCOPE_ANALYSIS_RUN_NOT_FOUND');
      assertRunIdentity(run, scope.analysis_run_id);
      if (!run.analysis_snapshot_id) {
        if (run.status === 'ready') throw new Error('READ_SCOPE_READY_RUN_SNAPSHOT_REQUIRED');
        return { projection: analysisProjection(scope, run, null), snapshot: null };
      }
      const snapshot = await analysisStore.getSnapshot(run.analysis_snapshot_id);
      if (!snapshot) throw new Error('READ_SCOPE_ANALYSIS_SNAPSHOT_NOT_FOUND');
      assertSnapshotIdentity(snapshot);
      assertManifestIdentity(snapshot.section_manifest);
      if (snapshot.analysis_snapshot_id !== run.analysis_snapshot_id
        || snapshot.analysis_run_id !== run.analysis_run_id
        || snapshot.transaction_id !== run.transaction_id
        || snapshot.admission_set_id !== run.admission_set_id
        || snapshot.contract_version !== run.contract_version
        || snapshot.occurrence_identity_version !== run.occurrence_identity_version
        || contentId('read-scope-extraction-profile', snapshot.extraction_profile)
          !== contentId('read-scope-extraction-profile', run.extraction_profile)
        || contentId('read-scope-section-manifest', snapshot.section_manifest || null)
          !== contentId('read-scope-section-manifest', run.section_manifest || null)
        || (run.status === 'ready' && snapshot.status !== 'completed')
        || (run.status === 'partial' && snapshot.status !== 'partial')) {
        throw new Error('READ_SCOPE_ANALYSIS_SNAPSHOT_LINK_INVALID');
      }
      return { projection: analysisProjection(scope, run, snapshot), snapshot };
    }
    const entry = await reviewStore.readByStorylineReleaseId(scope.storyline_release_id);
    const resolved = assertReleaseChain(entry, scope.storyline_release_id);
    return { projection: releaseProjection(scope, resolved), snapshot: resolved.snapshot };
  }

  async function read(scope) {
    return clone((await resolve(scope)).projection);
  }

  async function readEvidence(scope, evidenceSpanId, options = {}) {
    requiredId(evidenceSpanId, 'READ_SCOPE_EVIDENCE_ID_REQUIRED');
    const before = boundedSide(options.before_bytes, 'before_bytes');
    const after = boundedSide(options.after_bytes, 'after_bytes');
    const { projection, snapshot } = await resolve(scope);
    if (!snapshot || !projection.evidence_span_ids.includes(evidenceSpanId)) {
      throw new Error('READ_SCOPE_EVIDENCE_NOT_ALLOWED');
    }
    const evidence = uniqueEvidence(snapshot, evidenceSpanId);
    const unit = exactRecord(snapshot.source_units, 'source_unit_id', evidence.source_unit_id,
      'READ_SCOPE_SOURCE_UNIT_IDENTITY_INVALID');
    const savedDocument = exactRecord(snapshot.documents, 'document_id', evidence.document_id,
      'READ_SCOPE_DOCUMENT_IDENTITY_INVALID');
    if (!unit || !savedDocument || unit.document_id !== savedDocument.document_id
      || !Number.isSafeInteger(unit.start_byte) || !Number.isSafeInteger(unit.end_byte)
      || !Number.isSafeInteger(evidence.start_byte) || !Number.isSafeInteger(evidence.end_byte)
      || unit.start_byte < 0 || unit.end_byte <= unit.start_byte
      || evidence.start_byte < unit.start_byte || evidence.end_byte > unit.end_byte
      || evidence.start_byte >= evidence.end_byte) {
      throw new Error('READ_SCOPE_EVIDENCE_COORDINATES_INVALID');
    }
    const loaded = await loadCanonicalSource({ snapshot: clone(snapshot), document_id: savedDocument.document_id });
    const bytes = loaded?.canonicalBytes;
    const document = loaded?.document;
    if (!Buffer.isBuffer(bytes) || !document || document.document_id !== savedDocument.document_id
      || document.canonical_sha256 !== savedDocument.canonical_sha256
      || bytes.length !== savedDocument.canonical_byte_derivation?.canonical_byte_length
      || sha256(bytes) !== savedDocument.canonical_sha256) {
      throw new Error('READ_SCOPE_SOURCE_BYTES_MISMATCH');
    }
    if (unit.end_byte > bytes.length || !isUtf8Boundary(bytes, unit.start_byte)
      || !isUtf8Boundary(bytes, unit.end_byte) || !isUtf8Boundary(bytes, evidence.start_byte)
      || !isUtf8Boundary(bytes, evidence.end_byte)) {
      throw new Error('READ_SCOPE_EVIDENCE_COORDINATES_INVALID');
    }
    const unitBytes = bytes.subarray(unit.start_byte, unit.end_byte);
    if (unitBytes.toString('utf8') !== unit.text || sha256(unitBytes) !== unit.text_sha256) {
      throw new Error('READ_SCOPE_SOURCE_UNIT_MISMATCH');
    }
    const quotationBytes = bytes.subarray(evidence.start_byte, evidence.end_byte);
    if (quotationBytes.toString('utf8') !== evidence.quotation
      || sha256(quotationBytes) !== evidence.quotation_sha256) {
      throw new Error('READ_SCOPE_EVIDENCE_BYTES_MISMATCH');
    }
    const contextStart = utf8Start(bytes, Math.max(unit.start_byte, evidence.start_byte - before));
    const contextEnd = utf8End(bytes, Math.min(unit.end_byte, evidence.end_byte + after));
    return {
      schema: 'storylines-scoped-evidence/1.0.0', read_scope: clone(scope),
      evidence_span_id: evidence.evidence_span_id, document_id: evidence.document_id,
      source_unit_id: evidence.source_unit_id, start_byte: evidence.start_byte,
      end_byte: evidence.end_byte, quotation: evidence.quotation,
      context_start_byte: contextStart, context_end_byte: contextEnd,
      context_text: bytes.subarray(contextStart, contextEnd).toString('utf8')
    };
  }

  return Object.freeze({ read, readEvidence });
}

module.exports = { MAX_CONTEXT_SIDE_BYTES, READ_SCOPE_SCHEMA,
  assertStorylineReleaseEntry: assertReleaseChain, createStorylineReadScopeReader };
