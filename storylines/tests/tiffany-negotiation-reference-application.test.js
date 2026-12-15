'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const beforeFile=path.join(__dirname,'../.extract-runs/tiffany-oct28-detail-selected-20261019/source/application.json');
const afterFile=path.join(__dirname,'../.extract-runs/tiffany-negotiation-reference-selected-20261019-v2/source/application.json');
test('actual Tiffany reference correction preserves 405 other complete records and all decision conditions',
 {skip:!fs.existsSync(beforeFile)||!fs.existsSync(afterFile)},()=>{
 const a=JSON.parse(fs.readFileSync(beforeFile)),b=JSON.parse(fs.readFileSync(afterFile));assert.equal(a.fact_account.records.length,409);assert.equal(b.fact_account.records.length,409);
 assert.deepEqual(b.selections.slice(0,a.selections.length),a.selections);
 const newSelections=b.selections.slice(a.selections.length);assert.equal(newSelections.length,4);
 const replaced=new Set(newSelections.map(s=>s.records[0].original_record_ref.record_id));let unchanged=0;
 for(const row of a.fact_account.records){
  if(replaced.has(row.record_ref.record_id))continue;
  const next=structuredClone(b.fact_account.records.find(r=>r.record_ref.record_id===row.record_ref.record_id));assert(next);
  next.history_reference.source_account_id=row.history_reference.source_account_id;assert.deepEqual(next,row);unchanged++;
 }
 assert.equal(unchanged,405);assert.deepEqual(b.fact_account.held_records,a.fact_account.held_records);
 for(const selection of newSelections){
  const record=selection.records[0],old=a.fact_account.records.find(r=>r.record_ref.record_id===record.original_record_ref.record_id);
  assert.deepEqual(record.original_value,old.record.value);
  if(record.concept_id==='governance.decision'){
   const {related_event_references:oldRefs,...oldValue}=old.record.value,{related_event_references:newRefs,...newValue}=record.value;
   assert.deepEqual(newValue,oldValue);assert(newRefs.some(r=>r.kind==='CANDIDATE'&&r.candidate_id.startsWith('draft-correction-record:')));
  }
  if(record.original_record_ref.record_id.includes('e42d719')){assert.equal(record.value.position_owner,null);assert.match(record.value.disclosed_position,/fourth-quarter dividend/);assert.equal(record.concept_id,'negotiation.event');}
 }
 const formerBid=b.fact_account.records.find(r=>r.record_ref.record_id.startsWith('candidate:b5c167'));assert.equal(formerBid.checks.model.state,'UNRESOLVED');
 assert.equal(b.fact_account.records.filter(r=>r.record_ref.concept_id==='bid.proposal').length,a.fact_account.records.filter(r=>r.record_ref.concept_id==='bid.proposal').length-1);
});
