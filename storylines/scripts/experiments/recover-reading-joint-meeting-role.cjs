'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),{createHash}=require('node:crypto');
const {contentId}=require('../../lib/storylines/phase0-analysis');
const {validateCombinedReadingGeneration,readingOutputWords}=require('../../lib/server/combined-reading-generation');
const {encodeCombinedModelReferences,decodeCombinedModelReferences}=require('../../lib/server/combined-model-reference-codec');
const {parseCodexJsonLines}=require('../../lib/storylines/codex-cli-model-provider');
const {verifyBatch}=require('./run-reviewed-grouping-reading.cjs');
const {saveExclusive}=require('./run-metsera-output-pilot.cjs');
const ROOT=path.resolve(__dirname,'../..'),NAME='generation.joint-meeting-role-recovery.json';
const sha=x=>createHash('sha256').update(typeof x==='string'||Buffer.isBuffer(x)?x:JSON.stringify(x)).digest('hex');
const APPROVED={request_id:'combined-reading-generation-request:d4960a2d6b76af2bcd6b89d850d0f055c0898a6983094bb8ff770b5746eb27b3',
  generation_id:'93fcdea9-2f69-4a7e-8b0a-a6675f6c8f70',event_id:'occurrence:6bf5d304353c5d0e1ab92e490f7f20041626b2e18cffa62018231caa2916d719',
  parent_output_sha256:'734c847e78daa71c0e76434dd63d9fb9b206d9460e2b16b955766dd030588665',
  successor_output_sha256:'89de89e469a4844fc1b9083e178c690e8ae118e7c2c63a47b0d3aea4ae6abce9'};
function successor(raw,request){
  assert.equal(request.request_id,APPROVED.request_id);assert.equal(raw.request_id,request.request_id);assert.equal(sha(raw),APPROVED.parent_output_sha256);
  assert.throws(()=>validateCombinedReadingGeneration(raw,request),error=>error.message==='COMBINED_READING_GENERATION_CARD_ROLE_INVALID');
  const event=request.events.find(row=>row.event_id===APPROVED.event_id);assert(event);
  assert.equal(event.anchor.record_ref.concept_id,'meeting.occurrence');assert.deepEqual(event.allowed_card_roles,['EVENT_POINT']);
  assert.equal(event.anchor.record_ref.record_id,'candidate:3163d1c11882478625fee9294fae3219ea63f952952226bc532539ff5441aab5');
  const source=request.source_units.find(row=>row.index===101);assert(source);
  assert(source.text.includes('the 2seventy bio Board of Directors, the Transaction Committee and the Compensation Committee'));
  assert(source.text.includes('held a joint meeting'));
  for(const id of event.anchor.evidence_span_ids){const span=request.evidence_bank.find(row=>row.evidence_span_id===id);assert(span);
    assert.equal(span.source_unit_id,source.source_unit_id);assert(source.text.includes(span.quotation));}
  const output=structuredClone(raw),row=output.proposed_claims.find(row=>row.event_id===event.event_id);assert(row);assert.equal(row.summary.length,2);
  assert.deepEqual(row.summary.map(claim=>claim.card_role),['BOARD_POINT','BOARD_DETERMINATION']);
  assert.deepEqual(row.summary.map(claim=>claim.detail_section),['advice','decisions']);
  assert(row.summary.every(claim=>claim.term_label===null));
  row.summary.forEach(claim=>{claim.card_role='EVENT_POINT';});
  assert.equal(sha(output),APPROVED.successor_output_sha256);assert.deepEqual(readingOutputWords(raw,request),readingOutputWords(output,request));
  validateCombinedReadingGeneration(output,request);return output;
}
function receiptFor(raw,request){
  successor(raw,request);const body={schema:'combined-reading-joint-meeting-role-recovery/1',...APPROVED,
    changes:[{summary_index:0,before:'BOARD_POINT',after:'EVENT_POINT'},{summary_index:1,before:'BOARD_DETERMINATION',after:'EVENT_POINT'}],
    validation_error:'COMBINED_READING_GENERATION_CARD_ROLE_INVALID',
    rationale:'The exact joint Board and committee meeting is pinned to EVENT_POINT in the frozen request. Change only two display roles to that permitted role. All source-backed words, advice and decision sections, evidence, ownership and legal qualifications remain unchanged. Root independently checked full source 101 and the exact claims.',
    source_semantics:'AGENT_SOURCE_REVIEWED',reviewer_kind:'AGENT_SOURCE_REVIEW',human_review:'NOT_REVIEWED',fact_acceptance:false,provider_calls:0};
  return {...body,recovery_id:contentId('combined-reading-joint-meeting-role-recovery',body)};
}
function verifyRoleRepair(raw,output,request,receipt){assert.deepEqual(output,successor(raw,request));assert.deepEqual(receipt,receiptFor(raw,request));}
function files(directory){
  directory=path.resolve(ROOT,directory);assert(directory.startsWith(path.join(ROOT,'.extract-runs')+path.sep));assert.equal(fs.realpathSync(directory),directory);
  const pins=new Map(),bytes=name=>{const file=path.join(directory,name);assert.equal(fs.realpathSync(file),file);const value=fs.readFileSync(file);pins.set(file,sha(value));return value;};
  return {directory,bytes,read:name=>JSON.parse(bytes(name)),pins,verify:()=>{for(const[file,hash]of pins)assert.equal(sha(fs.readFileSync(file)),hash);}};
}
function recover(directory){
  const state=files(directory),request=state.read('request.json'),raw=state.read('generation.decoded.json').output,failure=state.read('generation.failure.json');
  assert.equal(failure.generation_id,APPROVED.generation_id);assert.equal(failure.error,'COMBINED_READING_GENERATION_CARD_ROLE_INVALID');
  const output=successor(raw,request),receipt=receiptFor(raw,request);verifyRoleRepair(raw,output,request,receipt);state.verify();
  saveExclusive(path.join(state.directory,'generation.successor.json'),output);saveExclusive(path.join(state.directory,NAME),receipt);
  return {recovery_id:receipt.recovery_id,provider_calls:0};
}
function recoveredGeneration(directory,prepared){
  const state=files(directory),{read,bytes}=state,{binding,request,frozen}=verifyBatch(state.directory,prepared),reservation=read('generation.reservation.json');
  assert.equal(frozen.generation_id,APPROVED.generation_id);assert.equal(reservation.generation_id,frozen.generation_id);
  assert.equal(reservation.request_id,request.request_id);assert.equal(reservation.request_sha256,frozen.request_sha256);
  assert.equal(reservation.prompt_sha256,frozen.prompt_sha256);assert.equal(reservation.frozen_sha256,sha(bytes('frozen.json')));
  assert.deepEqual(reservation.invocation.settings,frozen.settings);
  const encoded=encodeCombinedModelReferences(request);assert.deepEqual(encoded.model_request,read('model-request.json'));
  assert.deepEqual(encoded.reference_binding,read('model-reference-binding.json'));assert.deepEqual(read('model-validation-findings.json'),[]);
  const prompt=bytes('generation.prompt.txt').toString('utf8');assert.equal(prompt,require('./run-combined-reading-generation.cjs').promptFor(encoded.model_request));assert.equal(sha(prompt),frozen.prompt_sha256);
  const transport=read('generation.transport.json');assert.equal(transport.exitCode,0);
  assert(!transport.stdout.split(/\r?\n/).filter(Boolean).some(line=>JSON.parse(line).type==='error'));
  const parsed=parseCodexJsonLines(transport.stdout,{nativeFinalState:'PRESENT',nativeFinalRequired:true,nativeFinalResponse:bytes('generation.final.txt').toString('utf8')});
  assert.deepEqual(parsed,read('generation.parsed.json'));const raw=decodeCombinedModelReferences(parsed.output,{request,...encoded});
  assert.deepEqual(read('generation.decoded.json'),{output:raw,raw_output_sha256:sha(parsed.output),reference_binding_sha256:frozen.reference_encoding.reference_binding_sha256,request_sha256:frozen.request_sha256});
  const failure=read('generation.failure.json');assert.equal(failure.generation_id,frozen.generation_id);assert.equal(failure.error,'COMBINED_READING_GENERATION_CARD_ROLE_INVALID');
  assert(!fs.existsSync(path.join(state.directory,'generation.result.json')));
  assert.deepEqual(fs.readdirSync(state.directory).filter(name=>name.startsWith('generation.')&&name.endsWith('-recovery.json')),[NAME]);
  const output=read('generation.successor.json'),receipt=read(NAME);verifyRoleRepair(raw,output,request,receipt);state.verify();
  return {request,output,batch_index:binding.batch_index,recorded_run:{directory:path.relative(ROOT,state.directory),generation_id:frozen.generation_id,
    request_sha256:frozen.request_sha256,result_sha256:sha(bytes(NAME)),native_final_sha256:sha(bytes('generation.final.txt')),
    original_output_sha256:sha(raw),selected_output_sha256:sha(output),joint_meeting_role_recovery:receipt,
    file_sha256:Object.fromEntries([...state.pins].map(([file,hash])=>[path.basename(file),hash]))}};
}
module.exports={recover,verifyRoleRepair,recoveredGeneration};
if(require.main===module)console.log(JSON.stringify(recover(process.argv[2])));
