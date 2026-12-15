'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {buildBidHistory}=require('../lib/storylines/lawyer-bid-history');
function event(id,kind,party='Bidder',related=[]) {
  return {id,date:{label:id},card:{kind,party,title:id,terms:[],points:[],determinations:[]},
    card_sources:{title:[0]},source_units:[0],related};
}
test('bid history uses saved party membership and source order, including counteroffers and responses',()=>{
  const rows=[event('first','proposal'),event('board','board'),event('response','event','Target',
    [{event_id:'board',relationship:'RESPONDS_TO'}]),event('nda','nda'),event('unrelated','proposal','Other'),
    event('counter','proposal','Target'),event('next','proposal')];
  const lanes=[{party:'Bidder',event_ids:rows.filter(e=>e.id!=='unrelated').map(e=>e.id)}];
  const before=JSON.stringify(rows),history=buildBidHistory(rows[0],rows,lanes);
  assert.deepEqual(history.events.map(e=>e.id),['first','board','response','counter','next']);
  assert.equal(history.party,'Bidder');assert.equal(JSON.stringify(rows),before);
  assert.deepEqual(buildBidHistory(rows[5],rows,lanes),history);
  assert.equal(buildBidHistory(rows[1],rows,lanes),null);
});
test('ambiguous target counterproposal does not combine bidder histories',()=>{
  const e=event('counter','proposal','Target');
  assert.equal(buildBidHistory(e,[e],[{party:'A',event_ids:['counter']},{party:'B',event_ids:['counter']}]),null);
});
test('sidebar replaces the repeated record dump with dated bid history and exact source links',()=>{
  const React=require('react'),{renderToStaticMarkup}=require('react-dom/server');
  const {LawyerEventDetails}=require('../components/storylines/LawyerEventDetails');
  const e=event('offer','proposal');e.detail={discussion:[],advice:[],decisions:[],terms:[],follow_up:[]};
  e.card.terms=[{label:'Consideration',text:'Saved price',record_ids:[],source_units:[3]}];
  e.bidHistory={party:'Bidder',events:[{...e,card:{...e.card,terms:[...e.card.terms,
    {label:'Condition',text:'Subject to diligence',source_units:[4]}]}}]};
  const prepared={schema:'combined-event-detail/1',event:{event_id:e.id},proposal:{origin:{is_bidder_proposal:true,actor:'Bidder'},
    current:{},prior_offers:[],calculations:[]},documents:{histories:[]}};
  const html=renderToStaticMarkup(React.createElement(LawyerEventDetails,{event:e,events:[e],preparedDetail:prepared,styles:{},
    inlineSource:indices=>React.createElement('cite',{'data-source':indices.join(',')}),onJump(){}}));
  assert.match(html,/Bidder bid history/);assert.match(html,/Selected proposal/);assert.match(html,/Subject to diligence/);
  assert.match(html,/data-source="0,3,4"/);assert.doesNotMatch(html,/Supporting record detail|Source-reported calculations/);
});
