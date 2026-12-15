'use strict';

const test=require('node:test');
const assert=require('node:assert/strict');
const React=require('react');
const {renderToStaticMarkup}=require('react-dom/server');
const cheerio=require('cheerio');
require.extensions['.css']=module=>{module.exports=new Proxy({},{get:(_target,key)=>key});};

const {loadCompletedDealCatalogue}=require('../lib/server/completed-deal-catalogue');
const {readingRuntimeForSelection}=require('../lib/server/registered-combined-reading-page');
const {LawyerDocumentsView,documentFamilies}=require('../components/storylines/LawyerDocumentsView');

async function intraCellularDocuments(){
  const deal=(await loadCompletedDealCatalogue()).deals.find(row=>row.key==='intra-cellular');
  assert(deal,'Intra-Cellular package is not installed');
  const runtime=await readingRuntimeForSelection(deal.selection);
  const page=await runtime.readPage(deal.selection);
  const demand=await runtime.demand(deal.selection,{mode:'view',view:'documents',revision:deal.revision,
    preview_id:page.preview.previewId});
  const details=new Map(demand.events.map(event=>[event.id,event]));
  const events=page.preview.draft.events.map(event=>details.get(event.id)||event);
  const selections=page.preview.viewSelections.documents;
  return {deal,page,demand,events,selections};
}

test('installed Intra-Cellular merger agreement history includes all three draft exchanges and keeps signing history separate',async()=>{
  const {deal,events,selections,demand}=await intraCellularDocuments();
  const drafts=[
    ['2025-01-03','Johnson & Johnson’s initial draft','3.75%'],
    ['2025-01-05','Davis Polk’s revised draft','2.5%'],
    ['2025-01-07','Johnson & Johnson’s revised draft','3.5%'],
  ].map(([date,title,fee])=>{
    const event=events.find(row=>row.date.start===date&&row.card?.title===title);
    assert(event,`${date} ${title}`);
    assert(demand.event_ids.includes(event.id),`${date} draft is hydrated by the Documents request`);
    assert(event.detail.discussion.some(row=>/merger agreement/i.test(row.text)&&/draft/i.test(row.text)),
      `${date} draft has source-bound merger agreement identity`);
    assert.match(event.card.terms?.map(term=>term.text).join(' ')||'',new RegExp(`${fee.replace('%','\\%')}`));
    return event;
  });
  const signing=events.find(event=>event.date.start==='2025-01-10'&&event.card?.title==='Merger Agreement executed and delivered');
  assert(signing,'January 10 signing event');

  const family=documentFamilies(events,selections,deal.revision,'ITI').find(row=>row.name==='Merger agreement');
  assert(family,'Merger agreement family');
  assert.deepEqual(drafts.map(event=>family.rows.some(row=>row.event.id===event.id)),[true,true,true]);
  assert(family.rows.some(row=>row.event.id===signing.id),'executed agreement remains in the family');

  const $=cheerio.load(renderToStaticMarkup(React.createElement(LawyerDocumentsView,{draft:{events},selections,
    readingRevision:deal.revision,targetName:'ITI'})));
  const merger=$('[data-document-family="Merger agreement"]');
  assert.equal(merger.length,1);
  for(const fee of ['3.75%','2.5%','3.5%'])assert.match(merger.text(),new RegExp(fee.replace('%','\\%')));
  assert.match(merger.text(),/ITI termination fee/i);
  assert.doesNotMatch(merger.text(),/fiduciary fee/i);
  const history=merger.find('[data-document-history]');
  assert.match(history.text(),/evening of January 10|signed that evening/i);
  assert.doesNotMatch(merger.find('[data-term-label]').text(),/evening|signed|executed|delivered/i);
});
