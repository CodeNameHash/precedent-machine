'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {measure}=require('../scripts/experiments/measure-reading-presentation.cjs');
test('presentation count includes added board subjects without changing saved cards',()=>{
 const preview={revision:'review',draft:{events:[{id:'meeting',card:{kind:'board',title:'Board meeting',
  subject:null,attendees:[],determinations:[{text:'Reject the proposal.'}],assessment:null}}]}};
 const before=structuredClone(preview),base=measure(preview);
 const enhanced=measure({...preview,presentation:{events:{meeting:{board_subjects:[{text:'Party One offer',source_units:[1]}]}}}});
 assert.deepEqual(preview,before);assert.equal(base.event_count,1);
 assert.equal(enhanced.stored_card_words,base.stored_card_words);
 assert.equal(enhanced.rendered_text_words-base.rendered_text_words,'Discussion points Party One offer'.split(' ').length);
});
