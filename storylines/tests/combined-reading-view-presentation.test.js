'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {fixture}=require('./helpers/combined-event-detail-fixture');
const {createCombinedLawyerReadingDraft}=require('../lib/server/combined-lawyer-reading-draft');
const {deriveCombinedReadingViews}=require('../lib/server/combined-reading-views');
function input(){const original=fixture({nda:true}),prior={...createCombinedLawyerReadingDraft(original),layout:original.layout};prior.presentation_hints={events:[],draft_revision:prior.revision};const result=deriveCombinedReadingViews({basis:original});return {prior,derived:result.reading,basis:{...original,layout:result.layout}};}
test('view presentation rebind preserves exact cards and supplies the checked embedded layout',()=>{
 const {preserveReadingViewPresentation:apply}=require('../lib/server/combined-reading-view-presentation');const x=input(),before=structuredClone(x),r=apply(x);
 assert.deepEqual(r.draft,x.prior.draft);assert.deepEqual(r.layout,x.basis.layout);assert.deepEqual(r.viewSelections,x.derived.viewSelections);
 assert.equal(r.presentation_hints.draft_revision,r.revision);assert.deepEqual(x,before);
});
test('stale embedded layout, forged view selections and changed cards refuse',()=>{
 const {preserveReadingViewPresentation:apply}=require('../lib/server/combined-reading-view-presentation');
 for(const mutate of [x=>{x.derived.layout=x.prior.layout;},x=>{x.derived.viewSelections.documents=[];},x=>{x.derived.draft.events[0].card.title='Changed';},x=>{x.derived.layout_id='stale';},x=>{x.prior.presentation_hints.draft_revision='stale';}]){const x=input();mutate(x);assert.throws(()=>apply(x));}
});
