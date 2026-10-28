'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const {contentId}=require('../lib/storylines/phase0-analysis');
const {verifyQuotation}=require('../lib/storylines/phase1a-analysis');
const seal=(kind,key,value)=>({...value,[key]:contentId(kind,value)});
function fixture(){
 const text='The Board declined both offers. Thereafter, Mr. A communicated the conclusions to Party B and Mr. C.';
 const unit={document_id:'a'.repeat(64),source_unit_id:'source-unit:'+'b'.repeat(64),text,start_byte:0,end_byte:Buffer.byteLength(text),text_sha256:crypto.createHash('sha256').update(text).digest('hex')};
 const evidence=verifyQuotation(unit,'Thereafter, Mr. A communicated the conclusions to Party B and Mr. C.'),other=verifyQuotation(unit,'The Board declined both offers.');
 const reference={kind:'CANDIDATE',candidate_id:'candidate:decision',concept_id:'governance.decision',evidence_span_id:other.evidence_span_id};
 const value={contact_date:null,relative_time:'Thereafter',actors:['Mr. A','Party B','Mr. C'],contact_form:null,subject:'Conclusions',conditions:[],related_event_references:[reference]};
 const candidate={candidate_id:'candidate:contact',concept_id:'contact.event',value,evidence,document_id:unit.document_id,source_unit_id:unit.source_unit_id,review_state:'PROPOSED',disposition:'resolved'};
 const revision={revision_id:'revision:contact',candidate_id:candidate.candidate_id,proposed_value:value,review_state:'PROPOSED',disposition:'resolved'};
 const snapshot=seal('analysis-snapshot','analysis_snapshot_id',{source_units:[unit],candidates:[candidate,{candidate_id:'candidate:decision',concept_id:'governance.decision',evidence:other}],revisions:[revision]});
 const proposed_value={activity_kind:'CONTACTED',activity_description:evidence.quotation,reported_count:null,count_unit:'CONTACTS',count_qualifier:'UNKNOWN',period:'Thereafter',known_participants:value.actors,conditions:[]};
 const review=seal('contact-activity-source-review','review_id',{version:'contact-activity-source-review/1',analysis_snapshot_id:snapshot.analysis_snapshot_id,candidate_id:candidate.candidate_id,revision_id:revision.revision_id,proposed_value,rationale:'Full source supports communication but not the number of contacts.',reviewer_kind:'AGENT_WHOLE_VALUE_SOURCE_REVIEW',human_acceptance:false});return {snapshot,review};
}
test('contact activity preserves exact wording, unknown count and reference lineage without a timeline event',()=>{
 const prepare=require('../lib/server/source-reviewed-contact-activity-correction').prepareSourceReviewedContactActivity;
 const input=fixture(),before=structuredClone(input),result=prepare(input);
 assert.equal(result.target_concept_id,'process.aggregate_activity');assert.equal(result.proposed_value.reported_count,null);
 assert.deepEqual(result.original_value.related_event_references,input.snapshot.candidates[0].value.related_event_references);
 assert.equal(result.proposed_value.related_event_references,undefined);assert.equal(result.application,false);assert.equal(result.human_acceptance,false);assert.deepEqual(input,before);
});
test('resealed invented count, date, participants, description and lost period refuse',()=>{
 const prepare=require('../lib/server/source-reviewed-contact-activity-correction').prepareSourceReviewedContactActivity;
 for(const mutate of [v=>{v.reported_count=2;v.count_qualifier='EXACT';},v=>{v.period='2020-09-02';},v=>{v.known_participants.push('Unknown');},v=>{v.activity_description='A joint call occurred.';},v=>{v.event_date='2020-09-02';},v=>{v.period=null;}]){
  const input=fixture();mutate(input.review.proposed_value);delete input.review.review_id;input.review.review_id=contentId('contact-activity-source-review',input.review);assert.throws(()=>prepare(input));
 }
});
test('explicit selection rederives source proof and remains unaccepted',()=>{
 const input=fixture(),correction=require('../lib/server/source-reviewed-contact-activity-correction').prepareSourceReviewedContactActivity(input);
 const m=require('../lib/server/draft-correction-selection');
 const source_review={version:'ordered-source-repair-review/1',state:'SOURCE_REVIEWED_NOT_ACCEPTED',correction_id:correction.correction_id,request_digest:null,response_digest:null,reviewed_operations:[{candidate_id:correction.candidate_id,field:'contact_activity',status:'SOURCE_SUPPORTED',evidence_span_ids:correction.evidence.map(e=>e.evidence_span_id),explanation:'Source supports communication activity, not count or exact date.'}],reviewer_kind:'INDEPENDENT_AGENT_SOURCE_REVIEW',human_acceptance:false,publication:false};
 const expected_review_id=contentId('draft-correction-source-review',source_review),selection=m.prepareDraftCorrectionSelection({snapshot:input.snapshot,correction,source_review,expected_review_id});
 assert.deepEqual(selection.records[0].checks,{structural:'PASS',model:'NOT_CHECKED',human:'NOT_REVIEWED'});
 assert.deepEqual(m.verifyDraftCorrectionSelection({snapshot:input.snapshot,selection,expected_review_id}),selection);
 const changed=structuredClone(selection);changed.correction.proposed_value.reported_count=2;assert.throws(()=>m.verifyDraftCorrectionSelection({snapshot:input.snapshot,selection:changed,expected_review_id}));
});
test('stale revision, changed source and changed original relationship proof refuse',()=>{
 const prepare=require('../lib/server/source-reviewed-contact-activity-correction').prepareSourceReviewedContactActivity;
 const stale=fixture();stale.review.revision_id='stale';delete stale.review.review_id;stale.review.review_id=contentId('contact-activity-source-review',stale.review);assert.throws(()=>prepare(stale));
 for(const mutate of [s=>{s.source_units[0].text='Changed';},s=>{s.candidates[0].value.contact_date='2020-09-02';s.revisions[0].proposed_value.contact_date='2020-09-02';},s=>{s.candidates[1].evidence.quotation='Unsupported';}]){
  const input=fixture();mutate(input.snapshot);delete input.snapshot.analysis_snapshot_id;input.snapshot.analysis_snapshot_id=contentId('analysis-snapshot',input.snapshot);input.review.analysis_snapshot_id=input.snapshot.analysis_snapshot_id;delete input.review.review_id;input.review.review_id=contentId('contact-activity-source-review',input.review);assert.throws(()=>prepare(input));
 }
});
module.exports={fixture};
