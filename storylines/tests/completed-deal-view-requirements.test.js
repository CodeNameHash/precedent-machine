'use strict';
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs');
const React = require('react'), {renderToStaticMarkup} = require('react-dom/server'), cheerio = require('cheerio');
require.extensions['.css'] = module => {module.exports = new Proxy({}, {get:(_target,key)=>key});};
const {createCompletedReadingRuntimes} = require('../lib/server/completed-reading-packages');
const {LawyerAdvisersView} = require('../components/storylines/LawyerAdvisersView');
const {LawyerDocumentsView} = require('../components/storylines/LawyerDocumentsView');
const {LawyerProposalHistory} = require('../components/storylines/LawyerProposalHistory');
const {processOverview} = require('../components/storylines/LawyerProcessView');
test('installed deals render named adviser matrices, source-linked document histories and both proposal modes', async () => {
  const descriptors = JSON.parse(fs.readFileSync('server-data/completed-reading-packages.json')).packages;
  for (const descriptor of descriptors) {
    const runtime = await createCompletedReadingRuntimes({descriptor}), page = await runtime.reading.readPage(descriptor.selection);
    const preview = page.preview, original = JSON.stringify(preview), targetName = descriptor.label.split('/')[0].trim();
    const demand = view => runtime.reading.demand(descriptor.selection,{mode:'view',view,
      revision:descriptor.selection.reading_revision,preview_id:page.binding.preview_id});
    const documents = await demand('documents'), process = await demand('process');
    const merge = rows => ({...preview.draft,events:preview.draft.events.map(event=>rows.find(row=>row.id===event.id)||event)});
    const adviserHtml = cheerio.load(renderToStaticMarkup(React.createElement(LawyerAdvisersView,{
      selections:preview.viewSelections.advisers,targetName,dealName:descriptor.label,
      partyNames:descriptor.label.split(' / ')})));
    assert.equal(adviserHtml('table[role]').length,0);
    assert.equal(adviserHtml('.matrix').length,1,descriptor.key);
    const legal = adviserHtml('.matrix tbody tr').filter((_i,row)=>adviserHtml(row).find('th').text()==='Legal adviser');
    if (descriptor.key==='momenta') assert.match(legal.text(),/Latham.*Cravath/);
    const documentHtml = cheerio.load(renderToStaticMarkup(React.createElement(LawyerDocumentsView,{
      draft:merge(documents.events),selections:preview.viewSelections.documents,
      readingRevision:preview.revision,targetName,detailRequired:true,detailReady:true})));
    assert(documentHtml('[data-document-family]').length>0,descriptor.key);
    assert(documentHtml('[data-document-family] button').length>0,descriptor.key);
    const events = merge(process.events).events, proposals = events.filter(event=>event.card.kind==='proposal');
    for (const mode of ['price','non-price']) {
      const html = cheerio.load(renderToStaticMarkup(React.createElement(LawyerProposalHistory,{
        events:proposals,contextEvents:events,initialMode:mode})));
      assert.equal(html('[role=tab][aria-selected=true]').length,1);
      assert.equal(html('[role=tab]').length,2);
      assert.equal(html('[data-proposal-section=price]').length,mode==='non-price'?0:1);
      assert.equal(html('[data-proposal-section=non-price]').length,mode==='price'?0:1);
    }
    const fallback=cheerio.load(renderToStaticMarkup(React.createElement(LawyerProposalHistory,{
      events:proposals,contextEvents:events,initialMode:'both'})));
    assert.equal(fallback('[data-proposal-section=price]').length,1);
    assert.equal(fallback('[data-proposal-section=non-price]').length,0);
    if (descriptor.key==='momenta') {
      const overview=processOverview(events,preview.viewSelections.process,{targetName,readingRevision:preview.revision,
        typedDataRequired:true,typedDataReady:true});
      const parent=overview.bidderStats.find(row=>row.party==='Parent');assert(parent);
      assert.deepEqual(parent.steps.map(row=>row.value.value),[50,54,52,52.5]);
      assert.equal(parent.increases.length,2);assert.equal(parent.change.delta,2.5);assert.equal(parent.change.percent,5);
    }
    assert.equal(JSON.stringify(preview),original,'Rendering must not change package data');
  }
});
