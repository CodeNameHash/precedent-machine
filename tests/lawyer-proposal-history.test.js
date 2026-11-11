'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');
const React=require('react'),{renderToStaticMarkup}=require('react-dom/server'),cheerio=require('cheerio');
require.extensions['.css']=module=>{module.exports=new Proxy({},{get:(_target,key)=>key});};
const {LawyerProposalHistory,proposalHistoryGroups,proposalHistoryPresentation,orderedConsiderationTerm,considerationBreakdown}=require('../components/storylines/LawyerProposalHistory');
const {proposalTermReview}=require('../lib/storylines/proposal-term-review');
const {separateProposalConditions}=require('../lib/storylines/proposal-price-display');
const fixture=()=>[
  {id:'one',date:{label:'1 May'},card:{kind:'proposal',party:'Party A',terms:[{label:'Consideration',prefix:'Up to',emphasis:'$20',text:'per share in stock.',previous:'Previously $18',record_ids:['one'],source_units:[1]},{label:'Exclusivity',text:'Requested.'}],note:null}},
  {id:'two',date:{label:'2 May'},card:{kind:'proposal',party:'Party B',terms:[{label:'Consideration',text:'$21 per share in cash.'},{label:'Condition',text:'Subject to diligence.'}],note:null}}
];
test('proposal helper groups preserve literal saved parties',()=>{assert.deepEqual(proposalHistoryGroups(fixture()).map(row=>row.party),['Party A','Party B']);});
test('proposal helper groups place a joint record under each individual party',()=>{
  const event={id:'joint',date:{label:'1 May'},card:{kind:'proposal',party:'Metsera and Party 1',terms:[]}};
  assert.deepEqual(proposalHistoryGroups([event]).map(row=>[row.party,row.events[0].id]),[['Metsera','joint'],['Party 1','joint']]);
});
test('presentation entries require an exact current reading binding',()=>{
  const events=fixture(),metadata={reading_revision:'current',entries:[{event_id:'one',party:'Party A',values:[],terms:[]}]};
  assert.equal(proposalHistoryPresentation(events,metadata,'current').size,1);assert.equal(proposalHistoryPresentation(events,metadata,'old').size,0);
});
test('source-bound consideration ordering remains lossless',()=>{
  const term={label:'Consideration',text:'Approximately $4.5 billion aggregate cash, reported as $39.51 per Example common share.',source_units:[2],record_ids:['claim']};
  const values=[{amount:'4500000000',amount_basis:'AGGREGATE',currency:'$',origin:'SOURCE_REPORTED',source_units:[2]},
    {amount:'39.51',amount_basis:'PER_SHARE',currency:'$',origin:'SOURCE_REPORTED',source_units:[2]}];
  assert.equal(orderedConsiderationTerm(term,values).text,'$39.51 per Example common share; Approximately $4.5 billion aggregate cash.');
});
test('consideration breakdown keeps upfront, CVR, conditions and total at equal hierarchy',()=>{
  assert.deepEqual(considerationBreakdown({label:'Consideration',text:'$34 cash/share plus non-tradeable CVR, a conditional payment right, for up to $5 cash on timely milestones.'}),{
    upfront:'$34 cash/share',cvr:'up to $5 cash',total:'Up to $39 per share',
    cvrDetail:'on timely milestones',
    full:'$34 cash/share plus non-tradeable CVR, a conditional payment right, for up to $5 cash on timely milestones.'});
  const party2=considerationBreakdown({label:'Consideration',text:'$45/share plus non-tradeable CVR for up to $45 on clinical milestones without deadlines; each component an unspecified stock/cash mix.'});
  assert.equal(party2.upfront,'$45 per share');assert.equal(party2.cvr,'up to $45');assert.equal(party2.total,'Up to $90 per share');
  assert.match(party2.full,/^\$45\/share plus/);
  assert.match(party2.cvrDetail,/clinical milestones without deadlines/);
});
test('proposal history separates price and non-price review with changes inside term cells',()=>{
  const opened=[],$=cheerio.load(renderToStaticMarkup(React.createElement(LawyerProposalHistory,{events:fixture(),onOpen:event=>opened.push(event)})));
  assert.equal($('.priceTable tbody tr').length,2);assert.equal($('section.group').length,0);
  assert.deepEqual($('.priceTable thead th').map((_index,node)=>$(node).text()).get(),['Date','From','Total consideration','Upfront / form','CVR / contingent payment','Conditions']);
  assert.equal($('h2').length,0);
  assert.match($('.priceTable tbody tr').first().text(),/Up to \$20 per share.*Previously \$18.*in stock/);
  assert.equal($('[data-term-history="Exclusivity"]').length,0);
  assert.deepEqual($('.mode button').map((_index,node)=>[$(node).text(),$(node).attr('aria-selected')]).get(),['Price terms','true','Non-price terms','false']);
});

test('offer conditions retain negation and do not absorb payment triggers',()=>{
  const term=text=>({label:'Consideration',text,record_ids:['source-claim'],source_units:[84]});
  for(const condition of ['not subject to financing','not contingent on diligence','no longer subject to financing',
    'conditional upon confirmatory diligence','dependent on Finance Committee approval']){
    const input=term(`The offer was $43.00 per share, ${condition}.`),before=JSON.stringify(input);
    const split=separateProposalConditions(input);
    assert.equal(split.consideration.text,'The offer was $43.00 per share');
    assert.equal(split.conditions[0].text,`${condition}.`);
    assert.deepEqual(split.conditions[0].record_ids,input.record_ids);assert.deepEqual(split.conditions[0].source_units,input.source_units);
    assert.equal(JSON.stringify(input),before);
  }
  for(const text of ['$41 cash per share plus a $4 CVR contingent on Phase 3 initiation.',
    '$38.50 per share plus $7.50 per share payable upon FDA acceptance.']){
    const input=term(text);assert.equal(separateProposalConditions(input).consideration,input);
    assert.deepEqual(separateProposalConditions(input).conditions,[]);
  }
  const mixed=term('$41 cash per share plus a $4 CVR contingent on Phase 3 initiation, subject to confirmatory diligence.');
  const split=separateProposalConditions(mixed);
  assert.equal(split.consideration.text,'$41 cash per share plus a $4 CVR contingent on Phase 3 initiation');
  assert.equal(split.conditions[0].text,'subject to confirmatory diligence.');
  const cash=separateProposalConditions(term('$43 per share payable in cash, contingent on due diligence.'));
  assert.equal(cash.conditions[0].text,'contingent on due diligence.');
  const explicitOffer=separateProposalConditions(term('$41 cash plus a $4 CVR contingent on Phase 3 initiation; the offer remains contingent on diligence.'));
  assert.equal(explicitOffer.consideration.text,'$41 cash plus a $4 CVR contingent on Phase 3 initiation; the offer remains');
  assert.equal(explicitOffer.conditions[0].text,'contingent on diligence.');
  const ambiguous=term('$41 cash plus a $4 CVR contingent on Phase 3 initiation, contingent on diligence.');
  assert.equal(separateProposalConditions(ambiguous).consideration,ambiguous);
  assert.deepEqual(separateProposalConditions(ambiguous).conditions,[]);
});

test('installed Cougar offer condition is separate while RayzeBio CVR trigger remains with price',async()=>{
  const {loadCompletedDealCatalogue}=require('../lib/server/completed-deal-catalogue');
  const {readingRuntimeForSelection}=require('../lib/server/registered-combined-reading-page');
  const {LawyerEventBody}=require('../components/storylines/LawyerEventBody');
  for(const [key,id] of [['cougar','occurrence:441af2163c9e019de974870281f4f2fbe5f68ffd91761de18156a21d38ecfb39'],
    ['rayzebio','occurrence:8e7f7f4d69fd42a4c3be7bf3321afee60853992926f28e73254235bf7fccc7be']]){
    const deal=(await loadCompletedDealCatalogue()).deals.find(row=>row.key===key);assert(deal);
    const runtime=await readingRuntimeForSelection(deal.selection),page=await runtime.readPage(deal.selection);
    const event=page.preview.draft.events.find(row=>row.id===id);assert(event);
    const before=JSON.stringify(event),term=event.card.terms.find(row=>row.label==='Consideration');assert(term);
    const split=separateProposalConditions(term);
    const $=cheerio.load(renderToStaticMarkup(React.createElement(LawyerProposalHistory,{events:[event],dealName:deal.label})));
    const timeline=cheerio.load(renderToStaticMarkup(React.createElement(LawyerEventBody,{card:event.card,dealName:deal.label,styles:new Proxy({},{get:(_target,name)=>name})})));
    if(key==='cougar'){
      assert.deepEqual(term.source_units,[84]);
      assert.equal(split.conditions[0].text,'contingent on additional diligence and Finance Committee approval.');
      assert.deepEqual(split.conditions[0].record_ids,term.record_ids);assert.deepEqual(split.conditions[0].source_units,term.source_units);
      assert.equal($('.conditions').text(),'contingent on additional diligence and Finance Committee approval.');
      assert.match(timeline.text(),/Conditionscontingent on additional diligence and Finance Committee approval/);
    }else{
      assert.equal(split.consideration,term);assert.deepEqual(split.conditions,[]);
      assert.equal($('.conditions').text(),'Not stated');
      assert.match($.text(),/contingent on initiation of a Phase 3 first-line small-cell lung cancer study/);
      assert.match(timeline.text(),/contingent on initiation of a Phase 3 first-line small-cell lung cancer study/);
    }
    assert.equal(JSON.stringify(event),before);
  }
});

test('installed conditional payment and holder-specific prices keep every source component',async()=>{
  const {loadCompletedDealCatalogue}=require('../lib/server/completed-deal-catalogue');
  const {readingRuntimeForSelection}=require('../lib/server/registered-combined-reading-page');
  const {LawyerEventBody}=require('../components/storylines/LawyerEventBody');
  for(const [key,id] of [['cougar','occurrence:03742cc6e680f4cd841b492480c5f613b8d34f75fdcb9176b0da5607750188a5'],
    ['secureworks','occurrence:fce2a214cffe33c7a5f84e4c178b5eca42db18c80db091ef16dffb49dd29b3eb']]){
    const deal=(await loadCompletedDealCatalogue()).deals.find(row=>row.key===key);assert(deal);
    const runtime=await readingRuntimeForSelection(deal.selection),page=await runtime.readPage(deal.selection);
    const event=page.preview.draft.events.find(row=>row.id===id);assert(event);
    const before=JSON.stringify(event),term=event.card.terms.find(row=>row.label==='Consideration');
    assert.deepEqual(term.source_units,[81]);const value=considerationBreakdown(term);
    const $=cheerio.load(renderToStaticMarkup(React.createElement(LawyerProposalHistory,{events:[event],dealName:deal.label})));
    const row=$(`[data-event-id="${id}"]`);
    const timeline=cheerio.load(renderToStaticMarkup(React.createElement(LawyerEventBody,{card:event.card,dealName:deal.label,styles:new Proxy({},{get:(_target,name)=>name})})));
    if(key==='cougar'){
      assert.equal(value.upfront,'$38.50 per share in cash');assert.equal(value.cvr,'$7.50 per share');
      assert.equal(value.contingentLabel,'Contingent payment');assert.equal(value.total,'Up to $46 per share');
      assert.equal(value.calculatedMaximum,true);assert.match(value.cvrDetail,/payable upon specified FDA acceptance/);
      assert.match(row.find('.totalConsideration').text(),/Up to \$46 per shareCalculated maximum, includes contingent payment/);
      assert.match(row.text(),/\$38\.50 per share in cash.*\$7\.50 per share.*payable upon specified FDA acceptance/);
      assert.match(timeline('.proposalHero').text(),/Calculated maximumUp to \$46 per shareUpfront\$38\.50 per share in cashContingent payment\$7\.50 per share/);
      assert.doesNotMatch(timeline('.proposalHero').text(),/CVR/);
    }else{
      assert.equal(value.total,null);assert.equal(value.upfront,null);assert.equal(value.holderPrices,true);
      assert.match(row.find('.totalConsideration').text(),/Not separately stated.*\$7\.50 per share for all Dell-owned Company shares; \$9\.00 per share for all others/);
      assert(timeline('.proposalHero').text().includes(term.text));
      assert.doesNotMatch(timeline.text(),/Total consideration/);
    }
    assert.equal(JSON.stringify(event),before);
  }
});

test('literal conditional-payment parsing does not infer a CVR or combine incompatible share bases',()=>{
  const text='$38.50 per Target share in cash plus an additional $7.50 per Buyer share payable upon FDA acceptance';
  const value=considerationBreakdown({text});assert.equal(value.contingentLabel,'Contingent payment');
  assert.equal(value.total,null);assert.equal(value.calculatedMaximum,false);
  for(const text of ['$38.50 per share in cash plus $7.50 per share discussed.',
    '$38.50 per share in cash, subject to FDA acceptance.'])assert.equal(considerationBreakdown({text}).contingentLabel,undefined);
  const stated={label:'Consideration',text:'$38.50 per share in cash plus $7.50 per share payable upon FDA acceptance, reported as $46 per share.'};
  const sourceTotal=considerationBreakdown(stated);assert.equal(sourceTotal.total,'$46 per share');assert.equal(sourceTotal.calculatedMaximum,false);
  const event={id:'stated-maximum',date:{label:'Date'},card:{kind:'proposal',title:'Proposal',party:'Buyer',terms:[stated]}};
  const $=cheerio.load(renderToStaticMarkup(React.createElement(LawyerProposalHistory,{events:[event]})));
  assert.match($('.totalConsideration').text(),/Maximum, includes contingent payment/);
  assert.doesNotMatch($('.totalConsideration').text(),/Calculated maximum/);
});
test('price and non-price modes are exclusive and an obsolete Both setting defaults to price',()=>{
  for(const mode of ['price','non-price','both']){
    const $=cheerio.load(renderToStaticMarkup(React.createElement(LawyerProposalHistory,{events:fixture(),initialMode:mode})));
    assert.equal($('[data-proposal-section="price"]').length,mode==='non-price'?0:1);
    assert.equal($('[data-proposal-section="non-price"]').length,mode==='non-price'?1:0);
  }
});
test('a selected price term expands below its row without a navigation link',()=>{
  const events=fixture();
  events[0].card.terms.push({label:'Condition',text:'CVR payable on approval.'});
  const $=cheerio.load(renderToStaticMarkup(React.createElement(LawyerProposalHistory,{
    events,selectedEventId:'one',onOpen:()=>{}})));
  const detail=$('[data-inline-detail="one"]');
  assert.equal(detail.prev().attr('data-event-id'),'one');
  assert.equal(detail.find('a').length,0);
  assert.equal(detail.find('button').text(),'Open detail and sources');
  assert.match(detail.text(),/CVR condition.*CVR payable on approval/);
});
test('fee comparisons retain the last stated position without filling unstated cells',()=>{
  const event=(id,terms)=>({id,date:{label:id},card:{kind:'proposal',title:'Revised draft',party:'Counsel',terms}});
  const term=(label,text)=>({label,text,record_ids:['claim:'+text],source_units:[1]});
  const review=proposalTermReview([
    event('1 May',[term('Regulatory fee · Buyer','$300 million'),term('Fiduciary fee · Target','3% of equity value')]),
    event('2 May',[term('Fiduciary fee · Target','Amount open')]),
    event('3 May',[term('Regulatory fee · Buyer','Removed'),term('Fiduciary fee · Target','$350 million')])
  ]);
  const regulatory=review.feeColumns.findIndex(column=>column.kind==='Regulatory fee');
  assert.equal(review.feeRows[1].cells[regulatory].text,'');
  assert.equal(review.feeRows[1].cells[regulatory].prior,null);
  assert.deepEqual(review.feeRows[2].cells[regulatory].prior,{text:'$300 million',date:'1 May',eventId:'1 May'});
  assert.equal(review.feeRows[2].cells[0].prior.text,'Amount open');
});
test('non-price topics compare exact prior wording with date, party and status without asserting agreement',()=>{
  const event=(id,party,text)=>({id,date:{label:id},card:{kind:'proposal',title:'Offer',party,
    terms:[{label:'Exclusivity',text,record_ids:['claim:'+id],source_units:[1]}]}});
  const events=[event('1 May','Buyer','Requested 30 days of exclusivity.'),
    event('2 May','Target','Proposed 14 days of exclusivity.'),
    event('3 May','Buyer','Proposed 14 days of exclusivity.')];
  const before=JSON.stringify(events),rows=proposalTermReview(events).topics[0].rows;
  assert.equal(rows[0].prior,null);assert.equal(rows[1].prior.event.id,'1 May');
  assert.equal(rows[1].prior.party,'Buyer');assert.equal(rows[1].sameWording,false);
  assert.equal(rows[2].sameWording,true);assert.equal(rows[2].status,'Proposed');
  assert.equal(JSON.stringify(events),before);
  const $=cheerio.load(renderToStaticMarkup(React.createElement(LawyerProposalHistory,{events,initialMode:'non-price'})));
  const comparisons=$('.priorPosition');assert.equal(comparisons.length,2);
  assert.match(comparisons.first().find('summary').text(),/Compare previous position1 May · Buyer/);
  assert.match(comparisons.last().find('summary').text(),/Same wording as previous position2 May · Target/);
  assert.equal(comparisons.first().find('[data-record-ids]').attr('data-record-ids'),'claim:1 May');
  assert.equal(comparisons.first().find('button').text(),'Open previous detail');
  assert.equal(comparisons.first().attr('open'),undefined);
});
test('unrecognised fee language remains available and mixed rows have distinct anchors',()=>{
  const events=[{id:'mixed',date:{label:'1 May'},card:{kind:'proposal',title:'Offer',party:'Buyer',terms:[
    {label:'Consideration',text:'$20 per share in cash'},
    {label:'Other term',text:'A termination fee may apply subject to further negotiation.'},
    {label:'Fiduciary fee · Target',text:'$100 million'}]}}];
  const $=cheerio.load(renderToStaticMarkup(React.createElement(LawyerProposalHistory,{events,initialMode:'non-price'})));
  assert.match($('[data-term-history="Other fee terms"]').text(),/subject to further negotiation/);
  const ids=$('[id]').map((_index,node)=>$(node).attr('id')).get();assert.equal(ids.length,new Set(ids).size);
});
const inphi='.extract-runs/inphi-reviewed-connected-private-20261028-v1/f968922dd8625da134a5ed1d63e3b8473e917777a5b7fa0d272e9c0120f0098b.json';
test('the initial Proposals page leads with price and retains all context in the non-price tab',()=>{
  const page=require('../server-data/inphi-compiled-reader-20261031/page.json');
  const {LawyerReadingAccount}=require('../components/storylines/LawyerReadingAccount');
  const $=cheerio.load(renderToStaticMarkup(React.createElement(LawyerReadingAccount,{...page.preview,
    dealName:page.dealName,view:'proposals',styles:new Proxy({},{get:(_target,key)=>key})})));
  assert.equal($('.priceTable tbody tr').length,7);
  assert.equal($('.feeTable tbody tr').length,0);
  const entries=proposalHistoryPresentation(page.preview.draft.events,page.preview.viewSelections.proposal_history,page.preview.revision);
  const terms=cheerio.load(renderToStaticMarkup(React.createElement(LawyerProposalHistory,{events:page.preview.draft.events,entries,initialMode:'non-price'})));
  assert(terms('.feeTable tbody tr').length>=4);
  assert.equal(terms('[data-term-history="Exclusivity"] tbody tr').length,5);
  assert.equal(terms('[data-term-history="NDA protections"] tbody tr').length,5);
  assert.match(terms('[data-term-history="Exclusivity"]').text(),/Signed.*through November 3, 2020/);
  assert.match(terms('[data-term-history="Governance"]').text(),/chief executive officer to join the HoldCo Board/);
});
test('current Inphi reading renders every proposal and draft in source order',{skip:!fs.existsSync(inphi)},()=>{
  const saved=JSON.parse(fs.readFileSync(inphi)),events=saved.draft.events.filter(event=>event.card.kind==='proposal');
  const $=cheerio.load(renderToStaticMarkup(React.createElement(LawyerProposalHistory,{events})));
  const nonPrice=cheerio.load(renderToStaticMarkup(React.createElement(LawyerProposalHistory,{events,initialMode:'non-price'})));
  assert.equal($('.priceTable tbody tr').length,6);assert.equal(nonPrice('.feeTable tbody tr').length,4);
  assert.match($('.priceTable tbody tr').first().text(),/September 29, 2020.*Marvell.*\$145\.00 per share/);
  assert.match(nonPrice('.feeTable tbody tr').last().text(),/October 28, 2020.*Pillsbury.*\$300 million.*\$400 million.*\$460 million/i);
});
test('source-bound communication counterproposal is present without optional presentation metadata',{skip:!fs.existsSync(inphi)},()=>{
  const saved=JSON.parse(fs.readFileSync(inphi)),entries=proposalHistoryPresentation(saved.draft.events,null,saved.revision);
  const counter=saved.draft.events.find(event=>/Tamer communicates/.test(event.card.title));
  assert.equal(entries.get(counter.id).party,'Inphi');
  const $=cheerio.load(renderToStaticMarkup(React.createElement(LawyerProposalHistory,{events:saved.draft.events,entries})));
  assert.match($(`[id="lawyer-event-${counter.id}"]`).text(),/175\.00.*55% cash and 45% stock/);
  const revised=saved.draft.events.find(event=>event.date.start==='2020-10-23'&&/revised draft/.test(event.card.title));
  const nonPrice=cheerio.load(renderToStaticMarkup(React.createElement(LawyerProposalHistory,{events:saved.draft.events,entries,initialMode:'non-price'})));
  assert.match(nonPrice(`[id="lawyer-event-${revised.id}"]`).text(),/3%.*6%.*6%/);
});
test('Inphi proposal comparison preserves per-Inphi-share price changes and explicit Oct 17 fees',{skip:!fs.existsSync(inphi)},()=>{
  const saved=JSON.parse(fs.readFileSync(inphi)),entries=proposalHistoryPresentation(saved.draft.events,null,saved.revision);
  const $=cheerio.load(renderToStaticMarkup(React.createElement(LawyerProposalHistory,{events:saved.draft.events,entries})));
  const offer=saved.draft.events.find(event=>event.card.title==='Marvell delivers written non-binding proposal to Inphi');
  assert.match($(`[id="lawyer-event-${offer.id}"]`).text(),/163\.00 per Inphi share\+\$3\.00 vs prior Marvell proposal/);
  const draft=saved.draft.events.find(event=>event.card.title==='Pillsbury sends revised merger agreement draft to Hogan Lovells');
  const nonPrice=cheerio.load(renderToStaticMarkup(React.createElement(LawyerProposalHistory,{events:saved.draft.events,entries,initialMode:'non-price'})));
  const row=nonPrice(`[id="lawyer-event-${draft.id}"]`).text();
  assert.match(row,/Reduced; amount not stated.*Increased; amount not stated/);
  assert.match(nonPrice(`[id="lawyer-event-${draft.id}"] [data-term-label="Marvell shareholder rejection fee"]`).text(),/7\.5% of Inphi’s enterprise value/);
  assert.match(nonPrice(`[id="lawyer-event-${draft.id}"] [data-term-label="Marvell regulatory fee"]`).text(),/7\.5% of Inphi’s enterprise value \+ additional fee in specified circumstances/);
  assert.doesNotMatch(row,/Other proposed fees/);
});
