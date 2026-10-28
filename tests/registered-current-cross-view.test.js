'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const {timelineCandidates,timelineRows}=require('../lib/storylines/lawyer-reading-timeline-groups');
const React=require('react');
require.extensions['.css']=module=>{module.exports={};};
const {LawyerAdvisersView}=require('../components/storylines/LawyerAdvisersView');
function nodes(root,predicate){
  if(!root||typeof root!=='object')return [];
  if(typeof root.type==='function')return nodes(root.type(root.props),predicate);
  return [...(predicate(root)?[root]:[]),...React.Children.toArray(root.props?.children).flatMap(child=>nodes(child,predicate))];
}
const {createRegisteredCombinedReadingRuntime,selectionOf,METSERA_COMBINED_READING_DOCUMENTS_20261017:registration}=require('../lib/server/registered-combined-reading-runtime');
test('current Timeline, Process, Documents and Advisers share exact event, source and comment targets',async()=>{
  const runtime=createRegisteredCombinedReadingRuntime(),selection=selectionOf(registration);
  const saved=JSON.parse(fs.readFileSync(path.join(__dirname,'../.extract-runs/combined-product-metsera-20260913/lawyer-reading-previews',registration.reading_revision+'.json')));
  const eventId='occurrence:344e613b2c538da746ca2df638db35805d08d9b75e9897c6e47463b1de65bb12';
  const claimId='combined-event-claim:9e92a2012869f64d997774c9de25badf8f6054545574b6011142f3619c62a7e2';
  const event=saved.draft.events.find(row=>row.id===eventId);
  assert(timelineRows(timelineCandidates(saved.draft.events),saved.timelineGroups).some(row=>row.event?.id===eventId||row.members?.some(member=>member.id===eventId)));
  assert(saved.viewSelections.process.some(row=>row.party==='Pfizer'&&row.event_ids.includes(eventId)));
  assert(saved.viewSelections.documents.some(row=>row.record_ids.includes(claimId)&&row.identity_labels.some(label=>label.record_id===claimId&&label.label==='Pfizer')));
  const adviser=saved.viewSelections.advisers.find(row=>row.identity_item?.record_id==='candidate:726356cb94d832cf134e87a6421dd5f82d63de4b29d1a823553c66655c030105');
  assert(adviser,'The disclosed Wachtell identity must remain selected');
  assert.equal(adviser.client,'Pfizer');
  assert.equal(adviser.identity_item.event_id,eventId);
  assert.deepEqual(adviser.identity_item.source_units,[69]);
  const opened=[],sources=[];
  const tree=LawyerAdvisersView({draft:saved.draft,selections:[adviser],onOpen:(...args)=>opened.push(args),onSource:(...args)=>sources.push(args)});
  for(const action of nodes(tree,node=>['open-record','source-record'].includes(node.props?.['data-action'])))action.props.onClick();
  assert(opened.some(args=>args[0]===eventId));
  assert(sources.some(args=>args[0]===eventId&&JSON.stringify(args[1])==='[69]'));
  const page=await runtime.readPage(selection);
  const demand={revision:registration.reading_revision,preview_id:registration.preview_id};
  for(const view of ['process','documents']){
    const result=await runtime.demand(selection,{...demand,mode:'view',view});
    assert(result.event_ids.includes(eventId),view);
    assert.equal(result.binding_id,page.binding.binding_id);
  }
  const result=await runtime.demand(selection,{...demand,mode:'events',event_id:eventId});
  assert.equal(result.events[0].id,eventId);
  assert.equal(result.events[0].preparedDetail.binding.reading_revision,registration.reading_revision);
  assert.deepEqual(result.events[0].source_units,[69]);
  assert(Object.values(result.events[0].detail).flat().some(row=>row.id===claimId));
  const source=await runtime.demand(selection,{...demand,mode:'sources',index:'69'});
  assert.deepEqual(source.source_units,[saved.sourceUnits[69]]);
  const target=await runtime.resolveCommentTarget(selection,eventId);
  assert.deepEqual(target.event_binding,{reading_revision:registration.reading_revision,event_id:eventId});
  assert.equal(target.binding.binding_id,result.binding_id);
  await assert.rejects(runtime.resolveCommentTarget({...selection,reading_revision:'f'.repeat(64)},eventId));
});
