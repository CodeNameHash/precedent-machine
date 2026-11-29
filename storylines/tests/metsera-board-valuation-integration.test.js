'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');
const R=require('../lib/server/registered-combined-reading-runtime');
const read=file=>JSON.parse(fs.readFileSync(file));
const omit=(value,keys)=>Object.fromEntries(Object.entries(value).filter(([key])=>!keys.includes(key)));
test('registered valuation successor preserves all cards and current history while full and compiled readers agree',async()=>{
  const current=R.METSERA_BOARD_VALUATIONS_20261018,selection=R.selectionOf(current);
  assert.deepEqual(read('.extract-runs/compiled-private-readers-20261018/metsera-board-valuations.json').registration,current);
  const fast=R.createRegisteredCombinedReadingRuntime(),full=R.createRegisteredCombinedReadingRuntime({useCompiled:false});
  const page=await fast.readPage(selection);assert.deepEqual(page,await full.readPage(selection));
  const parent=R.METSERA_BOARD_PREMIUMS_20261018,parentSelection=R.selectionOf(parent),priorPage=await fast.readPage(parentSelection);
  assert.deepEqual(page.preview.draft,priorPage.preview.draft);assert.equal(page.preview.draft.events.length,119);
  const history=page.preview.presentation.proposal_history,priorHistory=priorPage.preview.presentation.proposal_history;
  const recipients=require('../server-data/metsera-board-valuations-proposal-recipient-review.json');
  assert.equal(history.recipient_review_id,recipients.review_id);
  assert.deepEqual(omit(history,['reading_revision','review_id','recipient_review_id','entries']),
    omit(priorHistory,['reading_revision','review_id','entries']));
  assert.deepEqual(history.entries,priorHistory.entries.map(entry=>{
    const relation=recipients.relations.find(row=>row.event_id===entry.event_id);
    return relation?{...entry,counterparty:relation.recipient}:entry;
  }));
  const query={revision:current.reading_revision,preview_id:current.preview_id};
  const parentQuery={revision:parent.reading_revision,preview_id:parent.preview_id};
  const expected={fa1a90a3:['51.64','51.73'],'70e26ca1':['59.46','59.62']},changed=[];
  for(const event of page.preview.draft.events){
    const demand={...query,mode:'events',event_id:event.id};
    const response=await fast.demand(selection,demand);assert.deepEqual(response,await full.demand(selection,demand));
    assert.deepEqual(await fast.resolveCommentTarget(selection,event.id),await full.resolveCommentTarget(selection,event.id));
    const detail=response.events[0].preparedDetail;
    const added=(detail.proposal?.calculations||[]).filter(row=>row.display_association?.purpose==='REPORTED_VALUATION_PROPOSAL_DISPLAY_ONLY');
    const amounts=expected[event.id.slice('occurrence:'.length,'occurrence:'.length+8)];
    if(amounts){
      assert.deepEqual(added.map(row=>row.result.amount),amounts);changed.push(event.id);
      for(const row of added){assert.equal(row.result.origin,'SOURCE_REPORTED');assert.equal(row.new_calculation_performed,false);
        assert.equal(row.result.basis,'PER_SHARE');assert.match(row.value.subject,/net present value/i);}
    }else assert.equal(added.length,0);
    const prior=(await fast.demand(parentSelection,{...parentQuery,mode:'events',event_id:event.id})).events[0].preparedDetail;
    if(!amounts)assert.deepEqual(omit(detail,['binding','detail_id']),omit(prior,['binding','detail_id']));
  }
  assert.equal(changed.length,2);
  for(let index=0;index<95;index++)for(const mode of ['sources','background']){
    const demand={...query,mode,index:String(index)};
    assert.deepEqual(await fast.demand(selection,demand),await full.demand(selection,demand));
    if(mode==='sources')assert.deepEqual((await fast.demand(selection,demand)).source_units,
      (await fast.demand(parentSelection,{...parentQuery,mode,index:String(index)})).source_units);
  }
  for(const view of ['process','documents','advisers'])assert.deepEqual(
    await fast.demand(selection,{...query,mode:'view',view}),await full.demand(selection,{...query,mode:'view',view}));
  await assert.rejects(fast.demand(selection,{...query,mode:'sources',index:'84',revision:parent.reading_revision}),/REVISION_CHANGED/);
  for(const old of [parent,R.METSERA_BOARD_CLARITY_20261018])assert.equal(
    (await fast.readPage(R.selectionOf(old))).binding.reading_revision,old.reading_revision);
});
test('unchanged exact Search index and four checked answers bind to the new revision without changing sources',async()=>{
  const current=R.METSERA_BOARD_VALUATIONS_20261018,selection=R.selectionOf(current);
  const search=require('../lib/server/registered-combined-reading-search').createRegisteredCombinedReadingSearchRuntime();
  const metadata=await search.metadata(selection),parentMetadata=await search.metadata(R.selectionOf(R.METSERA_BOARD_PREMIUMS_20261018));
  assert.equal(metadata.indexId,parentMetadata.indexId);assert.equal(metadata.recordCount,348);assert.equal(metadata.passageCount,95);
  const local=await require('../lib/server/combined-reading-search').loadLocalSearchSelection(current.reading_revision);
  assert.equal(local.prepared.index.index_id,metadata.indexId);assert.equal(local.preview.revision,current.reading_revision);
  const literal=await search.search(selection,{mode:'search',q:'fairness',index:metadata.indexId});
  assert(literal.results.length);assert(literal.results.filter(row=>row.kind==='OWNER_EVENT').every(row=>row.preview_link.includes(current.reading_revision)));
  const answers=require('../lib/server/registered-combined-meaning-answer').createRegisteredMeaningAnswerRuntime();
  const input=require('../scripts/experiments/prepare-current-metsera-meaning-answer.cjs').loadCheckedInputs({directory:process.cwd()});
  const catalogue=require('../server-data/metsera-board-clarity-checked-search-questions.json');
  for(const example of ['board-proposal-reasons',...catalogue.questions.map(row=>row.id)]){
    const answer=await answers.answer(selection,{example,index:metadata.indexId});
    if(example==='board-proposal-reasons'){
      assert.equal(answer.findings.length,7);assert.equal(answer.withheld_findings[0].id,'m003');
      for(const finding of answer.findings){const original=input.checked_result.output.findings.find(row=>row.id===finding.id);
        assert.equal(finding.decision.text,original.decision.text);assert.equal(finding.proposal.text,original.proposal.label);
        for(const field of ['reasons','conditions'])assert.deepEqual(finding[field].map(row=>row.text),original[field].map(row=>row.text));
        assert(finding.owning_event.href.includes(current.reading_revision));}
      assert.equal(answer.supplemental_findings.length,1);
      assert.deepEqual(answer.supplemental_findings[0].source_passages.map(row=>row.source_index),[89,90]);
      assert(answer.supplemental_findings[0].claim.owning_events.every(row=>row.href.includes(current.reading_revision)));
    }else{const expected=catalogue.questions.find(row=>row.id===example);
      assert.equal(answer.outcome,expected.outcome);assert.equal(answer.claim.text,expected.text);
      assert(answer.claim.owning_events.every(row=>row.href.includes(current.reading_revision)));}
  }
  await assert.rejects(answers.answer(selection,{example:'board-proposal-reasons',index:'combined-search-index:'+'0'.repeat(64)}),/INDEX_CHANGED/);
  await assert.rejects(answers.answer({...selection,reading_revision:R.METSERA_BOARD_PREMIUMS_20261018.reading_revision},
    {example:'board-proposal-reasons',index:metadata.indexId}),/SELECTION_MISMATCH/);
});
