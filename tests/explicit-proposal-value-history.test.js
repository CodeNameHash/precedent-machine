'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {contentId}=require('../lib/storylines/phase0-analysis');
const {prepareExplicitProposalValueHistory:explicit,prepareEarlierProposalValueHistory:earlier,prepareProposalValueHistories:batch}=require('../lib/server/explicit-proposal-value-history');
function seal(d){delete d.detail_id;d.detail_id=contentId('combined-event-detail',d);return d;}
function bid(id,date,text){
  const ref={owner_event_id:id,record_ref:{record_id:id,concept_id:'bid.proposal'},evidence_span_ids:[id+'-e'],source_indices:[0]};
  const event={event_id:id,concept_id:'bid.proposal',reference:ref,date:{start:date,end:date,precision:'DAY'}};
  const record={concept_id:'bid.proposal',status:'STATED',value:{bidder:'Bidder',target:'Target',consideration:text},references:[ref]};
  return seal({schema:'combined-event-detail/1',binding:{reading_revision:'r',source_account_id:'s'},event,
    evidence_bank:[{evidence_span_id:id+'-e',source_index:0}],fallback:{owned_records:[record]},
    proposal:{origin:{status:'STATED',is_bidder_proposal:true,actor:'Bidder',target:'Target',references:[ref]},
      current:{event,consideration:{status:'STATED',value:text,references:[ref]},terms_and_conditions:[]},prior_offers:[],explicit_changes:[]}});
}
function fixture(){return [bid('prior','2025-01-01','$10 cash plus stock of unknown value; conditions remain.'),
  bid('current','2025-02-01','Up to $10 per share, including a contingent CVR; not guaranteed.')];}
const args=details=>({eventId:'current',details,revision:'r'});
function linkedFixture(){
  const details=fixture(),[prior,current]=details;
  const reference=event=>({kind:'CANDIDATE',concept_id:'bid.proposal',candidate_id:event.event_id,evidence_span_id:event.event_id+'-e'});
  const proof={concept_id:'bid.change',status:'STATED',value:{prior_bid_reference:reference(prior.event),
    revised_bid_reference:reference(current.event)},references:[{owner_event_id:'current'}]};
  current.fallback.owned_records.push(structuredClone(proof));
  current.proposal.explicit_changes=[{...structuredClone(proof),prior_reference_status:'STATED'}];
  current.proposal.prior_offers=[{...structuredClone(prior.proposal.current),
    proofs:[proof],basis:['TYPED_PRIOR_AND_REVISED_REFERENCES']}];
  seal(current);return details;
}
test('explicit history needs the exact owned change proof, target evidence and unchanged prior snapshot',()=>{
  assert.equal(explicit(args(linkedFixture())).rows.length,2);
  for(const mutate of [d=>{d[1].proposal.prior_offers[0].proofs[0].held_fields=['prior_bid_reference'];},
    d=>{d[1].proposal.prior_offers[0].proofs[0].value.prior_bid_reference.evidence_span_id='foreign';},
    d=>{d[1].proposal.explicit_changes=[];},d=>{d[1].fallback.owned_records.pop();},
    d=>{d[1].proposal.prior_offers[0].basis=['DATE_ONLY'];}]){
    const details=linkedFixture();mutate(details);details.forEach(seal);assert.equal(explicit(args(details)),null);
  }
  const details=linkedFixture();details[1].proposal.prior_offers[0].consideration.value='foreign';seal(details[1]);
  assert.throws(()=>explicit(args(details)),/EXPLICIT_PROPOSAL_HISTORY_INVALID/);
  const future=linkedFixture();
  future[0].event.date={start:'2025-03-01',end:'2025-03-01',precision:'DAY'};
  future[0].proposal.current.event=future[0].event;
  future[1].proposal.prior_offers[0].event=structuredClone(future[0].event);
  future.forEach(seal);assert.throws(()=>explicit(args(future)),/EXPLICIT_PROPOSAL_HISTORY_INVALID/);
});
test('consideration affordance binds event and revision without pretending a quotation or a claim',()=>{
  const React=require('react'),{renderToStaticMarkup:render}=require('react-dom/server');
  const {ReviewedTopicHistory}=require('../components/storylines/ReviewedTopicHistory');
  const history=earlier(args(fixture()));
  const props={history,eventId:'current',revision:'r',onPin:()=>{}};
  assert.match(render(React.createElement(ReviewedTopicHistory,props)),/Earlier consideration/);
  assert.equal(render(React.createElement(ReviewedTopicHistory,{...props,eventId:'foreign'})),'');
  assert.equal(render(React.createElement(ReviewedTopicHistory,{...props,revision:'stale'})),'');
  const original=React.useState;let calls=0;
  try{React.useState=initial=>original(calls++===0?true:initial);
    const html=render(React.createElement(ReviewedTopicHistory,props));
    assert.match(html,/Consideration: \$10 cash plus stock/);assert(!html.includes('Source excerpt'));
    assert.match(html,/Payment forms and conditions may differ/);
  }finally{React.useState=original;}
});
test('earlier proposal keeps full cash/stock/CVR qualifications without asserting equal amounts or a revision link',()=>{
  const details=fixture(),before=structuredClone(details),result=earlier(args(details));
  assert.equal(result.rows.length,2);assert.equal(result.rows[0].text,details[0].proposal.current.consideration.value);
  assert.equal(result.rows[1].text,details[1].proposal.current.consideration.value);
  assert.equal(result.label,'Earlier proposals from Bidder');assert.match(result.limitation,/No revision or response/);
  assert(!Object.hasOwn(result,'delta'));assert.deepEqual(details,before);assert.equal(explicit(args(details)),null);
});
test('batch output equals individual checks and never reuses a previous invocation after edits',()=>{
  const details=fixture(),input={details,revision:'r'};
  assert.deepEqual(batch(input),{current:earlier(args(details))});
  details[0].proposal.current.consideration.value='changed';
  assert.throws(()=>batch(input),/EXPLICIT_PROPOSAL_HISTORY_INVALID/);
  const foreign=linkedFixture();foreign.forEach(d=>{d.proposal.origin.actor='Other';seal(d);});
  assert.equal(explicit(args(foreign)),null);
  const mixed=linkedFixture();mixed[1].fallback.owned_records[0].references.push({
    ...structuredClone(mixed[1].fallback.owned_records[0].references[0]),owner_event_id:'foreign'});
  seal(mixed[1]);assert.equal(explicit(args(mixed)),null);assert.equal(earlier(args(mixed)),null);
  const target=linkedFixture();target[0].proposal.origin.target='Other target';
  target[0].fallback.owned_records[0].value.target='Other target';target.forEach(seal);
  assert.throws(()=>explicit(args(target)),/EXPLICIT_PROPOSAL_HISTORY_INVALID/);
});
test('held, foreign, unknown or ambiguous identity/date/source cannot create a chronological history',()=>{
  for(const mutate of [d=>{d[0].proposal.origin.actor='Other';},d=>{d[0].fallback.owned_records[0].held_fields=['bidder'];},
    d=>{d[0].event.date.precision='UNKNOWN';},d=>{d[0].event.date=d[1].event.date;},
    d=>{d[0].proposal.origin.target='Other';},d=>{d[0].evidence_bank=[];},
    d=>{d[0].proposal.current.consideration.references[0].owner_event_id='foreign';}]){
    const details=fixture();mutate(details);details.forEach(seal);assert.equal(earlier(args(details)),null);
  }
  const details=fixture();details.push(bid('duplicate-date','2025-01-01','$10'));assert.equal(earlier(args(details)),null);
});
test('changed bytes, reading revision and source account refuse before returning history',()=>{
  for(const mutate of [d=>{d[0].proposal.current.consideration.value='changed';},
    d=>{d[0].binding.reading_revision='old';seal(d[0]);},d=>{d[0].binding.source_account_id='foreign';seal(d[0]);}]){
    const details=fixture();mutate(details);assert.throws(()=>earlier(args(details)),/EXPLICIT_PROPOSAL_HISTORY_INVALID/);
  }
});
const dir=path.join(__dirname,'../.extract-runs/compiled-private-readers-20261018');
const sw=path.join(dir,'secureworks.json'),metsera=path.join(dir,'metsera-board-valuations.json');
test('registered Metsera supplies thirteen histories and renders a source-linked pinned consideration without quotation labels',
  {skip:!fs.existsSync(metsera)},async()=>{
    const R=require('../lib/server/registered-combined-reading-runtime');
    const runtime=R.createRegisteredCombinedReadingRuntime(),registration=R.METSERA_BOARD_VALUATIONS_20261018,selection=R.selectionOf(registration);
    const page=(await runtime.readPage(selection)).preview,demanded=new Map();
    assert.equal(page.presentation.proposal_value_histories,undefined);
    for(const e of page.draft.events.filter(e=>e.card.kind==='proposal')){
      const result=await runtime.demand(selection,{mode:'events',event_id:e.id,revision:registration.reading_revision,preview_id:registration.preview_id});
      demanded.set(e.id,result.events[0]);
    }
    const histories=Object.fromEntries([...demanded.values()].filter(e=>e.presentation.proposal_value_history).map(e=>[e.id,e.presentation.proposal_value_history]));
    assert.equal(Object.keys(histories).length,13);
    const history=Object.values(histories).find(row=>row.rows.at(-1).date.start==='2025-08-17'&&row.label.endsWith('Party 2'));
    assert(history);assert.equal(history.rows[0].date.start,'2025-08-16');
    const React=require('react'),{renderToStaticMarkup:render}=require('react-dom/server'),cheerio=require('cheerio');
    const original=React.useState,css=require.extensions['.css'];
    try{
      require.extensions['.css']=module=>{module.exports={};};
      const {LawyerReadingAccount}=require('../components/storylines/LawyerReadingAccount');
      const compiled=JSON.parse(fs.readFileSync(metsera));
      const draft={...compiled.preview.draft,events:compiled.preview.draft.events.map(event=>demanded.get(event.id)||({...event,
        preparedDetail:compiled.event_details.find(detail=>detail.event.event_id===event.id)}))};
      const props={...page,draft,demand:null,styles:{},sourceUnits:[],view:'proposals',dealName:'Metsera / Pfizer'};
      let index=0;
      React.useState=initial=>original(index++===0?{type:'event',id:history.event_id}:initial);
      const normalMarkup=render(React.createElement(LawyerReadingAccount,props)),normal=cheerio.load(normalMarkup);
      assert(normal('[data-detail-section="proposal-consideration"]').text().includes('Earlier consideration'));
      const legacy=structuredClone(props);
      legacy.presentation.proposal_value_histories=histories;
      for(const event of legacy.draft.events)if(event.presentation)delete event.presentation.proposal_value_history;
      index=0;
      assert.equal(render(React.createElement(LawyerReadingAccount,legacy)),normalMarkup);
      const explicitNull=structuredClone(legacy);
      explicitNull.draft.events.find(e=>e.id===history.event_id).presentation.proposal_value_history=null;
      index=0;
      assert(!cheerio.load(render(React.createElement(LawyerReadingAccount,explicitNull)))('[data-detail-section="proposal-consideration"]').text().includes('Earlier consideration'));
      index=0;
      React.useState=initial=>{const n=index++;return original(n===0?{type:'event',id:history.event_id}:n===12?history:initial);};
      const pinned=cheerio.load(render(React.createElement(LawyerReadingAccount,props)));
      const section=pinned('section[aria-label="'+history.label+'"]');
      assert.equal(section.length,1);assert.equal(section.find('h4').length,2);
      assert(!section.text().includes('Source excerpt'));assert.equal(section.find('blockquote').length,0);
      for(const row of history.rows)assert(section.text().includes(row.text));
      assert(section.text().includes('Open event'));assert(section.text().includes('Back to event'));
      assert.equal(section.find('summary').filter((i,e)=>pinned(e).text().includes('Source')).length,2);
    }finally{React.useState=original;if(css)require.extensions['.css']=css;else delete require.extensions['.css'];}
  });
test('real SecureWorks uses all three exact prior links; real Metsera has no invented explicit links',
  {skip:!fs.existsSync(sw)||!fs.existsSync(metsera)},()=>{
    const saved=JSON.parse(fs.readFileSync(sw)),met=JSON.parse(fs.readFileSync(metsera));
    const linked=saved.event_details.filter(d=>d.proposal?.prior_offers.length);
    assert.equal(linked.length,3);
    for(const d of linked){
      const result=explicit({eventId:d.event.event_id,details:saved.event_details,revision:saved.preview.revision});
      assert.equal(result.rows.length,2);assert.equal(result.rows[0].text,d.proposal.prior_offers[0].consideration.value);
      const changed=structuredClone(saved.event_details),selected=changed.find(x=>x.event.event_id===d.event.event_id);
      selected.proposal.prior_offers[0].proofs[0].value.prior_bid_reference.candidate_id='foreign';seal(selected);
      assert.equal(explicit({eventId:d.event.event_id,details:changed,revision:saved.preview.revision}),null);
    }
    let earlierCount=0;
    const expected={};
    for(const d of met.event_details){
      const input={eventId:d.event.event_id,details:met.event_details,revision:met.preview.revision};
      assert.equal(explicit(input),null);const result=earlier(input);
      if(result){expected[d.event.event_id]=result;earlierCount++;for(const row of result.rows)assert.equal(row.text,
        met.event_details.find(e=>e.event.event_id===row.event_id).proposal.current.consideration.value);}
    }
    assert.equal(earlierCount,13);
    assert.deepEqual(batch({details:met.event_details,revision:met.preview.revision}),expected);
  });
