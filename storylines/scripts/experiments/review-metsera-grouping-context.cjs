'use strict';
const fs=require('node:fs');
const path=require('node:path');
const {createHash}=require('node:crypto');
const {contentId}=require('../../lib/storylines/phase0-analysis');
const {saveExclusive}=require('./run-metsera-output-pilot.cjs');
const {DIRECTORY,loadOwnership}=require('./run-metsera-grouping-context.cjs');
const {validateCombinedGroupingContext,assembleReviewedCombinedContext}=require('../../lib/server/combined-event-grouping-generation');
const {decodeCombinedModelReferences}=require('../../lib/server/combined-model-reference-codec');
const {parseCodexJsonLines}=require('../../lib/storylines/codex-cli-model-provider');
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
function reviewRecordedContext() {
  const read=name=>JSON.parse(fs.readFileSync(path.join(DIRECTORY,name)));
  const frozen=read('frozen.json'),request=read('request.json'),model_request=read('model-request.json'),reference_binding=read('reference-binding.json');
  const result=read('result.json'),validation=read('validation.json'),transport=read('transport.json'),audit=read('independent-source-audit.json');
  const final=fs.readFileSync(path.join(DIRECTORY,'final.txt'),'utf8');
  if(hash(final)!==result.final_sha256||hash(fs.readFileSync(path.join(DIRECTORY,'request.json')))!==frozen.request_sha256
    ||hash(fs.readFileSync(path.join(DIRECTORY,'model-request.json')))!==frozen.model_request_sha256
    ||hash(fs.readFileSync(path.join(DIRECTORY,'reference-binding.json')))!==frozen.reference_binding_sha256||transport.exitCode!==0)throw Error('CONTEXT_ACTUAL_CALL_CHANGED');
  const parsed=parseCodexJsonLines(transport.stdout,{nativeFinalState:'PRESENT',nativeFinalResponse:final,nativeFinalRequired:true});
  const output=decodeCombinedModelReferences(parsed.output,{request,model_request,reference_binding});
  if(JSON.stringify(validateCombinedGroupingContext(output,request))!==JSON.stringify(validation)||result.validation_id!==validation.validation_id
    ||audit.validation_id!==validation.validation_id||audit.request_id!==request.request_id||audit.human_review!=='NOT_REVIEWED'||audit.fact_acceptance!==false
    ||audit.edges.length!==validation.edge_bindings.length)throw Error('CONTEXT_AUDIT_BINDING_INVALID');
  const body={schema:'combined-event-context-source-review/2',validation_id:validation.validation_id,reviewer_kind:'AGENT_SOURCE_REVIEW',provider_run_id:null,
    edges:validation.edge_bindings.map(binding=>{
      const rows=audit.edges.filter(e=>e.event_anchor_record_id===binding.event_anchor_record_id&&e.context_record_id===binding.context_record_id);
      if(rows.length!==1)throw Error('CONTEXT_AUDIT_EDGE_INVALID');return {edge_id:binding.edge_id,state:rows[0].state,rationale:rows[0].rationale};
    }),human_review:'NOT_REVIEWED',fact_acceptance:false};
  const review={...body,review_id:contentId('combined-event-context-source-review',body)};
  const loaded=loadOwnership(),prepared=assembleReviewedCombinedContext({validation,request,grouping_preparation:loaded.prepared,
    fact_account:loaded.input.fact_account,source_account:loaded.input.source_account,source_review:review});
  saveExclusive(path.join(DIRECTORY,'source-review.json'),review);
  saveExclusive(path.join(DIRECTORY,'reviewed-preparation.json'),prepared);
  saveExclusive(path.join(DIRECTORY,'source-review-provenance.json'),{source_review_id:review.review_id,audit_sha256:hash(fs.readFileSync(path.join(DIRECTORY,'independent-source-audit.json'))),
    final_sha256:result.final_sha256,original_request_sha256:frozen.request_sha256,review_module_sha256:hash(fs.readFileSync(require.resolve('../../lib/server/combined-event-grouping-generation'))),
    provider_calls_for_review:0,overall:audit.overall,human_review:'NOT_REVIEWED',fact_acceptance:false});
  return {state:audit.overall,event_account_id:prepared.event_account.event_account_id,source_review_id:review.review_id,
    events:prepared.event_account.events.length,owned_records:prepared.event_account.events.reduce((n,e)=>n+e.members.length,0),
    context_links:prepared.event_account.events.reduce((n,e)=>n+e.context.length,0),withheld_context_links:prepared.withheld_context_links.length};
}
module.exports={reviewRecordedContext};
if(require.main===module)console.log(JSON.stringify(reviewRecordedContext()));
