'use strict';
const assert=require('node:assert/strict');
const {contentId}=require('../storylines/phase0-analysis');
const {validateAggregateProcessValue}=require('../storylines/phase2-aggregate-process-profile');
const {verifiedDraftCorrectionApplication}=require('./draft-correction-selection');
function selectStandaloneActivities({fact_account,event_account,source_index,record_ids,draft_correction_input}){
 assert(Array.isArray(record_ids)&&record_ids.length>0&&record_ids.length<=100&&new Set(record_ids).size===record_ids.length,'STANDALONE_ACTIVITY_SELECTION_INVALID');
 const applied=verifiedDraftCorrectionApplication(fact_account,draft_correction_input);
 const {source_index_id,...indexBody}=source_index;assert.equal(contentId('combined-lawyer-reading-source-index',indexBody),source_index_id);assert.equal(source_index.fact_account_id,fact_account.account_id);assert.equal(event_account.fact_account_id,fact_account.account_id);
 return record_ids.map(id=>{
  const records=fact_account.records.filter(r=>r.record_ref.record_id===id);assert.equal(records.length,1);const record=records[0];assert.equal(record.record_ref.concept_id,'process.aggregate_activity');assert.equal(record.checks.structural.state,'PASS');assert(!['UNRESOLVED','CONFLICTING'].includes(record.checks.model.state));assert.equal(record.checks.human.state,'NOT_REVIEWED');
  const selections=applied.selections.filter(s=>s.selection_id===record.draft_correction_lineage?.selection_id);assert.equal(selections.length,1);const selection=selections[0];
  if(selection.correction.version==='source-quoted-aggregate-original-base-correction/1'){
   const correction=selection.correction;assert.equal(correction.original_revision_selection,true);assert.equal(correction.source_review.version,'source-quoted-aggregate-original-base-review/1');assert.equal(correction.original_held_record.record_ref.selected_revision_id,correction.prior_revision_id);assert.equal(correction.original_held_record.record_ref.record_id,correction.candidate_id);assert.equal(correction.reference_treatment,'ORIGINAL_LINEAGE_ONLY_NO_ALIAS');assert.equal(correction.timeline_event,false);assert(Array.isArray(correction.retained_later_revision_ids));assert(!correction.retained_later_revision_ids.includes(correction.prior_revision_id));
  }else assert.equal(selection.correction.version,'source-quoted-aggregate-correction/1');
  assert.equal(selection.source_review.state,'SOURCE_REVIEWED_NOT_ACCEPTED');
  assert(!event_account.events.some(event=>[event.anchor,...event.members,...event.context].some(r=>r.record_ref.record_id===id)),'STANDALONE_ACTIVITY_HAS_EVENT_OWNER');
  const value=validateAggregateProcessValue('process.aggregate_activity',record.record.value);assert.deepEqual(value,selection.correction.proposed_value);
  const sources=record.selected_evidence_span_ids.map(evidenceId=>{const proof=fact_account.evidence_catalog.find(e=>e.evidence_span_id===evidenceId);assert(proof);const matches=source_index.evidence.filter(e=>e.evidence_span_id===evidenceId);assert.equal(matches.length,1);assert.equal(matches[0].source_unit_id,proof.source_unit_id);assert(source_index.source_units.some(u=>u.index===matches[0].index&&u.source_unit_id===proof.source_unit_id));assert(Number.isSafeInteger(matches[0].index)&&matches[0].index>=0);return matches[0].index;});
  assert(sources.length);return {record_id:id,text:value.activity_description,period:value.period,known_participants:structuredClone(value.known_participants),conditions:structuredClone(value.conditions),reported_count:value.reported_count,count_qualifier:value.count_qualifier,source_units:[...new Set(sources)]};
 });
}
module.exports={selectStandaloneActivities};
