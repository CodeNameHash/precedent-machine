'use strict';
const { isDeepStrictEqual } = require('node:util');
const { contentId } = require('../storylines/phase0-analysis');
const { readSavedCandidateSourceAudit } = require('./phase1c-saved-source-audit');

function originalValueAuditStates(candidate, revision, selectedValue, finding) {
  const original = isDeepStrictEqual(candidate.value, selectedValue)
    && revision.producer_model_run_id === candidate.producer_model_run_id;
  return { original_value_selected: original,
    evidence_state: original ? finding?.evidence_state || 'NOT_CHECKED' : 'NOT_CHECKED',
    concept_fit_state: original ? finding?.concept_fit?.state || 'NOT_CHECKED' : 'NOT_CHECKED' };
}

function originalFactIssues(projection) {
  const direct = new Map(projection.candidate_issues.map(row => [row.candidate_id,
    row.issue_codes.filter(code => code !== 'SOURCE_AUDIT_PROPOSAL_INVALID')]));
  const held = new Set([...direct].filter(([, codes]) => codes.length).map(([id]) => id));
  let changed = true;
  while (changed) {
    changed = false;
    for (const edge of projection.dependency_issues) {
      if (held.has(edge.depends_on_candidate_id) && !held.has(edge.candidate_id)) {
        held.add(edge.candidate_id); changed = true;
      }
    }
  }
  return { direct, dependencies: projection.dependency_issues
    .filter(edge => held.has(edge.depends_on_candidate_id)) };
}

function prepareSavedSourceAuditHolds({ snapshot, directory, selectedAudit, sourceAuditProfile,
  source_account: source, fact_account: facts }) {
  const fail = () => { throw new Error('COMBINED_SOURCE_AUDIT_HOLD_BINDING_INVALID'); };
  const { account_id: accountId, ...body } = facts || {};
  if (contentId('combined-fact-account', body) !== accountId
    || contentId('ordinary-chronological-account', source) !== facts.source_account_id
    || facts.source_binding.analysis_snapshot_id !== snapshot.analysis_snapshot_id
    || source.analysis_snapshot_id !== snapshot.analysis_snapshot_id) fail();
  const saved = readSavedCandidateSourceAudit({ snapshot, directory,
    ...(selectedAudit === undefined ? {} : { selectedAudit }),
    ...(sourceAuditProfile === undefined ? {} : { sourceAuditProfile }) });
  if (saved.status !== 'ready' || !saved.audit) fail();
  const audit = saved.audit;
  if (audit.base_analysis_snapshot_id !== snapshot.analysis_snapshot_id
    || audit.base_analysis_snapshot_digest !== contentId('candidate-source-audit-base-snapshot', snapshot)) fail();
  const factIssues = originalFactIssues(audit.issue_projection);
  const sourceRecords = [...source.dated_occurrences, ...source.uncertain_occurrences]
    .flatMap(occurrence => occurrence.records);
  const observations = [], assessments = [];
  for (const row of facts.records) {
    const ref = row.record_ref;
    if (ref.record_kind !== 'DRAFT_PROPOSAL') continue;
    const sourceRecord = sourceRecords.find(record => record.record_id === ref.record_id);
    if (!sourceRecord || !Object.entries(ref).every(([key, value]) => sourceRecord[key] === value)
      || !isDeepStrictEqual(sourceRecord.value, row.record.value)) fail();
    const candidate = snapshot.candidates.find(c => c.candidate_id === ref.record_id);
    const revision = snapshot.revisions.find(r => r.revision_id === ref.selected_revision_id);
    if (!candidate || !revision || revision.candidate_id !== candidate.candidate_id
      || revision.occurrence_id !== ref.occurrence_id || candidate.concept_id !== ref.concept_id
      || !isDeepStrictEqual(revision.proposed_value, row.record.value)) fail();
    const finding = audit.field_support_assessments.find(f => f.candidate_id === candidate.candidate_id);
    const auditedCandidate = audit.candidates.find(c => c.candidate_id === candidate.candidate_id);
    const states = originalValueAuditStates(candidate, revision, row.record.value, finding);
    const original = states.original_value_selected;
    if (auditedCandidate && !isDeepStrictEqual(auditedCandidate.value, candidate.value)) fail();
    const issues = original ? [
      ...(factIssues.direct.get(candidate.candidate_id) || []),
      ...factIssues.dependencies.filter(i => i.candidate_id === candidate.candidate_id)
        .flatMap(i => i.issue_codes)
    ] : [];
    const observation = { record_ref: structuredClone(ref),
      selected_value_id: contentId('combined-semantic-selected-value', row.record.value),
      ...states,
      issue_codes: [...new Set(issues)].sort(),
      repair_issue_codes: original ? (audit.issue_projection.candidate_issues
        .find(i => i.candidate_id === candidate.candidate_id)?.issue_codes || [])
        .filter(code => code === 'SOURCE_AUDIT_PROPOSAL_INVALID') : [],
      dependency_candidate_ids: original ? factIssues.dependencies
        .filter(i => i.candidate_id === candidate.candidate_id).map(i => i.depends_on_candidate_id) : [],
      positive_support_inferred: false };
    observations.push(observation);
    if (!issues.length) continue;
    const assessment = { source_account_id: facts.source_account_id, record_ref: structuredClone(ref),
      state: finding?.concept_fit?.state === 'UNSUPPORTED' ? 'CONFLICTING' : 'UNRESOLVED',
      audit_id: saved.candidate_source_audit_id, selected_value_id: observation.selected_value_id,
      issue_codes: observation.issue_codes, dependency_candidate_ids: observation.dependency_candidate_ids };
    assessments.push({ ...assessment, assessment_id: contentId('combined-source-audit-hold', assessment) });
  }
  const result = { schema: 'combined-source-audit-holds/1', fact_account_id: accountId,
    source_account_id: facts.source_account_id, analysis_snapshot_id: snapshot.analysis_snapshot_id,
    candidate_source_audit_id: saved.candidate_source_audit_id,
    observations, model_assessments: assessments, positive_support_inferred: false,
    human_review_state: 'NOT_REVIEWED', fact_acceptance: false, provider_calls: 0 };
  return { ...result, receipt_id: contentId('combined-source-audit-holds', result) };
}

module.exports = { prepareSavedSourceAuditHolds, originalFactIssues, originalValueAuditStates };
