'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {verifyFreeze}=require('./run-metsera-grouping-packet.cjs');
const {replayOriginalOutput}=require('./prepare-reviewed-grouping-reading.cjs');
const {holdUnresolvedContext}=require('../../lib/server/combined-grouping-unresolved-context-hold');
const {saveExclusive}=require('./run-metsera-output-pilot.cjs');
function run(directory){
  directory=path.resolve(directory);assert(directory.startsWith(path.resolve('.extract-runs')+path.sep));
  for(const name of ['converted-output.json','conversion-receipt.json','converted-validation.json',
    'evidence-correction-selection.json','evidence-deferral-selection.json'])assert(!fs.existsSync(path.join(directory,name)));
  const verified=verifyFreeze(directory,{require_current_code:false});
  const {parsed}=replayOriginalOutput(directory,verified);
  const result=holdUnresolvedContext(parsed.output,{request:verified.request,...verified.encoding});
  for(const [name,value]of [['converted-output',result.output],['conversion-receipt',result.receipt],['converted-validation',result.validation]])
    saveExclusive(path.join(directory,name+'.json'),value);
  return {validation_id:result.validation.validation_id,withheld_edges:result.receipt.context_relationships_withheld,provider_calls:0};
}
module.exports={run};
if(require.main===module)console.log(JSON.stringify(run(process.argv[2])));
