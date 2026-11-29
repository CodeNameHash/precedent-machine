'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {contentId}=require('../lib/storylines/phase0-analysis');
const {buildCombinedMeaningRepairRequest,applyCombinedMeaningRepair}=require('../lib/server/combined-search-meaning-repair');
const {QUESTION}=require('../lib/server/combined-search-meaning');

function fixture(){
  const sources=[{index:0,source_unit_id:'u0',text:'The Board found Party 1 insufficient because of low value and regulatory risk. It directed continued talks.'},{index:1,source_unit_id:'u1',text:'Party 1 proposed cash.'}];
  const records=[{record_ref:{record_id:'decision',concept_id:'governance.decision'},value:{decision_body:'Board'},source_indices:[0],evidence_span_ids:[],held_fields:[]},{record_ref:{record_id:'proposal',concept_id:'bid.proposal'},value:{bidder:'Party 1'},source_indices:[1],evidence_span_ids:[],held_fields:[]}];
  const body={schema:'combined-search-meaning-request/1',question:QUESTION,bindings:{index_id:'index'},events:[{event_id:'board',anchor_record_id:'decision',member_record_ids:['decision'],context_record_ids:['proposal']}],records,evidence:[],source_units:sources,fact_acceptance:false};
  const meaning_request={...body,request_id:contentId('combined-search-meaning-request',body)};
  const claim=text=>({text,record_ids:['decision'],source_indices:[0]});
  const finding={id:'m001',event_id:'board',kind:'INSUFFICIENT',decision:claim('Board found the proposal insufficient.'),proposal:{record_ids:['proposal'],bidder:'Party 1',label:'Cash proposal',source_indices:[1]},reasons_state:'DISCLOSED',reasons:[claim('Low value.')],conditions:[claim('The Board continued talks.')],related_communications:[],source_indices:[0,1],source_quotes:sources.map(s=>({source_index:s.index,quotation:s.text})),uncertainty:[]};
  const untouched={...structuredClone(finding),id:'m002'};
  const output={schema:'combined-search-meaning-result/1',question:QUESTION,status:'FOUND',findings:[finding,untouched],event_checks:[{event_id:'board',state:'FINDING',finding_ids:['m001','m002'],reason:'Assessments.'}],limitations:[],source_examination:'MODEL_REPORTED_ONLY',fact_acceptance:false,human_review:'NOT_REVIEWED'};
  const targets=[{finding_id:'m001',field:'reasons',issue_category:'MATERIAL_REASON_OMISSION'},{finding_id:'m001',field:'conditions',issue_category:'DIRECTION_REPORTED_AS_COMPLETED_CONDUCT'}];
  const repair_request=buildCombinedMeaningRepairRequest({meaning_request,output,targets});
  const model_result={schema:'combined-meaning-field-repair-result/1',operations:repair_request.targets.map(t=>({finding_id:t.finding_id,field:t.field,status:'CHECKED_CHANGE',expected_value:t.expected_value,replacement_value:[claim(t.field==='reasons'?'Low value and regulatory risk.':'The Board directed continued talks.')],source_indices:[0],reason:'The supplied source states this.'})),fact_acceptance:false,human_review:'NOT_REVIEWED'};
  return {meaning_request,output,repair_request,model_result};
}

test('repair contains only affected findings and changes only named fields',()=>{
  const input=fixture();assert.deepEqual(input.repair_request.findings.map(f=>f.id),['m001']);
  const result=applyCombinedMeaningRepair(input);
  assert.deepEqual(result.checked_result.output.findings[1],input.output.findings[1]);
  assert.deepEqual(result.checked_result.output.findings[0].decision,input.output.findings[0].decision);
  assert.equal(input.output.findings[0].reasons[0].text,'Low value.');
  assert.equal(result.checked_result.structural_validation,'PASS');assert.equal(result.fact_acceptance,false);
  assert.equal(result.semantic_validation,'NOT_ACCEPTED');
});

test('wrong targets, changed before-values, fabricated references and acceptance fail',()=>{
  for(const mutate of [
    x=>{x.model_result.operations[0].field='decision';},
    x=>{x.model_result.operations[0].expected_value=[];},
    x=>{x.model_result.operations[0].replacement_value[0].record_ids=['missing'];},
    x=>{x.model_result.operations[0].source_indices=[99];},
    x=>{x.model_result.operations.push(x.model_result.operations[0]);},
    x=>{x.model_result.operations[0].replacement_value=[];},
    x=>{x.model_result.fact_acceptance=true;}
  ]){const x=fixture();mutate(x);assert.throws(()=>applyCombinedMeaningRepair(x),/COMBINED_MEANING_REPAIR_/);}
});

test('rehashed forged source or original output cannot be used for correction',()=>{
  const x=fixture();x.repair_request.source_units[0].text='A different source.';
  const {request_id,...body}=x.repair_request;x.repair_request.request_id=contentId('combined-meaning-field-repair-request',body);
  assert.throws(()=>applyCombinedMeaningRepair(x),/SOURCE_BINDING_INVALID/);
  const y=fixture();y.output.findings[0].reasons=[];
  assert.throws(()=>applyCombinedMeaningRepair(y),/BINDING_INVALID/);
});

test('unresolved operations preserve original content and remain unresolved',()=>{
  const x=fixture();x.model_result.operations.forEach(o=>{o.status='UNRESOLVED';o.replacement_value=null;o.reason='Cannot resolve this source issue.';});
  const applied=applyCombinedMeaningRepair(x);
  assert.deepEqual(applied.checked_result.output,x.output);assert.equal(applied.unresolved_targets.length,2);
  x.model_result.operations[0].replacement_value=[];
  assert.throws(()=>applyCombinedMeaningRepair(x),/NON_CHANGE_REPLACEMENT/);
});
