'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');
const React=require('react'),{renderToStaticMarkup}=require('react-dom/server'),cheerio=require('cheerio');
const {LawyerEventDetails,adaptCombinedEventDetail}=require('../components/storylines/LawyerEventDetails');
test('four actual Board valuations retain adviser/value identity, Forecasts, report date and both source witnesses',()=>{
  const read=name=>JSON.parse(fs.readFileSync(require('node:path').join(__dirname,
    '../.extract-runs/compiled-private-readers-20261018/'+name+'.json')));
  const next=read('metsera-board-valuations'),previous=read('metsera-board-premiums');
  const reading=next.preview,before=JSON.stringify(next);
  assert.equal(reading.revision,'46663538a72a49ab6cea28d4b8754ea9b3a99fd380616b79a25673bccd5d5845');
  assert.equal(previous.preview.revision,'54e55a3cf8f3c1e9cfd42dbb9e1fc07e3104ac89957399783f5539aa52aea653');
  const cases=[['occurrence:fa1a90a3d9bd34e6c95b034002173ba31c09249fff15ac4d4318ee430a31c680',66,['51.64','51.73']],
    ['occurrence:70e26ca1d563575c733a220c628d6d1411a8648cb4756e7f81f4fe5e0b318c37',81,['59.46','59.62']]];
  let count=0;
  for(const [id,identityIndex,amounts]of cases){
    const event=reading.draft.events.find(event=>event.id===id),detail=next.event_details.find(row=>row.event.event_id===id);
    const render=d=>cheerio.load(renderToStaticMarkup(React.createElement(LawyerEventDetails,{event,events:reading.draft.events,
      preparedDetail:d,styles:{},inlineSource:indices=>React.createElement('cite',{'data-source':indices.join(',')}),onJump(){}})));
    const $=render(detail),section=$('[data-detail-section="reported-valuations"]');
    assert.equal(section.find('h3').text(),'Reported valuations');assert.equal(section.find('h4').length,2);
    const rows=detail.proposal.calculations.filter(row=>row.display_association?.purpose==='REPORTED_VALUATION_PROPOSAL_DISPLAY_ONLY');
    assert.deepEqual(rows.map(row=>row.result.amount),amounts);
    assert.deepEqual(adaptCombinedEventDetail(detail,id).proposal.calculations,detail.proposal.calculations);
    for(const [index,row]of rows.entries()){
      const block=section.children('div').eq(index);
      assert.equal(block.find('h4').text(),row.subject);
      assert(block.text().includes(index===0?'Goldman Sachs':'Guggenheim Securities'));
      assert(block.text().includes('$'+amounts[index]+' per share'));
      assert(block.text().includes('based on the Forecasts'));
      assert(block.text().includes('2025-09-21'));
      const sources=block.find('cite').attr('data-source').split(',').map(Number);
      assert(sources.includes(identityIndex));assert(sources.includes(84));count++;
    }
    section.remove();assert.equal($.html(),render(previous.event_details.find(row=>row.event.event_id===id)).html());
  }
  assert.equal(count,4);assert.equal(JSON.stringify(next),before);
});
