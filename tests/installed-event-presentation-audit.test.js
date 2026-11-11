'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const React=require('react'),{renderToStaticMarkup:render}=require('react-dom/server'),cheerio=require('cheerio');
require.extensions['.css']=module=>{module.exports=new Proxy({},{get:(_target,key)=>key});};
const styles=new Proxy({},{get:(_target,key)=>key});
const {loadCompletedPackageDescriptors,createCompletedReadingRuntimes}=require('../lib/server/completed-reading-packages');
const {LawyerEventBody}=require('../components/storylines/LawyerEventBody');
const {LawyerEventDetails}=require('../components/storylines/LawyerEventDetails');
const {adviserMatrix}=require('../components/storylines/LawyerAdvisersView');
const {documentFamilies}=require('../components/storylines/LawyerDocumentsView');
const normal=text=>String(text).toLowerCase().replace(/[.,:;!?]/g,'').replace(/\s+/g,' ').trim();
test('all installed cards avoid empty detail shells, repeated labels and unnamed firm rows without changing records',async t=>{
  for(const descriptor of loadCompletedPackageDescriptors()){
    const runtime=await createCompletedReadingRuntimes({descriptor}),page=await runtime.reading.readPage(descriptor.selection),events=[];
    for(let i=0;i<page.preview.draft.events.length;i+=4){
      const event_id=page.preview.draft.events.slice(i,i+4).map(event=>event.id);
      events.push(...(await runtime.reading.demand(descriptor.selection,{mode:'events',event_id,
        revision:descriptor.selection.reading_revision,preview_id:page.binding.preview_id})).events);
    }
    const original=JSON.stringify(events);
    for(const event of events){
      const $=cheerio.load(render(React.createElement(LawyerEventBody,{card:event.card,presentation:event.presentation,styles,eventId:event.id})));
      $('.ordinaryEventPoints p').each((_i,node)=>assert.notEqual(normal($(node).text()),normal(event.card.title),event.id));
      if(event.card.kind==='proposal'){
        const labels=$('dt').map((_i,node)=>$(node).text()).get();
        assert.equal(new Set(labels).size,labels.length,event.id);
      }
      if(event.card.kind==='board'){
        const content=event.card.subject||event.card.determinations.length||event.card.assessment||event.presentation?.board_subjects?.length;
        if(content)assert($('details .unifiedBody').text().trim(),event.id);
        else assert.equal($('details').length,0,`${event.id}: no empty expander`);
      }
      const detail=cheerio.load(render(React.createElement(LawyerEventDetails,{event,events,preparedDetail:event.preparedDetail,styles,
        inlineSource:indices=>React.createElement('button',{'data-source-indices':indices.join(',')},'Source'),onJump(){}})));
      detail('[data-detail-section]').each((_i,node)=>{
        const copy=detail(node).clone();copy.children('h3,summary').remove();copy.find('button[data-source-indices]').remove();
        assert(copy.text().trim(),`${descriptor.key} ${event.id} ${detail(node).attr('data-detail-section')}`);
      });
      if(['occurrence:0fccef24dd06a4dbe28e0adb9c48e444791f127dee29625fec5f3a7a009f4378',
        'occurrence:3398210bee20da958879cdae29e3ecda15a5a6b958c7dfebd527f41f3078f689',
        'occurrence:0cd1a74bb53955118cc33aa6a0730ac486f633b6fc33a9af6f9a6f8641f653b3'].includes(event.id)){
        assert.equal(detail('[data-detail-section=prepared-document-history]').length,0);
        assert(detail('[data-source-indices]').length>0,'Source access survives duplicate suppression');
      }
    }
    assert.equal(JSON.stringify(events),original);
    const target=descriptor.label.split('/')[0].trim();
    for(const family of documentFamilies(events,page.preview.viewSelections.documents,page.preview.revision,target))assert.equal(family.name,family.name.trim());
    for(const row of adviserMatrix(page.preview.viewSelections.advisers,target).rows){
      assert(row.type.length<100,'A participation narrative must not become an adviser type');
      for(const names of row.values.values())for(const name of names)assert(!/[’']s? (?:legal|financial) advis(?:er|or)s?$/i.test(name));
    }
    t.diagnostic(`${descriptor.key}: ${events.length} cards checked`);
  }
});
