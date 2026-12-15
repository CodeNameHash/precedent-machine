'use strict';
if (require('./helpers/local-artefacts').skipFileWithoutLocalRun(__filename,
  '.extract-runs/compiled-private-readers-20261018')) return;
const test=require('node:test'),assert=require('node:assert/strict');
const {contentId}=require('../lib/storylines/phase0-analysis');
const {applyProposalRecipientPresentation:apply}=require('../lib/server/combined-proposal-recipient-presentation');
const {prepareProposalHistoryPresentation:prepare}=require('../lib/server/combined-proposal-history-presentation');
const {partyEventOptions}=require('../lib/storylines/lawyer-reading-views');
const compiled=require('../.extract-runs/compiled-private-readers-20261018/metsera-board-valuations.json');
const review=require('../server-data/metsera-board-valuations-proposal-recipient-review.json');
function fixture(){
  const details=structuredClone(compiled.event_details),sources=structuredClone(compiled.sources);
  return {history:prepare({preview:compiled.preview,details,sources,
    review:require('../server-data/metsera-board-valuations-proposal-history-review.json')}),details,sources,review:structuredClone(review)};
}
function reseal(i){delete i.review.review_id;i.review.review_id=contentId('proposal-recipient-review',i.review);}
function options(history,events=compiled.preview.draft.events){return partyEventOptions(events,history.entries.flatMap(row=>
  [row.party,row.counterparty].filter(Boolean).map(party=>({party,event_ids:[row.event_id]}))));}
test('exact current source relations add both missing recipients, preserving author, all cards and history content',()=>{
  const i=fixture(),before=structuredClone(i),result=apply(i),parties=options(result);
  assert.equal(result.entries.length,21);
  for(const relation of review.relations){
    const row=result.entries.find(row=>row.event_id===relation.event_id);
    assert.equal(row.party,'Metsera');assert.equal(row.counterparty,relation.recipient);
    assert(parties.find(row=>row.party===relation.recipient).event_ids.includes(relation.event_id));
    assert(parties.find(row=>row.party==='Metsera').event_ids.includes(relation.event_id));
    const {counterparty,...unchanged}=row;assert.deepEqual(unchanged,i.history.entries.find(row=>row.event_id===relation.event_id));
  }
  assert.deepEqual(i,before);
  const without=options(i.history);
  for(const r of review.relations)assert(!without.find(row=>row.party===r.recipient).event_ids.includes(r.event_id));
});
test('no recipient relation means no inferred membership from title, prose, actors or date',()=>{
  const i=fixture();assert.strictEqual(apply({...i,review:undefined}),i.history);
  const events=structuredClone(compiled.preview.draft.events);
  for(const e of events){e.card.title='Counterproposal to Pfizer and Party 1';e.date.label='September 14';}
  const result=options(i.history,events);
  for(const r of review.relations)assert(!result.find(row=>row.party===r.recipient).event_ids.includes(r.event_id));
});
test('ambiguous, stale, unsupported or promoted relations refuse even if the review is resealed',()=>{
  for(const mutate of [
    i=>i.review.relations.push(structuredClone(i.review.relations[0])),
    i=>i.review.relations.push({...i.review.relations[0],recipient:'Party 1'}),
    i=>i.review.reading_revision='0'.repeat(64),i=>i.review.fact_acceptance=true,
    i=>i.review.human_review='ACCEPTED',i=>i.review.relations[0].recipient='Pfiz',
    i=>i.review.relations[0].recipient='Party 1',i=>i.review.relations[0].recipient='Metsera',
    i=>i.review.relations[1].recipient='Party',
    i=>i.review.relations[0].author='Pfizer',i=>i.review.relations[0].recipient_actor='Not stated',
    i=>i.review.relations[0].kind='MENTION',i=>i.review.relations[0].detail_id+='x',
    i=>i.review.relations[0].record_ref.selected_revision_id+='x',
    i=>i.review.relations[0].disclosed_position+=' changed',
    i=>i.review.relations[0].evidence_span_id=i.review.relations[1].evidence_span_id,
    i=>i.review.relations[0].quotation='Pfizer',i=>i.sources[65].text+=' changed',
    i=>i.review.relations[0].source.index=78,
    i=>i.history.entries.find(e=>e.event_id===review.relations[0].event_id).counterparty='Party 2',
    i=>i.history.entries.find(e=>e.event_id===review.relations[0].event_id).is_bidder_proposal=true
  ]){const i=fixture();mutate(i);reseal(i);assert.throws(()=>apply(i),/PROPOSAL_RECIPIENT_REVIEW_INVALID/);}
});
test('held or unowned recipient evidence refuses with recomputed detail and review identities',()=>{
  for(const mutate of [d=>d.negotiation.positions[0].fields.actors.status='UNKNOWN',
    d=>d.negotiation.positions[0].fields.disclosed_position.status='HELD',
    d=>d.negotiation.positions[0].references[0].owner_event_id='other',
    d=>d.negotiation.positions.push(structuredClone(d.negotiation.positions[0]))]){
    const i=fixture(),d=i.details.find(d=>d.event.event_id===review.relations[0].event_id);mutate(d);
    delete d.detail_id;d.detail_id=contentId('combined-event-detail',d);i.review.relations[0].detail_id=d.detail_id;reseal(i);
    assert.throws(()=>apply(i),/PROPOSAL_RECIPIENT_REVIEW_INVALID/);
  }
});
test('registered current page exposes both recipients, old registration stays unchanged and full/compiled agree',async()=>{
  const R=require('../lib/server/registered-combined-reading-runtime'),fast=R.createRegisteredCombinedReadingRuntime();
  const current=R.selectionOf(R.METSERA_BOARD_VALUATIONS_20261018),page=await fast.readPage(current);
  const full=R.createRegisteredCombinedReadingRuntime({useCompiled:false});assert.deepEqual(page,await full.readPage(current));
  const parties=options(page.preview.presentation.proposal_history,page.preview.draft.events);
  for(const r of review.relations)assert(parties.find(p=>p.party===r.recipient).event_ids.includes(r.event_id));
  assert.deepEqual(page.preview.draft.events.map(e=>e.card),compiled.preview.draft.events.map(e=>e.card));
  require.extensions['.css']=module=>{module.exports={};};
  const React=require('react'),{renderToStaticMarkup}=require('react-dom/server'),cheerio=require('cheerio');
  const {LawyerReadingAccount}=require('../components/storylines/LawyerReadingAccount');
  const useState=React.useState;
  try{
    for(const relation of review.relations){
      React.useState=initial=>useState(initial?.revision===page.preview.revision&&initial?.view==='proposals'&&initial?.key===''
        ?{...initial,key:relation.recipient}:initial);
      const $=cheerio.load(renderToStaticMarkup(React.createElement(LawyerReadingAccount,{
        ...page.preview,sourceUnits:[],view:'proposals',sourceMode:'shared',dealName:'Metsera / Pfizer',styles:{}})));
      const row=$('[id="lawyer-event-'+relation.event_id+'"]');assert.equal(row.length,1);
      assert.deepEqual(row.closest('table').find('thead tr').first().children('th').slice(0,2).map((_index,node)=>$(node).text()).get(),['Date','From']);
      const date=row.children('th[scope="row"]');assert.equal(date.length,1);
      assert.equal(date.find('time').text(),page.preview.draft.events.find(event=>event.id===relation.event_id).date.label);
      assert.equal(row.children('td').first().text(),'Metsera');
    }
  }finally{React.useState=useState;}
  const old=(await fast.readPage(R.selectionOf(R.METSERA_BOARD_PREMIUMS_20261018))).preview.presentation.proposal_history;
  assert.equal(old.recipient_review_id,undefined);
  for(const r of review.relations)assert.equal(old.entries.find(e=>e.event_id===r.event_id).counterparty,undefined);
});
