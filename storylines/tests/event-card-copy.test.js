'use strict';
const { skipWithoutLocalRun } = require('./helpers/local-artefacts');

const test=require('node:test'),assert=require('node:assert/strict');
const React=require('react'),{renderToStaticMarkup}=require('react-dom/server'),cheerio=require('cheerio');
const {informativePoints}=require('../lib/storylines/event-card-copy');
const {LawyerEventBody}=require('../components/storylines/LawyerEventBody');
const {BackgroundTimelineItem}=require('../components/storylines/LawyerBackgroundView');
const saved=require('../server-data/inphi-compiled-reader-20261031/reading.json');
const styles=new Proxy({},{get:(_target,key)=>key});

test('standstill restatements are hidden but conditions and changes remain visible',()=>{
  assert.deepEqual(informativePoints({title:'Standstill added',points:[{text:'Added a standstill provision.'}]}),[]);
  for(const text of ['Added a standstill provision subject to Board approval.',
    'Added a standstill provision that ends on announcement.',
    'Added a 12-month standstill provision.','No standstill provision was added.',
    'Party B added a standstill provision.']){
    assert.deepEqual(informativePoints({title:'Standstill added',points:[{text}]}),[{text}]);
  }
});

test('generic later-event summaries do not repeat ended talks or a Board update',()=>{
  for(const [title,text] of [
    ['Parties end Abecma transaction discussions','The parties ceased further discussions.'],
    ['Meury and Coughlin update Board','They updated the Board regarding preceding events.']
  ])assert.deepEqual(informativePoints({title,points:[{text}]}),[]);
  for(const [title,text] of [
    ['Parties end Abecma transaction discussions','The parties did not cease further discussions.'],
    ['Parties end Abecma transaction discussions','The parties requested further discussions.'],
    ['Meury and Coughlin update Board','They updated the Board regarding a $330 offer.'],
    ['Party A explores potential partnership','Dr. Song and Party A representatives met to explore a potential partnership.']
  ])assert.equal(informativePoints({title,points:[{text}]}).length,1,text);
});

test('later Inphi events lose procedural restatements in both Timeline and Background cards',()=>{
  const titles=[
    'Marvell delivers due diligence request list to Inphi',
    'Pillsbury delivers due diligence request list to Hogan Lovells',
    'Inphi gives Marvell virtual data room access',
    'Marvell and Inphi management meet for diligence on Inphi',
    'Marvell and Inphi management conduct further business diligence',
    'Hogan Lovells and Pillsbury discuss draft Merger Agreement issues',
    'Marvell, Inphi and financial advisers discuss Inphi’s diligence on Marvell',
    'Marvell’s virtual data room becomes available to Inphi and Pillsbury',
    'Hogan Lovells and Pillsbury negotiate draft Merger Agreement provisions',
    'Hogan Lovells delivers comments on Inphi’s draft disclosure schedule',
    'Pillsbury delivers revised Inphi disclosure schedule',
    'Pillsbury delivers Inphi’s final disclosure schedule',
    'Hogan Lovells delivers Marvell’s final disclosure schedule and the final Merger Agreement',
    'Inphi and Marvell jointly announce the transactions'
  ];
  for(const title of titles){
    const event=saved.preview.draft.events.find(row=>row.card.title===title);
    assert(event,title);assert(event.card.points.length,title);
    const before=JSON.stringify(event);
    assert.deepEqual(informativePoints(event.card),[],title);
    for(const component of [React.createElement(LawyerEventBody,{card:event.card,styles}),
      React.createElement(BackgroundTimelineItem,{row:{type:'event',event},styles,onOpen(){}})]){
      const $=cheerio.load(renderToStaticMarkup(component));
      assert.equal($('.identityHeading').text(),title);
      assert.equal($('.ordinaryEventPoints').length,0,title);
      assert.equal($('[data-title-only]').length,1,title);
    }
    assert.equal(JSON.stringify(event),before,'Presentation must not edit source records');
  }
});

test('a restated first sentence is removed while the short new fact and its source stay',()=>{
  const point={text:'On October 9, 2020, Acquirer representatives delivered a due diligence request list to Target representatives. No price was discussed.',
    record_ids:['record-1'],source_units:[7]};
  const card={title:'Acquirer delivers due diligence request list to Target',points:[point]};
  assert.deepEqual(informativePoints(card),[{...point,text:'No price was discussed.'}]);
  assert.equal(point.text.startsWith('On October 9'),true);
});

test('short additional facts, qualifications, amounts and parties are never dropped for word count',()=>{
  const title='Acquirer and Target discuss a transaction';
  for(const text of ['No price was discussed.','Subject to diligence.','A standstill was required.',
    'The price was $145.','Another bidder attended.','Exclusivity was not agreed.',
    'Acquirer and Target discuss a transaction with Buyer Two.']){
    const point={text};assert.deepEqual(informativePoints({title,points:[point]}),[point],text);
  }
  for(const text of ['Acquirer and Target discuss a potential strategic transaction between Target and Buyer Two.',
    'Acquirer and Target discuss a potential strategic transaction between Acquirer and Target, subject to approval.',
    'Acquirer and Target discuss a potential strategic transaction between Acquirer and Target at $145.']){
    const point={text};assert.deepEqual(informativePoints({title:'Acquirer and Target discuss a potential strategic transaction',points:[point]}),[point],text);
  }
});

test('changed direction and revised status are facts, even with the same people and wording',()=>{
  for(const [title,text] of [
    ['Acquirer delivers draft to Target','Target delivered a draft to Acquirer.'],
    ['Acquirer delivers draft to Target','Acquirer delivered a revised draft to Target.'],
    ['Acquirer requests exclusivity from Target','Target requested exclusivity from Acquirer.']
  ])assert.deepEqual(informativePoints({title,points:[{text}]}),[{text}],text);
});

test('new transaction parties and amended NDA status survive duplicate suppression without editing detail',()=>{
  for(const [title,text] of [
    ['Acquirer and Target discuss a potential strategic transaction',
      'Acquirer and Target discussed a potential strategic transaction between Buyer Two and Buyer Three.'],
    ['Acquirer and Target execute NDA','Acquirer and Target executed an amended and restated mutual NDA.']
  ]){
    const point={text,record_ids:['original-record'],source_units:[8]},card={title,points:[point]};
    const original=structuredClone(card);
    assert.deepEqual(informativePoints(card),[point]);assert.deepEqual(card,original);
  }
  assert.deepEqual(informativePoints({title:'Acquirer and Target execute amended and restated NDA',
    points:[{text:'Acquirer and Target executed an amended and restated mutual NDA.'}]}),[]);
});

test('shared rules remove trivial delivery rephrases and repeated party labels across deal names',()=>{
  for(const [sender,recipient] of [['Acquirer','Target'],['Party 1','Party 2'],['Party A','Party B'],['Hogan Lovells','Pillsbury']]){
    for(const verb of ['sent','delivered','shared','circulated','provided']){
      const title=`${sender} sends a draft merger agreement to ${recipient}`;
      const text=`${sender} ${verb} a draft merger agreement to ${recipient}.`;
      assert.deepEqual(informativePoints({title,points:[{text}]}),[],text);
    }
    const title=`${sender} and ${recipient} discuss a transaction`;
    for(const prefix of ['Parties: ','Participants: ','Between ']){
      assert.deepEqual(informativePoints({title,points:[{text:`${prefix}${sender} and ${recipient}.`}]}),[]);
    }
  }
});

test('numbered and lettered parties, changed qualifications and swapped amounts remain visible',()=>{
  for(const [title,text] of [
    ['Party 1 sends draft to Party 2','Party 2 delivered a draft to Party 1.'],
    ['Party A sends draft to Party B','Party B delivered a draft to Party A.'],
    ['Buyer will not request exclusivity','Buyer will request exclusivity.'],
    ['Buyer may deliver a draft','Buyer delivered a draft.'],
    ['Buyer pays $66 cash and $97 stock','Buyer pays $97 cash and $66 stock.']
  ])assert.deepEqual(informativePoints({title,points:[{text}]}),[{text}],text);
});

test('all generic cards across registered Inphi, Metsera and SecureWorks retain added facts and render consistently',async(t)=>{
  if (skipWithoutLocalRun(t, '.extract-runs/compiled-private-readers-20261018')) return;
  const runtime=require('../lib/server/registered-combined-reading-runtime');
  const drafts=[saved.preview.draft];
  for(const registration of [runtime.METSERA_BOARD_CLARITY_20261018,runtime.SECUREWORKS_PRIOR_BIDS_20261018]){
    const page=await runtime.createRegisteredCombinedReadingRuntime({registrations:[registration]}).readPage(runtime.selectionOf(registration));
    drafts.push(page.preview.draft);
  }
  let examined=0;
  for(const draft of drafts){
    const before=JSON.stringify(draft);
    for(const event of draft.events.filter(event=>event.card.kind==='event')){
      examined++;
      const shown=informativePoints(event.card);
      const $=cheerio.load(renderToStaticMarkup(React.createElement(LawyerEventBody,{card:event.card,styles})));
      assert.equal($('.identityHeading').text(),event.card.title);
      assert.equal($('.ordinaryEventPoints p').length,shown.length,event.card.title);
      const additional={text:'The termination fee was $987654.32.',record_ids:['fixture-additional-fact'],source_units:[999]};
      const augmented={...event.card,display_points:undefined,points:[...(event.card.points||[]),additional]};
      assert(informativePoints(augmented).some(point=>point.text===additional.text),event.card.title);
    }
    assert.equal(JSON.stringify(draft),before);
  }
  assert.equal(examined,236);
  const metsera=drafts[1].events;
  for(const party of ['Party 5','Party 6']){
    const event=metsera.find(event=>event.card.title===`${party} declines`);
    assert(event);assert.deepEqual(informativePoints(event.card),[]);
  }
  for(const title of ['Metsera completes public offering','Metsera and Party 2 enter exclusivity','Party 2 cannot proceed']){
    const event=metsera.find(event=>event.card.title===title);
    assert.deepEqual(informativePoints(event.card),event.card.points,title);
  }
  const secureworks=drafts[2].events;
  for(const title of ['Introductory portfolio-company meeting','Contact 70 counterparties','Dell sets participation condition']){
    const event=secureworks.find(event=>event.card.title===title);
    assert.deepEqual(informativePoints(event.card),event.card.points,title);
  }
});

test('specific later Inphi outcomes, conditions and terms remain visible',()=>{
  for(const pattern of [/Ignatin contacts Tamer/,/Party A makes an unsolicited/,/approaches four additional/,
    /Updated Inphi transaction analysis is presented/,/Inphi states conditions/,
    /Marvell delivers draft amended/,/Marvell and Inphi enter exclusivity/,
    /Hogan Lovells delivers Merger Agreement issues list/,/Legal teams negotiate open merger/]){
    const event=saved.preview.draft.events.find(row=>pattern.test(row.card.title));
    assert(event,String(pattern));assert(informativePoints(event.card).length,String(pattern));
  }
});
