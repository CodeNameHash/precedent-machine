'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {fixture}=require('./helpers/combined-reading-account-summary-fixture');
const summary=require('../lib/server/combined-reading-account-summary');
const {buildShortCardEditorInput,assertShortCardEditorInput}=require('../scripts/experiments/prepare-combined-short-card-editor.cjs');
function input(){
  const f=fixture(),request=summary.buildCombinedReadingAccountSummaryRequest({...f.input,output_mode:'EDIT_ONLY'}),event=request.events[0];
  const scope=summary.createCombinedReadingAccountSummaryScope(request,[event.event_id]);
  const output={schema:summary.SCOPED_OUTPUT_SCHEMA,request_id:request.request_id,scope_id:scope.scope_id,
    events:[{event_id:event.event_id,outcome:'EDIT',title:{text:'Company requests better terms',references:event.claims[0].references.map(r=>({record_id:r.record_ref.record_id,evidence_span_ids:r.evidence_span_ids}))}}]};
  return {request,scope_results:[{scope,output}],critique:[]};
}
test('short-card input keeps complete source and exact claim/reference banks, with baseline KEEP semantics',()=>{
  const options=input(),before=JSON.stringify(options),{input:result}=buildShortCardEditorInput(options);
  assert.equal(JSON.stringify(options),before);assert.deepEqual(result.source_units.map(r=>r.text),options.request.source_units.map(r=>r.text));
  assert.equal(result.events[0].proposed_draft.title.text,'Company requests better terms');
  assert.equal(result.events[0].original_title_claim_id,options.request.events[0].title_claim_id);
  assert(result.instructions.includes('KEEP means the ORIGINAL BASELINE'));assert(result.instructions.includes('NDA titles are "NDA signed"'));
  assert(result.instructions.includes('retain substantive title-only actions in the summary'));
  assert.deepEqual(result.output_contract,options.request.output_contract);
  assert.equal(result.claims.length,options.request.events[0].claims.length);
  for(const span of result.evidence_bank){const unit=result.source_units[span.source_index],original=options.request.evidence_bank.find(s=>s.evidence_span_id===span.evidence_span_id);
    assert.equal(Buffer.from(unit.text).subarray(span.start_byte-unit.start_byte,span.end_byte-unit.start_byte).toString(),original.quotation);}
  assert.equal(result.records[0].record_id,options.request.records[0].record_ref.record_id);
  assert.equal(Object.hasOwn(result.records[0],'value'),false);
  assertShortCardEditorInput(options,result);
  for(const mutate of [r=>r.source_units[0].text='changed',r=>r.claims[0].text='changed',r=>r.events[0].context_record_ids=['foreign'],
    r=>r.evidence_bank[0].quotation='changed',r=>r.records[0].selected_evidence_span_ids=[]]){
    const copy=structuredClone(result);mutate(copy);assert.throws(()=>assertShortCardEditorInput(options,copy));
  }
});
test('scoped draft inputs must cover every original event once without expanding citations',()=>{
  const options=input();assert.throws(()=>buildShortCardEditorInput({...options,scope_results:[]}),/INCOMPLETE/);
  assert.throws(()=>buildShortCardEditorInput({...options,scope_results:[...options.scope_results,...options.scope_results]}),/DUPLICATE/);
  options.scope_results[0].output.events[0].title.references[0].evidence_span_ids=['foreign'];assert.throws(()=>buildShortCardEditorInput(options));
});
test('critique is source/event-bound, not replacement claims or human acceptance',()=>{
  const options=input();options.critique=[{category:'TIMING',event_id:options.request.events[0].event_id,source_indices:[0],observation:'Check the stated deadline.'}];
  const result=buildShortCardEditorInput(options).input;
  assert.deepEqual(result.critique,options.critique);assert.equal(result.fact_acceptance,false);
  options.critique[0].source_indices=[999];assert.throws(()=>buildShortCardEditorInput(options),/CRITIQUE_BINDING/);
});
test('held-field masks and non-default meaning checks remain, with no original held value',()=>{
  const options=input(),record=options.request.records[0],{contentId}=require('../lib/storylines/phase0-analysis');
  record.value.actors=['UNSAFE ORIGINAL ACTOR'];record.value_state='ORIGINAL_WITH_HELD_FIELDS';
  record.held_fields=[{field:'actors',issue:'The individual actor is not established.'}];record.safe_value={...record.value,actors:null};
  const {request_id,...body}=options.request;options.request={...body,request_id:contentId('combined-reading-account-summary-request',body)};
  const scope=summary.createCombinedReadingAccountSummaryScope(options.request,[options.request.events[0].event_id]);
  options.scope_results[0].scope=scope;options.scope_results[0].output.request_id=options.request.request_id;options.scope_results[0].output.scope_id=scope.scope_id;
  const result=buildShortCardEditorInput(options).input;
  assert.deepEqual(result.records[0].held_fields,record.held_fields);assert.deepEqual(result.records[0].safe_value,record.safe_value);
  assert(!JSON.stringify(result).includes('UNSAFE ORIGINAL ACTOR'));
  assert.deepEqual(result.records[0].checks,record.checks);
  result.records[0].safe_value.actors=['Invented actor'];assert.throws(()=>assertShortCardEditorInput(options,result));
});
