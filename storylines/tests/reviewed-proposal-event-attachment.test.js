'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {contentId}=require('../lib/storylines/phase0-analysis');
const {createCombinedEventAccount}=require('../lib/server/combined-event-account');
const {attachReviewedProposal:attach}=require('../lib/server/reviewed-proposal-event-attachment');
function fixture(){
 const id=(k,n)=>k+':'+String(n).padStart(64,'0');
 const rows=['contact.event','bid.proposal','contact.event'].map((concept,i)=>{
  const ref={record_kind:'DRAFT_PROPOSAL',record_id:id('candidate',i+1),selected_revision_id:id('revision',i+1),occurrence_id:id('occurrence',i+1),concept_id:concept};
  return{record_ref:ref,record:{...ref,value:{subject:'Synthetic source fact'},evidence_span_ids:[id('evidence-span',i+1)],later_revisions:[]},selected_evidence_span_ids:[id('evidence-span',i+1)],checks:{structural:{state:'PASS'},model:{state:'NOT_CHECKED'},human:{state:'NOT_REVIEWED'}}};
 });
 const source={schema:'storylines-ordinary-chronological-account/1.0.0',scope_kind:'ANALYSIS_RUN',read_scope:{analysis_run_id:id('analysis-run',1)},analysis_snapshot_id:id('analysis-snapshot',1),record_count:rows.length,occurrence_count:rows.length,dated_occurrences:rows.map(r=>({occurrence_id:r.record_ref.occurrence_id,timing:{state:'EXACT_DATE',sort_key:'2020-10-06'},records:[r.record]})),uncertain_occurrences:[]};
 const body={schema:'storylines-combined-fact-account/1.0.0',source_account_id:contentId('ordinary-chronological-account',source),source_binding:{analysis_snapshot_id:source.analysis_snapshot_id},records:rows,held_records:[],evidence_catalog:rows.map((r,i)=>({evidence_span_id:r.selected_evidence_span_ids[0],document_id:'a'.repeat(64),source_unit_id:id('source-unit',1),start_byte:i*20,end_byte:i*20+10,quotation:i?'During this call, Buyer offered $10.':'Buyer and Seller spoke.'})),coverage:{source_examination:'NOT_ESTABLISHED'}};
 const facts={...body,account_id:contentId('combined-fact-account',body)};
 const draft={fact_account_id:facts.account_id,events:rows.map(r=>({anchor:{record_ref:r.record_ref,evidence_span_ids:r.selected_evidence_span_ids},members:[],context:[],claims:[]}))};
 const event_account=createCombinedEventAccount({fact_account:facts,source_account:source,event_draft:draft});
 const ext={schema:'draft-correction-event-extension/1',event_account,event_draft:draft,meeting_anchors:null,membership_links:[],assessments:[],changed_event_ids:[],new_event_ids:[rows[1].record_ref.occurrence_id]};
 const extension={extension_id:contentId('draft-correction-event-extension',ext),...ext};
 const review={schema:'proposal-event-attachment-review/1',extension_id:extension.extension_id,fact_account_id:facts.account_id,state:'SOURCE_REVIEWED_NOT_ACCEPTED',human_acceptance:false,owner_event_id:rows[0].record_ref.occurrence_id,proposal_event_id:rows[1].record_ref.occurrence_id,owner_evidence:body.evidence_catalog[0],proposal_evidence:body.evidence_catalog[1],explanation:'Exact supplied sentence places proposal during this call.'};
 return{extension,fact_account:facts,source_account:source,draft_correction_input:null,review,expected_review_id:contentId('proposal-event-attachment-review',review)};
}
test('reviewed proposal becomes a member of its existing contact, without a duplicate event',()=>{
 const input=fixture(),before=structuredClone(input),result=attach(input);assert.deepEqual(input,before);
 assert.equal(result.event_account.events.length,2);assert.equal(result.event_account.events[0].members.length,2);
 assert.deepEqual(result.event_account.events[1],input.extension.event_account.events[2]);
 assert.deepEqual(result.new_event_ids,[]);assert.equal(result.human_acceptance,false);
});
test('foreign source, altered quote, wrong owner and unreviewed attachment refuse',()=>{
 for(const mutate of [x=>x.review.proposal_evidence.quotation='invented',x=>x.review.proposal_evidence.source_unit_id='foreign',x=>x.review.owner_event_id=x.review.proposal_event_id,x=>x.review.state='ACCEPTED']){
  const input=fixture();input.review=structuredClone(input.review);mutate(input);input.expected_review_id=contentId('proposal-event-attachment-review',input.review);assert.throws(()=>attach(input));
 }
});
