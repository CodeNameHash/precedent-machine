'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const React=require('react'),{renderToStaticMarkup}=require('react-dom/server');
const {createRegisteredMeaningAnswerRuntime}=require('../lib/server/registered-combined-meaning-answer');
const {createRegisteredCombinedReadingSearchRuntime}=require('../lib/server/registered-combined-reading-search');
const {selectionOf,METSERA_COMBINED_READING_DOCUMENTS_20261017:registration}=require('../lib/server/registered-combined-reading-runtime');
const {prepareCheckedQuestion}=require('../lib/server/checked-search-questions');
const {CheckedQuestionResult,validateCheckedAnswer}=require('../components/storylines/SavedMeaningAnswer');
const {contentId}=require('../lib/storylines/phase0-analysis');
const catalogue=require('../server-data/metsera-checked-search-questions.json');
const index=require('../.extract-runs/combined-product-metsera-20260913/combined-search-versions/ad83d5678e45b3e4ad693ef863695bdfa9b46db8c9470b71754d94918fdbf396/search-index.json');
const selection=selectionOf(registration);
test('no-match uses the complete independently reviewed Background, not the related event as absence proof',async()=>{
  const runtime=createRegisteredMeaningAnswerRuntime(),query={index:index.index_id,example:'board-proposal-reasons'};
  const before=await runtime.answer(selection,query);
  const answer=await runtime.answer(selection,{...query,example:'party3-board-rejection'});
  assert.equal(answer.outcome,'NO_MATCH_IN_REVIEWED_BACKGROUND');assert.deepEqual(answer.source_passages.map(p=>p.source_index),[77]);
  assert.equal(answer.coverage.background_review.examined_source_units.length,95);
  assert.equal(answer.coverage.background_review.source_units_sha256,'a7562aea06af3cfd862cd7de42855a90a7913b28b53a8c13d4c25746128ad42f');
  assert.equal(answer.coverage.evidence_role,'RELATED_EVENT_NOT_ABSENCE_PROOF');assert.equal(answer.human_review,'NOT_REVIEWED');
  assert.match(answer.claim.text,/not a Board rejection/);assert.match(answer.qualification,/not a claim that no rejection ever occurred/);
  const metadata=await createRegisteredCombinedReadingSearchRuntime().metadata(selection);
  assert.equal(validateCheckedAnswer(answer,metadata,metadata.checkedQuestions.find(q=>q.id===answer.question_id)),answer);
  const html=renderToStaticMarkup(React.createElement(CheckedQuestionResult,{answer,styles:{}}));
  assert.match(html,/all 95 Background passages/);assert.match(html,/not proof of absence by itself/);
  assert.deepEqual(await runtime.answer(selection,query),before);
});
test('no-match refuses changes to uncited Background units even with a newly bound index',()=>{
  for(const change of [i=>{i.background_passages[0].text+=' Changed';},i=>{i.background_passages.pop();},
    i=>{i.background_passages[2]=i.background_passages[1];},i=>{[i.background_passages[1],i.background_passages[2]]=[i.background_passages[2],i.background_passages[1]];}]){
    const current=structuredClone(index),review=structuredClone(catalogue);change(current);
    delete current.index_id;current.index_id=contentId('combined-search-index',current);
    review.current_index_id=current.index_id;delete review.review_id;review.review_id=contentId('checked-search-questions',review);
    assert.throws(()=>prepareCheckedQuestion({catalogue:review,index:current,id:'party3-board-rejection',selection,link:event_id=>({event_id})}),/QUESTION_INVALID/);
  }
});
test('actual selected NDA gives an explicit negative, not an empty-search inference',async()=>{
  const metadata=await createRegisteredCombinedReadingSearchRuntime().metadata(selection);
  assert.deepEqual(metadata.checkedQuestions.map(row=>row.id),catalogue.questions.map(row=>row.id));
  const question=metadata.checkedQuestions.find(row=>row.id==='pfizer-nda-standstill');
  const answer=await createRegisteredMeaningAnswerRuntime().answer(selection,{index:index.index_id,example:question.id});
  assert.equal(answer.outcome,'EXPLICIT_NEGATIVE');assert.equal(validateCheckedAnswer(answer,metadata,question),answer);
  assert.deepEqual(answer.source_passages.map(p=>p.source_index),[1]);
  assert(answer.claim.evidence.some(span=>span.quotation.includes('None of these confidentiality agreements contained standstill provisions.')));
  assert(answer.claim.evidence.some(span=>span.quotation.includes('Pfizer on April 22, 2024')));
  assert.match(answer.claim.owning_events[0].href,/reading_revision=5da709/);
  assert.equal(answer.coverage.complete_source_examination,false);assert.equal(answer.delivery.provider_calls,0);
  const html=renderToStaticMarkup(React.createElement(CheckedQuestionResult,{answer,styles:{}}));
  assert.match(html,/Expressly stated/);assert.match(html,/Full cited Background/);assert.match(html,/unseen full contract/);
  assert.throws(()=>validateCheckedAnswer(answer,{...metadata,indexId:'changed'},question));
});
test('actual August 15 reason is undisclosed, not absent decision or imported August 16 rationale',async()=>{
  const answer=await createRegisteredMeaningAnswerRuntime().answer(selection,{index:index.index_id,example:'party1-aug15-reason'});
  assert.equal(answer.outcome,'REASON_NOT_DISCLOSED');assert.equal(answer.lineage.derived_from_finding_id,'m005');
  assert.deepEqual(answer.source_passages.map(p=>p.source_index),[25,26]);
  assert.match(answer.claim.text,/does not disclose a reason/);assert.doesNotMatch(answer.claim.text,/regulatory|termination fee/);
  assert.match(answer.qualification,/does not mean the Board had no reason/);
  assert.equal(answer.claim.owning_events.length,2);assert.equal(answer.delivery.provider_calls,0);
});
test('changed catalogue, source selection, unknown question and missing reason assessment are refused',()=>{
  const prepare=(review=catalogue,current=index,id='pfizer-nda-standstill')=>prepareCheckedQuestion({catalogue:review,index:current,id,selection,link:event_id=>({event_id,href:'/event/'+event_id})});
  const changed=structuredClone(catalogue);changed.questions[0].text='Yes';assert.throws(()=>prepare(changed),/QUESTION_INVALID/);
  const stale=structuredClone(index);stale.records[0].value={};assert.throws(()=>prepare(catalogue,stale),/QUESTION_INVALID/);
  assert.throws(()=>prepare(catalogue,index,'unknown'),/QUESTION_INVALID/);
  assert.throws(()=>prepare(catalogue,index,'party1-aug15-reason'),/QUESTION_INVALID/);
  const wrongSpan=structuredClone(catalogue);wrongSpan.questions[0].references[0].evidence_span_ids=['missing'];
  delete wrongSpan.review_id;wrongSpan.review_id=contentId('checked-search-questions',wrongSpan);
  assert.throws(()=>prepare(wrongSpan),/QUESTION_INVALID/);
});
