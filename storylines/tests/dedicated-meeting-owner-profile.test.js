'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {DEDICATED_MEETING_OWNER_PROCESS_PROFILE:profile}=require('../lib/storylines/phase2-dedicated-meeting-owner-profile');
const {RECENT_MEETING_OCCURRENCE_PROCESS_PROFILE:old}=require('../lib/storylines/phase2-recent-meeting-occurrence-profile');
const runtime=require('../lib/storylines/process-profile-runtime');
function actualValue(){return {
  actors:['the Company’s board of directors','the Company’s management team','the Company’s financial advisors','outside legal counsel'],
  conditions:['The discussed right of specific performance would enable the Company to require Blackstone to complete the mergers if all closing conditions had otherwise been satisfied.'],
  description:'The board received an update on discussions with Blackstone since the prior day’s board meeting, including its latest proposal. The directors discussed the increased price, permission for one additional quarterly dividend of $0.50 per share, risks of a reverse termination fee compared with specific performance, and differences between the proposed non-solicitation provision and a go-shop provision.',
  event_date:'May 13, 2021',
  meeting_reference:{kind:'SOURCE_ANCHOR',concept_id:'meeting.occurrence',quotation:'On May 13, 2021, the Company’s board of directors held a meeting, with members of the Company’s management team and representatives from Jefferies, Morgan Stanley, Hogan Lovells and Paul Weiss in attendance.'},
  occurrence_scope:'MEETING_DETAIL',proposal_response_category:null,proposal_response_stated_reason:null,
  related_event_references:[
    {kind:'PRIOR_CONTEXT',candidate_id:'candidate:ef3ab2ddd215e26361b7a99dc0b495873d85e496be51b242d1292b5e5c936796',concept_id:'bid.proposal',evidence_span_id:'evidence-span:cf8486dfceec920ec078baec4ed435b7d6688fd70189fb5eb30063a3dc48d43a'},
    {kind:'PRIOR_CONTEXT',candidate_id:'candidate:1b8c90f0b79e1e1362bfe608470a49fa20130fd4e59c5b9ed94391a2604d8971',concept_id:'meeting.occurrence',evidence_span_id:'evidence-span:56337ab277f796329d73f5dcf831ddf0a039def87ef6d95c9bba9592eb6d4aae'}],
  relative_time:null,subject:'Update and discussion of Blackstone’s revised proposal'
};}
test('2.14 preserves exact source41 value and historical reference while2.13 retains refusal',()=>{
  const value=actualValue(),before=structuredClone(value);
  assert(runtime.isSupportedProcessProfile(profile));
  assert.deepEqual(runtime.validateProcessValueForProfile(profile,'process.material_event',value),value);
  assert(runtime.isProcessValueCompleteForProfile(profile,'process.material_event',value));
  assert.throws(()=>runtime.validateProcessValueForProfile(old,'process.material_event',value),/CONTEXT_OWNER_AMBIGUOUS/);
  assert.deepEqual(value,before);
  assert(!runtime.isSupportedProcessProfile({...old,meeting_detail_version:'2.0.0'}));
  assert(!runtime.isSupportedProcessProfile({...profile,meeting_detail_version:'1.0.0'}));
});
test('2.14 missing owner remains incomplete and malformed owner or proposal response refuses',()=>{
  const missing=actualValue();missing.meeting_reference=null;
  assert.equal(runtime.isProcessValueCompleteForProfile(profile,'process.material_event',missing),false);
  for(const change of [
    value=>{value.meeting_reference.concept_id='bid.proposal';},
    value=>{value.meeting_reference.extra=true;},
    value=>{value.proposal_response_category='CONDITIONAL_REFUSAL';},
    value=>{value.occurrence_scope='INDIVIDUAL_EVENT';}
  ]){
    const value=actualValue();change(value);
    assert.throws(()=>runtime.validateProcessValueForProfile(profile,'process.material_event',value));
  }
});
