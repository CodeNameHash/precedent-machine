'use strict';

function readingFixture() {
  const sourceUnits=[
    {index:0,text:'Example Company and Bidder signed an NDA. No standstill provision was included.'},
    {index:1,text:'Bidder made a non-binding proposal for $34 cash per share and a CVR for up to $5 cash per share, subject to milestones.'},
    {index:2,text:'The Board, with management present, determined to tell Bidder that Example Company would proceed with its IPO unless the proposal materially improved. It considered value and closing certainty insufficient.'}
  ];
  const detail=()=>({discussion:[],advice:[],decisions:[],terms:[],follow_up:[]});
  const draft={schema:'lawyer-reading-draft/1',limitations:['Synthetic test content, not a real deal.'],events:[
    {id:'nda',date:{label:'1 January 2025',start:'2025-01-01',end:'2025-01-01',precision:'DAY'},
      source_units:[0],card_sources:{title:[0],parties:[0],standstill:[0]},
      card:{kind:'nda',title:'NDA signed',parties:['Example Company','Bidder'],standstill:'None'},
      detail:{...detail(),terms:[{id:'nda-term',topic:'Standstill',text:'No standstill provision was included.',source_units:[0]}]},related:[]},
    {id:'proposal',date:{label:'23 January 2025',start:'2025-01-23',end:'2025-01-23',precision:'DAY'},
      source_units:[1],card_sources:{title:[1],party:[1]},
      card:{kind:'proposal',title:'Non-binding proposal',partyLabel:'FROM',party:'Bidder',note:null,terms:[
        {label:'Initial consideration',emphasis:'$34',text:'cash per share',record_ids:['proposal-price'],source_units:[1]},
        {label:'Contingent consideration',emphasis:'Up to $5',text:'cash CVR per share',record_ids:['proposal-cvr'],source_units:[1]}]},
      detail:{...detail(),terms:[{id:'proposal-price',topic:'Initial consideration',text:'$34 cash per share.',source_units:[1]},
        {id:'proposal-cvr',topic:'CVR',text:'Up to $5 cash per share, subject to milestones.',source_units:[1]}]},related:[]},
    {id:'board',date:{label:'Later on 23 January 2025',start:'2025-01-23',end:'2025-01-23',precision:'DAY'},
      source_units:[2],card_sources:{title:[2],subject:[2],assessment:[2]},
      card:{kind:'board',title:'Board meeting',subject:'Bidder proposal',assessment:'Value and closing certainty insufficient.',
        attendees:[{role:'Management',name:'Present',source_units:[2]}],determinations:[
          {lead:'Inform Bidder:',text:'Example Company would proceed with its IPO',condition:{operator:'UNLESS',text:'Proposal materially improved'},record_ids:['board-decision'],source_units:[2]}]},
      detail:{...detail(),discussion:[{id:'board-discussion',topic:'Value and closing certainty',text:'The Board considered value and closing certainty insufficient.',source_units:[2]}],
        decisions:[{id:'board-decision',topic:'Message to Bidder',text:'Inform Bidder that Example Company would proceed with its IPO unless the proposal materially improved.',source_units:[2]}]},
      related:[{event_id:'proposal',relationship:'RESPONDS_TO',basis:'Board response to the proposal.',source_units:[1,2]}]}
  ],coverage:[{unit:0,events:['nda'],omission_reason:null},{unit:1,events:['proposal','board'],omission_reason:null},{unit:2,events:['board'],omission_reason:null}]};
  return {draft,sourceUnits};
}
module.exports = {readingFixture};
