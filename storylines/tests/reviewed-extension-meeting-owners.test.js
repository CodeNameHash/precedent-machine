'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const {contentId}=require('../lib/storylines/phase0-analysis');
const {reviewedMeetingReferences:checked}=require('../lib/server/extend-draft-correction-events');
const sha=x=>crypto.createHash('sha256').update(x).digest('hex');
function fixture(){
 const texts=['The board met.','It directed management to seek changes.'],canonical_bytes=Buffer.from(texts.join(''));
 let offset=0;const source_units=texts.map((text,i)=>{const row={source_unit_id:'unit'+i,document_id:'doc',start_byte:offset,end_byte:offset+Buffer.byteLength(text),text,text_sha256:sha(text)};offset=row.end_byte;return row;});
 const evidence_catalog=source_units.map((s,i)=>({evidence_span_id:'proof'+i,source_unit_id:s.source_unit_id,document_id:'doc',start_byte:s.start_byte,end_byte:s.end_byte,quotation:s.text}));
 const checks={structural:{state:'PASS'},model:{state:'NOT_CHECKED'},human:{state:'NOT_REVIEWED'}};
 const fact_account={account_id:'account',source_binding:{document_id:'doc',canonical_sha256:sha(canonical_bytes),background_range:{source_unit_ids:source_units.map(s=>s.source_unit_id)}},evidence_catalog,
  records:[{record_ref:{record_id:'child',concept_id:'governance.decision'},record:{value:{related_event_references:[]}},selected_evidence_span_ids:['proof1','proof0'],checks:structuredClone(checks)},
   {record_ref:{record_id:'owner',concept_id:'meeting.occurrence'},record:{value:{}},selected_evidence_span_ids:['proof0'],checks:structuredClone(checks)}]};
 const body={schema:'reviewed-extension-meeting-owners/1',fact_account_id:'account',preparation_id:'prior',reviewer_kind:'AGENT_SOURCE_REVIEW',human_review:'NOT_REVIEWED',fact_acceptance:false,
  entries:[{child_record_id:'child',owner_record_id:'owner',action_evidence_span_id:'proof1',meeting_evidence_span_id:'proof0',source_units:structuredClone(source_units),rationale:'The adjacent continuation expressly states the board direction.'}]};
 const review_id=contentId('reviewed-extension-meeting-owners',body);
 return {review:{review_id,...body},expected_review_id:review_id,fact_account,preparation_id:'prior',source_units,canonical_bytes};
}
function reseal(input){delete input.review.review_id;input.review.review_id=contentId('reviewed-extension-meeting-owners',input.review);input.expected_review_id=input.review.review_id;}
function negotiationFixture(){
 const input=fixture(),f=input.fact_account,doc='d'.repeat(64),unit='source-unit:'+'a'.repeat(64),ids=['evidence-span:'+'b'.repeat(64),'evidence-span:'+'c'.repeat(64)];
 input.source_units=[{source_unit_id:unit,document_id:doc,start_byte:0,end_byte:input.canonical_bytes.length,text:input.canonical_bytes.toString(),text_sha256:sha(input.canonical_bytes)}];
 Object.assign(f.source_binding,{document_id:doc,background_range:{source_unit_ids:[unit]}});
 f.evidence_catalog=f.evidence_catalog.map((e,i)=>({...e,evidence_span_id:ids[i],document_id:doc,source_unit_id:unit}));
 for(const row of f.records){row.record_ref.selected_revision_id='revision:'+row.record_ref.record_id;Object.assign(row.record,row.record_ref);row.selected_evidence_span_ids=row.selected_evidence_span_ids.map(id=>ids[Number(id.slice(-1))]);}
 f.records[0].selected_evidence_span_ids=[ids[1]];
 f.records[0].record.value.related_event_references=[{kind:'CANDIDATE',candidate_id:'negotiation',concept_id:'negotiation.event',evidence_span_id:ids[1]}];
 const record_ref={record_id:'negotiation',concept_id:'negotiation.event',selected_revision_id:'revision:negotiation'};
 f.records.push({record_ref,record:{...record_ref,value:{}},selected_evidence_span_ids:[ids[1]],checks:structuredClone(f.records[0].checks)});f.held_records=[];
 delete f.account_id;f.account_id=contentId('combined-fact-account',f);
 Object.assign(input.review,{schema:'reviewed-extension-meeting-owners/4',fact_account_id:f.account_id});
 Object.assign(input.review.entries[0],{action_evidence_span_id:ids[1],meeting_evidence_span_id:ids[0],source_units:structuredClone(input.source_units),single_meeting_passage_review:'FULL_PASSAGE_CHECKED_NO_INTERVENING_MEETING_OR_DATE_HEADING'});reseal(input);return input;
}
test('fourth owner review binds a checked negotiation and separately selected opening in one reviewed meeting passage',()=>{
 const input=negotiationFixture(),before=structuredClone(input.fact_account);assert.equal(checked(input).get('child').candidate_id,'owner');assert.deepEqual(input.fact_account,before);
 for(const mutate of [x=>delete x.review.entries[0].single_meeting_passage_review,
  x=>x.review.entries[0].single_meeting_passage_review='NOT_CHECKED',
  x=>x.fact_account.records[2].checks.model.state='UNRESOLVED',
  x=>x.fact_account.records[0].record.value.related_event_references[0].candidate_id='foreign',
  x=>x.fact_account.records[0].record.value.related_event_references[0].concept_id='bid.proposal',
  x=>x.fact_account.evidence_catalog[0].end_byte=x.fact_account.evidence_catalog[1].end_byte,
  x=>x.fact_account.records.push({...structuredClone(x.fact_account.records[1]),record_ref:{record_id:'second-meeting',concept_id:'meeting.occurrence'},selected_evidence_span_ids:[x.fact_account.evidence_catalog[1].evidence_span_id]})]){
  const bad=negotiationFixture();mutate(bad);delete bad.fact_account.account_id;bad.fact_account.account_id=contentId('combined-fact-account',bad.fact_account);bad.review.fact_account_id=bad.fact_account.account_id;reseal(bad);assert.throws(()=>checked(bad));
 }
});
test('sixth owner review attaches only a negotiation position to its unique same-passage meeting',()=>{
 const make=()=>{const x=negotiationFixture();x.fact_account.records[0].record_ref.concept_id='negotiation.event';x.fact_account.records[0].record.concept_id='negotiation.event';delete x.fact_account.account_id;x.fact_account.account_id=contentId('combined-fact-account',x.fact_account);x.review.fact_account_id=x.fact_account.account_id;x.review.schema='reviewed-extension-meeting-owners/6';reseal(x);return x;};
 const good=make(),before=structuredClone(good.fact_account);assert.equal(checked(good).get('child').candidate_id,'owner');assert.deepEqual(good.fact_account,before);
 for(const mutate of [x=>x.review.schema='reviewed-extension-meeting-owners/4',x=>x.fact_account.records[0].record_ref.concept_id='contact.event',x=>x.fact_account.records[1].record_ref.concept_id='contact.event',x=>delete x.review.entries[0].single_meeting_passage_review,x=>x.canonical_bytes[0]=0,x=>x.fact_account.records[2].checks.model.state='UNRESOLVED',x=>x.fact_account.records.push({...structuredClone(x.fact_account.records[1]),record_ref:{record_id:'other',concept_id:'meeting.occurrence'}})]){const bad=make();mutate(bad);delete bad.fact_account.account_id;bad.fact_account.account_id=contentId('combined-fact-account',bad.fact_account);bad.review.fact_account_id=bad.fact_account.account_id;reseal(bad);assert.throws(()=>checked(bad));}
});
function windowFixture(){
 const x=negotiationFixture(),f=x.fact_account,doc=f.source_binding.document_id;
 const texts=['The board met.','-1-','Table of Contents','It directed management to seek changes.'];let offset=0;
 x.source_units=texts.map((text,i)=>{const s={source_unit_id:'source-unit:'+String(i+1).repeat(64),document_id:doc,start_byte:offset,end_byte:offset+Buffer.byteLength(text),text,text_sha256:sha(text)};offset=s.end_byte;return s;});
 x.canonical_bytes=Buffer.from(texts.join(''));Object.assign(f.source_binding,{canonical_sha256:sha(x.canonical_bytes),background_range:{source_unit_ids:x.source_units.map(s=>s.source_unit_id)}});
 for(const [i,e]of f.evidence_catalog.entries()){const u=x.source_units[i===0?0:3];Object.assign(e,{source_unit_id:u.source_unit_id,start_byte:u.start_byte,end_byte:u.end_byte,quotation:u.text});}
 f.records[0].selected_evidence_span_ids.push(f.evidence_catalog[0].evidence_span_id);
 f.records[0].record.value.related_event_references[0].concept_id='bid.proposal';f.records[2].record_ref.concept_id='bid.proposal';f.records[2].record.concept_id='bid.proposal';
 delete f.account_id;f.account_id=contentId('combined-fact-account',f);
 Object.assign(x.review,{schema:'reviewed-extension-meeting-owners/5',fact_account_id:f.account_id});
 Object.assign(x.review.entries[0],{source_units:structuredClone(x.source_units),source_window_text:x.canonical_bytes.toString()});reseal(x);return x;
}
test('fifth owner review retains the full cross-page window without skipping intervening units',()=>{
 const x=windowFixture(),before=structuredClone(x.fact_account);assert.equal(checked(x).get('child').candidate_id,'owner');assert.deepEqual(x.fact_account,before);
 for(const mutate of [x=>x.review.entries[0].source_units.splice(1,1),x=>x.review.entries[0].source_window_text=x.review.entries[0].source_window_text.replace('Table of Contents','Another meeting'),
  x=>delete x.review.entries[0].single_meeting_passage_review,x=>x.review.entries[0].single_meeting_passage_review='NOT_CHECKED',x=>x.canonical_bytes[15]=0,
  x=>x.fact_account.records[0].selected_evidence_span_ids.pop(),x=>x.fact_account.records[2].checks.model.state='UNRESOLVED',
  x=>{const e={...x.fact_account.evidence_catalog[0],evidence_span_id:'evidence-span:'+'f'.repeat(64),source_unit_id:x.source_units[1].source_unit_id};x.fact_account.evidence_catalog.push(e);x.fact_account.records.push({...structuredClone(x.fact_account.records[1]),record_ref:{...x.fact_account.records[1].record_ref,record_id:'second'},selected_evidence_span_ids:[e.evidence_span_id]});}]){
  const bad=windowFixture();mutate(bad);delete bad.fact_account.account_id;bad.fact_account.account_id=contentId('combined-fact-account',bad.fact_account);bad.review.fact_account_id=bad.fact_account.account_id;reseal(bad);assert.throws(()=>checked(bad));
 }
 const old=windowFixture();old.review.schema='reviewed-extension-meeting-owners/3';delete old.review.entries[0].single_meeting_passage_review;delete old.review.entries[0].source_window_text;reseal(old);assert.throws(()=>checked(old));
});
test('source-reviewed membership binds the exact owner and cross-page action without changing factual references',()=>{
 const input=fixture(),before=structuredClone(input.fact_account),result=checked(input);
 assert.deepEqual(result.get('child'),{kind:'CANDIDATE',candidate_id:'owner',concept_id:'meeting.occurrence',evidence_span_id:'proof0'});
 assert.deepEqual(input.fact_account,before);
});
test('changed bytes, foreign proofs, ambiguous owners, held states and factual reference overrides refuse',()=>{
 for(const mutate of [x=>x.canonical_bytes[0]=0,x=>x.review.entries[0].owner_record_id='foreign',
  x=>x.review.entries[0].action_evidence_span_id='proof0',x=>x.review.entries[0].source_units.reverse(),
  x=>x.fact_account.records[0].selected_evidence_span_ids=['proof1'],
  x=>x.fact_account.records[0].record.value.related_event_references=[{kind:'CANDIDATE'}],
  x=>x.fact_account.records.push({...structuredClone(x.fact_account.records[1]),record_ref:{record_id:'other',concept_id:'meeting.occurrence'}}),
  x=>x.fact_account.records[1].checks.model.state='UNRESOLVED',x=>x.fact_account.records[0].checks.model.state='CONFLICTING',
  x=>x.fact_account.records[0].checks.human.state='ACCEPTED',x=>x.fact_account.evidence_catalog[1].quotation='Different action',
  x=>x.review.preparation_id='other',x=>x.review.entries.push(structuredClone(x.review.entries[0])),x=>x.deferred_record_ids=['child'],
  x=>x.fact_account.source_binding.background_range.source_unit_ids.splice(1,0,'omitted-unit')]){
  const input=fixture();mutate(input);reseal(input);assert.throws(()=>checked(input));
 }
 const stale=fixture();stale.expected_review_id='other';assert.throws(()=>checked(stale));
});
test('legacy process detail needs the explicit second owner-review version and still cannot override references',()=>{
 const input=fixture();input.fact_account.records[0].record_ref.concept_id='process.material_event';
 assert.throws(()=>checked(input));input.review.schema='reviewed-extension-meeting-owners/2';reseal(input);
 assert.equal(checked(input).get('child').candidate_id,'owner');
 input.fact_account.records[0].record.value.related_event_references=[{concept_id:'bid.proposal'}];assert.throws(()=>checked(input));
});
test('third owner-review version preserves checked bid references and refuses held or foreign targets',()=>{
 const input=fixture(),f=input.fact_account,doc='d'.repeat(64),ids=['evidence-span:'+'a'.repeat(64),'evidence-span:'+'b'.repeat(64)];
 for(const [i,unit]of input.source_units.entries()){unit.document_id=doc;unit.source_unit_id='source-unit:'+String(i+1).repeat(64);}
 f.source_binding.document_id=doc;f.source_binding.background_range.source_unit_ids=input.source_units.map(s=>s.source_unit_id);
 f.evidence_catalog=f.evidence_catalog.map((e,i)=>({...e,evidence_span_id:ids[i],document_id:doc,source_unit_id:input.source_units[i].source_unit_id}));
 for(const row of f.records){row.record_ref.selected_revision_id='revision:'+row.record_ref.record_id;Object.assign(row.record,row.record_ref);row.selected_evidence_span_ids=row.selected_evidence_span_ids.map(id=>ids[Number(id.slice(-1))]);}
 const ref={kind:'CANDIDATE',candidate_id:'bid',concept_id:'bid.proposal',evidence_span_id:ids[1]};
 f.records[0].record.value.related_event_references=[ref];
 const record_ref={record_id:'bid',concept_id:'bid.proposal',selected_revision_id:'revision:bid'};
 f.records.push({record_ref,record:{...record_ref,value:{}},selected_evidence_span_ids:[ids[1]],checks:structuredClone(f.records[0].checks)});f.held_records=[];
 delete f.account_id;f.account_id=contentId('combined-fact-account',f);
 input.review.schema='reviewed-extension-meeting-owners/3';input.review.fact_account_id=f.account_id;
 Object.assign(input.review.entries[0],{action_evidence_span_id:ids[1],meeting_evidence_span_id:ids[0],source_units:structuredClone(input.source_units)});reseal(input);
 const before=structuredClone(f);assert.equal(checked(input).get('child').candidate_id,'owner');assert.deepEqual(f,before);
 for(const mutate of [x=>x.fact_account.records[2].checks.model.state='UNRESOLVED',
  x=>x.fact_account.records[0].record.value.related_event_references[0].candidate_id='foreign',
  x=>x.fact_account.records[0].record.value.related_event_references[0].concept_id='meeting.occurrence']){
  const bad=structuredClone(input);bad.canonical_bytes=Buffer.from(input.canonical_bytes);mutate(bad);
  delete bad.fact_account.account_id;bad.fact_account.account_id=contentId('combined-fact-account',bad.fact_account);bad.review.fact_account_id=bad.fact_account.account_id;reseal(bad);assert.throws(()=>checked(bad));
 }
});
