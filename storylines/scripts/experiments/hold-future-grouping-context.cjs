'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {verifyFreeze}=require('./run-metsera-grouping-packet.cjs');
const {replayOriginalOutput}=require('./prepare-reviewed-grouping-reading.cjs');
const {holdFutureContext,SCHEMA}=require('../../lib/server/combined-grouping-future-context-hold');
const {saveExclusive}=require('./run-metsera-output-pilot.cjs');
const names=['converted-output.json','conversion-receipt.json','converted-validation.json'];
function result(directory,verified){
  const {parsed}=replayOriginalOutput(directory,verified);
  return holdFutureContext(parsed.output,{request:verified.request,...verified.encoding});
}
function replay(directory,verified=verifyFreeze(directory,{require_current_code:false})){
  const r=result(directory,verified),read=name=>JSON.parse(fs.readFileSync(path.join(directory,name)));
  assert.equal(read(names[1]).schema,SCHEMA);
  for(const [name,value]of [[names[0],r.output],[names[1],r.receipt],[names[2],r.validation]])assert.deepEqual(read(name),value);
  return r;
}
function run(directory){
  directory=path.resolve(directory);assert(directory.startsWith(path.resolve('.extract-runs')+path.sep));
  for(const name of [...names,'evidence-correction-selection.json','evidence-deferral-selection.json','contact-owner-correction-selection.json'])
    assert(!fs.existsSync(path.join(directory,name)),'Existing selection must remain unchanged');
  const r=result(directory,verifyFreeze(directory,{require_current_code:false}));
  for(const [name,value]of [[names[0],r.output],[names[1],r.receipt],[names[2],r.validation]])saveExclusive(path.join(directory,name),value);
  replay(directory);
  return {validation_id:r.validation.validation_id,withheld_edges:r.receipt.context_relationships_withheld,provider_calls:0};
}
module.exports={run,replay};
if(require.main===module)console.log(JSON.stringify(run(process.argv[2])));
