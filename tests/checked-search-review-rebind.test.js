'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {contentId}=require('../lib/storylines/phase0-analysis');
const {prepareCheckedSearchReviewReuse}=require('../lib/server/checked-search-review-rebind');
const read=file=>JSON.parse(fs.readFileSync(path.join(__dirname,'..',file)));
let saved;
function fixture(){
  if(saved)return structuredClone(saved);
  const parent_index=read('.extract-runs/combined-product-metsera-20260913/combined-search-versions/ad83d5678e45b3e4ad693ef863695bdfa9b46db8c9470b71754d94918fdbf396/search-index.json');
  const reading=read('.extract-runs/metsera-board-clarity-final-20261018/previews/559898e11d1edd93dd4f004841e0ac1d8744e700d649e76e6f0effaf1024e1b0.json');
  const current_index=require('../lib/server/combined-reading-search').loadLocalCombinedSearch(
    require('../server-data/metsera-board-clarity-search-binding.json').preparation_id).index;
  const view=(index,reading)=>({sourceMode:'shared',revision:reading.revision,draft:reading.draft,
    factAccountId:index.fact_account_id,sourceAccountId:index.source_account_id,eventAccountId:index.event_account_id});
  const parent=read('.extract-runs/combined-product-metsera-20260913/lawyer-reading-previews/5da709e4e4675dd48b80faea828eeb3836526c16cd25a71463a52d53dd101b29.json');
  saved={parent_index,current_index,parent_preview:view(parent_index,parent),preview:view(current_index,reading),
    answer_input:require('../scripts/experiments/prepare-current-metsera-meaning-answer.cjs').loadCheckedInputs({directory:path.resolve(__dirname,'..')}),
    catalogue:read('server-data/metsera-checked-search-questions.json'),supplement:read('server-data/metsera-checked-search-supplements.json')};
  return structuredClone(saved);
}
test('final Board summary reuses all three exact questions and Sep21 assessment without changing old bindings',()=>{
  const input=fixture(),before=JSON.stringify(input),result=prepareCheckedSearchReviewReuse(input);
  assert.equal(result.receipt.question_checks.length,3);assert.equal(result.receipt.source_count,95);
  assert.equal(result.receipt.selected_record_count,348);assert.equal(result.receipt.fact_acceptance,false);
  for(const [value,prior]of [[result.catalogue,input.catalogue],[result.supplement,input.supplement]]){
    const restored={...value,current_index_id:prior.current_index_id,review_id:prior.review_id};assert.deepEqual(restored,prior);}
  assert.equal(JSON.stringify(input),before);
});
test('source, value, actor, ownership, held and original claim changes refuse reuse even after resealing',()=>{
  for(const mutate of [i=>i.background_passages[0].text+='x',i=>i.records[0].value={wrong:true},
    i=>i.records[0].owner_event_id=null,i=>i.records[0].held_fields.push({field:'parties'}),
    i=>i.events[0].claims[0].text+=' changed']){
    const input=fixture();mutate(input.current_index);delete input.current_index.index_id;
    input.current_index.index_id=contentId('combined-search-index',input.current_index);
    assert.throws(()=>prepareCheckedSearchReviewReuse(input),/DEPENDENCIES_CHANGED/);
  }
});
test('exact-index registry preserves old bindings and refuses unregistered indices',()=>{
  const {checkedQuestionsForIndex,checkedSupplementForIndex}=require('../lib/server/registered-checked-search-reviews');
  const input=fixture(),result=prepareCheckedSearchReviewReuse(input);
  assert.deepEqual(checkedQuestionsForIndex(input.parent_index.index_id),input.catalogue);
  assert.deepEqual(checkedSupplementForIndex(input.parent_index.index_id),input.supplement);
  assert.deepEqual(checkedQuestionsForIndex(input.current_index.index_id),result.catalogue);
  assert.deepEqual(checkedSupplementForIndex(input.current_index.index_id),result.supplement);
  const changed=checkedQuestionsForIndex(input.current_index.index_id);changed.questions[0].text='changed';
  assert.deepEqual(checkedQuestionsForIndex(input.current_index.index_id),result.catalogue);
  assert.equal(checkedQuestionsForIndex('missing'),null);assert.equal(checkedSupplementForIndex('missing'),null);
});
test('registered candidate serves exact current links, three questions and separate assessment, with stale refusal',async()=>{
  const input=fixture(),R=require('../lib/server/registered-combined-reading-runtime');
  const registration=R.METSERA_BOARD_CLARITY_20261018,selection=R.selectionOf(registration);
  const reader=R.createRegisteredCombinedReadingRuntime({directory:path.resolve(__dirname,'..'),useCompiled:false});
  const page=await reader.readPage(selection),preview={...input.preview,previewId:registration.preview_id};
  const runtime=require('../lib/server/registered-combined-meaning-answer').createRegisteredMeaningAnswerRuntime({
    loadSelection:async()=>({binding:page.binding,prepared:{index:input.current_index},preview}),loadInputs:()=>input.answer_input});
  const query={example:'board-proposal-reasons',index:input.current_index.index_id},answer=await runtime.answer(selection,query);
  const defaultRuntime=require('../lib/server/registered-combined-meaning-answer').createRegisteredMeaningAnswerRuntime();
  assert.deepEqual(await defaultRuntime.answer(selection,query),answer);
  const metadata=await require('../lib/server/registered-combined-reading-search').createRegisteredCombinedReadingSearchRuntime().metadata(selection);
  assert.deepEqual(metadata.checkedQuestions,input.catalogue.questions.map(({id,question})=>({id,question})));
  const local=await require('../lib/server/combined-reading-search').loadLocalSearchSelection(selection.reading_revision);
  assert.deepEqual(local.prepared.index,input.current_index);
  assert.equal(answer.findings.length,7);assert.equal(answer.withheld_findings[0].id,'m003');assert.equal(answer.supplemental_findings.length,1);
  assert.match(answer.supplemental_findings[0].qualification,/not an express rejection/);
  for(const item of answer.findings)assert(item.owning_event.href.includes(selection.reading_revision));
  for(const question of input.catalogue.questions){const result=await runtime.answer(selection,{...query,example:question.id});
    assert.deepEqual(await defaultRuntime.answer(selection,{...query,example:question.id}),result);
    assert.equal(result.outcome,question.outcome);assert.equal(result.claim.text,question.text);
    assert(result.claim.owning_events.every(row=>row.href.includes(selection.reading_revision)));}
  await assert.rejects(runtime.answer(selection,{...query,index:input.parent_index.index_id}),/INDEX_CHANGED/);
  await assert.rejects(runtime.answer({...selection,reading_revision:input.parent_preview.revision},query),/SELECTION_MISMATCH/);
});
module.exports={fixture};
