'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),{createHash}=require('node:crypto');
const {contentId}=require('../lib/storylines/phase0-analysis');
const {buildCombinedReadingGenerationRequest,OUTPUT_SCHEMA}=require('../lib/server/combined-reading-generation');
const {rebindReviewedReadingMembership:rebind}=require('../lib/server/reviewed-reading-membership-rebind');
const seal=(kind,key,body)=>({[key]:contentId(kind,body),...body}),sha=x=>createHash('sha256').update(x).digest('hex');
test('saved Taleo extension retains all 60 other claim sets and rederives the prior summary group',t=>{
 const fs=require('node:fs'),path=require('node:path'),root=path.resolve(__dirname,'../.extract-runs');
 const oldFile=path.join(root,'taleo-background-descendant-preview-20261019/basis.json'),nextFile=path.join(root,'taleo-advice-restored-reading-20261019/basis.json');
 if(!fs.existsSync(oldFile)||!fs.existsSync(nextFile))return t.skip('Private saved Taleo application is not present');
 const read=f=>JSON.parse(fs.readFileSync(f)),old=read(oldFile),next=read(nextFile),changed='occurrence:9af533a976a8dfd098815609dd9693b6e20a1e0001f3eab93f09e053bae7060f';
 const claims=e=>e.claims.map(c=>({text:c.text,references:c.references}));let count=0;
 for(const event of old.event_account.events)if(event.event_id!==changed){const current=next.event_account.events.find(e=>e.event_id===event.event_id);assert.deepEqual(claims(current),claims(event));count++;}
 assert.equal(count,60);assert.equal(next.event_account.events.length,61);assert.equal(next.summary_group_rebinds.length,1);
 for(const row of next.summary_group_rebinds){const{review_id,...body}=row.review;assert.equal(review_id,contentId('combined-reading-summary-group-review',body));for(const key of ['event_ids','anchor_refs','evidence','title','summary','date_label'])assert.deepEqual(row.review[key],row.original[key]);assert.equal(row.receipt.changed_fact_values,0);}
 const rows=read(path.join(root,'taleo-advice-membership-reuse-20261019/derivations.json'));
 for(const row of rows)assert.deepEqual(rebind({...row,expected_review_id:row.review.review_id}),row);
});
function fixture(enriched=false,budgeted=false){
 const text='The Board met on May 8 with its adviser present.',bytes=Buffer.from(text),unit={source_unit_id:'unit',document_id:'doc',start_byte:0,end_byte:bytes.length,text,text_sha256:sha(text)},proof={evidence_span_id:'proof',document_id:'doc',source_unit_id:'unit',start_byte:0,end_byte:bytes.length,quotation:text};
 const records=['meeting.occurrence','meeting.attendance'].map((concept,i)=>({record_ref:{record_kind:'DRAFT_PROPOSAL',record_id:'record'+i,selected_revision_id:'revision'+i,concept_id:concept,occurrence_id:'event'},record:{value:i?{attendee_name:'Adviser'}:{meeting_label:'Board meeting',meeting_date:'2021-05-08'}},selected_evidence_span_ids:['proof'],checks:{structural:{state:'PASS',issues:[]},model:{state:'NOT_CHECKED',assessment_id:null},human:{state:'NOT_REVIEWED'}}}));
 const source_account={schema:'storylines-ordinary-chronological-account/1.0.0',dated_occurrences:[{occurrence_id:'event',timing:{state:'EXACT_DATE',label:'2021-05-08',sort_key:'2021-05-08'}}],uncertain_occurrences:[]};
 const facts=seal('combined-fact-account','account_id',{schema:'storylines-combined-fact-account/1.0.0',source_account_id:contentId('ordinary-chronological-account',source_account),source_binding:{analysis_snapshot_id:'snapshot',document_id:'doc',canonical_sha256:sha(bytes),background_range:{start_byte:0,end_byte:bytes.length,text_sha256:sha(bytes),source_unit_ids:['unit']}},records,held_records:[],evidence_catalog:[proof]});
 const selection=i=>({record_ref:records[i].record_ref,evidence_span_ids:['proof']});
 const request=added=>buildCombinedReadingGenerationRequest({source_account,fact_account:facts,...(budgeted?{whole_account_budget:require('../lib/server/combined-reading-generation').ACCOUNT_BUDGET_POLICY,source_context_groups:[]}:{}),event_account:seal('combined-event-account','event_account_id',{schema:'storylines-combined-event-account/1.0.0',fact_account_id:facts.account_id,events:[{event_id:'event',membership_id:'membership',anchor:selection(0),members:added?[selection(0),selection(1)]:[selection(0)],context:[],membership_checks:{structural:'PASS',model:{state:'NOT_CHECKED'},human:'NOT_REVIEWED'},presentation:{membership:{state:'DRAFT'}},claims:[]}]}),source_units:[unit],canonical_bytes:bytes,event_ids:['event'],...(added&&enriched?{source_context_groups:[]}: {})});
 const original_request=request(false),next=request(true),claim={text:'The Board met.',references:[selection(0)]};
 const original_output={schema:original_request.output_contract.schema,request_id:original_request.request_id,proposed_claims:[{event_id:'event',title:claim,summary:[{...claim,detail_section:'discussion',card_role:'BOARD_POINT',term_label:null}],detail:{discussion:[],advice:[],decisions:[],terms:[],follow_up:[]},limitations:[]}]};
 const body={schema:'reviewed-reading-membership-rebind/1',original_request_id:original_request.request_id,original_output_id:contentId('reviewed-reading-original-output',original_output),request_id:next.request_id,event_ids:['event'],added_record_ids:['record1'],rationale:'Source-reviewed attendance does not change this meeting summary.',reviewer_kind:'INDEPENDENT_AGENT_SOURCE_REVIEW',human_acceptance:false,fact_acceptance:false};
 const review=seal('reviewed-reading-membership-rebind','review_id',body);return {original_request,original_output,request:next,review,expected_review_id:review.review_id};
}
test('explicit membership rebind preserves original output and every claim while marking the derivation',()=>{
 const input=fixture(),before=structuredClone(input),r=rebind(input);assert.deepEqual(input,before);
 assert.deepEqual(r.output.proposed_claims,input.original_output.proposed_claims);assert.equal(r.provider_calls,0);assert.equal(r.claim_text_changed,false);
});
test('new membership review version refuses schema changes while retaining historical mapping behaviour',()=>{
 const legacy=fixture(true),mapped=rebind(legacy);assert.notEqual(mapped.original_request.schema,mapped.request.schema);
 const strict=structuredClone(legacy);strict.review.schema='reviewed-reading-membership-rebind/2';delete strict.review.review_id;strict.review.review_id=contentId('reviewed-reading-membership-rebind',strict.review);strict.expected_review_id=strict.review.review_id;
 assert.throws(()=>rebind(strict),/READING_MEMBERSHIP_SCHEMA_DOWNGRADE/);
});
test('strict reuse pins the complete original group and its allocation without increasing the account cap',()=>{
 const input=fixture(false,true),reseal=x=>{
  if(x.request.reading_budget){const budget=x.request.reading_budget.account;delete budget.budget_id;budget.budget_id=contentId('combined-reading-budget',budget);}
  delete x.request.request_id;x.request.request_id=contentId('combined-reading-generation-request',x.request);
  x.review.schema='reviewed-reading-membership-rebind/2';x.review.request_id=x.request.request_id;x.review.event_ids=x.request.event_ids;
  delete x.review.review_id;x.review.review_id=contentId('reviewed-reading-membership-rebind',x.review);x.expected_review_id=x.review.review_id;
 };
 input.request.reading_budget.account.event_allocations=structuredClone(input.original_request.reading_budget.account.event_allocations);input.request.reading_budget.account.totals=structuredClone(input.original_request.reading_budget.account.totals);input.request.reading_budget.batch=structuredClone(input.original_request.reading_budget.batch);reseal(input);rebind(input);
 for(const mutate of [x=>x.request.event_ids=[],x=>x.request.reading_budget.batch.summary_words++,x=>x.request.reading_budget.account.totals.card_words++,x=>x.request.reading_budget.account.event_allocations[0].detail_weight++]){
  const bad=structuredClone(input);mutate(bad);reseal(bad);assert.throws(()=>rebind(bad),/READING_MEMBERSHIP_(GROUP|BUDGET)_CHANGED/);
 }
});
test('reviewed membership quotation appends only the exact new member text and rejects stale or foreign changes',()=>{
 const input=fixture(),record=input.request.records.find(r=>r.record_ref.record_id==='record1');input.review.schema='reviewed-reading-membership-rebind/2';record.record_ref.concept_id='process.material_event';record.value={description:input.request.evidence_bank[0].quotation,occurrence_scope:'MEETING_DETAIL'};
 input.request.events[0].members[1].record_ref=structuredClone(record.record_ref);delete input.request.request_id;input.request.request_id=contentId('combined-reading-generation-request',input.request);input.review.request_id=input.request.request_id;delete input.review.review_id;input.review.review_id=contentId('reviewed-reading-membership-rebind',input.review);input.expected_review_id=input.review.review_id;
 const membership_rebind=rebind(input),body={schema:'reviewed-membership-quotation/1',membership_derivation_id:membership_rebind.derivation_id,event_id:'event',record_ref:record.record_ref,evidence_span_ids:['proof'],section:'discussion',original_detail:null,quotation:record.value.description,removed_limitations:[],rationale:'Exact new source-backed meeting detail, no card changes.',reviewer_kind:'INDEPENDENT_AGENT_SOURCE_REVIEW',human_acceptance:false},review=seal('reviewed-membership-quotation','review_id',body);
 const apply=require('../lib/server/combined-reading-detail-correction').applyReviewedMembershipQuotation,result=apply({membership_rebind,review,expected_review_id:review.review_id});assert.equal(result.output.proposed_claims[0].detail.discussion[0].text,body.quotation);assert.deepEqual(result.output.proposed_claims[0].summary,input.original_output.proposed_claims[0].summary);
 for(const change of [r=>{r.quotation='The Board approved a merger.';},r=>{r.record_ref.record_id='foreign';},r=>{r.record_ref.selected_revision_id='stale';},r=>{r.original_detail={text:'Absent old paragraph',references:[]};},r=>{r.removed_limitations=['Not present'];}]){const bad=structuredClone(review);change(bad);delete bad.review_id;bad.review_id=contentId('reviewed-membership-quotation',bad);assert.throws(()=>apply({membership_rebind,review:bad,expected_review_id:bad.review_id}));}
});
test('changed value, source proof, removed original member, unreviewed addition and stale review refuse',()=>{
 for(const mutate of [x=>x.request.records[0].value.meeting_label='Different',x=>x.request.evidence_bank[0].quotation='Wrong source',x=>x.request.events[0].members.shift(),x=>x.review.added_record_ids=[],x=>x.expected_review_id='stale',x=>x.original_output.proposed_claims[0].title.text='Changed']){const x=fixture();mutate(x);assert.throws(()=>rebind(x));}
});
test('explicit advice reclassification moves only the exact same-source paragraph and retains its references',()=>{
 const input=fixture(),added=input.request.records.find(r=>r.record_ref.record_id==='record1');added.record_ref.concept_id='process.material_event';added.value={description:input.request.evidence_bank[0].quotation,occurrence_scope:'MEETING_DETAIL'};input.request.events[0].members[1].record_ref=structuredClone(added.record_ref);
 const adviser={...structuredClone(added),record_ref:{...added.record_ref,record_id:'adviser',selected_revision_id:'adviser-revision',concept_id:'adviser.advice'},value:{adviser_name:'Adviser',subject:'Financial analyses'}},reference={record_ref:adviser.record_ref,evidence_span_ids:['proof']},oldParagraph={text:'The adviser provided financial analyses.',references:[reference]};
 for(const request of [input.original_request,input.request]){request.records.push(structuredClone(adviser));request.events[0].members.push(structuredClone(reference));delete request.request_id;request.request_id=contentId('combined-reading-generation-request',request);}
 input.original_output.request_id=input.original_request.request_id;input.original_output.proposed_claims[0].detail.advice.push(oldParagraph);
 input.review.schema='reviewed-reading-membership-rebind/2';input.review.original_request_id=input.original_request.request_id;input.review.request_id=input.request.request_id;input.review.original_output_id=contentId('reviewed-reading-original-output',input.original_output);delete input.review.review_id;input.review.review_id=contentId('reviewed-reading-membership-rebind',input.review);input.expected_review_id=input.review.review_id;
 const membership_rebind=rebind(input),body={schema:'reviewed-membership-quotation-advice-reclassification/1',membership_derivation_id:membership_rebind.derivation_id,event_id:'event',record_ref:added.record_ref,evidence_span_ids:['proof'],section:'discussion',original_section:'advice',original_detail:oldParagraph,quotation:added.value.description,removed_limitations:[],rationale:'Exact same-source paragraph reclassification; old adviser fact and references retained.',reviewer_kind:'INDEPENDENT_AGENT_SOURCE_REVIEW',human_acceptance:false};
 const apply=body=>{const review=seal('reviewed-membership-quotation','review_id',body);return require('../lib/server/combined-reading-detail-correction').applyReviewedMembershipQuotation({membership_rebind,review,expected_review_id:review.review_id});},result=apply(body),target=result.output.proposed_claims[0];
 assert.deepEqual(target.detail.advice,[]);assert.deepEqual(target.detail.discussion[0].references,[{record_ref:added.record_ref,evidence_span_ids:['proof']},reference]);assert.deepEqual(target.summary,input.original_output.proposed_claims[0].summary);assert.deepEqual(target.title,input.original_output.proposed_claims[0].title);assert.deepEqual(membership_rebind.original_output.proposed_claims[0].detail.advice,[oldParagraph]);
 for(const mutate of [r=>r.original_section='decisions',r=>r.section='advice',r=>r.original_detail.text='Changed',r=>r.original_detail.references[0].record_ref.record_id='foreign',r=>r.quotation='Changed source',r=>r.schema='reviewed-membership-quotation/1']){const bad=structuredClone(body);mutate(bad);assert.throws(()=>apply(bad));}
 const nearby=structuredClone(input),span={...nearby.request.evidence_bank[0],evidence_span_id:'nearby-proof',end_byte:13,quotation:'The Board met'};
 for(const request of [nearby.original_request,nearby.request]){request.evidence_bank.push(structuredClone(span));request.records.find(r=>r.record_ref.record_id==='adviser').selected_evidence_span_ids=['nearby-proof'];request.events[0].members.find(r=>r.record_ref.record_id==='adviser').evidence_span_ids=['nearby-proof'];delete request.request_id;request.request_id=contentId('combined-reading-generation-request',request);}
 nearby.original_output.request_id=nearby.original_request.request_id;nearby.original_output.proposed_claims[0].detail.advice[0].references[0].evidence_span_ids=['nearby-proof'];nearby.review.original_request_id=nearby.original_request.request_id;nearby.review.request_id=nearby.request.request_id;nearby.review.original_output_id=contentId('reviewed-reading-original-output',nearby.original_output);delete nearby.review.review_id;nearby.review.review_id=contentId('reviewed-reading-membership-rebind',nearby.review);nearby.expected_review_id=nearby.review.review_id;
 const nearbyRebound=rebind(nearby),nearbyBody={...structuredClone(body),membership_derivation_id:nearbyRebound.derivation_id,original_detail:nearby.original_output.proposed_claims[0].detail.advice[0]},nearbyReview=seal('reviewed-membership-quotation','review_id',nearbyBody);
 assert.throws(()=>require('../lib/server/combined-reading-detail-correction').applyReviewedMembershipQuotation({membership_rebind:nearbyRebound,review:nearbyReview,expected_review_id:nearbyReview.review_id}),/MEMBERSHIP_QUOTATION_DIFFERENT_SOURCE/);
});
test('anchor value equality is checked even when a structurally valid request does not repeat it among members',()=>{
 const x=fixture(),member=structuredClone(x.request.events[0].members[1]),record=structuredClone(x.request.records[1]);
 x.original_request.records.push(structuredClone(record));x.original_request.events[0].members=[structuredClone(member)];
 const extra=structuredClone(member);extra.record_ref.record_id='record2';extra.record_ref.selected_revision_id='revision2';
 const extraRecord=structuredClone(record);extraRecord.record_ref=structuredClone(extra.record_ref);
 x.request.records.push(extraRecord);x.request.events[0].members=[member,extra];
 for(const row of [x.original_output.proposed_claims[0].title,...x.original_output.proposed_claims[0].summary])row.references=[structuredClone(member)];
 const resealRequest=q=>{delete q.request_id;q.request_id=contentId('combined-reading-generation-request',q);};
 resealRequest(x.original_request);x.original_output.request_id=x.original_request.request_id;
 x.request.records[0].value.meeting_date='2021-05-09';resealRequest(x.request);
 x.review.original_request_id=x.original_request.request_id;x.review.original_output_id=contentId('reviewed-reading-original-output',x.original_output);
 x.review.request_id=x.request.request_id;x.review.added_record_ids=['record2'];delete x.review.review_id;
 x.review.review_id=contentId('reviewed-reading-membership-rebind',x.review);x.expected_review_id=x.review.review_id;
 const validate=require('../lib/server/combined-reading-generation').validateCombinedReadingGeneration;
 validate(x.original_output,x.original_request);validate({...x.original_output,request_id:x.request.request_id},x.request);
 assert.throws(()=>rebind(x),/meeting_date/);
});
