'use strict';

const test=require('node:test');
const assert=require('node:assert/strict');
const React=require('react');
const {renderToStaticMarkup}=require('react-dom/server');
const cheerio=require('cheerio');
require.extensions['.css']=module=>{module.exports=new Proxy({},{get:(_target,key)=>key});};
const {LawyerDocumentsView,documentSendingParty}=require('../components/storylines/LawyerDocumentsView');
const {loadCompletedDealCatalogue}=require('../lib/server/completed-deal-catalogue');
const {readingRuntimeForSelection}=require('../lib/server/registered-combined-reading-page');

test('installed Metsera shows named provisions, disclosed previous positions and the counsel who shared drafts',async()=>{
  const deal=(await loadCompletedDealCatalogue()).deals.find(row=>row.key==='metsera');
  const runtime=await readingRuntimeForSelection(deal.selection);
  const page=await runtime.readPage(deal.selection);
  const demand=await runtime.demand(deal.selection,{mode:'view',view:'documents',revision:deal.revision,preview_id:page.preview.previewId});
  const details=new Map(demand.events.map(event=>[event.id,event]));
  const events=page.preview.draft.events.map(event=>details.get(event.id)||event);
  const $=cheerio.load(renderToStaticMarkup(React.createElement(LawyerDocumentsView,{draft:{events},
    selections:page.preview.viewSelections.documents,readingRevision:deal.revision,targetName:'Metsera'})));
  assert.doesNotMatch($.text(),/Document term|Recorded version|Not separately recorded/);
  const merger=$('[data-document-family="Merger agreement"]');
  assert.equal(merger.find('[data-term-label]').length,6);
  const final=events.find(event=>event.card.title==='Counsel share Pfizer signing versions');
  const finalRows=merger.find(`[data-document-version="${final.id}"]`);
  assert.equal(finalRows.length,3);
  assert(finalRows.toArray().every(row=>$(row).attr('data-version-change')==='changed'));
  assert.match(finalRows.first().children().first().text(),/Paul, Weiss \/ Wachtell Lipton/);
  const fee=finalRows.filter('[data-term-label="Termination fee"]');
  assert.match(fee.children().eq(2).text(),/3\.7%.*upfront consideration/);
  assert.match(fee.children().eq(3).text(),/4%.*total cash and CVR/);
  const cvr=finalRows.filter('[data-term-label="CVR spending commitment"]');
  assert.match(cvr.children().eq(2).text(),/\$1\.5 billion.*subject to exceptions/);
  assert.match(cvr.children().eq(3).text(),/no commitment/);
  const mae=finalRows.filter('[data-term-label="Material adverse effect"]');
  assert.match(mae.children().eq(2).text(),/does not identify/);
  assert.match(mae.children().eq(3).text(),/cannot be identified as regulatory exceptions/);
  assert.match(merger.find('[data-document-history]').text(),/executed and delivered/);
  assert.doesNotMatch(merger.find('[data-term-label]').text(),/executed and delivered/);
  assert.equal($('[data-document-family="Voting and support agreements"] table').length,0);
  assert.match($('[data-document-family="Voting and support agreements"] [data-document-history]').text(),/executed and delivered/);
  assert.equal($('[data-document-family="Exclusivity agreement"] [data-term-label="Exclusivity period"]').length,1);
  assert.match($('[data-document-family="Exclusivity agreement"] [data-document-history]').text(),/Termination occurred on September 3/);
  assert.match($('[data-document-family="Engagement letter"] [data-term-label="Adviser fee"]').text(),/\$10 million/);
  assert.match($('[data-document-family="Engagement letter"] [data-term-label="Expenses"]').text(),/out-of-pocket expenses/);
  assert.match($('[data-document-family="Engagement letter"] [data-term-label="Indemnification"]').text(),/liabilities incurred in connection with its engagement/);
  assert.match($('[data-document-family="Engagement letter"] [data-term-label="Fairness opinion"]').text(),/did not/);
  for(const button of finalRows.find('[data-action="source-record"]').toArray())assert.equal($(button).text(),'Source');
});

test('draft transmission actors require owned, stated, unheld source evidence and do not use position owners or signing parties',()=>{
  const record={concept_id:'process.material_event',status:'STATED',value:{actors:['representatives of Target counsel','representatives of Buyer counsel'],
    subject:'Sharing execution versions of transaction documents'},references:[{owner_event_id:'event',source_indices:[2],evidence_span_ids:['proof']}]};
  const event={id:'event',source_units:[2],card:{kind:'event'},preparedDetail:{schema:'combined-event-detail/1',event:{event_id:'event'},fallback:{owned_records:[record]}}};
  assert.equal(documentSendingParty(event),'Target counsel / Buyer counsel');
  const rejects=[{...record,status:'UNKNOWN'},{...record,held_fields:[{field:'actors'}]},
    {...record,references:[{owner_event_id:'other',source_indices:[2],evidence_span_ids:['proof']}]},
    {...record,references:[{owner_event_id:'event',source_indices:[3],evidence_span_ids:['proof']}]},
    {...record,value:{...record.value,disclosed_position:'Buyer offered a fee.'}},
    {...record,concept_id:'process.signing',value:{parties:['Target','Buyer'],subject:'Signed documents'}}];
  for(const invalid of rejects)assert.equal(documentSendingParty({...event,preparedDetail:{...event.preparedDetail,
    fallback:{owned_records:[invalid]}}}),'Not separately recorded');
});
