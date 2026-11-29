'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {createHash}=require('node:crypto');
const {contentId}=require('../lib/storylines/phase0-analysis');
const {reuseReviewedProposalChart:reuse}=require('../lib/server/combined-proposal-chart-reuse');
const root=path.resolve(__dirname,'..'),current=path.join(root,'.extract-runs/combined-account-summary-successor-baseline-20260914');
const prior=path.join(root,'.extract-runs/combined-product-metsera-20260913/lawyer-reading-previews/e739f051eaedecf9c67d282de5444f5fcefc2bcad79bde8ad52e10ea05341e12.basis.json');
const artifact=path.join(root,'.extract-runs/extraction-full-background-20260913/proposed-proposal-chart-v3.json');
const available=[prior,artifact,path.join(current,'basis.json')].every(file=>fs.existsSync(file));
const hash=value=>createHash('sha256').update(value).digest('hex');
function fixture(){return {reading:JSON.parse(fs.readFileSync(path.join(current,'reading.json'))),basis:JSON.parse(fs.readFileSync(path.join(current,'basis.json'))),
  prior_basis_bytes:fs.readFileSync(prior),prior_artifact_bytes:fs.readFileSync(artifact),
  expected_prior_basis_sha256:'c3e749c262fcac7ccd10f908acf2bdcd6ab408ec0af66c1a993091a02723f39c',
  expected_prior_artifact_sha256:'aa4d4ae98214fb76bb50191f43bd8faba5291aa6a09df61204b7b8ea767e0eeb'};}
test('exact19 reviewed selections add16 headline points and3 upfront values without changing any reading claims',{skip:!available},()=>{
  const input=fixture(),before=JSON.stringify(input.basis),result=reuse(input);
  assert.equal(JSON.stringify(input.basis),before);assert.equal(result.reading.draft.events.length,119);
  assert.deepEqual(result.reading.draft,input.reading.draft);assert.deepEqual(result.basis.fact_account,input.basis.fact_account);
  assert.deepEqual(result.basis.event_account,input.basis.event_account);assert.deepEqual(result.reading.generation_lineage,input.reading.generation_lineage);
  assert.deepEqual(result.basis.generation_reuse_receipt,input.basis.generation_reuse_receipt);
  assert.equal(result.receipt.coverage.selected_rows,19);assert.equal(result.receipt.coverage.charted_bidder_events,16);
  assert.equal(result.receipt.coverage.upfront_rows,3);assert.equal(result.receipt.coverage.unavailable_upfront_event_ids.length,13);
  assert.deepEqual(result.receipt.coverage.uncharted_bidder_event_ids,[]);
  assert.equal(result.receipt.fact_acceptance,false);assert.equal(result.receipt.provider_calls,0);assert.equal(result.receipt.human_review,'NOT_REVIEWED');
  assert.equal(result.receipt.automatic_metric_classification,'NOT_PERFORMED');
  const {receipt_id,...body}=result.receipt;assert.equal(receipt_id,contentId('combined-proposal-chart-reuse',body));
  const rows=result.reading.viewSelections.proposal_chart;
  assert.equal(rows.find(row=>row.calculation_record_id.startsWith('candidate:c95a68')).qualifier,'APPROXIMATE_UP_TO');
  assert.equal(rows.find(row=>row.calculation_record_id.startsWith('candidate:b574825')).value,70);
  assert(!rows.some(row=>[4,20,54.66,54.76,82.5].includes(row.value)));
  assert.throws(()=>reuse({...input,reading:result.reading,basis:result.basis}),/CHART_ALREADY_SELECTED/);
});
test('changed prior bytes, current records, references, evidence and ownership fail closed',{skip:!available},()=>{
  for(const change of [x=>x.prior_artifact_bytes=Buffer.concat([x.prior_artifact_bytes,Buffer.from(' ')]),
    x=>x.prior_basis_bytes=Buffer.concat([x.prior_basis_bytes,Buffer.from(' ')]),
    x=>x.basis.fact_account.records.find(r=>r.record_ref.record_id.startsWith('candidate:d18910')).record.value.result_amount='40.00',
    x=>x.basis.fact_account.records.find(r=>r.record_ref.record_id.startsWith('candidate:d18910')).record_ref.selected_revision_id='wrong',
    x=>x.basis.fact_account.evidence_catalog[0].quotation+=' changed',
    x=>x.basis.event_account.events.find(e=>e.members.some(r=>r.record_ref.record_id.startsWith('candidate:d18910'))).members.pop()]){
    const input=fixture();change(input);assert.throws(()=>reuse(input));
  }
});
test('a current field hold prevents reuse even though the original numeric value is unchanged',{skip:!available},()=>{
  const input=fixture(),review=input.basis.semantic_review,existing=review.assessments[0];
  const record=input.basis.fact_account.records.find(row=>row.record_ref.record_id.startsWith('candidate:d18910'));
  const assessment={...existing,record_ref:record.record_ref,field:'result_amount',state:'UNRESOLVED',
    observed_value:record.record.value.result_amount,selected_value_id:contentId('combined-semantic-selected-value',record.record.value)};
  delete assessment.assessment_id;assessment.assessment_id=contentId('combined-recorded-semantic-assessment',assessment);
  review.assessments.push(assessment);delete review.review_id;review.review_id=contentId('combined-semantic-review',review);
  assert.throws(()=>reuse(input),/DEPENDENCY_HELD/);
});
test('resealing the proposed artifact cannot replace a checked row with a delta, CVR subtotal, NPV or target counter',{skip:!available},()=>{
  for(const replacement of ['candidate:b5155b2d9ce44171c89456b0a36a540ffae4f601095326ebe53bc10fedb19383',
    'candidate:261703b1df59e618575d1e037209ba4488b8611c5fae3ad1e834daac253925aa',
    'candidate:300598ea17041f9514aa50f96d7979b29674a5a707c03ddb74cf09b182b92b0d',
    'candidate:baf004b01cc864803e96f7fb56d2219360e07856d6a94f305cda6fa3571a53ac']){
    const input=fixture(),data=JSON.parse(input.prior_artifact_bytes);data.selections[0].expected.calculation_record_id=replacement;
    input.prior_artifact_bytes=Buffer.from(JSON.stringify(data));input.expected_prior_artifact_sha256=hash(input.prior_artifact_bytes);
    assert.throws(()=>reuse(input),/PRIOR_SELECTION_INVALID|PRIOR_SELECTION_CHANGED/);
  }
});
