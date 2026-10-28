'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {assemble}=require('../scripts/experiments/assemble-selected-ownership-reading.cjs');
const root=path.resolve(__dirname,'../.extract-runs'),configFile=path.join(root,'taleo-reading-assembly-config-20261019.json');
test('saved checked summaries assemble reproducibly and retain unknown cessation timing',{skip:!fs.existsSync(configFile)},t=>{
  const temp=fs.mkdtempSync(path.join(root,'assembly-test-'));t.after(()=>fs.rmSync(temp,{recursive:true,force:true}));
  const config=JSON.parse(fs.readFileSync(configFile)),destination=path.join(temp,'reading');
  const result=assemble({...config,destination});
  const prior=JSON.parse(fs.readFileSync(path.join(config.destination,'reading.json'))),next=JSON.parse(fs.readFileSync(path.join(destination,'reading.json')));
  const basis=JSON.parse(fs.readFileSync(path.join(destination,'basis.json')));
  const origins=require('../lib/server/selected-source-origins').selectedSourceOrigins({
    snapshot:basis.source_origin_snapshot,fact_account:basis.fact_account});
  assert.equal(result.events,60);assert.equal(result.held_events,1);
  assert.deepEqual(next,{...prior,source_origin_id:origins.origin_id});
  assert.equal(next.revision,prior.revision);
  const cessation=next.draft.events.find(row=>row.id==='occurrence:810c436c29b7ccc59d08a8fb866be59545af66ce454944594b80d79aad1da499');
  assert(cessation);assert.doesNotMatch(cessation.date.label,/February 15/);
  assert.throws(()=>assemble({...config,destination}));
});
