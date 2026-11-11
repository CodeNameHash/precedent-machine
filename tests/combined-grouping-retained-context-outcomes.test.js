'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {contentId}=require('../lib/storylines/phase0-analysis');
const {applyRetainedContextOutcomes}=require('../lib/server/combined-grouping-retained-context-outcomes');
const {executionBytes,PRE_HOOK_SHA}=require('../lib/server/retained-context-execution-bytes');
const base=path.resolve(__dirname,'../.extract-runs/jnj-cougar-grouping-sol-20261101');
const ids=['54b97324a9406a65e3316bc91790e243b382bd125a908b78e78f679f7770176c',
  '9b85baeb5dc8a2302b1e81bffbc4d6e3d1b8cee6810510db235adf07f5fb1d87','31449a9f35bb20e93909a9590587bad633c4a6604faeaf441ee397bbe18e8b77'];
const read=file=>JSON.parse(fs.readFileSync(file));
const seal=body=>({...body,review_id:contentId('combined-grouping-retained-context-review',body)});
function fixture(){
  const steps=ids.map(id=>{const directory=path.join(base,'packets','combined-event-grouping-request:'+id);
    return {request:read(path.join(directory,'request.json')),output:read(path.join(directory,'converted-output.json')),
      validation:read(path.join(directory,'converted-validation.json')),source_review:read(path.join(directory,'source-review.json')),
      preparation:read(path.join(directory,'reviewed-preparation.json')),conversion_receipt:read(path.join(directory,'conversion-receipt.json'))};});
  const fact_account=read(path.join(base,'basis.json')).fact_account;
  const preparation=read(path.join(base,'packets','combined-event-grouping-request:3205531ca7f03e190d102d14e9a0e83e0e241c9014a282daf651254c2e6dd983','reviewed-preparation.json'));
  const outcomes=[],changes=[];
  for(const step of steps.slice(1))for(const conversion of step.conversion_receipt.changes.filter(row=>row.operation==='DOWNGRADE_DUPLICATE_PRIOR_CONTEXT_DECISION')){
    const decision=step.output.decisions[Number(conversion.path.match(/\d+/)[0])],id=decision.record_id;
    const binding=step.validation.decision_bindings.find(row=>row.record_id===id);
    const review=step.source_review.decisions.find(row=>row.decision_id===binding.decision_id);
    outcomes.push({record_ref:step.request.records.find(row=>row.record_ref.record_id===id).record_ref,
      disposition:decision.disposition,owner_record_id:null,decision_id:binding.decision_id,request_id:step.request.request_id,
      review_state:review.state,review_id:step.source_review.review_id,reason:review.rationale,
      context_anchor_record_ids:preparation.event_account.events.filter(event=>event.context.some(row=>row.record_ref.record_id===id))
        .map(event=>event.anchor.record_ref.record_id),withheld_reason:null});
    changes.push({record_id:id,request_id:step.request.request_id,conversion_id:step.conversion_receipt.conversion_id,
      source_review_id:step.source_review.review_id,state:'SUPPORTED',rationale:'Retain only the exact previously source-reviewed context. The conversion held new ownership, not the unchanged prior relation.'});
  }
  return {fact_account,preparation,outcomes,steps,review:seal({schema:'combined-grouping-retained-context-review/1',
    fact_account_id:fact_account.account_id,preparation_id:preparation.preparation_id,reviewer_kind:'AGENT_SOURCE_REVIEW',
    human_review:'NOT_REVIEWED',fact_acceptance:false,changes})};
}
test('default execution bytes preserve exact pre-hook code and refuse changed defaults or markers',()=>{
  const file=path.resolve(__dirname,'../scripts/experiments/prepare-existing-deal-reading.cjs');
  const bytes=require('./helpers/retained-reading-runtime').retainedBytes('scripts/experiments/prepare-existing-deal-reading.cjs');
  assert.equal(require('node:crypto').createHash('sha256').update(executionBytes(file,{},bytes)).digest('hex'),PRE_HOOK_SHA);
  assert.equal(executionBytes(file,{retained_context_review_file:'explicit'},bytes),bytes);
  assert.throws(()=>executionBytes(file,{},Buffer.from(bytes.toString().replace('Grouping chain cycle','Changed guard'))));
  assert.throws(()=>executionBytes(file,{},Buffer.from(bytes.toString().replace('HOOK_4_BEGIN','HOOK_9_BEGIN'))));
  assert.throws(()=>executionBytes(file,{},Buffer.from(bytes.toString().replace('if(config.retained_context_review_file){','if(true){'))));
  const current=fs.readFileSync(file);assert.throws(()=>executionBytes(file,{},current),/Context hook code changed/);
  assert.equal(executionBytes(file,{owned_proposal_card_policy:'CURRENT_CONTACT_OWNED_PROPOSAL_V1'},current),current);
});
const available=fs.existsSync(base);
test('saved Cougar conversion restores 11 context outcomes, 12 prior relations, and no facts or ownership',{skip:!available},()=>{
  const input=fixture(),before=structuredClone(input),result=applyRetainedContextOutcomes(input);
  assert.deepEqual(input,before);assert.equal(result.receipt.history.length,11);
  assert.equal(result.receipt.history.reduce((n,row)=>n+row.prior_edge_proofs.length,0),12);
  assert(result.outcomes.every(row=>row.disposition==='CONTEXT'&&row.owner_record_id===null));
  assert.deepEqual(result.outcomes.map(row=>({...row,disposition:'UNRESOLVED'})),input.outcomes);
  assert.deepEqual(applyRetainedContextOutcomes(input),result);
});
test('rejects unsupported review, missing or altered prior context, ownership, tampered receipts, and broader conversion',{skip:!available},()=>{
  const cases=[
    x=>{x.steps[1].source_review.decisions[0].state='UNRESOLVED';},
    x=>{x.steps[0].source_review.context_edges=[];},
    x=>{x.outcomes[0].context_anchor_record_ids=[];},
    x=>{x.outcomes[0].owner_record_id='invented';},
    x=>{x.steps[1].conversion_receipt.changes[0].original.context_record_id='changed';},
    x=>{x.steps[1].output.decisions[0].uncertainty=[];},
    x=>{x.review.changes[0].record_id='changed';},
    x=>{x.preparation.event_account.events.find(e=>e.context.some(r=>r.record_ref.record_id===x.outcomes[0].record_ref.record_id)).members.push({record_ref:x.outcomes[0].record_ref});},
  ];
  for(const mutate of cases){const input=fixture();mutate(input);assert.throws(()=>applyRetainedContextOutcomes(input));}
});
module.exports={fixture};
