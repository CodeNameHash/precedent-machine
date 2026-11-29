'use strict';
const fs=require('node:fs');
const path=require('node:path');
const {createHash}=require('node:crypto');
const {contentId}=require('../../lib/storylines/phase0-analysis');
const {saveExclusive}=require('./run-metsera-output-pilot.cjs');
const {DIRECTORY}=require('./run-metsera-event-grouping.cjs');
const {validateCombinedGrouping,assembleReviewedCombinedGrouping}=require('../../lib/server/combined-event-grouping-generation');
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
function reviewRecordedGrouping() {
  const read=name=>JSON.parse(fs.readFileSync(path.join(DIRECTORY,name)));
  const frozen=read('frozen.json'),request=read('request.json'),output=read('decoded-output.json'),validation=read('validation.json'),audit=read('independent-source-audit.json');
  const result=read('result.json');
  if(hash(fs.readFileSync(path.join(DIRECTORY,'request.json')))!==frozen.request_sha256
    ||hash(fs.readFileSync(path.join(DIRECTORY,'final.txt')))!==result.final_sha256
    ||JSON.stringify(validateCombinedGrouping(output,request))!==JSON.stringify(validation)
    ||audit.request_id!==request.request_id||audit.validation_id!==validation.validation_id
    ||audit.decisions.length!==validation.decision_bindings.length||new Set(audit.decisions.map(d=>d.record_id)).size!==audit.decisions.length
    ||audit.human_review!=='NOT_REVIEWED'||audit.fact_acceptance!==false)throw Error('RECORDED_GROUPING_REVIEW_BINDING_INVALID');
  const body={schema:'combined-event-grouping-source-review/1',validation_id:validation.validation_id,request_id:request.request_id,
    reviewer_kind:'AGENT_SOURCE_REVIEW',provider_run_id:null,
    decisions:validation.decision_bindings.map(binding=>{
      const decision=output.decisions.find(d=>d.record_id===binding.record_id),assessed=audit.decisions.find(d=>d.record_id===binding.record_id);
      if(!assessed)throw Error('AUDIT_DECISION_MISSING');
      return {decision_id:binding.decision_id,state:assessed.state,rationale:assessed.rationale,evidence:decision.evidence,
        context_links:decision.context_anchor_record_ids.map(id=>({anchor_record_id:id,state:'UNRESOLVED',rationale:audit.context_policy}))};
    }),human_review:'NOT_REVIEWED',fact_acceptance:false};
  const source_review={...body,review_id:contentId('combined-event-grouping-source-review',body)};
  const bytes=fs.readFileSync(frozen.basis_file);if(hash(bytes)!==frozen.basis_sha256)throw Error('GROUPING_BASIS_CHANGED');
  const basis=JSON.parse(bytes),prepared=assembleReviewedCombinedGrouping({validation,request,fact_account:basis.fact_account,source_account:basis.source_account,source_review});
  saveExclusive(path.join(DIRECTORY,'source-review.json'),source_review);
  saveExclusive(path.join(DIRECTORY,'reviewed-preparation.json'),prepared);
  saveExclusive(path.join(DIRECTORY,'source-review-provenance.json'),{source_review_id:source_review.review_id,
    audit_sha256:hash(fs.readFileSync(path.join(DIRECTORY,'independent-source-audit.json'))),final_sha256:result.final_sha256,
    original_request_sha256:frozen.request_sha256,review_module_sha256:hash(fs.readFileSync(require.resolve('../../lib/server/combined-event-grouping-generation'))),
    provider_calls_for_review:0,overall:audit.overall,human_review:'NOT_REVIEWED',fact_acceptance:false});
  return {state:audit.overall,events:prepared.event_account.events.length,owned_records:prepared.event_account.events.reduce((n,e)=>n+e.members.length,0),
    withheld_context_links:prepared.withheld_context_links.length,source_review_id:source_review.review_id,event_account_id:prepared.event_account.event_account_id};
}
module.exports={reviewRecordedGrouping};
if(require.main===module)console.log(JSON.stringify(reviewRecordedGrouping()));
