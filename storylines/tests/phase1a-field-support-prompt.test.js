'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');
const {reviseSectionFieldSupportRequest}=require('../lib/storylines/phase1a-field-support-prompt');
const {reviseSectionContextSupportRequest}=require('../lib/storylines/phase1a-context-support-prompt');
const {modelRequestDigest}=require('../lib/storylines/phase1a-model-provider');
const {verifyHistoricalPacket:verifyPacket}=require('./helpers/historical-extraction-packet');
const {resolveProcessValuesForProfile}=require('../lib/storylines/process-profile-runtime');
const {verifyQuotation}=require('../lib/storylines/phase1a-analysis');
test('new generic prompt preserves legacy bytes and actual source/context/profile within both limits',()=>{
  const frozen=verifyPacket();
  for(const item of frozen.cases){
    const original=JSON.parse(fs.readFileSync(item.original.request_path)),before=JSON.stringify(original);
    const revised=reviseSectionFieldSupportRequest(original);
    assert.equal(JSON.stringify(original),before);
    assert.deepEqual({...revised.request,prompt_template:original.prompt_template,request_digest:original.request_digest},original);
    assert.equal(revised.request.prompt_template.version,'1.2.0');
    assert.equal(revised.request.request_digest,modelRequestDigest(revised.request));
    assert(Buffer.byteLength(JSON.stringify(revised.request))<=98304);
    const previous=JSON.parse(fs.readFileSync('.extract-runs/kcs-qts-context-support-development-20261018-v2/'+item.id+'.request.json'));
    assert.deepEqual(reviseSectionContextSupportRequest(original).request,previous);
    assert.equal(revised.receipt.model_repair_proved,false);
    for(const text of ['any field detail relies on prior text','Separate report time from underlying event time',
      "target candidate's full quotation, not a substring",'CONTEXT_ONLY cannot support fields',
      'Retain supported facts','Do not accept legal meaning'])assert(revised.request.prompt_template.text.includes(text));
    assert(!/KCS|QTS|Blackstone|CPRL|Williams|700|June|August/.test(revised.request.prompt_template.text));
  }
  verifyPacket();
});
test('stale inputs, wrong parent version and smaller limits fail closed',()=>{
  const original=JSON.parse(fs.readFileSync(verifyPacket().cases[0].original.request_path));
  const stale=structuredClone(original);stale.source_unit.text+=' changed';
  assert.throws(()=>reviseSectionFieldSupportRequest(stale),/REQUEST_BINDING/);
  assert.throws(()=>reviseSectionFieldSupportRequest(reviseSectionContextSupportRequest(original).request),/LEGACY_SECTION_PROMPT/);
  const smaller=structuredClone(original);smaller.extraction_profile.limits.max_extraction_request_bytes=1;
  smaller.request_digest=modelRequestDigest(smaller);
  assert.throws(()=>reviseSectionFieldSupportRequest(smaller),/REQUEST_LIMIT/);
  assert.deepEqual(reviseSectionFieldSupportRequest(original,{measurementOnly:true}),reviseSectionFieldSupportRequest(original));
  const measured=reviseSectionFieldSupportRequest(smaller,{measurementOnly:true});
  assert(measured.receipt.request_bytes>measured.receipt.request_limit_bytes);
  assert.equal(measured.request.extraction_profile.limits.max_extraction_request_bytes,1);
  assert.throws(()=>reviseSectionFieldSupportRequest(smaller,{measurementOnly:'true'}),/MEASUREMENT_OPTION_INVALID/);
});
test('unchanged reference resolver needs exact whole target quotation, not same-unit prefix',()=>{
  const item=verifyPacket().cases[0],request=JSON.parse(fs.readFileSync(item.original.request_path));
  const original=require('../.extract-runs/kcs-qts-context-support-development-execution-20261018/kcs/response.json').output;
  const before=JSON.stringify(original),proposals=structuredClone(original.candidates);
  const resolve=rows=>resolveProcessValuesForProfile({profile:request.extraction_profile,proposals:rows,
    unit:request.source_unit,contextPacket:request.section_context,verifyQuotation});
  assert.deepEqual(resolve(proposals).unresolved_owner_indexes,[4,5,6,7]);
  const target=proposals[3];
  for(const row of proposals)for(const value of Object.values(row.value)){
    for(const ref of Array.isArray(value)?value:[value])if(ref?.kind==='SOURCE_ANCHOR'&&ref.concept_id==='meeting.occurrence')
      ref.quotation=target.quotation;
  }
  assert.deepEqual(resolve(proposals).unresolved_owner_indexes,[]);
  assert.equal(JSON.stringify(original),before);
});
test('new frozen test inputs replay exactly and cannot inherit consumed call authority',()=>{
  const path=require('node:path'),{createHash}=require('node:crypto');
  const hash=b=>createHash('sha256').update(b).digest('hex');
  const directory=path.resolve(__dirname,'../.extract-runs/kcs-qts-field-support-development-20261018');
  const frozen=JSON.parse(fs.readFileSync(path.join(directory,'frozen.json')));
  verifyPacket('field');
  assert.equal(frozen.state,'FROZEN_NOT_AUTHORISED');assert.equal(frozen.authority_granted,false);
  assert.equal(frozen.authorised_calls,0);assert.equal(frozen.provider_calls,0);
  assert.equal(frozen.previous_two_call_authority,'CONSUMED_NOT_REUSABLE');
  for(const [file,sha] of Object.entries(frozen.files))assert.equal(hash(fs.readFileSync(path.join(directory,file))),sha);
  for(const item of frozen.cases){
    const original=JSON.parse(fs.readFileSync(item.original.request_path));
    const revised=reviseSectionFieldSupportRequest(original);
    assert.deepEqual(revised.request,JSON.parse(fs.readFileSync(path.join(directory,item.id+'.request.json'))));
    assert.deepEqual(revised.receipt,JSON.parse(fs.readFileSync(path.join(directory,item.id+'.revision.json'))));
    const expected=JSON.parse(fs.readFileSync(path.join(directory,item.id+'.expected.json')));
    for(const text of expected.additional_shared_checks)assert(!JSON.stringify(revised.request).includes(text));
    assert(Buffer.byteLength(JSON.stringify(revised.request))<=98304);
  }
});

test('historical archive does not let the consumed executor run changed provider code',()=>{
  verifyPacket('field');
  assert.throws(()=>require('../scripts/experiments/run-field-support-development.cjs').verifyPacket(),
    /Frozen dependency changed/);
});
