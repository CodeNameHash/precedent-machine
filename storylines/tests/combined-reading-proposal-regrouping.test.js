'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const {contentId}=require('../lib/storylines/phase0-analysis');
const {createCombinedEventAccount}=require('../lib/server/combined-event-account');
const {createCombinedLawyerReadingDraft}=require('../lib/server/combined-lawyer-reading-draft');
const {applyReviewedProposalRegrouping:apply,restoreProposalRegroupingParent:restore}=require('../lib/server/combined-reading-proposal-regrouping');
const sha=x=>crypto.createHash('sha256').update(x).digest('hex');
const seal=(kind,body,key)=>({...body,[key]:contentId(kind,body)});
function fixture(ambiguous=false){
 const text='Bidder proposed $10 cash. That proposal included a financing condition. Bidder rejected a go-shop.';
 const sourceUnit={source_unit_id:contentId('source-unit',{}),document_id:'document:test',start_byte:0,end_byte:Buffer.byteLength(text),text,text_sha256:sha(text)};
 const rows=['bid.proposal','negotiation.event',ambiguous?'bid.proposal':'contact.event'].map((concept,n)=>{
  const ref={record_kind:'DRAFT_PROPOSAL',record_id:contentId('candidate',{n}),selected_revision_id:contentId('revision',{n}),concept_id:concept,occurrence_id:contentId('occurrence',{n})};
  const span=contentId('evidence-span',{n}),value=concept==='bid.proposal'?{bidder:'Bidder',target:'Company',consideration:'$10 cash',proposal_date:'2025-01-01'}:
   n===1?{position_owner:'Bidder',actors:['Bidder'],subject:'Financing condition',disclosed_position:'Subject to financing',negotiation_date:'2025-01-01',related_event_references:[]}:{actors:['Company'],subject:'Other event',contact_date:'2025-01-02'};
  return {record_ref:ref,record:{...ref,value,evidence_span_ids:[span]},selected_evidence_span_ids:[span],checks:{structural:{state:'PASS'},model:{state:'NOT_CHECKED'},human:{state:'NOT_REVIEWED'}}};
 });
 const source_origin_snapshot=seal('analysis-snapshot',{source_units:[sourceUnit],candidates:[],revisions:[]},'analysis_snapshot_id');
 const source_account={schema:'storylines-ordinary-chronological-account/1.0.0',scope_kind:'ANALYSIS_RUN',record_count:3,occurrence_count:3,
  read_scope:{analysis_run_id:contentId('analysis-run',{})},analysis_snapshot_id:source_origin_snapshot.analysis_snapshot_id,
  dated_occurrences:rows.map(r=>({occurrence_id:r.record_ref.occurrence_id,timing:{state:'EXACT_DATE',label:'January 1, 2025',sort_key:'2025-01-01'},records:[r.record]})),uncertain_occurrences:[]};
 const evidence=rows.map(r=>({evidence_span_id:r.selected_evidence_span_ids[0],source_unit_id:sourceUnit.source_unit_id,document_id:sourceUnit.document_id,start_byte:0,end_byte:sourceUnit.end_byte,quotation:text}));
 const fact_account=seal('combined-fact-account',{schema:'storylines-combined-fact-account/1.0.0',source_account_id:contentId('ordinary-chronological-account',source_account),
  source_binding:{document_id:'document:test',analysis_snapshot_id:source_account.analysis_snapshot_id,background_range:{source_unit_ids:[sourceUnit.source_unit_id]}},records:rows,held_records:[],evidence_catalog:evidence,coverage:{source_examination:'NOT_ESTABLISHED'}},'account_id');
 const refs=rows.map(r=>({record_ref:r.record_ref,evidence_span_ids:r.selected_evidence_span_ids}));
 const event_account=createCombinedEventAccount({source_account,fact_account,event_draft:{fact_account_id:fact_account.account_id,events:refs.map((anchor,n)=>({anchor,members:[],context:[],claims:[{text:['Cash offer','No go-shop','Other event'][n],references:[anchor]},...(n===1?[{text:'Financing condition',references:[anchor]}]:[])]}))}});
 const source_index=seal('combined-lawyer-reading-source-index',{schema:'storylines-combined-lawyer-reading-source-index/1.0.0',fact_account_id:fact_account.account_id,
  source_units:[{index:0,source_unit_id:sourceUnit.source_unit_id}],evidence:evidence.map(e=>({index:0,source_unit_id:e.source_unit_id,evidence_span_id:e.evidence_span_id}))},'source_index_id');
 const layout=seal('combined-lawyer-reading-layout',{schema:'storylines-combined-lawyer-reading-layout/1.0.0',fact_account_id:fact_account.account_id,event_account_id:event_account.event_account_id,source_index_id:source_index.source_index_id,
  events:event_account.events.map((e,n)=>({event_id:e.event_id,kind:n<2||ambiguous?'PROPOSAL':'EVENT',title_record_id:e.anchor.record_ref.record_id,title_claim_id:e.claims[0].claim_id,identity_record_ids:n<2||ambiguous?[e.anchor.record_ref.record_id]:[],
   claims:e.claims.map((c,i)=>({claim_id:c.claim_id,detail_section:'terms',card_role:n===1&&i===0?'NONE':n<2||ambiguous?'PROPOSAL_TERM':'EVENT_POINT',term_label:n===1&&i===0?null:n===0||ambiguous&&n===2?'CONSIDERATION':n===1?'CONDITION':null})),relationships:[]})),views:{process:[],documents:[],advisers:[]}},'layout_id');
 const basis={source_account,fact_account,event_account,source_index,layout,source_origin_snapshot};
 const body={schema:'combined-proposal-regrouping-review/1',parent_revision:createCombinedLawyerReadingDraft(basis).revision,fact_account_sha256:sha(JSON.stringify(fact_account)),
  reviewer_kind:'AGENT_SOURCE_REVIEW',human_review:'NOT_REVIEWED',fact_acceptance:false,relationship:'SAME_DISCLOSED_PROPOSAL',rationale:'Source explicitly says that proposal.',
  owner_event_id:refs[0].record_ref.occurrence_id,component_event_id:refs[1].record_ref.occurrence_id,anchors:refs.slice(0,2),source:sourceUnit,
  evidence:evidence.slice(0,2).map((e,n)=>({record_id:rows[n].record_ref.record_id,evidence_span_id:e.evidence_span_id,quotation:e.quotation}))};
 const review=seal('combined-proposal-regrouping-review',body,'review_id');return {basis,review,expected_review_id:review.review_id};
}
test('exact reviewed proposal component becomes one card, retaining every source claim and unrelated card',()=>{
 const input=fixture(),before=structuredClone(input),result=apply(input);
 assert.equal(result.reading.draft.events.length,2);assert.equal(result.reading.draft.events[0].card.terms.length,3);
 assert(result.reading.draft.events[0].card.terms.some(t=>t.text==='No go-shop'));
 assert.deepEqual(result.basis.fact_account,input.basis.fact_account);assert.deepEqual(input,before);
 assert.deepEqual(restore(result.basis),input.basis);
});
test('stale ownership, source changes, changed values, held claims and altered successor refuse',()=>{
 for(const mutate of [x=>x.review.anchors.reverse(),x=>x.review.source.text+=' Changed',x=>x.basis.fact_account.records[0].record.value.consideration='$20',
  x=>x.review.component_event_id=x.review.owner_event_id,x=>x.basis.event_account.events[1].claims[0].checks.model.state='UNRESOLVED']){
  const input=fixture();mutate(input);assert.throws(()=>apply(input));
 }
 const result=apply(fixture());result.basis.layout.events[0].claims.pop();assert.throws(()=>restore(result.basis));
});
test('multiple proposals in one source are ambiguous, and resealed source text cannot replace original evidence',()=>{
 assert.throws(()=>apply(fixture(true)),/Ambiguous proposal ownership/);
 const input=fixture();input.review.source=structuredClone(input.review.source);
 input.review.source.text+=' Extra unproved condition.';input.review.source.text_sha256=sha(input.review.source.text);
 const {review_id,...body}=input.review;input.review=seal('combined-proposal-regrouping-review',body,'review_id');
 input.expected_review_id=input.review.review_id;assert.throws(()=>apply(input),/Complete source changed/);
});
function refresh(input){
 const b=input.basis;
 const {event_account_id,...account}=b.event_account;b.event_account=seal('combined-event-account',account,'event_account_id');
 const {layout_id,...layout}=b.layout;layout.event_account_id=b.event_account.event_account_id;b.layout=seal('combined-lawyer-reading-layout',layout,'layout_id');
 const {review_id,...review}=input.review;review.parent_revision=createCombinedLawyerReadingDraft(b).revision;
 input.review=seal('combined-proposal-regrouping-review',review,'review_id');input.expected_review_id=input.review.review_id;
 return input;
}
test('remapped claims retain supported assessments exactly while changed membership is not promoted',()=>{
 const input=fixture();
 for(const event of input.basis.event_account.events.slice(0,2)){
  event.membership_checks.model={state:'SUPPORTED',assessment_id:'membership-reviewed:'+event.event_id};
  for(const claim of event.claims)claim.checks.model={state:'SUPPORTED',assessment_id:'claim-reviewed:'+claim.claim_id};
 }
 refresh(input);const result=apply(input),old=input.basis.event_account.events.slice(0,2).flatMap(e=>e.claims);
 const next=result.basis.event_account.events[0];
 assert.deepEqual(next.claims.map(c=>c.checks),old.map(c=>c.checks));
 assert.deepEqual(next.membership_checks.model,{state:'NOT_CHECKED',assessment_id:null});
 assert.equal(next.membership_checks.human,'NOT_REVIEWED');
 assert.deepEqual(restore(result.basis),input.basis);
});
test('resealed substantive holds and human review cannot be erased by regrouping',()=>{
 for(const which of ['claim','membership'])for(const state of ['UNRESOLVED','CONFLICTING','HUMAN']){
  const input=fixture(),event=input.basis.event_account.events[1];
  const checks=which==='claim'?event.claims[0].checks:event.membership_checks;
  if(state==='HUMAN')checks.human='ACCEPTED';else checks.model={state,assessment_id:'held-review'};
  refresh(input);assert.throws(()=>apply(input));
 }
});
module.exports={fixture};
