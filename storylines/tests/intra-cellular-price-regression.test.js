'use strict';

const test=require('node:test');
const assert=require('node:assert/strict');
const React=require('react');
const {renderToStaticMarkup}=require('react-dom/server');
const cheerio=require('cheerio');
require.extensions['.css']=module=>{module.exports=new Proxy({},{get:(_target,key)=>key});};

const {statedTotal}=require('../lib/storylines/process-bid-movement');
const {ProcessBidderMovement}=require('../components/storylines/ProcessBidderMovement');
const {loadCompletedDealCatalogue}=require('../lib/server/completed-deal-catalogue');
const {readingRuntimeForSelection}=require('../lib/server/registered-combined-reading-page');
const {processOverview}=require('../components/storylines/LawyerProcessView');

async function intraCellularProcess(){
  const deal=(await loadCompletedDealCatalogue()).deals.find(row=>row.key==='intra-cellular');
  assert(deal,'Intra-Cellular package is not installed');
  const runtime=await readingRuntimeForSelection(deal.selection);
  const page=await runtime.readPage(deal.selection);
  const process=await runtime.demand(deal.selection,{mode:'view',view:'process',revision:deal.revision,
    preview_id:page.preview.previewId});
  const overview=processOverview(process.events,[{party:'Johnson & Johnson',event_ids:process.event_ids}],
    {targetName:'ITI',dealName:deal.label,readingRevision:deal.revision});
  return {events:process.events,row:overview.bidderStats.find(row=>row.party==='Johnson & Johnson')};
}

test('Intra-Cellular preserves the unqualified Jan 8 amount and computes only the comparable opening-to-final delta',async()=>{
  const {events,row}=await intraCellularProcess();
  const terms=new Map(events.filter(event=>event.card?.kind==='proposal'&&event.card?.terms
    &&['2024-12-13','2025-01-08','2025-01-09'].includes(event.date.start))
    .map(event=>[event.date.start,event.card.terms.find(term=>term.label==='Consideration').text]));
  assert.equal(terms.get('2024-12-13'),'$115 per share, all cash, for all ITI common shares.');
  assert.equal(terms.get('2025-01-08'),'Proposed purchase price: $126.50.');
  assert.equal(terms.get('2025-01-09'),'$132 per ITI common share.');

  const jan8=events.find(event=>event.date.start==='2025-01-08'&&event.card.party==='Johnson & Johnson');
  assert.equal(statedTotal(jan8),null,'$126.50 has no stated per-share basis');
  assert.deepEqual(row.steps.map(step=>step.value?.value??null),[115,null,132]);
  assert.deepEqual(row.steps.map(step=>step.change),[null,null,null]);
  assert.equal(row.increases.length,0);
  assert.equal(row.uncompared,2);
  assert.equal(row.change.delta,17);
  assert.equal(row.change.label,'+$17.00 per share');
  assert.equal(row.pricedChange.delta,17);
});

test('Intra-Cellular process rows show no CVR and keep the Jan 8 and Jan 9 step changes not comparable',async()=>{
  const {row}=await intraCellularProcess();
  const $=cheerio.load(renderToStaticMarkup(React.createElement(ProcessBidderMovement,{rows:[row]})));
  const rows=$('[data-bid-event]');

  assert.equal(rows.length,3);
  assert.equal($('[data-price-component=cvr]').length,0);
  assert.equal($('th').filter((_index,element)=>$(element).text()==='CVR / contingent payment').length,0);
  assert.equal($(rows[1]).find('[data-price-component=total]').text(),'Not stated');
  assert.equal($(rows[1]).find('td[data-movement]').attr('data-movement'),'unavailable');
  assert.equal($(rows[2]).find('[data-price-component=total]').text(),'$132.00 per share');
  assert.equal($(rows[2]).find('td[data-movement]').attr('data-movement'),'unavailable');
  assert.match($('.comparisonChange').text(),/\+\$17\.00 per share/);
});
