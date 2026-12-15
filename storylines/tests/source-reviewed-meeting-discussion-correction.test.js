'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const {contentId}=require('../lib/storylines/phase0-analysis');
const {verifyQuotation}=require('../lib/storylines/phase1a-analysis');
const {prepareSourceReviewedMeetingDiscussion:prepare}=require('../lib/server/source-reviewed-meeting-discussion-correction');
const seal=(kind,key,body)=>({...body,[key]:contentId(kind,body)});
function fixture(concept='adviser.advice',disposition='review_queue'){
  const text='On January 2, 2020, the Board met. The Board discussed with counsel the possible offer if financing became available.';
  const unit={document_id:'a'.repeat(64),source_unit_id:'source-unit:'+'b'.repeat(64),text,start_byte:0,end_byte:Buffer.byteLength(text),text_sha256:crypto.createHash('sha256').update(text).digest('hex')};
  const evidence=verifyQuotation(unit,'The Board discussed with counsel the possible offer if financing became available.');
  const meetingEvidence=verifyQuotation(unit,'On January 2, 2020, the Board met.');
  const ref={kind:'CANDIDATE',candidate_id:'candidate:meeting',concept_id:'meeting.occurrence',evidence_span_id:meetingEvidence.evidence_span_id};
  const base={relative_time:null,subject:'Possible offer'};
  const value=concept==='adviser.advice'?{...base,advice_date:'January 2, 2020',adviser:'counsel',recipient:'The Board',disclosed_substance:null,meeting_reference:ref}
    :{...base,event_date:'January 2, 2020',actors:['The Board'],description:evidence.quotation,conditions:['if financing became available'],related_event_references:[ref]};
  const candidate={candidate_id:'candidate:original',concept_id:concept,value,document_id:unit.document_id,source_unit_id:unit.source_unit_id,evidence,review_state:'PROPOSED',disposition};
  const meeting={candidate_id:'candidate:meeting',concept_id:'meeting.occurrence',value:{meeting_date:'January 2, 2020',meeting_label:'Board meeting'},document_id:unit.document_id,source_unit_id:unit.source_unit_id,evidence:meetingEvidence,review_state:'PROPOSED',disposition:'resolved'};
  const revision={revision_id:'revision:original',candidate_id:candidate.candidate_id,proposed_value:value,review_state:'PROPOSED',disposition};
  const snapshot=seal('analysis-snapshot','analysis_snapshot_id',{candidates:[candidate,meeting],revisions:[revision],source_units:[unit]});
  const proposed={event_date:'January 2, 2020',relative_time:null,actors:['The Board','counsel'],subject:'Possible offer',description:evidence.quotation,conditions:value.conditions||[],related_event_references:[],proposal_response_category:null,proposal_response_stated_reason:null,occurrence_scope:'MEETING_DETAIL',meeting_reference:ref};
  const review=seal('meeting-discussion-source-review','review_id',{version:'meeting-discussion-source-review/1',analysis_snapshot_id:snapshot.analysis_snapshot_id,candidate_id:candidate.candidate_id,revision_id:revision.revision_id,meeting_candidate_id:meeting.candidate_id,description_citations:[{source_unit_id:unit.source_unit_id,quotation:evidence.quotation}],actors:proposed.actors,proposed_value:proposed,rationale:'Exact jointly attributed discussion, not a decision.',reviewer_kind:'AGENT_WHOLE_VALUE_SOURCE_REVIEW',human_acceptance:false});
  return {snapshot,review};
}
function changeReview(input,change){const next=structuredClone(input);change(next.review);delete next.review.review_id;next.review.review_id=contentId('meeting-discussion-source-review',next.review);return next;}
function timeLabelFixture(intervening=false){
 const input=fixture(),s=input.snapshot,c=s.candidates[0],m=s.candidates[1],u=s.source_units[0];
 const opener='On the afternoon of January 2, 2020, the Board met.',other='The Board then held a separate meeting.';
 u.text=opener+' '+(intervening?other+' ':'')+c.evidence.quotation;u.end_byte=Buffer.byteLength(u.text);u.text_sha256=crypto.createHash('sha256').update(u.text).digest('hex');
 c.evidence=verifyQuotation(u,c.evidence.quotation);m.evidence=verifyQuotation(u,opener);m.value.meeting_date='January 2, 2020, afternoon';c.value.relative_time='During the afternoon Board meeting';c.value.meeting_reference.evidence_span_id=m.evidence.evidence_span_id;
 s.revisions[0].proposed_value=structuredClone(c.value);s.revisions.push({revision_id:'revision:meeting',candidate_id:m.candidate_id,proposed_value:structuredClone(m.value),review_state:'PROPOSED',disposition:'resolved'});
 if(intervening)s.candidates.push({...structuredClone(m),candidate_id:'candidate:other-meeting',evidence:verifyQuotation(u,other)});
 delete s.analysis_snapshot_id;s.analysis_snapshot_id=contentId('analysis-snapshot',s);
 return changeReview(input,r=>{r.version='meeting-discussion-time-label-source-review/1';r.analysis_snapshot_id=s.analysis_snapshot_id;r.meeting_revision_id='revision:meeting';r.meeting_value=structuredClone(m.value);r.proposed_value.relative_time=c.value.relative_time;r.proposed_value.meeting_reference=structuredClone(c.value.meeting_reference);});
}
test('explicit time-label compatibility requires exact same owner and source, not a shared calendar date',()=>{
 const input=timeLabelFixture(),before=structuredClone(input),correction=prepare(input);assert.equal(correction.version,'source-reviewed-meeting-discussion-time-label-correction/1');assert.equal(correction.proposed_value.event_date,'January 2, 2020');assert.deepEqual(input,before);
 const source_review={version:'ordered-source-repair-review/1',state:'SOURCE_REVIEWED_NOT_ACCEPTED',correction_id:correction.correction_id,request_digest:null,response_digest:null,reviewed_operations:[{candidate_id:correction.candidate_id,field:'meeting_discussion',status:'SOURCE_SUPPORTED',evidence_span_ids:correction.evidence.map(e=>e.evidence_span_id),explanation:'Exact owner source and existing reference identify this afternoon meeting.'}],reviewer_kind:'INDEPENDENT_AGENT_SOURCE_REVIEW',human_acceptance:false,publication:false},selectionApi=require('../lib/server/draft-correction-selection'),expected_review_id=contentId('draft-correction-source-review',source_review);
 const selection=selectionApi.prepareDraftCorrectionSelection({snapshot:input.snapshot,correction,source_review,expected_review_id});assert.deepEqual(selectionApi.verifyDraftCorrectionSelection({snapshot:input.snapshot,selection,expected_review_id}),selection);
 assert.throws(()=>prepare(timeLabelFixture(true)),/DISCUSSION_INTERVENING_MEETING/);
 for(const mutate of [x=>{x.snapshot.candidates[0].value.relative_time='During the morning Board meeting';x.snapshot.revisions[0].proposed_value=structuredClone(x.snapshot.candidates[0].value);x.review.proposed_value.relative_time=x.snapshot.candidates[0].value.relative_time;},x=>{x.review.meeting_revision_id='revision:stale';},x=>{x.review.meeting_value.meeting_date='January 2, 2020, morning';},x=>{x.review.proposed_value.event_date='January 2, 2020, afternoon';}]){
  const bad=timeLabelFixture();mutate(bad);delete bad.snapshot.analysis_snapshot_id;bad.snapshot.analysis_snapshot_id=contentId('analysis-snapshot',bad.snapshot);bad.review.analysis_snapshot_id=bad.snapshot.analysis_snapshot_id;delete bad.review.review_id;bad.review.review_id=contentId('meeting-discussion-source-review',bad.review);assert.throws(()=>prepare(bad));
 }
 const legacy=changeReview(input,r=>{r.version='meeting-discussion-source-review/1';delete r.meeting_revision_id;delete r.meeting_value;});assert.throws(()=>prepare(legacy),/DISCUSSION_DATE_CHANGED/);
});
test('explicit withheld proposal version retains exact link only in lineage and refuses owner or field changes',()=>{
 const input=fixture('process.material_event','resolved'),s=input.snapshot,c=s.candidates[0],m=s.candidates[1];
 const bid={kind:'CANDIDATE',concept_id:'bid.proposal',candidate_id:'candidate:unproven-offer',evidence_span_id:'evidence-span:'+'e'.repeat(64)};
 c.value.related_event_references.push(bid);
 s.revisions[0].proposed_value=structuredClone(c.value);
 s.revisions.push({revision_id:'revision:meeting',candidate_id:m.candidate_id,proposed_value:structuredClone(m.value),review_state:'PROPOSED',disposition:'resolved'});
 delete s.analysis_snapshot_id;s.analysis_snapshot_id=contentId('analysis-snapshot',s);
 const reviewed=changeReview(input,r=>{r.version='meeting-discussion-withheld-proposal-source-review/1';r.analysis_snapshot_id=s.analysis_snapshot_id;r.withheld_references=[bid];r.reference_treatment='LINEAGE_ONLY_NO_PROPOSAL_IDENTITY';r.meeting_revision_id='revision:meeting';r.meeting_value=structuredClone(m.value);});
 const before=structuredClone(reviewed),result=prepare(reviewed);
 assert.deepEqual(result.proposed_value.related_event_references,[]);assert.deepEqual(result.withheld_reference_lineage,[bid]);assert.deepEqual(reviewed,before);
 for(const change of [r=>{r.meeting_revision_id='revision:stale';},r=>{r.meeting_value.meeting_label='Other meeting';},r=>{r.withheld_references=[];},r=>{r.withheld_references[0].candidate_id='candidate:other';},r=>{r.proposed_value.conditions=[];},r=>{r.proposed_value.related_event_references=[bid];},r=>{r.description_citations[0].quotation='Board approved.';}])assert.throws(()=>prepare(changeReview(reviewed,change)));
 const legacy=changeReview(reviewed,r=>{r.version='meeting-discussion-source-review/1';for(const key of ['withheld_references','reference_treatment','meeting_revision_id','meeting_value'])delete r[key];});
 assert.throws(()=>prepare(legacy),/DISCUSSION_UNSUPPORTED_VALUE_CHANGE/);
 const retained=changeReview(legacy,r=>{r.proposed_value.related_event_references=[bid];});assert.deepEqual(prepare(retained).proposed_value.related_event_references,[bid]);
 const review={version:'ordered-source-repair-review/1',state:'SOURCE_REVIEWED_NOT_ACCEPTED',correction_id:result.correction_id,request_digest:null,response_digest:null,reviewed_operations:[{candidate_id:result.candidate_id,field:'meeting_discussion',status:'SOURCE_SUPPORTED',evidence_span_ids:result.evidence.map(e=>e.evidence_span_id),explanation:'Meeting discussion supported without inferring an offer identity.'}],reviewer_kind:'INDEPENDENT_AGENT_SOURCE_REVIEW',human_acceptance:false,publication:false};
 const api=require('../lib/server/draft-correction-selection'),id=contentId('draft-correction-source-review',review),selection=api.prepareDraftCorrectionSelection({snapshot:s,correction:result,source_review:review,expected_review_id:id});
 assert.deepEqual(api.verifyDraftCorrectionSelection({snapshot:s,selection,expected_review_id:id}),selection);
});
test('explicit original-base review preserves later proposals and default stale refusal',()=>{
 const input=fixture('process.material_event','resolved');
 input.snapshot.revisions.push({...structuredClone(input.snapshot.revisions[0]),revision_id:'revision:later',prior_revision_id:'revision:original',proposed_value:{...input.snapshot.candidates[0].value,subject:'Unselected later subject'}});
 delete input.snapshot.analysis_snapshot_id;input.snapshot.analysis_snapshot_id=contentId('analysis-snapshot',input.snapshot);
 const legacy=changeReview(input,r=>{r.analysis_snapshot_id=input.snapshot.analysis_snapshot_id;});
 assert.throws(()=>prepare(legacy),/DISCUSSION_STALE_REVISION/);
 const explicit=changeReview(legacy,r=>{r.version='meeting-discussion-original-base-source-review/1';}),before=structuredClone(explicit);
 const correction=prepare(explicit);assert.deepEqual(correction.retained_later_revision_ids,['revision:later']);assert.deepEqual(explicit,before);
 for(const revision_id of ['revision:later','revision:unknown'])assert.throws(()=>prepare(changeReview(explicit,r=>{r.revision_id=revision_id;})));
 assert.throws(()=>prepare(changeReview(explicit,r=>{r.proposed_value.subject='Arbitrary stale value';})));
 const source_review={version:'ordered-source-repair-review/1',state:'SOURCE_REVIEWED_NOT_ACCEPTED',correction_id:correction.correction_id,request_digest:null,response_digest:null,reviewed_operations:[{candidate_id:correction.candidate_id,field:'meeting_discussion',status:'SOURCE_SUPPORTED',evidence_span_ids:correction.evidence.map(e=>e.evidence_span_id),explanation:'Original selected whole value independently reviewed.'}],reviewer_kind:'INDEPENDENT_AGENT_SOURCE_REVIEW',human_acceptance:false,publication:false};
 const selection=require('../lib/server/draft-correction-selection').prepareDraftCorrectionSelection({snapshot:explicit.snapshot,correction,source_review,expected_review_id:contentId('draft-correction-source-review',source_review)});
 assert.equal(selection.records[0].original_record_ref.selected_revision_id,'revision:original');assert.deepEqual(explicit,before);
});
test('separate reviewed route preserves review-queue and same-concept originals without accepting them',()=>{
  for(const args of [['adviser.advice','review_queue'],['process.material_event','resolved']]){
    const input=fixture(...args),before=structuredClone(input),output=prepare(input);
    assert.equal(output.target_concept_id,'process.material_event');assert.equal(output.proposed_value.occurrence_scope,'MEETING_DETAIL');
    assert.equal(output.human_acceptance,false);assert.equal(output.application,false);assert.deepEqual(input,before);
    assert(output.proposed_value.description.includes('if financing became available'));
  }
});
test('saved KCS original-selected discussion retains its later reference-only proposal',{skip:!require('fs').existsSync('.extract-runs/kcs-march16-discussion-corrections-20261019/0-selection.json')},()=>{
 const fs=require('fs'),read=p=>JSON.parse(fs.readFileSync(p));
 const snapshot=read('.extract-runs/kcs-candidate-source-review-attempt2-20261019/snapshot.json'),selection=read('.extract-runs/kcs-march16-discussion-corrections-20261019/0-selection.json'),before=structuredClone(snapshot);
 const verified=require('../lib/server/draft-correction-selection').verifyDraftCorrectionSelection({snapshot,selection,expected_review_id:selection.source_review_id});
 assert.deepEqual(verified,selection);assert.equal(selection.correction.version,'source-reviewed-meeting-discussion-original-base-correction/1');
 assert.deepEqual(selection.correction.retained_later_revision_ids,['revision:17c91f2bc81132792f74ebe929852657adf097ca874da1f8af2131de6b2c544c']);
 assert.equal(selection.records[0].original_record_ref.selected_revision_id,'revision:ef100752f704421a5dc547a2b8f2c5f551fae0e26a2c8b664e83c64f30adc48d');
 assert.deepEqual(snapshot,before);
});
test('saved KCS March16 application and extension preserve all unrelated records and events',{skip:!require('fs').existsSync('.extract-runs/kcs-march16-event-extension-20261019/extension.json')},()=>{
 const fs=require('fs'),read=p=>JSON.parse(fs.readFileSync(p)),old=read('.extract-runs/kcs-final-window-selected-20261019/application.json'),next=read('.extract-runs/kcs-march16-selected-20261019/application.json');
 const config=read('.extract-runs/kcs-march16-selected-20261019/config.json'),last=config.selections.slice(-5).map(r=>read(r.file)),targets=new Set(last.flatMap(s=>s.records.map(r=>r.original_record_ref.record_id)));
 assert.equal(targets.size,5);assert.equal(next.fact_account.records.length,532);let unchanged=0;
 for(const record of old.fact_account.records){if(targets.has(record.record_ref.record_id))continue;const expected=structuredClone(record);if(expected.history_reference)expected.history_reference.source_account_id=next.fact_account.source_account_id;assert.deepEqual(next.fact_account.records.find(r=>r.record_ref.record_id===record.record_ref.record_id),expected);unchanged++;}
 assert.equal(unchanged,527);assert.deepEqual(next.fact_account.held_records,old.fact_account.held_records);
 const extension=read('.extract-runs/kcs-march16-event-extension-20261019/extension.json');assert.equal(extension.event_account.events.length,180);assert.deepEqual(extension.new_event_ids,[]);assert.deepEqual(extension.changed_event_ids,['occurrence:d82d03e1b395f6bb3249294b964607ac72fa9af7285051030b225453fb20f46e']);
});
test('saved March16 whole-account title savings retain all prior details and the approved cap',{skip:!require('fs').existsSync('.extract-runs/kcs-march16-title-savings-20261019/receipt.json')},()=>{
 const fs=require('fs'),read=p=>JSON.parse(fs.readFileSync(p)),old=read('.extract-runs/kcs-march16-concise-reading-20261019-v2/reading.json'),next=read('.extract-runs/kcs-march16-title-savings-20261019/reading.json'),receipt=read('.extract-runs/kcs-march16-title-savings-20261019/receipt.json');
 assert.equal(receipt.title_only_events.length,2);assert.equal(next.draft.events.length,180);assert(next.draft.events.reduce((n,e)=>n+require('../lib/storylines/lawyer-reading-draft').cardWords(e.card),0)<=2400);
 for(const prior of old.draft.events){const current=next.draft.events.find(e=>e.id===prior.id);assert.deepEqual(current.date,prior.date);if(receipt.title_only_events.includes(prior.id))assert.deepEqual({...current.card,title:prior.card.title},prior.card);else assert.deepEqual(current.card,prior.card);for(const section of Object.keys(prior.detail))for(const row of prior.detail[section])assert(current.detail[section].some(v=>require('node:util').isDeepStrictEqual(v,row)));}
 assert.equal(receipt.provider_calls,0);assert.equal(receipt.human_acceptance,false);assert.equal(receipt.publication,false);
});
test('false decision, sole-adviser attribution, unsupported changes and omitted conditions refuse even after resealing review',()=>{
  const f=fixture();for(const change of [
    r=>{r.proposed_value.occurrence_scope='INDIVIDUAL_EVENT';r.proposed_value.meeting_reference=null;},
    r=>{r.proposed_value.description='The Board approved the offer.';},
    r=>{r.actors=['counsel'];r.proposed_value.actors=['counsel'];},
    r=>{r.proposed_value.conditions=['The offer was agreed'];},
    r=>{r.proposed_value.subject='Approved acquisition';},
    r=>{r.proposed_value.description=r.proposed_value.description.replace(' if financing became available','');},
    r=>{r.description_citations[0].quotation='The Board approved the offer.';}
  ])assert.throws(()=>prepare(changeReview(f,change)));
});
test('wrong meeting, changed source, stale revision and accepted/excluded parent refuse',()=>{
  const f=fixture();for(const change of [r=>{r.meeting_candidate_id='candidate:foreign';},r=>{r.revision_id='stale';},r=>{r.description_citations[0].source_unit_id='foreign';}])assert.throws(()=>prepare(changeReview(f,change)));
  for(const disposition of ['accepted','excluded'])assert.throws(()=>prepare(fixture('adviser.advice',disposition)));
  const changed=structuredClone(f);changed.snapshot.source_units[0].text='Changed source';assert.throws(()=>prepare(changed));
});
test('explicit selection rechecks the whole discussion and keeps draft check states',()=>{
  const {prepareDraftCorrectionSelection:select,verifyDraftCorrectionSelection:verify,prepareDraftReclassification}=require('../lib/server/draft-correction-selection');
  const input=fixture(),correction=prepare(input);
  const review={version:'ordered-source-repair-review/1',state:'SOURCE_REVIEWED_NOT_ACCEPTED',correction_id:correction.correction_id,request_digest:null,response_digest:null,
    reviewed_operations:[{candidate_id:correction.candidate_id,field:'meeting_discussion',status:'SOURCE_SUPPORTED',evidence_span_ids:correction.evidence.map(e=>e.evidence_span_id),explanation:'Exact joint discussion and conditional wording preserved.'}],reviewer_kind:'INDEPENDENT_AGENT_SOURCE_REVIEW',human_acceptance:false,publication:false};
  const reviewId=contentId('draft-correction-source-review',review);
  const selection=select({snapshot:input.snapshot,correction,source_review:review,expected_review_id:reviewId});
  assert.deepEqual(selection.records[0].checks,{structural:'PASS',model:'NOT_CHECKED',human:'NOT_REVIEWED'});
  assert.deepEqual(verify({snapshot:input.snapshot,selection,expected_review_id:reviewId}),selection);
  const changed=structuredClone(selection);changed.correction.proposed_value.actors=['counsel'];
  assert.throws(()=>verify({snapshot:input.snapshot,selection:changed,expected_review_id:reviewId}));
  assert.throws(()=>prepareDraftReclassification({snapshot:input.snapshot,candidate_id:correction.candidate_id,revision_id:correction.prior_revision_id,target_profile:correction.target_profile,target_concept_id:correction.target_concept_id,value:correction.proposed_value,citations:correction.evidence.map(({source_unit_id,quotation})=>({source_unit_id,quotation})),reason:'Must not loosen ordinary path'}));
});

test('saved Inphi October23 updates prepare as meeting details without clearing original advice uncertainty',{skip:!require('fs').existsSync('.extract-runs/inphi-oct23-report-reviews-20261019/case-0.json')},()=>{
 const fs=require('fs'),read=p=>JSON.parse(fs.readFileSync(p)),basis=read('.extract-runs/inphi-source-qualifications-preview-20261019/basis.json'),snapshot=basis.source_origin_snapshot;
 const original=structuredClone(snapshot);
 for(const n of [0,1]){
  const row=read('.extract-runs/inphi-oct23-report-reviews-20261019/case-'+n+'.json'),result=prepare({snapshot,review:row.review});
  assert.deepEqual(result,row.correction);assert.equal(row.original_record.checks.model.state,'UNRESOLVED');
  assert.equal(row.original_finding.evidence_state,'SUPPORTED');assert.equal(row.original_finding.concept_fit.state,'UNCERTAIN');
  assert.equal(result.original_value.substance_disclosure,'ADVICE_REPORTED_ONLY');assert.equal(result.original_value.disclosed_substance,null);
  assert.equal(result.proposed_value.occurrence_scope,'MEETING_DETAIL');assert.equal(result.proposed_value.proposal_response_category,null);
  assert.equal(result.proposed_value.description,row.review.description_citations.map(c=>c.quotation).join(' '));
  assert.equal(result.application,false);assert.equal(result.human_acceptance,false);
 }
 assert.deepEqual(snapshot,original);
});

test('saved Inphi report selection changes only two separately reviewed records and retains all other checks',{skip:!require('fs').existsSync('.extract-runs/inphi-oct23-reports-selected-20261019/source/application.json')},()=>{
 const fs=require('fs'),read=p=>JSON.parse(fs.readFileSync(p)),old=read('.extract-runs/inphi-sep17-contact-selected-20261019/source/application.json'),next=read('.extract-runs/inphi-oct23-reports-selected-20261019/source/application.json'),receipt=read('.extract-runs/inphi-oct23-reports-selected-20261019/source/receipt.json');
 const targets=new Set([0,1].map(n=>read('.extract-runs/inphi-oct23-report-reviews-20261019/case-'+n+'.json').correction.candidate_id));
 for(const before of old.fact_account.records){
  if(targets.has(before.record_ref.record_id)){
   const after=next.fact_account.records.filter(r=>r.draft_correction_lineage?.original_record_ref.record_id===before.record_ref.record_id);assert.equal(after.length,1);
   assert.equal(before.checks.model.state,'UNRESOLVED');assert.equal(after[0].record_ref.concept_id,'process.material_event');assert.equal(after[0].record.value.occurrence_scope,'MEETING_DETAIL');assert.equal(after[0].checks.human.state,'NOT_REVIEWED');
  }else{
   const expected=structuredClone(before);if(expected.history_reference)expected.history_reference.source_account_id=next.fact_account.source_account_id;
   assert.deepEqual(next.fact_account.records.find(r=>r.record_ref.record_id===before.record_ref.record_id),expected);
  }
 }
 assert.deepEqual(next.fact_account.held_records,old.fact_account.held_records);assert.equal(receipt.retained_negative_hold_count,22);assert.equal(receipt.human_acceptance,false);
});

test('saved Inphi report reading changes only October23 and preserves all98 other full readings and views',{skip:!require('fs').existsSync('.extract-runs/inphi-oct23-reports-final-reading-20261019/receipt.json')},()=>{
 const fs=require('fs'),read=p=>JSON.parse(fs.readFileSync(p)),prefix='.extract-runs/inphi-oct23-reports-final-reading-20261019/',prior='.extract-runs/inphi-source-qualifications-preview-20261019/';
 const receipt=read(prefix+'receipt.json'),next=read(prefix+'reading.json'),old=read(prior+'reading.json'),inverse=new Map(receipt.claim_mapping.map(([a,b])=>[b,a]));
 const restore=v=>typeof v==='string'?(inverse.get(v)||v):Array.isArray(v)?v.map(restore):v&&typeof v==='object'?Object.fromEntries(Object.entries(v).map(([k,x])=>[k,restore(x)])):v;
 const changed='occurrence:8a7c847a736389f3aa2bb777080c27f62debd0cc830ee270a4fb6f05e391275f';
 assert.equal(next.draft.events.length,99);assert.equal(receipt.unchanged_readings,98);
 for(const event of old.draft.events)if(event.id!==changed)assert.deepEqual(restore(next.draft.events.find(e=>e.id===event.id)),event);
 assert.deepEqual(restore(read(prefix+'basis.json').layout.views),read(prior+'basis.json').layout.views);
 const event=next.draft.events.find(e=>e.id===changed);assert(JSON.stringify(event).includes('Qatalyst Partners updated the Board on due diligence'));assert.equal(event.detail.advice.length,0);
 assert.equal(receipt.retained_negative_checks,22);assert.equal(receipt.human_acceptance,false);
});

test('registered Inphi reports retain prior reader, owned proposal history and matching source search',{skip:!require('fs').existsSync('.extract-runs/inphi-oct23-reports-compiled-20261019/compiled.json')},async()=>{
 const {registration,artifact}=require('../lib/server/registered-inphi-oct23-reading'),old=require('../lib/server/registered-inphi-source-qualifications-reading');
 const rt=require('../lib/server/registered-combined-reading-runtime');assert.deepEqual(rt.registeredReadingForRevision(old.registration.reading_revision),old.registration);assert.deepEqual(rt.registeredReadingForRevision(registration.reading_revision),registration);
 const selection=rt.selectionOf(registration),page=await rt.registeredCombinedReadingRuntime().readPage(selection);
 assert.equal(page.preview.draft.events.length,99);
 const saved=JSON.parse(require('fs').readFileSync('.extract-runs/inphi-oct23-reports-final-reading-20261019/reading.json'));
 // Counted UI labels can change; the pinned reading's source-bound card content cannot.
 assert.deepEqual(page.preview.draft.events.map(({id,card})=>({id,card})),saved.draft.events.map(({id,card})=>({id,card})));
 assert.equal(artifact.ownedProposalHistory.entries[0].record_id,old.artifact.ownedProposalHistory.entries[0].record_id);
 const search=require('../lib/server/registered-combined-reading-search').createRegisteredCombinedReadingSearchRuntime(),metadata=await search.metadata(selection);assert.equal(metadata.passageCount,76);
 const results=await search.search(selection,{mode:'search',index:metadata.indexId,q:'diligence',from:'2020-10-23',to:'2020-10-23'});assert(JSON.stringify(results).includes('8a7c847a736389f3aa2bb777080c27f62debd0cc830ee270a4fb6f05e391275f'));
 const matches=results.results.flatMap(row=>row.matched_records);assert.equal(matches.length,1);
 assert.equal(matches[0].record_ref.concept_id,'process.material_event');
 const fields=Object.fromEntries(matches[0].fields);
 assert.equal(fields.event_date,'2020-10-23');assert.deepEqual(fields.actors,['Qatalyst Partners','Inphi Board']);
 assert.equal(fields.occurrence_scope,'MEETING_DETAIL');
 assert.equal(fields.description,'Representatives of Qatalyst Partners provided the Inphi Board with an update on the status of the due diligence investigations conducted by Inphi and Marvell');
});
