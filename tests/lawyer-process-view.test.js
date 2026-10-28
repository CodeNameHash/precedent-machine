'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const React = require('react');
const {renderToStaticMarkup} = require('react-dom/server');

require.extensions['.css'] = module => { module.exports = new Proxy({}, {
  get: (_target, key) => key
}); };

const {LawyerProcessView,processOverview,processStages} = require('../components/storylines/LawyerProcessView');
const {checkedProcessRows}=require('../components/storylines/LawyerProcessView');

test('topics and attributed requests use neutral negotiation labels without changing their meaning',()=>{
  const {Fields}=require('../components/storylines/CombinedReadingSearch');
  const texts=['The parties negotiated go-shop duration and termination provisions over the following days.',
    'The Company requested a higher price, subject to completion of diligence.'];
  const events=texts.map((text,index)=>{
    const id=`negotiation-${index}`,references=[{owner_event_id:id,
      record_ref:{record_id:`record-${index}`,concept_id:'negotiation.event'},
      evidence_span_ids:[`span-${index}`],source_indices:[index]}];
    return {id,card:{title:text},preparedDetail:{schema:'combined-event-detail/1',event:{event_id:id},
      binding:{reading_revision:'current'},negotiation:{positions:[{references,
        fields:{disclosed_position:{status:'STATED',value:text,references}},
        agreement_state:{status:'UNKNOWN',value:null}}]}}};
  });
  const before=structuredClone(events);
  const stages=processStages(events,[{event_ids:events.map(event=>event.id)}],
    {readingRevision:'current',typedDataRequired:true,typedDataReady:true});
  const stage=stages.groups.find(group=>group.id==='positions');
  assert.equal(stage.label,'Negotiations');
  assert.equal(stage.events.length,2);
  assert.doesNotMatch(stage.description,/Disclosed positions and requests/);
  for(const event of events){
    const position=event.preparedDetail.negotiation.positions[0];
    const html=renderToStaticMarkup(React.createElement(Fields,{
      fields:[['disclosed_position',position.fields.disclosed_position.value]],styles:{}}));
    assert.match(html,/>Disclosed negotiation</);
    assert.doesNotMatch(html,/>Stated position</);
    assert.equal(position.agreement_state.status,'UNKNOWN');
  }
  assert.deepEqual(events,before);
});

test('process fallback uses owned checked records, excludes context-only claims and refuses stale detail',()=>{
  const event={id:'action',card:{kind:'event',title:'Process action',points:[]}};
  const references=[{owner_event_id:'action',record_ref:{record_id:'record'},evidence_span_ids:['span'],source_indices:[2]}];
  event.preparedDetail={schema:'combined-event-detail/1',event:{event_id:'action'},binding:{reading_revision:'current'},
    process:{actions:[{references,fields:{description:{status:'STATED',value:'Party A declined further talks.',references}}}]},
    display_claims:[{status:'PROPOSED_SOURCE_BOUND_CLAIM',owner_event_id:'action',text:'Party A declined further talks.',references},
      {status:'PROPOSED_SOURCE_BOUND_CLAIM',owner_event_id:'action',text:'Context must not become an action.',references:[{...references[0],owner_event_id:'prior'}]}]};
  assert.deepEqual(checkedProcessRows(event,'current'),[{text:'Party A declined further talks.',source_units:[2]}]);
  assert.deepEqual(checkedProcessRows(event,'stale'),[]);
  event.preparedDetail.process.actions[0].fields.description.status='UNKNOWN';
  event.preparedDetail.display_claims=[];
  assert.deepEqual(checkedProcessRows(event,'current'),[]);
});

test('checked contact presentation does not append a second terminal full stop',()=>{
  const references=[{owner_event_id:'contact',evidence_span_ids:['span'],source_indices:[2]}];
  for(const suffix of ['', '.', '?', '!']){
    const fields=Object.fromEntries(Object.entries({actors:['Party A','Party B'],contact_form:'Discussions'+suffix,
      subject:'A potential transaction'+suffix}).map(([key,value])=>[key,{status:'STATED',value,references}]));
    const event={id:'contact',card:{title:'Contact'},preparedDetail:{schema:'combined-event-detail/1',
      event:{event_id:'contact'},binding:{reading_revision:'current'},process:{contacts:[{fields,references}]}}};
    assert.deepEqual(checkedProcessRows(event,'current'),[{text:`Party A / Party B: Discussions${suffix||'.'} A potential transaction${suffix||'.'}`,source_units:[2]}]);
  }
});

test('current Metsera empty process bodies receive checked content and participation sets remain distinct',{
  skip:!require('node:fs').existsSync('.extract-runs/metsera-board-valuations-20261018/basis.json')
},()=>{
  const fs=require('node:fs'),directory='.extract-runs/metsera-board-valuations-20261018';
  const basis=JSON.parse(fs.readFileSync(directory+'/basis.json')),reading=JSON.parse(fs.readFileSync(directory+'/reading.json'));
  const prepared=require('../lib/server/combined-event-detail').createCombinedEventDetailPreparation(basis);
  const events=reading.draft.events.map(event=>({...event,preparedDetail:prepared.getEventDetail(event.id)}));
  const selections=[...reading.viewSelections.process,reading.viewSelections.process[0]];
  const ids=new Set(selections.flatMap(lane=>lane.event_ids));
  const empty=events.filter(event=>ids.has(event.id)&&event.card.kind==='event'&&!event.card.points.length);
  assert.equal(empty.length,17);
  for(const event of empty)assert(checkedProcessRows(event,reading.revision).length>0,event.card.title);
  const overview=processOverview(events,selections,{readingRevision:reading.revision,typedDataRequired:true,typedDataReady:true});
  assert.equal(overview.participantRows.length,8);
  assert.equal(overview.participantRows.filter(row=>row.ndas.length).length,7);
  assert.equal(overview.participantRows.filter(row=>row.offers.length).length,3);
  assert.equal(overview.participantRows.reduce((sum,row)=>sum+row.offers.length,0),16);
  assert.equal(overview.participantRows.find(row=>row.party==='Party 7').ndas.length,0);
  const html=renderToStaticMarkup(React.createElement(LawyerProcessView,{draft:{events},selections,
    readingRevision:reading.revision,typedDataRequired:true,typedDataReady:true}));
  assert.match(html,/Participation by party/);assert.match(html,/not sequential drop-off/);
  assert.match(html,/Party 7 informed Metsera/);
});

function fixture() {
  const detail = {discussion:[], advice:[], decisions:[], terms:[], follow_up:[]};
  return {events:[
    {id:'nda-a', date:{label:'1 January 2025'}, source_units:[0], card:{kind:'nda', title:'NDA signed', parties:['Target','Party A'], standstill:'Not stated'}, detail},
    {id:'proposal-a', date:{label:'Later on 1 January 2025'}, source_units:[1], card:{kind:'proposal', title:'Non-binding proposal', partyLabel:'FROM', party:'Party A', note:null, terms:[
      {label:'Cash', prefix:'', emphasis:'$20', text:'per share', previous:null}
    ]}, detail},
    {id:'diligence-a', date:{label:'January through March 2025'}, source_units:[2,3], card:{kind:'event', title:'Diligence', points:[{text:'Party A received data-room access.'}]}, detail},
    {id:'board-a', date:{label:'3 March 2025'}, source_units:[4], card:{kind:'board', title:'Board meeting', subject:'Party A proposal', assessment:'Further work was required.', attendees:[], determinations:[]}, detail},
    {id:'unselected', date:{label:'4 March 2025'}, source_units:[5], card:{kind:'event', title:'Unselected event', points:[{text:'Must not appear.'}]}, detail}
  ]};
}
test('checked activity periods stay outside event counts and refuse stale reading bindings',()=>{
 const draft=fixture(),selections=[{party:'Party A',event_ids:['nda-a','proposal-a']}],props={draft,selections,readingRevision:'current'},render=extra=>renderToStaticMarkup(React.createElement(LawyerProcessView,{...props,...extra}));
 const periods=[{record_id:'activity:one',event_id:'nda-a',period:'From Monday until execution on Friday',text:'The parties discussed regulatory terms over that period.',source_units:[0]}],before=render({}),after=render({activityPeriods:periods,activityPeriodRevision:'current'});
 assert.match(after,/Activity periods/);assert.match(after,/From Monday until execution on Friday/);assert.match(after,/The parties discussed regulatory terms over that period/);assert.doesNotMatch(after,/Count not stated/);
 assert.deepEqual(after.match(/\d+ recorded events/g),before.match(/\d+ recorded events/g));assert.equal(render({activityPeriods:periods,activityPeriodRevision:'stale'}),before);assert.equal(render({activityPeriods:[],activityPeriodRevision:'current'}),before);
 assert.doesNotMatch(render({activityPeriods:periods,activityPeriodRevision:'current',typedDataRequired:true,typedDataReady:false}),/aria-label="Activity periods"/);
});

function nodes(root, predicate) {
  if (!root || typeof root !== 'object') return [];
  if (typeof root.type === 'function') return nodes(root.type.prototype?.isReactComponent
    ?new root.type(root.props).render():root.type(root.props), predicate);
  return [...(predicate(root) ? [root] : []), ...React.Children.toArray(root.props?.children)
    .flatMap(child => nodes(child, predicate))];
}

function stagedFixture(){
  const draft=fixture(),revision='checked-revision';
  function record(event,concept,id=concept){return {concept_id:concept,status:'STATED',references:[{
    record_ref:{concept_id:concept,record_id:id},owner_event_id:event.id,evidence_span_ids:['e-'+id],source_indices:event.source_units
  }]};}
  for(const event of draft.events)event.preparedDetail={schema:'combined-event-detail/1',binding:{reading_revision:revision},
    event:{event_id:event.id},process:{contacts:[],actions:[],exclusivity:[]},documents:{signings:[]}};
  const [nda,bid,contact,board]=draft.events;
  const signing=record(nda,'process.signing');
  nda.preparedDetail.documents.signings=[{...signing,action_state:{status:'STATED',value:'SIGNED'}}];
  nda.preparedDetail.nda={signing:[signing]};
  bid.preparedDetail.proposal={origin:{...record(bid,'bid.proposal'),is_bidder_proposal:true,actor:'Party A',target:'Target'}};
  bid.preparedDetail.process.contacts=[record(bid,'contact.event')];
  contact.preparedDetail.process.actions=[{...record(contact,'process.material_event'),fields:{subject:{status:'UNKNOWN',value:null}}}];
  board.preparedDetail.process.exclusivity=[{...record(board,'exclusivity.conditional_authorisation'),
    action_state:{status:'STATED',value:'CONDITIONALLY_AUTHORISED'}}];
  return {draft,revision,selections:[{party:'Party A',event_ids:[contact.id,bid.id,nda.id]}],record};
}

test('typed stages overlap, preserve chronology and retain Board exclusivity outside party lanes',()=>{
  const {draft,revision,selections}=stagedFixture(),before=structuredClone(draft);
  const result=processStages(draft.events,selections,{readingRevision:revision,typedDataRequired:true,typedDataReady:true});
  const ids=id=>result.groups.find(group=>group.id===id).events.map(event=>event.id);
  assert.deepEqual(ids('contacts'),['proposal-a','diligence-a']);assert.deepEqual(ids('bids'),['proposal-a']);
  assert.deepEqual(ids('nda'),['nda-a']);assert.deepEqual(ids('signings'),[]);
  assert.deepEqual(ids('exclusivity'),['board-a']);assert.deepEqual(ids('other'),[]);
  assert.equal(result.complete,true);assert.deepEqual(draft,before);
});

test('stage membership refuses stale, unowned and withheld fields without guessing from card prose',()=>{
  const {draft,revision,selections}=stagedFixture();
  draft.events[1].preparedDetail.proposal.origin.actor=null;
  draft.events[1].preparedDetail.process.contacts[0].references[0].owner_event_id='another-event';
  draft.events[2].preparedDetail.binding.reading_revision='old';
  draft.events[2].card.title='NDA signed, exclusive bidder proposal';
  let result=processStages(draft.events,selections,{readingRevision:revision});
  assert.deepEqual(result.groups.find(group=>group.id==='bids').events,[]);
  assert.deepEqual(result.groups.find(group=>group.id==='contacts').events,[]);
  assert.deepEqual(result.groups.find(group=>group.id==='other').events.map(event=>event.id),['proposal-a','diligence-a']);
  assert.equal(result.complete,false);
  result=processStages(draft.events,selections,{readingRevision:revision,typedDataRequired:true,typedDataReady:false});
  assert.deepEqual(result.groups.find(group=>group.id==='other').events.map(event=>event.id),['nda-a','proposal-a','diligence-a']);
  assert(result.groups.filter(group=>group.id!=='other').every(group=>group.events.length===0));
  assert.equal(result.complete,false);
});

test('typed non-NDA signings and target negotiation positions do not become NDAs or bidder offers',()=>{
  const {draft,revision,selections,record}=stagedFixture();
  draft.events[0].preparedDetail.nda=null;
  const event=draft.events[1];
  event.preparedDetail.proposal.origin={...record(event,'negotiation.event'),is_bidder_proposal:false,actor:'Target and Party A',target:null};
  const result=processStages(draft.events,selections,{readingRevision:revision});
  assert.deepEqual(result.groups.find(group=>group.id==='nda').events,[]);
  assert.deepEqual(result.groups.find(group=>group.id==='signings').events.map(event=>event.id),['nda-a']);
  assert.deepEqual(result.groups.find(group=>group.id==='bids').events,[]);
  assert.deepEqual(result.groups.find(group=>group.id==='positions').events.map(event=>event.id),['proposal-a']);
});

test('checked negotiation records expose back-and-forth without reading withdrawal words from prose',()=>{
  const {draft,revision,selections,record}=stagedFixture(),event=draft.events[2];
  event.preparedDetail.process.actions=[];
  event.preparedDetail.negotiation={positions:[{...record(event,'negotiation.event'),
    fields:{disclosed_position:{status:'STATED',value:'The party stated its position.'}}}]};
  let result=processStages(draft.events,selections,{readingRevision:revision});
  assert.deepEqual(result.groups.find(group=>group.id==='positions').events.map(event=>event.id),['diligence-a']);
  event.preparedDetail.negotiation.positions[0].fields.disclosed_position={status:'UNKNOWN',value:null};
  result=processStages(draft.events,selections,{readingRevision:revision});
  assert.deepEqual(result.groups.find(group=>group.id==='positions').events,[]);
  assert.deepEqual(result.groups.find(group=>group.id==='other').events.map(event=>event.id),['diligence-a']);
});

test('party/stage switch retains exact event and source actions and resets on a new reading',()=>{
  const {draft,revision,selections}=stagedFixture(),opened=[],sourced=[];
  const props={draft,selections,readingRevision:revision,onOpen:id=>opened.push(id),onSource:(...args)=>sourced.push(args)};
  const tree=LawyerProcessView(props),element=React.Children.toArray(tree.props.children).find(child=>child.type.prototype?.isReactComponent);
  const browser=new element.type(element.props);browser.setState=patch=>{browser.state={...browser.state,...patch};};
  const switchButton=label=>nodes(browser.render(),node=>node.type==='button'&&node.props.children===label)[0];
  assert.equal(switchButton('By party').props['aria-pressed'],true);
  switchButton('By stage').props.onClick();
  assert.equal(switchButton('By stage').props['aria-pressed'],true);
  const stage=nodes(browser.render(),node=>node.props?.['data-process-stage']==='bids')[0];
  nodes(stage,node=>node.props?.['data-action']==='open')[0].props.onClick();
  nodes(stage,node=>node.props?.['data-action']==='source')[0].props.onClick();
  assert.deepEqual(opened,['proposal-a']);assert.deepEqual(sourced,[['proposal-a',[1]]]);
  const html=renderToStaticMarkup(browser.render());
  assert.match(html,/Overlapping activity groups, not a funnel/);assert.match(html,/Process groups: Party A/);
  switchButton('By party').props.onClick();assert.equal(switchButton('By party').props['aria-pressed'],true);
  const next=LawyerProcessView({...props,readingRevision:'next'});
  const nextElement=React.Children.toArray(next.props.children).find(child=>child.type.prototype?.isReactComponent);
  assert.notEqual(nextElement.key,element.key);assert.equal(new nextElement.type(nextElement.props).state.mode,'party');
});

test('activity map opens the exact stage and never presents incomplete counts as zero',()=>{
  const {draft,revision,selections}=stagedFixture();
  const tree=LawyerProcessView({draft,selections,readingRevision:revision,typedDataRequired:true,typedDataReady:true});
  const element=React.Children.toArray(tree.props.children).find(child=>child.type.prototype?.isReactComponent);
  const browser=new element.type(element.props);browser.setState=patch=>{browser.state={...browser.state,...patch};};
  const tiles=nodes(browser.render(),node=>node.props?.['data-activity-stage']);
  assert.equal(tiles.length,element.props.stages.groups.length);
  const bid=tiles.find(node=>node.props['data-activity-stage']==='bids');
  bid.props.onClick();
  assert.equal(browser.state.mode,'stage');assert.equal(browser.state.stage,'bids');
  const opened=nodes(browser.render(),node=>node.props?.['data-process-stage']==='bids')[0];
  assert.equal(opened.props.open,true);
  assert.match(renderToStaticMarkup(browser.render()),/do not show parties dropping out/);
  const unavailable=new element.type({...element.props,stages:{...element.props.stages,complete:false}});
  for(const tile of nodes(unavailable.render(),node=>node.props?.['data-activity-stage'])) {
    assert.match(renderToStaticMarkup(tile),/Not complete/);
    assert.doesNotMatch(renderToStaticMarkup(tile),/>0<|recorded events/);
  }
});

test('overview separates participation from bidding activity and keeps unknowns outside count methodology',()=>{
  const {draft,revision,selections}=stagedFixture();
  const tree=LawyerProcessView({draft,selections,readingRevision:revision,typedDataRequired:true,typedDataReady:false});
  const participation=nodes(tree,node=>node.props?.['aria-label']==='Participation')[0];
  const bidding=nodes(tree,node=>node.props?.['aria-label']==='Bidding activity')[0];
  const labels=element=>nodes(element,node=>node.type==='dt').map(node=>node.props.children);
  assert.deepEqual(labels(participation),['Process groups','NDA entries','Distinct bidders']);
  assert.deepEqual(labels(bidding),['Offers','Price increases']);
  const method=nodes(tree,node=>node.props?.className==='countMethod')[0];
  assert.equal(method.type,'details');assert.equal(method.props.open,undefined);
  assert.match(renderToStaticMarkup(method),/Maximum amounts include contingent payments, not expected value/);
  assert.match(renderToStaticMarkup(participation),/different measures, not a conversion rate/);
  assert.match(renderToStaticMarkup(participation),/Complete checked proposal identities are not yet available/);
  assert.match(renderToStaticMarkup(bidding),/Comparable per-share values are unavailable/);
  assert.doesNotMatch(renderToStaticMarkup(method),/Complete checked proposal identities|Comparable per-share values are unavailable/);
  assert.match(renderToStaticMarkup(tree),/Exclusivity record details are not yet available/);
});

test('current SecureWorks stages retain every selected event without inventing a funnel',{
  skip:!require('node:fs').existsSync('.extract-runs/secureworks-prior-bid-reading-20261018/basis.json')
},()=>{
  const fs=require('node:fs'),directory='.extract-runs/secureworks-prior-bid-reading-20261018';
  const basis=JSON.parse(fs.readFileSync(directory+'/basis.json')),reading=JSON.parse(fs.readFileSync(directory+'/reading.json'));
  const prepared=require('../lib/server/combined-event-detail').createCombinedEventDetailPreparation(basis);
  const events=reading.draft.events.map(event=>({...event,preparedDetail:prepared.getEventDetail(event.id)}));
  const result=processStages(events,reading.viewSelections.process,{readingRevision:reading.revision,typedDataRequired:true,typedDataReady:true});
  assert.equal(result.complete,true);
  assert.deepEqual(Object.fromEntries(result.groups.map(group=>[group.id,group.events.length])),{
    contacts:13,nda:2,bids:14,positions:23,exclusivity:0,signings:0,other:0
  });
  assert.deepEqual(new Set(result.groups.flatMap(group=>group.events.map(event=>event.id))),
    new Set(reading.viewSelections.process.flatMap(lane=>lane.event_ids)));
  for(const group of result.groups){
    const indices=group.events.map(event=>events.indexOf(event));
    assert.deepEqual(indices,[...indices].sort((a,b)=>a-b));
    assert.equal(new Set(group.events.map(event=>event.id)).size,group.events.length);
  }
  const overview=processOverview(events,reading.viewSelections.process,{readingRevision:reading.revision,typedDataRequired:true,typedDataReady:true});
  assert.equal(overview.participants.length,7);assert.equal(overview.bidders.length,5);assert.equal(overview.proposalCount,14);
});

test('process lanes use supplied selections and retain draft chronology', () => {
  const draft = fixture();
  const selections = [{party:'Party A', event_ids:['board-a','proposal-a','nda-a','diligence-a']}];
  const html = renderToStaticMarkup(React.createElement(LawyerProcessView,
    {draft, selections, onOpen() {}, onSource() {}}));
  const positions = ['1 January 2025','Later on 1 January 2025','January through March 2025','3 March 2025']
    .map(value => html.indexOf(value));
  assert.ok(positions.every(position => position >= 0));
  assert.deepEqual([...positions].sort((a,b) => a-b), positions);
  assert.match(html, /data-event-kind="nda"/);
  assert.match(html, /data-event-kind="proposal"/);
  assert.match(html, /data-event-kind="process"/);
  assert.match(html, /Standstill.*Not stated/);
  assert.match(html, /Cash.*\$20.*per share/);
  assert.doesNotMatch(html, /Unselected event|Must not appear/);
});

test('distinct checked identity rows with the same exact party share one visible lane',()=>{
  const draft=fixture(),selections=[{party:'Party A',event_ids:['nda-a','proposal-a']},
    {party:'Party A',event_ids:['proposal-a','diligence-a']},{party:'Party A adviser',event_ids:['board-a']}];
  const before=structuredClone(selections),tree=LawyerProcessView({draft,selections});
  const lanes=nodes(tree,node=>node.type==='details'&&node.props.className==='lane');
  assert.equal(lanes.length,2);assert.deepEqual(selections,before);
  const first=renderToStaticMarkup(lanes[0]);assert.match(first,/3 recorded events/);
  assert.equal((first.match(/Later on 1 January 2025/g)||[]).length,1);
  assert(first.indexOf('1 January 2025')<first.indexOf('January through March 2025'));
});

function priced(id,date,party='Party A') {
  return {id,date:{label:date,start:date,end:date,precision:'DAY'},source_units:[0],
    card:{kind:'proposal',title:'Non-binding proposal',partyLabel:'FROM',party,terms:[]}};
}
function metric(event,value,qualifier='UP_TO',currency='$',kind='MAXIMUM') {
  return {event_id:event.id,proposal_record_id:'record-'+event.id,calculation_record_id:'calculation-'+event.id,
    metric:kind,value,currency,basis:'PER_SHARE',qualifier,label:`${qualifier==='UP_TO'?'Up to ':''}${currency}${value} per share`,source_units:[0]};
}
test('overview counts unique selected participants and NDAs, excludes target positions and unselected bidders',()=>{
  const events=[fixture().events[0],priced('bid','2025-01-01'),priced('counter','2025-01-02','Target'),priced('foreign','2025-01-03','Other')];
  const lanes=[{party:'Party A',event_ids:['nda-a','bid','counter']},{party:'Party A',event_ids:['nda-a']},{party:'Party B',event_ids:['nda-a']}];
  const before=structuredClone({events,lanes}),o=processOverview(events,lanes,{targetName:'Target'});
  assert.equal(o.participants.length,2);assert.equal(o.ndas.length,1);assert.deepEqual(o.bidders,['Party A']);
  assert.equal(o.increases,null);assert.deepEqual({events,lanes},before);
});
test('increase count uses immediate same-bidder exact headline values, not repeated terms or approximate amounts',()=>{
  const events=[priced('a','2025-01-01'),priced('b','2025-01-02'),priced('c','2025-01-03'),
    priced('d','2025-01-04'),priced('e','2025-01-05'),priced('counter','2025-01-06','Target')];
  const chartRows=[metric(events[0],30,'STATED','$','EQUIVALENT'),metric(events[1],39),metric(events[2],39),
    metric(events[3],70,'APPROXIMATE','$','EQUIVALENT'),metric(events[4],90)];
  const o=processOverview(events,[{party:'Party A',event_ids:events.map(event=>event.id)}],{targetName:'Target',chartRows});
  assert.equal(o.increases.length,1);assert.equal(o.increases[0].event.id,'b');assert.equal(o.increases[0].prior.id,'a');
  assert.equal(o.compared,2);assert.equal(o.uncompared,2);assert.deepEqual(o.increases[0].current.source_units,[0]);
});

test('holder-specific chart rows do not produce a false zero price-increase count',()=>{
  const events=[priced('a','2025-01-01'),priced('b','2025-01-02')];
  const rows=events.map((event,index)=>({...metric(event,7.5+index,'STATED','$','OFFERED_PRICE'),
    amount_source:{kind:'INPUT',input_index:0},range_role:'POINT',input_label:'Dell shares',
    calculation_subject:'Dell share price',consideration_text:'Different shareholder prices'}));
  const overview=processOverview(events,[{party:'Party A',event_ids:['a','b']}],{targetName:'Target',chartRows:rows});
  assert.equal(overview.increases,null);assert.equal(overview.compared,0);
});

test('checked offer identity excludes joint negotiations from price comparisons and their denominator',()=>{
  const revision='price-count-review';
  const events=[priced('a','2025-01-01'),priced('joint','2025-01-02','Target and Party A'),priced('b','2025-01-03')];
  for(const event of events)event.preparedDetail={schema:'combined-event-detail/1',event:{event_id:event.id},
    binding:{reading_revision:revision},proposal:{origin:{status:'STATED',actor:event.card.party,target:'Target',
      is_bidder_proposal:event.id!=='joint',references:[{owner_event_id:event.id,
        record_ref:{concept_id:event.id==='joint'?'negotiation.event':'bid.proposal'}}]}}};
  const selections=[{party:'Party A',event_ids:events.map(event=>event.id)}];
  const options={targetName:'Target',readingRevision:revision,typedDataRequired:true,typedDataReady:true,
    chartRows:[metric(events[0],30),metric(events[1],60),metric(events[2],40)]};
  const result=processOverview(events,selections,options);
  assert.equal(result.proposalCount,2);assert.equal(result.compared,1);assert.equal(result.uncompared,0);
  assert.deepEqual(result.increases.map(row=>[row.event.id,row.prior.id]),[['b','a']]);
  events[1].card.party='Party A';
  assert.equal(processOverview(events,selections,options).increases[0].prior.id,'a');
  events[2].preparedDetail.proposal.origin.status='UNKNOWN';
  assert.equal(processOverview(events,selections,options).increases,null);
});

test('SecureWorks counts five checked bidders and fourteen offers, not collective NDA lanes',{
  skip:!require('node:fs').existsSync('.extract-runs/secureworks-product-chart-20261018/basis.json')
},()=>{
  const fs=require('node:fs'),directory='.extract-runs/secureworks-product-chart-20261018';
  const basis=JSON.parse(fs.readFileSync(directory+'/basis.json')),reading=JSON.parse(fs.readFileSync(directory+'/reading.json'));
  const prepared=require('../lib/server/combined-event-detail').createCombinedEventDetailPreparation(basis);
  const events=reading.draft.events.map(event=>({...event,preparedDetail:prepared.getEventDetail(event.id)}));
  const overview=processOverview(events,reading.viewSelections.process,{readingRevision:reading.revision,
    typedDataRequired:true,typedDataReady:true,targetName:'Company',chartRows:reading.viewSelections.proposal_chart});
  assert.deepEqual([...overview.bidders].sort(),['Party A','Party B','Party C','Party D','Thoma Bravo/Sophos']);
  assert.equal(overview.proposalCount,14);assert.equal(overview.increases,null);
  assert.equal(overview.participants.length,7);assert.equal(overview.ndas.length,2);
});

test('typed bidder metric excludes joint negotiation positions without removing process history',()=>{
  const revision='a'.repeat(64),events=[priced('bid','2025-01-01','Misleading card label'),
    priced('joint','2025-01-02','Target and Party A'),priced('counter','2025-01-03','Target')];
  events[1].card.title='Target and Party A agree milestones';
  for(const [index,event] of events.entries())event.preparedDetail={schema:'combined-event-detail/1',
    event:{event_id:event.id},binding:{reading_revision:revision},proposal:{origin:{status:'STATED',
      actor:index===0?'Party A':event.card.party,target:index===0?'Target':null,is_bidder_proposal:index===0,
      references:[{owner_event_id:event.id,record_ref:{record_id:'record-'+event.id,concept_id:index===0?'bid.proposal':'negotiation.event'}}]}}};
  const selections=[{party:'Party A',event_ids:events.map(event=>event.id)}];
  const options={readingRevision:revision,typedDataRequired:true,typedDataReady:true};
  assert.deepEqual(processOverview(events,selections,options).bidders,['Party A']);
  events[0].preparedDetail.proposal.origin.target=null;
  assert.deepEqual(processOverview(events,selections,options).bidders,['Party A']);
  assert.equal(processOverview(events,selections,options).proposalCount,1);
  const html=renderToStaticMarkup(React.createElement(LawyerProcessView,{draft:{events},selections,...options}));
  assert.match(html,/Target and Party A/);assert.match(html,/3 recorded events/);
  assert.equal(processOverview(events,selections,{...options,typedDataReady:false}).bidders,null);
  assert.equal(processOverview(events,selections,{...options,readingRevision:'b'.repeat(64)}).bidders,null);
  events[0].preparedDetail.proposal.origin.actor=null;
  assert.equal(processOverview(events,selections,options).bidders,null);
  events[0].preparedDetail.proposal.origin.actor='Party A';
  events[0].preparedDetail.proposal.origin.references[0].owner_event_id='wrong-event';
  assert.equal(processOverview(events,selections,options).bidders,null);
});
test('missing amounts and ambiguous same-day bids prevent jumping back to an older comparable value',()=>{
  const events=[priced('a','2025-01-01'),priced('missing','2025-01-02'),priced('b','2025-01-03')];
  const options={targetName:'Target',chartRows:[metric(events[0],30),metric(events[2],50)]};
  const lanes=[{party:'Party A',event_ids:events.map(event=>event.id)}];
  assert.equal(processOverview(events,lanes,options).increases.length,0);
  events.push(priced('same-day','2025-01-03'));options.chartRows.push(metric(events.at(-1),70));
  lanes[0].event_ids.push('same-day');assert.equal(processOverview(events,lanes,options).increases.length,0);
});
test('exclusivity chronology keeps conditional requests, entered agreements and termination distinct with exact source links',()=>{
  const events=[
    {id:'request',date:{label:'1 March'},card:{kind:'proposal',title:'Proposal',partyLabel:'FROM',party:'Party A',terms:[{label:'Exclusivity',text:'Requested through 8 March, if CVR terms aligned.',source_units:[3]}]}},
    {id:'grant',date:{label:'2 March'},card:{kind:'event',title:'Exclusivity begins',points:[{text:'The parties agreed to negotiate exclusively.',source_units:[4]}]}},
    {id:'end',date:{label:'3 March'},card:{kind:'event',title:'Exclusivity terminates',points:[{text:'Promptly after the call.',source_units:[5]}]}}
  ];
  const selections=[{party:'Party A',event_ids:events.map(event=>event.id)}],o=processOverview(events,selections,{targetName:'Target'});
  assert.deepEqual(o.exclusivity.map(row=>row.event.id),['request','grant','end']);
  assert.equal(o.exclusivity[0].claims[0].text,'Requested through 8 March, if CVR terms aligned.');
  const calls=[],tree=LawyerProcessView({draft:{events},selections,targetName:'Target',onSource:(...args)=>calls.push(args)});
  nodes(tree,node=>node.props?.className==='activitySource')[0].props.onClick();assert.deepEqual(calls,[['request',[3]]]);
  const html=renderToStaticMarkup(tree);assert.match(html,/Requests and conditional authority are not agreements/);assert.doesNotMatch(html,/days in exclusivity|Extension granted/);
});

test('saved Metsera overview has eight participants, seven NDAs, three bidders and six exact headline increases',{
  skip:require('node:fs').existsSync(require('node:path').join(__dirname,'../.extract-runs/combined-product-metsera-20260913/lawyer-reading-previews/e739f051eaedecf9c67d282de5444f5fcefc2bcad79bde8ad52e10ea05341e12.json'))?false:'Private saved reading is not present.'
},async()=>{
  const p=await require('../lib/server/lawyer-reading-preview').loadLawyerReadingPreview({source:'shared',revision:'e739f051eaedecf9c67d282de5444f5fcefc2bcad79bde8ad52e10ea05341e12',directory:require('node:path').resolve(__dirname,'..')});
  const o=processOverview(p.draft.events,p.viewSelections.process,{chartRows:p.viewSelections.proposal_chart,targetName:'Metsera'});
  assert.equal(o.participants.length,8);assert.equal(o.ndas.length,7);assert.equal(o.bidders.length,3);
  assert.equal(o.increases.length,6);assert.equal(o.compared,9);assert.equal(o.uncompared,4);
  assert.equal(o.increases.filter(row=>row.event.card.party==='Party 2').length,1);
  assert.equal(o.exclusivity.length,13);
});

test('process event and source controls retain exact selected identities', () => {
  const draft = fixture();
  const opened = [], sourced = [];
  const tree = LawyerProcessView({draft, selections:[{party:'Party A', event_ids:['diligence-a']}],
    onOpen:(...args) => opened.push(args), onSource:(...args) => sourced.push(args)});
  nodes(tree, node => node.props?.['data-action'] === 'open')[0].props.onClick();
  nodes(tree, node => node.props?.['data-action'] === 'source')[0].props.onClick();
  assert.deepEqual(opened, [['diligence-a']]);
  assert.deepEqual(sourced, [['diligence-a',[2,3]]]);
});

test('missing process selections do not trigger automatic party classification', () => {
  const html = renderToStaticMarkup(React.createElement(LawyerProcessView,
    {draft:fixture(), selections:null, onOpen() {}, onSource() {}}));
  assert.match(html, /Process selections are unavailable/);
  assert.doesNotMatch(html, /Party A received data-room access|Unselected event/);
});

test('typed exclusivity survives short cards and keeps Board authority separate from party lanes',()=>{
  const revision='a'.repeat(64),draft=fixture(),board=draft.events.find(e=>e.id==='board-a');
  const binding={reading_revision:revision};
  const reference={record_ref:{record_id:'authority'},owner_event_id:board.id,source_indices:[4],evidence_span_ids:['exact-evidence']};
  board.preparedDetail={schema:'combined-event-detail/1',event:{event_id:board.id},binding,
    process:{exclusivity:[{concept_id:'exclusivity.conditional_authorisation',status:'STATED',
      action_state:{status:'STATED',value:'CONDITIONALLY_AUTHORISED'},value:{authorised_counterparty:'Party A',
        conditions:['Unless a superior proposal emerges.','Provided milestone alignment.'],scheduled_end_at:'8 March, 9 a.m.'},
      references:[reference],claim_ids:['conditional-claim']}]},display_claims:[{claim_id:'conditional-claim',
      text:'The Board gave conditional authority only.',references:[reference]}]};
  const selections=[{party:'Party A',event_ids:['proposal-a']}],options={readingRevision:revision,typedDataRequired:true,typedDataReady:true};
  const before=structuredClone({draft,selections});
  const overview=processOverview(draft.events,selections,options);
  assert.equal(overview.exclusivityState,'TYPED');assert.deepEqual(overview.exclusivity.map(row=>row.event.id),['board-a']);
  assert.match(overview.exclusivity[0].claims[0].text,/Conditionally authorised.*Unless.*Provided/);
  assert(!overview.exclusivity[0].claims.some(row=>row.text.includes('Further work was required')));
  assert.deepEqual(overview.exclusivity[0].claims[0].source_units,[4]);
  assert.deepEqual({draft,selections},before);
  assert.deepEqual(processOverview(draft.events,selections,{...options,typedDataReady:false}).exclusivity,[]);
  assert.equal(processOverview(draft.events,selections,{...options,readingRevision:'b'.repeat(64)}).exclusivityState,'UNAVAILABLE');
  const html=renderToStaticMarkup(React.createElement(LawyerProcessView,{draft,selections,...options,typedDataReady:false}));
  assert.match(html,/No complete activity list is shown/);assert.doesNotMatch(html,/The Board gave conditional authority only/);
});

test('all eight saved exclusivity records remain available independently of shortened wording',{
  skip:require('node:fs').existsSync(require('node:path').join(__dirname,'../.extract-runs/combined-account-summary-successor-baseline-20260914/basis.json'))?false:'Private saved account is not present.'
},()=>{
  const basis=JSON.parse(require('node:fs').readFileSync(require('node:path').join(__dirname,
    '../.extract-runs/combined-account-summary-successor-baseline-20260914/basis.json')));
  const derived=require('../lib/server/combined-reading-views').deriveCombinedReadingViews({basis});
  const prepared=require('../lib/server/combined-event-detail').createCombinedEventDetailPreparation({...basis,layout:derived.layout});
  const events=derived.reading.draft.events.map(event=>({...event,card:{kind:'event',title:'Short action',points:[]},
    preparedDetail:prepared.getEventDetail(event.id)}));
  const options={readingRevision:derived.reading.revision,typedDataRequired:true,typedDataReady:true};
  const originalEvents=derived.reading.draft.events.map(event=>({...event,preparedDetail:prepared.getEventDetail(event.id)}));
  const bidderOverview=processOverview(originalEvents,derived.reading.viewSelections.process,options);
  assert.deepEqual([...bidderOverview.bidders].sort(),['Party 1','Party 2','Pfizer']);
  const joint=originalEvents.find(event=>event.id==='occurrence:70e26ca1d563575c733a220c628d6d1411a8648cb4756e7f81f4fe5e0b318c37');
  assert.equal(joint.preparedDetail.proposal.origin.is_bidder_proposal,false);
  assert.equal(joint.preparedDetail.proposal.origin.actor,'Metsera and Party 1');
  assert(derived.reading.viewSelections.process.some(lane=>lane.event_ids.includes(joint.id)));
  const overview=processOverview(events,derived.reading.viewSelections.process,options);
  assert.equal(overview.exclusivity.length,7);
  assert.equal(overview.exclusivity.flatMap(row=>row.claims.filter(claim=>claim.record_id)).length,8);
  const board='occurrence:111750c8fb7912320398d94a132d3109e45b40c5d484f8380b237bfce96991f1';
  assert(!derived.reading.viewSelections.process.some(lane=>lane.event_ids.includes(board)));
  assert(overview.exclusivity.some(row=>row.event.id===board));
  assert(overview.exclusivity.flatMap(row=>row.supportingClaims||[]).some(row=>row.text.includes('14-day exclusivity')));
  assert(overview.exclusivity.flatMap(row=>row.claims).some(row=>row.text.startsWith('Agreement entered.')));
  assert(overview.exclusivity.flatMap(row=>row.claims).some(row=>row.text.startsWith('Agreement terminated.')));
});

test('typed activity does not append repeated card wording but retains every exact supporting claim and source',()=>{
  const revision='a'.repeat(64),draft=fixture(),event=draft.events[3];
  const ref={record_ref:{record_id:'request'},owner_event_id:event.id,source_indices:[4],evidence_span_ids:['evidence']};
  const otherRef={...ref,record_ref:{record_id:'change'},source_indices:[5]};
  const shared={claim_id:'shared',text:'Requested 14 days, only if milestones align.',references:[ref,otherRef]};
  const title={claim_id:'title',text:event.card.title,references:[ref]};
  const distinct={claim_id:'distinct',text:'A separate funding condition remains.',references:[ref]};
  event.preparedDetail={schema:'combined-event-detail/1',event:{event_id:event.id},binding:{reading_revision:revision},
    process:{exclusivity:[
      {status:'STATED',action_state:{status:'STATED',value:'REQUESTED'},value:{conditions:['Only if milestones align.']},
        references:[ref],claim_ids:['shared','title','distinct']},
      {status:'STATED',action_state:{status:'STATED',value:'PROPOSED_CHANGE'},value:{},references:[otherRef],claim_ids:['shared']}
    ]},display_claims:[title,shared,distinct,{claim_id:'unrelated',text:'Unrelated advice.',references:[ref]}]};
  const selections=[{party:'Party A',event_ids:['proposal-a']}],options={readingRevision:revision,typedDataRequired:true,typedDataReady:true};
  const original=structuredClone(draft),o=processOverview(draft.events,selections,options),row=o.exclusivity[0];
  assert.equal(row.claims.length,2);assert(row.claims.every(claim=>claim.record_id&&!claim.claim_id));
  assert.deepEqual(row.supportingClaims.map(claim=>claim.claim_id),['title','shared','distinct']);
  assert.deepEqual(row.supportingClaims[1].source_units,[4,5]);
  const opened=[],sourced=[],tree=LawyerProcessView({draft,selections,...options,onOpen:id=>opened.push(id),onSource:(...args)=>sourced.push(args)});
  const expansion=nodes(tree,node=>node.props?.['data-process-supporting-wording']===event.id)[0];
  assert.equal(expansion.type,'details');assert.equal(expansion.props.open,undefined);
  const html=renderToStaticMarkup(expansion);
  assert.equal(html.split(shared.text).length-1,1);assert.match(html,/A separate funding condition remains/);
  assert.doesNotMatch(html,/Unrelated advice/);
  nodes(expansion,node=>node.props?.className==='activitySource')[1].props.onClick();
  assert.deepEqual(sourced,[[event.id,[4,5]]]);
  nodes(tree,node=>node.type==='button'&&node.props.children===event.card.title)[0].props.onClick();
  assert.deepEqual(opened,[event.id]);assert.deepEqual(draft,original);
});
