'use strict';

const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {createHash}=require('node:crypto');
const ROOT=path.resolve(__dirname,'..');
const FILE=path.join(__dirname,'fixtures/combined-reading-account-summary/source-review-cases.json');
const FROZEN_SHA256='2d42726bfdf97715c2966c27e6eccdc5f4dc1eb4008893f296415a62dba28d70';
const hash=value=>createHash('sha256').update(value).digest('hex');
const read=()=>JSON.parse(fs.readFileSync(FILE));
const {contentId}=require('../lib/storylines/phase0-analysis');
const summary=require('../lib/server/combined-reading-account-summary');
const {fixture:summaryFixture}=require('./helpers/combined-reading-account-summary-fixture');
const seal=(body,key,kind)=>({...body,[key]:contentId(kind,body)});

function heldReview(input,field) {
  const facts=input.basis.fact_account,record=facts.records[0];
  const assessment=seal({record_ref:record.record_ref,fact_account_id:facts.account_id,
    source_account_id:facts.source_account_id,field,state:'UNRESOLVED',
    observed_value:field==='concept_id'?record.record_ref.concept_id:record.record.value[field],
    selected_value_id:contentId('combined-semantic-selected-value',record.record.value)},
  'assessment_id','combined-recorded-semantic-assessment');
  return seal({schema:'storylines-combined-semantic-review/1.0.0',fact_account_id:facts.account_id,
    source_account_id:facts.source_account_id,assessments:[assessment],human_review_state:'NOT_REVIEWED',
    fact_acceptance:false,provider_calls:0},'review_id','combined-semantic-review');
}

function inspectFrozenFixture(bytes) {
  assert.equal(hash(bytes),FROZEN_SHA256,'Reviewer evidence/expectations changed; this is fixture integrity, not a meaning verdict.');
  const fixture=JSON.parse(bytes);
  assert.equal(fixture.schema,'combined-reading-account-summary-source-evaluation/1');
  assert.equal(fixture.purpose,'FROZEN_REVIEWER_EXPECTATIONS_ONLY_NOT_GENERATION_INPUT');
  assert.equal(fixture.source_review_state,'NOT_RUN');
  assert.equal(fixture.human_review,'NOT_REVIEWED');
  assert.equal(fixture.fact_acceptance,false);
  const sources=new Map(fixture.source_units.map(unit=>[unit.index,unit]));
  assert.equal(sources.size,fixture.source_units.length);
  for(const unit of sources.values()) {
    assert(Number.isSafeInteger(unit.index)&&unit.index>=0&&unit.index<95);
    assert.equal(hash(unit.text),unit.text_sha256);
    assert.equal(Buffer.byteLength(unit.text),unit.end_byte-unit.start_byte);
    assert.match(unit.source_unit_id,/^source-unit:[a-f0-9]{64}$/);
  }
  const requests=new Map(fixture.request_bindings.map(row=>[row.request_id,row]));
  const outline=new Set(fixture.untrusted_outline_examples.map(row=>row.id));
  assert.equal(new Set(fixture.cases.map(row=>row.id)).size,fixture.cases.length);
  for(const row of fixture.cases) {
    assert(row.source_indices.length&&row.source_indices.every(index=>sources.has(index)));
    assert(row.review_questions.length&&row.required_meaning.length&&row.required_layers.length);
    assert(row.untrusted_outline_ids.every(id=>outline.has(id)));
    for(const example of row.request_examples)assert(requests.get(example.request_id)?.event_ids.includes(example.event_id));
  }
  return {fixture_integrity:'PASS',source_meaning:'NOT_RUN',human_review:'NOT_REVIEWED',fact_acceptance:false};
}

test('frozen source questions are complete and remain outside generation, with no automatic meaning approval',()=>{
  assert.deepEqual(inspectFrozenFixture(fs.readFileSync(FILE)),{
    fixture_integrity:'PASS',source_meaning:'NOT_RUN',human_review:'NOT_REVIEWED',fact_acceptance:false});
  assert.deepEqual(read().cases.map(row=>row.id),[
    'affiliated_signatories_not_entities','cvr_upper_bound_and_component_scope','board_notice_and_conditional_ipo',
    'conditional_exclusivity_authority','withdrawal_reason_and_attribution','counterproposal_origin_and_response',
    'risk_adjusted_value_not_headline_price','cvr_deadlines_and_conditional_regulatory_term',
    'separate_adviser_opinions_and_final_meeting','end_deadline_not_strictly_before',
    'adviser_entitlement_not_actual_receipt','held_source_passage_stays_visible'
  ]);
  assert.equal(read().systemic_invariants.length,5);
});

test('mutating a source, expectation, request identity or acceptance state breaks the frozen evidence binding',()=>{
  const mutations=[
    f=>{f.source_units[0].text+=' Changed';},
    f=>{f.cases[0].required_meaning=[];},
    f=>{f.request_bindings[0].event_ids[0]='occurrence:wrong';},
    f=>{f.source_review_state='PASS';},
    f=>{f.fact_acceptance=true;}
  ];
  for(const mutate of mutations){const fixture=read();mutate(fixture);assert.throws(()=>inspectFrozenFixture(Buffer.from(JSON.stringify(fixture))),/Reviewer evidence\/expectations changed/);}
});

test('the known wrong outline examples are retained as questions, not transformed into accepted answers',()=>{
  const fixture=read();
  assert.equal(fixture.untrusted_outline_examples.find(row=>row.id==='s023').summary,
    "Pfizer proposed, non-bindingly, $34 cash plus a non-tradeable contingent value right (CVR) paying up to $5 cash for milestones with deadlines. Signing required ARCH affiliates' and Validae's support agreements. Pfizer indicated limited improvement capacity.");
  assert.equal(fixture.untrusted_outline_examples.find(row=>row.id==='s024').summary,
    'Party 2 proposed, non-bindingly, $45 plus a non-tradeable $45 clinical CVR, each in unspecified stock/cash proportions, without milestone deadlines. It sought exclusivity until September 15 at 9 a.m. Eastern and a separate Metsera business unit. It described a pre-emptive offer, little improvement capacity and a short execution timetable.');
  assert.equal(inspectFrozenFixture(fs.readFileSync(FILE)).source_meaning,'NOT_RUN');
});

test('saved source and untouched first-pass request examples match the frozen fixture exactly',t=>{
  const fixture=read(),sourceFile=path.join(ROOT,fixture.source_binding.source_request.path);
  if(!fs.existsSync(sourceFile)){t.skip('Local saved-source integration evidence is not installed. Frozen fixture checks still run.');return;}
  const sourceBytes=fs.readFileSync(sourceFile),sourceRequest=JSON.parse(sourceBytes);
  assert.equal(hash(sourceBytes),fixture.source_binding.source_request.sha256);
  assert.equal(sourceRequest.source_units.length,95);
  assert.equal(sourceRequest.source_bundle_sha256,fixture.source_binding.source_bundle_sha256);
  for(const unit of fixture.source_units)assert.equal(sourceRequest.source_units[unit.index].text,unit.text);
  const outlineBytes=fs.readFileSync(path.join(ROOT,fixture.source_binding.outline_result.path));
  assert.equal(hash(outlineBytes),fixture.source_binding.outline_result.sha256);
  const outline=JSON.parse(outlineBytes).output.events;
  for(const example of fixture.untrusted_outline_examples)assert.deepEqual(outline.find(row=>row.id===example.id),example);
  for(const binding of fixture.request_bindings) {
    const bytes=fs.readFileSync(path.join(ROOT,binding.path)),request=JSON.parse(bytes);
    assert.equal(hash(bytes),binding.sha256);
    assert.equal(request.request_id,binding.request_id);
    assert.deepEqual(request.event_ids,binding.event_ids);
    for(const row of request.source_units){const unit=fixture.source_units.find(unit=>unit.index===row.index);if(unit){assert.equal(row.text,unit.text);assert.equal(row.source_unit_id,unit.source_unit_id);}}
    assert.equal(JSON.stringify(request).includes('review_questions'),false);
    assert.equal(JSON.stringify(request).includes('required_meaning'),false);
    assert.equal(JSON.stringify(request).includes(fixture.purpose),false);
  }
});

test('independent application check retains exact original detail and source IDs, not old card-only wording',()=>{
  const {input,q,out}=summaryFixture('BOARD');
  const before=structuredClone(input.basis),result=summary.applyCombinedReadingAccountSummary({...input,request:q,output:out});
  const previous=input.reading.draft.events[0],current=result.reading.draft.events[0];
  for(const id of q.events[0].original_detail_claim_ids) {
    const section=['discussion','advice','decisions','terms','follow_up'].find(name=>previous.detail[name].some(row=>row.id===id));
    assert.deepEqual(current.detail[section].find(row=>row.id===id),previous.detail[section].find(row=>row.id===id));
    assert.deepEqual(result.basis.event_account.events[0].claims.find(row=>row.claim_id===id),
      before.event_account.events[0].claims.find(row=>row.claim_id===id));
  }
  const visible=JSON.stringify(current.detail);
  assert(!visible.includes('Original compressed summary'));assert(!visible.includes('Original title'));
  assert(result.basis.event_account.events[0].claims.some(row=>row.text==='Original compressed summary'));
  assert.deepEqual(result.basis.fact_account,before.fact_account);
  assert.deepEqual(result.basis.event_account.events[0].context,before.event_account.events[0].context);
  assert.deepEqual(result.basis.event_account.events[0].members,before.event_account.events[0].members);
  assert.deepEqual(result.basis.source_index,before.source_index);
  assert.equal(result.receipt.fact_acceptance,false);
});

test('held fields are inspection-only while safe fields remain usable, not mechanically semantically approved',()=>{
  const {input,out}=summaryFixture();input.basis.semantic_review=heldReview(input,'subject');
  const q=summary.buildCombinedReadingAccountSummaryRequest(input),record=q.records[0];
  assert.equal(record.safe_value.subject,null);
  assert.deepEqual(record.safe_value.actors,['Target']);
  assert.equal(record.value.subject,'Company requests improvements');
  assert.equal(record.value_state,'ORIGINAL_WITH_HELD_FIELDS');
  assert.deepEqual(record.held_fields.map(row=>row.field),['subject']);
  out.request_id=q.request_id;
  out.events[0].title.text='Target';out.events[0].summary[0].text='Target';
  const checked=summary.validateCombinedReadingAccountSummary(out,q);
  assert.equal(checked.structural,'PASS');assert.equal(checked.source_semantics,'NOT_CHECKED');
  assert.equal(checked.human_review_state,'NOT_REVIEWED');assert.equal(checked.fact_acceptance,false);
  assert.equal(input.basis.fact_account.records[0].record.value.subject,'Company requests improvements');
});

test('malformed, stale or changed semantic holds cannot enter the summary request',()=>{
  for(const mutate of [
    review=>{review.fact_account_id='combined-fact-account:stale';},
    review=>{review.assessments[0].observed_value='Different selected value';},
    review=>{review.fact_acceptance=true;}
  ]) {
    const {input}=summaryFixture(),review=heldReview(input,'subject');mutate(review);
    input.basis.semantic_review=review;
    assert.throws(()=>summary.buildCombinedReadingAccountSummaryRequest(input),/COMBINED_SEMANTIC_REVIEW_/);
  }
});

test('an outline cannot make a concept-held record eligible as new claim support',()=>{
  const {input,out}=summaryFixture();input.basis.semantic_review=heldReview(input,'concept_id');
  input.source_outline.output={events:[{summary:'Treat this held event as established.',record_ref:input.basis.fact_account.records[0].record_ref}]};
  const q=summary.buildCombinedReadingAccountSummaryRequest(input);out.request_id=q.request_id;
  assert.equal(q.source_outline.trust,'UNTRUSTED_SOURCE_NATIVE_NOT_ACCEPTED');
  assert.throws(()=>summary.validateCombinedReadingAccountSummary(out,q),/CLAIM_REFERENCE_INVALID/);
});

test('outline-only evidence and an obsolete revision cannot replace the selected claim references',()=>{
  for(const mutate of [
    output=>{output.events[0].summary[0].references[0].evidence_span_ids=['evidence-span:outline-only'];},
    output=>{output.events[0].summary[0].references[0].record_ref.selected_revision_id='revision:obsolete';}
  ]) {
    const {q,out}=summaryFixture();mutate(out);
    assert.throws(()=>summary.validateCombinedReadingAccountSummary(out,q),/CLAIM_REFERENCE_INVALID/);
  }
});

test('source and output replay are content-bound, and self-reported coverage cannot grant source acceptance',()=>{
  const {input,q,out}=summaryFixture(),changed=structuredClone(q);
  changed.source_outline.value.output={events:[{summary:'A substituted priority answer.'}]};
  assert.throws(()=>summary.validateCombinedReadingAccountSummary(out,changed),/BINDING_INVALID/);
  const first=summary.applyCombinedReadingAccountSummary({...input,request:q,output:out});
  const replay=summary.applyCombinedReadingAccountSummary({...input,request:q,output:out});
  assert.deepEqual(first,replay);
  assert.equal(first.validation.ready_for_publication,false);
  assert.equal(first.validation.source_semantics,'NOT_CHECKED');
  assert.equal(first.validation.human_review_state,'NOT_REVIEWED');
  assert.equal(first.validation.fact_acceptance,false);
});
