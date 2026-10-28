'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const {contentId}=require('../lib/storylines/phase0-analysis');
const {planSourceTopicCoverageReview}=require('../lib/storylines/source-topic-coverage-plan');
const sha=value=>crypto.createHash('sha256').update(value).digest('hex');
function fixture(){
  const source_units=['The board discussed liquidity.','The directors requested terms.','A later contact occurred.'].map((text,index)=>{
    const unit={document_id:'synthetic',start_byte:index*100,end_byte:index*100+Buffer.byteLength(text),text,text_sha256:sha(text)};
    return {...unit,source_unit_id:'source-unit:'+sha(`${unit.document_id}:${unit.start_byte}:${unit.end_byte}`)};
  });
  const evidence=source_units.map(unit=>{const body={document_id:unit.document_id,source_unit_id:unit.source_unit_id,
    start_byte:unit.start_byte,end_byte:unit.end_byte,quotation:unit.text,quotation_sha256:sha(unit.text),verification_state:'EXACT_UNIQUE_MATCH'};
    return {...body,evidence_span_id:contentId('evidence-span',body)};});
  const candidates=source_units.map((unit,index)=>{const body={concept_id:'process.material_event',value:{description:unit.text},
    document_id:unit.document_id,source_unit_id:unit.source_unit_id,evidence:evidence[index],producer_model_run_id:'synthetic',
    extraction_profile_id:'synthetic',extraction_profile_version:'1'};
    return {...body,candidate_id:contentId('candidate',body),supporting_evidence:index===0?[evidence[1]]:[],
      disposition:index===0?'review_queue':'resolved',review_state:'PROPOSED'};});
  return {scope_id:'synthetic-full-scope',source_units,candidates,max_source_units:2};
}
test('whole evidence groups retain each source and original candidate once, including held candidates',()=>{
  const input=fixture(),before=structuredClone(input),plan=planSourceTopicCoverageReview(input);
  assert.equal(plan.packets.length,2);
  assert.deepEqual(plan.packets.map(p=>p.input.source_units.length),[2,1]);
  assert.deepEqual(plan.packets.flatMap(p=>p.input.candidates).map(c=>c.candidate_id),input.candidates.map(c=>c.candidate_id));
  assert.equal(plan.packets[0].input.candidates[0].disposition,'review_queue');
  assert.deepEqual(input,before);
});
test('packet preparation refuses changed source, candidate, evidence and impossible whole-component bounds',()=>{
  for(const mutate of [
    x=>{x.source_units[0].text+=' Changed';},
    x=>{x.candidates[0].value.description='Invented meaning';},
    x=>{x.candidates[0].supporting_evidence[0].quotation='Different words';},
    x=>{x.candidates[0].supporting_evidence[0].source_unit_id='source-unit:'+'f'.repeat(64);},
    x=>{x.source_units.push(x.source_units[0]);},
    x=>{x.candidates.push(x.candidates[0]);},
    x=>{x.max_source_units=1;},
    x=>{delete x.candidates[1];}
  ]){const input=fixture();mutate(input);assert.throws(()=>planSourceTopicCoverageReview(input));}
});
test('a whole component may exceed the soft target but cannot be truncated or exceed the real input bound',()=>{
  const input=fixture();input.target_bytes=100;
  const result=planSourceTopicCoverageReview(input);
  assert.equal(result.packets.length,2);assert(result.packets.every(p=>p.exceeds_soft_target));
  for(const packet of result.packets)assert.equal(packet.transport_input_bytes,Buffer.byteLength(JSON.stringify(packet.request)));
  const oversized=fixture();oversized.candidates[0].value.description='x'.repeat(270000);
  const c=oversized.candidates[0],body=Object.fromEntries(['concept_id','value','document_id','source_unit_id','evidence','producer_model_run_id','extraction_profile_id','extraction_profile_version'].map(k=>[k,c[k]]));
  c.candidate_id=contentId('candidate',body);
  assert.throws(()=>planSourceTopicCoverageReview(oversized),/TOPIC_REVIEW_INPUT_BOUND/);
});
const fs=require('node:fs'),actualPath='.extract-runs/qts-candidate-source-review-20261019/snapshot.json';
test('saved QTS plan covers all 74 sources and 265 unchanged originals in nine bounded packets',{skip:!fs.existsSync(actualPath)},()=>{
  const snapshot=JSON.parse(fs.readFileSync(actualPath)),plan=planSourceTopicCoverageReview({scope_id:'qts-full-background-topic-review',
    source_units:snapshot.source_units,candidates:snapshot.candidates});
  assert.equal(plan.maximum_calls,9);assert.equal(plan.source_unit_ids.length,74);assert.equal(plan.candidate_ids.length,265);
  assert.deepEqual(plan.packets.map(p=>p.transport_input_bytes),[74696,74493,50990,55258,196593,46836,48294,73965,17724]);
  assert.equal(plan.packets[4].input.source_units.length,15);assert.equal(plan.packets[4].input.candidates.length,67);
  for(const c of snapshot.candidates){const matches=plan.packets.flatMap(p=>p.input.candidates).filter(row=>row.candidate_id===c.candidate_id);
    assert.equal(matches.length,1);assert.deepEqual(matches[0],c);}
});
test('next packet refuses a missing, stale or unreviewed prior source receipt',()=>{
  const {assertSourceReviewReceipt}=require('../scripts/experiments/run-qts-background-topic-review.cjs');
  const request={request_digest:'request-a'},checked={request_digest:'request-a',review_id:'review-a'};
  const receipt={state:'SOURCE_REVIEWED_NOT_ACCEPTED',request_digest:'request-a',review_id:'review-a',application:false,acceptance:false,publication:false};
  assert.doesNotThrow(()=>assertSourceReviewReceipt(receipt,request,checked));
  for(const changed of [null,{...receipt,request_digest:'stale'},{...receipt,review_id:'stale'},
    {...receipt,state:'STRUCTURE_CHECKED'},{...receipt,acceptance:true}])assert.throws(()=>assertSourceReviewReceipt(changed,request,checked));
});
