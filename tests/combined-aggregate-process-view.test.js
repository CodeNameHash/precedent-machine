'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {fixture,id}=require('./helpers/combined-event-detail-fixture');
const {deriveCombinedReadingViews}=require('../lib/server/combined-reading-views');
test('named aggregate participants survive final Process view validation without inferred names or counts',()=>{
 const basis=fixture({aggregate:['Mr. Ottensmeyer','Party 1','Mr. Creel']}),before=structuredClone(basis);
 const result=deriveCombinedReadingViews({basis});
 for(const name of ['Party 1']){
  const lane=result.layout.views.process.find(row=>row.party_label===name);
  assert(lane,name);assert(lane.event_ids.includes(id('occurrence',1)));
 }
 assert(!result.layout.views.process.some(row=>row.party_label==='CPRL'));
 assert.equal(result.reading.viewSelections.process.length,1);
 assert(!result.layout.views.process.some(row=>row.party_label==='Mr. Creel'));
 assert.deepEqual(basis,before);
 assert.equal(basis.fact_account.records[0].record.value.reported_count,null);
 assert.equal(basis.fact_account.records[0].record.value.period,'Thereafter');
});
