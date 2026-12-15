'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');
const R=require('../lib/server/registered-combined-reading-runtime');
const directory='.extract-runs/metsera-board-premiums-20261018';
test('source-reported premiums augment the current Board reader without altering cards, sources or comment identities',{
  skip:!fs.existsSync(directory+'/runtime-package.json')
},async()=>{
  const {prepare}=require('../scripts/experiments/prepare-metsera-board-premium-successor.cjs');
  const prepared=prepare(),pkg=JSON.parse(fs.readFileSync(directory+'/runtime-package.json'));
  assert.equal(prepared.reading.revision,pkg.registration.reading_revision);
  const runtime=R.createRegisteredCombinedReadingRuntime({registrations:[pkg.registration],artifacts:pkg.artifacts,useCompiled:false});
  const selection=R.selectionOf(pkg.registration),page=await runtime.readPage(selection);
  const parentRuntime=R.createRegisteredCombinedReadingRuntime(),parent=R.METSERA_BOARD_CLARITY_20261018;
  const parentSelection=R.selectionOf(parent),parentPage=await parentRuntime.readPage(parentSelection);
  assert.deepEqual(page.preview.draft,parentPage.preview.draft);
  assert.equal(page.binding.event_ids.length,119);
  const query={revision:pkg.registration.reading_revision,preview_id:pkg.registration.preview_id};
  const parentQuery={revision:parent.reading_revision,preview_id:parent.preview_id};
  for(const view of ['process','documents','advisers'])assert(await runtime.demand(selection,{...query,mode:'view',view}));
  const target=prepared.review.links[0].proposal_event_id;
  assert.equal(page.preview.draft.events.find(event=>event.id===target).date.start,'2025-08-16');
  const detail=(await runtime.demand(selection,{...query,mode:'events',event_id:target})).events[0].preparedDetail;
  const added=detail.proposal.calculations.filter(row=>row.display_association);
  assert.deepEqual(added.map(row=>row.result.amount),['53','205']);
  assert.equal(detail.proposal.calculations.filter(row=>row.display_association).length,2);
  assert.equal(prepared.basis.fact_account.records.find(row=>row.record_ref.record_id===
    prepared.review.links[0].proposal_record_ref.record_id).record.value.bidder,'Party 2');
  for(const row of added){assert.equal(row.result.origin,'SOURCE_REPORTED');assert.equal(row.formula,null);
    assert.equal(row.new_calculation_performed,false);assert.equal(row.basis_status,'COMPARISON_AMOUNT_NOT_STATED');
    assert(row.value.inputs.some(input=>input.input_role==='COMPARISON_PRICE'&&input.amount===null));}
  for(let index=0;index<95;index++){
    const next=await runtime.demand(selection,{...query,mode:'sources',index:String(index)});
    const prior=await parentRuntime.demand(parentSelection,{...parentQuery,mode:'sources',index:String(index)});
    assert.equal(next.source_units.length,1);
    assert.deepEqual(next.source_units,prior.source_units);
  }
  const nextTarget=await runtime.resolveCommentTarget(selection,target),priorTarget=await parentRuntime.resolveCommentTarget(parentSelection,target);
  assert.equal(nextTarget.event_binding.event_id,target);
  assert.equal(nextTarget.event_binding.event_id,priorTarget.event_binding.event_id);
  assert.notDeepEqual(nextTarget,priorTarget);
  await assert.rejects(runtime.demand(selection,{...parentQuery,mode:'events',event_id:target}),/REVISION_CHANGED/);
  await assert.rejects(runtime.demand(selection,{...query,preview_id:parent.preview_id,mode:'sources',index:'32'}),/REVISION_CHANGED/);
  assert.equal((await parentRuntime.readPage(selection)).binding.reading_revision,prepared.reading.revision);
});

test('registered compiled premium reader equals full verification and serves four unchanged checked answers with new links',{
  skip:!fs.existsSync(directory+'/integration.json')
},async()=>{
  const current=R.METSERA_BOARD_PREMIUMS_20261018,selection=R.selectionOf(current);
  const fast=R.createRegisteredCombinedReadingRuntime(),full=R.createRegisteredCombinedReadingRuntime({useCompiled:false});
  const page=await fast.readPage(selection);assert.deepEqual(page,await full.readPage(selection));
  const query={revision:current.reading_revision,preview_id:current.preview_id};
  for(const event of page.preview.draft.events){
    const demand={...query,mode:'events',event_id:event.id};
    assert.deepEqual(await fast.demand(selection,demand),await full.demand(selection,demand));
    assert.deepEqual(await fast.resolveCommentTarget(selection,event.id),await full.resolveCommentTarget(selection,event.id));
  }
  for(let index=0;index<95;index++)for(const mode of ['sources','background']){
    const demand={...query,mode,index:String(index)};
    assert.deepEqual(await fast.demand(selection,demand),await full.demand(selection,demand));
  }
  for(const view of ['process','documents','advisers'])assert.deepEqual(
    await fast.demand(selection,{...query,mode:'view',view}),await full.demand(selection,{...query,mode:'view',view}));
  const search=require('../lib/server/registered-combined-reading-search').createRegisteredCombinedReadingSearchRuntime();
  const meta=await search.metadata(selection);assert.equal(meta.passageCount,95);assert.equal(meta.recordCount,348);
  const answers=require('../lib/server/registered-combined-meaning-answer').createRegisteredMeaningAnswerRuntime();
  const catalogue=require('../server-data/metsera-board-clarity-checked-search-questions.json');
  for(const example of ['board-proposal-reasons',...catalogue.questions.map(row=>row.id)]){
    const answer=await answers.answer(selection,{example,index:meta.indexId});
    if(example==='board-proposal-reasons'){
      assert.equal(answer.findings.length,7);assert.equal(answer.withheld_findings[0].id,'m003');
      assert.equal(answer.supplemental_findings.length,1);
      for(const row of answer.findings)assert(row.owning_event.href.includes(current.reading_revision));
    }else{
      const expected=catalogue.questions.find(row=>row.id===example);
      assert.equal(answer.outcome,expected.outcome);assert.equal(answer.claim.text,expected.text);
      assert(answer.claim.owning_events.every(row=>row.href.includes(current.reading_revision)));
    }
  }
  await assert.rejects(answers.answer(selection,{example:'board-proposal-reasons',index:'combined-search-index:'+'0'.repeat(64)}),/INDEX_CHANGED/);
  await assert.rejects(answers.answer({...selection,reading_revision:R.METSERA_BOARD_CLARITY_20261018.reading_revision},
    {example:'board-proposal-reasons',index:meta.indexId}),/SELECTION_MISMATCH/);
  await assert.rejects(fast.demand(selection,{...query,mode:'sources',index:'32',revision:R.METSERA_BOARD_CLARITY_20261018.reading_revision}),/REVISION_CHANGED/);
  for(const old of [R.METSERA_BOARD_CLARITY_20261018,R.METSERA_COMBINED_READING_DOCUMENTS_20261017])
    assert.equal((await fast.readPage(R.selectionOf(old))).binding.reading_revision,old.reading_revision);
});
