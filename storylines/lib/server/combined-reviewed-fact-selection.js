'use strict';

const {isDeepStrictEqual}=require('node:util');
const {assertStorylineReleaseEntry}=require('../storylines/read-scope');

const SCHEMA='storylines-combined-reviewed-fact-selection/1.0.0';
const ACCEPTED_FIELDS=['candidate_id','concept_id','evidence_span_id','evidence_span_ids',
  'occurrence_id','revision_id','value'];
const LAWYER_FIELDS=['lawyer_fact_id','effect','prior_lawyer_fact_id','reclassified_source',
  'concept_id','value','occurrence_id','authored_revision_id','prior_authored_revision_id',
  'primary_evidence_span_id','evidence_span_ids','reviewed_at','reason','review_state'];

function fail(code='INPUT_INVALID') { throw Error(`COMBINED_REVIEWED_FACT_SELECTION_${code}`); }
function clone(value) { return structuredClone(value); }
function exactKeys(value,keys) {
  return value&&typeof value==='object'&&!Array.isArray(value)
    &&Object.keys(value).sort().join('\0')===[...keys].sort().join('\0');
}
function projection(value,fields) {
  return Object.fromEntries(fields.filter(field=>Object.hasOwn(value,field))
    .map(field=>[field,clone(value[field])]));
}
function recordRef(recordKind,recordId,selectedRevisionId,selected) {
  return {occurrence_id:selected.occurrence_id,concept_id:selected.concept_id,
    record_kind:recordKind,record_id:recordId,selected_revision_id:selectedRevisionId};
}
function reviewedLineage(resolved,fact) {
  const overlays=(resolved.state.review_overlays||[]).filter(row=>
    row.reviewed_revision_id===fact.revision_id);
  if(overlays.length!==1)fail('HUMAN_ACCEPTANCE_REQUIRED');
  const overlay=overlays[0];
  const prior=resolved.snapshot.revisions.filter(row=>row.revision_id===overlay.prior_revision_id);
  if(overlay.candidate_id!==fact.candidate_id||overlay.occurrence_id!==fact.occurrence_id
    ||overlay.review_state!=='ACCEPTED'||!isDeepStrictEqual(overlay.reviewed_value,fact.value)
    ||overlay.evidence_span_id!==fact.evidence_span_id
    ||!isDeepStrictEqual(overlay.evidence_span_ids,fact.evidence_span_ids||[fact.evidence_span_id])
    ||prior.length!==1||prior[0].candidate_id!==fact.candidate_id
    ||prior[0].occurrence_id!==fact.occurrence_id)fail('REVISION_MISMATCH');
  return {kind:'REVIEWED_OVERLAY',candidate_id:fact.candidate_id,
    revision_id:fact.revision_id,review_overlay_id:overlay.review_overlay_id,
    prior_revision_id:overlay.prior_revision_id,
    previous_overlay_head_id:overlay.previous_overlay_head_id};
}

function createCombinedReviewedFactSelection(input) {
  if(!exactKeys(input,['release_entry','read_scope','analysis_snapshot_id','facts',
    'lawyer_authored_facts'])||!exactKeys(input.read_scope,['storyline_release_id'])
    ||!/^storyline-release:[a-f0-9]{64}$/.test(input.read_scope.storyline_release_id||'')
    ||!/^analysis-snapshot:[a-f0-9]{64}$/.test(input.analysis_snapshot_id||'')
    ||!Array.isArray(input.facts)||!Array.isArray(input.lawyer_authored_facts))fail();
  const releaseId=input.read_scope.storyline_release_id;
  const resolved=assertStorylineReleaseEntry(input.release_entry,releaseId);
  if(resolved.snapshot.analysis_snapshot_id!==input.analysis_snapshot_id
    ||resolved.release.analysis_snapshot_id!==input.analysis_snapshot_id)fail('BINDING_MISMATCH');
  const expectedFacts=resolved.reviewed.accepted_revisions
    .map(row=>projection(row,ACCEPTED_FIELDS));
  const expectedLawyerFacts=(resolved.reviewed.accepted_lawyer_facts||[])
    .map(row=>projection(row,LAWYER_FIELDS));
  if(!isDeepStrictEqual(input.facts,expectedFacts)
    ||!isDeepStrictEqual(input.lawyer_authored_facts,expectedLawyerFacts))fail('MISMATCH');

  const records=[];
  for(const fact of resolved.reviewed.accepted_revisions) {
    records.push({record_ref:recordRef('REVIEWED_FACT',fact.revision_id,fact.revision_id,fact),
      value:clone(fact.value),selected_evidence_span_ids:clone(fact.evidence_span_ids
        ||[fact.evidence_span_id]),lineage:reviewedLineage(resolved,fact)});
  }
  for(const fact of resolved.reviewed.accepted_lawyer_facts||[]) {
    records.push({record_ref:recordRef('LAWYER_AUTHORED_FACT',fact.lawyer_fact_id,
      fact.authored_revision_id,fact),value:clone(fact.value),
    selected_evidence_span_ids:clone(fact.evidence_span_ids),lineage:{
      kind:'LAWYER_AUTHORED_REVISION',lawyer_fact_id:fact.lawyer_fact_id,
      authored_revision_id:fact.authored_revision_id,
      previous_lawyer_fact_head_id:fact.previous_lawyer_fact_head_id,
      prior_lawyer_fact_id:fact.prior_lawyer_fact_id,
      prior_authored_revision_id:fact.prior_authored_revision_id,
      reclassified_source:clone(fact.reclassified_source)}});
  }
  return {schema:SCHEMA,storyline_release_id:releaseId,
    analysis_snapshot_id:input.analysis_snapshot_id,read_scope:clone(input.read_scope),records,
    evidence_records:clone((resolved.reviewed.accepted_lawyer_facts||[]).flatMap(row=>row.evidence_records))};
}

module.exports={createCombinedReviewedFactSelection,SCHEMA};
