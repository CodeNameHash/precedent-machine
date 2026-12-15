'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {contentId}=require('../lib/storylines/phase0-analysis');
const {sha256}=require('../lib/storylines/utf8-coordinates');
const {createStructuralGroupId}=require('../lib/storylines/background-section-source');
const {PHASE2_PROCESS_PROFILE}=require('../lib/storylines/phase2-process-profile');
const {STRUCTURAL_RANGE_COLLECTION_VERSION_V2}=require('../lib/storylines/process-structural-range-profiles');
const {createCompletedModelRunRecord,createMemoryPhase1AStore}=require('../lib/storylines/phase1a-analysis');
const {validateBoundedAddition,appendBoundedSourceAddition,verifyBoundedSourceAdditions}=require('../lib/storylines/bounded-source-addition');

function fixture(){
  const text='Buyer required antitrust approval.';
  const unit={source_unit_id:'source-unit:1',document_id:'document:1',start_byte:0,end_byte:Buffer.byteLength(text),text,text_sha256:sha256(text)};
  const paragraph={paragraph_id:'paragraph:1',start_byte:unit.start_byte,end_byte:unit.end_byte,fragment_index:0,fragment_count:1,text_kind:'paragraph'};
  const groupBody={schema:'storylines-source-unit-structural-group/1.0.0',document_id:unit.document_id,group_kind:'TABLE_ROW',group_tag_name:'tr',
    group_raw_start_byte:0,group_raw_end_byte:100,group_structural_signature:'row-1',members:[{source_unit_id:unit.source_unit_id,start_byte:0,end_byte:unit.end_byte,
      text_sha256:unit.text_sha256,paragraph_id:paragraph.paragraph_id,paragraph_fragment_index:0,paragraph_fragment_count:1,group_member_index:0,group_member_count:1}]};
  const group={structural_group_id:createStructuralGroupId(groupBody),...groupBody};
  const {text:ignored,...coordinate}=unit;
  const manifestBody={collection_version:STRUCTURAL_RANGE_COLLECTION_VERSION_V2,document_id:unit.document_id,source_unit_ids:[unit.source_unit_id],
    units:[{...coordinate,sequence_index:0}],structural_groups:[group],unit_provenance:[{source_unit_id:unit.source_unit_id,paragraph_ref:paragraph,
      structural_group_ref:{structural_group_id:group.structural_group_id,group_member_index:0,group_member_count:1}}]};
  const manifest={section_manifest_id:contentId('ordered-section-manifest',manifestBody),...manifestBody};
  const context={schema:'storylines-validated-prior-context/1.0.0',section_manifest_id:manifest.section_manifest_id,completed_structural_groups:[],source_units:[],candidates:[],prior_source_evidence:[]};
  const value={actors:['Buyer'],conditions:['antitrust approval'],disclosed_position:text,negotiation_date:null,position_owner:'Buyer',related_event_references:[],relative_time:null,subject:'Required approval'};
  const output={group_outputs:[{structural_group_id:group.structural_group_id,output:{candidates:[{candidate_ref:'approval',source_unit_id:unit.source_unit_id,
    concept_id:'negotiation.event',value,quotation:text,field_evidence:Object.fromEntries(Object.keys(value).map(key=>[key,{support:[{origin:'CURRENT_UNIT',citations:[{source_unit_id:unit.source_unit_id,quotation:text}]}]}]))}],
    unresolved_references:[],member_coverage:[{source_unit_id:unit.source_unit_id,state:'PARTIAL',concept_ids:['negotiation.event']}]
  }}]};
  const request={purpose:'bounded-source-addition',instructions:'Extract the omitted approvals only.',extraction_profile:PHASE2_PROCESS_PROFILE,
    groups:[{structural_group:group,source_units:[unit],available_earlier_source_evidence:[],extraction_role:'OWNED'}],
    addition_scope:{version:'bounded-source-addition/1',original_result_sha256:'a'.repeat(64),allowed_source_unit_ids:[unit.source_unit_id],allowed_concept_id:'negotiation.event',fact_acceptance:false}};
  const prepared={request,section_manifest:manifest,contexts:[{structural_group_id:group.structural_group_id,prior_context:context}]};
  const body={analysis_run_id:'analysis-run:1',transaction_id:'transaction:1',admission_set_id:'admission:1',extraction_profile:PHASE2_PROCESS_PROFILE,
    documents:[{document_id:unit.document_id}],source_units:[unit],section_manifest:manifest,candidates:[],revisions:[],occurrences:[],model_runs:[],coverage_records:[{state:'PARTIAL'}]};
  const snapshot={analysis_snapshot_id:contentId('analysis-snapshot',body),...body};
  const model=createCompletedModelRunRecord({analysis_run_id:body.analysis_run_id,purpose:request.purpose,request,
    response:{provider:'test',model:'test',parameters:{},output,usage:{input_tokens:10,output_tokens:5,cost_usd:0}},prompt_template_digest:'prompt:1',
    extraction_profile_version:PHASE2_PROCESS_PROFILE.version,source_unit_digest:'source:1',started_at_ms:0,completed_at_ms:1});
  return {prepared,output,snapshot,model_run:model};
}

test('narrow additions preserve the parent and replay against the recorded model',async()=>{
  const input=fixture(),original=structuredClone(input.snapshot),next=appendBoundedSourceAddition(input);
  assert.deepEqual(input.snapshot,original);assert.equal(next.candidates.length,1);assert.equal(next.candidates[0].review_state,'PROPOSED');
  assert.deepEqual(next.coverage_records,original.coverage_records);assert.equal(next.bounded_source_additions[0].fact_acceptance,false);
  const store=createMemoryPhase1AStore();store.putSnapshot(original);store.putModelRun(input.model_run);
  await verifyBoundedSourceAdditions(next,store);
  next.candidates[0].value.position_owner='Someone else';await assert.rejects(verifyBoundedSourceAdditions(next,store),/ADDITION_REPLAY_CHANGED/);
});
test('additions refuse facts outside the approved target and completeness claims',()=>{
  const {prepared,output}=fixture();output.group_outputs[0].output.candidates[0].source_unit_id='outside';
  assert.throws(()=>validateBoundedAddition(prepared,output),/ADDITION_OUTSIDE_SCOPE/);
  const second=fixture();second.output.group_outputs[0].output.member_coverage[0].state='COMPLETE';
  assert.throws(()=>validateBoundedAddition(second.prepared,second.output),/ADDITION_NO_COMPLETENESS_CLAIM/);
});
test('additions refuse model tampering, changed source, and duplicate candidates',()=>{
  const first=fixture();first.model_run.response.output.group_outputs[0].output.candidates[0].value.position_owner='Unknown';
  assert.throws(()=>appendBoundedSourceAddition(first),/ADDITION_MODEL_RECORD_CHANGED/);
  const second=fixture();second.prepared.request.groups[0].source_units[0].text='Changed';
  assert.throws(()=>appendBoundedSourceAddition(second));
  const third=fixture(),next=appendBoundedSourceAddition(third);
  assert.throws(()=>appendBoundedSourceAddition({...third,snapshot:next}),/ADDITION_DUPLICATE/);
});
