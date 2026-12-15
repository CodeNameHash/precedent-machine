'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {contentId}=require('../lib/storylines/phase0-analysis');
const {prepareCheckedSupplements}=require('../lib/server/checked-search-supplements');
const saved=require('../server-data/metsera-checked-search-supplements.json');
const index=require('../.extract-runs/combined-product-metsera-20260913/combined-search-versions/ad83d5678e45b3e4ad693ef863695bdfa9b46db8c9470b71754d94918fdbf396/search-index.json');
function prepare(review=saved,current=index){return prepareCheckedSupplements({review,index:current,question:saved.question,outputId:saved.original_output_id,link:event_id=>({event_id,href:'/event/'+event_id})});}
function seal(review){delete review.review_id;review.review_id=contentId('checked-search-supplements',review);return review;}
test('context source links identify the actual owner, or explicitly identify unowned context',()=>{
  const review=structuredClone(saved),entry=review.entries[0];
  const record=index.records.find(row=>row.record_ref.record_id==='candidate:8d9456a721b82bf6fbaa268eb8c24e7240f0b0292cdaff71a89d65dc5c8eae3c');
  const span=record.source[0],passage=index.background_passages.find(row=>row.source_unit_id===span.source_unit_id);
  entry.references.push({record_ref:record.record_ref,evidence_span_ids:[span.evidence_span_id]});
  entry.source_units.push({source_index:passage.source_index,source_unit_id:passage.source_unit_id,text_sha256:passage.text_sha256});
  seal(review);
  assert.deepEqual(prepare(review)[0].claim.owning_events.map(row=>row.event_id),[entry.event_id,record.owner_event_id]);
  const unowned=structuredClone(index),selected=unowned.records.find(row=>row.record_ref.record_id===record.record_ref.record_id);
  selected.owner_event_id=null;
  const result=prepare(review,unowned)[0].claim;
  assert.deepEqual(result.owning_events.map(row=>row.event_id),[entry.event_id]);
  assert.deepEqual(result.context_events.map(row=>row.event_id),[entry.event_id]);
  const missingOwner=structuredClone(index);
  missingOwner.events.find(row=>row.event_id===record.owner_event_id).members=[];
  assert.throws(()=>prepare(review,missingOwner),/SUPPLEMENT_INVALID/);
});
test('separate source-reviewed assessment preserves exact full passages, evidence and source identity',()=>{
  const before=JSON.stringify(index),result=prepare();assert.equal(result.length,1);
  assert.deepEqual(result[0].source_passages,index.background_passages.filter(row=>[89,90].includes(row.source_index)));
  assert.equal(result[0].claim.evidence.length,2);assert.equal(result[0].origin,'AGENT_SOURCE_REVIEW');assert.equal(JSON.stringify(index),before);
});
test('stale review, altered text, references, ownership, holds and source are refused',()=>{
  const changedText=structuredClone(saved);changedText.entries[0].text='Different';assert.throws(()=>prepare(changedText),/SUPPLEMENT_INVALID/);
  for(const mutate of [
    r=>{r.current_index_id='old';},r=>{r.original_output_id='other';},r=>{r.question='other';},
    r=>{r.entries[0].references[0].record_ref.selected_revision_id='old';},
    r=>{r.entries[0].references[0].evidence_span_ids=['not selected'];},
    r=>{r.entries[0].source_units[0].text_sha256='old';},r=>{r.entries[0].event_id='other';},
    r=>{r.entries[0].source_units.pop();},r=>{r.review.human_review=true;}
  ]){const copy=structuredClone(saved);mutate(copy);assert.throws(()=>prepare(seal(copy)),/SUPPLEMENT_INVALID/);}
  for(const mutate of [
    (r,c)=>{r.owner_event_id='other';},r=>{r.held_fields=[{field:'decision_action'}];},
    r=>{r.source[0].quotation='Different';},(r,c)=>{c.background_passages.find(row=>row.source_index===89).text='Different';}
  ]){const copy=structuredClone(index),r=copy.records.find(row=>row.record_ref.record_id===saved.entries[0].references[0].record_ref.record_id);mutate(r,copy);assert.throws(()=>prepare(saved,copy),/SUPPLEMENT_INVALID/);}
});
