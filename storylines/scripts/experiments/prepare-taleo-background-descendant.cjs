'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const root=path.resolve(__dirname,'../..');
async function prepare(){
 const input='.extract-runs/taleo-reviewed-preview-20261019',review='.extract-runs/taleo-background-display-review-20261019',output='.extract-runs/taleo-background-descendant-preview-20261019';
 assert(!fs.existsSync(path.join(root,review)));assert(!fs.existsSync(path.join(root,output)));
 const read=file=>JSON.parse(fs.readFileSync(path.join(root,file))),hash=file=>crypto.createHash('sha256').update(fs.readFileSync(path.join(root,file))).digest('hex');
 const pins=Object.fromEntries(['basis.json','reading.json','source-units.json'].map(name=>[`${input}/${name}`,hash(`${input}/${name}`)]));
 const basis=read(`${input}/basis.json`),reading=read(`${input}/reading.json`),source=read(`${input}/source-units.json`)[0];
 const ids=['candidate:789811aa5cfbef919f8439a3c919c6951f55a2db7cbcc06156f295ef5c53c4d6','candidate:7bef33fb8d566ce487a565a60bfbe2b5ce002c70fb85446d220bb37d81f8c859','candidate:c2b72bc560cbb626abc04803d037bee18df44e8c9c0e0ce6d3a0ee4261a8cbcb'];
 const expectedPeriods=['Over the past several years','from time to time','from time to time'];
 const preferences=ids.map((id,index)=>{
  const fact=basis.fact_account.records.find(row=>row.record_ref.record_id===id),event=basis.event_account.events.find(row=>row.anchor.record_ref.record_id===id);
  assert.equal(fact.record_ref.concept_id,'process.aggregate_activity');assert.equal(fact.record.value.period,expectedPeriods[index]);
  assert.equal(fact.record.value.reported_count,null);assert.deepEqual(reading.draft.events[index].source_units,[0]);
  assert.equal(reading.draft.events[index].id,event.event_id);assert(source.text.toLowerCase().includes(expectedPeriods[index].toLowerCase()));
  return {anchor:event.anchor.record_ref,member_record_refs:event.members.map(row=>row.record_ref),timeline_visibility:'DETAIL_ONLY',
   reason:'Source 0 describes recurring strategic background, not a separately dated occurrence. Preserve original facts, claims, sources and process view.'};
 });
 fs.mkdirSync(path.join(root,review),{mode:0o700});
 const save=(file,value)=>fs.writeFileSync(path.join(root,review,file),JSON.stringify(value,null,2),{flag:'wx',mode:0o600});
 save('preferences.json',preferences);save('source-review.json',{schema:'taleo-recurring-background-source-review/1',parent_revision:reading.revision,
  source,record_ids:ids,source_review:'AGENT_SOURCE_REVIEW',human_review:'NOT_REVIEWED',fact_acceptance:false,input_hashes:pins,
  qualification:'Only three undated recurring source-0 aggregates. The finite two chief executive calls and all other aggregates stay unchanged.'});
 const result=await require('./prepare-existing-deal-preview.cjs').prepare({input_directory:input,source_directory:'.extract-runs/taleo-selected-audit-source-package-20261019',
  output_directory:output,preferences_file:`${review}/preferences.json`,deal_name:'Taleo',registration_key:'taleo-reviewed-background-descendant-20261019',retain_reviewed_views:true});
 const next=read(`${output}/basis.json`),nextReading=read(`${output}/reading.json`);
 assert.deepEqual(next.fact_account,basis.fact_account);assert.deepEqual(next.event_account,basis.event_account);
 assert.deepEqual(nextReading.viewSelections,{...reading.viewSelections,draft_revision:nextReading.revision});
 assert.equal(nextReading.draft.events.length,61);
 assert.deepEqual(nextReading.draft.events.filter(event=>event.timeline_visibility!=='DETAIL_ONLY'),reading.draft.events.slice(3));
 for(let index=0;index<3;index++)assert.deepEqual(nextReading.draft.events[index],{...reading.draft.events[index],timeline_visibility:'DETAIL_ONLY'});
 const finite=basis.event_account.events.find(event=>event.anchor.record_ref.record_id==='candidate:f2f77d72ce027e42391d201719075a195d2dd4ecd7d277dbc982f68c7fd0d624');
 assert(nextReading.draft.events.some(event=>event.id===finite.event_id));
 for(const [file,digest]of Object.entries(pins))assert.equal(hash(file),digest);
 save('verification.json',{...result,unchanged_facts:true,unchanged_event_membership:true,unchanged_views:true,finite_two_calls_retained:true,original_preview_unchanged:true});
 return result;
}
module.exports={prepare};
if(require.main===module)prepare().then(value=>console.log(JSON.stringify(value))).catch(error=>{console.error(error.stack);process.exitCode=1;});
