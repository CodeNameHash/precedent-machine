'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const root=path.resolve(__dirname,'..'),dir=path.join(root,'.extract-runs/tiffany-opinion-membership-preparation-20261019');
function fixture(){
 const {contentId}=require('../lib/storylines/phase0-analysis'),id=(kind,n)=>`${kind}:${String(n).padStart(64,'0')}`;
 const specs=[['meeting.occurrence',{meeting_date:'2025-06-03'},'On June 3 the Board met.'],['adviser.opinion',{opinion_date:'2025-06-03',adviser:'Adviser',opinion_subject:'Fairness'},'At that meeting Adviser rendered its oral fairness opinion.']];
 const rows=specs.map(([concept_id,value],i)=>{const record_ref={occurrence_id:id('occurrence',i+1),concept_id,record_kind:'DRAFT_PROPOSAL',record_id:id('candidate',i+1),selected_revision_id:id('revision',i+1)};
  return{record_ref,record:{...record_ref,value,evidence_span_ids:[id('evidence-span',i+1)],later_revisions:[]},selected_evidence_span_ids:[id('evidence-span',i+1)],checks:{structural:{state:'PASS'},model:{state:'NOT_CHECKED'},human:{state:'NOT_REVIEWED'}}};});
 const source_account={schema:'storylines-ordinary-chronological-account/1.0.0',scope_kind:'ANALYSIS_RUN',read_scope:{analysis_run_id:id('analysis-run',1)},analysis_snapshot_id:id('analysis-snapshot',1),record_count:2,occurrence_count:2,
  dated_occurrences:rows.map(row=>({occurrence_id:row.record_ref.occurrence_id,timing:{state:'EXACT_DATE',sort_key:'2025-06-03'},records:[row.record]})),uncertain_occurrences:[]};
 const fact_account={schema:'storylines-combined-fact-account/1.0.0',source_binding:{analysis_snapshot_id:source_account.analysis_snapshot_id},records:rows,held_records:[],
  evidence_catalog:specs.map((s,i)=>({document_id:'1'.repeat(64),evidence_span_id:id('evidence-span',i+1),source_unit_id:id('source-unit',1),quotation:s[2]})),coverage:{source_examination:'NOT_ESTABLISHED'},source_account_id:contentId('ordinary-chronological-account',source_account)};
 fact_account.account_id=contentId('combined-fact-account',fact_account);
 const select=row=>({record_ref:row.record_ref,evidence_span_ids:row.selected_evidence_span_ids}),event_draft={fact_account_id:fact_account.account_id,events:[{anchor:select(rows[0]),members:[],context:[],claims:[]}]};
 const meeting_anchors={schema:'storylines-reading-meeting-anchors/1.2.0',ordinary_chronological_account_id:fact_account.source_account_id,analysis_snapshot_id:source_account.analysis_snapshot_id,anchors:[],source_links:[]};
 const event_account=require('../lib/server/combined-event-account').createCombinedEventAccount({fact_account,source_account,event_draft,meeting_anchors,membership_links:[],assessments:[]});
 const priorBody={event_account,event_draft,meeting_anchors,membership_links:[],assessments:[]},prior={extension_id:contentId('draft-correction-event-extension',priorBody),...priorBody};
 const input={fact_account,source_account,source_units:[{index:0,source_unit_id:id('source-unit',1),text:specs.map(s=>s[2]).join(' ')}],cases:[{case_id:'one-meeting',record_ids:rows.map(r=>r.record_ref.record_id),source_indices:[0]}],meeting_reference_policy:'VERIFIED_SELECTED_MEETING_OWNER_V2'};
 const grouping=require('../lib/server/combined-event-grouping-generation'),request=grouping.buildCombinedGroupingRequest(input);
 const quote=i=>({record_id:rows[i].record_ref.record_id,...Object.fromEntries(Object.entries(fact_account.evidence_catalog[i]).filter(([k])=>k!=='document_id'))});
 const output={schema:'combined-event-grouping-output/1',request_id:request.request_id,decisions:rows.map((r,i)=>({record_id:r.record_ref.record_id,disposition:i?'OWNED':'SEPARATE',owner_record_id:i?rows[0].record_ref.record_id:null,context_anchor_record_ids:[],evidence:i?[quote(1),quote(0)]:[quote(0)],rationale:'The source states the oral opinion was rendered at this meeting.',uncertainty:[]})),source_examination:'MODEL_REPORTED_ONLY',human_review:'NOT_REVIEWED',fact_acceptance:false};
 const validation=grouping.validateCombinedGrouping(output,request),reviewBody={schema:'combined-event-grouping-source-review/1',validation_id:validation.validation_id,request_id:request.request_id,reviewer_kind:'AGENT_SOURCE_REVIEW',provider_run_id:null,
  decisions:validation.decision_bindings.map((b,i)=>({decision_id:b.decision_id,state:'SUPPORTED',rationale:'Exact source reviewed.',evidence:output.decisions[i].evidence,context_links:[]})),human_review:'NOT_REVIEWED',fact_acceptance:false};
 return{prior,input,request,validation,source_review:{review_id:contentId('combined-event-grouping-source-review',reviewBody),...reviewBody}};
}
test('portable additive review retains the meeting and rejects changed proof or unresolved review',()=>{
 const {extendReviewedMeetingMembers}=require('../lib/server/extend-reviewed-meeting-members'),args=fixture(),before=structuredClone(args);
 const result=extendReviewedMeetingMembers(args);assert.equal(result.event_account.events.length,1);assert.equal(result.added_record_ids.length,1);assert.deepEqual(args,before);
 for(const mutate of [x=>x.prior.event_draft.events[0].context.push(x.prior.event_draft.events[0].anchor),x=>x.validation.output.decisions[1].evidence[0].quotation='Changed',x=>x.source_review.decisions[1].state='UNRESOLVED']){
  const changed=structuredClone(args);mutate(changed);assert.throws(()=>extendReviewedMeetingMembers(changed));
 }
 const held=structuredClone(args);held.source_review.decisions[1].state='UNRESOLVED';
 const {review_id,...reviewBody}=held.source_review;held.source_review.review_id=require('../lib/storylines/phase0-analysis').contentId('combined-event-grouping-source-review',reviewBody);
 assert.throws(()=>extendReviewedMeetingMembers(held));
});
test('additive meeting review refuses missing or unsealed prior inputs',()=>{
 const {extendReviewedMeetingMembers}=require('../lib/server/extend-reviewed-meeting-members');
 assert.throws(()=>extendReviewedMeetingMembers({}));
 assert.throws(()=>extendReviewedMeetingMembers({prior:{extension_id:'forged'},input:{}}));
});
test('actual reviewed oral opinions attach without changing other members, values or written-delivery uncertainty',{
 skip:!fs.existsSync(path.join(dir,'source-review.json'))},async()=>{
 const read=f=>JSON.parse(fs.readFileSync(f));
 const preparation=read(path.join(root,'.extract-runs/tiffany-null-audit-targeted-reading-20261019/preparation.json'));
 const loaded=await require('../scripts/experiments/load-reviewed-correction-context.cjs').loadReviewedCorrectionContext(preparation);
 const prior=read(path.join(root,'.extract-runs/tiffany-null-audit-event-extension-20261019/extension.json'));
 const request=read(path.join(dir,'request.json')),validation=read(path.join(dir,'validation.json')),source_review=read(path.join(dir,'source-review.json'));
 const input={fact_account:preparation.fact_account,source_account:preparation.source_account,source_units:request.source_units,cases:request.cases,
  meeting_reference_policy:request.meeting_reference_policy,draft_correction_input:loaded.basis.draft_correction_input};
 const args={prior,input,request,validation,source_review},before=JSON.stringify({prior,request,validation,source_review});
 const {extendReviewedMeetingMembers}=require('../lib/server/extend-reviewed-meeting-members');
 const result=extendReviewedMeetingMembers(args);
 assert.equal(result.event_account.events.length,192);assert.equal(result.changed_event_ids.length,1);assert.equal(result.added_record_ids.length,2);
 assert.equal(result.source_review_id,source_review.review_id);assert.equal(result.provider_calls,0);assert.equal(result.fact_acceptance,false);
 assert.equal(JSON.stringify({prior,request,validation,source_review}),before);
 assert(result.membership_qualifications.every(r=>r.uncertainty.some(s=>s.includes('written delivery'))));
 for(const event of prior.event_account.events)if(!result.changed_event_ids.includes(event.event_id))assert.deepEqual(result.event_account.events.find(e=>e.event_id===event.event_id),event);
 const bad=structuredClone(source_review);bad.decisions[1].state='UNRESOLVED';assert.throws(()=>extendReviewedMeetingMembers({...args,source_review:bad}));
 const changed=structuredClone(request);changed.records[1].value={};assert.throws(()=>extendReviewedMeetingMembers({...args,request:changed}));
});
