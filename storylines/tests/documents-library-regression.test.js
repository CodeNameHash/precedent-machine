'use strict';
const { skipWithoutPrivatePackage } = require('./helpers/local-artefacts');

const test=require('node:test');
const assert=require('node:assert/strict');
const React=require('react');
const {renderToStaticMarkup}=require('react-dom/server');
const cheerio=require('cheerio');
require.extensions['.css']=module=>{module.exports=new Proxy({},{get:(_target,key)=>key});};
const {LawyerDocumentsView,documentFamilies}=require('../components/storylines/LawyerDocumentsView');
const {loadCompletedDealCatalogue}=require('../lib/server/completed-deal-catalogue');
const {readingRuntimeForSelection}=require('../lib/server/registered-combined-reading-page');

test('installed library document tables contain substantive labelled positions, not draft-transmission titles',async(t)=>{
  if (skipWithoutPrivatePackage(t)) return;
  const deals=(await loadCompletedDealCatalogue()).deals;
  assert.equal(deals.length,12);
  for(const deal of deals){
    const runtime=await readingRuntimeForSelection(deal.selection);
    const page=await runtime.readPage(deal.selection);
    const demand=await runtime.demand(deal.selection,{mode:'view',view:'documents',revision:deal.revision,preview_id:page.preview.previewId});
    const details=new Map(demand.events.map(event=>[event.id,event]));
    const events=page.preview.draft.events.map(event=>details.get(event.id)||event);
    const props={draft:{events},selections:page.preview.viewSelections.documents,readingRevision:deal.revision,targetName:deal.target_name};
    const $=cheerio.load(renderToStaticMarkup(React.createElement(LawyerDocumentsView,props)));
    assert.equal($('[data-term-label="Other provisions"]').length,0,deal.key);
    assert.doesNotMatch($.text(),/Document term|Recorded version/,deal.key);
    for(const table of $('table').toArray())assert($(table).find('tbody tr').length,`${deal.key}: empty terms table`);
    for(const row of $('[data-term-label]').toArray()){
      const event=events.find(event=>event.id===$(row).attr('data-document-version'));
      assert.notEqual($(row).children().eq(2).text(),event.card.title,`${deal.key}: event title used as a provision`);
    }
    const families=documentFamilies(events,props.selections,deal.revision,deal.target_name);
    const rowFor=title=>families.flatMap(family=>family.rows).find(row=>row.event.card.title===title);
    if(deal.key==='momenta'){
      const row=rowFor('Revised merger agreement draft delivered');
      assert(demand.event_ids.includes(row.event.id));assert.equal(row.sender,'Cravath');
      assert.match($('[data-document-history]').text(),/Cravath delivered/);
    }
    if(deal.key==='2seventy'){
      const row=rowFor('Counsel exchange Merger Agreement drafts');
      assert(demand.event_ids.includes(row.event.id));
      assert.match(row.sender,/Goodwin.*Covington/);
      assert.match($('[data-document-history]').text(),/Covington first sent Goodwin/);
    }
    if(deal.key==='cougar'){
      const row=rowFor('Draft merger agreement to Johnson & Johnson');
      assert(demand.event_ids.includes(row.event.id));assert.equal(row.sender,'Not separately recorded');
      assert.match($('[data-document-history]').text(),/instructed Merrill Lynch to provide/);
    }
    if(deal.key==='secureworks'){
      assert.equal(rowFor('Drafts to Party A counsel').sender,'Paul, Weiss');
      assert.equal(rowFor('Drafts to Kirkland').sender,'Paul, Weiss');
      assert.equal(rowFor('Draft merger agreement uploaded').sender,'Not separately recorded');
      assert.match($('[data-term-label="Transaction structure"]').text(),/tender offer/);
      assert.match($('[data-term-label="Financing gap"]').text(),/150 million.*100 million/);
    }
  }
});
