'use strict';

const test=require('node:test'),assert=require('node:assert/strict');
const React=require('react'),{renderToStaticMarkup}=require('react-dom/server'),cheerio=require('cheerio');
const {informativePoints}=require('../lib/storylines/event-card-copy');
const {LawyerEventBody}=require('../components/storylines/LawyerEventBody');
const {BackgroundTimelineItem}=require('../components/storylines/LawyerBackgroundView');
const saved=require('../server-data/inphi-compiled-reader-20261031/reading.json');
const styles=new Proxy({},{get:(_target,key)=>key});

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

test('specific later Inphi outcomes, conditions and terms remain visible',()=>{
  for(const pattern of [/Ignatin contacts Tamer/,/Party A makes an unsolicited/,/approaches four additional/,
    /Updated Inphi transaction analysis is presented/,/Inphi states conditions/,
    /Marvell delivers draft amended/,/Marvell and Inphi enter exclusivity/,
    /Hogan Lovells delivers Merger Agreement issues list/,/Legal teams negotiate open merger/]){
    const event=saved.preview.draft.events.find(row=>pattern.test(row.card.title));
    assert(event,String(pattern));assert(informativePoints(event.card).length,String(pattern));
  }
});
