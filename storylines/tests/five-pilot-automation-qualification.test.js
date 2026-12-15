'use strict';

const fs=require('node:fs');
const path=require('node:path');
const test=require('node:test');
const assert=require('node:assert/strict');
const {contentId}=require('../lib/storylines/phase0-analysis');
const {POLICY,assessFivePilotAutomationQualification:assess}
  =require('../scripts/experiments/assess-five-pilot-automation-qualification.cjs');

const root=path.resolve(__dirname,'..'),hex=value=>value.repeat(64).slice(0,64);
const deals=['Inphi','KCS','QTS','Taleo','Tiffany'];
const slugs=['inphi-marvell-2020','kansas-city-southern-canadian-pacific-2021','qts-blackstone-2021','taleo-oracle-2012','tiffany-lvmh-2019'];
function fixture(){
  return {checkpoint:{schema:'five-pilot-extraction-checkpoint/1',reader:'reader',read_only:true,complete_deal_evaluation:false,
    deals:deals.map((name,index)=>({name,directory:`deal-${index}`,snapshot_id:`analysis-snapshot:${hex(String(index+1))}`})),
    limitations:['These deals inform changes and are a pilot set, not unseen validation data.',
      'No factual acceptance, qualification, publication or checklist completion is implied.']},
  preservation_review:{schema:'five-first-pass-preservation-review/1',
    scope:'Original results retained. Not untouched evaluation status or quality acceptance.',read_only_inputs:true,provider_calls:0,
    publication:false,fact_acceptance:false,deals:deals.map((deal,index)=>({deal,run_id:`analysis-run:${hex(String(index+1))}`,
      snapshot_id:`analysis-snapshot:${hex(String(index+6))}`,status:index?'partial':'ready'}))},
  continuation:{schema:'existing-evidence-continuation-preparation/1',pilot_deals:slugs,qualification:false,not_authorisation:true,
    provider_calls:0,remote_writes:0,prohibited_inference:['Development source-review PASS is not untouched qualification.',
      'No fifty-deal expansion, production cutover or held database activation follows.']}};
}

test('deterministically refuses qualification and separates development from qualification evidence',()=>{
  const input=fixture(),before=structuredClone(input),first=assess(input),second=assess(input);
  assert.deepEqual(first,second);assert.deepEqual(input,before);
  assert.equal(first.decision,'REFUSE_QUALIFICATION');
  assert.equal(first.qualification_eligibility,'INELIGIBLE_NO_UNTOUCHED_EVALUATION_SET');
  assert.deepEqual(first.policy,POLICY);assert.equal(first.policy.qualification_state,'UNQUALIFIED');
  assert.deepEqual(first.policy.eligible_scopes,[]);assert.equal(first.policy.evaluation_id,null);
  assert.equal(first.evidence.development.length,5);assert.deepEqual(first.evidence.qualification,[]);
  assert.deepEqual(first.evidence.untouched_evaluation,[]);
  assert(first.evidence.development.every(row=>row.development_use==='INFORMED_CHANGES'&&!row.untouched_for_qualification));
  assert.deepEqual(first.counts,{pilot_deals:5,development_deals:5,qualification_deals:0,untouched_evaluation_deals:0});
  assert.deepEqual(first.future_qualification,{requires_new_untouched_deals:true,new_deals_authorised:false,state:'NOT_AUTHORISED'});
  assert.equal(first.policy_changed,false);assert.equal(first.provider_calls,0);assert.equal(first.production_changes,0);
  const {assessment_id,...body}=first;
  assert.equal(assessment_id,contentId('five-pilot-automation-qualification-refusal',body));
});

test('rejects any attempt to treat development evidence as an untouched evaluation set',()=>{
  for(const change of [
    value=>{value.checkpoint.complete_deal_evaluation=true;},
    value=>{value.checkpoint.limitations[0]='These deals are unseen validation data.';},
    value=>{value.preservation_review.scope='Untouched evaluation status.';},
    value=>{value.continuation.qualification=true;},
    value=>{value.continuation.not_authorisation=false;}
  ]){const input=fixture();change(input);assert.throws(()=>assess(input),/_INVALID/);}
});

test('requires exactly the recorded five pilots and refuses a substituted or added deal',()=>{
  for(const change of [
    value=>{value.checkpoint.deals[0].name='New Deal';},
    value=>{value.preservation_review.deals.push({...value.preservation_review.deals[0],deal:'New Deal'});},
    value=>{value.continuation.pilot_deals[0]='new-deal-2026';}
  ]){const input=fixture();change(input);assert.throws(()=>assess(input),/_INVALID/);}
});

test('the saved five-pilot metadata produces the same refusal without writes',{skip:!fs.existsSync(path.join(root,'.extract-runs/five-pilot-extraction-checkpoint-20261019.json'))},()=>{
  const read=name=>JSON.parse(fs.readFileSync(path.join(root,'.extract-runs',name),'utf8'));
  const input={checkpoint:read('five-pilot-extraction-checkpoint-20261019.json'),
    preservation_review:read('five-first-pass-preservation-review-20261019.json'),
    continuation:read('phase4-phase5-continuation-existing-evidence-20261018.json')};
  const result=assess(input);
  assert.equal(result.decision,'REFUSE_QUALIFICATION');assert.equal(result.counts.untouched_evaluation_deals,0);
  assert(result.reason_codes.includes('ALL_FIVE_PILOTS_INFORMED_DEVELOPMENT'));
  assert(result.reason_codes.includes('NO_NEW_DEAL_AUTHORITY'));
});
