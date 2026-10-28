'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {createHash}=require('node:crypto');
const {contentId}=require('../lib/storylines/phase0-analysis');
const api=require('../lib/server/combined-reading-account-summary');
const {reviseCombinedReadingSummary}=require('../lib/server/combined-reading-summary-revision');
const {fixture}=require('./helpers/combined-reading-account-summary-fixture');
const hash=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex');
const seal=body=>({...body,revision_id:contentId('reading-summary-text-revision',body)});
function input(){
  const f=fixture(),request=api.buildCombinedReadingAccountSummaryRequest({...f.input,output_mode:'EDIT_ONLY'});
  const original={schema:api.EDIT_OUTPUT_SCHEMA,request_id:request.request_id,events:f.out.events.map(e=>({event_id:e.event_id,outcome:'EDIT',
    title:{text:e.title.text,references:e.title.references.map(r=>({record_id:r.record_ref.record_id,evidence_span_ids:r.evidence_span_ids}))}}))};
  const body={schema:'reading-summary-text-revision/1',request_id:request.request_id,original_output_sha256:hash(original),
    edits:[{event_id:original.events[0].event_id,field:'title',summary_index:null,original_text:original.events[0].title.text,
      text:'Company seeks improved terms',rationale:'Preserve the actor and request without implying agreement.'}],
    reviewer_kind:'AGENT_SOURCE_REVIEW',human_review:'NOT_REVIEWED',fact_acceptance:false};
  return {request,original,body,revision:seal(body)};
}
test('source-reviewed wording revision preserves native output and exact references',()=>{
  const f=input(),before=structuredClone(f.original),result=reviseCombinedReadingSummary(f);
  assert.deepEqual(f.original,before);assert.deepEqual(result.output.events[0].title.references,before.events[0].title.references);
  assert.equal(result.output.events[0].title.text,f.body.edits[0].text);
  assert.equal(result.validation.ready_for_publication,false);assert.equal(result.receipt.fact_acceptance,false);
});
test('revision refuses stale output, unknown claims, changed references and invented acceptance',()=>{
  const f=input();
  assert.throws(()=>reviseCombinedReadingSummary({...f,original:{...f.original,extra:true}}),/INVALID/);
  for(const patch of [{human_review:'ACCEPTED'},{fact_acceptance:true},
    {edits:[{...f.body.edits[0],original_text:'different'}]},
    {edits:[{...f.body.edits[0],references:[]}]},
    {edits:[f.body.edits[0],f.body.edits[0]]},
    {edits:[{...f.body.edits[0],field:'summary',summary_index:0}]}]){
    assert.throws(()=>reviseCombinedReadingSummary({...f,revision:seal({...f.body,...patch})}));
  }
});
test('revised output must still satisfy the full account word limit',()=>{
  const f=input(),text=Array(500).fill('words').join(' ');
  const original=structuredClone(f.original);original.events[0].title.text=text;
  const body={...f.body,original_output_sha256:hash(original),edits:[{...f.body.edits[0],original_text:text,text:'Company requests terms'}]};
  assert.doesNotThrow(()=>reviseCombinedReadingSummary({...f,original,revision:seal(body)}));
  const long=structuredClone(f.original);
  long.events[0].summary=[{text:'x '.repeat(1500),references:long.events[0].title.references,
    detail_section:'discussion',card_role:'EVENT_POINT',term_label:null}];
  assert.throws(()=>reviseCombinedReadingSummary({...f,original:long,revision:seal({...f.body,
    original_output_sha256:hash(long),edits:[{...f.body.edits[0],text:'x '.repeat(1500)}]})}),/WORD_BUDGET_EXCEEDED/);
});
test('retained rows can be shortened or removed without changing the saved generation or detail',()=>{
  const f=input(),event=f.request.events[0],placement=event.placements.find(p=>p.card_role!=='NONE');
  const claim=event.claims.find(c=>c.claim_id===placement.claim_id);
  const original={schema:api.EDIT_OUTPUT_SCHEMA,request_id:f.request.request_id,
    events:[{event_id:event.event_id,outcome:'KEEP'}]};
  const body={...f.body,original_output_sha256:hash(original),edits:[{event_id:event.event_id,field:'summary',
    summary_index:0,original_text:claim.text,text:'Company requested terms.',rationale:'Retain the requested action.'}]};
  const changed=reviseCombinedReadingSummary({...f,original,revision:seal(body)});
  assert.deepEqual(changed.output.events[0].summary[0].references,claim.references.map(r=>({record_id:r.record_ref.record_id,evidence_span_ids:r.evidence_span_ids})));
  assert.equal(original.events[0].outcome,'KEEP');
  const removed=reviseCombinedReadingSummary({...f,original,revision:seal({...body,edits:[{...body.edits[0],text:null}]})});
  assert.deepEqual(removed.output.events[0].summary,[]);
  const source=fixture();
  const applied=api.applyCombinedReadingAccountSummary({...source.input,request:f.request,output:removed.output});
  for(const id of event.original_detail_claim_ids)
    assert(applied.basis.layout.events[0].claims.some(p=>p.claim_id===id));
});
