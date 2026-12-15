'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {createHash}=require('node:crypto');
const api=require('../lib/server/combined-reading-account-summary');
const {deriveAccountModeOutput}=require('../lib/server/combined-summary-account-mode-derivation');
const {fixture}=require('./helpers/combined-reading-account-summary-fixture');
function input(){
  const f=fixture('EVENT'),{canonical_bytes,...core}=f.input.basis;
  const current_detail_witness={reading_revision:f.input.reading.revision,basis_sha256:createHash('sha256').update(JSON.stringify(core)).digest('hex'),
    events:core.layout.events.map(e=>({event_id:e.event_id,claims:structuredClone(core.event_account.events.find(r=>r.event_id===e.event_id).claims),placements:structuredClone(e.claims)}))};
  const build=instruction_version=>api.buildCombinedReadingAccountSummaryRequest({...f.input,output_mode:'EDIT_ONLY',instruction_version,current_detail_witness});
  const original_request=build('BOARD_CLARITY_V1'),request=build('ACCOUNT_CLARITY_V1'),event=request.events[0],ref=event.claims[0].references[0];
  const original_scope=api.createCombinedReadingAccountSummaryScope(original_request,[event.event_id]),scope=api.createCombinedReadingAccountSummaryScope(request,[event.event_id]);
  return {original_request,request,original_scope,scope,original_failure:{request_id:original_request.request_id,error:'COMBINED_ACCOUNT_SUMMARY_BOARD_ONLY_EDIT_REQUIRED'},
    original_output:{schema:api.SCOPED_OUTPUT_SCHEMA,request_id:original_request.request_id,scope_id:original_scope.scope_id,events:[{
      event_id:event.event_id,outcome:'EDIT',title:{text:'Company considers proposal',references:[{record_id:ref.record_ref.record_id,evidence_span_ids:ref.evidence_span_ids}]}}]}};
}
test('explicit account-mode derivation preserves every event byte and records original non-compliance without a new call',()=>{
  const args=input(),before=structuredClone(args),result=deriveAccountModeOutput(args);
  assert.deepEqual(args,before);assert.deepEqual(result.output.events,args.original_output.events);
  assert.equal(result.validation.structural,'PASS');assert.equal(result.receipt.new_provider_calls,0);
  assert.equal(result.receipt.original_request_complied,false);assert.equal(result.receipt.source_review_required,true);
});
test('account-mode derivation refuses changed source, scope, failure, version and already-valid original',()=>{
  for(const change of [a=>a.request.source_units[0].text+=' changed',a=>a.scope.event_ids=[],a=>a.original_failure.error='OTHER',
    a=>a.request.instruction_version='BOARD_CLARITY_V1',a=>a.original_output.events[0]={event_id:a.original_output.events[0].event_id,outcome:'KEEP'},
    a=>a.original_output.request_id='foreign']){
    const args=input();change(args);assert.throws(()=>deriveAccountModeOutput(args));
  }
});
test('saved QTS ordinary-event output has a distinct exact mode derivation, not retroactive compliance',{
  skip:!require('node:fs').existsSync(require('node:path').resolve(__dirname,'../.extract-runs/qts-account-summary-mode-derivation-20261019/receipt.json'))
},()=>{
  const path=require('node:path'),old=path.resolve(__dirname,'../.extract-runs/qts-card-summary-scopes-20261019/scope-00'),next=path.resolve(__dirname,'../.extract-runs/qts-account-summary-mode-derivation-20261019');
  const result=deriveAccountModeOutput({original_request:require(old+'/request.json'),original_scope:require(old+'/model-input.json').scope,
    original_output:require(old+'/generation.decoded.json').output,original_failure:require(old+'/generation.failure.json'),
    request:require(next+'/request.json'),scope:require(next+'/scope.json')});
  assert.deepEqual(result.output,require(next+'/derived-output.json'));
  assert.equal(result.receipt.derivation_id,require(next+'/receipt.json').derivation_id);
  assert.equal(result.receipt.original_request_complied,false);
});
