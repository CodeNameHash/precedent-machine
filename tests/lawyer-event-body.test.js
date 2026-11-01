'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const React=require('react'),{renderToStaticMarkup}=require('react-dom/server'),cheerio=require('cheerio');
const {LawyerEventBody,informativePoints,proposalSummary,comparableProposalDelta}=require('../components/storylines/LawyerEventBody');
const styles=new Proxy({},{get:(_target,key)=>key});
const render=(card,props={})=>cheerio.load(renderToStaticMarkup(React.createElement(LawyerEventBody,{card,styles,...props})));

test('ordinary events suppress a restated subtitle but retain material extra facts',()=>{
  const repeated={kind:'event',title:'Tamer and Murphy discuss a possible strategic transaction',points:[{text:'In September 2017, Dr. Tamer and Mr. Murphy met to discuss their respective businesses and the possibility of a strategic transaction between Marvell and Inphi.'}]};
  assert.equal(informativePoints(repeated).length,0);assert.equal(render(repeated)('.ordinaryEventPoints p').length,0);
  const detailed={...repeated,points:[{text:'Murphy said Marvell had to complete two pending transactions before proceeding. No price was discussed.'}]};
  assert.equal(informativePoints(detailed).length,1);
});
test('NDA identity is concise and its facts remain exact',()=>{
  const $=render({kind:'nda',title:'Marvell and Inphi enter mutual non-disclosure agreement',parties:['Marvell','Inphi'],standstill:'No standstill'});
  assert.equal($('.identityHeading').text(),'NDA signed');assert.equal($('.ndaBodyB h3').text(),'Marvell ↔ Inphi');assert.match($.text(),/No standstill/);
});
test('board detail expands inline with a clear control',()=>{
  const $=render({kind:'board',title:'Board meeting',subject:'Proposal',attendees:[],determinations:[{text:'Request a higher price.'}]},{boardExpanded:true});
  assert.equal($('.boardMoreCue').text(),'See more detail');assert.equal($('.boardMore').attr('open'),'open');
  assert.match($.text(),/Discussion pointsProposal.*Decision and directionRequest a higher price/);
});
test('proposal summary separates total, form and other terms without changing wording',()=>{
  assert.deepEqual(proposalSummary({text:'$145.00 per share, consisting of 25% cash and 75% stock; willingness to discuss all-stock'}),{
    total:'$145.00 per share',form:'25% cash and 75% stock',other:'willingness to discuss all-stock',
    text:'$145.00 per share, consisting of 25% cash and 75% stock; willingness to discuss all-stock'});
  const $=render({kind:'proposal',title:'Marvell conveys preliminary non-binding proposal',partyLabel:'FROM',party:'Marvell',terms:[
    {label:'Consideration',text:'$145.00 per share, consisting of 25% cash and 75% stock; willingness to discuss all-stock'},
    {label:'Exclusivity',text:'Requested, not agreed.'}]});
  assert.equal($('.identityHeading').text(),'First non-binding proposal');assert.match($('.proposalHero').text(),/\$145\.00 per share.*25% cash and 75% stock/);
  assert.match($.text(),/ExclusivityRequested, not agreed/);
});
test('proposal delta is shown only for comparable per-share totals',()=>{
  const current={terms:[{label:'Consideration',text:'$152 per share in stock'}]},prior={terms:[{label:'Consideration',text:'$145 per share in stock'}]};
  assert.equal(comparableProposalDelta(current,prior),'+$7.00 vs prior offer');
  assert.equal(comparableProposalDelta({terms:[{label:'Consideration',text:'$4 billion aggregate'}]},prior),null);
});
