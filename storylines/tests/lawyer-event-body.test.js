'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const React=require('react'),{renderToStaticMarkup}=require('react-dom/server'),cheerio=require('cheerio');
const {LawyerEventBody,informativePoints,proposalSummary,comparableProposalDelta}=require('../components/storylines/LawyerEventBody');
const styles=new Proxy({},{get:(_target,key)=>key});
const render=(card,props={})=>cheerio.load(renderToStaticMarkup(React.createElement(LawyerEventBody,{card,styles,...props})));

test('ordinary events suppress a restated subtitle but retain material extra facts',()=>{
  const repeated={kind:'event',title:'Tamer and Murphy discuss a possible strategic transaction',points:[{text:'In September 2017, Dr. Tamer and Mr. Murphy met to discuss their respective businesses and the possibility of a strategic transaction between Marvell and Inphi.'}]};
  assert.equal(informativePoints(repeated).length,0);assert.equal(render(repeated)('.ordinaryEventPoints p').length,0);
  assert.equal(render(repeated)('.ordinaryEventPoints').length,0);assert.equal(render(repeated)('[data-title-only]').length,1);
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
test('proposal cards resolve generic buyer labels and use fact rows',()=>{
  const $=render({kind:'proposal',title:'Proposal',partyLabel:'FROM',party:'Parent',terms:[
    {label:'Consideration',text:'$50 per share in cash'},
    {label:'Conditions',text:'Due diligence and a mutually acceptable definitive agreement'}
  ]},{dealName:'Momenta / Johnson & Johnson'});
  assert.match($.text(),/FromJohnson & Johnson/);
  assert.match($.text(),/Total consideration\$50 per share in cash/);
  assert.match($.text(),/ConditionsDue diligence and a mutually acceptable definitive agreement/);
});
test('derived timeline prices use the compact per-share label',()=>{
  const $=render({kind:'proposal',title:'Proposal',party:'Parent',terms:[
    {label:'Consideration',text:'$50 per Target common share in cash'}]});
  assert.match($('.proposalHero').text(),/\$50 per share in cash/);
  assert.doesNotMatch($('.proposalHero').text(),/Target common share/);
});
test('proposal summaries and timeline headings retain source price bounds',()=>{
  for(const bound of ['below','above','less than','more than','under','over','not exceeding','at least','up to','at or above','at or below','no less than','no more than','at most','minimum','maximum']){
    const term={label:'Consideration',text:`All-cash consideration was ${bound} $330.00 per share.`};
    const summary=proposalSummary(term);assert.equal(summary.total,`${bound} $330.00 per share`);
    assert.doesNotMatch(summary.other,new RegExp(`${bound} \\.`));
    const $=render({kind:'proposal',title:'Proposal',party:'Party A',terms:[term]});
    assert.match($('.proposalHero').text(),new RegExp(`${bound} \\$330\\.00 per share`));
  }
});
test('saved Omrix and Cougar price ranges remain ranges in proposal headlines',()=>{
  for(const [text,total] of [['$21.00–$25.00 per Share','$21.00–$25.00 per Share'],
    ['$43.00–$50.00 per share in Bidder A stock','$43.00–$50.00 per share'],
    ['$43.00 to $50.00 per share in Bidder A stock','$43.00 to $50.00 per share']]){
    const term={label:'Consideration',text};assert.equal(proposalSummary(term).total,total);
    const $=render({kind:'proposal',title:'Proposal',party:'Bidder',terms:[term]});
    assert($('.proposalHero').text().includes(total));
  }
  const text='All shares: $8.90–$9.65/share assuming ~97.3m fully diluted shares; $8.57–$9.29/share using FY2025 Q2-end fully diluted shares.';
  assert.equal(proposalSummary({text}).total,text);
  const $=render({kind:'proposal',title:'Proposal',party:'Bidder',terms:[{label:'Consideration',text}]});
  assert($('.proposalHero').text().includes(text));
});
test('approximate per-share maximum stays separate from aggregate closing cash and CVR',()=>{
  const {considerationBreakdown}=require('../lib/storylines/consideration-breakdown');
  const text='Up to approximately $90.68/share: aggregate up to $6.5bn closing cash plus non-tradable CVR for up to $4bn on unspecified milestones; CVR payment form unspecified.';
  const value=considerationBreakdown({text});
  assert.equal(value.total,'Up to approximately $90.68 per share');
  assert.equal(value.upfront,'aggregate up to $6.5bn closing cash');assert.equal(value.cvr,'up to $4bn');
  const $=render({kind:'proposal',title:'Proposal',party:'Bidder',terms:[{label:'Consideration',text}]});
  assert.match($('.proposalHero').text(),/TotalUp to approximately \$90\.68 per shareUpfrontaggregate up to \$6\.5bn closing cashCVRup to \$4bn/);
});
test('saved cash offers retain their per-share unit when conditions are shown separately',()=>{
  for(const [text,total] of [
    ['Parent offered $54.00 in cash per Share for all outstanding Shares, subject to completion of its due diligence.','$54.00 per Share'],
    ['$40.00 cash per share for all outstanding Shares, subject to due diligence, J&J board approval, and acceptable merger and certain significant-stockholder tender-and-support agreements being negotiated and executed.','$40.00 cash per share'],
    ['BMS proposed $125.00 cash per share for all outstanding Mirati shares, subject to further due diligence.','$125.00 cash per share'],
    ['BMS proposed $140.00 cash per share for all outstanding Mirati shares, subject to further due diligence.','$140.00 cash per share']]){
    const term={label:'Consideration',text};assert.equal(proposalSummary(term).total,total);
    const $=render({kind:'proposal',title:'Proposal',party:'Buyer',terms:[term]});
    assert($('.proposalHero').text().includes(total));assert.match($.text(),/Conditions.*due diligence/i);
  }
});
test('proposal cards separate conditions embedded in consideration wording',()=>{
  const $=render({kind:'proposal',title:'Initial Proposal',party:'Parent',terms:[
    {label:'Consideration',text:'$50 per share in cash for all outstanding shares, subject, among other things, to due diligence and a mutually acceptable definitive agreement.'}
  ]},{dealName:'Momenta / Johnson & Johnson'});
  assert.match($.text(),/Total consideration\$50 per share in cash/);
  assert.match($.text(),/Conditionssubject, among other things, to due diligence and a mutually acceptable definitive agreement/);
  assert.equal(($('.proposalHero').text().match(/due diligence/g)||[]).length,0);
});
test('proposal cards preserve negated condition language',()=>{
  for(const condition of ['not subject to financing','not contingent on diligence','no longer subject to financing']){
    const $=render({kind:'proposal',title:'Offer',party:'Buyer',terms:[{label:'Consideration',text:`$43.00 per share, ${condition}.`} ]});
    assert($.text().includes(`Conditions${condition}.`));
    assert.doesNotMatch($('.proposalHero').text(),/not$/);
  }
});
test('proposal cards give cash, CVR, total and milestones equal structure',()=>{
  const $=render({kind:'proposal',title:'Proposal',partyLabel:'FROM',party:'Pfizer',terms:[
    {label:'Consideration',text:'Per share: $47.50 cash plus CVR for up to $22.50 based on clinical milestones without deadlines'}
  ]},{dealName:'Metsera / Pfizer'});
  assert.match($.text(),/ConsiderationTotalUp to \$70 per shareUpfront\$47.50 cashCVRup to \$22.50Milestonesbased on clinical milestones without deadlines/);
});
test('proposal delta is shown only for comparable per-share totals',()=>{
  const current={terms:[{label:'Consideration',text:'$152 per share in stock'}]},prior={terms:[{label:'Consideration',text:'$145 per share in stock'}]};
  assert.equal(comparableProposalDelta(current,prior),'+$7.00 vs prior offer');
  assert.equal(comparableProposalDelta({terms:[{label:'Consideration',text:'$163.00 per Inphi share: $66.00 cash plus stock valued at $97.00 using a fixed 2.323 exchange ratio.'}]},
    {terms:[{label:'Consideration',text:'Proposed acquisition of all outstanding Inphi Shares for $160.00 per share, payable 40% in cash and 60% in stock.'}]}),'+$3.00 vs prior offer');
  assert.equal(comparableProposalDelta({terms:[{label:'Consideration',text:'$163.00 per Inphi share'}]},
    {terms:[{label:'Consideration',text:'$160.00 per share, 40% cash and 60% stock'}]}),null);
  assert.equal(comparableProposalDelta({terms:[{label:'Consideration',text:'$4 billion aggregate'}]},prior),null);
});
test('fixed cash plus shares never becomes an all-cash proposal or a cash-only total',()=>{
  const summary=proposalSummary({text:'The proposal contemplated acquiring all outstanding Inphi shares for $66.00 cash plus 2.323 Marvell shares per Inphi share.'});
  assert.equal(summary.total,'$66.00 cash + 2.323 Marvell shares');assert.equal(summary.form,'Per Inphi share');
  assert.doesNotMatch(JSON.stringify(summary),/all cash/i);
  const written=proposalSummary({text:'$163.00 per Inphi share: $66.00 cash plus stock valued at $97.00 using a fixed 2.323 exchange ratio.'});
  assert.equal(written.total,'$163.00 per Inphi share');assert.equal(written.form,'$66.00 cash + 2.323 shares');
});
test('communication cards show a source-bound counterproposal in the same structure',()=>{
  const $=render({kind:'event',title:'Tamer communicates Inphi’s counterproposal to Murphy',points:[]},{proposalEntry:{party:'Inphi',terms:[
    {label:'Consideration',text:'$175.00 per share, 55% cash and 45% stock',record_ids:['counterproposal'],source_units:[30]}]}});
  assert.match($('.proposalHero').text(),/175\.00.*55% cash and 45% stock/);assert.equal($('.party').text(),'Inphi');
});
test('draft fees are structured by term and preserve the trigger',()=>{
  const $=render({kind:'proposal',title:'Hogan Lovells sends initial merger agreement draft',party:'representatives of Hogan Lovells',terms:[
    {label:'Other term',text:'Proposed reciprocal fiduciary termination fees each equalled 4% of Inphi’s enterprise value, payable upon agreement termination following a recommendation change by the paying party’s Board.'}]});
  assert.match($('dt').eq(1).text(),/Fiduciary fee/);assert.equal($('dd').eq(1).text(),'4% of Inphi’s enterprise value');assert.match($('dd').last().text(),/recommendation change/);
  assert.equal($('.party').text(),'Hogan Lovells');assert.equal($('.party').attr('title'),'representatives of Hogan Lovells');
});
