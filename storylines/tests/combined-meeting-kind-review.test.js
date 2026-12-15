'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),{createHash}=require('node:crypto');
const {contentId}=require('../lib/storylines/phase0-analysis');
const {prepareMeetingKindReview:prepare,validateMeetingKindReview:validate}=require('../lib/server/combined-meeting-kind-review');
const seal=(v,k,t)=>({...v,[k]:contentId(t,v)}),sha=b=>createHash('sha256').update(b).digest('hex');
function fixture(){
 const text='The chair met the chief executive to discuss a possible board role.',bytes=Buffer.from(text);
 const ref={record_id:'candidate:one',selected_revision_id:'revision:one',occurrence_id:'occurrence:one',record_kind:'DRAFT_PROPOSAL',concept_id:'meeting.occurrence'};
 const evidence={evidence_span_id:'evidence-span:one',source_unit_id:'source-unit:one',document_id:'document:one',start_byte:0,end_byte:bytes.length,quotation:text};
 const fact_account=seal({source_binding:{document_id:'document:one',canonical_sha256:sha(bytes),background_range:{start_byte:0,end_byte:bytes.length,text_sha256:sha(bytes),source_unit_ids:['source-unit:one']}},records:[{record_ref:ref,record:{value:{meeting_label:'Discussion about Board role'}},selected_evidence_span_ids:[evidence.evidence_span_id],checks:{structural:{state:'PASS'},model:{state:'NOT_CHECKED'}}}],evidence_catalog:[evidence]},'account_id','combined-fact-account');
 const event_account=seal({fact_account_id:fact_account.account_id,events:[{event_id:'occurrence:one',anchor:{record_ref:ref,evidence_span_ids:[evidence.evidence_span_id]}}]},'event_account_id','combined-event-account');
 return {fact_account,event_account,canonical_bytes:bytes,source_units:[{source_unit_id:evidence.source_unit_id,document_id:evidence.document_id,start_byte:0,end_byte:bytes.length,text}],classifications:[{event_id:'occurrence:one',record_ref:ref,classification:'NON_BOARD_MEETING',evidence:[{evidence_span_id:evidence.evidence_span_id,source_unit_id:evidence.source_unit_id,quotation:text}],rationale:'The disclosed event is a conversation between two people, not a meeting of the board.'}]};
}
test('source-checked meeting classification preserves original facts and evidence',()=>{
 const input=fixture(),before=JSON.stringify(input),review=prepare(input);
 assert.equal(validate({...input,review}).get('occurrence:one'),'EVENT');assert.equal(JSON.stringify(input),before);
 assert.equal(review.fact_acceptance,false);
});
test('classification refuses stale facts, changed source, foreign evidence and duplicate targets',()=>{
 for(const change of [x=>x.fact_account.records[0].record.value.meeting_label='Changed',x=>x.canonical_bytes[0]++,x=>x.classifications[0].evidence[0].quotation='Other',x=>x.classifications.push(structuredClone(x.classifications[0]))]){
  const input=fixture();change(input);assert.throws(()=>prepare(input));
 }
});
test('classification cannot bypass current model or semantic holds',()=>{
 const a=fixture();a.fact_account.records[0].checks.model.state='UNRESOLVED';
 delete a.fact_account.account_id;a.fact_account=seal(a.fact_account,'account_id','combined-fact-account');
 delete a.event_account.event_account_id;a.event_account.fact_account_id=a.fact_account.account_id;a.event_account=seal(a.event_account,'event_account_id','combined-event-account');
 assert.throws(()=>prepare(a),/MEETING_KIND_HELD/);
 const b=fixture();assert.throws(()=>prepare({...b,semantic_review:{assessments:[{record_ref:b.classifications[0].record_ref}]}}),/MEETING_KIND_SEMANTIC_HOLD/);
});
