'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const React=require('react'),{renderToStaticMarkup}=require('react-dom/server');
const {buildClosingPreview}=require('../scripts/experiments/register-closing-reading-preview.cjs');
const {createBoundSharedEventDetails}=require('../lib/server/lawyer-reading-prepared-detail');
const {runLawyerReadingDemand}=require('../lib/server/lawyer-reading-demand');
const {inspectSharedPreview}=require('../lib/server/lawyer-reading-preview');
const {LawyerEventDetails}=require('../components/storylines/LawyerEventDetails');
const {FIRST_BOARD,FINAL_BOARD}=require('../scripts/experiments/run-combined-reading-closing-batch.cjs');
const available=fs.existsSync(path.resolve(__dirname,'../.extract-runs/combined-reading-closing-actions-20260914-verified-context/generation.result.json'));
let pending;
const fixture=()=>pending||=(buildClosingPreview());
function loaded(preview) {
  return {sourceMode:'shared',draft:preview.draft,revision:preview.revision,previewId:preview.preview_id,
    sourceUnits:preview.sourceUnits,viewSelections:preview.viewSelections,previewStatus:preview.preview_status,
    factAccountId:preview.fact_account_id,sourceAccountId:preview.source_account_id,eventAccountId:preview.event_account_id,
    sourceIndexId:preview.source_index_id,layoutId:preview.layout_id};
}
test('recorded closing sequence preserves all seven events and every generated claim without authored replacements',{skip:!available},async()=>{
  const {preview,basis,generations}=await fixture();
  assert.deepEqual(inspectSharedPreview(preview),[]);
  assert.equal(preview.draft.events.length,7);assert.equal(preview.sourceUnits.length,95);
  assert.equal(basis.event_account.events.length,117);assert.equal(preview.preview_status.held_event_count,0);
  for(const {output} of generations)for(const proposed of output.proposed_claims) {
    const event=preview.draft.events.find(row=>row.id===proposed.event_id);
    const displayed=Object.values(event.detail).flat().map(row=>row.text);
    for(const claim of [proposed.title,...proposed.summary,...Object.values(proposed.detail).flat()])assert(displayed.includes(claim.text));
    for(const limitation of proposed.limitations)assert(event.reading_limitations.includes(limitation));
  }
  const events=preview.draft.events,first=events.find(row=>row.id===FIRST_BOARD),final=events.find(row=>row.id===FINAL_BOARD);
  assert.equal(first.card.kind,'board');assert.equal(final.card.kind,'board');
  assert.equal(events.indexOf(final)-events.indexOf(first),2);
  assert.match(JSON.stringify(events[events.indexOf(first)+1].card),/47\.50/);
  assert.equal(final.card.attendees.length,4);
  assert.match(JSON.stringify(final.detail.decisions),/recommend stockholder adoption and merger approval/);
  assert.equal(events.at(-3).date.precision,'RELATIVE');assert.equal(events.at(-2).date.precision,'RELATIVE');
  assert.equal(events.at(-1).date.start,'2025-09-22');
  assert.equal(events.at(-3).date.start,null);assert.equal(events.at(-2).date.start,null);
});
test('event limitations survive exact basis rebuilding, demand transport and rendered panels as non-factual text',{skip:!available},async()=>{
  const {preview,basis,reading}=await fixture(),value=loaded(preview);
  const prepared=createBoundSharedEventDetails({preview:value,basis});
  let warningCount=0;
  for(const event of preview.draft.events) {
    const reply=await runLawyerReadingDemand({mode:'events',revision:preview.revision,preview_id:preview.preview_id,event_id:event.id},
      {loadPreview:async()=>value,loadPreparedDetail:async()=>prepared});
    const delivered=reply.events[0];
    assert.deepEqual(delivered.reading_limitations,event.reading_limitations);
    assert.deepEqual(delivered.reading_limitations,reading.generated_limitations.find(row=>row.event_id===event.id).limitations);
    const html=renderToStaticMarkup(React.createElement(LawyerEventDetails,{event:delivered,events:preview.draft.events,
      preparedDetail:delivered.preparedDetail,styles:{},inlineSource:()=>null,onJump(){}}));
    const $=require('cheerio').load(html),warnings=$('[data-detail-section="reading-limitations"]');
    assert.deepEqual(warnings.find('li').map((_index,node)=>$(node).text()).get(),event.reading_limitations);
    assert.equal(warnings.find('[id^="lawyer-record-"]').length,0);
    warningCount+=event.reading_limitations.length;
  }
  assert.equal(warningCount,42);
  const changed=structuredClone(basis);changed.layout.events[0].reading_limitations=[];
  assert.throws(()=>createBoundSharedEventDetails({preview:value,basis:changed}),/LAYOUT_ID_INVALID/);
});
