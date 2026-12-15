'use strict';
const {isDeepStrictEqual:equal}=require('node:util');
const {contentId}=require('./phase0-analysis');
const {createCompletedModelRunRecord,verifyQuotation}=require('./phase1a-analysis');
const {currentRevision}=require('./revision-lineage');
const {getProcessProfileDefinition,validateProcessValueForProfile}=require('./process-profile-runtime');
const {encodeCombinedModelReferences}=require('../server/combined-model-reference-codec');
const {expandGroupingResolutionRecordHandles}=require('../server/combined-event-grouping-generation');
const clone=value=>structuredClone(value);
const fail=code=>{throw Error('RECORDED_REFERENCE_CORRECTION_'+code);};
const without=(value,key)=>Object.fromEntries(Object.entries(value).filter(([field])=>field!==key));
const SCHEMA='storylines-recorded-reference-correction/1.0.0';
function checkedSnapshot(snapshot) {
  if(snapshot?.analysis_snapshot_id!==contentId('analysis-snapshot',without(snapshot,'analysis_snapshot_id')))fail('SNAPSHOT_INVALID');
}
function inspect(snapshot,provenance,modelRun=null) {
  if(!provenance||!['recorded-grouping-reference-correction-proof/1','recorded-grouping-reference-correction-proof/2'].includes(provenance.schema)
    ||provenance.human_review!=='NOT_REVIEWED'||provenance.fact_acceptance!==false)fail('PROVENANCE_INVALID');
  const {request,reference_binding,raw_output,resolution_id,source_review}=provenance;
  const encoding=encodeCombinedModelReferences(request);
  if(!equal(encoding.reference_binding,reference_binding))fail('DICTIONARY_CHANGED');
  if(modelRun) {
    const rebuilt=createCompletedModelRunRecord({analysis_run_id:modelRun.analysis_run_id,purpose:modelRun.purpose,request:modelRun.request,response:modelRun.response,
      prompt_template_digest:modelRun.prompt_template_digest,extraction_profile_version:modelRun.extraction_profile_version,
      source_unit_digest:modelRun.source_unit_digest,started_at_ms:modelRun.started_at_ms,completed_at_ms:modelRun.completed_at_ms});
    if(!equal(rebuilt,modelRun)||!equal(without(modelRun.request,'request_digest'),encoding.model_request)
      ||!equal(modelRun.response.output,raw_output)||modelRun.analysis_run_id!==snapshot.analysis_run_id)fail('MODEL_RUN_CHANGED');
  }
  const converted=request.schema==='combined-event-grouping-request/3'
    ?require('../server/combined-event-grouping-packet').convertRecordedGroupingPacket(raw_output,{request,...encoding})
    :expandGroupingResolutionRecordHandles(raw_output,{request,...encoding});
  const resolutionBindings=converted.validation.reference_resolution_bindings||converted.output.reference_resolutions.map(row=>({
    unresolved_reference_id:row.unresolved_reference_id,
    resolution_id:contentId('combined-proposed-reference-resolution',{request_id:request.request_id,row})}));
  const binding=resolutionBindings.find(row=>row.resolution_id===resolution_id);
  const resolution=converted.output.reference_resolutions.find(row=>row.unresolved_reference_id===binding?.unresolved_reference_id);
  const scalar=provenance.schema==='recorded-grouping-reference-correction-proof/2';
  if(!resolution||resolution.state!=='PROPOSED_TARGETS'
    ||resolution.target_field!==(scalar?'prior_bid_reference':'member_bid_references')
    ||resolution.owner_record_ref.concept_id!==(scalar?'bid.change':'bid.collective_offer_label')
    ||source_review?.resolution_id!==resolution_id||source_review?.state!=='SUPPORTED_PROPOSAL_NOT_SELECTED'
    ||source_review?.unresolved_reference_id!==resolution.unresolved_reference_id||!equal(source_review.evidence,resolution.evidence)
    ||source_review.reference_list_complete!==scalar||source_review.selected_value_unchanged!==true||typeof source_review.rationale!=='string'||!source_review.rationale.trim())fail('SOURCE_REVIEW_INVALID');
  const issue=snapshot.unresolved_references.find(row=>row.unresolved_reference_id===resolution.unresolved_reference_id);
  const suppliedIssue=request.reference_limitations.find(row=>row.unresolved_reference_id===resolution.unresolved_reference_id);
  if(!issue||issue.related_candidate_id!==resolution.owner_record_ref.record_id||issue.state!=='UNRESOLVED'
    ||issue.reference_text!==suppliedIssue.reference_text||!equal(issue.evidence,suppliedIssue.evidence)
    ||provenance.parent_fact_account_id!==request.fact_account_id)fail('ORIGINAL_ISSUE_CHANGED');
  const candidate=snapshot.candidates.find(c=>c.candidate_id===resolution.owner_record_ref.record_id);
  const prior=snapshot.revisions.find(r=>r.revision_id===resolution.owner_record_ref.selected_revision_id);
  if(!candidate||!prior||prior.candidate_id!==candidate.candidate_id||candidate.concept_id!==resolution.owner_record_ref.concept_id
    ||prior.occurrence_id!==resolution.owner_record_ref.occurrence_id||!equal(prior.proposed_value,resolution.selected_value))fail('OWNER_CHANGED');
  for(const unit of request.source_units) {
    const saved=snapshot.source_units.find(u=>u.source_unit_id===unit.source_unit_id);
    if(!saved||saved.text!==unit.text)fail('SOURCE_CHANGED');
  }
  for(const quote of resolution.evidence) {
    const unit=snapshot.source_units.find(u=>u.source_unit_id===quote.source_unit_id);
    const verified=unit&&verifyQuotation(unit,quote.quotation);
    if(!verified||verified.evidence_span_id!==quote.evidence_span_id)fail('SOURCE_EVIDENCE_CHANGED');
  }
  const def=getProcessProfileDefinition(snapshot.extraction_profile).concepts[candidate.concept_id].value_schema[resolution.target_field];
  if(def.type!==(scalar?'reference':'reference_array'))fail('FIELD_TYPE_INVALID');
  const proposed=resolution.proposed_target_record_refs.map(ref=>{
    const target=snapshot.candidates.find(c=>c.candidate_id===ref.record_id),revision=snapshot.revisions.find(r=>r.revision_id===ref.selected_revision_id);
    const supplied=request.records.find(r=>r.record_ref.record_id===ref.record_id);
    const targetUnit=target&&snapshot.source_units.find(unit=>unit.source_unit_id===target.evidence.source_unit_id);
    const targetEvidence=targetUnit&&verifyQuotation(targetUnit,target.evidence.quotation);
    const covered=targetEvidence?.evidence_span_id===target?.evidence.evidence_span_id&&resolution.evidence.some(quote=>{
      if(quote.record_id!==ref.record_id)return false;
      if(quote.evidence_span_id===target.evidence.evidence_span_id)return true;
      if(!scalar||quote.source_unit_id!==targetUnit.source_unit_id||!supplied?.evidence_span_ids.includes(quote.evidence_span_id))return false;
      const cited=verifyQuotation(targetUnit,quote.quotation);
      return cited?.evidence_span_id===quote.evidence_span_id&&cited.start_byte<=targetEvidence.start_byte&&cited.end_byte>=targetEvidence.end_byte;
    });
    if(!target||!revision||revision.candidate_id!==ref.record_id||revision.occurrence_id!==ref.occurrence_id
      ||target.concept_id!==ref.concept_id||ref.concept_id!==def.reference_concept||!equal(supplied.record_ref,ref)
      ||!equal(revision.proposed_value,supplied.value)||!covered)fail('TARGET_CHANGED');
    return {kind:'CANDIDATE',candidate_id:ref.record_id,concept_id:ref.concept_id,evidence_span_id:target.evidence.evidence_span_id};
  });
  const before=prior.proposed_value[resolution.target_field];
  let replacement;
  if(scalar){
    if(prior.proposed_value.revised_bid_reference?.kind!=='CANDIDATE')fail('SCALAR_REVISED_TARGET_REQUIRED');
    if(before!==null||proposed.length!==1||proposed[0].candidate_id===candidate.candidate_id
      ||proposed[0].candidate_id===prior.proposed_value.revised_bid_reference?.candidate_id)fail('SCALAR_TARGET_INVALID');
    replacement=proposed[0];
  }else{
    if(!Array.isArray(before)||before.some(ref=>!proposed.some(next=>equal(next,ref))))fail('NOT_APPEND_ONLY');
    replacement=[...clone(before),...proposed.filter(ref=>!before.some(old=>equal(old,ref)))];
    if(replacement.length===before.length)fail('NO_REFERENCE_ADDED');
  }
  const value={...clone(prior.proposed_value),[resolution.target_field]:replacement};
  validateProcessValueForProfile(snapshot.extraction_profile,candidate.concept_id,value);
  return {resolution,candidate,prior,replacement,value,converted};
}
function assertRecordedReferenceCorrection(correction,snapshot) {
  const checked=inspect(snapshot,correction.reference_resolution_provenance);
  if(correction.schema!==SCHEMA||correction.status!=='CHECKED_CHANGE'||correction.field!==checked.resolution.target_field
    ||correction.candidate_id!==checked.candidate.candidate_id||correction.prior_revision_id!==checked.prior.revision_id
    ||!equal(correction.expected_value,checked.prior.proposed_value[checked.resolution.target_field])||!equal(correction.replacement_value,checked.replacement)
    ||correction.original_normalisation_id!==null||correction.repaired_normalisation_id!==null||correction.repaired_candidate_id!==null
    ||correction.candidate_ref!==null||correction.structural_group_id!==checked.candidate.structural_group_id)fail('CORRECTION_CHANGED');
  if(correction.parent_analysis_snapshot_id!==correction.reference_resolution_provenance.parent_analysis_snapshot_id)fail('PARENT_BINDING_CHANGED');
  const ids=[...new Set(checked.resolution.evidence.map(q=>q.source_unit_id))].sort();
  const full=ids.map(id=>verifyQuotation(snapshot.source_units.find(u=>u.source_unit_id===id),snapshot.source_units.find(u=>u.source_unit_id===id).text)).sort((a,b)=>a.evidence_span_id.localeCompare(b.evidence_span_id));
  if(!equal(correction.source_unit_ids,ids)||!equal(correction.evidence,full))fail('CORRECTION_EVIDENCE_CHANGED');
  return true;
}
function verifyRecordedReferenceCorrectionModelRun(snapshot,correction,modelRun) {
  inspect(snapshot,correction.reference_resolution_provenance,modelRun);assertRecordedReferenceCorrection(correction,snapshot);
  if(correction.producer_model_run_id!==modelRun.model_run_id||correction.model_request_digest!==modelRun.request_digest
    ||correction.model_response_digest!==modelRun.response_digest)fail('MODEL_DIGEST_CHANGED');
  return true;
}
function appendRecordedReferenceCorrection({base_snapshot:base,current_snapshot:current,fact_account:facts,recorded_model_run:modelRun,provenance,recorded_model_runs:priorRuns}) {
  const api=require('./automated-source-correction');checkedSnapshot(base);checkedSnapshot(current);
  api.verifyAutomatedSourceCorrectionModelRuns(current,priorRuns);
  if(base.analysis_run_id!==current.analysis_run_id||!equal(base.candidates,current.candidates))fail('BASE_CHANGED');
  if(!facts||facts.account_id!==contentId('combined-fact-account',without(facts,'account_id'))
    ||facts.source_binding.analysis_snapshot_id!==current.analysis_snapshot_id||facts.account_id!==provenance.parent_fact_account_id
    ||provenance.parent_analysis_snapshot_id!==current.analysis_snapshot_id||facts.source_account_id!==provenance.request.source_account_id)fail('FACT_ACCOUNT_CHANGED');
  for(const supplied of provenance.request.records) {
    const selected=facts.records.find(row=>row.record_ref.record_id===supplied.record_ref.record_id);
    if(!selected||!equal(selected.record_ref,supplied.record_ref)||!equal(selected.record.value,supplied.value)
      ||!equal(selected.selected_evidence_span_ids,supplied.evidence_span_ids))fail('SELECTED_RECORD_CHANGED');
  }
  const checked=inspect(current,provenance,modelRun);
  const selectedFact=facts.records.find(row=>row.record_ref.record_id===checked.candidate.candidate_id);
  if(!selectedFact||selectedFact.record_ref.selected_revision_id!==checked.prior.revision_id)fail('SELECTED_RECORD_CHANGED');
  if(currentRevision(current.revisions,checked.candidate.candidate_id).revision_id!==checked.prior.revision_id
    ||current.model_runs.some(row=>row.model_run_id===modelRun.model_run_id))fail('CURRENT_OWNER_CHANGED');
  const sourceIds=[...new Set(checked.resolution.evidence.map(q=>q.source_unit_id))].sort();
  const evidence=sourceIds.map(id=>verifyQuotation(current.source_units.find(u=>u.source_unit_id===id),current.source_units.find(u=>u.source_unit_id===id).text))
    .sort((a,b)=>a.evidence_span_id.localeCompare(b.evidence_span_id));
  const body={schema:SCHEMA,base_analysis_snapshot_id:base.analysis_snapshot_id,parent_analysis_snapshot_id:current.analysis_snapshot_id,
    candidate_id:checked.candidate.candidate_id,prior_revision_id:checked.prior.revision_id,structural_group_id:checked.candidate.structural_group_id,candidate_ref:null,
    field:checked.resolution.target_field,status:'CHECKED_CHANGE',expected_value:clone(checked.prior.proposed_value[checked.resolution.target_field]),replacement_value:checked.replacement,
    source_unit_ids:sourceIds,evidence,reason:provenance.source_review.rationale,producer_model_run_id:modelRun.model_run_id,
    model_request_digest:modelRun.request_digest,model_response_digest:modelRun.response_digest,
    original_normalisation_id:null,repaired_normalisation_id:null,repaired_candidate_id:null,reference_resolution_provenance:clone(provenance),
    fact_acceptance:false,human_review_state:'NOT_REVIEWED'};
  const correction={automated_source_correction_id:contentId('automated-source-correction',body),...body};
  const correctionProvenance={schema:'storylines-automated-source-correction-provenance/1.0.0',automated_source_correction_id:correction.automated_source_correction_id,
    base_analysis_snapshot_id:base.analysis_snapshot_id,parent_analysis_snapshot_id:current.analysis_snapshot_id,field:body.field,evidence:clone(evidence),human_review_state:'NOT_REVIEWED'};
  const revisionBody={occurrence_id:checked.prior.occurrence_id,candidate_id:checked.candidate.candidate_id,prior_revision_id:checked.prior.revision_id,
    proposed_value:checked.value,evidence_span_id:checked.prior.evidence_span_id,
    evidence_span_ids:[...new Set([...selectedFact.selected_evidence_span_ids,...evidence.map(e=>e.evidence_span_id)])].sort(),
    field_evidence:clone(checked.prior.field_evidence||checked.candidate.field_evidence),producer_model_run_id:modelRun.model_run_id,
    disposition:'review_queue',disposition_reason:'AUTOMATED_SOURCE_CORRECTION_PROPOSED',review_state:'PROPOSED',
    automated_source_correction_id:correction.automated_source_correction_id,automated_source_correction_provenance:correctionProvenance};
  const revision={revision_id:contentId('revision',revisionBody),...revisionBody};
  const modelProjection={model_run_id:modelRun.model_run_id,purpose:modelRun.purpose,request_digest:modelRun.request_digest,response_digest:modelRun.response_digest,
    provider:modelRun.response.provider,model:modelRun.response.model,parameters:clone(modelRun.response.parameters),usage:clone(modelRun.response.usage),
    prompt_template_digest:modelRun.prompt_template_digest,extraction_profile_version:modelRun.extraction_profile_version,source_unit_digest:modelRun.source_unit_digest,cost_usd:modelRun.cost_usd};
  const snapshotBody={...clone(without(current,'analysis_snapshot_id')),revisions:[...clone(current.revisions),revision],
    model_runs:[...clone(current.model_runs),modelProjection],automated_source_corrections:[...clone(current.automated_source_corrections||[]),correction]};
  const snapshot={analysis_snapshot_id:contentId('analysis-snapshot',snapshotBody),...snapshotBody};
  api.assertAutomatedSourceCorrectionSnapshot(snapshot);api.verifyAutomatedSourceCorrectionModelRuns(snapshot,[...priorRuns,modelRun]);
  return {snapshot,correction,revision,recorded_model_run:clone(modelRun),state:'PREPARED_NOT_SELECTED',provider_calls:0,fact_acceptance:false};
}
function appendRecordedReferenceCorrections({proposals,...input}) {
  if(!Array.isArray(proposals)||!proposals.length)fail('BATCH_EMPTY');
  const prepared=proposals.map(proposal=>{
    if(!proposal||!equal(Object.keys(proposal).sort(),['provenance','recorded_model_run']))fail('BATCH_PROPOSAL_INVALID');
    return appendRecordedReferenceCorrection({...input,recorded_model_run:proposal.recorded_model_run,provenance:proposal.provenance});
  });
  const candidates=new Set(),runs=new Map();
  for(const result of prepared) {
    if(candidates.has(result.correction.candidate_id))fail('BATCH_CANDIDATE_DUPLICATE');
    candidates.add(result.correction.candidate_id);
    const run=result.recorded_model_run,previous=runs.get(run.model_run_id);
    if(previous&&!equal(previous,run))fail('BATCH_MODEL_RUN_CHANGED');
    runs.set(run.model_run_id,run);
  }
  const current=input.current_snapshot;
  const projections=new Map(prepared.flatMap(result=>result.snapshot.model_runs.slice(current.model_runs.length))
    .map(row=>[row.model_run_id,row]));
  const body={...clone(without(current,'analysis_snapshot_id')),
    revisions:[...clone(current.revisions),...prepared.map(result=>result.revision)],
    model_runs:[...clone(current.model_runs),...projections.values()],
    automated_source_corrections:[...clone(current.automated_source_corrections||[]),...prepared.map(result=>result.correction)]};
  const snapshot={analysis_snapshot_id:contentId('analysis-snapshot',body),...body};
  const api=require('./automated-source-correction');
  api.assertAutomatedSourceCorrectionSnapshot(snapshot);
  api.verifyAutomatedSourceCorrectionModelRuns(snapshot,[...input.recorded_model_runs,...runs.values()]);
  return {snapshot,corrections:prepared.map(result=>result.correction),revisions:prepared.map(result=>result.revision),
    recorded_model_runs:[...runs.values()],state:'PREPARED_NOT_SELECTED',provider_calls:0,fact_acceptance:false};
}
module.exports={appendRecordedReferenceCorrection,appendRecordedReferenceCorrections,assertRecordedReferenceCorrection,verifyRecordedReferenceCorrectionModelRun,SCHEMA};
