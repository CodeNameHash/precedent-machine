'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {fixture,id}=require('./helpers/combined-event-detail-fixture');
const {contentId}=require('../lib/storylines/phase0-analysis');
const {createCombinedEventAccount}=require('../lib/server/combined-event-account');
const {VERIFIED_MEETING_REFERENCE_POLICY,MEETING_REFERENCE_POLICY}=require('../lib/storylines/meeting-reference-policy');
function input(){
 const {fact_account:facts,source_account:source}=fixture();
 facts.records=facts.records.slice(0,2);source.dated_occurrences=source.dated_occurrences.slice(0,2);
 Object.assign(source,{scope_kind:'ANALYSIS_RUN',read_scope:{analysis_run_id:id('analysis-run',1)},analysis_snapshot_id:id('analysis-snapshot',1),record_count:2,occurrence_count:2});
 facts.evidence_catalog=facts.evidence_catalog.slice(0,2);
 for(let i=0;i<2;i++){
  const row=facts.records[i];row.record_ref.concept_id='meeting.occurrence';
  row.record={...row.record_ref,value:{meeting_date:'2025-09-10',meeting_label:i?'The morning Board meeting':'Morning Board meeting'},evidence_span_ids:row.selected_evidence_span_ids};
  source.dated_occurrences[i].records=[structuredClone(row.record)];source.dated_occurrences[i].timing={state:'EXACT_DATE',label:'2025-09-10',sort_key:'2025-09-10'};
  facts.evidence_catalog[i].document_id='1'.repeat(64);
  facts.evidence_catalog[i].quotation=i?'During the morning Board meeting, the chair spoke.':'On September 10 the Board held a morning meeting.';
 }
 facts.source_binding.analysis_snapshot_id=source.analysis_snapshot_id;facts.source_account_id=contentId('ordinary-chronological-account',source);
 delete facts.account_id;facts.account_id=contentId('combined-fact-account',facts);
 const select=row=>({record_ref:row.record_ref,evidence_span_ids:row.selected_evidence_span_ids});
 return {fact_account:facts,source_account:source,event_draft:{fact_account_id:facts.account_id,events:[{anchor:select(facts.records[0]),members:[select(facts.records[1])],context:[],claims:[]}]},meeting_anchors:{schema:'storylines-reading-meeting-anchors/1.2.0',ordinary_chronological_account_id:facts.source_account_id,analysis_snapshot_id:source.analysis_snapshot_id,source_links:[],anchors:[{
  child_occurrence_id:id('occurrence',2),meeting_occurrence_id:id('occurrence',1),child_candidate_id:id('candidate',2),meeting_candidate_id:id('candidate',1),document_id:'1'.repeat(64),source_unit_id:id('source-unit',2),child_evidence_span_id:id('evidence-span',2),meeting_evidence_span_id:id('evidence-span',1),basis:'SOURCE_REVIEWED_SAME_MEETING',unresolved_reference_id:null,meeting_reference_policy:VERIFIED_MEETING_REFERENCE_POLICY}]}};
}
test('explicit reviewed same-meeting proof retains both records in one draft event',()=>{
 const x=input(),before=structuredClone(x),result=createCombinedEventAccount(x);
 assert.equal(result.events.length,1);assert.equal(result.events[0].members.length,2);assert.equal(result.events[0].presentation.membership.state,'DRAFT');assert.deepEqual(x,before);
});
test('date coincidence, legacy policy, foreign source and held duplicate do not establish meeting identity',()=>{
 for(const mutate of [x=>x.meeting_anchors.anchors[0].basis='EXPLICIT_SOURCE_MEETING_REFERENCE',x=>x.meeting_anchors.anchors[0].meeting_reference_policy=MEETING_REFERENCE_POLICY,x=>x.meeting_anchors.anchors[0].document_id='2'.repeat(64),x=>x.meeting_anchors.anchors[0].source_unit_id=id('source-unit',99),x=>x.meeting_anchors.anchors[0].meeting_evidence_span_id=id('evidence-span',99),x=>{x.fact_account.records[1].checks.model.state='UNRESOLVED';delete x.fact_account.account_id;x.fact_account.account_id=contentId('combined-fact-account',x.fact_account);x.event_draft.fact_account_id=x.fact_account.account_id;}]){
  const x=input();mutate(x);assert.throws(()=>createCombinedEventAccount(x));
 }
});
test('same-meeting proof rejects different dates, non-meeting records and foreign catalogue documents',()=>{
 for(const mutate of [x=>{x.source_account.dated_occurrences[1].timing.sort_key='2025-09-11';},
  x=>{x.fact_account.records[1].record_ref.concept_id='contact.event';x.fact_account.records[1].record.concept_id='contact.event';x.source_account.dated_occurrences[1].records[0].concept_id='contact.event';},
  x=>{x.fact_account.evidence_catalog[0].document_id='2'.repeat(64);}]){
  const x=input();mutate(x);x.fact_account.source_account_id=contentId('ordinary-chronological-account',x.source_account);
  x.meeting_anchors.ordinary_chronological_account_id=x.fact_account.source_account_id;
  delete x.fact_account.account_id;x.fact_account.account_id=contentId('combined-fact-account',x.fact_account);x.event_draft.fact_account_id=x.fact_account.account_id;
  assert.throws(()=>createCombinedEventAccount(x));
 }
});
const directory=path.resolve(__dirname,'../.extract-runs/tiffany-grouping-prepared-20261019-v2/packets/combined-event-grouping-request:87f939ab972764aea92d1efc65a7a4c5726be13573ae481a5c55d870827c752e');
test('actual source-reviewed repeated morning meeting does not merge later-day meeting',{skip:!fs.existsSync(path.join(directory,'source-review.json'))},()=>{
 const verified=require('../scripts/experiments/run-metsera-grouping-packet.cjs').verifyFreeze(directory,{require_current_code:false});
 const read=name=>JSON.parse(fs.readFileSync(path.join(directory,name+'.json')));
 const result=require('../lib/server/combined-event-grouping-packet').assembleReviewedCombinedGroupingPacket({packet_input:verified.packet_input,request:verified.request,validation:read('converted-validation'),source_review:read('source-review')});
 const morning=result.event_account.events.find(e=>e.anchor.record_ref.record_id.includes('dc67222f'));
 assert(morning.members.some(m=>m.record_ref.record_id.includes('c92df2fc')));
 assert(!morning.members.some(m=>m.record_ref.record_id.includes('5ccd7d90')));
 assert(result.event_account.events.some(e=>e.anchor.record_ref.record_id.includes('5ccd7d90')));
 const review=read('source-review'),validation=read('converted-validation');
 const duplicate=validation.decision_bindings.find(d=>d.record_id.includes('c92df2fc'));
 review.decisions.find(d=>d.decision_id===duplicate.decision_id).state='UNRESOLVED';
 delete review.review_id;review.review_id=contentId('combined-event-grouping-packet-source-review',review);
 const withheld=require('../lib/server/combined-event-grouping-packet').assembleReviewedCombinedGroupingPacket({packet_input:verified.packet_input,request:verified.request,validation,source_review:review});
 assert(!withheld.event_account.events.some(e=>e.members.some(m=>m.record_ref.record_id.includes('c92df2fc'))));
});
