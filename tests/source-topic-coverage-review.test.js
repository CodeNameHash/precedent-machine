const test=require('node:test'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const {contentId}=require('../lib/storylines/phase0-analysis');
const {prepareSourceTopicCoverageReview:prepare,recordSourceTopicCoverageReview:record}=require('../lib/storylines/source-topic-coverage-review');
const sha=s=>crypto.createHash('sha256').update(s).digest('hex');
function fixture(complete=false){
  const text='The board met on May 1. It discussed the standalone business outlook and the risk of disruption from delay.';
  const source={document_id:'diagnostic-control',start_byte:0,end_byte:Buffer.byteLength(text),text,text_sha256:sha(text)};
  source.source_unit_id='source-unit:'+sha(`${source.document_id}:0:${source.end_byte}`);
  const evidence={document_id:source.document_id,source_unit_id:source.source_unit_id,start_byte:0,end_byte:source.end_byte,
    quotation:text,quotation_sha256:sha(text),verification_state:'EXACT_UNIQUE_MATCH'};
  evidence.evidence_span_id=contentId('evidence-span',evidence);
  const body={concept_id:'meeting.occurrence',value:{meeting_date:'May 1',subject:complete?'Standalone business outlook and risk of disruption from delay':'Board meeting'},
    document_id:source.document_id,source_unit_id:source.source_unit_id,evidence,producer_model_run_id:'synthetic-control',extraction_profile_id:'synthetic',extraction_profile_version:'1'};
  const candidate={...body,candidate_id:contentId('candidate',body),disposition:'resolved'};
  return {scope_id:complete?'synthetic-no-omission-control':'synthetic-positive-omission-control',source_units:[source],candidates:[candidate]};
}
function response(input,complete=false){const c=input.candidates[0],u=input.source_units[0],request=prepare(input);
  return {provider:'offline-test',model:'offline-test',parameters:{version:'1'},usage:{input_tokens:0,output_tokens:0,cost_usd:0},
    output:{request_digest:request.request_digest,units:[{source_unit_id:u.source_unit_id,reviewed_source_sha256:u.text_sha256,topics:[
      {quotation:'The board met on May 1.',topic:'Meeting date',disposition:'REPRESENTED',represented_by:[{candidate_id:c.candidate_id,json_pointer:'/meeting_date'}],attach_to_candidate_id:null,explanation:'The value states the disclosed date.'},
      {quotation:'It discussed the standalone business outlook and the risk of disruption from delay.',topic:'Business outlook and delay risk',disposition:complete?'REPRESENTED':'MISSING_DETAIL',represented_by:complete?[{candidate_id:c.candidate_id,json_pointer:'/subject'}]:[],attach_to_candidate_id:complete?null:c.candidate_id,explanation:complete?'The subject states both discussion topics.':'The meeting exists, but its value does not state either discussion topic.'}
    ]}]}};
}
const at='2026-10-19T12:00:00.000Z';
test('positive omission control attaches missing discussion to existing meeting without changing candidate',()=>{
  const input=fixture(),before=structuredClone(input),r=record({input,request:prepare(input),response:response(input),reviewed_at:at});
  assert.equal(r.counts.MISSING_DETAIL,1);assert.equal(r.application,false);assert.deepEqual(input,before);
  assert.equal(r.state,'RECORDED_OBSERVATIONS_NOT_COMPLETENESS_PROOF');assert(Object.isFrozen(r.response.output));
});
test('no-omission control can account for the same topics through exact value fields',()=>{
  const input=fixture(true),r=record({input,request:prepare(input),response:response(input,true),reviewed_at:at});
  assert.equal(r.counts.REPRESENTED,2);assert.equal(r.counts.MISSING_DETAIL,0);
});
test('refuses changed source, missing or foreign unit, evidence-only pointers and invalid attachments',()=>{
  for(const change of [r=>r.output.units.pop(),r=>r.output.units[0].source_unit_id='foreign',
    r=>r.output.units[0].topics[0].represented_by[0].candidate_id='foreign',
    r=>r.output.units[0].topics[0].represented_by[0].json_pointer='/evidence/quotation',
    r=>r.output.units[0].topics[1].attach_to_candidate_id='foreign',
    r=>r.output.units[0].topics[1].quotation='Invented words',
    r=>r.output.units[0].topics[1].explanation='',r=>r.output.units[0].topics=new Array(1)]){
    const input=fixture(),r=response(input);change(r);assert.throws(()=>record({input,request:prepare(input),response:r,reviewed_at:at}));
  }
  const input=fixture(),request=prepare(input);input.source_units[0].text+=' Changed';
  assert.throws(()=>record({input,request,response:{},reviewed_at:at}));
});
test('nonmaterial disposition requires a reason, cannot use candidate quotation as represented value',()=>{
  const input=fixture(),r=response(input);const topic=r.output.units[0].topics[1];
  topic.disposition='NOT_MATERIAL';topic.attach_to_candidate_id=null;topic.explanation='Explicit test-only judgment, not a claim that this actual discussion is immaterial.';
  assert.equal(record({input,request:prepare(input),response:r,reviewed_at:at}).counts.NOT_MATERIAL,1);
  topic.explanation=' ';assert.throws(()=>record({input,request:prepare(input),response:r,reviewed_at:at}));
  assert.match(prepare(input).prompt_template.text,/meeting title.*does not by itself represent/);
});
module.exports={fixture};

test('independent refinancing controls differ only in represented topic value, not source or answer hints',()=>{
  const {control}=require('../scripts/experiments/prepare-source-topic-coverage-development.cjs');
  const missing=control(false),complete=control(true);
  assert.deepEqual(missing.source_units,complete.source_units);
  assert.equal(missing.candidates.length,2);assert.equal(complete.candidates.length,2);
  const a=prepare(missing),b=prepare(complete);assert.deepEqual(a.prompt_template,b.prompt_template);
  assert(!JSON.stringify(a).includes('required_missing_topics'));
  assert(!JSON.stringify(b).includes('all_source_topics_represented'));
  assert(!a.scope_id.includes('missing'));assert(!b.scope_id.includes('complete'));
  assert.equal(missing.candidates[0].value.meeting_body,'board of directors');
  assert.equal(complete.candidates[1].value.decision_maker,'board of directors');
  assert.equal(complete.candidates[1].value.decision_date,'June 3');
});

test('pointer root is explicit and original value-prefixed response is refused without normalisation',()=>{
  const input=fixture(),request=prepare(input),r=response(input);
  assert.match(request.output_contract.units[0].topics[0].represented_by[0].json_pointer,/use \/subject, never \/value\/subject/);
  r.output.units[0].topics[0].represented_by[0].json_pointer='/value/meeting_date';
  const before=structuredClone(r);assert.throws(()=>record({input,request,response:r,reviewed_at:at}),/TOPIC_REVIEW_POINTER/);
  assert.deepEqual(r,before);
});

test('saved new diagnostic controls detect missing detail without inventing omissions in the complete control',t=>{
  const fs=require('node:fs'),path=require('node:path'),dir=path.resolve(__dirname,'../.extract-runs/source-topic-coverage-development-v2-20261019');
  if(!fs.existsSync(path.join(dir,'case-1-result.json')))return t.skip('Private diagnostic results unavailable');
  const read=f=>JSON.parse(fs.readFileSync(path.join(dir,f)));
  for(const index of [0,1]){
    const checked=read(`case-${index}-checked.json`),input=read(`case-${index}-input.json`);
    assert.deepEqual(record({input,request:read(`case-${index}-request.json`),response:read(`case-${index}-response.json`),reviewed_at:checked.reviewed_at}),checked);
    assert.equal(read(`case-${index}-result.json`).calls,1);assert.equal(checked.application,false);
  }
  const missing=read('case-0-checked.json'),complete=read('case-1-checked.json');
  assert.equal(missing.counts.MISSING_DETAIL,2);assert.equal(complete.counts.MISSING_DETAIL,0);
  assert.equal(complete.counts.MISSING_ITEM,0);assert.equal(complete.counts.REPRESENTED,4);
  const meeting=read('case-0-input.json').candidates.find(c=>c.concept_id==='meeting.occurrence');
  assert(missing.response.output.units[0].topics.filter(x=>x.disposition==='MISSING_DETAIL').every(x=>x.attach_to_candidate_id===meeting.candidate_id));
});

test('saved QTS topic diagnostic detects known discussion omissions without new events or causal reasons',t=>{
  const fs=require('node:fs'),path=require('node:path'),base=path.resolve(__dirname,'../.extract-runs'),dir=path.join(base,'source-topic-coverage-development-v2-20261019');
  if(!fs.existsSync(path.join(dir,'case-2-source-review.json')))return t.skip('Private diagnostic results unavailable');
  const read=(folder,file)=>JSON.parse(fs.readFileSync(path.join(folder,file)));
  const input=read(dir,'case-2-input.json'),checked=read(dir,'case-2-checked.json');
  assert.deepEqual(record({input,request:read(dir,'case-2-request.json'),response:read(dir,'case-2-response.json'),reviewed_at:checked.reviewed_at}),checked);
  const original=path.join(base,'source-topic-coverage-development-20261019');
  assert.deepEqual(input,read(original,'case-2-input.json'));
  assert.equal(read(original,'case-0-failure.json').error,'TOPIC_REVIEW_POINTER');
  assert(!fs.existsSync(path.join(original,'case-1-reservation.json')));
  assert(!fs.existsSync(path.join(original,'case-2-reservation.json')));
  const source=input.source_units[1],meeting=input.candidates.find(c=>c.source_unit_id===source.source_unit_id&&c.concept_id==='meeting.occurrence');
  const topics=checked.response.output.units.find(u=>u.source_unit_id===source.source_unit_id).topics;
  for(const phrase of ['prospects as an independent public company','importance of moving quickly']){
    const topic=topics.find(x=>x.quotation.includes(phrase));assert(topic);
    assert.equal(topic.disposition,'MISSING_DETAIL');assert.equal(topic.attach_to_candidate_id,meeting.candidate_id);
    assert(source.text.includes(topic.quotation));
  }
  assert.equal(checked.counts.MISSING_ITEM,0);assert.equal(checked.application,false);
  assert.equal(read(dir,'case-2-result.json').calls,1);
  assert.equal(read(dir,'case-2-source-review.json').exhaustive_coverage_proved,false);
});
