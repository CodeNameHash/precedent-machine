'use strict';

const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),{gunzipSync}=require('node:zlib');
const React=require('react'),{renderToStaticMarkup}=require('react-dom/server'),cheerio=require('cheerio');
require.extensions['.css']=module=>{module.exports=new Proxy({},{get:(_target,key)=>key});};
const {LawyerProposalHistory}=require('../components/storylines/LawyerProposalHistory');
const {LawyerEventBody}=require('../components/storylines/LawyerEventBody');
const {considerationBreakdown}=require('../lib/storylines/consideration-breakdown');
const {processOverview}=require('../components/storylines/LawyerProcessView');
const {ProcessBidderMovement}=require('../components/storylines/ProcessBidderMovement');
const {proposalTotalChange}=require('../lib/storylines/proposal-price-display');
const {proposalConsiderationBreakdown}=require('../lib/storylines/proposal-price-display');

test('separate upfront and contingent rows produce one conditional total without losing their sources',()=>{
  const fixture=require('./fixtures/lawyer-reading-account.cjs').readingFixture(),event=fixture.draft.events.find(row=>row.card.kind==='proposal');
  const before=structuredClone(event),value=proposalConsiderationBreakdown(event.card.terms);
  assert.equal(value.breakdown.total,'Up to $39 per share');assert.equal(value.breakdown.cvr,'Up to $5 cash per share');
  assert.deepEqual(value.term.record_ids,['proposal-price','proposal-cvr']);assert.deepEqual(event,before);
  const $=cheerio.load(renderToStaticMarkup(React.createElement(LawyerProposalHistory,{events:[event],initialSelectedEventId:event.id})));
  assert.equal($('.totalConsideration>strong').text(),'Up to $39 per share');
  assert.match($('.considerationPart').eq(1).text(),/\$34 cash per share/);assert.match($('.considerationPart').eq(2).text(),/\$5 cash per share/i);
});

test('separate components do not add different currencies, units, alternatives or inclusive totals',()=>{
  const terms=(upfront,cvr)=>[{label:'Initial consideration',text:upfront},{label:'Contingent consideration',text:cvr}];
  for(const rows of [terms('$34 cash per share','Up to €5 cash CVR per share'),terms('$34 aggregate','Up to $5 cash CVR per share'),
    terms('$34 cash per share','Either $5 or $10 CVR per share'),terms('$34 cash per share','Previous $5 CVR per share replaced by $10 CVR per share'),
    terms('$39 per share including a $5 CVR','Up to $5 cash CVR per share'),terms('$34 cash per Buyer share','Up to $5 cash CVR per Target share'),
    terms('$34 cash plus a $5 CVR per share','Up to $5 cash CVR per share'),terms('$34 cash per share','Unvalued CVR per share'),
    terms('$30 to $34 cash per share','$5 cash CVR per share'),terms('$30–34 cash per share','$5 cash CVR per share'),
    terms('approximately $34 cash per share','$5 cash CVR per share')]){
    const value=proposalConsiderationBreakdown(rows);assert.equal(value.breakdown.total,null,JSON.stringify(rows));
  }
  const ambiguous=proposalConsiderationBreakdown(terms('$34 cash per share','$39 total per share, including a $5 CVR'));
  assert.doesNotMatch(ambiguous.breakdown.full,/ plus /);assert.match(ambiguous.breakdown.full,/Initial consideration:.*; Contingent consideration:/);
});

test('payment-form price ranges are not reduced to an exact endpoint',()=>{
  for(const text of ['$30 to $34 cash per share','$30–34 cash per share','$30 to $34 in cash per share',
    '$30-$34 stock per common share','£30 to £34 in stock per Target share','€30 to €34 cash/share']){
    const term={label:'Consideration',text},before=structuredClone(term),value=considerationBreakdown(term);
    assert.equal(value.total,null,text);assert.equal(value.full,text);assert.equal(value.upfront,text);assert.deepEqual(term,before);
  }
  for(const [text,total] of [['$34 cash per share','$34 cash per share'],['$34 in cash per share','$34 per share'],
    ['$34 stock per common share','$34 stock per common share'],['$34 per share in cash','$34 per share']]){
    const value=considerationBreakdown({text});assert.equal(value.total,total);assert.equal(value.full,text);
  }
});

test('active reading styles use sans-serif text throughout',()=>{
  const css=fs.readFileSync(require.resolve('../components/storylines/prototype/EventConcepts.module.css'),'utf8');
  assert.doesNotMatch(css,/Source Serif|Georgia|(?<!sans-)\bserif\b/);
});

function saved(key){
  const descriptor=require('../server-data/completed-reading-packages.json').packages.find(row=>row.key===key);
  const receipt=JSON.parse(fs.readFileSync(descriptor.directory+'/receipt.json'));
  const filename=receipt.objects[receipt.files['reviewed/reading.json']].path;
  return JSON.parse(gunzipSync(fs.readFileSync(descriptor.directory+'/'+filename)));
}

test('saved Momenta proposals name J&J, lead with exact total, and separate all conditions',()=>{
  const events=saved('momenta').draft.events;
  const $=cheerio.load(renderToStaticMarkup(React.createElement(LawyerProposalHistory,{events,dealName:'Momenta / Johnson & Johnson'})));
  const rows=$('.priceTable tbody tr');assert.equal(rows.length,4);
  assert.equal(rows.first().find('.party').text(),'Johnson & Johnson');
  assert.equal(rows.first().find('.totalConsideration>strong').text(),'$50.00 per Share');
  assert.match(rows.first().find('.conditions').text(),/due diligence, Parent Board approval and a mutually acceptable definitive agreement/);
  assert.doesNotMatch(rows.first().find('.totalConsideration').text(),/subject|due diligence|outstanding/);
  assert.equal(rows.eq(1).find('.totalConsideration>strong').text(),'$54.00 per Share');
  assert.match(rows.eq(1).find('.previous').text(),/\+\$4.00 vs prior Johnson & Johnson proposal/);
  const nonPrice=cheerio.load(renderToStaticMarkup(React.createElement(LawyerProposalHistory,{events,dealName:'Momenta / Johnson & Johnson',initialMode:'non-price'})));
  assert.equal(nonPrice('[data-term-history="Conditions"] tbody tr').length,3);
  assert.match(nonPrice('[data-term-history="Conditions"]').text(),/due diligence, Parent Board approval/);
  const overview=processOverview(events,[{party:'Johnson & Johnson',event_ids:events.map(row=>row.id)}],{targetName:'Momenta',dealName:'Momenta / Johnson & Johnson'});
  const process=cheerio.load(renderToStaticMarkup(React.createElement(ProcessBidderMovement,{rows:overview.bidderStats})));
  const first=process('.bidSteps tbody tr').first();
  assert.equal(first.find('td').first().text(),'$50.00 per Share in cash');
  assert.doesNotMatch(first.find('td').slice(0,3).text(),/subject|Parent|outstanding|due diligence/);
  assert.equal(process('.bidderMetrics').length,0);
});

test('compact Momenta expansion does not deny conditions shown in both proposal tabs',()=>{
  const {summaryEvent}=require('../lib/server/lawyer-reading-demand');
  const events=saved('momenta').draft.events.map(summaryEvent),before=structuredClone(events);
  const first=events.find(event=>event.card.kind==='proposal'&&event.date.start==='2020-06-22');
  assert(first);
  const condition='subject, among other things, to due diligence, Parent Board approval and a mutually acceptable definitive agreement.';
  const props={events,dealName:'Momenta / Johnson & Johnson',selectedEventId:first.id};
  const price=cheerio.load(renderToStaticMarkup(React.createElement(LawyerProposalHistory,props)));
  const expanded=price(`[data-inline-detail="${first.id}"]`),cell=price(`[data-event-id="${first.id}"] .conditions p`);
  assert.equal(expanded.find('.emptyCell').text(),'No additional non-price terms shown here.');
  assert.doesNotMatch(expanded.text(),/No non-price term stated/);
  assert.equal(cell.text(),condition);
  const nonPrice=cheerio.load(renderToStaticMarkup(React.createElement(LawyerProposalHistory,{...props,initialMode:'non-price'})));
  const history=nonPrice('[data-term-history="Conditions"]'),position=history.find(`[data-event-id="${first.id}"] [data-record-ids]`).first();
  assert.equal(history.find('tbody tr').length,3);
  assert.equal(position.text(),condition);
  assert.equal(position.attr('data-record-ids'),cell.attr('data-record-ids'));
  assert.equal(position.attr('data-source-units'),'12,13');
  assert.equal(cell.attr('data-source-units'),'12,13');
  assert.deepEqual(events,before);
});

test('saved Metsera stock and CVR remain distinct and currency-unstated offers have no fabricated total',()=>{
  const events=saved('metsera').draft.events,styles=new Proxy({},{get:(_target,key)=>key});
  for(const day of ['2025-08-15','2025-08-16','2025-08-17']){
    const event=events.find(row=>row.date.start===day&&row.card.party==='Party 2');
    const parsed=considerationBreakdown(event.card.terms[0]);
    assert.match(parsed.upfront,/47.50 stock/);assert.equal(parsed.total,'Up to $95 per share');
    const $=cheerio.load(renderToStaticMarkup(React.createElement(LawyerEventBody,{card:event.card,styles,dealName:'Metsera / Pfizer'})));
    assert.equal($('dt').filter((_i,node)=>$(node).text()==='Cash').length,0);
    assert.match($.text(),/Upfront\$47.50 stock/);
  }
  const $=cheerio.load(renderToStaticMarkup(React.createElement(LawyerProposalHistory,{events,dealName:'Metsera / Pfizer'})));
  for(const day of ['2025-09-08','2025-09-11']){
    const event=events.find(row=>row.date.start===day&&row.card.party==='Party 1');
    const parsed=considerationBreakdown(event.card.terms[0]);
    assert.equal(parsed.upfront,'56.50 cash (currency unstated)');
    assert.match(parsed.cvr,/up to \$34.50/);assert.equal(parsed.total,null);
    const row=$(`[data-event-id="${event.id}"]`);
    assert.equal(row.find('.totalConsideration>strong').text(),'Not separately stated');
    assert.doesNotMatch(row.find('.totalConsideration').text(),/\$34.50|\$91/);
  }
  const contingentOnly=events.find(row=>row.card.title==='Agree proposed CVR milestones');
  assert.equal(considerationBreakdown(contingentOnly.card.terms[0]).total,null);
});

test('proposal totals compare the same sender and never equate guaranteed and maximum consideration',()=>{
  assert.equal(proposalTotalChange({text:'$50/share plus CVR for up to $10 cash'},{text:'$40 per share in cash'},'Buyer'),null);
  assert.equal(proposalTotalChange({text:'$50/share plus CVR for up to $10 cash'},{text:'$45/share plus CVR for up to $10 cash'},'Buyer'),'+$5.00 vs prior Buyer proposal');
});

test('saved RayzeBio cash payment forms preserve all three comparable proposal increases',()=>{
  const events=saved('rayzebio').draft.events,bids=party=>events.filter(event=>event.card.kind==='proposal'&&event.card.party===party
    &&event.card.terms.some(term=>/\$\d.*(?:cash|in cash) per Share/i.test(term.text)));
  const bms=bids('Bristol-Myers Squibb'),partyB=bids('Party B'),term=event=>event.card.terms.find(row=>row.label==='Consideration');
  assert.equal(bms.length,3);assert.equal(partyB.length,2);
  assert.equal(proposalTotalChange(term(bms[1]),term(bms[0]),'Bristol Myers Squibb'),'+$8.00 vs prior Bristol Myers Squibb proposal');
  assert.equal(proposalTotalChange(term(bms[2]),term(bms[1]),'Bristol Myers Squibb'),'+$14.50 vs prior Bristol Myers Squibb proposal');
  assert.equal(proposalTotalChange(term(partyB[1]),term(partyB[0]),'Party B'),'+$4.00 vs prior Party B proposal');
  const $=cheerio.load(renderToStaticMarkup(React.createElement(LawyerProposalHistory,{events,dealName:'RayzeBio / Bristol Myers Squibb'})));
  for(const [event,amount] of [[bms[1],'8.00'],[bms[2],'14.50'],[partyB[1],'4.00']]){
    assert.match($(`[data-event-id="${event.id}"] .previous`).text(),new RegExp(`\\+\\$${amount.replace('.','\\.')} vs prior`));
  }
  for(const [now,prior] of [['$34 cash per Target share','$30 cash per Buyer share'],['$34 cash per share','€30 cash per share'],
    ['$30 to $34 cash per share','$30 cash per share'],['below $34 cash per share','$30 cash per share'],
    ['$34 cash per share plus a $5 per share CVR','$30 cash per share']]){
    assert.equal(proposalTotalChange({text:now},{text:prior},'Buyer'),null,JSON.stringify([now,prior]));
  }
  assert.equal(proposalTotalChange({text:'$34 in cash per share'},{text:'$30 cash per share'},'Buyer'),'+$4.00 vs prior Buyer proposal');
});

test('proposal deltas require the same source-stated share basis, including derived contingent totals',()=>{
  const delta=(now,prior)=>proposalTotalChange({label:'Consideration',text:now},{label:'Consideration',text:prior},'Buyer');
  for(const [now,prior] of [['$34 per Target share','$30 per Buyer share'],['$34 per share','$30 per common share'],
    ['$34 per Class A share','$30 per Class B share'],
    ['$34 per Target share plus a $5 CVR per Target share','$30 per Buyer share plus a $5 CVR per Buyer share'],
    ['$34 per Target share plus a $5 CVR per Buyer share','$30 per Target share plus a $5 CVR per Target share']]){
    assert.equal(delta(now,prior),null,JSON.stringify([now,prior]));
  }
  assert.equal(delta('$34 per Target share','$30 per target Share'),'+$4.00 vs prior Buyer proposal');
  assert.equal(delta('$34 per common share','$30 per common share'),'+$4.00 vs prior Buyer proposal');
  assert.equal(delta('$34 per share','$30 per Share'),'+$4.00 vs prior Buyer proposal');
  assert.equal(delta('$34 per Inphi share','Proposed acquisition of all outstanding Inphi Shares for $30 per share.'),'+$4.00 vs prior Buyer proposal');
  assert.equal(delta('$34 per Buyer share','Proposed acquisition of all outstanding Target Shares for $30 per share.'),null);
  assert.equal(delta('$34 per Target share plus a $5 CVR per Target share','$30 per target share plus a $5 CVR per target share'),'+$4.00 vs prior Buyer proposal');
});

test('Mirati CVRs before or after amounts retain both milestones and never parse drug names as money',()=>{
  const september=considerationBreakdown({text:'$66.00 per share in cash as upfront payment plus two $5.00 per share CVRs, for a cumulative total of $10.00 per share, with respective milestone payments of $5.00 triggered by NDA acceptance of MRTX 1719 (PRMT5) in 2L+ NSCLC and by NDA acceptance of MRTX 1133 (G12D) in 2L+ PDAC'});
  assert.equal(september.upfront,'$66.00 per share in cash as upfront payment');
  assert.equal(september.cvr,'$10.00 per share (2 × $5.00)');
  assert.equal(september.total,'Up to $76 per share');
  assert.match(september.cvrDetail,/MRTX 1719.*MRTX 1133/);
  const october=considerationBreakdown({text:'$58.00 per share in upfront payment and one $12.00 per share CVR based on NDA acceptance for MRTX1719 (PRMT5) in second line+ NSCLC'});
  assert.equal(october.upfront,'$58.00 per share in upfront payment');
  assert.equal(october.cvr,'$12.00 per share');
  assert.equal(october.total,'Up to $70 per share');
  assert.match(october.cvrDetail,/NDA acceptance for MRTX1719/);
  const reversed=considerationBreakdown({text:'$56.00 per share upfront with one CVR for $10.00 per share related to MRTX 1719 (PRMT5), payable upon NDA filing acceptance by the FDA for MRTX 1719 in second-line+ NSCLC'});
  assert.equal(reversed.cvr,'$10.00 per share');
  assert.equal(reversed.upfront,'$56.00 per share upfront');
  assert.equal(reversed.total,'Up to $66 per share');
  assert.match(reversed.cvrDetail,/NDA filing acceptance/);
  for(const text of ['$58 per share plus a CVR based on MRTX1719 acceptance','$58 per share plus CVR on approval in 2028']){
    const result=considerationBreakdown({text});assert.equal(result.cvr,'Amount not stated');assert.equal(result.total,null);
  }
  assert.equal(considerationBreakdown({text:'$68.00 per share upfront with no CVRs'}).total,'$68.00 per share');
  const counter=considerationBreakdown({text:'$58.00 per share in upfront payment, a $5.00 per share CVR related to MRTX 1133 (G12D), and a $15.00 per share CVR related to MRTX 1719 (PRMT5)'});
  assert.equal(counter.upfront,'$58.00 per share in upfront payment');assert.equal(counter.cvr,'$20.00 per share (2 CVRs)');
  assert.equal(counter.total,'Up to $78 per share');assert.match(counter.cvrDetail,/\$5.00.*MRTX 1133.*\$15.00.*MRTX 1719/);
  assert.equal(considerationBreakdown({text:'$58 per share plus a $5 per share CVR and a €15 per share CVR'}).total,null);
  for(const text of ['$58 per share plus a $5 per share CVR or a $15 per share CVR',
    '$58 per share plus a $5 per share CVR, replaced by a $15 per share CVR',
    '$58 per share plus up to $20 per share CVRs, consisting of a $5 per share CVR and a $15 per share CVR']){
    assert.equal(considerationBreakdown({text}).total,null);
  }
});

test('Mirati concise cards retain collective CVR maxima, per-share shorthand and labelled components',()=>{
  const rows=[
    ['BMS offered $66 per share cash upfront plus up to $10 per share through two milestone-triggered CVRs.','Up to $76 per share','up to $10 per share',/two milestone-triggered CVRs/],
    ['$56.00 per share upfront plus a $10.00-per-share MRTX 1719 CVR payable upon FDA acceptance.','Up to $66 per share','$10.00 per share',/MRTX 1719.*FDA acceptance/],
    ['$58/share upfront plus $12/share CVR upon PRMT5 second-line-plus NSCLC NDA acceptance.','Up to $70 per share','$12 per share',/PRMT5.*NDA acceptance/],
    ['$58 per-share upfront, plus $5 G12D and $15 PRMT5 CVRs, respectively.','Up to $78 per share','$20.00 (2 CVRs)',/\$5 G12D and \$15 PRMT5/]
  ];
  for(const [text,total,cvr,detail] of rows){const result=considerationBreakdown({text});
    assert.equal(result.total,total);assert.equal(result.cvr,cvr);assert.match(result.cvrDetail,detail);assert.equal(result.full,text);}
  for(const text of ['$58 per-share upfront plus $5 G12D and €15 PRMT5 CVRs, respectively.',
    '$58 per Mirati share plus $12 per BMS share CVR',
    '$58 per Target share upfront plus a $5 per Target share CVR and a $15 per Buyer share CVR',
    '$58 per share upfront plus up to $10 per share through two milestone-triggered CVRs and a $5 per share CVR',
    '$58 per share plus up to $12 per BMS share through two milestone-triggered CVRs',
    '$58 per-share upfront plus at least $5 G12D and $15 PRMT5 CVRs, respectively.',
    '$58 per-share upfront plus $5 G12D or $15 PRMT5 CVRs, respectively.',
    '$58 per-share upfront plus $5 G12D and $15 PRMT5 CVRs'])assert.equal(considerationBreakdown({text}).total,null);
});

test('installed BMS price cards preserve lower bounds, hyphenated CVRs and unvalued rights',()=>{
  const karuna=saved('karuna').draft.events,rayze=saved('rayzebio').draft.events;
  const term=(events,pattern)=>events.flatMap(event=>event.card.terms||[]).find(row=>pattern.test(row.text));
  const bound=term(karuna,/but below \$330/),unknown=term(karuna,/\$320.00 in cash plus a contingent/),cvr=term(rayze,/\$4.00-per-Share CVR/);
  assert.equal(considerationBreakdown(bound).total,'below $330.00 per share');
  assert.equal(proposalTotalChange(bound,{text:'$300 per share'},'Party A'),null);
  assert.equal(considerationBreakdown(unknown).cvr,'Amount not stated');
  assert.equal(considerationBreakdown(unknown).total,null);
  const split=considerationBreakdown(cvr);
  assert.equal(split.cvr,'$4.00 per Share');assert.equal(split.total,'Up to $45 per share');
  assert.match(split.cvrDetail,/initiation of a Phase 3.*lung cancer study/);assert.equal(split.full,cvr.text);
  const $=cheerio.load(renderToStaticMarkup(React.createElement(LawyerProposalHistory,{events:karuna,dealName:'Karuna / Bristol Myers Squibb'})));
  assert.match($.text(),/below \$330\.00 per share/);assert.match($.text(),/Amount not stated/);
  const styles=new Proxy({},{get:(_target,key)=>key});
  for(const [events,pattern,expected] of [[karuna,/but below \$330/,/below \$330\.00 per share/],[karuna,/\$320.00 in cash plus a contingent/,/CVRAmount not stated/],[rayze,/\$4.00-per-Share CVR/,/Up to \$45 per share/]]){
    const event=events.find(row=>row.card.terms?.some(item=>pattern.test(item.text)));
    const body=cheerio.load(renderToStaticMarkup(React.createElement(LawyerEventBody,{card:event.card,styles})));
    assert.match(body.text(),expected);
  }
  assert.equal(considerationBreakdown({text:'$300–330 per share'}).total,null);
  assert.equal(considerationBreakdown({text:'below $41 per share plus a $4 per share CVR'}).total,null);
  const contingentOnly=considerationBreakdown({text:'Up to $5 cash CVR per share'});
  assert.equal(contingentOnly.cvr,'Up to $5 cash per share');assert.equal(contingentOnly.upfront,null);assert.equal(contingentOnly.total,null);
});
test('aggregate partnership components cannot become a truncated acquisition total',()=>{
  const {proposalSummary}=require('../components/storylines/LawyerEventBody');
  const text='$500 million upfront; up to $485 million in regulatory milestones; $450 million in sales milestones; tiered global-net-sales royalties; and 19.9% shares to BMS at a 30% market premium.';
  assert.equal(proposalSummary({text}).total,null);
  assert.equal(proposalSummary({text:'$500m upfront plus $485m in regulatory milestones and royalties'}).total,null);
  assert.equal(proposalSummary({text:'$500m in cash'}).total,'$500m');
  assert.equal(proposalSummary({text:'$500 million in cash'}).total,'$500 million');
  const events=saved('mirati').draft.events;
  const collaboration=events.find(event=>(event.card.terms||[]).some(term=>term.text===text));assert(collaboration);
  const html=renderToStaticMarkup(React.createElement(LawyerProposalHistory,{events:[collaboration]}));
  const $=cheerio.load(html);assert.equal($('.totalConsideration>strong').text(),'Not separately stated');
  assert.match($('.considerationPart').eq(1).text(),/\$500 million upfront.*\$485 million.*\$450 million/);
});

test('process statistics resolve Parent and its affiliate before counting bidder movement',()=>{
  const offer=(id,party,price,day)=>({id,date:{start:`2025-01-0${day}`,label:`2025-01-0${day}`,precision:'DAY'},source_units:[1],
    card:{kind:'proposal',title:'Offer',partyLabel:'FROM',party,terms:[{label:'Consideration',text:`$${price} per share`,source_units:[1],record_ids:[id]}]}});
  const events=[offer('one','Parent',50,1),offer('two','Affiliate of Parent',55,2)];
  const overview=processOverview(events,[{party:'Johnson & Johnson',event_ids:['one','two']}],{targetName:'Momenta',dealName:'Momenta / Johnson & Johnson'});
  assert.deepEqual(overview.bidders,['Johnson & Johnson']);
  assert.equal(overview.bidderStats.length,1);assert.equal(overview.bidderStats[0].bids,2);assert.equal(overview.bidderStats[0].increases.length,1);
});
