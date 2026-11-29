'use strict';

const test=require('node:test');
const assert=require('node:assert/strict');

const ids=Array.from({length:8},(_,index)=>'combined-event-claim:'+(index+1).toString(16).padStart(64,'0'));
const source=index=>[index];
function row(index,section,text,topic='Term') {
  return {id:ids[index],topic,text,source_units:source(index),section};
}
function proposal() {
  return {id:'occurrence:'+'a'.repeat(64),date:{label:'September 1'},card:{kind:'proposal',title:'Revised proposal',partyLabel:'FROM',party:'Party 1',note:null,
    terms:[
      {label:'Consideration',text:'$50 cash plus a CVR.',prefix:null,emphasis:null,previous:null,record_ids:[ids[0]],source_units:source(0)},
      {label:'Changes',text:'Cash increased from $45.',prefix:null,emphasis:null,previous:null,record_ids:[ids[1]],source_units:source(1)},
      {label:'Condition',text:'Subject to diligence.',prefix:null,emphasis:null,previous:null,record_ids:[ids[2]],source_units:source(2)}
    ]},card_sources:{title:source(0),party:source(0)},detail:{
      discussion:[row(3,'discussion','The proposal was delivered.','Discussion')],advice:[row(4,'advice','Counsel identified an open issue.','Advice or opinion')],
      decisions:[row(5,'decisions','The Board directed a response.','Decision or direction')],
      terms:[row(0,'terms','$50 cash plus a CVR.'),row(1,'terms','Cash increased from $45.'),row(2,'terms','Subject to diligence.'),row(6,'terms','Non-binding.')],
      follow_up:[row(7,'follow_up','The parties continued discussions.','After the event')]},related:[]};
}
const reference=index=>({record_ref:{record_id:'candidate:'+String(index).padStart(64,'0')},source_indices:[index]});
const field=(value,index)=>({status:'STATED',value,references:[reference(index)]});
test('reported financing context remains a separate quotation with its exact source button',()=>{
 const React=require('react'),{renderToStaticMarkup}=require('react-dom/server'),{LawyerEventDetails}=require('../components/storylines/LawyerEventDetails');
 const event=proposal(),detail=preparedProposal(event,event),text='Buyer believed prior approvals remained valid, but had not recently discussed financing with its lenders.';
 detail.proposal.reported_source_context=[{event_id:event.id,heading:'Reported financing context',text,source_indices:[3]}];
 const html=renderToStaticMarkup(React.createElement(LawyerEventDetails,{event,events:[event],preparedDetail:detail,styles:{},inlineSource:indices=>React.createElement('button',{type:'button','data-source':indices.join(',')},'Source'),onJump(){}}));
 const $=require('cheerio').load(html),section=$('[data-detail-section="reported-financing-context"]');assert.equal(section.length,1);assert.equal(section.find('h3').text(),'Reported financing context');assert.equal(section.find('p').text(),text);assert.equal(section.find('button').attr('data-source'),'3');assert.equal(section.find('button').attr('type'),'button');
});
test('NDA detail retains checked standstill statements independently of the timeline card',()=>{
  const React=require('react'),{renderToStaticMarkup}=require('react-dom/server');
  const {LawyerEventDetails}=require('../components/storylines/LawyerEventDetails');
  for(const text of ['No standstill provisions.','Whether the agreement contained a standstill provision is not stated.']){
    const event=proposal();event.card={kind:'nda',title:'NDA signed',parties:['Target','Bidder'],standstill:text};
    event.card_sources={title:[0],parties:[0],standstill:[0]};
    event.detail={discussion:[],advice:[],decisions:[],terms:[row(0,'terms',text)],follow_up:[]};
    const detail=preparedProposal(event,event);detail.proposal=null;detail.related_events=[];
    detail.nda={signing:[],standstill:[],standstill_claims:[{claim_id:ids[0],text,references:[reference(0)]}]};
    const html=renderToStaticMarkup(React.createElement(LawyerEventDetails,{event,events:[event],preparedDetail:detail,styles:{},
      inlineSource:indices=>React.createElement('cite',{'data-source':indices.join(',')}),onJump(){}}));
    const $=require('cheerio').load(html),primary=$('[data-detail-section="prepared-standstill"]');
    assert.equal(primary.find('p').text(),text);assert.equal(primary.find('cite').attr('data-source'),'0');
    assert.equal($('[id="lawyer-record-'+ids[0]+'"]').length,1);
  }
});
test('missing checked NDA provision does not infer absence from card wording',()=>{
  const React=require('react'),{renderToStaticMarkup}=require('react-dom/server');
  const {LawyerEventDetails}=require('../components/storylines/LawyerEventDetails');
  const event=proposal();event.card={kind:'nda',title:'NDA signed',parties:['Target','Bidder'],standstill:'No standstill provisions.'};
  event.detail={discussion:[],advice:[],decisions:[],terms:[],follow_up:[]};
  const detail=preparedProposal(event,event);detail.proposal=null;detail.related_events=[];
  detail.nda={signing:[],standstill:[],standstill_claims:[]};
  const html=renderToStaticMarkup(React.createElement(LawyerEventDetails,{event,events:[event],preparedDetail:detail,styles:{},inlineSource:()=>null,onJump(){}}));
  assert.doesNotMatch(html,/No standstill provisions|prepared-standstill/);
});
test('document history vanishes only when every title and claim is already shown elsewhere',()=>{
  const React=require('react'),{renderToStaticMarkup}=require('react-dom/server');
  const {LawyerEventDetails}=require('../components/storylines/LawyerEventDetails');
  const event=proposal();event.card={kind:'nda',title:'NDA signed',parties:['Target','Bidder'],standstill:'No standstill.'};
  event.card_sources={title:[0],parties:[0],standstill:[0]};
  event.detail={discussion:[],advice:[],decisions:[],terms:[row(0,'terms','No standstill.')],follow_up:[]};
  const detail=preparedProposal(event,event);detail.proposal=null;detail.related_events=[];
  const claim={claim_id:ids[0],text:'No standstill.',references:[reference(0)]};
  detail.nda={signing:[],standstill:[],standstill_claims:[claim]};
  detail.documents.histories=[{title:null,title_claim:null,claims:[claim]}];
  const render=()=>require('cheerio').load(renderToStaticMarkup(React.createElement(LawyerEventDetails,{
    event,events:[event],preparedDetail:detail,styles:{},inlineSource:()=>null,onJump(){}})));
  const before=JSON.stringify(detail),empty=render();
  assert.equal(empty('[data-detail-section=prepared-document-history]').length,0);
  assert.equal(empty('[data-detail-section=prepared-standstill] p').text(),'No standstill.');
  assert.equal(JSON.stringify(detail),before);
  detail.documents.histories[0].claims.push({claim_id:ids[6],text:'Separate surviving provision.',references:[reference(6)]});
  const surviving=render();
  assert.equal(surviving('[data-detail-section=prepared-document-history] p').text(),'Separate surviving provision.');
  assert.equal(surviving('[data-detail-section=prepared-standstill] p').text(),'No standstill.');
});
test('earlier generation notes retain exact text in the existing closed detail area',()=>{
  const React=require('react'),{renderToStaticMarkup}=require('react-dom/server');
  const {LawyerEventDetails}=require('../components/storylines/LawyerEventDetails');
  const event=proposal(),prior=proposal();prior.id='occurrence:'+'b'.repeat(64);
  event.reading_limitations=['The earlier summary omitted a controlling condition.'];
  const detail=preparedProposal(event,prior);
  const render=()=>require('cheerio').load(renderToStaticMarkup(React.createElement(LawyerEventDetails,{event,events:[event,prior],
    preparedDetail:detail,styles:{},inlineSource:()=>null,onJump(){}})));
  assert.equal(render()('[data-detail-section="reading-limitations"] summary').text(),'Reading limitations (1)');
  detail.reading_notes_origin='EARLIER_GENERATION';const $=render(),section=$('[data-detail-section="reading-limitations"]');
  assert.equal(section.find('summary').text(),'Earlier generation notes (1)');
  assert.equal(section.find('li').text(),event.reading_limitations[0]);
  assert.equal(section.find('details').attr('open'),undefined);
  assert.equal($('body').text().includes('resolved'),false);
});
function preparedProposal(event,prior) {
  return {schema:'combined-event-detail/1',event:{event_id:event.id,kind:'PROPOSAL',date:event.date,title:event.card.title,
    display_title:null,subjects:[]},fact_acceptance:false,human_review:'NOT_REVIEWED',source_semantics:'NOT_NEWLY_CHECKED',
    proposal:{origin:{actor:'Party 1',is_bidder_proposal:true,references:[reference(0)]},current:{consideration:field('$50 cash plus a CVR.',0),
      terms_and_conditions:[{concept_id:'negotiation.event',value:{subject:'Closing condition',disclosed_position:'Subject to diligence.',
        conditions:['Financing condition.']},references:[reference(2)]}]},characterisation:field('Non-binding',0),
      prior_offers:[{event:{event_id:prior.id,date:prior.date,title:prior.card.title},consideration:field('$45 cash.',9),
        terms_and_conditions:[],proofs:[],basis:['EXPLICIT_CHANGES_RELATIONSHIP']}],
      explicit_changes:[{value:{description:'Upfront cash increased from $45 to $50.'},prior_reference_status:'NOT_BOUND',references:[reference(3)]}],
      calculations:[{calculation_kind:'PREMIUM',subject:'Adviser risk-adjusted value compared with closing share price.',
        result:{status:'STATED',amount:'64',unit:'PERCENT',basis:null,currency:null,origin:'SOURCE_REPORTED'},
        inputs:[{label:'Adviser risk-adjusted value',amount:'54.76'},{label:'Closing market share price',amount:null}],
        formula:null,basis_status:'COMPARISON_AMOUNT_NOT_STATED',premium_basis_kind:'OTHER_COMPARISON_NOT_AN_OFFER_PRICE',
        new_calculation_performed:false,references:[reference(4)]}],gaps:['Missing comparison prices remain unknown.']},
    board:null,nda:null,negotiation:null,process:{contacts:[],actions:[],exclusivity:[]},documents:{histories:[],signings:[]},
    related_events:[{relationship:'CHANGES',action_label:'Changes',orders_events:false,event:{event_id:prior.id,date:prior.date,
      title:prior.card.title,display_title:null,kind:'PROPOSAL',subjects:[]},proof:{claim_id:ids[1],text:'Cash increased from $45.',references:[reference(1)]}}]};
}

test('proposal detail uses exact typed term links and retains every saved claim once',()=>{
  const {buildEventDetailPlan}=require('../components/storylines/LawyerEventDetails'),event=proposal();
  const plan=buildEventDetailPlan(event),titles=plan.sections.map(section=>section.title);
  assert.deepEqual(titles,['Consideration','Terms and conditions',
    'Proposal context','Advice and assessment','Decisions and directions','Next steps']);
  const planned=plan.sections.flatMap(section=>section.rows.map(row=>row.id));
  assert.deepEqual(planned.sort(),ids.slice().sort());assert.equal(new Set(planned).size,ids.length);
  assert.equal(plan.sections[0].rows[0].display_label,'Consideration');
  assert.equal(plan.sections[1].rows[0].display_label,'Changes');
  assert.equal(plan.sections[1].rows[1].display_label,'Condition');
});

test('event kinds use legal reading headings without inventing a term state',()=>{
  const {buildEventDetailPlan}=require('../components/storylines/LawyerEventDetails');
  const base=proposal(),detail=base.detail;
  assert.deepEqual(buildEventDetailPlan({...base,card:{kind:'board',title:'Board meeting',attendees:[],determinations:[],subject:null,assessment:null},detail}).sections.map(row=>row.title),
    ['Matters considered','Key reasons and advice','Decisions and directions','Terms considered','Conditional next steps']);
  assert.deepEqual(buildEventDetailPlan({...base,card:{kind:'nda',title:'NDA signed',parties:['Target','Bidder'],standstill:'No standstill.'},detail}).sections.map(row=>row.title),
    ['Agreement context','Key provisions','Advice and assessment','Decisions and directions','What followed']);
  assert.deepEqual(buildEventDetailPlan({...base,card:{kind:'event',title:'Terms negotiated',points:[]},detail}).sections.map(row=>row.title),
    ['Positions and discussion','Advice and assessment','Decisions and directions','Terms and positions','Next steps']);
});

test('relationship labels depend only on saved relationship type and event kinds',()=>{
  const {relatedEventLabel}=require('../components/storylines/LawyerEventDetails');
  const event=proposal(),board={card:{kind:'board'}},prior={card:{kind:'proposal'}},other={card:{kind:'event'}};
  assert.equal(relatedEventLabel(event,board,{relationship:'RESPONDS_TO'}),'Responds to');
  assert.equal(relatedEventLabel(event,prior,{relationship:'CHANGES'}),'Changes');
  assert.equal(relatedEventLabel(event,other,{relationship:'FOLLOWS'}),'Follows');
  assert.equal(relatedEventLabel(event,other,{relationship:'SAME_SUBJECT'}),'Concerns the same subject as');
});

test('rendered detail keeps exact record anchors, sources and checked proposal comparisons',()=>{
  const React=require('react'),{renderToStaticMarkup}=require('react-dom/server');
  const {LawyerEventDetails}=require('../components/storylines/LawyerEventDetails'),event=proposal();
  const prior={...proposal(),id:'occurrence:'+'b'.repeat(64),date:{label:'August 1'},card:{...proposal().card,title:'Prior proposal'}};
  event.related=[{event_id:prior.id,relationship:'CHANGES',basis:'Cash increased from $45.',source_units:[1]}];
  const inlineSource=(indices,label)=>React.createElement('cite',{'data-source':indices.join(','),'data-label':label});
  const html=renderToStaticMarkup(React.createElement(LawyerEventDetails,{event,events:[event,prior],styles:new Proxy({},{get:(_row,key)=>key}),
    inlineSource,onJump(){}}));
  for(const id of ids)assert.match(html,new RegExp(`id="lawyer-record-${id}"`));
  assert.match(html,/Related events/);assert.equal((html.match(/Cash increased from \$45\./g)||[]).length,1);
  assert.match(html,/data-source="1"/);assert.doesNotMatch(html,/premium/i);
});

test('prepared proposal renders only checked prior offers and preserves premium limits',()=>{
  const React=require('react'),{renderToStaticMarkup}=require('react-dom/server');
  const {LawyerEventDetails}=require('../components/storylines/LawyerEventDetails'),event=proposal();
  const prior={...proposal(),id:'occurrence:'+'b'.repeat(64),date:{label:'August 1'},card:{...proposal().card,title:'Prior proposal'}};
  event.related=[{event_id:prior.id,relationship:'CHANGES',basis:'Cash increased from $45.',source_units:[1]}];
  const inlineSource=(indices,label)=>React.createElement('cite',{'data-source':indices.join(','),'data-label':label});
  const html=renderToStaticMarkup(React.createElement(LawyerEventDetails,{event,events:[event,prior],preparedDetail:preparedProposal(event,prior),
    styles:new Proxy({},{get:(_row,key)=>key}),inlineSource,onJump(){}}));
  assert.match(html,/>Bidder</);assert.match(html,/>Consideration</);assert.doesNotMatch(html,/Stated by|Supporting record detail|Current consideration/);
  assert.match(html,/Terms and conditions/);assert.match(html,/Prior proposal/);assert.match(html,/\$45 cash\./);
  assert.match(html,/64%/);assert.match(html,/The compared value is not an offer price\./);
  assert.match(html,/Closing market share price: amount not stated/);assert.match(html,/Formula not stated\./);
  assert.match(html,/No new calculation was performed\./);assert.equal((html.match(/Cash increased from \$45\./g)||[]).length,1);
  assert.match(html,new RegExp(`id="lawyer-record-${ids[1]}"`));assert.match(html,/data-source="4"/);
});

test('prepared target position is not labelled as a bidder proposal',()=>{
  const React=require('react'),{renderToStaticMarkup}=require('react-dom/server');
  const {LawyerEventDetails}=require('../components/storylines/LawyerEventDetails'),event=proposal();
  const detail=preparedProposal(event,event);detail.proposal.origin={actor:'Metsera',is_bidder_proposal:false,references:[reference(0)]};
  detail.proposal.current.consideration=field('Metsera proposed $70.',0);detail.proposal.prior_offers=[];detail.related_events=[];
  const html=renderToStaticMarkup(React.createElement(LawyerEventDetails,{event,events:[event],preparedDetail:detail,
    styles:new Proxy({},{get:(_row,key)=>key}),inlineSource:()=>null,onJump(){}}));
  assert.match(html,/Target counterproposal/);assert.doesNotMatch(html,/>Bidder</);
});

test('a counsel merger draft is labelled Draft from, not a target counterproposal',()=>{
  const React=require('react'),{renderToStaticMarkup}=require('react-dom/server');
  const {LawyerEventDetails}=require('../components/storylines/LawyerEventDetails'),event=proposal();
  event.card.title='Hogan Lovells sends initial merger agreement draft to Pillsbury';
  const detail=preparedProposal(event,event);detail.proposal.origin={actor:'Hogan Lovells',is_bidder_proposal:false,references:[reference(0)]};
  const html=renderToStaticMarkup(React.createElement(LawyerEventDetails,{event,events:[event],preparedDetail:detail,styles:{},inlineSource:()=>null,onJump(){}}));
  assert.match(html,/Draft from/);assert.doesNotMatch(html,/Target counterproposal/);
});

test('same-party exact per-share summary prices supply a checked arithmetic delta',()=>{
  const {summaryConsiderationDelta}=require('../components/storylines/LawyerEventDetails');
  const prior=proposal(),current=proposal();
  prior.card.terms=[{label:'Consideration',text:'$160.00 per share, payable 40% in cash and 60% in stock.',source_units:[37]}];
  current.card.terms=[{label:'Consideration',text:'$163.00 per Inphi share: $66.00 cash plus stock valued at $97.00 using a fixed 2.323 exchange ratio.',source_units:[40]}];
  assert.deepEqual(summaryConsiderationDelta(current,prior),{value:3,source_units:[40,37]});
  current.card.party='Another party';assert.equal(summaryConsiderationDelta(current,prior),null);
});

function renderPrepared(event,detail) {
  const React=require('react'),{renderToStaticMarkup}=require('react-dom/server');
  const {LawyerEventDetails}=require('../components/storylines/LawyerEventDetails');
  return require('cheerio').load(renderToStaticMarkup(React.createElement(LawyerEventDetails,{event,events:[event],preparedDetail:detail,
    styles:{},inlineSource:indices=>React.createElement('cite',{'data-source':indices.join(',')}),onJump(){}})));
}

test('exact prepared title identity omits only its repeated discussion row after a display label change',()=>{
  const event=proposal(),detail=preparedProposal(event,event);
  const text='Board directs improvements and a revised proposal';
  event.card={kind:'event',title:'Board direction',points:[]};
  event.detail.discussion=[row(3,'discussion',text,'Discussion'),row(4,'discussion',text,'Discussion')];
  event.detail.advice=[];
  detail.proposal=null;detail.related_events=[];
  detail.event.display_title={claim_id:ids[3],text,owner_event_id:event.id,status:'PROPOSED_SOURCE_BOUND_CLAIM',
    placement:{claim_id:ids[3],detail_section:'discussion',card_role:'NONE',term_label:null},references:[reference(3)]};
  const before=structuredClone({event,detail});
  let $=renderPrepared(event,detail);
  assert.equal($(`[id="lawyer-record-${ids[3]}"]`).length,0);
  assert.equal($(`[id="lawyer-record-${ids[4]}"]`).length,1);
  assert.deepEqual({event,detail},before);
  for(const change of [d=>{d.event.display_title.owner_event_id='wrong';},
    d=>{d.event.display_title.references=[reference(4)];},d=>{d.event.display_title.placement.card_role='EVENT_POINT';},
    d=>{delete d.event.display_title;}]){
    const changed=structuredClone(detail);change(changed);$=renderPrepared(event,changed);
    assert.equal($(`[id="lawyer-record-${ids[3]}"]`).length,1);
  }
});

test('counterproposal wording does not determine which party made the proposal',()=>{
  const event=proposal();event.card.title='Counterproposal';
  for(const origin of [undefined,{actor:'Party 1',is_bidder_proposal:null,references:[]}]){
    const detail=preparedProposal(event,event);detail.proposal.origin=origin;
    const $=renderPrepared(event,detail);
    assert.equal($('[data-detail-section="proposal-origin"] span').first().text(),'Proposing party');
    assert.doesNotMatch($.html(),/Target counterproposal/);
  }
});

test('reviewed valuations retain each adviser, Forecasts, per-share value and exact Board date outside consideration',()=>{
  const React=require('react'),{renderToStaticMarkup}=require('react-dom/server'),cheerio=require('cheerio');
  const {LawyerEventDetails}=require('../components/storylines/LawyerEventDetails');
  const event=proposal(),detail=preparedProposal(event,event),owner={id:'board-owner',date:{label:'2025-09-21'},card:{kind:'board'}};
  const values=[['Goldman Sachs','51.64'],['Guggenheim Securities','51.73']];
  const rows=values.map(([adviser,amount],index)=>({calculation_kind:'CONSIDERATION',
    subject:`Risk-adjusted net present value of the September 14 Pfizer Proposal per share of Metsera common stock, calculated by ${adviser} based on the Forecasts and reported to the Board by members of Metsera management and the Board.`,
    result:{status:'STATED',amount,unit:'MONEY',basis:'PER_SHARE',currency:'$',origin:'SOURCE_REPORTED'},
    references:[reference(84)],display_association:{purpose:'REPORTED_VALUATION_PROPOSAL_DISPLAY_ONLY',
      valuation_proof_id:'proof-'+index,proposal_event_id:event.id,calculation_owner_event_id:owner.id,
      identity_proof:{references:[reference(66)]}}}));
  detail.proposal.calculations.push(...rows);const before=structuredClone(detail);
  const render=()=>cheerio.load(renderToStaticMarkup(React.createElement(LawyerEventDetails,{event,events:[event,owner],
    preparedDetail:detail,styles:{},inlineSource:indices=>React.createElement('cite',{'data-source':indices.join(',')}),onJump(){}})));
  const $=render(),section=$('[data-detail-section="reported-valuations"]');
  assert.equal(section.length,1);assert.equal(section.find('h3').text(),'Reported valuations');
  for(const [adviser,amount]of values){assert(section.text().includes(adviser));assert(section.text().includes('$'+amount+' per share'));
    assert(!$('[data-detail-section="proposal-consideration"]').text().includes(amount));}
  assert.equal(section.find('h4').length,2);assert.equal(section.find('cite[data-source="66,84"]').length,2);
  assert.equal((section.text().match(/based on the Forecasts/g)||[]).length,2);
  assert.equal((section.text().match(/2025-09-21/g)||[]).length,2);assert.deepEqual(detail,before);
  for(const mutate of [row=>{delete row.display_association;},row=>{row.display_association.proposal_event_id='other';},
    row=>{row.display_association.calculation_owner_event_id='missing';},row=>{row.result.origin='CALCULATED';},
    row=>{row.result.basis=null;},row=>{row.result.status='HELD';}]){
    detail.proposal.calculations=structuredClone(rows);detail.proposal.calculations.forEach(mutate);
    assert.equal(render()('[data-detail-section="reported-valuations"]').length,0);
  }
});

test('inbound navigation is separate and keeps its original source claim',()=>{
  const event=proposal(),detail=preparedProposal(event,event);
  detail.inbound_relationships=[{source_event_id:'board-event',target_event_id:event.id,relationship:'FOLLOWS',action_label:'Follows',
    event:{event_id:'board-event',kind:'BOARD',date:{label:'2025-09-14'},title:'Board meeting'},
    proof:{claim_id:'incoming-claim',owner_event_id:'board-event',text:'The Board discussed the earlier feedback.',references:[reference(67)]}}];
  const $=renderPrepared(event,detail),section=$('[data-detail-section="prepared-inbound"]');
  assert.equal(section.find('h3').text(),'Referenced by');
  assert.equal(section.find('small').text(),'Follows this event');
  assert.match(section.find('button').text(),/Board meeting.*2025-09-14/);
  assert.equal(section.find('cite').attr('data-source'),'67');
  assert.equal($('[id="lawyer-record-incoming-claim"]').length,1);
  const adapted=require('../components/storylines/LawyerEventDetails').adaptCombinedEventDetail(detail,event.id);
  assert.equal(adapted.inboundRelationships[0].event_id,'board-event');
  assert.equal(adapted.relationships.length,1);
});

test('an incoming document-title claim is displayed only in the return-link section',()=>{
  const {fixture,id,seal}=require('./helpers/combined-event-detail-fixture');
  const input=fixture({documents:true}),claim=input.event_account.events[1].claims[2];
  input.layout.views.documents=[{title_record_id:id('candidate',1),title_claim_id:claim.claim_id,
    claim_ids:[input.event_account.events[0].claims[0].claim_id]}];
  input.layout=seal('combined-lawyer-reading-layout',input.layout,'layout_id');
  const preparation=require('../lib/server/combined-event-detail').createCombinedEventDetailPreparation(input);
  const reading=require('../lib/server/combined-lawyer-reading-draft').createCombinedLawyerReadingDraft(input);
  const event=reading.draft.events.find(row=>row.id===id('occurrence',1));
  const $=renderPrepared(event,preparation.getEventDetail(event.id));
  assert.equal($(`[id="lawyer-record-${claim.claim_id}"]`).length,1);
  assert.equal($('[data-detail-section="prepared-inbound"]').find(`[id="lawyer-record-${claim.claim_id}"]`).length,1);
});

test('proposal sidebar uses the main card row classes and the verified party source',()=>{
  const React=require('react'),{renderToStaticMarkup}=require('react-dom/server');
  const {LawyerEventDetails}=require('../components/storylines/LawyerEventDetails'),event=proposal();
  const detail=preparedProposal(event,event);detail.proposal.origin.references=[reference(7)];
  const $=require('cheerio').load(renderToStaticMarkup(React.createElement(LawyerEventDetails,{event,events:[event],preparedDetail:detail,
    styles:new Proxy({},{get:(_row,key)=>key}),detailStyles:{proposalCard:'proposalCard'},
    inlineSource:indices=>React.createElement('cite',{'data-source':indices.join(',')}),onJump(){}})));
  const card=$('[data-detail-section="proposal-comparison"]');
  assert.ok(card.hasClass('offerC'));assert.ok(card.hasClass('proposalRowsB'));
  assert.equal(card.find('header > span').text(),'Bidder');
  assert.equal(card.find('header cite').attr('data-source'),'7');
  assert.equal(card.find('dl > .termRow').length,1);
  assert.equal(card.children('[data-detail-section="proposal-consideration"]').find('h3').text(),'Consideration');
  assert.equal(card.children('[data-detail-section="terms-and-conditions"]').length,1);
  assert.equal(card.children('[data-detail-section="proposal-consideration"]').next().attr('data-detail-section'),'terms-and-conditions');
  assert.equal(card.find('dd [data-detail-section="proposal-consideration"]').length,0);
  assert.deepEqual(card.find('dt').map((_,row)=>$(row).text()).get(),['Total','Upfront','CVR','Prior proposalSeptember 1']);
  assert.equal(card.find('[data-detail-section="prior-consideration"][open]').length,0);
  assert.doesNotMatch(card.text(),/Stated by|Consideration and earlier proposals|Current consideration/);
});

test('primary claims appear once while exact typed conditions remain expandable',()=>{
  const event=proposal(),detail=preparedProposal(event,event),before=JSON.stringify(detail);
  const $=renderPrepared(event,detail);
  assert.equal($('[data-detail-section="supplementary-typed"]').length,0);
  assert.equal($('[data-detail-section="all-proposal-terms"][open]').length,0);
  assert.match($('[data-detail-section="all-proposal-terms"]').text(),/Financing condition\./);
  assert.match($('body').text(),/Non-binding/);
  $('details').remove();
  assert.equal($('[data-detail-section="proposal-consideration"] dl dd').map((_,row)=>$(row).text()).get().join('|'),'Not separately stated|$50 cash|Amount not stated');
  assert.equal(($('body').text().match(/Subject to diligence\./g)||[]).length,1);
  assert.equal(JSON.stringify(detail),before);
});

test('one relationship proof retains every target and action with a single claim anchor',()=>{
  const event=proposal(),detail=preparedProposal(event,event);
  detail.related_events.push({...detail.related_events[0],relationship:'RESPONDS_TO',action_label:'Responds to',
    event:{...detail.related_events[0].event,event_id:'second-event',title:'Other Board meeting'}});
  const $=renderPrepared(event,detail),section=$('[data-detail-section="proposal-changes"]');
  assert.equal(section.find('button').length,2);
  assert.match(section.text(),/Changes/);assert.match(section.text(),/Responds to/);
  assert.equal(section.find('[id]').length,1);
  assert.equal((section.text().match(/Cash increased from \$45\./g)||[]).length,1);
});

test('value basis disclosure is removed without changing saved calculation data or source-stated changes',()=>{
  const event=proposal(),detail=preparedProposal(event,event);
  detail.proposal.calculations.push({calculation_kind:'CONSIDERATION',subject:'Disclosed cash and CVR components.',
    result:{status:'STATED',amount:'50',unit:'MONEY',origin:'SOURCE_REPORTED'},
    inputs:[{label:'Cash component; payment timing unspecified',amount:'45',currency:'$',amount_basis:'PER_SHARE'}],
    formula:'cash + contingent maximum',conversion_formula:'amount * rate',conversion_inputs:[{label:'Rate',amount:'1.2'}],
    references:[reference(5)]});
  const before=JSON.stringify(detail),$=renderPrepared(event,detail);
  assert.equal($('[data-detail-section="proposal-value-basis"]').length,0);
  assert.equal(JSON.stringify(detail),before);
  assert.match($('[data-detail-section="source-stated-changes"]').text(),/Upfront cash increased from \$45 to \$50/);
  assert.doesNotMatch($('body').text(),/Supporting record detail|Source-reported calculations/);
});

test('document heading uses its exact bound claim and does not invent execution status',()=>{
  const event=proposal(),detail=preparedProposal(event,event);
  const claim={claim_id:'document-title',text:'CVR Agreement drafts and terms',references:[reference(2)]};
  detail.documents.histories=[{title:'Long raw subject concerning all agreements',title_claim:claim,claims:[claim],identity:{},action_state:{status:'UNKNOWN'}}];
  const $=renderPrepared(event,detail),section=$('[data-detail-section="terms-and-conditions"]');
  assert.equal(section.find('h4').text(),claim.text);
  assert.equal(section.find('[id="lawyer-record-document-title"]').length,1);
  assert.equal((section.text().match(/CVR Agreement drafts and terms/g)||[]).length,1);
  assert.equal(section.find('table').length,1);
  assert.equal(section.find('th h4').text(),claim.text);
  assert.doesNotMatch($.text(),/Long raw subject|Execution is not established|Draft version is not assigned|status is not separately stated/);
});

test('untyped proposal terms are not labelled as conditions',()=>{
  const event=proposal(),detail=preparedProposal(event,event);
  event.detail.terms[3].text='The combined company would be named Example Rail.';
  const before=JSON.stringify({event,detail}),$=renderPrepared(event,detail);
  const rows=$('[data-detail-section="terms-and-conditions"] tr');
  const nameRow=rows.filter((_,element)=>$(element).text().includes('Example Rail'));
  assert.equal(nameRow.find('th').text(),'Term');
  const conditionRow=rows.filter((_,element)=>$(element).text().includes('Subject to diligence.'));
  assert.equal(conditionRow.find('th').text(),'Condition');
  assert.equal(JSON.stringify({event,detail}),before);
});

test('calculation detail retains reported origin, input roles, units, bases and conversion data',()=>{
  const event=proposal(),detail=preparedProposal(event,event),calculation=detail.proposal.calculations[0];
  calculation.result.origin='UNKNOWN';calculation.inputs[0]={...calculation.inputs[0],input_role:'COMPARISON_VALUE',unit:'MONEY',basis:'PER_SHARE',origin:'SOURCE_REPORTED'};
  calculation.formula='A / B - 1';calculation.conversion_formula='A * exchange_rate';
  calculation.conversion_inputs=[{label:'Exchange rate',amount:'1.2',origin:'SOURCE_REPORTED'}];
  const $=renderPrepared(event,detail),section=$('[data-detail-section="prepared-calculations"]');
  assert.equal(section.find('h3').text(),'Premia and valuation comparisons');
  assert.doesNotMatch(section.find('h3').text(),/Source-reported/);
  for(const text of ['unknown','comparison value','money','per share','source reported','A / B - 1','A * exchange_rate','Exchange rate','1.2'])assert.ok(section.text().includes(text),text);
  assert.doesNotMatch($.text(),/Do not show naked amounts/);
});

test('explicit leading conditions are highlighted without changing any proposition',()=>{
  const event=proposal();event.detail.decisions[0].text='Unless the offer improves, proceed with the IPO.';
  const $=renderPrepared(event,null),row=$('[data-detail-section="decisions"] p');
  assert.equal(row.text(),event.detail.decisions[0].text);
  assert.equal(row.find('[data-condition-lead]').text(),'Unless');
});
