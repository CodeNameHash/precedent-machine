'use strict';

const { isDeepStrictEqual } = require('node:util');
const { contentId } = require('./phase0-analysis');
const { createOccurrenceId } = require('./phase1a-analysis');
const { sha256 } = require('./utf8-coordinates');
const { assertCandidateExclusionCoverage }
  = require('./phase1a-candidate-exclusion');
const { assertRecordedCandidateExclusion, candidateExclusionEvidenceRecords,
  candidateExclusionEvidenceSpanIds } = require('./recorded-candidate-exclusion');
const { analyseRevisionLineage, revisionParents } = require('./revision-lineage');
const { REFERENCE_FOLLOWUP_PROFILE_V1_1 } = require('./phase1c-reference-followup');
const { getProcessProfileDefinition, validateProcessValueForProfile }
  = require('./process-profile-runtime');
const { projectReferenceFollowupForPublic, verifyReferenceFollowupResult }
  = require('./phase1c-child-workspace');
const { assertAutomatedSourceCorrectionSnapshot, verifyAutomatedSourceCorrectionModelRuns }
  = require('./automated-source-correction');

const READ_SCOPE_SCHEMA = 'storylines-read-scope/1.0.0';
const READ_SCOPE_V2_SCHEMA = 'storylines-read-scope/2.0.0';
const READ_SCOPE_V3_SCHEMA = 'storylines-read-scope/3.0.0';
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
const NEGATIVE_TRUST_FIELDS = Object.freeze([...TRUST_FIELDS,
  'negative_disclosure_confirmation_ids']);
const SELECTED_NEGATIVE_TRUST_FIELDS = Object.freeze([...SELECTED_TRUST_FIELDS,
  'negative_disclosure_confirmation_ids']);
const RELEASE_FIELDS = Object.freeze(['analysis_snapshot_id', 'parent_release_id', 'published_at',
  'published_by', 'release_state', 'reviewed_snapshot_id', 'storyline_release_id', 'transaction_id']);
const LAWYER_FACT_FIELDS = Object.freeze(['admission_set_id', 'analysis_snapshot_id',
  'authored_revision_id', 'concept_id', 'effect', 'evidence_records', 'evidence_span_ids',
  'lawyer_fact_id', 'previous_lawyer_fact_head_id', 'primary_evidence_span_id',
  'prior_authored_revision_id', 'prior_lawyer_fact_id', 'reason', 'reclassified_source',
  'review_state', 'reviewed_at', 'reviewer_id', 'schema', 'selected_review_batch_id', 'value',
  'occurrence_id']);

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

function candidateReferences(value, found = []) {
  if (Array.isArray(value)) value.forEach(row => candidateReferences(row, found));
  else if (value && typeof value === 'object') {
    if (value.kind === 'CANDIDATE') found.push(value);
    else Object.values(value).forEach(row => candidateReferences(row, found));
  }
  return found;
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
  try { verifyReferenceFollowupResult(snapshot); } catch {
    throw new Error('READ_SCOPE_REFERENCE_FOLLOWUP_INVALID');
  }
  assertUniqueIds(snapshot.documents, 'document_id');
  assertUniqueIds(snapshot.source_units, 'source_unit_id');
  assertUniqueIds(snapshot.candidates, 'candidate_id');
  assertOccurrenceRows(snapshot.occurrences);
  assertUniqueIds(snapshot.revisions, 'revision_id');
  try { assertAutomatedSourceCorrectionSnapshot(snapshot); } catch {
    throw new Error('READ_SCOPE_AUTOMATED_SOURCE_CORRECTION_INVALID');
  }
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
        assertRecordedCandidateExclusion({ exclusion, snapshot, source_unit: sources.get(exclusion.source_unit_id),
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
  const boundFollowupEvidence = new Map();
  const bindFollowupEvidence = evidence => {
    if (!evidence?.evidence_span_id) return;
    const shapes = boundFollowupEvidence.get(evidence.evidence_span_id) || new Set();
    shapes.add(JSON.stringify(evidence));
    boundFollowupEvidence.set(evidence.evidence_span_id, shapes);
  };
  snapshot.candidates.forEach(row => [row.evidence,
    ...(row.supporting_evidence || [])].forEach(bindFollowupEvidence));
  (snapshot.unresolved_references || []).forEach(row => bindFollowupEvidence(row.evidence));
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
    let parents;
    try { parents = revisionParents(revision); } catch {
      throw new Error('READ_SCOPE_ANALYSIS_REVISION_IDENTITY_INVALID');
    }
    if (parents.length === 0) {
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
    } else if (Object.hasOwn(revision, 'prior_revision_ids')) {
      const provenance = revision.reference_followup_provenance;
      if (revision.revision_id !== contentId('revision', withoutId(revision, 'revision_id'))
        || provenance?.contract_version !== 'storylines-process-reference-followup/1.1.0'
        || !exactKeys(provenance, ['bound_parent_revision_ids', 'contract_version', 'editable_fields',
          'evidence', 'field_evidence', 'reference_candidate_ids', 'reference_followup_profile',
          'required_evidence'])
        || !isDeepStrictEqual(provenance.reference_followup_profile,
          REFERENCE_FOLLOWUP_PROFILE_V1_1)
        || !isDeepStrictEqual(provenance.bound_parent_revision_ids, parents)
        || !isDeepStrictEqual(provenance.field_evidence, revision.field_evidence)
        || !isStringArray(provenance.editable_fields) || provenance.editable_fields.length === 0
        || !isStringArray(provenance.reference_candidate_ids)
        || provenance.reference_candidate_ids.includes(revision.candidate_id)
        || provenance.reference_candidate_ids.some(id => !snapshot.candidates.some(row =>
          row.candidate_id === id))
        || !Array.isArray(provenance.required_evidence) || !Array.isArray(provenance.evidence)
        || provenance.evidence.some(row => !revisionEvidenceIds(revision).includes(row?.evidence_span_id))
        || parents.some(parentId => revisions.get(parentId)?.candidate_id !== revision.candidate_id)) {
        throw new Error('READ_SCOPE_ANALYSIS_REVISION_IDENTITY_INVALID');
      }
      for (const evidence of provenance.required_evidence) {
        const shapes = boundFollowupEvidence.get(evidence?.evidence_span_id);
        if (!shapes || shapes.size !== 1 || !shapes.has(JSON.stringify(evidence))) {
          throw new Error('READ_SCOPE_ANALYSIS_REVISION_IDENTITY_INVALID');
        }
      }
      for (const evidence of provenance.evidence) {
        if (!isDeepStrictEqual(uniqueEvidence(snapshot, evidence?.evidence_span_id), evidence)) {
          throw new Error('READ_SCOPE_ANALYSIS_REVISION_IDENTITY_INVALID');
        }
      }
      const evidenceById = new Map(provenance.evidence.map(row => [row.evidence_span_id, row]));
      const priorOwners = [...provenance.required_evidence,
        ...provenance.reference_candidate_ids.flatMap(id => {
          const endpoint = snapshot.candidates.find(row => row.candidate_id === id);
          return [endpoint.evidence, ...(endpoint.supporting_evidence || [])];
        })];
      let checkedValue;
      try {
        checkedValue = validateProcessValueForProfile(snapshot.extraction_profile,
          candidate.concept_id, revision.proposed_value);
      } catch { throw new Error('READ_SCOPE_ANALYSIS_REVISION_IDENTITY_INVALID'); }
      if (!isDeepStrictEqual(checkedValue, revision.proposed_value)
        || evidenceById.size !== provenance.evidence.length
        || [...new Set(provenance.editable_fields)].sort().join(',')
          !== provenance.editable_fields.join(',')
        || [...new Set(provenance.reference_candidate_ids)].sort().join(',')
          !== provenance.reference_candidate_ids.join(',')
        || Object.keys(revision.field_evidence || {}).sort().join(',')
          !== Object.keys(revision.proposed_value || {}).sort().join(',')) {
        throw new Error('READ_SCOPE_ANALYSIS_REVISION_IDENTITY_INVALID');
      }
      const expectedContext = {};
      const usedEvidenceIds = new Set();
      for (const [field, fieldEvidence] of Object.entries(revision.field_evidence)) {
        const value = revision.proposed_value[field];
        const empty = value == null || (Array.isArray(value) && value.length === 0);
        if (!['CURRENT_EVIDENCE', 'PRIOR_CONTEXT'].includes(fieldEvidence?.origin)
          || !isStringArray(fieldEvidence.evidence_span_ids)
          || new Set(fieldEvidence.evidence_span_ids).size !== fieldEvidence.evidence_span_ids.length
          || JSON.stringify(fieldEvidence.evidence_span_ids)
            !== JSON.stringify([...fieldEvidence.evidence_span_ids].sort())
          || empty !== (fieldEvidence.evidence_span_ids.length === 0)) {
          throw new Error('READ_SCOPE_ANALYSIS_REVISION_IDENTITY_INVALID');
        }
        for (const id of fieldEvidence.evidence_span_ids) {
          usedEvidenceIds.add(id);
          const item = evidenceById.get(id);
          const current = item && item.source_unit_id === candidate.evidence.source_unit_id
            && item.start_byte >= candidate.evidence.start_byte
            && item.end_byte <= candidate.evidence.end_byte;
          const prior = item && priorOwners.some(owner => item.source_unit_id === owner.source_unit_id
            && item.start_byte >= owner.start_byte && item.end_byte <= owner.end_byte);
          if (!item || (fieldEvidence.origin === 'CURRENT_EVIDENCE' ? !current : !prior)) {
            throw new Error('READ_SCOPE_ANALYSIS_REVISION_IDENTITY_INVALID');
          }
        }
        if (fieldEvidence.origin === 'PRIOR_CONTEXT') {
          expectedContext[field] = fieldEvidence.evidence_span_ids;
        }
        for (const reference of candidateReferences(value)) {
          const endpoint = snapshot.candidates.find(row => row.candidate_id === reference.candidate_id);
          if (!endpoint || !provenance.reference_candidate_ids.includes(reference.candidate_id)
            || endpoint.concept_id !== reference.concept_id
            || endpoint.evidence.evidence_span_id !== reference.evidence_span_id
            || fieldEvidence.origin !== 'PRIOR_CONTEXT'
            || !fieldEvidence.evidence_span_ids.includes(reference.evidence_span_id)) {
            throw new Error('READ_SCOPE_ANALYSIS_REVISION_IDENTITY_INVALID');
          }
        }
      }
      if (!isDeepStrictEqual(expectedContext, revision.context_field_support)
        || provenance.editable_fields.some(field => !Object.hasOwn(revision.proposed_value, field))
        || !isDeepStrictEqual([...usedEvidenceIds].sort(), [...evidenceById.keys()].sort())
        || !isDeepStrictEqual([...new Set([candidate.evidence.evidence_span_id,
          ...usedEvidenceIds])].sort(), revision.evidence_span_ids)) {
        throw new Error('READ_SCOPE_ANALYSIS_REVISION_IDENTITY_INVALID');
      }
      const parentRows = parents.map(id => revisions.get(id));
      if (parentRows.some(row => row.occurrence_id !== revision.occurrence_id)) {
        throw new Error('READ_SCOPE_ANALYSIS_REVISION_IDENTITY_INVALID');
      }
      for (const field of Object.keys(revision.proposed_value)
        .filter(field => !provenance.editable_fields.includes(field))) {
        if (parentRows.some(row => !isDeepStrictEqual(row.proposed_value[field],
          parentRows[0].proposed_value[field]))
          || !isDeepStrictEqual(revision.proposed_value[field], parentRows[0].proposed_value[field])) {
          throw new Error('READ_SCOPE_ANALYSIS_REVISION_IDENTITY_INVALID');
        }
      }
      provenance.evidence.forEach(bindFollowupEvidence);
    } else if (Object.hasOwn(revision, 'automated_source_correction_id')) {
      if (parents.length !== 1) {
        throw new Error('READ_SCOPE_ANALYSIS_REVISION_IDENTITY_INVALID');
      }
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
      Object.values(revision.reference_followup_provenance || {})
        .filter(value => value?.evidence_span_id).forEach(bindFollowupEvidence);
    }
    revisionEvidenceIds(revision).forEach(id => uniqueEvidence(snapshot, id));
  }
  for (const candidate of snapshot.candidates) {
    let lineage;
    try { lineage = analyseRevisionLineage(snapshot.revisions, candidate.candidate_id); } catch {
      throw new Error('READ_SCOPE_ANALYSIS_REVISION_IDENTITY_INVALID');
    }
    const currentLeaves = new Set([lineage.bases[0].revision_id]);
    for (const row of snapshot.revisions.filter(item => item.candidate_id === candidate.candidate_id)) {
      if (row === lineage.bases[0]) continue;
      const parents = revisionParents(row);
      if (Object.hasOwn(row, 'prior_revision_ids')
        && !isDeepStrictEqual([...currentLeaves].sort(), parents)) {
        throw new Error('READ_SCOPE_ANALYSIS_REVISION_IDENTITY_INVALID');
      }
      parents.forEach(id => currentLeaves.delete(id));
      currentLeaves.add(row.revision_id);
    }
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
    ...(run.extraction_prompt_version === undefined ? {}
      : { extraction_prompt_version: run.extraction_prompt_version }),
    ...(run.source_bundle_id == null ? {} : { source_bundle_id: run.source_bundle_id }),
    ...(run.combined_source_bundle_id == null ? {}
      : { combined_source_bundle_id: run.combined_source_bundle_id }),
    ...(run.prior_source_evidence == null ? {}
      : { prior_source_evidence: run.prior_source_evidence }),
    ...(run.persistent_source_evidence === undefined ? {}
      : { persistent_source_evidence: run.persistent_source_evidence }),
    ...(run.candidate_proof_processing === undefined ? {}
      : { candidate_proof_processing: run.candidate_proof_processing }),
    ...(run.ordered_section == null ? {} : { ordered_section: run.ordered_section }),
    ...(run.governed_source_descriptor == null ? {}
      : { governed_source_descriptor: run.governed_source_descriptor }),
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
  if (!run || Object.hasOwn(run, 'prior_source_window') || run.analysis_run_id !== requestedId
    || run.extraction_profile?.profile_id !== run.extraction_profile_id
    || (run.extraction_profile?.occurrence_identity_version != null
      && run.extraction_profile.occurrence_identity_version !== run.occurrence_identity_version)
    || expectedAnalysisRunId(run) !== requestedId
    || !['queued', 'running', 'partial', 'failed', 'ready'].includes(run.status)) {
    throw new Error('READ_SCOPE_ANALYSIS_RUN_IDENTITY_INVALID');
  }
  if (['extraction_prompt_version', 'extraction_prompt_binding', 'extraction_prompt_start_input']
    .some(key => Object.hasOwn(run, key))) {
    const input = run.extraction_prompt_start_input;
    const expectedInput = Object.fromEntries([
      'transaction_id', 'admission_set_id', 'extraction_profile_id', 'idempotency_key',
      'extraction_prompt_version', 'source_bundle_id', 'combined_source_bundle_id',
      'prior_source_evidence', 'persistent_source_evidence', 'ordered_section', 'governed_source_descriptor',
      'candidate_proof_processing'
    ].filter(key => Object.hasOwn(run, key)).map(key => [key, run[key]]));
    const relationshipProfile = run.extraction_prompt_version === '1.4.0'
      && [require('./phase2-proposal-origin-profile').PROPOSAL_ORIGIN_PROCESS_PROFILE,
        require('./phase2-reported-occurrence-profile').REPORTED_OCCURRENCE_PROCESS_PROFILE,
        require('./phase2-expanded-context-profile').EXPANDED_CONTEXT_PROCESS_PROFILE]
        .some(profile => isDeepStrictEqual(profile, run.extraction_profile));
    const recentMeetingProfile = run.extraction_prompt_version === '1.5.0'
      && [require('./phase2-recent-meeting-occurrence-profile').RECENT_MEETING_OCCURRENCE_PROCESS_PROFILE,
        require('./phase2-dedicated-meeting-owner-profile').DEDICATED_MEETING_OWNER_PROCESS_PROFILE,
        require('./phase2-premium-of-profile').PREMIUM_OF_PROCESS_PROFILE]
        .some(profile=>isDeepStrictEqual(run.extraction_profile,profile))
      && isDeepStrictEqual(run.candidate_proof_processing,
        { version: 'reported-occurrence-candidate-disposition/1', mode: 'DEVELOPMENT' });
    if ((!['1.2.0', '1.3.0'].includes(run.extraction_prompt_version) && !relationshipProfile && !recentMeetingProfile)
      || !input || typeof input !== 'object' || Array.isArray(input)
      || input.extraction_prompt_version !== run.extraction_prompt_version
      || !isDeepStrictEqual(input, expectedInput)
      || contentId('analysis-run', {
        contract_version: run.contract_version,
        ...input,
        extraction_profile_version: run.extraction_profile.version,
        extraction_profile_digest: contentId('extraction-profile', run.extraction_profile),
        occurrence_identity_version: run.occurrence_identity_version,
        section_manifest_id: run.section_manifest?.section_manifest_id
      }) !== requestedId
      || run.extraction_prompt_binding !== contentId('analysis-extraction-prompt', {
        analysis_run_id: requestedId, version: run.extraction_prompt_version
      })
      || run.extraction_profile.mode !== 'ordered-section-v1'
      || run.section_manifest?.collection_version != null) {
      throw new Error('READ_SCOPE_ANALYSIS_RUN_IDENTITY_INVALID');
    }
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
    .concat((snapshot.revisions || []).flatMap(row => {
      const provenance = row.reference_followup_provenance;
      const correctionEvidence = row.automated_source_correction_provenance?.evidence || [];
      const followupEvidence = Array.isArray(provenance?.evidence) ? provenance.evidence
        : Object.values(provenance || {}).filter(value => value?.evidence_span_id);
      return [...followupEvidence, ...correctionEvidence];
    }))
    .concat((snapshot.unresolved_references || []).map(row => row.evidence))
    .concat((snapshot.links || []).map(row => row.relation_evidence))
    .concat((snapshot.candidate_exclusions || []).flatMap(row => candidateExclusionEvidenceRecords(row, snapshot)))
    .filter(Boolean);
}

function exactRecord(rows, field, id, code) {
  const matches = rows.filter(row => row?.[field] === id);
  if (matches.length !== 1) throw new Error(code);
  return matches[0];
}

function uniqueEvidence(snapshot, evidenceSpanId, records = null) {
  const rows = (records || evidenceRecords(snapshot)).filter(row => row.evidence_span_id === evidenceSpanId);
  if (rows.length === 0 || rows.some(row => !isDeepStrictEqual(row, rows[0]))) {
    throw new Error('READ_SCOPE_EVIDENCE_IDENTITY_INVALID');
  }
  const evidence = rows[0];
  if (evidence.verification_state !== 'EXACT_UNIQUE_MATCH'
    || evidence.evidence_span_id !== contentId('evidence-span', withoutId(evidence, 'evidence_span_id'))) {
    throw new Error('READ_SCOPE_EVIDENCE_IDENTITY_INVALID');
  }
  return evidence;
}

function analysisProjection(scope, run, snapshot) {
  if (snapshot) assertSnapshotStructure(snapshot);
  const publicReferenceFollowup = snapshot?.process_reference_followup
    ? projectReferenceFollowupForPublic(snapshot) : null;
  const unresolvedFollowupCandidates = new Set(publicReferenceFollowup?.unresolved_results
    .map(row => row.candidate_id) || []);
  const evidenceSpanIds = snapshot ? [...new Set([
    ...snapshot.candidates.flatMap(candidateEvidenceIds),
    ...snapshot.revisions.flatMap(revisionEvidenceIds),
    ...(snapshot.candidate_exclusions || []).flatMap(row => candidateExclusionEvidenceSpanIds(row, snapshot))
  ])].sort() : [];
  const records = snapshot ? evidenceRecords(snapshot) : [];
  evidenceSpanIds.forEach(id => uniqueEvidence(snapshot, id, records));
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
      ...(unresolvedFollowupCandidates.has(candidate.candidate_id)
        ? { source_unit_id: candidate.source_unit_id } : {}),
      concept_id: candidate.concept_id,
      value: clone(candidate.value),
      disposition: candidate.disposition,
      review_state: candidate.review_state,
      ...(snapshot.revisions.some(row => row.candidate_id === candidate.candidate_id
        && Object.hasOwn(row, 'automated_source_correction_id')) ? {
          base_evidence_span_ids: candidateEvidenceIds(candidate)
        } : {}),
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
        evidence_span_id: (exclusion.evidence || exclusion.primary_evidence).evidence_span_id,
        evidence_span_ids: candidateExclusionEvidenceSpanIds(exclusion, snapshot),
        source_unit_id: exclusion.source_unit_id,
        candidate_identity_state: exclusion.candidate_identity_state || 'NOT_MINTED',
        occurrence_identity_state: exclusion.occurrence_identity_state || 'NOT_MINTED',
        source_audit_scope: exclusion.source_audit_scope || 'NOT_AUDITED'
      })),
      semantic_coverage: clone(snapshot.semantic_coverage)
    } : {}),
    execution_coverage: clone(snapshot?.execution_coverage || null),
    ...(publicReferenceFollowup ? { reference_followup: publicReferenceFollowup } : {}),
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
  assertAcceptedLawyerFacts(state, snapshot, reviewed);
  assertReviewedNegativeDisclosures(snapshot, reviewed, trust);
  assertSelectedReviewRelease(state, snapshot, reviewed, trust);
  return { state, snapshot, release, reviewed, trust };
}

function assertLawyerEvidenceRecord(snapshot, record) {
  const fields = ['document_id', 'end_byte', 'evidence_span_id', 'quotation', 'quotation_sha256',
    'source_unit_id', 'start_byte', 'verification_state'];
  const units = snapshot.source_units.filter(row => row.source_unit_id === record?.source_unit_id);
  const documents = snapshot.documents.filter(row => row.document_id === record?.document_id);
  if (!exactKeys(record, fields) || units.length !== 1 || documents.length !== 1
    || units[0].document_id !== record.document_id
    || !['EXACT_UNIQUE_MATCH', 'EXACT_LAWYER_SELECTED_RANGE'].includes(record.verification_state)
    || !Number.isSafeInteger(record.start_byte) || !Number.isSafeInteger(record.end_byte)
    || record.start_byte < units[0].start_byte || record.end_byte > units[0].end_byte
    || record.end_byte <= record.start_byte) {
    throw new Error('READ_SCOPE_LAWYER_FACT_EVIDENCE_INVALID');
  }
  const bytes = Buffer.from(units[0].text, 'utf8').subarray(
    record.start_byte - units[0].start_byte, record.end_byte - units[0].start_byte);
  if (!Buffer.from(record.quotation, 'utf8').equals(bytes)
    || sha256(bytes) !== record.quotation_sha256
    || record.evidence_span_id !== contentId('evidence-span', withoutId(record, 'evidence_span_id'))) {
    throw new Error('READ_SCOPE_LAWYER_FACT_EVIDENCE_INVALID');
  }
}

function assertAcceptedLawyerFacts(state, snapshot, reviewed) {
  const hasFacts = Object.hasOwn(reviewed, 'accepted_lawyer_facts');
  if (!hasFacts) {
    if ((reviewed.schema !== undefined
      && !(reviewed.schema === 'storylines-reviewed-snapshot/3.0.0'
        && Array.isArray(reviewed.accepted_negative_disclosures)))
      || reviewed.lawyer_fact_provenance !== undefined) {
      throw new Error('READ_SCOPE_LAWYER_FACT_STRUCTURE_INVALID');
    }
    return;
  }
  const facts = reviewed.accepted_lawyer_facts;
  const provenance = reviewed.lawyer_fact_provenance;
  try { require('./phase1b-review').assertLawyerFactState(state); }
  catch { throw new Error('READ_SCOPE_LAWYER_FACT_INVALID'); }
  if (!['storylines-reviewed-snapshot/2.0.0', 'storylines-reviewed-snapshot/3.0.0']
    .includes(reviewed.schema)
    || !Array.isArray(facts) || facts.length === 0 || !provenance
    || !exactKeys(provenance, ['schema', 'lawyer_fact_head_id', 'items'])
    || provenance.schema !== 'storylines-lawyer-authored-fact-provenance/1.0.0'
    || !isNonblankString(provenance.lawyer_fact_head_id)
    || !Array.isArray(provenance.items) || provenance.items.length !== facts.length) {
    throw new Error('READ_SCOPE_LAWYER_FACT_STRUCTURE_INVALID');
  }
  const seenFacts = new Set();
  const seenOccurrences = new Set();
  for (const fact of facts) {
    const body = withoutId(fact, 'lawyer_fact_id');
    const item = provenance.items.find(row => row?.lawyer_fact_id === fact?.lawyer_fact_id);
    const primary = (fact.evidence_records || []).find(row =>
      row.evidence_span_id === fact.primary_evidence_span_id);
    const sourceBinding = fact.reclassified_source;
    const revisionBody = { occurrence_id: fact.occurrence_id,
      prior_authored_revision_id: fact.prior_authored_revision_id,
      value: fact.value, primary_evidence_span_id: fact.primary_evidence_span_id,
      evidence_span_ids: fact.evidence_span_ids, reviewer_id: fact.reviewer_id,
      reviewed_at: fact.reviewed_at, reason: fact.reason };
    const factBody = withoutId(fact, 'lawyer_fact_id');
    let occurrenceId = null;
    try {
      if (snapshot.extraction_profile?.profile_id) {
        validateProcessValueForProfile(snapshot.extraction_profile, fact.concept_id, fact.value);
      }
      occurrenceId = createOccurrenceId({ concept_id: fact.concept_id, value: fact.value,
        document_id: primary.document_id, source_unit_id: primary.source_unit_id,
        evidence: { ...primary, verification_state: 'EXACT_UNIQUE_MATCH' } },
      snapshot.extraction_profile?.occurrence_identity_version || '1.0.0',
      snapshot.extraction_profile);
    } catch { throw new Error('READ_SCOPE_LAWYER_FACT_INVALID'); }
    if (!exactKeys(fact, LAWYER_FACT_FIELDS)
      || fact.schema !== 'storylines-lawyer-authored-fact/1.0.0'
      || fact.analysis_snapshot_id !== snapshot.analysis_snapshot_id
      || fact.admission_set_id !== snapshot.admission_set_id || fact.review_state !== 'ACCEPTED'
      || fact.lawyer_fact_id !== contentId('lawyer-authored-fact', body)
      || fact.authored_revision_id !== contentId('lawyer-authored-revision', revisionBody)
      || fact.occurrence_id !== occurrenceId
      || seenFacts.has(fact.lawyer_fact_id) || seenOccurrences.has(fact.occurrence_id)
      || !Array.isArray(fact.evidence_span_ids) || fact.evidence_span_ids.length === 0
      || !Array.isArray(fact.evidence_records)
      || !sameUniqueStrings(fact.evidence_span_ids,
        (fact.evidence_records || []).map(row => row.evidence_span_id))
      || !fact.evidence_span_ids.includes(fact.primary_evidence_span_id)
      || !exactKeys(item, ['lawyer_fact_id', 'authored_revision_id', 'selected_review_batch_id'])
      || item.authored_revision_id !== fact.authored_revision_id
      || item.selected_review_batch_id !== fact.selected_review_batch_id
      || !['ADD_MISSING_FACT', 'RECLASSIFY_FINDING', 'REVISE_AUTHORED_FACT'].includes(fact.effect)
      || (sourceBinding !== null && (!exactKeys(sourceBinding,
        ['candidate_id', 'revision_id', 'value_id', 'concept_id'])
        || !snapshot.candidates.some(row => row.candidate_id === sourceBinding.candidate_id
          && row.concept_id === sourceBinding.concept_id)))
      || !(state.lawyer_authored_facts || []).some(row => isDeepStrictEqual(row, fact))) {
      throw new Error('READ_SCOPE_LAWYER_FACT_INVALID');
    }
    fact.evidence_records.forEach(record => assertLawyerEvidenceRecord(snapshot, record));
    seenFacts.add(fact.lawyer_fact_id);
    seenOccurrences.add(fact.occurrence_id);
  }
  const allFacts = state.lawyer_authored_facts || [];
  const headIndex = allFacts.findIndex(row => row.lawyer_fact_id === provenance.lawyer_fact_head_id);
  const historical = headIndex < 0 ? [] : allFacts.slice(0, headIndex + 1);
  const historicalIds = new Set();
  for (const [index, fact] of historical.entries()) {
    if (fact.previous_lawyer_fact_head_id !== (historical[index - 1]?.lawyer_fact_id || null)
      || (fact.prior_lawyer_fact_id !== null && !historicalIds.has(fact.prior_lawyer_fact_id))) {
      throw new Error('READ_SCOPE_LAWYER_FACT_STRUCTURE_INVALID');
    }
    historicalIds.add(fact.lawyer_fact_id);
  }
  assertReadableLawyerFactState(state, snapshot, historical);
  const superseded = new Set(historical.map(row => row.prior_lawyer_fact_id).filter(Boolean));
  const historicalLeaves = historical.filter(row => !superseded.has(row.lawyer_fact_id));
  if (headIndex < 0 || !isDeepStrictEqual(facts, historicalLeaves)) {
    throw new Error('READ_SCOPE_LAWYER_FACT_STRUCTURE_INVALID');
  }
}

function assertReadableLawyerFactState(state, snapshot, facts) {
  const { assertSelectedReviewBatch } = require('./ordinary-selected-review-batch');
  const batches = new Map((state.selected_review_batches || []).map(saved => {
    const batch = assertSelectedReviewBatch(saved, snapshot);
    return [batch.selected_review_batch_id, batch];
  }));
  const priorFacts = [];
  for (const fact of facts) {
    const batch = batches.get(fact.selected_review_batch_id);
    const prior = fact.prior_lawyer_fact_id === null ? null
      : priorFacts.find(row => row.lawyer_fact_id === fact.prior_lawyer_fact_id);
    const primary = (fact.evidence_records || []).find(row =>
      row.evidence_span_id === fact.primary_evidence_span_id);
    const revisionBody = { occurrence_id: fact.occurrence_id,
      prior_authored_revision_id: fact.prior_authored_revision_id, value: fact.value,
      primary_evidence_span_id: fact.primary_evidence_span_id,
      evidence_span_ids: fact.evidence_span_ids, reviewer_id: fact.reviewer_id,
      reviewed_at: fact.reviewed_at, reason: fact.reason };
    const factBody = withoutId(fact, 'lawyer_fact_id');
    let occurrenceId;
    try {
      validateProcessValueForProfile(snapshot.extraction_profile, fact.concept_id, fact.value);
      occurrenceId = createOccurrenceId({ concept_id: fact.concept_id, value: fact.value,
        document_id: primary.document_id, source_unit_id: primary.source_unit_id,
        evidence: { ...primary, verification_state: 'EXACT_UNIQUE_MATCH' } },
      snapshot.extraction_profile.occurrence_identity_version || '1.0.0',
      snapshot.extraction_profile);
    } catch { throw new Error('READ_SCOPE_LAWYER_FACT_INVALID'); }
    const profileConcept = getProcessProfileDefinition(snapshot.extraction_profile)
      .concepts[fact.concept_id];
    const references = Object.entries(profileConcept?.value_schema || {})
      .filter(([, definition]) => ['reference', 'reference_array'].includes(definition.type))
      .flatMap(([field, definition]) => {
        const values = Array.isArray(fact.value[field]) ? fact.value[field]
          : fact.value[field] ? [fact.value[field]] : [];
        return values.map(reference => ({ definition, reference }));
      });
    if (!exactKeys(fact, LAWYER_FACT_FIELDS)
      || fact.schema !== 'storylines-lawyer-authored-fact/1.0.0'
      || fact.lawyer_fact_id !== contentId('lawyer-authored-fact', factBody)
      || !batch || batch.reviewer_id !== fact.reviewer_id
      || fact.analysis_snapshot_id !== snapshot.analysis_snapshot_id
      || fact.admission_set_id !== snapshot.admission_set_id
      || fact.authored_revision_id !== contentId('lawyer-authored-revision', revisionBody)
      || fact.occurrence_id !== occurrenceId
      || !Array.isArray(fact.evidence_span_ids) || !Array.isArray(fact.evidence_records)
      || fact.evidence_span_ids.length === 0
      || !sameUniqueStrings(fact.evidence_span_ids,
        (fact.evidence_records || []).map(row => row.evidence_span_id))
      || !fact.evidence_span_ids.includes(fact.primary_evidence_span_id)
      || typeof fact.reason !== 'string' || !fact.reason.trim() || fact.reason.length > 4096
      || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(fact.reviewed_at || '')
      || !Number.isFinite(new Date(fact.reviewed_at).getTime())
      || new Date(fact.reviewed_at).toISOString() !== fact.reviewed_at
      || references.some(({ definition, reference }) => {
        const allowedConcepts = definition.reference_concepts || [definition.reference_concept];
        const targets = snapshot.candidates.filter(candidate =>
          allowedConcepts.includes(candidate.concept_id)
          && candidate.concept_id === reference.concept_id
          && candidate.evidence?.evidence_span_id === reference.evidence_span_id
          && (reference.kind !== 'CANDIDATE' || candidate.candidate_id === reference.candidate_id)
          && (reference.kind !== 'SOURCE_ANCHOR'
            || (candidate.evidence.document_id === reference.document_id
              && candidate.evidence.source_unit_id === reference.source_unit_id)));
        try { uniqueEvidence(snapshot, reference.evidence_span_id); } catch { return true; }
        return !fact.evidence_span_ids.includes(reference.evidence_span_id)
          || !['CANDIDATE', 'SOURCE_ANCHOR'].includes(reference.kind) || targets.length !== 1;
      })) {
      throw new Error('READ_SCOPE_LAWYER_FACT_INVALID');
    }
    fact.evidence_records.forEach(record => assertLawyerEvidenceRecord(snapshot, record));
    const lineageIds = new Set();
    let lineageCursor = prior;
    while (lineageCursor) {
      if (lineageIds.has(lineageCursor.lawyer_fact_id)) {
        throw new Error('READ_SCOPE_LAWYER_FACT_INVALID');
      }
      lineageIds.add(lineageCursor.lawyer_fact_id);
      lineageCursor = lineageCursor.prior_lawyer_fact_id === null ? null
        : priorFacts.find(row => row.lawyer_fact_id === lineageCursor.prior_lawyer_fact_id);
      if (lineageCursor === undefined) throw new Error('READ_SCOPE_LAWYER_FACT_INVALID');
    }
    if (snapshot.occurrences.some(row => row.occurrence_id === fact.occurrence_id)
      || priorFacts.some(row => row.occurrence_id === fact.occurrence_id
        && !lineageIds.has(row.lawyer_fact_id))) {
      throw new Error('READ_SCOPE_LAWYER_FACT_INVALID');
    }
    if (fact.effect === 'ADD_MISSING_FACT') {
      if (prior !== null || fact.prior_authored_revision_id !== null
        || fact.reclassified_source !== null) throw new Error('READ_SCOPE_LAWYER_FACT_INVALID');
    } else if (fact.effect === 'REVISE_AUTHORED_FACT') {
      if (!prior || prior.reviewer_id !== fact.reviewer_id
        || priorFacts.some(row => row.prior_lawyer_fact_id === prior.lawyer_fact_id)
        || fact.prior_authored_revision_id !== prior.authored_revision_id
        || !isDeepStrictEqual(fact.evidence_span_ids, prior.evidence_span_ids)
        || fact.primary_evidence_span_id !== prior.primary_evidence_span_id
        || !isDeepStrictEqual(fact.evidence_records, prior.evidence_records)
        || !isDeepStrictEqual(fact.reclassified_source, prior.reclassified_source)) {
        throw new Error('READ_SCOPE_LAWYER_FACT_INVALID');
      }
    } else if (fact.effect === 'RECLASSIFY_FINDING') {
      const source = fact.reclassified_source;
      const candidate = snapshot.candidates.find(row => row.candidate_id === source?.candidate_id);
      const batchOwns = batch.items.some(row => row.candidate_id === source?.candidate_id);
      const revisions = snapshot.revisions.filter(row => row.candidate_id === source?.candidate_id
        && row.revision_id === source?.revision_id);
      const currentOverlay = [...state.review_overlays].reverse()
        .find(row => row.candidate_id === source?.candidate_id) || null;
      const overlay = currentOverlay?.reviewed_revision_id === source?.revision_id
        ? currentOverlay : null;
      const reconsidered = overlay?.decision === 'RECONSIDER'
        ? state.review_overlays.find(row => row.review_overlay_id
          === overlay.reconsidered_review_overlay_id) : null;
      const decisionOverlay = reconsidered || overlay;
      const sourceValue = overlay ? overlay.reviewed_value
        : revisions.length === 1 && !currentOverlay ? revisions[0].proposed_value : null;
      const { review_overlay_id: overlayId, review_state: omittedState, ...overlayBody }
        = decisionOverlay || {};
      void omittedState;
      const sourceOperations = Object.values(state.selected_review_decision_operations || {})
        .filter(operation => operation?.review_overlay_id === overlayId);
      const sourceOperation = sourceOperations[0];
      const sourceOperationBody = sourceOperation
        ? withoutId(sourceOperation, 'operation_id') : null;
      const overlayReviewState = decisionOverlay?.decision === 'REJECT' ? 'REJECTED'
        : decisionOverlay?.decision === 'DEFER' ? 'DEFERRED'
          : ['ACCEPT', 'EDIT'].includes(decisionOverlay?.decision) ? 'ACCEPTED' : null;
      const overlayRevisionBody = decisionOverlay ? {
        occurrence_id: decisionOverlay.occurrence_id,
        prior_revision_id: decisionOverlay.prior_revision_id,
        value: decisionOverlay.reviewed_value, evidence_span_id: decisionOverlay.evidence_span_id,
        evidence_span_ids: decisionOverlay.evidence_span_ids, review_state: overlayReviewState,
        reviewer_id: decisionOverlay.reviewer_id, reviewed_at: decisionOverlay.reviewed_at,
        reason: decisionOverlay.reason
      } : null;
      const reconsiderationBody = reconsidered ? withoutId(overlay, 'review_overlay_id') : null;
      const invalidDecisionOverlay = decisionOverlay && (
        overlayId !== contentId('review-overlay', overlayBody)
        || sourceOperations.length !== 1
        || sourceOperation.operation_id
          !== contentId('ordinary-selected-review-decision-operation', sourceOperationBody)
        || sourceOperation.selected_review_batch_id !== batch.selected_review_batch_id
        || sourceOperation.candidate_id !== source.candidate_id
        || decisionOverlay.reviewer_id !== batch.reviewer_id
        || decisionOverlay.analysis_snapshot_id !== snapshot.analysis_snapshot_id
        || decisionOverlay.admission_set_id !== snapshot.admission_set_id
        || decisionOverlay.review_state !== overlayReviewState
        || decisionOverlay.reviewed_revision_id
          !== contentId('reviewed-revision', overlayRevisionBody)
        || (reconsidered && (overlay.review_overlay_id
          !== contentId('review-overlay', reconsiderationBody)
          || overlay.review_state !== 'PROPOSED'
          || overlay.reviewed_revision_id !== reconsidered.reviewed_revision_id
          || !isDeepStrictEqual(overlay.reviewed_value, reconsidered.reviewed_value)
          || overlay.reviewer_id !== batch.reviewer_id)));
      if (prior !== null || fact.prior_authored_revision_id !== null
        || !exactKeys(source, ['candidate_id', 'revision_id', 'value_id', 'concept_id'])
        || !candidate || !batchOwns || candidate.concept_id !== source.concept_id
        || source.concept_id === fact.concept_id
        || ((overlay ? 1 : 0) + (revisions.length === 1 && !currentOverlay ? 1 : 0)) !== 1
        || sourceValue === null
        || source.value_id !== contentId('ordinary-draft-value', sourceValue)
        || invalidDecisionOverlay) {
        throw new Error('READ_SCOPE_LAWYER_FACT_INVALID');
      }
    } else throw new Error('READ_SCOPE_LAWYER_FACT_INVALID');
    const matchingOperations = Object.entries(state.lawyer_fact_operations || {})
      .filter(([, operation]) => operation?.lawyer_fact_id === fact.lawyer_fact_id);
    if (matchingOperations.length !== 1) throw new Error('READ_SCOPE_LAWYER_FACT_INVALID');
    const [requestId, operation] = matchingOperations[0];
    const operationBody = withoutId(operation, 'lawyer_fact_operation_id');
    if (!exactKeys(operation, ['lawyer_fact_operation_id', 'schema', 'authoring_request_id',
      'request_fingerprint', 'lawyer_fact_id', 'saved_result'])
      || !/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(requestId)
      || operation.schema !== 'storylines-lawyer-authored-fact-operation/1.0.0'
      || operation.authoring_request_id !== requestId
      || !/^lawyer-authored-fact-request:[a-f0-9]{64}$/.test(operation.request_fingerprint || '')
      || operation.lawyer_fact_operation_id
        !== contentId('lawyer-authored-fact-operation', operationBody)
      || !isDeepStrictEqual(operation.saved_result, fact)) {
      throw new Error('READ_SCOPE_LAWYER_FACT_INVALID');
    }
    priorFacts.push(fact);
  }
}

function assertTrustStructure(trust) {
  const executionFields = ['failed_source_unit_ids', 'processed_source_unit_ids', 'source_gaps', 'status'];
  const coverageFields = ['concept_id', 'coverage_state', 'governed_source_unit_ids', 'sec_cutoff',
    'source_roles'];
  const selectedScope = Object.hasOwn(trust || {}, 'human_review_scope');
  const negativeScope = Object.hasOwn(trust || {}, 'negative_disclosure_confirmation_ids');
  if (!(exactKeys(trust, TRUST_FIELDS)
      || (selectedScope && exactKeys(trust, SELECTED_TRUST_FIELDS))
      || (negativeScope && exactKeys(trust, NEGATIVE_TRUST_FIELDS))
      || (selectedScope && negativeScope && exactKeys(trust, SELECTED_NEGATIVE_TRUST_FIELDS)))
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
    || (negativeScope && (!isStringArray(trust.negative_disclosure_confirmation_ids)
      || trust.negative_disclosure_confirmation_ids.length !== 1
      || !/^reviewed-negative-disclosure:[a-f0-9]{64}$/
        .test(trust.negative_disclosure_confirmation_ids[0])))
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

function assertReviewedNegativeDisclosures(snapshot, reviewed, trust) {
  const hasReviewed = Object.hasOwn(reviewed || {}, 'accepted_negative_disclosures');
  const hasTrust = Object.hasOwn(trust || {}, 'negative_disclosure_confirmation_ids');
  if (!hasReviewed && !hasTrust) return;
  if (!hasReviewed || !hasTrust || reviewed.schema !== 'storylines-reviewed-snapshot/3.0.0'
    || !Array.isArray(reviewed.accepted_negative_disclosures)
    || reviewed.accepted_negative_disclosures.length !== 1) {
    throw new Error('READ_SCOPE_NEGATIVE_DISCLOSURE_INVALID');
  }
  try {
    const { assertReviewedNegativeDisclosure,
      assertOrdinaryNegativeDisclosureProposalSnapshotBinding }
      = require('./ordinary-negative-disclosure-publication');
    reviewed.accepted_negative_disclosures.forEach(row => {
      assertReviewedNegativeDisclosure(row);
      assertOrdinaryNegativeDisclosureProposalSnapshotBinding({
        ordinary_negative_disclosure_inventory_id:
          row.ordinary_negative_disclosure_inventory_id,
        claim: row.claim,
        aggregate_state: 'NOT_DISCLOSED_IN_EXAMINED_BACKGROUND_SECTION',
        fact_state: row.fact_state, eligibility_state: 'PROPOSED',
        examiner_origin: 'MACHINE', candidate_source_audit_id: row.candidate_source_audit_id,
        ordinary_governed_source_descriptor_id:
          row.ordinary_governed_source_descriptor_id,
        source_scope: row.source_scope
      }, snapshot);
    });
  } catch {
    throw new Error('READ_SCOPE_NEGATIVE_DISCLOSURE_INVALID');
  }
  if (!isDeepStrictEqual(trust.negative_disclosure_confirmation_ids,
    reviewed.accepted_negative_disclosures.map(row => row.reviewed_negative_disclosure_id))) {
    throw new Error('READ_SCOPE_NEGATIVE_DISCLOSURE_INVALID');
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
  const hasLawyerFacts = Object.hasOwn(reviewed, 'accepted_lawyer_facts');
  const provenanceFields = ['schema', 'selected_review_batch_ids', 'items'];
  const itemFields = ['candidate_id', 'review_overlay_id', 'revision_id'];
  const humanFields = ['absence_confirmed', 'carried_candidate_ids', 'coverage_state',
    'included_revision_ids', 'legal_coverage_confirmed', 'prior_outcomes',
    'qualification_effect', 'relationship_outcomes', 'schema', 'selected_excluded_candidate_ids',
    'selected_included_candidate_ids', 'selected_review_batch_id', 'unselected_candidate_ids',
    ...(hasLawyerFacts ? ['included_lawyer_fact_ids'] : [])];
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
    || human.schema !== (hasLawyerFacts ? 'storylines-selected-human-review-scope/2.0.0'
      : 'storylines-selected-human-review-scope/1.0.0')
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
  if (hasLawyerFacts && !sameUniqueStrings(human.included_lawyer_fact_ids,
    reviewed.accepted_lawyer_facts.map(row => row.lawyer_fact_id))) {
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
  const overlayById = new Map();
  for (const overlay of state.review_overlays) {
    if (overlayById.has(overlay.review_overlay_id)) {
      throw new Error('READ_SCOPE_SELECTED_REVIEW_SCOPE_INVALID');
    }
    overlayById.set(overlay.review_overlay_id, overlay);
  }
  const historicalByCandidate = new Map();
  const visited = new Set();
  let cursor = reviewed.review_head_id;
  while (cursor !== null) {
    if (visited.has(cursor)) throw new Error('READ_SCOPE_SELECTED_REVIEW_SCOPE_INVALID');
    visited.add(cursor);
    const overlay = overlayById.get(cursor);
    if (!overlay) throw new Error('READ_SCOPE_SELECTED_REVIEW_SCOPE_INVALID');
    if (!historicalByCandidate.has(overlay.candidate_id)) {
      historicalByCandidate.set(overlay.candidate_id, overlay);
    }
    cursor = overlay.previous_overlay_head_id;
  }
  for (const excluded of trust.excluded_items) {
    const candidate = exactRecord(snapshot.candidates, 'candidate_id', excluded.candidate_id,
      'READ_SCOPE_SELECTED_REVIEW_SCOPE_INVALID');
    const overlay = historicalByCandidate.get(candidate.candidate_id);
    const revision = overlay
      ? snapshot.revisions.find(row => row.revision_id === overlay.reviewed_revision_id)
      : snapshot.revisions.find(row => row.candidate_id === candidate.candidate_id);
    if ((!overlay && !revision) || excluded.concept_id !== candidate.concept_id
      || excluded.occurrence_id !== (overlay?.occurrence_id || revision.occurrence_id)
      || excluded.review_state !== (overlay?.review_state || candidate.review_state)
      || excluded.disposition !== candidate.disposition
      || excluded.disposition_reason !== (candidate.disposition_reason || null)) {
      throw new Error('READ_SCOPE_SELECTED_REVIEW_SCOPE_INVALID');
    }
  }
}

function acceptedFactProjection(accepted) {
  return Object.fromEntries(ACCEPTED_REVISION_FIELDS.filter(field => Object.hasOwn(accepted, field))
    .map(field => [field, clone(accepted[field])]));
}

function lawyerFactProjection(fact) {
  const fields = ['lawyer_fact_id', 'effect', 'prior_lawyer_fact_id', 'reclassified_source',
    'concept_id', 'value', 'occurrence_id', 'authored_revision_id',
    'prior_authored_revision_id', 'primary_evidence_span_id', 'evidence_span_ids',
    'reviewed_at', 'reason', 'review_state'];
  return Object.fromEntries(fields.map(field => [field, clone(fact[field])]));
}

function negativeDisclosureProjection(value) {
  const fields = ['reviewed_negative_disclosure_id',
    'ordinary_negative_disclosure_inventory_id', 'claim', 'source_scope', 'fact_state',
    'review_state', 'reviewed_at'];
  return Object.fromEntries(fields.map(field => [field, clone(value[field])]));
}

function releaseMetadataProjection(release) {
  return Object.fromEntries(RELEASE_FIELDS.map(field => [field, clone(release[field])]));
}

function releaseProjection(scope, resolved) {
  const { snapshot, release, reviewed, trust } = resolved;
  const lawyerFacts = reviewed.accepted_lawyer_facts || [];
  const negativeDisclosures = reviewed.accepted_negative_disclosures || [];
  const evidenceSpanIds = [...new Set([
    ...reviewed.accepted_revisions.flatMap(row => row.evidence_span_ids || [row.evidence_span_id]),
    ...lawyerFacts.flatMap(row => row.evidence_span_ids)
  ])].sort();
  reviewed.accepted_revisions.flatMap(row => row.evidence_span_ids || [row.evidence_span_id])
    .forEach(id => uniqueEvidence(snapshot, id));
  return {
    schema: negativeDisclosures.length > 0 ? READ_SCOPE_V3_SCHEMA
      : lawyerFacts.length > 0 ? READ_SCOPE_V2_SCHEMA : READ_SCOPE_SCHEMA,
    read_scope: clone(scope),
    scope_kind: 'STORYLINE_RELEASE',
    transaction_id: release.transaction_id,
    analysis_snapshot_id: snapshot.analysis_snapshot_id,
    status: 'ready',
    release: releaseMetadataProjection(release),
    facts: reviewed.accepted_revisions.map(acceptedFactProjection),
    ...(lawyerFacts.length > 0 ? { lawyer_authored_facts:
      lawyerFacts.map(lawyerFactProjection) } : {}),
    ...(negativeDisclosures.length > 0 ? { negative_disclosures:
      negativeDisclosures.map(negativeDisclosureProjection) } : {}),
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

function createStorylineReadScopeReader({ analysisStore, reviewStore, loadCanonicalSource, loadCandidateProofContext } = {}) {
  if (!analysisStore || typeof analysisStore.getRun !== 'function'
    || typeof analysisStore.getSnapshot !== 'function') throw new Error('READ_SCOPE_ANALYSIS_STORE_REQUIRED');
  if (!reviewStore || typeof reviewStore.readByStorylineReleaseId !== 'function') {
    throw new Error('READ_SCOPE_REVIEW_STORE_REQUIRED');
  }
  if (typeof loadCanonicalSource !== 'function') throw new Error('READ_SCOPE_SOURCE_LOADER_REQUIRED');

  async function verifySavedCorrections(snapshot) {
    await require('./bounded-source-addition').verifyBoundedSourceAdditions(snapshot,analysisStore);
    if (!snapshot.automated_source_corrections?.length) return;
    if (typeof analysisStore.listModelRuns !== 'function') {
      throw new Error('READ_SCOPE_CORRECTION_MODEL_STORE_REQUIRED');
    }
    verifyAutomatedSourceCorrectionModelRuns(snapshot,
      await analysisStore.listModelRuns(snapshot.analysis_run_id));
  }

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
        || !isDeepStrictEqual(snapshot.governed_source_descriptor,
          run.governed_source_descriptor)
        || (run.status === 'ready' && snapshot.status !== 'completed')
        || (run.status === 'partial' && snapshot.status !== 'partial')) {
        throw new Error('READ_SCOPE_ANALYSIS_SNAPSHOT_LINK_INVALID');
      }
      await verifySavedCorrections(snapshot);
      if (run.candidate_proof_processing !== undefined || snapshot.candidate_proof_processing !== undefined) {
        if (typeof loadCandidateProofContext !== 'function') throw new Error('READ_SCOPE_PROOF_CONTEXT_REQUIRED');
        const context = await loadCandidateProofContext({ run, snapshot });
        if (!isDeepStrictEqual(context?.snapshot, snapshot)
          || context?.run?.analysis_run_id !== run.analysis_run_id) throw new Error('READ_SCOPE_PROOF_CONTEXT_CHANGED');
        require('./candidate-proof-processing-verification').verifyCandidateProofProcessing(context);
      }
      return { projection: analysisProjection(scope, run, snapshot), snapshot };
    }
    const entry = await reviewStore.readByStorylineReleaseId(scope.storyline_release_id);
    const resolved = assertReleaseChain(entry, scope.storyline_release_id);
    await verifySavedCorrections(resolved.snapshot);
    return { projection: releaseProjection(scope, resolved), snapshot: resolved.snapshot,
      lawyerEvidenceRecords: (resolved.reviewed.accepted_lawyer_facts || [])
        .flatMap(row => row.evidence_records) };
  }

  async function read(scope) {
    return clone((await resolve(scope)).projection);
  }

  async function projectEvidence({ scope, projection, snapshot, lawyerEvidenceRecords = [],
    evidenceSpanId, before, after, contextRange = null, documents }) {
    if (!snapshot || !projection.evidence_span_ids.includes(evidenceSpanId)) {
      throw new Error('READ_SCOPE_EVIDENCE_NOT_ALLOWED');
    }
    const authoredMatches = lawyerEvidenceRecords.filter(row => row.evidence_span_id === evidenceSpanId);
    const distinctAuthored = new Map(authoredMatches.map(row => [JSON.stringify(row), row]));
    if (distinctAuthored.size > 1) throw new Error('READ_SCOPE_EVIDENCE_IDENTITY_INVALID');
    const evidence = distinctAuthored.size === 1
      ? [...distinctAuthored.values()][0] : uniqueEvidence(snapshot, evidenceSpanId);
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
    if (contextRange !== null) {
      const fields = ['range_id', 'range_key', 'scope_role', 'start_byte', 'end_byte',
        'text_sha256'];
      const selectedRanges = snapshot.source_scope?.selected_ranges;
      const matches = Array.isArray(selectedRanges) ? selectedRanges.filter(range =>
        range && fields.every(field => range[field] === contextRange[field])) : [];
      if (!exactKeys(contextRange, fields) || matches.length !== 1
        || snapshot.source_scope.document_id !== evidence.document_id
        || !Number.isSafeInteger(contextRange.start_byte)
        || !Number.isSafeInteger(contextRange.end_byte)
        || contextRange.start_byte < 0 || contextRange.end_byte <= contextRange.start_byte
        || typeof contextRange.text_sha256 !== 'string'
        || contextRange.start_byte > unit.start_byte || contextRange.end_byte < unit.end_byte) {
        throw new Error('READ_SCOPE_CONTEXT_RANGE_INVALID');
      }
    }
    let loaded = documents.get(savedDocument.document_id);
    if (!loaded) {
      const source = await loadCanonicalSource({ snapshot: clone(snapshot),
        document_id: savedDocument.document_id });
      loaded = { canonicalBytes: Buffer.isBuffer(source?.canonicalBytes)
        ? Buffer.from(source.canonicalBytes) : source?.canonicalBytes,
      document: source?.document == null ? source?.document : clone(source.document) };
      documents.set(savedDocument.document_id, loaded);
    }
    const bytes = loaded.canonicalBytes;
    const document = loaded.document;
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
    if (contextRange !== null && (contextRange.end_byte > bytes.length
      || !isUtf8Boundary(bytes, contextRange.start_byte)
      || !isUtf8Boundary(bytes, contextRange.end_byte)
      || sha256(bytes.subarray(contextRange.start_byte, contextRange.end_byte))
        !== contextRange.text_sha256)) {
      throw new Error('READ_SCOPE_CONTEXT_RANGE_INVALID');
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
    const lowerBound = contextRange?.start_byte ?? unit.start_byte;
    const upperBound = contextRange?.end_byte ?? unit.end_byte;
    const contextStart = utf8Start(bytes, Math.max(lowerBound, evidence.start_byte - before));
    const contextEnd = utf8End(bytes, Math.min(upperBound, evidence.end_byte + after));
    return {
      schema: 'storylines-scoped-evidence/1.0.0', read_scope: clone(scope),
      evidence_span_id: evidence.evidence_span_id, document_id: evidence.document_id,
      source_unit_id: evidence.source_unit_id, start_byte: evidence.start_byte,
      end_byte: evidence.end_byte, quotation: evidence.quotation,
      context_start_byte: contextStart, context_end_byte: contextEnd,
      context_text: bytes.subarray(contextStart, contextEnd).toString('utf8')
    };
  }

  async function readEvidence(scope, evidenceSpanId, options = {}) {
    requiredId(evidenceSpanId, 'READ_SCOPE_EVIDENCE_ID_REQUIRED');
    const before = boundedSide(options.before_bytes, 'before_bytes');
    const after = boundedSide(options.after_bytes, 'after_bytes');
    const resolved = await resolve(scope);
    return projectEvidence({ scope, ...resolved, evidenceSpanId, before, after,
      contextRange: options.context_range ?? null, documents: new Map() });
  }

  async function readAllEvidence(scope, options = {}) {
    const before = boundedSide(options.before_bytes, 'before_bytes');
    const after = boundedSide(options.after_bytes, 'after_bytes');
    const resolved = await resolve(scope);
    if (!resolved.snapshot) throw new Error('READ_SCOPE_EVIDENCE_NOT_ALLOWED');
    const documents = new Map();
    const output = [];
    for (const evidenceSpanId of resolved.projection.evidence_span_ids) {
      output.push(await projectEvidence({ scope, ...resolved, evidenceSpanId, before, after, documents }));
    }
    return output;
  }

  return Object.freeze({ read, readAllEvidence, readEvidence });
}

module.exports = { MAX_CONTEXT_SIDE_BYTES, READ_SCOPE_SCHEMA, READ_SCOPE_V3_SCHEMA,
  readSnapshotEvidence: (snapshot, evidenceSpanId) => clone(uniqueEvidence(snapshot, evidenceSpanId)),
  assertStorylineReleaseEntry: assertReleaseChain, createStorylineReadScopeReader };
