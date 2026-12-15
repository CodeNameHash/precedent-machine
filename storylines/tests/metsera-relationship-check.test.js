'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {requestFor}=require('../scripts/experiments/run-metsera-relationship-check.cjs');
const {validateRelationshipCheck}=require('../scripts/experiments/metsera-relationship-check.cjs');
const directory=path.join(__dirname,'../.extract-runs/extraction-diagnostic-20260913-explicit-evidence');
const available=fs.existsSync(path.join(directory,'september-13-14-negotiations.group-1.result.json'));

test('relationship check uses real first-pass target, complete exact window and only named edits',{skip:!available},()=>{
  const target='candidate:a40e0b45e2dbbeb114b29b9e43d8b2fd234f14096e5176588e8a87e30d7593c6';
  const request=requestFor('september-13-14-negotiations',target,['subject','disclosed_position']);
  assert.equal(request.source_units.length,2);
  assert.equal(request.reference_candidates.length,1);
  assert.equal(Object.hasOwn(request,'baseline'),false);
  const output={state:'PROPOSED_CORRECTION',target_candidate_id:target,base_value_sha256:request.base_value_sha256,
    proposed_value:{...request.target_candidate.value,subject:'Terms of the September 10 Pfizer Proposal',
      disclosed_position:'Sought to improve the terms of the September 10 Pfizer Proposal.'},
    field_evidence:Object.fromEntries(request.editable_fields.map(field=>[field,request.source_units.map(unit=>({
      source_unit_id:unit.source_unit_id,quotation:unit.text}))])),reason:'The proposal name continues in the next passage.'};
  const before=JSON.stringify(request);
  const checked=validateRelationshipCheck(request,output);
  assert.equal(checked.fact_acceptance,false);
  assert.equal(checked.verified_quotations.subject.length,2);
  assert.equal(JSON.stringify(request),before);
  assert.throws(()=>validateRelationshipCheck(request,{...output,base_value_sha256:'wrong'}),/OUTPUT_INVALID/);
  assert.throws(()=>validateRelationshipCheck(request,{...output,proposed_value:{...output.proposed_value,negotiation_date:'2025-09-15'}}),/UNAUTHORISED_FIELD/);
  const bad=structuredClone(output);bad.field_evidence.subject[0].quotation='A made-up quotation';
  assert.throws(()=>validateRelationshipCheck(request,bad),/QUOTATION_INVALID/);
  assert.throws(()=>requestFor('september-13-14-negotiations','missing',['subject']),/TARGET_NOT_EXTRACTED/);
  const unresolved={state:'UNRESOLVED',target_candidate_id:target,base_value_sha256:request.base_value_sha256,
    proposed_value:null,field_evidence:{},reason:'No exact source link.'};
  assert.equal(validateRelationshipCheck(request,unresolved).state,'UNRESOLVED');
});
