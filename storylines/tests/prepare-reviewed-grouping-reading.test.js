'use strict';

const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {createHash}=require('node:crypto');
const {prepare,prepareFromInput,recordedOutput}=require('../scripts/experiments/prepare-reviewed-grouping-reading.cjs');
const {verifyFreeze}=require('../scripts/experiments/run-metsera-grouping-packet.cjs');
const {validateCombinedGroupingPacket}=require('../lib/server/combined-event-grouping-packet');
const {loadLocalSourceBundle}=require('../lib/storylines/local-source-bundle');
const root=path.resolve(__dirname,'..');
const base=path.join(root,'.extract-runs/metsera-grouping-packets-20260913');
const product=path.join(root,'.extract-runs/combined-product-metsera-20260913');
const sourceFile=path.join(root,'.extract-runs/extraction-full-background-20260913/inputs.json');
const request14='combined-event-grouping-request:da6870f962c0e383fc591e688b69ba352e33611fdc5fdf8b3df001dbf87222e8';
const request1='combined-event-grouping-request:e6fcc20543ae95e6a9ea803054684c064a936a343b57a04166b9d586ec7a48c9';
const read=(directory,name)=>JSON.parse(fs.readFileSync(path.join(directory,name),'utf8'));
const hash=value=>createHash('sha256').update(value).digest('hex');
const available=id=>fs.existsSync(sourceFile)&&fs.existsSync(path.join(base,id,'reviewed-preparation.json'));
const options=id=>({skip:available(id)?false:'Private saved grouping and source inputs are not present.'});
const cache=new Map();
let canonical;
function input(id=request14) {
  if(!cache.has(id)) {
    const directory=path.join(base,id),verified=verifyFreeze(directory,{require_current_code:false});
    canonical ||= loadLocalSourceBundle({directory:product}).readCanonicalBytes();
    cache.set(id,{packet_input:verified.packet_input,request:verified.request,output:read(directory,'converted-output.json'),
      source_review:read(directory,'source-review.json'),reviewed_preparation:read(directory,'reviewed-preparation.json'),
      canonical_bytes:canonical,source_units:read(path.dirname(sourceFile),path.basename(sourceFile)).source_units
        .map(unit=>({...unit,text_sha256:hash(unit.text)})),source_context_groups:
      read(path.dirname(sourceFile),'source-outline.result.json').output.events.map(event=>({id:event.id,source_indices:event.source_units}))});
  }
  const value=cache.get(id);
  return {...structuredClone(value),canonical_bytes:Buffer.from(value.canonical_bytes)};
}

test('request IDs reject paths and unrecognised selection forms without opening files',()=>{
  for(const request_id of ['../request','packet14','combined-event-grouping-request:'+'g'.repeat(64),null]) {
    assert.throws(()=>prepare({request_id}),/REVIEWED_READING_REQUEST_ID_INVALID/);
  }
});

test('source-context groups must be supplied explicitly, never silently omitted',()=>{
  for(const source_context_groups of [undefined,null,{},'']) {
    assert.throws(()=>prepareFromInput({source_context_groups}),/REVIEWED_READING_SOURCE_GROUPS_REQUIRED/);
  }
});

test('saved reviewed packet reproduces exact accounts with no calls and no assertion of full coverage',options(request14),()=>{
  const value=input(),before=structuredClone(value),result=prepareFromInput(value);
  assert.equal(result.grouping_preparation_id,value.reviewed_preparation.preparation_id);
  assert.equal(result.batches.fact_account_id,value.packet_input.fact_account.account_id);
  assert.equal(result.batches.event_account_id,value.reviewed_preparation.event_account.event_account_id);
  assert.equal(result.batches.source_account_id,value.packet_input.fact_account.source_account_id);
  assert.equal(result.coverage.event_count,68);assert.equal(result.batches.blocked.length,0);
  assert.equal(result.coverage.selected_record_count,349);
  assert(result.coverage.records_outside_events.length>0);
  assert.equal(result.provider_calls,0);assert.equal(result.fact_acceptance,false);
  assert.equal(result.human_review_state,'NOT_REVIEWED');assert.equal(result.source_comparison,'NOT_RUN');
  assert.equal(result.full_coverage_acceptance,'NOT_ESTABLISHED');
  assert.deepEqual(structuredClone(value),before);
  assert.deepEqual(prepare({request_id:request14}),result);
});

test('substituted source text, source IDs and canonical bytes cannot enter a reading request',options(request14),()=>{
  for(const mutate of [
    value=>{value.source_units[0].text+=' Invented source sentence.';value.source_units[0].text_sha256=hash(value.source_units[0].text);},
    value=>{[value.source_units[0].source_unit_id,value.source_units[1].source_unit_id]=[value.source_units[1].source_unit_id,value.source_units[0].source_unit_id];},
    value=>{value.canonical_bytes[0]^=1;}
  ]) {
    const value=input();mutate(value);
    assert.throws(()=>prepareFromInput(value),/SOURCE_(UNIT|BINDING)_INVALID/);
  }
});

test('changed reviewed preparation and changed selected fact values are refused',options(request14),()=>{
  const preparation=input();preparation.reviewed_preparation.event_account.events.pop();
  assert.throws(()=>prepareFromInput(preparation),/REVIEWED_READING_GROUPING_REPLAY_CHANGED/);
  const fact=input();fact.packet_input.fact_account.records[0].record.value.unapproved='Changed selected value';
  assert.throws(()=>prepareFromInput(fact),/INVALID|CHANGED/);
  const review=input();review.source_review.decisions[0].state='UNRESOLVED';
  assert.throws(()=>prepareFromInput(review),/INVALID|CHANGED/);
});

test('unrelated authored reading text is not imported into the new generation requests',options(request14),()=>{
  const value=input(),baseline=prepareFromInput(value);
  value.packet_input.authored_reading={title:'DO_NOT_COPY_AUTHORED_TITLE',summary:'DO_NOT_COPY_AUTHORED_SUMMARY'};
  const result=prepareFromInput(value);
  assert.deepEqual(result,baseline);
  const sent=JSON.stringify(result.batches.requests);
  assert.equal(sent.includes('DO_NOT_COPY_AUTHORED_'),false);
  for(const request of result.batches.requests) {
    assert.equal(request.binding.fact_account_id,value.packet_input.fact_account.account_id);
    assert.equal(request.binding.event_account_id,value.reviewed_preparation.event_account.event_account_id);
    assert.equal(request.reference_limitations_binding.reference_limitations_id,value.packet_input.reference_limitations.reference_limitations_id);
    if(value.packet_input.semantic_review)assert.equal(request.semantic_review_binding.review_id,value.packet_input.semantic_review.review_id);
  }
});

test('source-review holds stay outside new owned groups and partial coverage remains explicit',options(request1),()=>{
  const value=input(request1),result=prepareFromInput(value);
  const validation=validateCombinedGroupingPacket(value.output,value.request);
  const held=value.source_review.decisions.filter(row=>row.state!=='SUPPORTED');
  assert.equal(held.length,9);
  const heldIds=held.map(row=>validation.decision_bindings.find(binding=>binding.decision_id===row.decision_id).record_id);
  const owned=new Set(result.batches.requests.flatMap(request=>request.events.flatMap(event=>event.members.map(row=>row.record_ref.record_id))));
  for(const id of heldIds) {
    assert.equal(owned.has(id),false);
    assert(result.coverage.records_outside_events.includes(id)||result.coverage.context_only_record_ids.includes(id));
  }
  assert.equal(result.full_coverage_acceptance,'NOT_ESTABLISHED');
  assert.equal(result.source_comparison,'NOT_RUN');assert.equal(result.fact_acceptance,false);
});

test('complete source groups include continuation passages without importing outline answers or additional facts',options(request14),()=>{
  const value=input(),grouped=prepareFromInput(value,{max_events:1});
  const ungrouped=prepareFromInput({...value,source_context_groups:[]},{max_events:1});
  let added=0;
  for(const request of grouped.batches.requests) {
    const prior=ungrouped.batches.requests.find(row=>row.event_ids[0]===request.event_ids[0]);
    assert(prior);assert.deepEqual(request.records,prior.records);
    const indices=new Set(request.source_units.map(row=>row.index));
    for(const group of request.source_context_groups) {
      assert.deepEqual(Object.keys(group).sort(),['id','source_indices']);
      assert(group.source_indices.every(index=>indices.has(index)));
    }
    for(const unit of request.source_units) {
      assert.equal(unit.text,value.source_units[unit.index].text);
      assert.equal(unit.source_unit_id,value.source_units[unit.index].source_unit_id);
      if(!prior.source_units.some(row=>row.index===unit.index))added++;
    }
  }
  assert(added>0,'At least one uncited continuation must be added by the source group map.');
});

test('recorded output replays the native response and refuses changed call, parsing, decoding or conversion files',options(request14),t=>{
  const source=path.join(base,request14),verified=verifyFreeze(source,{require_current_code:false});
  assert.deepEqual(recordedOutput(source,verified),read(source,'converted-output.json'));
  const temporary=fs.mkdtempSync(path.join(require('node:os').tmpdir(),'reviewed-reading-recording-test-'));
  t.after(()=>fs.rmSync(temporary,{recursive:true,force:true}));
  const files=['frozen.json','reservation.json','transport.json','final.txt','parsed.json','decoded-output.json',
    'converted-output.json','conversion-receipt.json','converted-validation.json'];
  const cases=[
    ['reservation.json',value=>{value.request_sha256='0'.repeat(64);},/RECORDED_CALL_CHANGED/],
    ['reservation.json',value=>{value.authorised_calls=2;},/RECORDED_CALL_CHANGED/],
    ['transport.json',value=>{value.exitCode=1;},/RECORDED_CALL_CHANGED/],
    ['parsed.json',value=>{value.output.request_id='changed';},/RECORDED_PARSE_CHANGED/],
    ['decoded-output.json',value=>{value.decisions[0].rationale+=' Invented';},/RECORDED_DECODE_CHANGED/],
    ['converted-output.json',value=>{value.decisions[0].rationale+=' Invented';},/RECORDED_CONVERSION_CHANGED/],
    ['conversion-receipt.json',value=>{value.conversion_id='changed';},/RECORDED_CONVERSION_CHANGED/],
    ['converted-validation.json',value=>{value.validation_id='changed';},/RECORDED_CONVERSION_CHANGED/]
  ];
  for(const [index,[filename,mutate,error]]of cases.entries()) {
    const directory=path.join(temporary,String(index));fs.mkdirSync(directory);
    for(const file of files)fs.copyFileSync(path.join(source,file),path.join(directory,file));
    const value=read(directory,filename);mutate(value);fs.writeFileSync(path.join(directory,filename),JSON.stringify(value));
    assert.throws(()=>recordedOutput(directory,verified),error,filename);
  }
  const directory=path.join(temporary,'native');fs.mkdirSync(directory);
  for(const file of files)fs.copyFileSync(path.join(source,file),path.join(directory,file));
  fs.writeFileSync(path.join(directory,'final.txt'),'{}');
  assert.throws(()=>recordedOutput(directory,verified));
});
