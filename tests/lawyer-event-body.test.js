'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const React = require('react');
const {renderToStaticMarkup} = require('react-dom/server');
const cheerio = require('cheerio');
const {LawyerEventBody} = require('../components/storylines/LawyerEventBody');
const styles = new Proxy({}, {get:(_object,key)=>key});
function freeze(value) {
  if(value&&typeof value==='object') {Object.values(value).forEach(freeze);Object.freeze(value);}
  return value;
}
function render(card) {
  const before=JSON.stringify(card);
  const result=cheerio.load(renderToStaticMarkup(React.createElement(LawyerEventBody,{card:freeze(card),styles})));
  assert.equal(JSON.stringify(card),before);
  return result;
}

test('verified Board discussion points explain the summary without altering its saved wording',()=>{
  const card=freeze({kind:'board',title:'Board meeting',subject:null,attendees:[],determinations:[{text:'Value was insufficient.'}]});
  const presentation={board_subjects:[{text:'Response to January 23 Party 1 Proposal',source_units:[4]}]};
  const $=cheerio.load(renderToStaticMarkup(React.createElement(LawyerEventBody,{card,presentation,styles})));
  assert.match($.text(),/Discussion pointsResponse to January 23 Party 1 Proposal/);
  assert.equal($('[data-source-units="4"]').text(),'Response to January 23 Party 1 Proposal');
  assert.equal(card.subject,null);assert.match($.text(),/Value was insufficient/);
});

test('attendee strip removes repeated group names and uses the defined counsel name without changing evidence',()=>{
  const $=render({kind:'board',title:'Board meeting',attendees:[
    {role:'Metsera management',name:'Members of Metsera management',source_units:[4]},
    {role:'Legal counsel to the Company',name:'Representatives of Paul, Weiss, Rifkind, Wharton & Garrison LLP',source_units:[4]},
    {role:'Role not stated',name:'Representatives of Goldman Sachs',source_units:[4]}
  ],points:[],determinations:[]});
  assert.deepEqual($('.attendeeBadge').map((_,row)=>$(row).text()).get(),[
    'Metsera management','Legal counsel to the CompanyPaul, Weiss','Goldman Sachs']);
  assert.doesNotMatch($('.attendanceStrip').text(),/Members of|Representatives of|Rifkind|Role not stated/);
});

test('proposal fields retain contingent limits and never derive an extra headline value',()=>{
  const $=render({kind:'proposal',title:'Indication of interest',partyLabel:'FROM',party:'Party 1',terms:[
    {label:'Initial consideration',emphasis:'$34',text:' cash per share'},
    {label:'Contingent consideration',emphasis:'Up to $5',text:' cash CVR per share'},
    {label:'Payment trigger',text:'$10 payable upon BLA approval by 31 March 2030.'}
  ]});
  assert.equal($('.identityHeading').text(),'Indication of interest');
  assert.equal($('header').text(),'FROMParty 1');
  assert.equal($('.offerSummary > header').text(),'FROMParty 1');
  assert.match($('.offerSummary > .offerConsideration').text(),/\$34.*Up to \$5/);
  assert.doesNotMatch($('.offerSummary').text(),/BLA approval/);
  assert.deepEqual($('dd').map((_i,node)=>$(node).text()).get(),[
    '$34 cash per share','Up to $5 cash CVR per share','$10 payable upon BLA approval by 31 March 2030.'
  ]);
  assert.doesNotMatch($.text(),/non-binding|\$39|received|was paid/i);
  assert.equal($('button,a,input').length,0);
});

test('management team labels do not repeat the same client role or hide a different client',()=>{
  const $=render({kind:'board',title:'Board meeting',attendees:[
    {role:'Marvell management',name:'members of Marvell’s management team',source_units:[32]},
    {role:'Role not stated',name:'representatives from Hogan Lovells',source_units:[32]},
    {role:'Inphi management',name:'Marvell’s management team',source_units:[32]}
  ],determinations:[]});
  assert.deepEqual($('.attendeeBadge').map((_,row)=>$(row).text()).get(),[
    'Marvell’s management team','Hogan Lovells','Inphi managementMarvell’s management team']);
});

test('Board banner keeps an attendance sub-banner and every conditional determination',()=>{
  const $=render({kind:'board',title:'Board meeting',subject:'Party 1 proposal',
    attendees:[{role:'Management'},{role:'Legal adviser',name:'Paul, Weiss'}],
    determinations:[{lead:'Inform Party 1:',text:'Metsera would proceed with its IPO',
      condition:{operator:'UNLESS',text:'The proposal materially improved'}},
    {text:'Seek improved closing certainty.'}],assessment:'Value and closing certainty insufficient.'});
  assert.match($('.identityB').text(),/ATTENDEESManagementLegal adviserPaul, Weiss/);
  assert.equal($('.horizontalCard > .identityB > .identityHeading').text(),'Board meeting');
  assert.equal($('.identityHeading + .attendanceStrip').length,1);
  assert.deepEqual($('.boardRowB>span').map((_i,node)=>$(node).text()).get(),['Discussion points','Decision and direction','Assessment']);
  assert.equal($('.boardDirection').text(),'Inform Party 1:');
  assert.equal($('.boardCondition').text(),'Metsera would proceed with its IPOUNLESSThe proposal materially improved');
  assert.match($.text(),/Seek improved closing certainty/);
  assert.equal($('.determinationList>li').length,2);
  assert.doesNotMatch($.text(),/Metsera proceeded/);
});

test('missing standstill disclosure stays unknown rather than becoming no standstill',()=>{
  const base={kind:'nda',title:'NDA signed',parties:['Company','Bidder']};
  let $=render(base);
  assert.equal($('h3').text(),'Company / Bidder');
  assert.equal($('.quietStandstill>span').text(),'Not stated');
  assert.doesNotMatch($.text(),/None|No standstill/);
  $=render({...base,standstill:'No standstill'});
  assert.equal($('.quietStandstill>span').text(),'No standstill');
});

test('prior proposal terms and their dates remain caller-supplied text',()=>{
  const $=render({kind:'proposal',title:'Revised proposal',partyLabel:'FROM',party:'Bidder',terms:[
    {label:'Contingent consideration',emphasis:'Up to $47.50',text:' per share in stock',previous:'11 Aug: up to $45 per share, cash / stock'},
    {label:'Requested exclusivity',prefix:'15 Sep → ',emphasis:'8 Sep',text:', 9am ET'}
  ],note:'Proposed terms, not entered exclusivity.'});
  assert.equal($('.previousValue').text(),'11 Aug: up to $45 per share, cash / stock');
  assert.equal($('dd').last().text(),'15 Sep → 8 Sep, 9am ET');
  assert.equal($('.revisionFootnote').text(),'Proposed terms, not entered exclusivity.');
});

test('a missing assessment is not invented from a decision or reported advice',()=>{
  const $=render({kind:'board',title:'Board meeting',attendees:[],determinations:[
    {text:'Request a further presentation.'}
  ]});
  assert.equal($('.boardRowB').length,1);
  assert.doesNotMatch($.text(),/Assessment|Subject|ATTENDEES/);
});

test('mixed Board discussion and advice are not labelled determinations',()=>{
  const $=render({kind:'board',title:'Board meeting',attendees:[],summary_label:'Key points',
    determinations:[{text:'Management presented a clinical update.'}]});
  assert.equal($('.boardRowB>span').text(),'Key points');
  assert.doesNotMatch($.text(),/Determinations/);
});

test('other events keep their supplied specific title and separate points',()=>{
  const $=render({kind:'event',title:'Company completes IPO',points:[{text:'At $18 per share.'}]});
  assert.equal($('.otherB>.identityB[data-kind="event"] .identityHeading').text(),'Company completes IPO');
  assert.equal($('.identityB+.ordinaryEventPoints').length,1);
  assert.equal($('.otherB p').text(),'At $18 per share.');
  assert.doesNotMatch($.text(),/Material event|Process/);
});

test('proposal consideration is first and repeated conditions share one row with exact text and identities',()=>{
  const $=render({kind:'proposal',title:'Non-binding proposal',partyLabel:'FROM',party:'Pfizer',terms:[
    {label:'Condition',text:'Signing requires agreements from affiliated entities.',record_ids:['signing'],source_units:[16]},
    {label:'Consideration',prefix:'Up to',emphasis:'$39',text:'per share: $34 cash plus up to $5 cash CVR.',record_ids:['price'],source_units:[14,16]},
    {label:'Exclusivity',text:'Requested, not agreed.',record_ids:['exclusive'],source_units:[18]},
    {label:'Condition',text:'Milestones must be achieved by specified deadlines.',previous:'No separate payment date stated.',record_ids:['milestones'],source_units:[16]}
  ]});
  assert.deepEqual($('dt').map((_i,node)=>$(node).text()).get(),['Consideration','Conditions','Exclusivity']);
  assert.equal($('dd').first().text(),'Up to $39 per share: $34 cash plus up to $5 cash CVR.');
  assert.deepEqual($('.proposalConditions>li').map((_i,node)=>$(node).text()).get(),[
    'Signing requires agreements from affiliated entities.',
    'Milestones must be achieved by specified deadlines.No separate payment date stated.'
  ]);
  for(const [id,source] of [['signing','16'],['price','14,16'],['exclusive','18'],['milestones','16']]){
    assert.equal($(`[data-record-ids="${id}"]`).length,1);
    assert.equal($(`[data-record-ids="${id}"]`).attr('data-source-units'),source);
  }
  assert.equal($('button,a,input,details,[tabindex]').length,0);
});

test('initial and contingent consideration retain their order and a single condition is not relabelled',()=>{
  const $=render({kind:'proposal',title:'Proposal',partyLabel:'FROM',party:'Party 2',terms:[
    {label:'Condition',text:'Subject to diligence.'},
    {label:'Initial consideration',text:'$45 in cash and stock.'},
    {label:'Contingent consideration',text:'Up to $45, subject to milestones.'}
  ]});
  assert.deepEqual($('dt').map((_i,node)=>$(node).text()).get(),['Upfront consideration','Contingent consideration','Condition']);
  assert.equal($('.proposalConditions').length,0);
});

test('all card kinds use compact horizontal bodies without nested click targets',()=>{
  const cards=[{kind:'nda',title:'NDA signed',parties:['Company','Bidder'],standstill:'No standstill'},
    {kind:'proposal',title:'Proposal',partyLabel:'FROM',party:'Bidder',terms:[]},
    {kind:'board',title:'Board meeting',attendees:[],determinations:[]},
    {kind:'event',title:'Discussions continue',points:[{text:'The parties continued their discussions.'}]}];
  for(const card of cards){
    const $=render(card);
    assert.equal($('.timelineCardBody.horizontalCard').length,1);
    assert.equal($('.identityB').attr('data-kind'),card.kind);
    assert.equal($('button,a,input,details,[tabindex]').length,0);
  }
});

test('proposal fragments remain legible without requiring spaces in generated fields',()=>{
  const $=render({kind:'proposal',title:'Proposal',partyLabel:'FROM',party:'Bidder',terms:[
    {label:'Price',emphasis:'$34',text:'per share in cash'},
    {label:'Exclusivity',prefix:'15 Sep →',emphasis:'8 Sep',text:', 9am ET'}
  ]});
  assert.deepEqual($('dd').map((_i,node)=>$(node).text()).get(),['$34 per share in cash','15 Sep → 8 Sep, 9am ET']);
});
