'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {createHash}=require('node:crypto');
const {contentId}=require('../lib/storylines/phase0-analysis');
const {buildCombinedReadingGenerationRequest,OUTPUT_SCHEMA}=require('../lib/server/combined-reading-generation');
const {buildCombinedReadingSummaryRepairRequest,applyCombinedReadingSummaryRepair,OUTPUT_SCHEMA:REPAIR_SCHEMA}=require('../lib/server/combined-reading-summary-repair');
const {freezeRequest}=require('../scripts/experiments/run-combined-reading-generation.cjs');
const {parseCodexJsonLines}=require('../lib/storylines/codex-cli-model-provider');
const {replayRecordedReadingSummaryRepair,applyRecordedReadingSummaryRepairs}=require('../scripts/experiments/replay-recorded-reading-summary-repair.cjs');
const {assemblePrepared}=require('../scripts/experiments/run-reviewed-grouping-reading.cjs');
const ROOT=path.resolve(__dirname,'..'),sha=value=>createHash('sha256').update(value).digest('hex');
const clone=value=>structuredClone(value),hashOutput=value=>sha(JSON.stringify(value));
function sourceFixture() {
  const texts=['The Board met on January 24.\n','The Board chose the IPO unless Party A improved its offer.\n'];
  const canonical_bytes=Buffer.from(texts.join(''));let offset=0;
  const source_units=texts.map((text,index)=>{const start_byte=offset;offset+=Buffer.byteLength(text);return {
    source_unit_id:`source-unit:${index}`,document_id:'document:1',start_byte,end_byte:offset,text,text_sha256:sha(text)};});
  const records=['meeting.occurrence','governance.decision'].map((concept_id,index)=>{
    const record_ref={occurrence_id:'event:board',concept_id,record_kind:'DRAFT_PROPOSAL',record_id:`candidate:${index}`,selected_revision_id:`revision:${index}`};
    return {record_ref,record:{...record_ref,value:index?{decision_body:'Board',decision_action:'IPO',conditions:['Unless Party A improves.']}:
      {meeting_label:'Board meeting',meeting_date:'2025-01-24'}},selected_evidence_span_ids:[`evidence:${index}`],
      checks:{structural:{state:'PASS',issues:[]},model:{state:'NOT_CHECKED',assessment_id:null},human:{state:'NOT_REVIEWED'}}};
  });
  const evidence_catalog=source_units.map((unit,index)=>({evidence_span_id:`evidence:${index}`,document_id:unit.document_id,
    source_unit_id:unit.source_unit_id,start_byte:unit.start_byte,end_byte:unit.end_byte,quotation:unit.text}));
  const source_account={schema:'storylines-ordinary-chronological-account/1.0.0',dated_occurrences:[{occurrence_id:'event:board',
    timing:{state:'EXACT_DATE',label:'2025-01-24',sort_key:'2025-01-24'}}],uncertain_occurrences:[]};
  const facts={schema:'storylines-combined-fact-account/1.0.0',source_account_id:contentId('ordinary-chronological-account',source_account),
    source_binding:{analysis_snapshot_id:'snapshot:1',document_id:'document:1',canonical_sha256:sha(canonical_bytes),
      background_range:{start_byte:0,end_byte:canonical_bytes.length,text_sha256:sha(canonical_bytes),source_unit_ids:source_units.map(row=>row.source_unit_id)}},
    records,held_records:[],evidence_catalog};
  const fact_account={...facts,account_id:contentId('combined-fact-account',facts)};
  const references=records.map((record,index)=>({record_ref:clone(record.record_ref),evidence_span_ids:[`evidence:${index}`]}));
  const events={schema:'storylines-combined-event-account/1.0.0',fact_account_id:fact_account.account_id,events:[{
    event_id:'event:board',membership_id:'membership:board',anchor:references[0],members:references,context:[],
    membership_checks:{structural:'PASS',model:{state:'NOT_CHECKED'},human:'NOT_REVIEWED'},presentation:{membership:{state:'DRAFT'}},claims:[]}]};
  const event_account={...events,event_account_id:contentId('combined-event-account',events)};
  const request=buildCombinedReadingGenerationRequest({fact_account,source_account,event_account,source_units,canonical_bytes,event_ids:['event:board']});
  const claim=(text,index=0)=>({text,references:[clone(references[index])]});
  const output={schema:OUTPUT_SCHEMA,request_id:request.request_id,proposed_claims:[{event_id:'event:board',title:claim('Board meeting'),
    summary:[{...claim('The Board discussed its options.'),detail_section:'discussion',card_role:'BOARD_POINT',term_label:null}],
    detail:{discussion:[],advice:[],decisions:[claim('IPO unless Party A improves.',1)],terms:[],follow_up:[]},limitations:[]}]};
  return {request,output,fact_account,source_account,event_account,source_units};
}
function fixture(t) {
  const extraction=path.join(ROOT,'.extract-runs');fs.mkdirSync(extraction,{recursive:true});
  const temp=fs.mkdtempSync(path.join(extraction,'test-summary-replay-'));t.after(()=>fs.rmSync(temp,{recursive:true,force:true}));
  const parent=path.join(temp,'parent'),directory=path.join(temp,'repair');fs.mkdirSync(parent);
  const f=sourceFixture(),write=(dir,name,value)=>fs.writeFileSync(path.join(dir,name),typeof value==='string'?value:JSON.stringify(value));
  write(parent,'request.json',f.request);write(parent,'generation.result.json',{output:f.output});write(parent,'generation.final.txt',JSON.stringify(f.output));
  const original={request:f.request,output:f.output,batch_index:0,recorded_run:{directory:path.relative(ROOT,parent),generation_id:'original',
    request_sha256:sha(fs.readFileSync(path.join(parent,'request.json'))),result_sha256:sha(fs.readFileSync(path.join(parent,'generation.result.json'))),
    native_final_sha256:sha(fs.readFileSync(path.join(parent,'generation.final.txt')))}};
  const request=buildCombinedReadingSummaryRepairRequest({generation_request:f.request,draft:f.output,event_ids:['event:board'],
    issue_categories:[{event_id:'event:board',category:'PRESERVE_CONDITION',source_indices:[1]}]});
  const summary={...clone(f.output.proposed_claims[0].summary[0]),text:'The Board chose IPO unless Party A improves.',references:[clone(f.request.events[0].members[1])]};
  const output={schema:REPAIR_SCHEMA,request_id:request.request_id,summaries:[{event_id:'event:board',summary:[summary]}]};
  freezeRequest({directory,request,selection:{test_fixture:true},pack_references:true,
    prior_attempt:{directory:original.recorded_run.directory,result_filename:'generation.result.json',request_sha256:original.recorded_run.request_sha256,
      result_sha256:original.recorded_run.result_sha256,reason:'Synthetic test only. No provider call.'}});
  const read=name=>JSON.parse(fs.readFileSync(path.join(directory,name))),frozen=read('frozen.json'),dictionary=read('model-reference-binding.json').dictionary;
  const handles=new Map(dictionary.map(row=>[row.id,row.handle]));
  const modelOutput=JSON.parse(JSON.stringify(output,(_key,value)=>typeof value==='string'?(handles.get(value)||value):value));
  const final=JSON.stringify(modelOutput),stdout=[{type:'thread.started',thread_id:'test'},{type:'turn.started'},
    {type:'item.completed',item:{type:'agent_message',text:final}},
    {type:'turn.completed',usage:{input_tokens:1,cached_input_tokens:0,cache_write_input_tokens:0,output_tokens:1,reasoning_output_tokens:0}}].map(row=>JSON.stringify(row)).join('\n');
  const parsed=parseCodexJsonLines(stdout,{nativeFinalState:'PRESENT',nativeFinalRequired:true,nativeFinalResponse:final});
  const applied=applyCombinedReadingSummaryRepair(output,request);
  write(directory,'generation.reservation.json',{generation_id:frozen.generation_id,request_id:request.request_id,
    request_sha256:frozen.request_sha256,prompt_sha256:frozen.prompt_sha256,frozen_sha256:sha(fs.readFileSync(path.join(directory,'frozen.json'))),invocation:{settings:frozen.settings}});
  write(directory,'generation.transport.json',{exitCode:0,stdout});write(directory,'generation.final.txt',final);write(directory,'generation.parsed.json',parsed);
  write(directory,'generation.decoded.json',{output,raw_output_sha256:hashOutput(modelOutput),
    reference_binding_sha256:frozen.reference_encoding.reference_binding_sha256,request_sha256:frozen.request_sha256});
  write(directory,'generation.successor.json',applied.successor);write(directory,'generation.lineage.json',applied.lineage);
  write(directory,'generation.result.json',{...parsed,output,validated:applied.validated,generation_id:frozen.generation_id,
    reference_encoding:frozen.reference_encoding,raw_output_sha256:hashOutput(modelOutput),request_sha256:frozen.request_sha256});
  return {...f,original,directory,parent,read,write,applied};
}

test('native replay applies summary operations and preserves original title, detail, limitations and output',t=>{
  const f=fixture(t),before=clone(f.original),result=replayRecordedReadingSummaryRepair(f);
  assert.deepEqual(f.original,before);assert.deepEqual(result.output,f.applied.successor);
  for(const key of ['title','detail','limitations'])assert.deepEqual(result.output.proposed_claims[0][key],f.output.proposed_claims[0][key]);
  assert.equal(result.recorded_run.result_sha256,f.original.recorded_run.result_sha256);
  assert.equal(result.recorded_run.selected_output_sha256,hashOutput(result.output));
  assert.equal(result.summary_repairs[0].lineage.changes,'SUMMARY_ROWS_ONLY');assert.equal(result.summary_repairs[0].fact_acceptance,false);
});
test('wrong original request or draft and wrong recorded parent bytes are refused',t=>{
  for(const change of [f=>{f.original.output.proposed_claims[0].title.text='Changed';},
    f=>{f.original.request.request_id='wrong';},f=>{f.write(f.parent,'generation.result.json',{output:{fake:true}});},
    f=>{f.write(f.parent,'generation.final.txt','changed');}]) {
    const f=fixture(t);change(f);assert.throws(()=>replayRecordedReadingSummaryRepair(f),/PARENT_CHANGED|PRIOR_ATTEMPT_CHANGED|PARENT_NATIVE_CHANGED/);
  }
});
test('stored output or successor is never accepted instead of replaying the native repair',t=>{
  for(const name of ['generation.result.json','generation.successor.json','generation.lineage.json','generation.decoded.json']) {
    const f=fixture(t),changed=f.read(name);changed.unrecorded='mutation';
    if(name==='generation.result.json')changed.output.summaries[0].summary[0].text='Different recorded output.';
    f.write(f.directory,name,changed);assert.throws(()=>replayRecordedReadingSummaryRepair(f),/RESULT_OR_SUCCESSOR_CHANGED|DECODED_CHANGED/);
  }
  const f=fixture(t),changed=f.read('generation.successor.json');changed.proposed_claims[0].detail.discussion.push({text:'Invented'});
  f.write(f.directory,'generation.successor.json',changed);assert.throws(()=>replayRecordedReadingSummaryRepair(f),/RESULT_OR_SUCCESSOR_CHANGED/);
});
test('native final, request coding and reservation tampering fail closed',t=>{
  for(const name of ['generation.final.txt','model-request.json','generation.reservation.json']) {
    const f=fixture(t);f.write(f.directory,name,name==='generation.final.txt'?'{}':{});
    assert.throws(()=>replayRecordedReadingSummaryRepair(f));
  }
});
test('optional repair selection has no effect by default and cannot repair one batch twice',t=>{
  const f=fixture(t),originals=[f.original];assert.deepEqual(applyRecordedReadingSummaryRepairs({generations:originals}),originals);
  assert.throws(()=>applyRecordedReadingSummaryRepairs({generations:originals,directories:[f.directory,f.directory]}),/DIRECTORIES_INVALID/);
  assert.throws(()=>applyRecordedReadingSummaryRepairs({generations:[],directories:[f.directory]}),/PARENT_NOT_UNIQUE/);
});
test('assembly exposes the repair in saved generation runs and reading lineage without changing the original receipt',t=>{
  const f=fixture(t),generation=replayRecordedReadingSummaryRepair(f);
  const prepared={requests:[f.request],binding:{fact_account_id:f.fact_account.account_id,event_account_id:f.event_account.event_account_id},
    packet_input:{fact_account:f.fact_account,source_account:f.source_account,source_units:f.source_units,reference_limitations:null},
    preparation:{event_account:f.event_account,meeting_anchors:{}},coverage:{}};
  const assemble=({generations})=>({event_account:{},source_index:{},layout:{},generation_lineage:generations.map(row=>({request_id:row.request.request_id,output_sha256:hashOutput(row.output)}))});
  const base=assemblePrepared({prepared,generations:[f.original]},assemble);
  assert.equal('summary_repairs' in base.reading.generation_lineage[0],false);assert.deepEqual(base.basis.generation_runs,[f.original.recorded_run]);
  const result=assemblePrepared({prepared,generations:[generation]},assemble);
  assert.deepEqual(result.reading.generation_lineage[0].summary_repairs,result.basis.generation_runs[0].summary_repairs);
  assert.equal(result.reading.generation_lineage[0].original_output_sha256,hashOutput(f.output));
  assert.equal(result.reading.generation_lineage[0].output_sha256,hashOutput(generation.output));
  assert.equal(result.basis.generation_runs[0].result_sha256,f.original.recorded_run.result_sha256);
});
