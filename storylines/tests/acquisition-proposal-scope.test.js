'use strict';

const test=require('node:test'),assert=require('node:assert/strict');
const React=require('react'),{renderToStaticMarkup}=require('react-dom/server'),cheerio=require('cheerio');
require.extensions['.css']=module=>{module.exports=new Proxy({},{get:(_target,key)=>key});};
const {acquisitionProposalScope}=require('../lib/storylines/acquisition-proposal-scope');
const {bidderMovement,movement}=require('../lib/storylines/process-bid-movement');
const {processOverview,LawyerProcessView}=require('../components/storylines/LawyerProcessView');
const {ProcessBidderMovement}=require('../components/storylines/ProcessBidderMovement');
const {readCompanyDeal}=require('../lib/server/completed-company-profiles');
const revision='b'.repeat(64),transactionId='a'.repeat(64);

function proposal(index,text,actor='BMS',target='2seventy bio') {
  const id=`occurrence:${String(index).padStart(64,'0')}`,record=`record:${index}`;
  return {id,date:{label:`2025-01-0${index}`,start:`2025-01-0${index}`,precision:'DAY'},source_units:[index],
    card:{kind:'proposal',title:`${actor} makes a proposal`,party:actor,partyLabel:'FROM',terms:[
      {label:'Consideration',text,record_ids:[record],source_units:[index]}]},
    preparedDetail:{schema:'combined-event-detail/1',event:{event_id:id},binding:{reading_revision:revision},
      proposal:{origin:{status:'STATED',is_bidder_proposal:true,actor,target,references:[{
        owner_event_id:id,record_ref:{record_id:record,concept_id:'bid.proposal'},source_indices:[index],evidence_span_ids:[`proof:${index}`]}]}}}};
}

test('asset scope uses the proposal’s own source-linked consideration, not its title or target name',()=>{
  const event=proposal(1,'acquire from 2seventy bio certain assets and liabilities related to Abecma');
  const original=structuredClone(event);
  assert.equal(acquisitionProposalScope(event,revision).kind,'ASSET_PURCHASE');
  assert.deepEqual(acquisitionProposalScope(event,revision).source_units,[1]);
  assert.deepEqual(event,original);
  const unrelated=structuredClone(event);unrelated.card.terms[0].record_ids=['other-record'];
  assert.equal(acquisitionProposalScope(unrelated,revision).kind,'UNCLASSIFIED');
  const detached=structuredClone(event);detached.card.terms[0].source_units=[8];
  assert.equal(acquisitionProposalScope(detached,revision).kind,'UNCLASSIFIED');
  const noEvidence=structuredClone(event);noEvidence.preparedDetail.proposal.origin.references[0].evidence_span_ids=[];
  assert.equal(acquisitionProposalScope(noEvidence,revision).kind,'UNCLASSIFIED');
  const mixedSources=structuredClone(event);mixedSources.card.terms[0].source_units.push(8);
  assert.equal(acquisitionProposalScope(mixedSources,revision).kind,'UNCLASSIFIED');
  assert.equal(acquisitionProposalScope(event,'other-revision').kind,'UNCLASSIFIED');
  const titleOnly=proposal(2,'$5.00 per share');titleOnly.card.title='Acquire Abecma assets';
  assert.equal(acquisitionProposalScope(titleOnly,revision).kind,'UNCLASSIFIED');
});

test('outbound asset-price wording is excluded but a whole-company offer mentioning assets is not',()=>{
  assert.equal(acquisitionProposalScope(proposal(1,'approximately $75 million for certain of Party B’s assets, subject to diligence','2seventy bio','Party B'),revision).kind,'ASSET_PURCHASE');
  assert.equal(acquisitionProposalScope(proposal(2,'Acquire all shares for $5.00 per share plus a contingent value right tied to assets.'),revision).kind,'UNCLASSIFIED');
  assert.equal(acquisitionProposalScope(proposal(3,'Acquire all shares for $5.00 per share plus an earnout for certain assets.'),revision).kind,'UNCLASSIFIED');
  for(const text of ['Acquire all shares for $5.00 per share plus a CVR payable on the later sale of selected assets.',
    '$5.00 per share plus a contingent value right for certain assets sold after closing.',
    'Acquire Target for $5 billion plus a contingent payment on sale of assets.',
    '$5 billion plus a CVR payable on the sale of certain assets.']) {
    assert.equal(acquisitionProposalScope(proposal(4,text),revision).kind,'UNCLASSIFIED',text);
  }
});

test('ownership percentages stay as ownership terms and cannot become money',()=>{
  const event=proposal(1,'A merger of equals, with Party A equityholders and 2seventy bio equityholders owning 52% and 48%, respectively, of the post-closing company.','Party A');
  const scope=acquisitionProposalScope(event,revision);assert.equal(scope.kind,'OWNERSHIP_ONLY');
  assert.match(scope.text,/52% and 48%/);
  const row={event_id:event.id,proposal_record_id:'record:1',calculation_record_id:'wrong-currency-row',metric:'EQUIVALENT',
    value:52,currency:'$',basis:'PER_SHARE',qualifier:'STATED',label:'$52 per share',source_units:[1]};
  const rows=bidderMovement({events:[event],bidderEvents:[event],parties:['Party A'],targetName:'2seventy bio',chartRows:[row]});
  assert.equal(rows[0].first,null);assert.equal(rows[0].latest,null);assert.equal(rows[0].change,null);
  rows[0].steps[0].point={equivalent:row};
  const $=cheerio.load(renderToStaticMarkup(React.createElement(ProcessBidderMovement,{rows})));
  assert.match($.text(),/Ownership terms, not a cash price/);assert.match($.text(),/52% and 48%/);assert.doesNotMatch($.text(),/\$52/);
  const mixed=structuredClone(event);mixed.card.terms.push({label:'Consideration',text:'$2.00 per share in cash',record_ids:['record:1'],source_units:[1]});
  assert.equal(acquisitionProposalScope(mixed,revision).kind,'UNCLASSIFIED');
});

test('a source-linked collaboration with royalties and a minority stake is not a company acquisition',()=>{
  const text="A $500 million upfront payment plus up to $485 million in regulatory milestones and $450 million in sales-based milestones, tiered royalties based on global net sales, and issuance by Mirati to BMS of shares representing 19.9% of Mirati's outstanding shares at a 30% premium to market.";
  const collaboration=proposal(1,text,'BMS','Mirati'),company=proposal(2,'$58 per share in cash','BMS','Mirati');
  assert.equal(acquisitionProposalScope(collaboration,revision).kind,'COLLABORATION');
  const overview=processOverview([collaboration,company],[{party:'BMS',event_ids:[collaboration.id,company.id]}],
    {targetName:'Mirati',dealName:'Mirati / Bristol Myers Squibb',readingRevision:revision});
  assert.equal(overview.proposalCount,1);assert.equal(overview.excludedAssetProposals.length,1);
  const whole=proposal(3,'Acquire all outstanding shares for $58 per share plus a CVR tied to royalties and a stake of 19.9% in a collaboration.');
  assert.equal(acquisitionProposalScope(whole,revision).kind,'UNCLASSIFIED');
  assert.equal(collaboration.card.terms[0].text,text);
});

function pricedProposal(index,date,text,amount,actor='Bristol-Myers Squibb',target='2seventy bio') {
  const event=proposal(index,text,actor,target),detail=event.preparedDetail,origin=detail.proposal.origin.references[0];
  event.date={label:date,start:date,end:date,precision:'DAY'};
  detail.proposal.current={consideration:{status:'STATED',value:text,references:[origin]}};
  detail.evidence_bank=[{evidence_span_id:`proof:${index}`,source_index:index,document_id:`${target}-background`,start_byte:index*100,end_byte:index*100+50}];
  if(amount!==null)detail.proposal.calculations=[{status:'STATED',calculation_kind:'PRICE',held_fields:[],
    result:{status:'STATED',origin:'SOURCE_REPORTED',unit:'MONEY',basis:'PER_SHARE',currency:'$',amount:String(amount)},
    references:[{owner_event_id:event.id,record_ref:{record_id:`calculation:${index}`,concept_id:'process.consideration_calculation'},
      source_indices:[index],evidence_span_ids:[`proof:${index}`]}],
    value:{related_event_references:[{kind:'CANDIDATE',concept_id:'bid.proposal',candidate_id:`record:${index}`,evidence_span_id:`proof:${index}`}]},
    inputs:[{amount:String(amount),amount_basis:'PER_SHARE',currency:'$',label:'cash price per Share',payment_timing:null}]}];
  return event;
}

test('2seventy source-shaped sequence has one increase and one decrease; the target counter and capitalisation updates are not BMS bids',async()=>{
  const first=pricedProposal(65,'2025-03-05','$4.75 per Share; the proposal was not subject to a financing condition.',4.75);
  const counter=pricedProposal(70,'2025-03-05','$5.50 per Share',null,'2seventy bio');
  counter.preparedDetail.proposal.origin.is_bidder_proposal=false;
  counter.preparedDetail.proposal.origin.references[0].record_ref.concept_id='negotiation.event';
  const raised=pricedProposal(75,'2025-03-06','$5.25 per Share, subject to confirmatory due diligence and not subject to a financing condition',5.25);
  const reduced=pricedProposal(86,'2025-03-08','$5.00 in cash per Share for all issued and outstanding Shares on a fully diluted basis, representing a total fully diluted equity purchase price of $286 million',null);
  const capitalisation=(index,aggregate,basis)=>({id:`capitalisation:${index}`,date:{label:'March 6, 2025',start:'2025-03-06',precision:'DAY'},source_units:[index],
    card:{kind:'event',title:'Exclusivity draft price calculation',points:[{text:`$5.25 per Share, total fully diluted equity purchase price of $${aggregate} million ${basis}`,source_units:[index]}]}});
  const events=[first,counter,raised,capitalisation(76,283,'based on publicly available information'),
    capitalisation(77,300,'based on the capitalization table as of March 4, 2025'),reduced];
  const selections=[{party:'Bristol Myers Squibb',event_ids:events.filter(event=>event!==counter).map(event=>event.id)},
    {party:'2seventy bio',event_ids:[counter.id]}];
  const overview=processOverview(events,selections,{targetName:'2seventy bio',dealName:'2seventy bio / Bristol Myers Squibb',readingRevision:revision});
  const row=overview.bidderStats[0];
  assert.equal(overview.proposalCount,3);assert.deepEqual(overview.bidders,['Bristol Myers Squibb']);
  assert.equal(row.allBids,3);assert.equal(row.increases.length,1);assert.equal(row.steps.filter(step=>step.change?.delta<0).length,1);
  assert.deepEqual(row.steps.map(step=>step.value.value),[4.75,5.25,5]);assert.equal(row.change.delta,0.25);
  assert.deepEqual(row.steps.map(step=>step.change?.delta??null),[null,0.5,-0.25]);
  assert(events.includes(counter),'The target counter remains in the event history');
  const selection={selection_kind:'COMBINED_READING',registration_key:'test',transaction_id:transactionId,reading_revision:revision};
  const deal={key:'2seventy',label:'2seventy bio / Bristol Myers Squibb',selection,revision,state:'ready',href:'/reading',processHref:'/process'};
  const binding={reading_revision:revision,transaction_id:transactionId,registration_key:'test',preview_id:'preview',binding_id:'binding',registration_id:'registration',event_ids:events.map(event=>event.id)};
  const company=await readCompanyDeal(deal,()=>({readPage:async()=>({binding,dealName:deal.label,preview:{revision,previewId:'preview'}}),
    demand:async()=>({revision,preview_id:'preview',binding_id:'binding',registration_id:'registration',view:'process',event_ids:binding.event_ids,events})}));
  assert.equal(company.bidders[0].bidCount,3);assert.equal(company.bidders[0].increaseCount,1);assert.equal(company.bidders[0].change.delta,0.25);
  assert.equal(company.bidders[0].steps.filter(step=>step.change?.delta<0).length,1);
  const $=cheerio.load(renderToStaticMarkup(React.createElement(LawyerProcessView,{draft:{events},selections,
    readingRevision:revision,targetName:'2seventy bio',dealName:deal.label})));
  assert.equal($('.supportingChronology tbody tr').length,6);
  assert.equal($('[data-movement="increase"]').length,1);assert.equal($('[data-movement="decrease"]').length,1);
  assert.match($('.supportingChronology').text(),/2seventy bio makes a proposal/);
  assert.equal(counter.card.terms[0].text,'$5.50 per Share');
  assert.match(events[3].card.points[0].text,/\$283 million/);assert.match(events[4].card.points[0].text,/\$300 million/);
});

test('aggregate consideration is never a per-share price movement',()=>{
  const amount=value=>({value,currency:'$',basis:'AGGREGATE',metric:'TOTAL',qualifier:'STATED'});
  assert.equal(movement(amount(300000000),amount(283000000)),null);
  const events=[proposal(1,'$283 million for the company'),proposal(2,'$300 million for the company')];
  for(const [index,event] of events.entries())event.preparedDetail.proposal.movement_evidence={schema:'process-bid-evidence/1',event_id:event.id,
    reading_revision:revision,origin_record_id:`record:${index+1}`,price:amount(index?300000000:283000000)};
  const row=bidderMovement({events,bidderEvents:events,parties:['BMS'],targetName:'2seventy bio'})[0];
  assert.equal(row.first,null);assert.equal(row.latest,null);assert.equal(row.change,null);assert.equal(row.increases.length,0);
});

test('Karuna cash plus an unvalued CVR is not compared with the final cash-only price',()=>{
  const offer=(...args)=>pricedProposal(...args,'Bristol-Myers Squibb','Karuna');
  const events=[offer(39,'2023-12-12','$320.00 in cash plus a contingent value right instrument per share',null),
    offer(62,'2023-12-19','$320.00 per share in cash plus a contingent value right instrument, the term of which was extended moderately',null),
    offer(75,'2023-12-21','All-cash consideration of $330.00 per share, with no contingent value rights or other contingent consideration.',330)];
  const row=bidderMovement({events,bidderEvents:events,parties:['Bristol-Myers Squibb'],targetName:'Karuna'})[0];
  assert.equal(row.allBids,3);assert.equal(row.first,null);assert.equal(row.latest.value,330);
  assert.equal(row.increases.length,0);assert.equal(row.change,null);assert.equal(row.uncompared,2);
});

test('Process and company metrics agree without counting asset proposals or the target’s outbound offer',async()=>{
  const events=[proposal(1,'acquire from 2seventy bio certain assets and liabilities related to Abecma'),
    proposal(2,'$5.00 per share','Bristol-Myers Squibb'),proposal(3,'$6.00 per share'),
    proposal(4,'approximately $75 million for certain of Party B’s assets, subject to diligence','2seventy bio','Party B')];
  const selections=[{party:'Bristol Myers Squibb',event_ids:events.map(event=>event.id)}];
  const overview=processOverview(events,selections,{targetName:'2seventy bio',dealName:'2seventy bio / Bristol Myers Squibb',readingRevision:revision});
  assert.deepEqual(overview.bidders,['Bristol Myers Squibb']);assert.equal(overview.proposalCount,2);
  assert.equal(overview.bidderStats[0].increases.length,1);assert.equal(overview.excludedAssetProposals.length,2);
  const selection={selection_kind:'COMBINED_READING',registration_key:'test',transaction_id:transactionId,reading_revision:revision};
  const deal={key:'2seventy',label:'2seventy bio / Bristol Myers Squibb',selection,revision,state:'ready',href:'/reading',processHref:'/process'};
  const binding={reading_revision:revision,transaction_id:transactionId,registration_key:'test',preview_id:'preview',binding_id:'binding',registration_id:'registration',event_ids:events.map(event=>event.id)};
  const company=await readCompanyDeal(deal,()=>({readPage:async()=>({binding,dealName:deal.label,preview:{revision,previewId:'preview'}}),
    demand:async()=>({revision,preview_id:'preview',binding_id:'binding',registration_id:'registration',view:'process',event_ids:binding.event_ids,events})}));
  assert.equal(company.state,'ready');assert.equal(company.bidders.length,1);
  assert.equal(company.bidders[0].bidCount,overview.proposalCount);
  assert.equal(company.bidders[0].increaseCount,overview.bidderStats[0].increases.length);
  assert.equal(company.excludedAssetProposals.length,overview.excludedAssetProposals.length);
  const html=renderToStaticMarkup(React.createElement(LawyerProcessView,{draft:{events},selections,
    readingRevision:revision,targetName:'2seventy bio',dealName:deal.label}));
  const $=cheerio.load(html),excluded=$('details').filter((_i,node)=>$(node).children('summary').text().includes('asset proposals excluded'));
  assert.equal(excluded.length,1);assert.match(excluded.text(),/Abecma/);assert.match(excluded.text(),/\$75 million/);
  assert.equal(excluded.find('button').filter((_i,node)=>$(node).text()==='Source').length,2);
  assert.equal($('.supportingChronology tbody tr').length,4,'Excluded proposals remain in the complete event history');
});
