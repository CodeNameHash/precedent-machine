'use strict';
const { skipWithoutLocalRun } = require('./helpers/local-artefacts');
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');
const cases=[{name:'KCS reviewed contact',module:'kcs-source10-reviewed-contact',prior:'kcs-four-source',compiled:'kcs-source10-reviewed-contact-compiled-20261019',events:181,activities:7,records:513,passages:99,query:'Ottensmeyer and Upchurch'},
 {name:'Inphi reviewed recurring activities',module:'inphi-two-aggregate',prior:'inphi-oct7-contacts',compiled:'inphi-two-aggregate-compiled-20261019',events:101,activities:2,records:325,passages:76,query:'regularly provided'}];
for(const c of cases)test(c.name+' has matching reading/search and preserves prior registration',{skip:!fs.existsSync(`lib/server/registered-${c.module}-reading.js`)},async(t)=>{
 if (skipWithoutLocalRun(t, `.extract-runs/${c.compiled}`)) return;
 const {registration,artifact}=require(`../lib/server/registered-${c.module}-reading`),old=require(`../lib/server/registered-${c.prior}-reading`).registration,api=require('../lib/server/registered-combined-reading-runtime'),runtime=api.createRegisteredCombinedReadingRuntime(),selection=api.selectionOf(registration);
 assert.deepEqual(api.registeredReadingForRevision(old.reading_revision),old);assert.deepEqual(api.registeredReadingForRevision(registration.reading_revision),registration);
 const page=await runtime.readPage(selection),prior=await runtime.readPage(api.selectionOf(old));assert.equal(page.preview.draft.events.length,c.events);assert.equal(page.preview.viewSelections.standalone_activities.length,c.activities);
 const normalise=v=>typeof v==='string'&&v.startsWith('combined-event-claim:')?'CLAIM_ID':Array.isArray(v)?v.map(normalise):v&&typeof v==='object'?Object.fromEntries(Object.entries(v).map(([k,x])=>[k,normalise(x)])):v;
 if(c.module==='inphi-two-aggregate')assert.deepEqual(normalise(page.preview.draft.events),normalise(prior.preview.draft.events));
 else {const added=page.preview.draft.events.find(e=>e.id==='occurrence:f5383039840bd722dc0ec6a11ba62d80ac52aac4884c2ec564754dcd5b7d733c');assert(added);assert(JSON.stringify(added.card).includes('Party A discussions'));assert(!JSON.stringify(added.card).includes('The next day'));const detail=await runtime.demand(selection,{mode:'events',revision:registration.reading_revision,preview_id:registration.preview_id,event_id:added.id});assert(JSON.stringify(detail).includes('The next day, Messrs. Ottensmeyer'));}
 const compiled=JSON.parse(fs.readFileSync(artifact.compiled.path));assert.equal(compiled.sources.length,c.passages);
 if(c.module==='kcs-source10-reviewed-contact')assert.equal(compiled.preview.draft.events.find(e=>e.id==='occurrence:f5383039840bd722dc0ec6a11ba62d80ac52aac4884c2ec564754dcd5b7d733c').detail.discussion.filter(row=>row.text.startsWith('The next day, Messrs. Ottensmeyer')).length,1);
 for(const term of ['reviewed_contact_presentation','prior_presentation_derivations','original_model_run','correction_selection_storage_sha256'])assert(!JSON.stringify(compiled.preview).includes(term));
 for(const view of ['process','documents','advisers'])await runtime.demand(selection,{mode:'view',revision:registration.reading_revision,preview_id:registration.preview_id,view});
 const search=require('../lib/server/registered-combined-reading-search').createRegisteredCombinedReadingSearchRuntime(),metadata=await search.metadata(selection);assert.equal(metadata.recordCount,c.records);assert.equal(metadata.passageCount,c.passages);
 const results=await search.search(selection,{index:metadata.indexId,q:c.query,mode:'passages'});assert(JSON.stringify(results).includes(c.query));
});
