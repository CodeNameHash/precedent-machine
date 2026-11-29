'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const { matchesWording, groupResultWording, resultTypes } = require('../lib/storylines/search-wording');
const { parseFilters, searchCompletedDeals } = require('../lib/server/completed-deal-search');
const { selectSearchResults } = require('../lib/client/completed-search-results');
test('quoted phrases remain contiguous and unquoted words match together', () => {
  assert(matchesWording('Closing was delayed; certainty was limited.', 'closing certainty'));
  assert(!matchesWording('Closing was delayed; certainty was limited.', '"closing certainty"'));
  assert(matchesWording('Closing   certainty was limited.', '“closing certainty”'));
  assert(!matchesWording('Closing price and market uncertainty.', 'closing certainty'));
  assert(!matchesWording('No exclusivity for Company Two.', 'Company T'));
  assert(matchesWording('Closing certainty; $45.00 per share.', 'certainty $45.00'));
  assert(!matchesWording('$145.00 per share.', '$45.00'));
});
test('same language in a board decision, communication and paragraph is shown once', () => {
  const quote = 'The proposal was insufficient in value and closing certainty.';
  const row = id => ({id, title:id, result_types:['response'], matched_records:[{source:[
    {evidence_span_id:'q', quotation:quote}, {evidence_span_id:'date', quotation:'The Board met on January 23.'}]}]});
  const output = groupResultWording([row('board'),row('communication')],
    [{passage_id:'paragraph',text:`The Board met on January 23. ${quote} Management then called the bidder.`}], 'closing certainty');
  assert.equal(output.groups.length, 1); assert.equal(output.groups[0].events.length, 2);
  assert.equal(output.groups[0].text, quote); assert.equal(output.groups[0].contexts.length, 1);
  assert.equal(output.passages.length, 0);
});
test('result types do not classify a bare final bid as a response', () => {
  const record = (concept, value) => ({record_ref:{concept_id:concept}, value});
  assert.deepEqual(resultTypes([record('bid.proposal',{proposal_label:'Final bid'})]),['proposal']);
  assert.deepEqual(resultTypes([record('contact.event',{subject:'Conveyed the initial proposal',
    conditions:['Subject to a mutually acceptable definitive agreement']})]),['contact']);
  assert.deepEqual(resultTypes([record('negotiation.event',{subject:'Acquisition proposal',
    disclosed_position:'Subject to a mutually acceptable agreement'})]),['negotiation']);
  assert.deepEqual(resultTypes([record('contact.event',{subject:'Conveyed a response accepting the proposal'})]),['response','contact']);
  assert.deepEqual(resultTypes([record('negotiation.event',{subject:'Mirati counterproposal and CVR structure'})]),['response','negotiation']);
  assert.deepEqual(resultTypes([record('governance.decision',{subject:'Response to proposal',decision_action:'Rejected as insufficient'})]),['board','response']);
  assert.deepEqual(resultTypes([record('governance.decision',{decision_body:'FDA Oncologic Drugs Advisory Committee',
    subject:'Clinical trial endpoint',decision_action:'Voted that the endpoint could not be reliably interpreted'})]),['other']);
  assert.throws(()=>parseFilters({type:'invented'}),/QUERY_INVALID/);
});
test('result filters inspect later pages and preserve full facet counts', async () => {
  const selection = {transaction_id:'a'.repeat(64),registration_key:'test',reading_revision:'b'.repeat(64),selection_kind:'COMBINED_READING'};
  const records = ['bid.proposal','governance.decision'].map((concept,index)=>({record_ref:{record_id:String(index),concept_id:concept},
    value:{subject:index?'Response to bid':'Bid',decision_action:index?'Rejected the bid':null},source:[{evidence_span_id:`s${index}`,quotation:`Closing certainty wording ${index}.`}]}));
  const calls=[];
  const runtime={metadata:async()=>({indexId:'index',readingRevision:selection.reading_revision}),
    questionInput:async()=>({reading_revision:selection.reading_revision,index:{index_id:'index',records}}),
    search:async(_,query)=>{calls.push(query);const index=query.cursor?1:0;return {results:[{id:String(index),title:'Result',matched_records:[{record_ref:records[index].record_ref,fields:[]}]}],
      next_cursor:index?null:'next',background_passages:{state:'AVAILABLE',results:[]}};}};
  const output=await searchCompletedDeals({catalogue:{deals:[{key:'test',label:'Target / Buyer',state:'ready',selection,revision:selection.reading_revision}]},
    filters:parseFilters({q:'closing certainty',type:'response'}),runtimeProvider:()=>runtime});
  assert.equal(calls.length,2);assert.deepEqual(output.deals[0].results.map(row=>row.id),['0','1']);
  assert.equal(selectSearchResults(output,'response','closing certainty').deals[0].results[0].id,'1');
  assert.equal(output.typeCounts.proposal,1);assert.equal(output.typeCounts.response,1);
});
test('Metsera closing certainty has one wording result with board and communication context', async () => {
  const {loadCompletedDealCatalogue}=require('../lib/server/completed-deal-catalogue');
  const output=await searchCompletedDeals({catalogue:await loadCompletedDealCatalogue(),filters:parseFilters({q:'closing certainty',deal:'metsera'})});
  assert.equal(output.deals.length,1);const deal=output.deals[0];
  assert.equal(deal.wordingGroups.length,1);assert.equal(deal.wordingGroups[0].events.length,2);
  assert.equal(deal.passages.results.length,0);
  assert.match(deal.wordingGroups[0].text,/meaningfully insufficient with respect to both value and closing certainty/);
});
test('held or unrelated meeting records cannot add a Board result category',async()=>{
  const selection={transaction_id:'a'.repeat(64),registration_key:'test',reading_revision:'b'.repeat(64),selection_kind:'COMBINED_READING'};
  const bid={record_ref:{record_id:'bid',concept_id:'bid.proposal'},owner_event_id:'offer',
    value:{proposal_label:'Initial bid'},source:[{quotation:'Closing certainty matters.'}]};
  const meeting=(id,extra)=>({record_ref:{record_id:id,concept_id:'meeting.occurrence'},
    owner_event_id:'offer',value:{meeting_label:'Board of Directors'},...extra});
  const records=[bid,meeting('held',{withheld_group_id:'held'}),
    meeting('excluded',{coded_search_eligible:false}),meeting('other',{owner_event_id:'other'})];
  const runtime={metadata:async()=>({indexId:'index',readingRevision:selection.reading_revision}),
    questionInput:async()=>({reading_revision:selection.reading_revision,index:{index_id:'index',records}}),
    search:async()=>({results:[{id:'offer',title:'Offer',matched_records:[{record_ref:bid.record_ref,fields:[]}]}],
      next_cursor:null,background_passages:{state:'AVAILABLE',results:[]}})};
  const output=await searchCompletedDeals({catalogue:{deals:[{key:'test',label:'Target / Buyer',state:'ready',selection,revision:selection.reading_revision}]},
    filters:parseFilters({q:'closing certainty'}),runtimeProvider:()=>runtime});
  assert.deepEqual(output.deals[0].results[0].result_types,['proposal']);
  assert.equal(output.typeCounts.board,0);
});
test('real language results exclude substring matches and Board filtering follows owned meeting records',async()=>{
  const {loadCompletedDealCatalogue}=require('../lib/server/completed-deal-catalogue');
  const catalogue=await loadCompletedDealCatalogue();
  const inphi=await searchCompletedDeals({catalogue,filters:parseFilters({q:'closing certainty',deal:'inphi'})});
  for(const deal of inphi.deals)for(const text of [...deal.wordingGroups.map(row=>row.text),...deal.passages.results.map(row=>row.text)])
    assert(matchesWording(text,'closing certainty'));
  assert.equal(inphi.deals.flatMap(row=>row.passages.results).some(row=>/stock market uncertainty/.test(row.text)),false);
  const board=await searchCompletedDeals({catalogue,filters:parseFilters({q:'certainty of closing',deal:'secureworks',type:'board'})});
  assert(board.deals.length>0);
  assert(board.deals[0].wordingGroups.some(group=>group.events.some(event=>/Board meeting/.test(event.title))));
  assert(selectSearchResults(board,'board','certainty of closing').deals[0].results.every(row=>row.result_types.includes('board')));
});
test('source passage matches continue beyond the first page and paraphrases do not inflate event filters', async () => {
  const selection = {transaction_id:'a'.repeat(64),registration_key:'test',reading_revision:'b'.repeat(64),selection_kind:'COMBINED_READING'};
  const record = {record_ref:{record_id:'0',concept_id:'bid.proposal'},value:{proposal_label:'Closing certainty'},
    source:[{evidence_span_id:'q',quotation:'The bid was subject to due diligence.'}]};
  const calls=[];
  const runtime={metadata:async()=>({indexId:'index',readingRevision:selection.reading_revision}),
    questionInput:async()=>({reading_revision:selection.reading_revision,index:{index_id:'index',records:[record]}}),
    search:async(_,query)=>{calls.push(query);return query.mode==='passages'
      ? {results:[{passage_id:'second',text:'Later closing certainty wording.'}],next_cursor:null}
      : {results:[{id:'0',title:'Closing certainty',matched_records:[{record_ref:record.record_ref,fields:[]}]}],next_cursor:null,
        background_passages:{state:'AVAILABLE',results:[{passage_id:'first',text:'Initial closing certainty wording.'}],next_cursor:'passage-next'}};}};
  const output=await searchCompletedDeals({catalogue:{deals:[{key:'test',label:'Target / Buyer',state:'ready',selection,revision:selection.reading_revision}]},
    filters:parseFilters({q:'closing certainty'}),runtimeProvider:()=>runtime});
  assert.equal(calls[1].mode,'passages');assert.equal(calls[1].cursor,'passage-next');
  assert.equal(output.deals[0].passages.results.length,2);assert.equal(output.deals[0].passages.next_cursor,null);
  assert.equal(output.deals[0].results.length,0);assert.equal(output.typeCounts.proposal,0);
});
