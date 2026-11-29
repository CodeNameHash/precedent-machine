'use strict';
const fs=require('node:fs'),assert=require('node:assert/strict'),path=require('node:path'),crypto=require('node:crypto');
const {buildCombinedReadingSummaryRepairRequest,applyCombinedReadingSummaryRepair,OUTPUT_SCHEMA}=require('../../lib/server/combined-reading-summary-repair');
const {contentId}=require('../../lib/storylines/phase0-analysis');
function prepare(config){
  assert(!fs.existsSync(config.destination));
  const hash=f=>crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');
  const pins=Object.fromEntries([config.request_file,config.result_file].map(f=>[f,hash(f)]));
  const generation=JSON.parse(fs.readFileSync(config.request_file)),result=JSON.parse(fs.readFileSync(config.result_file));
  const request=buildCombinedReadingSummaryRepairRequest({generation_request:generation,draft:result.output,event_ids:[config.event_id],issue_categories:[{event_id:config.event_id,category:config.rationale,source_indices:config.source_indices}]});
  const event=result.output.proposed_claims.find(e=>e.event_id===config.event_id);assert(event);
  const summary=structuredClone(event.summary),old=summary[config.summary_index];assert(old);
  assert.deepEqual(old,config.original_row);
  summary[config.summary_index]={...old,text:config.text,detail_section:config.detail_section,card_role:config.card_role};
  const output={schema:OUTPUT_SCHEMA,request_id:request.request_id,summaries:[{event_id:config.event_id,summary}]};
  const applied=applyCombinedReadingSummaryRepair(output,request);
  const review={schema:'agent-summary-presentation-review/1',request_id:request.request_id,original_request_id:generation.request_id,input_hashes:pins,
    original_row:old,replacement_row:summary[config.summary_index],rationale:config.rationale,source_indices:config.source_indices,
    source_semantics:'AGENT_SOURCE_REVIEWED',human_review:'NOT_REVIEWED',provider_calls:0,fact_acceptance:false};
  const receipt={...review,review_id:contentId('agent-summary-presentation-review',review)};
  for(const [f,h]of Object.entries(pins))assert.equal(hash(f),h);
  fs.mkdirSync(config.destination,{mode:0o700});const save=require('./run-metsera-output-pilot.cjs').saveExclusive;
  for(const [name,value]of Object.entries({config,request,output,successor:applied.successor,lineage:applied.lineage,review:receipt}))save(path.join(config.destination,name+'.json'),value);
  return {destination:config.destination,review_id:receipt.review_id};
}
module.exports={prepare};
if(require.main===module)console.log(JSON.stringify(prepare(JSON.parse(fs.readFileSync(process.argv[2])))));
