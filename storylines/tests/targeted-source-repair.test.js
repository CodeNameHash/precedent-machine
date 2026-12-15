'use strict';

const test=require('node:test');
const assert=require('node:assert/strict');
const {createHash}=require('node:crypto');
const {buildTargetedSourceRepairRequest,validateTargetedSourceRepair,applyTargetedSourceRepair}
  =require('../scripts/experiments/targeted-source-repair.cjs');
const {buildRepairModelContext,verifyRepairModelContext}=require('../scripts/experiments/targeted-source-repair-model-context.cjs');

function fixture() {
  const candidate=(candidate_ref,source_unit_id,value)=>({candidate_ref,source_unit_id,
    concept_id:'contact.event',value,quotation:'Exact source.',
    field_evidence:Object.fromEntries(Object.keys(value).map(field=>[field,
      {support:[{origin:'CURRENT_UNIT',citations:[{source_unit_id,quotation:'Exact source.'}]}]}]))});
  const original_output={group_outputs:[
    {structural_group_id:'group-8',output:{candidates:[candidate('g4_conversations','unit-8',
      {relative_time:'From May 16, 2025 through August 17, 2025',actors:['Metsera','Party 3']})],
    unresolved_references:[],member_coverage:[{source_unit_id:'unit-8',state:'PARTIAL',concept_ids:['contact.event']}]}},
    {structural_group_id:'group-14',output:{candidates:[candidate('pfizer_support_condition','unit-14',
      {actors:['Pfizer','Metsera','Entities affiliated with ARCH Venture Partners','Validae Health, L.P.'],
      subject:'Required voting and support agreements.'})],unresolved_references:[],
    member_coverage:[{source_unit_id:'unit-14',state:'PARTIAL',concept_ids:['contact.event']}]}}
  ]};
  const source_request={purpose:'original-extraction',groups:[
    {structural_group:{structural_group_id:'group-8'},source_units:[{source_unit_id:'unit-8',
      text:'On May 16, Party 3 received data-room access and the parties engaged in conversations through August 17.'}],
    available_earlier_source_evidence:[]},
    {structural_group:{structural_group_id:'group-14'},source_units:[{source_unit_id:'unit-14',
      text:'Entities affiliated with ARCH Venture Partners and Validae Health, L.P. would enter into support agreements.'}],
    available_earlier_source_evidence:[]}
  ]};
  const allowed_targets=[{structural_group_id:'group-8',candidate_ref:'g4_conversations',field:'relative_time'},
    {structural_group_id:'group-14',candidate_ref:'pfizer_support_condition',field:'actors'}];
  return {original_output,source_request,allowed_targets,
    review_issues:['Check whether the date describes the start of conversations.',
      'Check whether the affiliate description applies to both named groups.']};
}
function operations(input) {
  return {operations:input.allowed_targets.map(target=>{
    const group=input.original_output.group_outputs.find(row=>row.structural_group_id===target.structural_group_id);
    const candidate=group.output.candidates.find(row=>row.candidate_ref===target.candidate_ref);
    return {...target,status:'NO_CHANGE',expected_value:structuredClone(candidate.value[target.field]),
      replacement_value:structuredClone(candidate.value[target.field]),
      source_unit_ids:[candidate.source_unit_id],reason:'The provided source supports the unchanged value.'};
  })};
}

test('repair request carries exact original values and sources without changing the input',()=>{
  const input=fixture(),before=structuredClone(input),request=buildTargetedSourceRepairRequest(input);
  assert.deepEqual(input,before);
  assert.deepEqual(request.original_output,input.original_output);
  assert.deepEqual(request.source_request,input.source_request);
  assert.deepEqual(request.allowed_targets,input.allowed_targets);
  assert.deepEqual(request.review_issues,input.review_issues);
  assert.equal(request.original_sha256,createHash('sha256').update(JSON.stringify(input.original_output)).digest('hex'));
  assert.equal(request.fact_acceptance,false);
  assert.deepEqual(request.human,{state:'NOT_REVIEWED'});
  assert.match(request.instructions,/may be wrong/);
  assert.match(request.instructions,/does not prove/);
  request.original_output.group_outputs[0].output.candidates[0].value.actors=[];
  assert.deepEqual(input,before);
});

test('compact repair context keeps each target group and its earlier source evidence unchanged',()=>{
  const input=fixture();input.allowed_targets=input.allowed_targets.slice(0,1);
  input.source_request.groups[0].available_earlier_source_evidence=[{evidence:{source_unit_id:'prior',quotation:'Earlier exact source.'}}];
  const request=buildTargetedSourceRepairRequest(input),before=structuredClone(request),model=buildRepairModelContext(request);
  assert.deepEqual(model.original_output.group_outputs,[request.original_output.group_outputs[0]]);
  assert.deepEqual(model.source_request.groups,[request.source_request.groups[0]]);
  assert.equal(model.original_sha256,request.original_sha256);
  assert.deepEqual(model.allowed_targets,request.allowed_targets);
  assert.deepEqual(request,before);
  const bytes=Buffer.from(JSON.stringify(model)),reservation={model_input_scope:model.model_input_scope,
    model_request_sha256:createHash('sha256').update(bytes).digest('hex')};
  assert.deepEqual(verifyRepairModelContext({request,reservation,model_request_bytes:bytes,compact_context:true}),model);
  assert.throws(()=>verifyRepairModelContext({request,reservation,model_request_bytes:bytes}),/explicitly selected/);
  assert.throws(()=>verifyRepairModelContext({request,reservation,compact_context:true}),/required/);
  assert.throws(()=>verifyRepairModelContext({request,reservation:{...reservation,model_request_sha256:'0'.repeat(64)},
    model_request_bytes:bytes,compact_context:true}),/hash changed/);
  model.source_request.groups[0].available_earlier_source_evidence=[];
  assert.throws(()=>verifyRepairModelContext({request,reservation,model_request_bytes:Buffer.from(JSON.stringify(model)),compact_context:true}),/context changed/);
  assert.equal(verifyRepairModelContext({request,reservation:{}}),null);
  const applied=applyTargetedSourceRepair(input,operations(input));
  assert.deepEqual(applied.expanded,input.original_output);
});

test('applies only checked direct-field changes and retains original identity, evidence and audit',()=>{
  const input=fixture(),before=structuredClone(input),output=operations(input);
  output.operations[0].status='CHECKED_CHANGE';
  output.operations[0].replacement_value='Through August 17, 2025';
  output.operations[1].status='CHECKED_CHANGE';
  output.operations[1].replacement_value=['Pfizer','Metsera',
    'Entities affiliated with ARCH Venture Partners and Validae Health, L.P.'];
  const result=applyTargetedSourceRepair(input,output);
  const expected=structuredClone(input.original_output);
  expected.group_outputs[0].output.candidates[0].value.relative_time='Through August 17, 2025';
  expected.group_outputs[1].output.candidates[0].value.actors=output.operations[1].replacement_value;
  assert.deepEqual(result.expanded,expected);
  assert.deepEqual(input,before);
  assert.deepEqual(result.audit.operations,output.operations);
  assert.equal(result.audit.original_sha256,buildTargetedSourceRepairRequest(input).original_sha256);
  assert.equal(result.fact_acceptance,false);
  assert.deepEqual(result.human,{state:'NOT_REVIEWED'});
});

test('no-change and unresolved outcomes retain all original values without accepting them',()=>{
  const input=fixture(),output=operations(input);
  output.operations[1].status='UNRESOLVED';
  output.operations[1].replacement_value=null;
  output.operations[1].reason='The cited wording does not resolve the requested attribution.';
  output.operations.reverse();
  assert.deepEqual(validateTargetedSourceRepair(output,input).operations,output.operations);
  const result=applyTargetedSourceRepair(input,output);
  assert.deepEqual(result.expanded,input.original_output);
  assert.equal(result.fact_acceptance,false);
  assert.equal(result.human.state,'NOT_REVIEWED');
  result.audit.operations[0].reason='changed';
  assert.notEqual(output.operations[0].reason,'changed');
});

test('rejects missing, duplicate and unauthorised operations or extra mutation surfaces',()=>{
  for(const mutate of [
    output=>{output.operations.pop();},
    output=>{output.operations.push(structuredClone(output.operations[0]));},
    output=>{output.operations[1]=structuredClone(output.operations[0]);},
    output=>{output.operations[0].field='actors';},
    output=>{output.operations[0].candidate_ref='other-candidate';},
    output=>{output.operations[0].structural_group_id='other-group';},
    output=>{output.operations[0].field='value.relative_time';},
    output=>{output.operations[0].field='actors[0]';},
    output=>{output.operations[0].field='candidate_ref';},
    output=>{output.operations[0].field='__proto__';},
    output=>{output.operations[0].review_state='ACCEPTED';},
    output=>{output.group_outputs=[];},
    output=>{output.operations[0].field_evidence={};},
    output=>{output.operations[0].status='ACCEPTED';}
  ]) {
    const input=fixture(),output=operations(input),before=structuredClone(input);mutate(output);
    assert.throws(()=>applyTargetedSourceRepair(input,output),/TARGETED_SOURCE_REPAIR_/);
    assert.deepEqual(input,before);
  }
});

test('rejects stale before-values, invalid statuses, changed no-change values and empty citations',()=>{
  for(const mutate of [
    output=>{output.operations[0].expected_value='Other initial value';},
    output=>{output.operations[1].expected_value.reverse();},
    output=>{output.operations[0].replacement_value='Changed under NO_CHANGE';},
    output=>{output.operations[0].status='CHECKED_CHANGE';},
    output=>{output.operations[0].status='CHECKED_CHANGE';output.operations[0].replacement_value=[];},
    output=>{output.operations[0].status='UNRESOLVED';},
    output=>{output.operations[0].source_unit_ids=[];},
    output=>{output.operations[0].source_unit_ids=[''];},
    output=>{output.operations[0].source_unit_ids=['unit-outside'];},
    output=>{output.operations[0].source_unit_ids=['unit-14'];},
    output=>{output.operations[0].source_unit_ids=['unit-8','unit-8'];},
    output=>{output.operations[0].reason=' ';},
    output=>{output.operations[0].replacement_value=undefined;},
    output=>{output.operations[0].replacement_value=NaN;}
  ]) {
    const input=fixture(),output=operations(input);mutate(output);
    assert.throws(()=>validateTargetedSourceRepair(output,input),/TARGETED_SOURCE_REPAIR_/);
  }
});

test('permits exact earlier context citations and null corrections without inventing evidence',()=>{
  const input=fixture();
  input.source_request.groups[1].available_earlier_source_evidence=[{
    evidence:{source_unit_id:'unit-8',quotation:'Earlier source context.'}}];
  const output=operations(input);
  output.operations[1].source_unit_ids=['unit-8','unit-14'];
  output.operations[0].status='CHECKED_CHANGE';output.operations[0].replacement_value=null;
  const result=applyTargetedSourceRepair(input,output);
  assert.equal(result.expanded.group_outputs[0].output.candidates[0].value.relative_time,null);
  assert.deepEqual(result.expanded.group_outputs[0].output.candidates[0].field_evidence,
    input.original_output.group_outputs[0].output.candidates[0].field_evidence);
});

test('rejects ambiguous source binding, duplicate targets, missing fields and compact input',()=>{
  for(const mutate of [
    input=>{input.allowed_targets=[];},
    input=>{input.allowed_targets.push({...input.allowed_targets[0]});},
    input=>{input.allowed_targets[0].field='missing';},
    input=>{input.allowed_targets[0].field='value.relative_time';},
    input=>{input.allowed_targets[0].field='constructor';},
    input=>{input.allowed_targets[0].expected_value='invented';},
    input=>{input.review_issues=[''];},
    input=>{input.review_issues=[];},
    input=>{input.source_request.groups.reverse();},
    input=>{input.source_request.groups[0].source_units=[];},
    input=>{input.original_output.group_outputs[0].output.evidence_definitions={};},
    input=>{input.original_output.group_outputs[0].output.candidates[0].field_evidence.relative_time=['q1'];},
    input=>{input.original_output.group_outputs[0].output.candidates.push(
      structuredClone(input.original_output.group_outputs[0].output.candidates[0]));},
    input=>{input.original_output.group_outputs[0].output.candidates[0].source_unit_id='unit-14';}
  ]) {
    const input=fixture();mutate(input);
    assert.throws(()=>buildTargetedSourceRepairRequest(input),/TARGETED_SOURCE_REPAIR_/);
  }
});

test('a source-ID match alone is not represented as factual validation or human review',()=>{
  const input=fixture(),output=operations(input);
  output.operations[0].status='CHECKED_CHANGE';
  output.operations[0].replacement_value='An unsupported date still needs independent source audit.';
  const result=applyTargetedSourceRepair(input,output);
  assert.equal(result.fact_acceptance,false);
  assert.equal(result.human.state,'NOT_REVIEWED');
  assert.equal(Object.hasOwn(result,'verified'),false);
  assert.match(buildTargetedSourceRepairRequest(input).instructions,/separate source audit/);
});
