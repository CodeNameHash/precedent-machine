'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {fixture}=require('./helpers/combined-event-detail-fixture');
const {createCombinedLawyerReadingDraft}=require('../lib/server/combined-lawyer-reading-draft');
const {applyCombinedReadingDisplayPreferences:apply}=require('../lib/server/combined-reading-display-preferences');
function input(){
  const basis=fixture(),event=basis.event_account.events[0];
  return {basis,reading:{...createCombinedLawyerReadingDraft(basis),generation_lineage:[{request_id:'unchanged'}]},
    preferences:[{anchor:structuredClone(event.anchor.record_ref),member_record_refs:event.members.map(row=>structuredClone(row.record_ref)),
      timeline_visibility:'DETAIL_ONLY',reason:'User requested that this ongoing context remain outside the summary timeline.'}]};
}
test('explicit display preference retains all facts, claims, source and related-view entries',()=>{
  const original=input(),before=structuredClone(original),result=apply(original);
  assert.deepEqual(original,before);
  assert.notEqual(result.reading.revision,original.reading.revision);
  assert.deepEqual(result.basis.fact_account,original.basis.fact_account);
  assert.deepEqual(result.basis.event_account,original.basis.event_account);
  assert.deepEqual(result.basis.layout.views,original.basis.layout.views);
  assert.deepEqual(result.reading.generation_lineage,original.reading.generation_lineage);
  assert.equal(result.reading.draft.events.length,original.reading.draft.events.length);
  assert.equal(result.reading.draft.events[0].timeline_visibility,'DETAIL_ONLY');
  assert.deepEqual(result.reading.draft.events[0].detail,original.reading.draft.events[0].detail);
  assert.equal(result.search_state,'REBUILD_REQUIRED');assert.equal(result.receipt.fact_acceptance,false);
});
test('changed fact revisions, event membership and duplicate preference targets cannot hide a successor event',()=>{
  const changed=input();changed.preferences[0].anchor.selected_revision_id='different';
  assert.throws(()=>apply(changed),/TARGET_CHANGED/);
  const members=input();members.preferences[0].member_record_refs=[];
  assert.throws(()=>apply(members),/PREFERENCE_INVALID/);
  const extra=input();extra.preferences[0].member_record_refs.push(extra.basis.event_account.events[1].anchor.record_ref);
  assert.throws(()=>apply(extra),/MEMBERS_CHANGED/);
  const duplicate=input();duplicate.preferences.push(duplicate.preferences[0]);
  assert.throws(()=>apply(duplicate),/TARGET_CHANGED/);
  const stale=input();stale.reading.revision='wrong';assert.throws(()=>apply(stale),/READING_CHANGED/);
});
test('saved presentation hints remain bound to the same new revision in reading and basis',()=>{
  const original=input();original.basis.presentation_hints=original.reading.presentation_hints={draft_revision:original.reading.revision,events:[]};
  const result=apply(original);
  assert.equal(result.reading.presentation_hints.draft_revision,result.reading.revision);
  assert.equal(result.basis.presentation_hints.draft_revision,result.reading.revision);
  assert.equal(original.reading.presentation_hints.draft_revision,original.reading.revision);
  const bad=input();bad.reading.presentation_hints={draft_revision:'wrong',events:[]};
  assert.throws(()=>apply(bad),/HINT_REVISION_CHANGED/);
});
test('an expressly selected meeting with an owned Board decision uses a Board card',()=>{
  const basis=fixture({boardMeeting:true}),reading=createCombinedLawyerReadingDraft(basis),event=basis.event_account.events[1];
  const decision=event.members.find(row=>row.record_ref.concept_id==='governance.decision');
  const preference={anchor:event.anchor.record_ref,member_record_refs:event.members.map(row=>row.record_ref),kind:'BOARD',
    board_record_ref:decision.record_ref,evidence_span_ids:decision.evidence_span_ids,reason:'The owned decision identifies the Board.'};
  const result=apply({basis,reading,preferences:[preference]});
  assert.equal(result.reading.draft.events[1].card.kind,'board');
  assert.deepEqual(result.reading.draft.events[1].card.attendees,[]);
  assert.deepEqual(result.basis.event_account,basis.event_account);
  assert.deepEqual(result.reading.draft.events[1].detail,reading.draft.events[1].detail);
  assert.equal(result.receipt.schema,'combined-reading-display-preferences/2');
  const {validateCombinedReadingDisplayPreferences}=require('../lib/server/combined-reading-display-preferences');
  assert.deepEqual(validateCombinedReadingDisplayPreferences({basis:result.basis,expected_event_layouts:basis.layout.events}),result.receipt);
  for(const changed of [{...preference,board_record_ref:event.context[0].record_ref},
    {...preference,evidence_span_ids:['unselected']}])assert.throws(()=>apply({basis,reading,preferences:[changed]}));
});
