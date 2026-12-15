'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {contentId}=require('../lib/storylines/phase0-analysis');
const {prepareSourceQuotedAggregateCorrection:prepare}=require('../lib/server/source-quoted-aggregate-correction');
const seal=(kind,key,value)=>{const {[key]:ignored,...body}=value;return {...body,[key]:contentId(kind,body)};};
function fixture(concept='contact.event'){
 const text='Thereafter, Mr. A communicated the conclusions to Party B and Mr. C.';
 const source={source_unit_id:'source-unit:test',document_id:'a'.repeat(64),text,start_byte:0,end_byte:Buffer.byteLength(text),text_sha256:require('node:crypto').createHash('sha256').update(text).digest('hex')};
 const proof=require('../lib/storylines/phase1a-analysis').verifyQuotation(source,text);
 const value={contact_date:null,relative_time:'Thereafter',actors:['Mr. A','Party B','Mr. C'],contact_form:null,subject:'Conclusions',conditions:[],related_event_references:[{kind:'CANDIDATE',candidate_id:'candidate:prior',concept_id:'governance.decision',evidence_span_id:'evidence-span:prior'}]};
 const s={source_units:[source],candidates:[{candidate_id:'candidate:test',document_id:source.document_id,concept_id:concept,value,evidence:proof,review_state:'PROPOSED',disposition:'review_queue'}],revisions:[{candidate_id:'candidate:test',revision_id:'revision:test',proposed_value:structuredClone(value),review_state:'PROPOSED',disposition:'review_queue'}]};
 const candidate=s.candidates[0],revision=s.revisions[0],unit=s.source_units[0];candidate.concept_id=concept;
 s.analysis_run_id='analysis-run:test';s.admission_set_id='admission:test';
 s.documents=[{document_id:unit.document_id,canonical_sha256:unit.text_sha256}];s.section_manifest=seal('ordered-section-manifest','section_manifest_id',{admission_set_id:s.admission_set_id,document_id:unit.document_id,section_id:'background-section:test',start_byte:unit.start_byte,end_byte:unit.end_byte,units:[{source_unit_id:unit.source_unit_id,document_id:unit.document_id,start_byte:unit.start_byte,end_byte:unit.end_byte,text_sha256:unit.text_sha256}]});
 const snapshot=seal('analysis-snapshot','analysis_snapshot_id',s);
 const source_binding={analysis_snapshot_id:snapshot.analysis_snapshot_id,read_scope:{analysis_run_id:snapshot.analysis_run_id},document_id:unit.document_id,canonical_sha256:unit.text_sha256,background_range:{range_id:snapshot.section_manifest.section_id,range_key:'BACKGROUND',scope_role:'BACKGROUND',start_byte:unit.start_byte,end_byte:unit.end_byte,text_sha256:unit.text_sha256,source_unit_ids:[unit.source_unit_id]}};
 const fact_account=seal('combined-fact-account','account_id',{source_binding,records:[{record_ref:{record_id:candidate.candidate_id,concept_id:concept,selected_revision_id:revision.revision_id},record:{value:structuredClone(candidate.value)},checks:{model:{state:'UNRESOLVED'},human:{state:'NOT_REVIEWED'}}}]});
 const proposed_value={activity_kind:'CONTACTED',activity_description:candidate.evidence.quotation,reported_count:null,count_unit:'CONTACTS',count_qualifier:'UNKNOWN',period:'Thereafter',known_participants:['Mr. A','Party B','Mr. C'],conditions:[]};
 const review=seal('source-quoted-aggregate-review','review_id',{version:'source-quoted-aggregate-review/1',analysis_snapshot_id:snapshot.analysis_snapshot_id,fact_account_id:fact_account.account_id,candidate_id:candidate.candidate_id,revision_id:revision.revision_id,proposed_value,classification_review:{state:'PROPOSED_SOURCE_CLASSIFICATION',activity_kind:proposed_value.activity_kind,count_unit:proposed_value.count_unit,period:proposed_value.period,known_participants:proposed_value.known_participants,whole_quote_scope:'COMPLETE_ORIGINAL_PRIMARY_QUOTATION',count_state:'NOT_DISCLOSED'},rationale:'Full source reviewed: unknown count, literal scope and parties.',reviewer_kind:'PREPARING_AGENT_SOURCE_REVIEW',reference_treatment:'ORIGINAL_LINEAGE_ONLY_NO_ALIAS',human_acceptance:false});
 return {snapshot,fact_account,review,canonical_bytes:Buffer.from(text)};
}
function reseal(input){input.snapshot=seal('analysis-snapshot','analysis_snapshot_id',input.snapshot);input.fact_account.source_binding.analysis_snapshot_id=input.snapshot.analysis_snapshot_id;input.fact_account=seal('combined-fact-account','account_id',input.fact_account);input.review.analysis_snapshot_id=input.snapshot.analysis_snapshot_id;input.review.fact_account_id=input.fact_account.account_id;input.review=seal('source-quoted-aggregate-review','review_id',input.review);return input;}
test('quoted aggregate supports only bounded source concepts and preserves held originals and references',()=>{
 for(const concept of ['contact.event','process.material_event','meeting.occurrence']){const input=fixture(concept),before={...structuredClone(input),canonical_bytes:Buffer.from(input.canonical_bytes)},result=prepare(input);assert.deepEqual(input,before);assert.deepEqual(result.original_held_record,input.fact_account.records[0]);assert.equal(result.proposed_value.related_event_references,undefined);assert.equal(result.timeline_event,false);assert.equal(result.human_acceptance,false);assert.equal(result.application,false);assert.equal(result.independent_source_review,'PENDING');}
 assert.throws(()=>prepare(fixture('bid.submitted')),/SOURCE_CONCEPT/);
});
test('quoted aggregate refuses changed quotation, invented date/count/participant and reference aliasing',()=>{
 for(const mutate of [r=>{r.proposed_value.activity_description='A joint call occurred.';},r=>{r.proposed_value.period='January 5, 2021';},r=>{r.proposed_value.reported_count=2;r.proposed_value.count_qualifier='EXACT';},r=>{r.proposed_value.known_participants.push('Invented');},r=>{r.reference_treatment='SAME_CONCEPT_ALIAS';},r=>{r.proposed_value.related_event_references=[];}]){const input=fixture();mutate(input.review);assert.throws(()=>prepare(reseal(input)));}
});
test('quoted aggregate refuses omitted original conditions even with resealed classification',()=>{
 const input=fixture();for(const value of [input.snapshot.candidates[0].value,input.snapshot.revisions[0].proposed_value,input.fact_account.records[0].record.value])value.conditions=['Only if diligence completes.'];assert.throws(()=>prepare(reseal(input)),/LOST_CONDITIONS/);
});
test('quoted aggregate refuses stale revisions, changed source binding and unreviewed classification',()=>{
 for(const mutate of [i=>{i.review.revision_id='stale';},i=>{i.snapshot.source_units[0].text+='Changed';},i=>{i.snapshot.section_manifest.units=[];i.snapshot.section_manifest=seal('ordered-section-manifest','section_manifest_id',i.snapshot.section_manifest);},i=>{i.review.classification_review.state='SUPPORTED';},i=>{i.review.classification_review.activity_kind='DILIGENCE';},i=>{i.fact_account.records[0].checks.human.state='ACCEPTED';}]){const input=fixture();mutate(input);assert.throws(()=>prepare(reseal(input)));}
});
test('quoted aggregate admits source-literal coordinated participants and known form without weakening old helper',()=>{
 const input=fixture();input.snapshot.candidates[0].value.contact_form='meetings and consultations';input.snapshot.revisions[0].proposed_value.contact_form='meetings and consultations';input.fact_account.records[0].record.value.contact_form='meetings and consultations';assert.equal(prepare(reseal(input)).proposed_value.reported_count,null);
});
test('independently resealed foreign source account refuses despite identical original record',()=>{
 for(const mutate of [b=>{b.analysis_snapshot_id='analysis-snapshot:foreign';},b=>{b.read_scope.analysis_run_id='analysis-run:foreign';},b=>{b.document_id='b'.repeat(64);},b=>{b.canonical_sha256='c'.repeat(64);},b=>{b.background_range.end_byte++;},b=>{b.background_range.source_unit_ids=[];}]){
  const input=fixture();mutate(input.fact_account.source_binding);input.fact_account=seal('combined-fact-account','account_id',input.fact_account);input.review.fact_account_id=input.fact_account.account_id;input.review=seal('source-quoted-aggregate-review','review_id',input.review);assert.throws(()=>prepare(input));
 }
});
function selectedOriginalFixture(){
 const input=fixture();input.snapshot.revisions.push({...structuredClone(input.snapshot.revisions[0]),revision_id:'revision:later',prior_revision_id:'revision:test',proposed_value:{...structuredClone(input.snapshot.candidates[0].value),related_event_references:[]}});
 return reseal(input);
}
test('explicit original-base mode preserves later unselected revisions and strict legacy refusal',()=>{
 const input=selectedOriginalFixture();assert.throws(()=>prepare(input),/STALE_REVISION/);
 input.review.version='source-quoted-aggregate-original-base-review/1';reseal(input);const before=structuredClone(input.snapshot),result=prepare(input);
 assert.equal(result.prior_revision_id,'revision:test');assert.deepEqual(result.retained_later_revision_ids,['revision:later']);assert.equal(result.original_revision_selection,true);assert.deepEqual(input.snapshot,before);
 for(const mutate of [i=>{i.review.revision_id='revision:later';i.fact_account.records[0].record_ref.selected_revision_id='revision:later';},i=>{i.snapshot.revisions[0].proposed_value.subject='Edited original';},i=>{i.snapshot.candidates[0].value.subject='Edited original';i.snapshot.revisions[0].proposed_value.subject='Edited original';}]){const changed=selectedOriginalFixture();changed.review.version='source-quoted-aggregate-original-base-review/1';mutate(changed);assert.throws(()=>prepare(reseal(changed)));}
});
for(const originalBase of [false,true])test(`selection requires exact source context and separate independent review (original base ${originalBase})`,()=>{
 const input=originalBase?selectedOriginalFixture():fixture();if(originalBase){input.review.version='source-quoted-aggregate-original-base-review/1';reseal(input);}const correction=prepare(input),m=require('../lib/server/draft-correction-selection');
 const source_review={version:'ordered-source-repair-review/1',state:'SOURCE_REVIEWED_NOT_ACCEPTED',correction_id:correction.correction_id,request_digest:null,response_digest:null,reviewed_operations:[{candidate_id:correction.candidate_id,field:'source_quoted_aggregate',status:'SOURCE_SUPPORTED',evidence_span_ids:correction.evidence.map(e=>e.evidence_span_id),explanation:'Independent source review supports this whole-source activity and unknown count.'}],reviewer_kind:'INDEPENDENT_AGENT_SOURCE_REVIEW',human_acceptance:false,publication:false};
 const expected_review_id=contentId('draft-correction-source-review',source_review),args={snapshot:input.snapshot,correction,source_review,expected_review_id};
 assert.throws(()=>m.prepareDraftCorrectionSelection(args),/SOURCE_CONTEXT_REQUIRED/);
 const source_context={fact_account:input.fact_account,canonical_bytes:input.canonical_bytes};const selection=m.prepareDraftCorrectionSelection({...args,source_context});
 assert.deepEqual(selection.records[0].checks,{structural:'PASS',model:'NOT_CHECKED',human:'NOT_REVIEWED'});
 assert.deepEqual(m.verifyDraftCorrectionSelection({snapshot:input.snapshot,selection,expected_review_id,source_context}),selection);
 assert.throws(()=>m.verifyDraftCorrectionSelection({snapshot:input.snapshot,selection,expected_review_id,source_context:{...source_context,canonical_bytes:Buffer.from('Changed')}}));
});
