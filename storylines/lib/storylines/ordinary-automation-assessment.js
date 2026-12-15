'use strict';

const { isDeepStrictEqual } = require('node:util');
const { contentId } = require('./phase0-analysis');
const { assertOrdinaryAnalysisJob } = require('./ordinary-analysis-job');
const { projectOrdinaryDraftDiagnostics } = require('./ordinary-draft-diagnostics');
const { PHASE2_CONCEPT_FIT_SOURCE_AUDIT_PROFILE }
  = require('./phase1c-candidate-source-audit');
const { analyseRevisionLineage } = require('./revision-lineage');

const PUBLIC_SCHEMA = 'storylines-ordinary-automation-assessment-public/1.0.0';
const POLICY_BODY = Object.freeze({
  schema: 'storylines-automation-policy/1.0.0',
  version: '1.0.0',
  qualification_state: 'UNQUALIFIED',
  eligible_scopes: Object.freeze([]),
  evaluation_id: null
});
const POLICY_ID = contentId('automation-policy', POLICY_BODY);
const CANDIDATE_ID = /^candidate:[a-f0-9]{64}$/;
const REVISION_ID = /^revision:[a-f0-9]{64}$/;
const VALUE_ID = /^ordinary-draft-value:[a-f0-9]{64}$/;

function invalid() { throw new Error('ORDINARY_AUTOMATION_ASSESSMENT_INPUT_INVALID'); }
function clone(value) { return value == null ? value : JSON.parse(JSON.stringify(value)); }
function exactKeys(value, keys) {
  return value && typeof value === 'object' && !Array.isArray(value)
    && Object.keys(value).sort().join('\0') === [...keys].sort().join('\0');
}
function denseArray(value) {
  return Array.isArray(value) && Reflect.ownKeys(value).length === value.length + 1
    && Array.from({ length: value.length }, (_row, index) => String(index))
      .every(key => Object.hasOwn(value, key));
}
function freeze(value) {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    Object.values(value).forEach(freeze);
  }
  return value;
}

function profileIdentity(profile) {
  const contractVersion = profile?.process_contract_version || profile?.contract_version;
  if (typeof profile?.profile_id !== 'string' || typeof profile?.version !== 'string'
    || typeof contractVersion !== 'string') invalid();
  return { profile_id: profile.profile_id, version: profile.version,
    contract_version: contractVersion,
    digest: contentId('ordinary-analysis-profile', profile).split(':')[1] };
}

function assessOrdinaryAutomation(input = {}) {
  const hasSourceAuditProfile = Object.hasOwn(input, 'sourceAuditProfile');
  if (!exactKeys(input, ['job', 'snapshot', 'audit', 'draft',
    ...(hasSourceAuditProfile ? ['sourceAuditProfile'] : [])])) invalid();
  const { job, snapshot, audit, draft } = input;
  const sourceAuditProfile = hasSourceAuditProfile
    ? input.sourceAuditProfile : PHASE2_CONCEPT_FIT_SOURCE_AUDIT_PROFILE;
  try { assertOrdinaryAnalysisJob(job); } catch { invalid(); }
  let diagnostics;
  try { diagnostics = projectOrdinaryDraftDiagnostics({ snapshot, audit, draft,
    sourceAuditProfile,
    ...(['storylines-ordinary-analysis-job/1.5.0', 'storylines-ordinary-analysis-job/1.6.0',
      'storylines-ordinary-analysis-job/1.7.0', 'storylines-ordinary-analysis-job/1.8.0', 'storylines-ordinary-analysis-job/1.9.0', 'storylines-ordinary-analysis-job/1.10.0'].includes(job.schema)
      ? { assessmentPartition: job.request.binding.assessment_partition,
        roleSourceSelection: job.request.binding.role_source_selection,
        ...(['storylines-ordinary-analysis-job/1.9.0', 'storylines-ordinary-analysis-job/1.10.0'].includes(job.schema) ? { developmentProfileVersion: '2.14.0' }
          : job.schema === 'storylines-ordinary-analysis-job/1.8.0' ? { developmentProfileVersion: '2.13.0' }
          : ['storylines-ordinary-analysis-job/1.6.0', 'storylines-ordinary-analysis-job/1.7.0'].includes(job.schema)
            ? { developmentProfileVersion: '2.10.0' } : {}) } : {}) }); }
  catch { invalid(); }
  if (job.status !== 'READY'
    || job.outcome.analysis_run_id !== snapshot?.analysis_run_id
    || job.outcome.analysis_snapshot_id !== snapshot?.analysis_snapshot_id
    || job.outcome.candidate_source_audit_id !== audit?.candidate_source_audit_id
    || draft?.scope_kind !== 'ANALYSIS_RUN'
    || draft.analysis_snapshot_id !== snapshot.analysis_snapshot_id
    || draft.read_scope?.analysis_run_id !== snapshot.analysis_run_id
    || !isDeepStrictEqual(job.request.binding.extraction_profile_identity,
      profileIdentity(snapshot.extraction_profile))
    || !isDeepStrictEqual(job.request.binding.source_audit_profile_identity,
      profileIdentity(audit.audit_profile))
    || !isDeepStrictEqual(job.request.binding.source_audit_profile_identity,
      profileIdentity(sourceAuditProfile))
    || !denseArray(snapshot.candidates) || !denseArray(draft.proposals)
    || !denseArray(diagnostics.items)
    || snapshot.candidates.length !== draft.proposals.length
    || snapshot.candidates.length !== diagnostics.items.length) invalid();

  const partition = Object.hasOwn(job.request.binding, 'assessment_partition')
    ? job.request.binding.assessment_partition : null;
  const evidenceRecords = snapshot.candidates.flatMap(candidate => [candidate.evidence,
    ...(candidate.supporting_evidence || [])])
    .concat((snapshot.revisions || []).flatMap(row =>
      Array.isArray(row.reference_followup_provenance?.evidence)
        ? row.reference_followup_provenance.evidence : []))
    .concat((snapshot.unresolved_references || []).map(row => row.evidence))
    .concat((snapshot.links || []).map(row => row.relation_evidence))
    .filter(Boolean);
  const evidence = new Map();
  for (const row of evidenceRecords) {
    const prior = evidence.get(row.evidence_span_id);
    if (prior && !isDeepStrictEqual(prior, row)) invalid();
    evidence.set(row.evidence_span_id, row);
  }
  const assessments = snapshot.candidates.map((candidate, index) => {
    const proposal = draft.proposals[index];
    const diagnostic = diagnostics.items[index];
    if (!CANDIDATE_ID.test(candidate.candidate_id || '')
      || proposal?.candidate_id !== candidate.candidate_id
      || diagnostic?.candidate_id !== candidate.candidate_id
      || !REVISION_ID.test(diagnostic.selected_revision_id || '')
      || !VALUE_ID.test(diagnostic.selected_value_id || '')
      || !denseArray(proposal.evidence_span_ids)
      || new Set(proposal.evidence_span_ids).size !== proposal.evidence_span_ids.length
      || proposal.evidence_span_ids.some(id => !evidence.has(id))
      || !denseArray(diagnostic.reason_codes)
      || diagnostic.selected_value_id !== contentId('ordinary-draft-value', candidate.value)) invalid();
    let lineage;
    try { lineage = analyseRevisionLineage(snapshot.revisions, candidate.candidate_id); } catch { invalid(); }
    if (lineage.bases[0].revision_id !== diagnostic.selected_revision_id
      || !proposal.revisions.some(row => row.revision_id === diagnostic.selected_revision_id)) invalid();
    const reasonCodes = [...new Set([...diagnostic.reason_codes, 'NO_QUALIFIED_POLICY',
      ...(partition === null ? ['LEGACY_ASSESSMENT_PARTITION'] : [])])].sort();
    const publicBody = {
      candidate_id: candidate.candidate_id,
      selected_revision_id: diagnostic.selected_revision_id,
      selected_value_id: diagnostic.selected_value_id,
      outcome: 'EXCLUDED',
      reason_codes: reasonCodes
    };
    const identityBody = {
      ...publicBody,
      automation_policy_id: POLICY_ID,
      ordinary_analysis_job_id: job.ordinary_analysis_job_id,
      analysis_snapshot_id: snapshot.analysis_snapshot_id,
      candidate_source_audit_id: audit.candidate_source_audit_id,
      assessment_partition: partition,
      evidence_span_ids: [...proposal.evidence_span_ids],
      execution_coverage: clone(snapshot.execution_coverage),
      private_binding_digest: contentId('ordinary-automation-private-binding', job.request.binding)
    };
    return { automation_assessment_id: contentId('automation-assessment', identityBody),
      ...publicBody };
  });
  const automation = freeze({ schema: PUBLIC_SCHEMA,
    policy: { automation_policy_id: POLICY_ID, version: POLICY_BODY.version,
      qualification_state: POLICY_BODY.qualification_state },
    assessments,
    eligible_revision_ids: [] });
  return freeze({ diagnostics: clone(diagnostics), automation });
}

module.exports = { assessOrdinaryAutomation };
