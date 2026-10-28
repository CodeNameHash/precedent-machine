'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const {prepareDraftCorrectionSource}=require('./prepare-draft-correction-source.cjs');
const {createDraftCorrectionContext}=require('../../lib/server/draft-correction-selection');
const {contentId}=require('../../lib/storylines/phase0-analysis');
const packet=require('../../lib/server/combined-event-grouping-packet');
const {saveExclusive}=require('./run-metsera-output-pilot.cjs');
async function assemble(directory,{save=true}={}){
 const read=name=>JSON.parse(fs.readFileSync(path.join(directory,name))),sha=name=>crypto.createHash('sha256').update(fs.readFileSync(path.join(directory,name))).digest('hex');
 const input=read('input.json'),request=read('request.json'),review=read('source-review.json'),{review_id,...reviewBody}=review;
 assert(['FORMAT_CONVERSION','NATIVE_VALIDATED'].includes(review.selection));
 assert.equal(review.result_file,review.selection==='FORMAT_CONVERSION'?'converted-result.json':'result.json');
 const frozen=read('frozen.json');
 const files=['input.json','request.json','source-review.json','decoded-output.json',review.result_file,
  ...(review.selection==='FORMAT_CONVERSION'?['converted-output.json','format-conversion.json','response.json','model-request.json','reference-binding.json']:[])];
 const hashes=Object.fromEntries(files.map(name=>[path.join(directory,name),sha(name)]));
 const verify=()=>{for(const [file,hash]of Object.entries({...frozen.original_files,...hashes}))assert.equal(crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex'),hash);};verify();
 assert.equal(review_id,contentId('draft-grouping-source-review',reviewBody));assert.equal(review.state,'SOURCE_REVIEWED_NOT_ACCEPTED');
 assert.equal(review.request_id,request.request_id);assert.equal(sha('decoded-output.json'),review.decoded_output_sha256);
 assert.equal(sha(review.result_file),review.result_sha256);
 const outputName=review.selection==='FORMAT_CONVERSION'?'converted-output.json':'decoded-output.json';
 assert.equal(sha(outputName),review.selected_output_sha256);
 const source=await prepareDraftCorrectionSource({product_directory:input.selection_config.product_directory,
  selected_audit:input.selection_config.selected_audit,selections:input.selections,source_review_ids:input.source_review_ids});
 const context=createDraftCorrectionContext({base_input:source.base_input,selections:input.selections,source_review_ids:input.source_review_ids});
 const output=read(outputName),validation=packet.validateCombinedGroupingPacket(output,request);assert.equal(validation.validation_id,review.validation_id);
 if(review.selection==='FORMAT_CONVERSION'){
  const conversion=read('format-conversion.json');
  const held=require('../../lib/server/combined-grouping-held-comparator-conversion');
  assert(['combined-grouping-packet-format-conversion/1',held.SCHEMA,'combined-grouping-sibling-evidence-conversion/1'].includes(conversion.schema));
  const convert=conversion.schema==='combined-grouping-sibling-evidence-conversion/1'?
   require('../../lib/server/combined-grouping-sibling-evidence-conversion').convertSiblingEvidence:
   conversion.schema===held.SCHEMA?held.convertHeldComparatorOutput:packet.convertRecordedGroupingPacket;
  const converted=convert(read('response.json').output,{request,model_request:read('model-request.json'),reference_binding:read('reference-binding.json')});
  assert.deepEqual(converted.output,output);assert.equal(sha('format-conversion.json'),review.conversion_sha256);assert.deepEqual(converted.receipt,read('format-conversion.json'));
 }
 const sourceReviewBody={schema:'combined-event-grouping-packet-source-review/3',validation_id:validation.validation_id,request_id:request.request_id,
  reviewer_kind:'AGENT_SOURCE_REVIEW',provider_run_id:null,
  decisions:review.decisions.map(row=>({decision_id:row.decision_id,state:row.state,rationale:row.rationale,
   evidence:output.decisions.find(d=>d.record_id===validation.decision_bindings.find(b=>b.decision_id===row.decision_id).record_id).evidence})),
  context_edges:review.context_edges,human_review:'NOT_REVIEWED',fact_acceptance:false};
 const source_review={...sourceReviewBody,review_id:contentId('combined-event-grouping-packet-source-review',sourceReviewBody)};
 const preparation=packet.assembleReviewedCombinedGroupingPacket({validation,request,
  packet_input:{...input.packet_input,draft_correction_input:context},source_review});
 verify();
 if(save){saveExclusive(path.join(directory,'assembly-source-review.json'),source_review);saveExclusive(path.join(directory,'reviewed-preparation.json'),preparation);verify();}
 return {preparation_id:preparation.preparation_id,events:preparation.event_account.events.length,provider_calls:0,
  ...(save?{}:{preparation,source_review,input,context})};
}
module.exports={assemble};
if(require.main===module)assemble(path.resolve(process.argv[2])).then(value=>console.log(JSON.stringify(value))).catch(error=>{console.error(error.stack);process.exitCode=1;});
