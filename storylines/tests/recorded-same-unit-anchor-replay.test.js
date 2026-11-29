'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {createHash}=require('node:crypto');
const {REPLAY_VERSION,createRecordedSameUnitAnchorReplayer}=require('../lib/storylines/recorded-same-unit-anchor-replay');
const {replayRecordedSameUnitAnchors}=require('../scripts/experiments/replay-kcs-same-unit-anchors.cjs');
const base=path.resolve(__dirname,'../.extract-runs');
const files={requestBytes:'kcs-qts-context-support-development-20261018-v2/kcs.request.json',
  responseBytes:'kcs-qts-context-support-development-execution-20261018/kcs/response.json',
  sourceReviewBytes:'kcs-qts-context-support-development-execution-20261018/source-review.json',
  authorityBytes:'kcs-qts-context-support-development-execution-20261018/kcs/authority.json',
  invocationBytes:'kcs-qts-context-support-development-execution-20261018/kcs/invocation.json',
  journalBytes:'kcs-qts-context-support-development-execution-20261018/kcs/responses/b90bab785735a559579988c2c6df400227257c0ffc2c0ed57569919c2164dc4d.json'};
const options={skip:Object.values(files).some(file=>!fs.existsSync(path.join(base,file)))?'Saved KCS development evidence unavailable':false};
function input(){return{version:REPLAY_VERSION,caseId:'kcs',...Object.fromEntries(Object.entries(files).map(([key,file])=>[key,fs.readFileSync(path.join(base,file))]))};}
function trust(args){
  const hash=value=>createHash('sha256').update(value).digest('hex');
  return {kcs:{request_sha256:hash(args.requestBytes),response_sha256:hash(args.responseBytes),
    source_review_sha256:hash(args.sourceReviewBytes),authority_sha256:hash(args.authorityBytes),
    invocation_sha256:hash(args.invocationBytes),journal_sha256:hash(args.journalBytes),
    request_digest:JSON.parse(args.requestBytes).request_digest,
    provider_prompt_sha256:JSON.parse(args.invocationBytes).stdin_sha256,
    frozen_packet_sha256:JSON.parse(args.authorityBytes).frozen_sha256}};
}
function altered(change){const args=input(),response=JSON.parse(args.responseBytes);change(response.output.candidates);args.responseBytes=Buffer.from(JSON.stringify(response));const review=JSON.parse(args.sourceReviewBytes);review.cases.find(row=>row.case_id==='kcs').response_sha256=createHash('sha256').update(args.responseBytes).digest('hex');args.sourceReviewBytes=Buffer.from(JSON.stringify(review));return args;}

test('real KCS replay changes only four contained meeting anchors and retains source failure',options,()=>{
  const args=input(),before=Object.fromEntries(Object.keys(files).map(key=>[key,Buffer.from(args[key])])),result=replayRecordedSameUnitAnchors(args);
  for(const key of Object.keys(files))assert.deepEqual(args[key],before[key]);
  assert.deepEqual(result.changes.map(row=>row.owner_index),[4,5,6,7]);
  assert.deepEqual(result.original_unresolved_owner_indices,[4,5,6,7]);
  assert.deepEqual(result.derived_unresolved_owner_indices,[]);
  assert.equal(result.source_review,'FAIL');assert.equal(result.model_calls,0);
  assert.equal(result.fact_acceptance,false);assert.equal(result.publication,false);
  assert.equal(result.source_review_findings[0].kind,'FIELD_SUPPORT_ORIGIN_WRONG');
  assert.equal(result.original_profile.same_unit_source_anchor_version,undefined);
  const original=JSON.parse(args.responseBytes).output.candidates;
  for(let i=0;i<original.length;i++){
    const derived=structuredClone(result.derived_proposals[i]);
    if([4,5,6].includes(i))derived.value.meeting_reference=original[i].value.meeting_reference;
    if(i===7)derived.value.related_event_references=original[i].value.related_event_references;
    assert.deepEqual(derived,original[i]);
  }
  assert.deepEqual(replayRecordedSameUnitAnchors(args),result);
});
test('replay refuses missing policy and mismatched original evidence',options,()=>{
  assert.throws(()=>replayRecordedSameUnitAnchors({...input(),version:null}),/VERSION_REQUIRED/);
  assert.throws(()=>replayRecordedSameUnitAnchors({...input(),responseBytes:Buffer.from('{}')}),/RESPONSE_BINDING/);
  const args=input(),request=JSON.parse(args.requestBytes);request.source_unit.text+=' changed';args.requestBytes=JSON.stringify(request);
  assert.throws(()=>replayRecordedSameUnitAnchors(args),/REQUEST_BINDING/);
});
test('real KCS duplicate target, absent target and wrong-concept anchors fail closed',options,()=>{
  assert.throws(()=>replayRecordedSameUnitAnchors(altered(rows=>rows.push(structuredClone(rows[3])))),/RESPONSE_BINDING/);
  assert.throws(()=>replayRecordedSameUnitAnchors(altered(rows=>rows.splice(3,1))),/RESPONSE_BINDING/);
  assert.throws(()=>replayRecordedSameUnitAnchors(altered(rows=>{rows[4].value.meeting_reference.concept_id='negotiation.event';})),/RESPONSE_BINDING/);
});

test('replay refuses repeated source quotations even if the byte hash is updated',options,()=>{
  const args=input(),request=JSON.parse(args.requestBytes);
  request.source_unit.text+=' '+request.source_unit.text;
  request.source_unit.text_sha256=createHash('sha256').update(request.source_unit.text).digest('hex');
  args.requestBytes=JSON.stringify(request);
  const review=JSON.parse(args.sourceReviewBytes);
  review.cases.find(row=>row.case_id==='kcs').source_sha256=request.source_unit.text_sha256;
  args.sourceReviewBytes=JSON.stringify(review);
  assert.throws(()=>replayRecordedSameUnitAnchors(args),/REQUEST_BINDING/);
});

test('same-source context, profile and request-digest tampering cannot inherit the recorded response',options,()=>{
  const {modelRequestDigest}=require('../lib/storylines/phase1a-model-provider');
  for(const change of [
    r=>{r.section_context.unresolved_references=[];},
    r=>{r.extraction_profile.limits.max_context_items-=1;},
    r=>{r.request_digest='model-request:'+'f'.repeat(64);}
  ]){
    for(const reseal of [false,true]){
      const args=input(),request=JSON.parse(args.requestBytes),source=JSON.stringify(request.source_unit),originalDigest=request.request_digest;
      change(request);if(reseal&&request.request_digest===originalDigest)request.request_digest=modelRequestDigest(request);
      args.requestBytes=JSON.stringify(request);assert.notEqual(args.requestBytes,input().requestBytes.toString());
      assert.equal(JSON.stringify(request.source_unit),source);
      args.expectedRequestSha256=createHash('sha256').update(args.requestBytes).digest('hex');
      assert.throws(()=>replayRecordedSameUnitAnchors(args),/REQUEST_BINDING/);
    }
  }
});
test('trust is constructor configuration, cannot be omitted or mutated through a per-call digest',options,()=>{
  assert.throws(()=>createRecordedSameUnitAnchorReplayer(),/TRUSTED_BINDINGS_REQUIRED/);
  assert.throws(()=>createRecordedSameUnitAnchorReplayer({trustedBindings:{kcs:{request_sha256:'a'.repeat(64)}}}),/TRUSTED_BINDING_INVALID/);
  const args=input(),bindings=trust(args),replay=createRecordedSameUnitAnchorReplayer({trustedBindings:bindings});
  bindings.kcs.request_sha256='a'.repeat(64);
  assert.equal(replay(args).source_review,'FAIL');
  assert.throws(()=>replay({...args,caseId:'unapproved'}),/RECORDING_NOT_TRUSTED/);
  assert.throws(()=>replay({...args,authorityBytes:undefined}),/BYTES_REQUIRED/);
});
test('self-digest, authority and native-response cross-links are checked beyond configured byte hashes',options,()=>{
  const args=input(),request=JSON.parse(args.requestBytes);request.section_context.unresolved_references=[];
  args.requestBytes=JSON.stringify(request);
  assert.throws(()=>createRecordedSameUnitAnchorReplayer({trustedBindings:trust(args)})(args),/REQUEST_BINDING/);
  request.request_digest=require('../lib/storylines/phase1a-model-provider').modelRequestDigest(request);
  args.requestBytes=JSON.stringify(request);
  assert.throws(()=>createRecordedSameUnitAnchorReplayer({trustedBindings:trust(args)})(args),/INVOCATION_CROSSLINK/);
  const changed=input(),response=JSON.parse(changed.responseBytes);response.output.candidates[0].value.subject+=' changed';
  changed.responseBytes=JSON.stringify(response);
  assert.throws(()=>createRecordedSameUnitAnchorReplayer({trustedBindings:trust(changed)})(changed),/RESPONSE_CROSSLINK/);
});
