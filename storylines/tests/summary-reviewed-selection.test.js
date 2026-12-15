'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),{createHash}=require('node:crypto');
const {checkedSelection}=require('../scripts/experiments/assemble-qts-account-concision.cjs');
function fixture(){const original={schema:'test',request_id:'request',scope_id:'scope',events:[{event_id:'one',outcome:'EDIT',title:{text:'Original model words'}},{event_id:'two',outcome:'KEEP'}]};
 const selected={...structuredClone(original),events:[{event_id:'one',outcome:'KEEP'},original.events[1]]};
 const review={schema:'qts-summary-source-review/1',request_id:'request',scope_id:'scope',fact_acceptance:false,human_review_state:'NOT_REVIEWED',
  selected_output_sha256:createHash('sha256').update(JSON.stringify(selected)).digest('hex'),
  reviewed_events:[{event_id:'one',state:'EDIT_DECLINED_KEEP_ORIGINAL'},{event_id:'two',state:'SOURCE_CHECKED_PRESENTATION_ONLY'}],issues:[{event_id:'one',reason:'Meaning changed.'}]};return {original,selected,review};}
test('review selection only retains native edits or explicitly declines them to KEEP',()=>{const f=fixture(),before=structuredClone(f);assert.deepEqual(checkedSelection(f.original,f.selected,f.review),f.selected);assert.deepEqual(f,before);});
test('review selection rejects invented prose, hidden omission, unreviewed change and acceptance relabelling',()=>{
 for(const change of [f=>f.selected.events[0]={event_id:'one',outcome:'EDIT',title:{text:'Authored replacement'}},f=>f.selected.events.pop(),
  f=>f.review.issues=[],f=>f.review.reviewed_events[0].state='SOURCE_CHECKED_PRESENTATION_ONLY',f=>f.review.fact_acceptance=true,
  f=>f.selected.request_id='other']){const f=fixture();change(f);f.review.selected_output_sha256=createHash('sha256').update(JSON.stringify(f.selected)).digest('hex');assert.throws(()=>checkedSelection(f.original,f.selected,f.review));}
});
