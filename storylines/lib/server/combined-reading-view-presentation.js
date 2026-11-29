'use strict';
const assert=require('node:assert/strict');
const {createCombinedLawyerReadingDraft}=require('./combined-lawyer-reading-draft');
function preserveReadingViewPresentation({basis,prior,derived}){
 const rebuilt=createCombinedLawyerReadingDraft(basis);
 for(const key of ['revision','draft','viewSelections','source_account_id','fact_account_id','event_account_id','source_index_id','layout_id'])
  assert.deepEqual(derived[key],rebuilt[key],'VIEW_PRESENTATION_DERIVATION_CHANGED');
 if(Object.hasOwn(derived,'layout'))assert.deepEqual(derived.layout,basis.layout,'VIEW_PRESENTATION_STALE_LAYOUT');
 assert.deepEqual(prior.draft,rebuilt.draft,'VIEW_PRESENTATION_CARDS_CHANGED');
 for(const key of ['source_account_id','fact_account_id','event_account_id','source_index_id'])assert.equal(prior[key],rebuilt[key],'VIEW_PRESENTATION_SOURCE_CHANGED');
 const reading={...structuredClone(prior),...rebuilt,layout:structuredClone(basis.layout)};
 if(prior.presentation_hints){
  assert.equal(prior.presentation_hints.draft_revision,prior.revision,'VIEW_PRESENTATION_STALE_HINTS');
  reading.presentation_hints={...structuredClone(prior.presentation_hints),draft_revision:rebuilt.revision};
 }
 assert.equal(reading.layout.layout_id,reading.layout_id,'VIEW_PRESENTATION_STALE_LAYOUT');
 return reading;
}
module.exports={preserveReadingViewPresentation};
