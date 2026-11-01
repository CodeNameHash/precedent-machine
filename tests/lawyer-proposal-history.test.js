'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');
const React=require('react'),{renderToStaticMarkup}=require('react-dom/server'),cheerio=require('cheerio');
require.extensions['.css']=module=>{module.exports=new Proxy({},{get:(_target,key)=>key});};
const {LawyerProposalHistory,proposalHistoryGroups,proposalHistoryPresentation,orderedConsiderationTerm}=require('../components/storylines/LawyerProposalHistory');
const fixture=()=>[
  {id:'one',date:{label:'1 May'},card:{kind:'proposal',party:'Party A',terms:[{label:'Consideration',prefix:'Up to',emphasis:'$20',text:'per share in stock.',previous:'Previously $18',record_ids:['one'],source_units:[1]},{label:'Exclusivity',text:'Requested.'}],note:null}},
  {id:'two',date:{label:'2 May'},card:{kind:'proposal',party:'Party B',terms:[{label:'Consideration',text:'$21 per share in cash.'},{label:'Condition',text:'Subject to diligence.'}],note:null}}
];
test('proposal helper groups preserve literal saved parties',()=>{assert.deepEqual(proposalHistoryGroups(fixture()).map(row=>row.party),['Party A','Party B']);});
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
test('proposal history is one chronological table with changes inside term cells',()=>{
  const opened=[],$=cheerio.load(renderToStaticMarkup(React.createElement(LawyerProposalHistory,{events:fixture(),onOpen:event=>opened.push(event)})));
  assert.equal($('tbody tr').length,2);assert.equal($('section.group').length,0);
  assert.deepEqual($('thead th').map((_index,node)=>$(node).text()).get(),['Date','Proposing party','Consideration','Key terms','Exclusivity','Total','Form','Other items']);
  assert.match($('tbody tr').first().text(),/Up to \$20 per share.*Previously \$18.*in stock.*Requested/);
});
const inphi='.extract-runs/inphi-reviewed-connected-private-20261028-v1/f968922dd8625da134a5ed1d63e3b8473e917777a5b7fa0d272e9c0120f0098b.json';
test('current Inphi reading renders every proposal and draft in source order',{skip:!fs.existsSync(inphi)},()=>{
  const saved=JSON.parse(fs.readFileSync(inphi)),events=saved.draft.events.filter(event=>event.card.kind==='proposal');
  const $=cheerio.load(renderToStaticMarkup(React.createElement(LawyerProposalHistory,{events})));
  assert.equal($('tbody tr').length,10);assert.match($('tbody tr').first().text(),/September 29, 2020.*Marvell.*\$145\.00 per share/);
  assert.match($('tbody tr').last().text(),/October 28, 2020.*Pillsbury.*termination/i);
});
