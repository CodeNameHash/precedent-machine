'use strict';
const assert=require('node:assert/strict');
const {contentId}=require('../storylines/phase0-analysis');
const {analyseRevisionLineage}=require('../storylines/revision-lineage');
const {validateProposedRevisionSourceReview}=require('../storylines/proposed-revision-source-review');

function proposedRevisionBase(snapshot,candidate_id,revision_id){
  const {analysis_snapshot_id,...body}=snapshot;
  assert.equal(analysis_snapshot_id,contentId('analysis-snapshot',body));
  const candidates=snapshot.candidates.filter(c=>c.candidate_id===candidate_id);
  assert.equal(candidates.length,1);const candidate=candidates[0];
  const lineage=analyseRevisionLineage(snapshot.revisions,candidate_id);
  assert.equal(lineage.bases.length,1);const revision=lineage.bases[0];
  assert.equal(revision.revision_id,revision_id);
  for(const row of [candidate,revision]){
    assert.equal(row.review_state,'PROPOSED');assert(['resolved','review_queue'].includes(row.disposition));
  }
  assert.deepEqual(revision.proposed_value,candidate.value);
  return {candidate,revision};
}

function prepareProposedRevisionCorrection({snapshot,request,output}){
  const checked=validateProposedRevisionSourceReview({snapshot,request,output});
  assert(checked.assessments.every(a=>a.whole_value_supported),'REVISION_CORRECTION_UNSUPPORTED');
  const operations=request.targets.map(target=>{
    const candidate_id=target.original_candidate.candidate_id;
    const base=analyseRevisionLineage(snapshot.revisions,candidate_id).bases[0];
    proposedRevisionBase(snapshot,candidate_id,base.revision_id);
    const assessment=checked.assessments.find(a=>a.candidate_id===candidate_id);
    const evidence=[...new Map([...assessment.concept_evidence,...assessment.fields.flatMap(f=>f.evidence)]
      .map(e=>[e.evidence_span_id,e])).values()];
    return {candidate_id,prior_revision_id:base.revision_id,
      reviewed_proposed_revision_id:target.selected_revision.revision_id,
      proposed_revision_selection:true,field:'reviewed_proposed_revision',
      target_concept_id:target.original_candidate.concept_id,target_profile:snapshot.extraction_profile,
      proposed_value:target.selected_revision.proposed_value,evidence};
  });
  const body={version:'proposed-revision-correction/1',base_analysis_snapshot_id:snapshot.analysis_snapshot_id,
    request:structuredClone(request),output:structuredClone(output),review:checked,
    request_digest:request.request_digest,response_digest:contentId('proposed-revision-source-review-output',output),
    operations,application:false,human_acceptance:false,publication:false};
  return {correction_id:contentId('proposed-revision-correction',body),...body};
}
module.exports={proposedRevisionBase,prepareProposedRevisionCorrection};
