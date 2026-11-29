'use strict';
const {isDeepStrictEqual:equal}=require('node:util');
const {contentId}=require('../storylines/phase0-analysis');
const {createCombinedLawyerReadingDraft}=require('./combined-lawyer-reading-draft');
const {validateCombinedReadingPresentationHints}=require('./combined-reading-delivery');
const {resolveCombinedFact}=require('./combined-fact-account');
const {resolveCombinedSemanticFields}=require('./combined-semantic-review');
const {hasSelectedFactEvidence}=require('../storylines/selected-fact-evidence');
const clone=value=>structuredClone(value);
const fail=code=>{throw Error('COMBINED_DISPLAY_PREFERENCE_'+code);};
const exact=(value,keys)=>value&&typeof value==='object'&&!Array.isArray(value)
  &&equal(Object.keys(value).sort(),[...keys].sort());

function applyCombinedReadingDisplayPreferences({reading,basis,preferences}={}) {
  const rebuilt=createCombinedLawyerReadingDraft(basis);
  if(!reading||Object.keys(rebuilt).some(key=>!equal(reading[key],rebuilt[key])))fail('READING_CHANGED');
  for(const key of ['event_account','source_index','layout'])if(reading[key]&&!equal(reading[key],basis[key]))fail('READING_CHANGED');
  if(reading.presentation_hints)validateCombinedReadingPresentationHints(reading.presentation_hints,reading,basis);
  if(!Array.isArray(preferences)||!preferences.length)fail('PREFERENCES_REQUIRED');
  const layout=clone(basis.layout),seen=new Set();
  const boardPreferences=preferences.some(row=>row.kind==='BOARD');
  const safeRecord=reference=>{
    const fact=resolveCombinedFact(basis.fact_account,{account_id:basis.fact_account.account_id,record_ref:reference});
    if(fact.checks.structural.state!=='PASS'||['CONFLICTING','UNRESOLVED'].includes(fact.checks.model.state))fail('HELD_RECORD');
    if(basis.semantic_review){
      const safe=resolveCombinedSemanticFields({fact_account:basis.fact_account,source_account:basis.source_account,review:basis.semantic_review,record_ref:reference});
      if(!safe.coded_search_eligible||safe.held_fields.length)fail('HELD_RECORD');
    }
    return fact;
  };
  for(const preference of preferences) {
    const board=preference.kind==='BOARD';
    if(!(board?exact(preference,['anchor','member_record_refs','kind','board_record_ref','evidence_span_ids','reason']):
      exact(preference,['anchor','member_record_refs','timeline_visibility','reason'])&&preference.timeline_visibility==='DETAIL_ONLY')
      ||typeof preference.reason!=='string'||!preference.reason.trim()
      ||!Array.isArray(preference.member_record_refs)||!preference.member_record_refs.length)fail('PREFERENCE_INVALID');
    const event=basis.event_account.events.find(row=>equal(row.anchor.record_ref,preference.anchor));
    if(!event||seen.has(event.event_id))fail('TARGET_CHANGED');
    seen.add(event.event_id);
    const members=event.members.map(row=>row.record_ref).sort((a,b)=>a.record_id.localeCompare(b.record_id));
    const expected=clone(preference.member_record_refs).sort((a,b)=>a.record_id.localeCompare(b.record_id));
    if(!equal(members,expected))fail('MEMBERS_CHANGED');
    const selected=layout.events.find(row=>row.event_id===event.event_id);
    if(!selected)fail('TARGET_NOT_DISPLAYED');
    if(board){
      const member=event.members.find(row=>equal(row.record_ref,preference.board_record_ref));
      if(selected.kind!=='EVENT'||event.anchor.record_ref.concept_id!=='meeting.occurrence'
        ||event.presentation.membership.state==='HELD'||!member||member.record_ref.concept_id!=='governance.decision')fail('BOARD_OWNER_REQUIRED');
      const decision=safeRecord(member.record_ref);safeRecord(event.anchor.record_ref);
      if(!/\b(?:board|committee)\b/i.test(decision.record.value.decision_body||'')
        ||!hasSelectedFactEvidence(preference.evidence_span_ids,member.evidence_span_ids)
        ||!hasSelectedFactEvidence(preference.evidence_span_ids,decision.selected_evidence_span_ids))fail('BOARD_EVIDENCE_REQUIRED');
      selected.kind='BOARD';
      selected.identity_record_ids=event.members.filter(row=>row.record_ref.concept_id==='meeting.attendance')
        .map(row=>{safeRecord(row.record_ref);return row.record_ref.record_id;});
      for(const placement of selected.claims)if(placement.card_role==='EVENT_POINT')placement.card_role='BOARD_POINT';
    }else selected.timeline_visibility='DETAIL_ONLY';
  }
  delete layout.layout_id;
  layout.layout_id=contentId('combined-lawyer-reading-layout',layout);
  const nextBasis={...basis,layout},next=createCombinedLawyerReadingDraft(nextBasis);
  const hints=reading.presentation_hints?{...clone(reading.presentation_hints),draft_revision:next.revision}:null;
  if(hints)nextBasis.presentation_hints=hints;
  const body={schema:boardPreferences?'combined-reading-display-preferences/2':'combined-reading-display-preferences/1',parent_revision:reading.revision,
    revision:next.revision,fact_account_id:basis.fact_account.account_id,event_account_id:basis.event_account.event_account_id,
    preferences:clone(preferences),changed_facts:0,changed_claims:0,changed_event_membership:0,fact_acceptance:false,
    ...(boardPreferences?{reviewer_kind:'AGENT_SOURCE_REVIEW',human_review:'NOT_REVIEWED'}:{})};
  const receipt={...body,preference_id:contentId('combined-reading-display-preferences',body)};
  nextBasis.display_preferences=receipt;
  return {reading:{...reading,...next,event_account:basis.event_account,source_index:basis.source_index,layout,
    ...(hints?{presentation_hints:hints}:{})},
    basis:nextBasis,receipt,search_state:'REBUILD_REQUIRED',provider_calls:0};
}
function validateCombinedReadingDisplayPreferences({basis,expected_event_layouts}={}) {
  if(!basis?.display_preferences||!Array.isArray(expected_event_layouts))fail('RECEIPT_REQUIRED');
  const layout={...clone(basis.layout),events:clone(expected_event_layouts)};
  delete layout.layout_id;layout.layout_id=contentId('combined-lawyer-reading-layout',layout);
  const parentBasis={...basis,layout},parent=createCombinedLawyerReadingDraft(parentBasis);
  const replay=applyCombinedReadingDisplayPreferences({reading:parent,basis:parentBasis,
    preferences:basis.display_preferences.preferences});
  if(!equal(replay.receipt,basis.display_preferences)||!equal(replay.basis.layout,basis.layout))fail('RECEIPT_CHANGED');
  return replay.receipt;
}
module.exports={applyCombinedReadingDisplayPreferences,validateCombinedReadingDisplayPreferences};
