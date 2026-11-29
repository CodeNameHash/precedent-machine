'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const {assemble}=require('./assemble-draft-correction-grouping.cjs');
const {createCombinedEventAccount}=require('../../lib/server/combined-event-account');
const {contentId}=require('../../lib/storylines/phase0-analysis');
const {saveExclusive}=require('./run-metsera-output-pilot.cjs');
async function combine({directories,destination,save=true}){
 assert(Array.isArray(directories)&&directories.length>0);if(save)assert(!fs.existsSync(destination));
 const hashes=Object.fromEntries(directories.flatMap(directory=>['reviewed-preparation.json','source-review.json','assembly-source-review.json']
  .map(name=>{const file=path.join(directory,name);return [file,crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex')];})));
 const checked=[];
 for(const directory of directories){const value=await assemble(directory,{save:false});
  assert.deepEqual(value.preparation,JSON.parse(fs.readFileSync(path.join(directory,'reviewed-preparation.json'))));checked.push(value);}
 const first=checked[0],facts=first.input.packet_input.fact_account,source=first.input.packet_input.source_account;
 for(const row of checked){assert.deepEqual(row.input.packet_input.fact_account,facts);assert.deepEqual(row.input.packet_input.source_account,source);}
 const drafts=checked.map(row=>row.preparation.event_draft),event_draft={fact_account_id:facts.account_id,events:drafts.flatMap(row=>row.events)};
 const membership_links=checked.flatMap(row=>row.preparation.membership_links),assessments=checked.flatMap(row=>row.preparation.assessments);
 const anchorSets=checked.map(row=>row.preparation.meeting_anchors).filter(Boolean);let meeting_anchors=null;
 if(anchorSets.length){meeting_anchors=structuredClone(anchorSets[0]);meeting_anchors.anchors=anchorSets.flatMap(row=>row.anchors);
  for(const row of anchorSets)assert.deepEqual({...row,anchors:[]},{...meeting_anchors,anchors:[]});}
 const event_account=createCombinedEventAccount({fact_account:facts,source_account:source,event_draft,membership_links,assessments,meeting_anchors,
  draft_correction_input:first.context});
 const originals=checked.flatMap(row=>row.preparation.event_account.events);
 assert.equal(event_account.events.length,originals.length);
 for(const event of originals)assert.deepEqual(event_account.events.find(row=>row.event_id===event.event_id),event);
 const body={schema:'combined-reviewed-grouping-collection/1',fact_account_id:facts.account_id,
  source_preparation_ids:checked.map(row=>row.preparation.preparation_id),event_account,event_draft,membership_links,assessments,meeting_anchors,
  unassigned_record_ids:[...new Set(checked.flatMap(row=>row.preparation.unassigned_record_ids))],
  withheld_context_edges:checked.flatMap(row=>row.preparation.withheld_context_edges),
  proposed_reference_resolutions:checked.flatMap(row=>row.preparation.proposed_reference_resolutions),
  original_event_objects_unchanged:true,input_hashes:hashes,provider_calls:0,human_review:'NOT_REVIEWED',fact_acceptance:false};
 for(const [file,hash]of Object.entries(hashes))assert.equal(crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex'),hash);
 const result={...body,preparation_id:contentId('combined-reviewed-grouping-collection',body)};if(!save)return result;saveExclusive(destination,result);
 return {preparation_id:result.preparation_id,events:event_account.events.length,provider_calls:0};
}
module.exports={combine};
if(require.main===module)combine({destination:path.resolve(process.argv[2]),directories:process.argv.slice(3).map(value=>path.resolve(value))})
 .then(value=>console.log(JSON.stringify(value))).catch(error=>{console.error(error.stack);process.exitCode=1;});
