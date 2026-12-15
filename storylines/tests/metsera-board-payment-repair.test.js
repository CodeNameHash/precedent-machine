'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {createHash}=require('node:crypto');
const {applyTargetedSourceRepair}=require('../scripts/experiments/targeted-source-repair.cjs');
const directory=path.join(__dirname,'../.extract-runs/combined-board-payment-repair-20260913');
const available=fs.existsSync(path.join(directory,'request.json'));
const read=file=>JSON.parse(fs.readFileSync(path.join(directory,file)));

test('recorded payment repair targets one selected original description and exact source 86',{skip:!available},()=>{
  const request=read('request.json'),binding=read('binding.json');
  assert.equal(binding.request_sha256,createHash('sha256').update(fs.readFileSync(path.join(directory,'request.json'))).digest('hex'));
  assert.equal(request.allowed_targets.length,1);
  const target=request.allowed_targets[0];
  assert.equal(target.candidate_ref,'g4_board_risk_assessment');assert.equal(target.field,'description');
  assert.equal(binding.selected_record_ref.selected_revision_id,'revision:2ad03d64248d4aeebd9b11dba1ba47f5033e39954b1f6b7def7499c1da68487f');
  const candidate=request.original_output.group_outputs.find(row=>row.structural_group_id===target.structural_group_id)
    .output.candidates.find(row=>row.candidate_ref===target.candidate_ref);
  assert.equal(candidate.source_unit_id,binding.source86.source_unit_id);
  assert(binding.source86.text.includes('the CVRs would not be paid'));
  assert(candidate.value.description.includes('holders would not receive CVRs'));
  assert(candidate.value.conditions.some(value=>value.includes('CVRs would not be paid')));
  assert.equal(binding.fact_acceptance,false);assert.equal(binding.human_review_state,'NOT_REVIEWED');
});

test('a targeted description change cannot mutate the other risk fields',{skip:!available},()=>{
  const request=read('request.json'),target=request.allowed_targets[0];
  const input=Object.fromEntries(['original_output','source_request','allowed_targets','review_issues'].map(key=>[key,request[key]]));
  const candidate=input.original_output.group_outputs.find(row=>row.structural_group_id===target.structural_group_id)
    .output.candidates.find(row=>row.candidate_ref===target.candidate_ref);
  const operation={...target,status:'CHECKED_CHANGE',expected_value:candidate.value.description,
    replacement_value:'Deliberately not a source-accepted test sentence.',source_unit_ids:[candidate.source_unit_id],reason:'Test of field boundaries only.'};
  const applied=applyTargetedSourceRepair(input,{operations:[operation]});
  const changed=applied.expanded.group_outputs.find(row=>row.structural_group_id===target.structural_group_id)
    .output.candidates.find(row=>row.candidate_ref===target.candidate_ref);
  assert.deepEqual({...changed.value,description:candidate.value.description},candidate.value);
  assert.deepEqual(changed.field_evidence,candidate.field_evidence);
  assert.equal(applied.fact_acceptance,false);
  assert.throws(()=>applyTargetedSourceRepair(input,{operations:[{...operation,field:'conditions'}]}),/OPERATION_INVALID/);
});
