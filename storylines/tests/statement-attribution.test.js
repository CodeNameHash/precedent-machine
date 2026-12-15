'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {recordAttributions,claimAttributions}=require('../lib/storylines/statement-attribution');
const {groupResultWording}=require('../lib/storylines/search-wording');
const record=(concept,value,extra={})=>({record_ref:{concept_id:concept,record_id:'r1'},value,
  source:[{evidence_span_id:'e1',quotation:'An exact source quotation.'}],...extra});
const options={dealLabel:'Momenta / Johnson & Johnson',bidderNames:['Party A']};

test('statement attribution separates bidder and target positions using the stated owner',()=>{
  assert.deepEqual(recordAttributions(record('negotiation.event',{position_owner:'Parent',actors:['Company','Parent']}),options),
    [{kind:'bidder',label:'Bidder statement',actor:'Johnson & Johnson',record_ids:['r1']}]);
  assert.equal(recordAttributions(record('negotiation.event',{position_owner:'the Company'}),options)[0].label,'Target position');
  assert.equal(recordAttributions(record('negotiation.event',{position_owner:'Party A'}),options)[0].label,'Bidder statement');
  assert.equal(recordAttributions(record('negotiation.event',{position_owner:'Mr. Wheeler'}),options)[0].label,'Stated position');
  assert.deepEqual(recordAttributions(record('negotiation.event',{actors:['Parent','Company']}),options),[]);
});
test('proposal attribution does not call a target-authored proposal a bidder offer',()=>{
  assert.equal(recordAttributions(record('bid.proposal',{bidder:'Parent',target:'Company'}),options)[0].label,'Bidder proposal');
  assert.equal(recordAttributions(record('bid.proposal',{bidder:'Momenta',target:'Company'}),options)[0].label,'Target counterproposal');
});
test('board assessments remain distinct from advisers and their recipients',()=>{
  const board=recordAttributions(record('governance.decision',{decision_body:'Company Board'}),options)[0];
  assert.equal(board.label,'Board assessment / decision');assert.equal(board.actor,'Momenta board');
  const advice=recordAttributions(record('adviser.advice',{adviser:'representatives of Latham & Watkins',recipient:'Company Board'}),options)[0];
  assert.equal(advice.actor,'Latham & Watkins');assert.equal(advice.label,'Adviser advice');
  assert.deepEqual(recordAttributions(record('governance.decision',{decision_body:'FDA'}),options),[]);
});
test('management is not relabelled as an outside adviser and opinion delivery is not assumed',()=>{
  assert.equal(recordAttributions(record('adviser.advice',{adviser:'management'}),options)[0].label,'Management assessment');
  assert.equal(recordAttributions(record('adviser.advice',{adviser:'Goldman Sachs and management'}),options)[0].label,'Adviser / management assessment');
  assert.equal(recordAttributions(record('adviser.opinion',{adviser:'Goldman Sachs',delivery_state:'EXPRESSLY_DELIVERED'}),options)[0].label,'Adviser opinion');
  assert.equal(recordAttributions(record('adviser.opinion',{adviser:'Goldman Sachs'}),options)[0].label,'Adviser opinion status');
});
test('withheld, unsupported and unbound records do not acquire speaker labels',()=>{
  const bid=record('bid.proposal',{bidder:'Parent',target:'Company'});
  for(const extra of [{source:[]},{coded_search_eligible:false},{held_fields:[{field:'bidder'}]},{withheld_group_id:'held'},{status:'UNKNOWN'}])
    assert.deepEqual(recordAttributions({...bid,...extra},options),[]);
  assert.deepEqual(recordAttributions(record('meeting.occurrence',{meeting_label:'Board with adviser'}),options),[]);
});
test('detail attribution uses only source-bound owned records attached to the claim',()=>{
  const row={concept_id:'adviser.advice',status:'STATED',value:{adviser:'Centerview'},claim_ids:['c1'],
    references:[{record_ref:{record_id:'r1'},source_indices:[3]}]};
  const detail={fallback:{owned_records:[row],context_records:[{...row,claim_ids:['c2']}]}};
  assert.equal(claimAttributions(detail,'c1',options)[0].actor,'Centerview');
  assert.deepEqual(claimAttributions(detail,'c2',options),[]);
});
test('wording groups retain only the attribution of the contributing source records',()=>{
  const bid=record('bid.proposal',{bidder:'Parent',target:'Company'}),board=record('governance.decision',{decision_body:'Company Board'});
  bid.source=[{evidence_span_id:'b',quotation:'The bidder demanded closing certainty.'}];
  board.source=[{evidence_span_id:'c',quotation:'The board assessed the timing.'}];
  bid.attributions=recordAttributions(bid,options);board.attributions=recordAttributions(board,options);
  const result=groupResultWording([{id:'event',title:'Meeting',matched_records:[bid,board]}],[],'closing certainty');
  assert.deepEqual(result.groups[0].attributions,bid.attributions);
  assert.equal(result.groups[0].text,bid.source[0].quotation);
});
test('event details show the speaker without changing claim wording or its source link',()=>{
  const React=require('react'),{renderToStaticMarkup}=require('react-dom/server'),cheerio=require('cheerio');
  const {LawyerEventDetails}=require('../components/storylines/LawyerEventDetails');
  const text='The financial adviser considered the proposed terms.';
  const event={id:'event',card:{kind:'board',title:'Meeting',attendees:[],determinations:[]},related:[],
    detail:{discussion:[],advice:[{id:'c1',text,topic:'Advice or opinion',source_units:[7]}],decisions:[],terms:[],follow_up:[]}};
  const preparedDetail={schema:'combined-event-detail/1',event:{event_id:'event'},proposal:null,related_events:[],
    fallback:{owned_records:[{concept_id:'adviser.advice',status:'STATED',value:{adviser:'Centerview'},claim_ids:['c1'],
      references:[{record_ref:{record_id:'r1'},source_indices:[7]}]}]}};
  const $=cheerio.load(renderToStaticMarkup(React.createElement(LawyerEventDetails,{event,events:[event],preparedDetail,styles:{},
    dealName:options.dealLabel,onJump(){},inlineSource:indices=>React.createElement('cite',{'data-source':indices.join(',')},'Source')})));
  assert.equal($('[data-statement-attribution]').text(),'Adviser advice: Centerview');
  assert.equal($('[id="lawyer-record-c1"] p').last().text(),text);
  assert.equal($('[id="lawyer-record-c1"] cite').attr('data-source'),'7');
});
