'use strict';
const assert=require('node:assert/strict');
const {contentId}=require('./phase0-analysis');
const {expandBatchEvidence}=require('./compact-group-evidence');
const {normaliseStructuralGroupExtraction}=require('./process-structural-group-extraction');
const {createMemoryPhase1AStore,createCompletedModelRunRecord,storePhase1ASnapshot}=require('./phase1a-analysis');

function validateBoundedAddition(prepared,output,modelRunId='bounded-addition-validation'){
  const expanded=prepared.request.wire_format==='shared-evidence/1'?expandBatchEvidence(output):output;
  assert.deepEqual(Object.keys(expanded),['group_outputs']);
  assert.equal(expanded.group_outputs.length,prepared.request.groups.length);
  const targets=new Set(prepared.request.addition_scope.allowed_source_unit_ids),seen=new Set(),normalised=[];
  assert.equal(prepared.request.purpose,'bounded-source-addition');
  assert.equal(prepared.request.addition_scope.version,'bounded-source-addition/1');
  assert.equal(prepared.request.addition_scope.allowed_concept_id,'negotiation.event');
  assert.equal(prepared.request.addition_scope.fact_acceptance,false);
  assert.equal(targets.size,prepared.request.groups.length);
  prepared.request.groups.forEach((group,index)=>{
    const row=expanded.group_outputs[index];
    assert.equal(row.structural_group_id,group.structural_group.structural_group_id);
    assert.equal(prepared.contexts[index].structural_group_id,row.structural_group_id);
    assert.deepEqual(prepared.contexts[index].prior_context.prior_source_evidence,group.available_earlier_source_evidence);
    assert.equal(row.output.candidates.length,1,'ADDITION_EXACTLY_ONE_PER_TARGET');
    const candidate=row.output.candidates[0];
    assert(targets.has(candidate.source_unit_id)&&!seen.has(candidate.source_unit_id),'ADDITION_OUTSIDE_SCOPE');
    seen.add(candidate.source_unit_id);
    assert.equal(candidate.concept_id,'negotiation.event');
    assert.deepEqual(candidate.value.related_event_references,[]);
    assert.deepEqual(row.output.unresolved_references,[]);
    assert(row.output.member_coverage.every(member=>member.state==='PARTIAL'),'ADDITION_NO_COMPLETENESS_CLAIM');
    const result=normaliseStructuralGroupExtraction({section_manifest:prepared.section_manifest,
      source_units:group.source_units,structural_group_id:row.structural_group_id,
      extraction_profile:prepared.request.extraction_profile,producer_model_run_id:modelRunId,
      prior_context:prepared.contexts[index].prior_context,output:row.output});
    assert.equal(Object.values(result.member_results).flatMap(member=>member.candidates).length,1);
    assert.equal(Object.values(result.member_results).flatMap(member=>member.candidate_exclusions||[]).length,0);
    normalised.push(result);
  });
  assert.equal(seen.size,targets.size);
  return {expanded,normalised};
}

function appendBoundedSourceAddition({snapshot,prepared,model_run}){
  const {analysis_snapshot_id,...body}=snapshot;
  assert.equal(analysis_snapshot_id,contentId('analysis-snapshot',body));
  assert.equal(model_run.analysis_run_id,snapshot.analysis_run_id);
  assert.equal(model_run.purpose,'bounded-source-addition');
  const rebuilt=createCompletedModelRunRecord({...model_run,request:model_run.request,response:model_run.response});
  assert.deepEqual(rebuilt,model_run,'ADDITION_MODEL_RECORD_CHANGED');
  const {request_digest,...request}=model_run.request;
  assert.deepEqual(request,prepared.request);
  assert.deepEqual(request.extraction_profile,snapshot.extraction_profile);
  for(const group of prepared.request.groups){
    const original=snapshot.section_manifest.structural_groups.find(row=>row.structural_group_id===group.structural_group.structural_group_id);
    assert.deepEqual(original,group.structural_group,'ADDITION_GROUP_CHANGED');
    for(const unit of group.source_units){
      const saved=snapshot.source_units.find(row=>row.source_unit_id===unit.source_unit_id);assert(saved);
      for(const key of ['document_id','start_byte','end_byte','text','text_sha256'])assert.deepEqual(saved[key],unit[key],'ADDITION_SOURCE_CHANGED');
    }
  }
  for(const context of prepared.contexts){
    for(const unit of context.prior_context.source_units){
      const saved=snapshot.source_units.find(row=>row.source_unit_id===unit.source_unit_id);assert(saved);
      for(const key of ['document_id','start_byte','end_byte','text','text_sha256'])assert.deepEqual(saved[key],unit[key],'ADDITION_CONTEXT_CHANGED');
    }
  }
  const checked=validateBoundedAddition(prepared,model_run.response.output,model_run.model_run_id);
  const candidates=checked.normalised.flatMap(group=>Object.values(group.member_results).flatMap(row=>row.candidates));
  for(const candidate of candidates){
    assert(!snapshot.candidates.some(row=>row.candidate_id===candidate.candidate_id
      ||row.source_unit_id===candidate.source_unit_id&&row.concept_id===candidate.concept_id),'ADDITION_DUPLICATE');
    assert.equal(candidate.disposition,'review_queue');
    assert.equal(candidate.disposition_reason,'STRUCTURAL_GROUP_EXTRACTION_PROPOSED');
    assert.equal(candidate.review_state,'PROPOSED');
  }
  assert(!snapshot.model_runs.some(row=>row.model_run_id===model_run.model_run_id),'ADDITION_MODEL_ALREADY_PRESENT');
  const store=createMemoryPhase1AStore();store.putModelRun(model_run);
  const run={analysis_run_id:snapshot.analysis_run_id,transaction_id:snapshot.transaction_id,admission_set_id:snapshot.admission_set_id,
    extraction_profile:snapshot.extraction_profile,occurrence_identity_version:snapshot.occurrence_identity_version,
    unit_results:{},completed_source_unit_ids:[]};
  const derived=storePhase1ASnapshot({store,run,admission:{documents:snapshot.documents,sourceUnits:snapshot.source_units,sourceGaps:[]},options:{candidates}});
  const receiptBody={version:'bounded-source-addition/1',parent_analysis_snapshot_id:analysis_snapshot_id,
    producer_model_run_id:model_run.model_run_id,prepared:structuredClone(prepared),
    added_candidate_ids:candidates.map(row=>row.candidate_id),normalisation_ids:checked.normalised.map(row=>row.structural_group_normalisation_id),
    fact_acceptance:false,human_review:'NOT_REVIEWED'};
  const receipt={addition_id:contentId('bounded-source-addition',receiptBody),...receiptBody};
  const next={...structuredClone(body),candidates:[...body.candidates,...derived.candidates],
    occurrences:[...body.occurrences,...derived.occurrences],revisions:[...body.revisions,...derived.revisions],
    model_runs:[...body.model_runs,...derived.model_runs],bounded_source_additions:[...(body.bounded_source_additions||[]),receipt]};
  for(const [key,id]of [['candidates','candidate_id'],['occurrences','occurrence_id'],['revisions','revision_id']]){
    assert.equal(new Set(next[key].map(row=>row[id])).size,next[key].length,'ADDITION_ID_COLLISION');
  }
  return {analysis_snapshot_id:contentId('analysis-snapshot',next),...next};
}

async function verifyBoundedSourceAdditions(snapshot,analysisStore){
  if(!snapshot.bounded_source_additions?.length)return;
  const receipt=snapshot.bounded_source_additions.at(-1);
  const parent=await analysisStore.getSnapshot(receipt.parent_analysis_snapshot_id);assert(parent,'ADDITION_PARENT_MISSING');
  const runs=await analysisStore.listModelRuns(snapshot.analysis_run_id);
  const selected=runs.filter(row=>row.model_run_id===receipt.producer_model_run_id);assert.equal(selected.length,1);
  const expected=appendBoundedSourceAddition({snapshot:parent,prepared:receipt.prepared,model_run:selected[0]});
  assert.deepEqual(snapshot,expected,'ADDITION_REPLAY_CHANGED');
  await verifyBoundedSourceAdditions(parent,analysisStore);
}
function rebindAdditionDraftSelections({base_snapshot,parent_snapshot,addition_snapshot,prepared,model_run,selections}){
  assert.deepEqual(addition_snapshot,appendBoundedSourceAddition({snapshot:parent_snapshot,prepared,model_run}));
  const checked=require('./automated-source-correction').createAutomatedDraftRevisionSelections({base_snapshot,current_snapshot:parent_snapshot,
    selections:selections.map(row=>({candidate_id:row.candidate_id,prior_revision_id:row.prior_revision_id,
      selected_revision_id:row.selected_revision_id,automated_source_correction_id:row.automated_source_correction_id}))});
  assert.deepEqual(selections,checked,'ADDITION_PARENT_SELECTION_CHANGED');
  return selections.map(({automated_draft_revision_selection_id,...row})=>{
    const body={...row,current_analysis_snapshot_id:addition_snapshot.analysis_snapshot_id};
    return {automated_draft_revision_selection_id:contentId('automated-draft-revision-selection',body),...body};
  });
}
module.exports={validateBoundedAddition,appendBoundedSourceAddition,verifyBoundedSourceAdditions,rebindAdditionDraftSelections};
