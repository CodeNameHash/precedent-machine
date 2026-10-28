'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {contentId}=require('../lib/storylines/phase0-analysis');
const {checkedOpinionAttachment:check}=require('../lib/server/reviewed-same-passage-opinion');
const sha=x=>require('node:crypto').createHash('sha256').update(x).digest('hex');
function seal(x){delete x.review.review_id;x.review.review_id=contentId('reviewed-same-passage-opinion',x.review);x.expected_review_id=x.review.review_id;return x;}
function fixture(){
 const text='The Board met. The meeting continued. Adviser gave an oral opinion, later confirmed in writing, subject to exclusions.';
 const source_unit={document_id:'doc',source_unit_id:'source-unit:'+sha('doc:0:'+Buffer.byteLength(text)),start_byte:0,end_byte:Buffer.byteLength(text),text,text_sha256:sha(text)};
 const ref=(id,concept_id)=>({record_id:id,concept_id,selected_revision_id:id+'revision',occurrence_id:id+'event'});
 const owner={record_ref:ref('meeting','meeting.occurrence'),evidence_span_ids:['opening']};
 const opinion={record_ref:ref('opinion','adviser.opinion'),evidence_span_ids:['spoken']};
 const value={opinion_form:'ORAL_CONFIRMED_IN_WRITING',delivery_state:'EXPRESSLY_DELIVERED',qualifications:['subject to exclusions']};
 const evidence=(id,start,end)=>({evidence_span_id:id,document_id:'doc',source_unit_id:source_unit.source_unit_id,start_byte:start,end_byte:end,quotation:text.slice(start,end)});
 const opening=evidence('opening',0,14),spoken=evidence('spoken',text.indexOf('Adviser'),text.length);
 const checks={structural:{state:'PASS'},model:{state:'NOT_CHECKED'},human:{state:'NOT_REVIEWED'}};
 const original_record_ref=ref('original','adviser.opinion');
 const fact_account={account_id:'facts',source_binding:{document_id:'doc',canonical_sha256:sha(text),background_range:{start_byte:0,end_byte:Buffer.byteLength(text),text_sha256:sha(text),source_unit_ids:[source_unit.source_unit_id]}},records:[{record_ref:owner.record_ref,selected_evidence_span_ids:['opening'],record:{value:{meeting_date:'October 28'}},checks},
  {record_ref:opinion.record_ref,selected_evidence_span_ids:['spoken'],record:{value},checks,draft_correction_lineage:{original_value:structuredClone(value),original_record_ref}}],evidence_catalog:[opening,spoken]};
 const event_account={event_account_id:'events',events:[{event_id:'meetingevent',anchor:owner,members:[],context:[]}]};
 return seal({fact_account,event_account,source_unit,canonical_bytes:Buffer.from(text),review:{schema:'reviewed-same-passage-opinion/1',fact_account_id:'facts',event_account_id:'events',source_unit:structuredClone(source_unit),reviewer_kind:'AGENT_SOURCE_REVIEW',human_acceptance:false,
  scope:'ORAL_PRESENTATION_ONLY_WRITTEN_CONFIRMATION_REMAINS_SUBSEQUENT',passage_review:'FULL_PASSAGE_CHECKED_NO_INTERVENING_MEETING_OR_DATE_HEADING',owner:structuredClone(owner),opinion:structuredClone(opinion),owner_value:{meeting_date:'October 28'},opinion_value:structuredClone(value),original_record_ref,
  event_id:'meetingevent',meeting_evidence_span_id:'opening',opinion_evidence_span_id:'spoken',meeting_evidence:structuredClone(opening),opinion_evidence:structuredClone(spoken)}});
}
test('exact same-passage oral opinion attachment preserves complete value and subsequent written confirmation',()=>{const x=fixture(),before=JSON.stringify(x);assert.equal(check(x).anchor.child_candidate_id,'opinion');assert.equal(JSON.stringify(x),before);});
test('competing meeting, changed qualification or proof, foreign source and stale review refuse',()=>{
 for(const mutate of [x=>x.fact_account.records.push({...structuredClone(x.fact_account.records[0]),record_ref:{...x.fact_account.records[0].record_ref,record_id:'second'}}),
  x=>x.fact_account.records[1].record.value.qualifications=[],x=>x.review.opinion_value.qualifications=[],x=>x.review.opinion_evidence.quotation='different',
  x=>x.source_unit.source_unit_id='foreign',x=>x.source_unit.text=x.source_unit.text.replace('exclusions','exceptions'),x=>x.review.passage_review=false,
  x=>x.review.scope='WRITTEN_DELIVERY_AT_MEETING',x=>x.fact_account.records[1].checks.model.state='UNRESOLVED',x=>x.event_account.events[0].members.push(x.review.opinion)]){
  const x=fixture();mutate(x);seal(x);assert.throws(()=>check(x));
 }
 const x=fixture();x.expected_review_id='stale';assert.throws(()=>check(x));
});
test('resealed intervening prose and scope changes cannot replace canonical passage',()=>{
 for(const mutate of [x=>{x.source_unit.text=x.source_unit.text.replace('continued','adjourned');x.source_unit.text_sha256=sha(x.source_unit.text);x.review.source_unit=structuredClone(x.source_unit);},
  x=>{x.canonical_bytes=Buffer.from(x.source_unit.text.replace('continued','adjourned'));},x=>{x.source_unit.end_byte--;x.review.source_unit=structuredClone(x.source_unit);},
  x=>x.fact_account.source_binding.background_range.source_unit_ids=[],x=>x.review.extra='unexpected',x=>x.fact_account.records[0].checks.human.state='ACCEPTED']){
  const x=fixture();mutate(x);seal(x);assert.throws(()=>check(x));
 }
});
const fs=require('node:fs'),path=require('node:path'),saved=path.resolve(__dirname,'../.extract-runs/tiffany-centerview-meeting-extension-20261019-v2');
test('actual Centerview attachment changes one membership and preserves all other event fields and source records',{skip:!fs.existsSync(path.join(saved,'extension.json'))},()=>{
 const read=f=>JSON.parse(fs.readFileSync(f)),next=read(path.join(saved,'extension.json')),basis=read(path.join(saved,'basis.json')),review=read(path.join(saved,'review.json'));
 const priorDir=path.resolve(saved,'../tiffany-centerview-deferred-extension-20261019'),prior=read(path.join(priorDir,'extension.json')),oldBasis=read(path.join(priorDir,'basis.json'));
 assert.deepEqual(basis.fact_account,oldBasis.fact_account);assert.equal(next.event_account.events.length,192);assert.deepEqual(next.changed_event_ids,[review.event_id]);
 for(const old of prior.event_account.events){const current=structuredClone(next.event_account.events.find(e=>e.event_id===old.event_id));
  if(old.event_id===review.event_id){assert.equal(current.members.length,old.members.length+1);current.members=current.members.filter(m=>m.record_ref.record_id!==review.opinion.record_ref.record_id);current.membership_id=old.membership_id;}assert.deepEqual(current,old);}
 const config=read(path.join(basis.correction_selection_directory,'config.json')),bundle=require('../lib/storylines/local-source-bundle').loadLocalSourceBundle({directory:config.product_directory});
 const args={fact_account:basis.fact_account,event_account:prior.event_account,source_unit:review.source_unit,canonical_bytes:bundle.readCanonicalBytes(),review,expected_review_id:review.review_id};
 assert.equal(check(args).opinion.record.value.opinion_form,'ORAL_CONFIRMED_IN_WRITING');
 assert.match(review.opinion_evidence.quotation,/subsequently confirmed/);assert.match(review.opinion_value.subject,/other than excluded shares/);
});
