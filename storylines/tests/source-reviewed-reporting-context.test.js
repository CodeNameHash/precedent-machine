'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),{createHash}=require('node:crypto');
const {contentId}=require('../lib/storylines/phase0-analysis');
const {deriveSourceReviewedReportingContext:derive,EXCLUSIONS}=require('../lib/server/source-reviewed-reporting-context');
const sha=x=>createHash('sha256').update(x).digest('hex'),seal=(kind,key,x)=>({...x,[key]:contentId(kind,x)});
function fixture(){
 const texts=['On January 19 the Board met with Adviser.','Adviser reported Buyer’s earlier price and timing statements.'],canonical_bytes=Buffer.from(texts.join(''));
 let offset=0;const source_units=texts.map((text,i)=>{const start_byte=offset;offset+=Buffer.byteLength(text);return {source_unit_id:'unit'+i,document_id:'doc',start_byte,end_byte:offset,text};});
 const evidence=source_units.map((u,i)=>({...u,evidence_span_id:'proof'+i,quotation:u.text}));
 const ref={record_id:'record',record_kind:'DRAFT_PROPOSAL',selected_revision_id:'revision',occurrence_id:'undated',concept_id:'negotiation.event'};
 const record={record_ref:ref,record:{value:{negotiation_date:null,relative_time:'Earlier',actors:['Buyer','Adviser'],disclosed_position:'Buyer’s earlier price and timing statements.'}},selected_evidence_span_ids:['proof1'],checks:{structural:{state:'PASS'},model:{state:'NOT_CHECKED'},human:{state:'NOT_REVIEWED'}}};
 const source_account={dated_occurrences:[],uncertain_occurrences:[]},fact_account=seal('combined-fact-account','account_id',{source_account_id:contentId('ordinary-chronological-account',source_account),source_binding:{document_id:'doc',canonical_sha256:sha(canonical_bytes),background_range:{start_byte:0,end_byte:offset,text_sha256:sha(canonical_bytes),source_unit_ids:source_units.map(u=>u.source_unit_id)}},records:[record,{record_ref:{record_id:'meeting',concept_id:'meeting.occurrence'},record:{value:{meeting_label:'Board'}},selected_evidence_span_ids:['proof0'],checks:structuredClone(record.checks)}],evidence_catalog:evidence});
 const anchor={record_ref:{record_id:'meeting',concept_id:'meeting.occurrence'},evidence_span_ids:['proof0']},event={event_id:'event',anchor,members:[anchor],context:[],presentation:{membership:{state:'DRAFT'}}};
 event.membership_id=contentId('combined-event-membership',{fact_account_id:fact_account.account_id,event_id:event.event_id,anchor,members:event.members,context:[]});
 event.membership_checks={structural:'PASS',model:{state:'NOT_CHECKED',assessment_id:null},human:'NOT_REVIEWED'};
 const claim={fact_account_id:fact_account.account_id,membership_id:event.membership_id,text:'The Board met.',references:[anchor]};claim.claim_id=contentId('combined-event-claim',claim);claim.checks=structuredClone(event.membership_checks);claim.presentation={state:'DRAFT',reason:null};
 event.claims=[claim];event.presentation.displayable_claim_ids=[claim.claim_id];event.presentation.held_claim_ids=[];
 const event_account=seal('combined-event-account','event_account_id',{fact_account_id:fact_account.account_id,events:[event],unassigned_fact_refs:[ref],held_fact_refs:[]});
 const original_grouping_decision={record_id:'record',disposition:'UNRESOLVED',owner_record_id:null,evidence:[{record_id:'record',evidence_span_id:'proof1',source_unit_id:'unit1',quotation:texts[1]}],rationale:'The original communication timing is unknown.'};
 const body={schema:'source-reviewed-reporting-context/1',fact_account_id:fact_account.account_id,event_account_id:event_account.event_account_id,record_id:'record',event_id:'event',record_sha256:sha(JSON.stringify(record)),original_grouping_decision_id:contentId('reported-context-original-grouping-decision',original_grouping_decision),reporting_evidence_id:'proof1',meeting_evidence_id:'proof0',reporter:'Adviser',reporting_phrase:'reported',rationale:'The report is at this meeting, not the original communication.',scope:'REPORT_AT_EXISTING_MEETING_ONLY',excluded_inferences:EXCLUSIONS,reviewer_kind:'AGENT_SOURCE_REVIEW',human_review:'NOT_REVIEWED',fact_acceptance:false};
 body.reporting_scope={start_byte:0,end_byte:canonical_bytes.length,text:canonical_bytes.toString(),source_unit_ids:source_units.map(u=>u.source_unit_id),no_intervening_distinct_meeting:'AGENT_SOURCE_REVIEWED'};
 const review=seal('source-reviewed-reporting-context','review_id',body);return {basis:{source_account,fact_account,event_account},source_units,canonical_bytes,original_grouping_decision,review,expected_review_id:review.review_id};
}
test('reporting-context derivation preserves unknown occurrence and exact value without model lineage',()=>{
 const input=fixture(),before=structuredClone(input);before.canonical_bytes=Buffer.from(before.canonical_bytes);const result=derive(input);assert.deepEqual(input,before);
 assert.deepEqual(result.record,input.basis.fact_account.records[0]);assert.deepEqual(result.original_grouping_decision,input.original_grouping_decision);
 assert.equal(result.provider_calls,0);assert.equal(result.source_examination,'AGENT_SOURCE_REVIEW');assert.equal(result.application_state,'NOT_APPLIED');assert.equal(result.record.record.value.negotiation_date,null);
});
test('changed source, selected proof, value, original unresolved decision and scope refuse',()=>{
 for(const change of [x=>x.canonical_bytes[0]=88,x=>x.source_units[1].text='Changed',x=>x.review.reporting_scope.text='Different meeting.',x=>x.review.meeting_evidence_id='proof1',x=>x.basis.fact_account.records[0].record.value.negotiation_date='January19',x=>x.original_grouping_decision.disposition='INDEPENDENT',x=>x.review.fact_acceptance=true,x=>x.review.scope='ORIGINAL_COMMUNICATION_AT_MEETING',x=>x.expected_review_id='foreign']){const x=fixture();change(x);assert.throws(()=>derive(x));}
});
test('resealed foreign, held or already placed context cannot gain authority from a review label',()=>{
 for(const change of [x=>x.basis.fact_account.records[0].checks.model.state='UNRESOLVED',x=>x.basis.event_account.events[0].presentation.membership.state='HELD',x=>x.basis.event_account.events[0].context.push({record_ref:x.basis.fact_account.records[0].record_ref,evidence_span_ids:['proof1']}),x=>x.basis.fact_account.evidence_catalog[1].quotation='Changed',x=>x.review.reporter='Foreign adviser']){
  const x=fixture();change(x);const {account_id,...f}=x.basis.fact_account;x.basis.fact_account=seal('combined-fact-account','account_id',f);x.review.fact_account_id=x.basis.fact_account.account_id;
  const {event_account_id,...e}=x.basis.event_account;e.fact_account_id=x.basis.fact_account.account_id;x.basis.event_account=seal('combined-event-account','event_account_id',e);x.review.event_account_id=x.basis.event_account.event_account_id;x.review.record_sha256=sha(JSON.stringify(x.basis.fact_account.records[0]));delete x.review.review_id;x.review=seal('source-reviewed-reporting-context','review_id',x.review);x.expected_review_id=x.review.review_id;assert.throws(()=>derive(x));
 }
});
test('application adds reporting context only and preserves unassigned occurrence and original claims',()=>{
 const x=fixture(),original=structuredClone(x.basis),d=derive(x),apply=require('../lib/server/source-reviewed-reporting-context').applySourceReviewedReportingContext,result=apply(x,d);
 assert.deepEqual(x.basis,original);assert.deepEqual(result.historical_event,original.event_account.events[0]);
 const before=original.event_account.events[0],after=result.event_account.events[0];assert.deepEqual(after.members,before.members);assert.deepEqual(after.anchor,before.anchor);assert.deepEqual(after.context,[d.context]);
 assert.deepEqual(after.claims.map(c=>({text:c.text,references:c.references})),before.claims.map(c=>({text:c.text,references:c.references})));assert.notEqual(after.claims[0].claim_id,before.claims[0].claim_id);
 assert.equal(result.unresolved_separate_occurrence_retained,true);assert.equal(result.provider_calls,0);
 assert.deepEqual(result.event_account.unassigned_fact_refs,original.event_account.unassigned_fact_refs);assert.deepEqual(result.event_account.held_fact_refs,original.event_account.held_fact_refs);
 const changed=structuredClone(d);changed.context.record_ref.record_id='foreign';assert.throws(()=>apply(x,changed));
});
test('optional detail quotation is exact source text, never a generated summary or adviser conclusion',()=>{
 const x=fixture(),api=require('../lib/server/source-reviewed-reporting-context'),application=api.applySourceReviewedReportingContext(x,derive(x)),quoted=api.addReviewedReportingQuotation(x,application);
 assert.equal(quoted.claim.text,application.derivation.reporting_evidence.quotation);assert.deepEqual(quoted.claim.references,[application.derivation.context]);assert.equal(quoted.placement.card_role,'NONE');assert.equal(quoted.origin,'AGENT_SOURCE_REVIEWED_VERBATIM_QUOTATION');
 assert.deepEqual(quoted.event_account.events[0].claims.slice(0,-1),application.event_account.events[0].claims);assert.equal(quoted.provider_calls,0);
 const changed=structuredClone(application);changed.derivation.reporting_evidence.quotation='Invented conclusion.';assert.throws(()=>api.addReviewedReportingQuotation(x,changed));
});
test('saved Taleo reporting quotation preserves all prior cards, detail text, views and unknown occurrences',{skip:!require('fs').existsSync('.extract-runs/taleo-reported-quotation-reading-20261019/basis.json')},()=>{
 const fs=require('fs'),read=p=>JSON.parse(fs.readFileSync(p)),base='.extract-runs/taleo-advice-reviewed-preview-20261019/',next='.extract-runs/taleo-reported-quotation-reading-20261019/';
 const old=read(base+'basis.json'),basis=read(next+'basis.json'),before=read(base+'reading.json'),after=read(next+'reading.json');
 const {application,quotation}=basis.reporting_context_applications[0],mapping=new Map(application.claim_changes.map(r=>[r.claim_id,r.prior_claim_id]));
 const remap=x=>typeof x==='string'?(mapping.get(x)||x):Array.isArray(x)?x.map(remap):x&&typeof x==='object'?Object.fromEntries(Object.entries(x).map(([k,v])=>[k,remap(v)])):x;
 const draft=remap(after.draft),event=draft.events.find(e=>e.id===application.derivation.event_id);
 assert.equal(draft.events.length,61);assert.equal(event.detail.discussion.filter(r=>r.id===quotation.claim.claim_id).length,1);
 assert.equal(event.detail.discussion.find(r=>r.id===quotation.claim.claim_id).text,application.derivation.reporting_evidence.quotation);
 event.detail.discussion=event.detail.discussion.filter(r=>r.id!==quotation.claim.claim_id);assert.deepEqual(draft,before.draft);
 const views=remap(after.viewSelections);views.draft_revision=before.revision;assert.deepEqual(views,before.viewSelections);
 assert.deepEqual(basis.fact_account,old.fact_account);assert.deepEqual(basis.event_account.unassigned_fact_refs,old.event_account.unassigned_fact_refs);assert.deepEqual(basis.event_account.held_fact_refs,old.event_account.held_fact_refs);
 assert.equal(quotation.provider_calls,0);assert.equal(quotation.human_review,'NOT_REVIEWED');assert.equal(quotation.fact_acceptance,false);
 const advice=basis.fact_account.records.find(r=>r.record_ref.record_id==='candidate:a5801442021d2435f24fc63f2a65317af983f51ba506b338b78b8008bfdbcd1a');
 assert(advice);assert.equal(advice.record.value.disclosed_substance,null);assert.equal(advice.record.value.substance_disclosure,'ADVICE_REPORTED_ONLY');
});
