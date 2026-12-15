'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {contentId}=require('../../lib/storylines/phase0-analysis');
const {verifyFreeze}=require('./run-metsera-grouping-packet.cjs');
const {recordedOutput}=require('./prepare-reviewed-grouping-reading.cjs');
const {validateCombinedGroupingPacket,assembleReviewedCombinedGroupingPacket}=require('../../lib/server/combined-event-grouping-packet');
const {saveExclusive}=require('./run-metsera-output-pilot.cjs');
function assemble({directory,review}) {
  const verified=verifyFreeze(directory,{require_current_code:false});
  const output=recordedOutput(directory,verified),validation=validateCombinedGroupingPacket(output,verified.request);
  assert.equal(review.request_id,verified.request.request_id);
  assert.equal(review.validation_id,validation.validation_id);
  assert.equal(review.decisions.length,validation.decision_bindings.length);
  assert.equal(review.context_edges.length,validation.context_edge_bindings.length);
  const body={schema:'combined-event-grouping-packet-source-review/3',validation_id:validation.validation_id,
    request_id:verified.request.request_id,reviewer_kind:'AGENT_SOURCE_REVIEW',provider_run_id:null,
    decisions:review.decisions.map(row=>{
      const binding=validation.decision_bindings.find(d=>d.decision_id===row.decision_id);
      assert(binding,'Unknown review decision');
      return {...row,evidence:output.decisions.find(d=>d.record_id===binding.record_id).evidence};
    }),context_edges:review.context_edges,human_review:'NOT_REVIEWED',fact_acceptance:false};
  const source_review={...body,review_id:contentId('combined-event-grouping-packet-source-review',body)};
  const preparation=assembleReviewedCombinedGroupingPacket({validation,request:verified.request,
    packet_input:verified.packet_input,source_review});
  return {source_review,preparation};
}
module.exports={assemble};
if(require.main===module) {
  const [dir,reviewFile,save]=process.argv.slice(2),directory=path.resolve(dir);
  assert(save===undefined||save==='--save');
  assert(directory.startsWith(path.resolve('.extract-runs')+path.sep));
  const result=assemble({directory,review:JSON.parse(fs.readFileSync(reviewFile))});
  if(save){
    for(const name of ['source-review.json','reviewed-preparation.json'])assert(!fs.existsSync(path.join(directory,name)));
    saveExclusive(path.join(directory,'source-review.json'),result.source_review);
    saveExclusive(path.join(directory,'reviewed-preparation.json'),result.preparation);
  }
  console.log(JSON.stringify({events:result.preparation.event_account.events.length,
    preparation_id:result.preparation.preparation_id,provider_calls:0,fact_acceptance:false}));
}
