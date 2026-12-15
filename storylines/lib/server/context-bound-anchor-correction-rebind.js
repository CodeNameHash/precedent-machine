'use strict';
const assert=require('node:assert/strict');
const {contentId}=require('../storylines/phase0-analysis');
const {createCombinedEventAccount}=require('./combined-event-account');
const {verifiedDraftCorrectionApplication}=require('./draft-correction-selection');
const {assertIsolatedCorrectionScope,assertPreservedPriorSelections}=require('./isolated-anchor-correction-rebind');
const {DRAFT_CORRECTION_MEETING_ANCHORS_SCHEMA}=require('../storylines/ordinary-reading-display-groups');
function contextBoundDraft({preparation,replacements,selections}){
  assert.equal(replacements.length,1,'CONTEXT_CORRECTION_ONE_ANCHOR_REQUIRED');
  const replacement=replacements[0],lineage=replacement.draft_correction_lineage,old=lineage.original_record_ref;
  const scope=structuredClone(preparation),uses=[];
  for(const event of scope.event_draft.events){
    const rows=event.context.filter(r=>r.record_ref.record_id===old.record_id);
    assert(rows.length<=1,'CONTEXT_CORRECTION_DUPLICATE_CONTEXT');
    if(rows.length){
      assert.deepEqual(rows[0].record_ref,old,'CONTEXT_CORRECTION_STALE_REFERENCE');
      assert(rows[0].evidence_span_ids.length>0&&rows[0].evidence_span_ids.every(id=>lineage.original_selected_evidence_span_ids.includes(id)),'CONTEXT_CORRECTION_FOREIGN_EVIDENCE');
      assert.equal(event.claims.length,0,'CONTEXT_CORRECTION_EXISTING_CLAIMS');
      uses.push(event.anchor.record_ref.occurrence_id);
      event.context=event.context.filter(r=>r.record_ref.record_id!==old.record_id);
    }
  }
  assert(uses.length>0,'CONTEXT_CORRECTION_NO_DEPENDENTS');
  // This scope check omits only the separately verified context references. The real event draft retains them below.
  assertIsolatedCorrectionScope({preparation:scope,replacements,selections});
  const draft=structuredClone(preparation.event_draft),changed=[old.occurrence_id,...uses];
  assert.equal(new Set(changed).size,changed.length);
  for(const event of draft.events){
    if(event.anchor.record_ref.record_id===old.record_id)event.anchor={record_ref:structuredClone(replacement.record_ref),evidence_span_ids:[...replacement.selected_evidence_span_ids]};
    event.context=event.context.map(row=>row.record_ref.record_id===old.record_id?{record_ref:structuredClone(replacement.record_ref),evidence_span_ids:[...replacement.selected_evidence_span_ids]}:row);
  }
  return {event_draft:draft,changed_event_ids:changed};
}
function rebindContextBoundAnchorCorrection({original_fact_account:before,original_source_account,original_preparation:prior,
  expected_preparation_id,original_draft_correction_input,fact_account:after,draft_correction_input}){
  const {preparation_id,...body}=prior;assert.equal(preparation_id,expected_preparation_id);assert.equal(preparation_id,contentId('combined-reviewed-grouping-packet-preparation',body));
  const previous=verifiedDraftCorrectionApplication(before,original_draft_correction_input),applied=verifiedDraftCorrectionApplication(after,draft_correction_input);
  assertPreservedPriorSelections(previous,applied);assert.equal(before.records.length,after.records.length);assert.deepEqual(before.held_records,after.held_records);
  for(const key of new Set([...Object.keys(before.source_binding),...Object.keys(after.source_binding)]))if(key!=='draft_correction_selection')assert.deepEqual(before.source_binding[key],after.source_binding[key]);
  const build=(facts,source,draft,anchors,links,assessments,context)=>createCombinedEventAccount({fact_account:facts,source_account:source,event_draft:draft,meeting_anchors:anchors,membership_links:links,assessments,selected_bid_reference_policy:prior.event_account.selected_bid_reference_policy,draft_correction_input:context});
  const original=build(before,original_source_account,prior.event_draft,prior.meeting_anchors,prior.membership_links,prior.assessments,original_draft_correction_input);assert.deepEqual(original,prior.event_account);
  const oldIds=new Set(before.records.map(r=>r.record_ref.record_id));
  const replacements=after.records.filter(r=>!oldIds.has(r.record_ref.record_id));assert.equal(replacements.length,1);
  const replacement=replacements[0],lineage=replacement.draft_correction_lineage;assert(lineage);
  const old=before.records.find(r=>r.record_ref.record_id===lineage.original_record_ref.record_id);assert(old);
  for(const [a,b]of [['original_record_ref','record_ref'],['original_value','record'],['original_selected_evidence_span_ids','selected_evidence_span_ids'],['original_checks','checks']])assert.deepEqual(lineage[a],b==='record'?old.record.value:old[b]);
  for(const row of before.records)if(row!==old){const current=structuredClone(after.records.find(r=>r.record_ref.record_id===row.record_ref.record_id));assert(current);current.history_reference.source_account_id=row.history_reference.source_account_id;assert.deepEqual(current,row);}
  assert.deepEqual(replacement.checks,{structural:{state:'PASS',issues:[]},model:{state:'NOT_CHECKED',assessment_id:null},human:{state:'NOT_REVIEWED',review_reference:null}});
  for(const e of before.evidence_catalog)assert.deepEqual(after.evidence_catalog.find(r=>r.evidence_span_id===e.evidence_span_id),e);
  const {event_draft:draft,changed_event_ids}=contextBoundDraft({preparation:prior,replacements,selections:applied.selections});draft.fact_account_id=after.account_id;
  const anchors=structuredClone(prior.meeting_anchors);if(anchors){anchors.schema=DRAFT_CORRECTION_MEETING_ANCHORS_SCHEMA;anchors.ordinary_chronological_account_id=after.source_account_id;}
  const links=prior.membership_links.map(l=>({...structuredClone(l),fact_account_id:after.account_id}));
  const map=new Map(prior.membership_links.map((l,i)=>[contentId('combined-event-membership-link',l),contentId('combined-event-membership-link',links[i])]));
  const partial=prior.assessments.filter(a=>map.has(a.target_id)).map(a=>({...a,target_id:map.get(a.target_id)}));
  const preliminary=build(after,applied.source_account,draft,anchors,links,partial,draft_correction_input);
  for(const event of original.events){const next=preliminary.events.find(e=>e.event_id===event.event_id);assert(next);
    if(changed_event_ids.includes(event.event_id))assert(!prior.assessments.some(a=>a.target_id===event.membership_id),'CONTEXT_CORRECTION_CHANGED_ASSESSMENT');
    else{for(const key of ['anchor','members','context','claims'])assert.deepEqual(next[key],event[key]);map.set(event.membership_id,next.membership_id);}}
  assert.equal(new Set(prior.assessments.map(a=>a.target_id)).size,prior.assessments.length);
  const assessments=prior.assessments.map(a=>{assert(map.has(a.target_id),'CONTEXT_CORRECTION_UNMAPPED_ASSESSMENT');return {...a,target_id:map.get(a.target_id)};});
  const event_account=build(after,applied.source_account,draft,anchors,links,assessments,draft_correction_input);assert.equal(event_account.events.length,original.events.length);
  for(const event of original.events)if(!changed_event_ids.includes(event.event_id)){const next=event_account.events.find(e=>e.event_id===event.event_id);assert.deepEqual(next.membership_checks,event.membership_checks);assert.deepEqual(next.presentation,event.presentation);}
  const receipt={schema:'context-bound-anchor-correction-rebind/1',original_preparation_id:preparation_id,original_event_account_id:original.event_account_id,event_account_id:event_account.event_account_id,changed_event_ids,selection_ids:applied.selections.map(s=>s.selection_id),provider_calls:0,fact_acceptance:false,human_acceptance:false};
  return {event_account,event_draft:draft,meeting_anchors:anchors,membership_links:links,assessments,changed_event_ids,receipt:{...receipt,rebind_id:contentId('context-bound-anchor-correction-rebind',receipt)}};
}
module.exports={contextBoundDraft,rebindContextBoundAnchorCorrection};
