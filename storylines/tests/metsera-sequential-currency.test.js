'use strict';
const { skipWithoutLocalRun } = require('./helpers/local-artefacts');
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');
const {replay}=require('../scripts/experiments/replay-metsera-sequential-currency.cjs');
const responsePath='.extract-runs/metsera-sequential-currency-execution-20261018/party2/response.json';
const readOutput=()=>JSON.parse(fs.readFileSync(responsePath)).output;
test('saved sequential output resolves both collective members using actual generated candidates',async(t)=>{
  if (skipWithoutLocalRun(t, '.extract-runs/metsera-sequential-currency-execution-20261018')) return;
  const dir='.extract-runs/metsera-sequential-currency-execution-20261018/';
  const response=JSON.parse(fs.readFileSync(dir+'party2/response.json'));
  const result=await replay(response.output);
  assert.equal(result.result.status,'ready');assert.equal(result.run.failure,null);
  assert.equal(result.live_model_calls,0);
  const candidates=Object.values(result.run.unit_results).flatMap(unit=>unit.candidates);
  const pfizer=candidates.find(row=>row.concept_id==='bid.proposal'&&row.value.bidder==='Pfizer');
  const party2=candidates.find(row=>row.concept_id==='bid.proposal'&&row.value.bidder==='Party 2');
  const collective=candidates.find(row=>row.concept_id==='bid.collective_offer_label');
  assert(pfizer&&party2&&collective);assert.equal(collective.disposition,'resolved');
  assert.equal(collective.value.member_bid_references.length,2);
  assert(collective.value.member_bid_references.some(ref=>ref.kind==='CANDIDATE'&&ref.candidate_id===pfizer.candidate_id&&ref.evidence_span_id===pfizer.evidence.evidence_span_id));
  assert(collective.value.member_bid_references.some(ref=>ref.kind==='SOURCE_ANCHOR'&&ref.source_unit_id===party2.source_unit_id&&ref.evidence_span_id===party2.evidence.evidence_span_id));
  assert(Object.values(result.run.unit_results).every(unit=>unit.unresolved_references.length===0));
  const frozen=JSON.parse(fs.readFileSync('.extract-runs/metsera-sequential-currency-20261018/party2.request.json'));
  assert.deepEqual(result.requests.at(-1),frozen);
  assert.equal(result.requests.length,3);
});

for(const mode of ['missing-evidence','wrong-evidence','wrong-candidate']){
  test('sequential reference cannot silently resolve with '+mode,async(t)=>{
    if (skipWithoutLocalRun(t, '.extract-runs/metsera-sequential-currency-execution-20261018')) return;
    const before=fs.readFileSync(responsePath),output=readOutput();
    const collective=output.candidates.find(row=>row.concept_id==='bid.collective_offer_label');
    const prior=collective.value.member_bid_references.find(ref=>ref.kind==='PRIOR_CONTEXT');
    if(mode==='missing-evidence')delete prior.evidence_span_id;
    if(mode==='wrong-evidence')prior.evidence_span_id='evidence-span:'+'0'.repeat(64);
    if(mode==='wrong-candidate')prior.candidate_id='candidate:'+'0'.repeat(64);
    const result=await replay(output);
    assert.equal(result.live_model_calls,0);
    const candidates=Object.values(result.run.unit_results).flatMap(unit=>unit.candidates);
    const saved=candidates.find(row=>row.concept_id==='bid.collective_offer_label');
    assert(!saved||saved.disposition!=='resolved');
    assert(!saved?.value.member_bid_references.some(ref=>ref.kind==='CANDIDATE'));
    assert(result.run.failure||Object.values(result.run.unit_results).some(unit=>unit.unresolved_references.length>0));
    assert.deepEqual(fs.readFileSync(responsePath),before);
  });
}

test('independent literal-currency expectation rejects USD mutation even where shape validation passes',(t)=>{
  if (skipWithoutLocalRun(t, '.extract-runs/metsera-sequential-currency-20261018')) return;
  const {evaluate}=require('../scripts/experiments/run-field-support-development.cjs');
  const request=JSON.parse(fs.readFileSync('.extract-runs/metsera-sequential-currency-20261018/party2.request.json'));
  const output=readOutput(),before=fs.readFileSync(responsePath);
  const calculation=output.candidates.find(row=>row.concept_id==='process.consideration_calculation');
  const assertLiteralCurrency=value=>{
    assert.equal(value.result_currency,'$');
    for(const input of value.inputs)assert.equal(input.currency,'$');
  };
  assertLiteralCurrency(calculation.value);
  for(const location of ['result','first-input','second-input']){
    const changed=structuredClone(output),value=changed.candidates.find(row=>row.concept_id==='process.consideration_calculation').value;
    if(location==='result')value.result_currency='USD';
    else value.inputs[location==='first-input'?0:1].currency='USD';
    assert.throws(()=>assertLiteralCurrency(value));
    assert.equal(evaluate(changed,request).mechanical_checks,'PASS',
      'This records the current limit: generic shape validation does not prove currency support.');
  }
  assert.deepEqual(fs.readFileSync(responsePath),before);
});
