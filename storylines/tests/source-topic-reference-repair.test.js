const test=require('node:test'),assert=require('node:assert/strict'),crypto=require('node:crypto'),fs=require('node:fs'),path=require('node:path');
const {contentId}=require('../lib/storylines/phase0-analysis');
const {prepareSourceTopicCoverageReview:prepare}=require('../lib/storylines/source-topic-coverage-review');
const {deriveSourceTopicReferenceRepair:derive}=require('../lib/storylines/source-topic-reference-repair');
function fixture(){
  const sha=s=>crypto.createHash('sha256').update(s).digest('hex'),text='The board met on May 1.';
  const source={document_id:'synthetic',start_byte:0,end_byte:Buffer.byteLength(text),text,text_sha256:sha(text)};
  source.source_unit_id='source-unit:'+sha(`synthetic:0:${source.end_byte}`);
  const evidence={document_id:source.document_id,source_unit_id:source.source_unit_id,start_byte:0,end_byte:source.end_byte,quotation:text,quotation_sha256:sha(text),verification_state:'EXACT_UNIQUE_MATCH'};
  evidence.evidence_span_id=contentId('evidence-span',evidence);
  const body={concept_id:'meeting.occurrence',value:{meeting_date:'May 1',subject:'board'},document_id:source.document_id,source_unit_id:source.source_unit_id,evidence,producer_model_run_id:'test',extraction_profile_id:'test',extraction_profile_version:'1'};
  const c={...body,candidate_id:contentId('candidate',body),disposition:'resolved'},input={scope_id:'test',source_units:[source],candidates:[c]},request=prepare(input);
  const response={provider:'offline',model:'offline',parameters:{test:true},usage:{input_tokens:0,output_tokens:0,cost_usd:0},output:{request_digest:request.request_digest,units:[{source_unit_id:source.source_unit_id,reviewed_source_sha256:source.text_sha256,topics:[{quotation:text,topic:'Meeting',disposition:'REPRESENTED',represented_by:[{candidate_id:c.candidate_id,json_pointer:'/subject'},{candidate_id:'mistyped',json_pointer:'/meeting_date'}],attach_to_candidate_id:null,explanation:'Exact date and owner.'}]}]}};
  return {input,request,response,selection:{unit_index:0,topic_index:0,reference_index:1,candidate_id:c.candidate_id},reviewed_at:'2026-10-19T15:00:00.000Z'};
}
test('one exact peer and source-value repair retains original and all semantic bytes',()=>{
  const args=fixture(),before=structuredClone(args),r=derive(args);assert.deepEqual(args,before);
  const reverted=structuredClone(r.response);reverted.output.units[0].topics[0].represented_by[1].candidate_id='mistyped';assert.deepEqual(reverted,args.response);
  assert.equal(r.receipt.provider_calls,0);assert.equal(r.receipt.acceptance,false);assert.equal(r.checked.counts.REPRESENTED,1);
  assert.throws(()=>derive({...args,response:r.response}),/ORIGINAL_MUST_BE_UNKNOWN/);
});
test('repair refuses valid different ID, missing peer, foreign selection, extra replacement and changed exact value',()=>{
  for(const change of [a=>a.response.output.units[0].topics[0].represented_by[1].candidate_id=a.selection.candidate_id,
    a=>a.response.output.units[0].topics[0].represented_by[0].candidate_id='second-bad',
    a=>a.selection.candidate_id='foreign',a=>a.selection.second_replacement={},
    a=>a.response.output.units[0].topics[0].quotation='The board',
    a=>a.response.output.units[0].topics[0].represented_by[1].json_pointer='/unknown']){
    const a=fixture();change(a);assert.throws(()=>derive(a));
  }
});
test('actual QTS refusal has only one repairable ID and no changed observations',t=>{
  const dir=path.resolve(__dirname,'../.extract-runs/qts-background-topic-review-20261019');if(!fs.existsSync(path.join(dir,'packet-0-failure.json')))return t.skip('Private response unavailable');
  const read=n=>JSON.parse(fs.readFileSync(path.join(dir,n))),input=read('packet-0-input.json'),response=read('packet-0-response.json');
  assert.equal(read('packet-0-failure.json').error,'TOPIC_REVIEW_FOREIGN_REFERENCE');
  const r=derive({input,request:read('packet-0-request.json'),response,selection:{unit_index:0,topic_index:2,reference_index:5,candidate_id:input.candidates[0].candidate_id},reviewed_at:'2026-10-19T15:00:00.000Z'});
  assert.deepEqual(r.checked.counts,{REPRESENTED:44,MISSING_DETAIL:6,MISSING_ITEM:2,NOT_MATERIAL:3,OUT_OF_SCOPE:0,UNCERTAIN:0});
  const back=structuredClone(r.response);back.output.units[0].topics[2].represented_by[5].candidate_id=r.receipt.old_value;assert.deepEqual(back,response);
});
