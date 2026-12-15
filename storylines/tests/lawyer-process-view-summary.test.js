'use strict';

const test=require('node:test');
const assert=require('node:assert/strict');
const React=require('react');
const {renderToStaticMarkup}=require('react-dom/server');
require.extensions['.css']=module=>{module.exports=new Proxy({},{get:(_object,key)=>key});};
const {LawyerProcessView,processOverview,processStages,checkedProcessRows}=require('../components/storylines/LawyerProcessView');
const {processViewSummary}=require('../lib/server/lawyer-process-view-summary');
const {loadInphiCompiledReading}=require('../lib/server/inphi-compiled-reading');
const {registration,artifact}=require('../lib/server/registered-inphi-reviewed-connected-reading');
const {createRegisteredCombinedReadingRuntime,selectionOf}=require('../lib/server/registered-combined-reading-runtime');
const {withInphiPresentationDemand}=require('../lib/server/inphi-reader-presentation');

test('compact Process keeps owned consideration for partnership and acquisition distinctions',()=>{
  const reference={record_ref:{record_id:'bid',concept_id:'bid.proposal'},owner_event_id:'event',source_indices:[8],evidence_span_ids:['proof']};
  const consideration={status:'STATED',value:'potential global partnership involving RYZ101',references:[reference]};
  const event={id:'event',date:{label:'Date'},card:{kind:'proposal',title:'Proposal',terms:[]},source_units:[8],
    preparedDetail:{schema:'combined-event-detail/1',binding:{reading_revision:'revision'},event:{event_id:'event'},
      proposal:{origin:{status:'STATED',is_bidder_proposal:true,actor:'Party B',target:'RayzeBio',references:[reference]},
        current:{consideration,terms_and_conditions:[{unneeded:'Full sidebar data'}]}}}};
  const summary=processViewSummary(event);
  assert.deepEqual(summary.preparedDetail.proposal.current,{consideration});
  const {acquisitionProposalScope}=require('../lib/storylines/acquisition-proposal-scope');
  assert.equal(acquisitionProposalScope(summary,'revision').kind,'COLLABORATION');
  assert.deepEqual(acquisitionProposalScope(summary,'revision'),acquisitionProposalScope(event,'revision'));
});

test('compact Process preserves every rendered field, count, stage and source link without full sidebar data',async()=>{
  const compiled=loadInphiCompiledReading();
  const runtime=withInphiPresentationDemand(createRegisteredCombinedReadingRuntime({registrations:[registration],
    artifacts:{[registration.registration_id]:artifact},resolver:compiled.resolver,initialPage:compiled.readPage}));
  const selection=selectionOf(registration),page=await runtime.readPage(selection);
  const query={revision:registration.reading_revision,preview_id:registration.preview_id};
  const view=await runtime.demand(selection,{...query,mode:'view',view:'process'});
  const full=[];
  for(let index=0;index<view.event_ids.length;index+=4){
    const response=await runtime.demand(selection,{...query,mode:'events',event_id:view.event_ids.slice(index,index+4)});
    full.push(...response.events);
  }
  assert.equal(view.detail_scope,'PROCESS_VIEW');
  assert.deepEqual(view.events,full.map(processViewSummary));
  const initial=page.preview.draft;
  const hydrated=events=>({...initial,events:initial.events.map(event=>events.find(row=>row.id===event.id)||event)});
  const properties={selections:page.preview.viewSelections.process,chartRows:page.preview.viewSelections.proposal_chart,
    targetName:'Inphi',readingRevision:registration.reading_revision,typedDataRequired:true,typedDataReady:true};
  const render=events=>renderToStaticMarkup(React.createElement(LawyerProcessView,{...properties,draft:hydrated(events)}));
  assert.equal(render(view.events),render(full),'including closed details and citation buttons');
  const identityOnly=value=>JSON.parse(JSON.stringify(value,(_key,row)=>row?.id&&row.card?{event_id:row.id}:row));
  assert.deepEqual(identityOnly(processOverview(hydrated(view.events).events,properties.selections,properties)),
    identityOnly(processOverview(hydrated(full).events,properties.selections,properties)));
  assert.deepEqual(identityOnly(processStages(hydrated(view.events).events,properties.selections,properties)),
    identityOnly(processStages(hydrated(full).events,properties.selections,properties)));
  for(let index=0;index<full.length;index++){
    assert.deepEqual(checkedProcessRows(view.events[index],registration.reading_revision),
      checkedProcessRows(full[index],registration.reading_revision));
    assert.equal(view.events[index].preparedDetail?.detail_id,undefined);
    assert.equal(full[index].detail_scope,undefined);
  }
  assert(Buffer.byteLength(JSON.stringify(view.events))<Buffer.byteLength(JSON.stringify(full))*0.5);
});

test('Process summary retains only displayed evidence references and never changes the source event',()=>{
  const event={id:'event',date:{label:'Date'},card:{kind:'event',title:'Title'},source_units:[4],card_sources:{title:[4]},
    detail:{terms:[{label:'Full sidebar only'}]},preparedDetail:{schema:'combined-event-detail/1',binding:{reading_revision:'revision'},
      event:{event_id:'event'},detail_id:'full-detail-hash',process:{exclusivity:[{status:'STATED',
        action_state:{status:'STATED',value:'REQUESTED'},held_fields:[{field:'conditions',state:'UNRESOLVED'}],
        value:{requester:'Buyer',conditions:['Not displayable while held']},references:[{
          record_ref:{record_id:'record',concept_id:'exclusivity.request',selected_revision_id:'unused'},
          owner_event_id:'event',evidence_span_ids:['evidence'],source_indices:[4]}]}]}}};
  const original=structuredClone(event),summary=processViewSummary(event);
  assert.deepEqual(event,original);assert.equal(summary.detail_scope,'PROCESS_VIEW');
  assert.deepEqual(summary.detail.terms,[]);
  assert.deepEqual(summary.preparedDetail.process.exclusivity[0].held_fields,event.preparedDetail.process.exclusivity[0].held_fields);
  assert.deepEqual(summary.preparedDetail.process.exclusivity[0].references,[{record_ref:{record_id:'record',concept_id:'exclusivity.request'},
    owner_event_id:'event',evidence_span_ids:['evidence'],source_indices:[4]}]);
});
