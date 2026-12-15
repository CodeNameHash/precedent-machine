'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {prepare}=require('./prepare-existing-deal-reading.cjs');
const {recordedGeneration,assemblePrepared}=require('./run-reviewed-grouping-reading.cjs');
const compatibility=require('./replay-reading-empty-packet-compatibility.cjs');
const {saveExclusive}=require('./run-metsera-output-pilot.cjs');
const ROOT=path.resolve(__dirname,'../..');
const APPROVAL='One bounded reading-generation call under the approved existing-deal reuse item in docs/core/PLAN.md. No retries, new deals, remote writes or fact acceptance.';
async function assemble(config){
  const grouping=JSON.parse(fs.readFileSync(path.resolve(ROOT,config.grouping_config)));
  const prepared=await prepare({config:grouping,preparation_file:config.preparation_file});
  assert(Array.isArray(config.batch_directories)&&new Set(config.batch_directories.map(x=>path.resolve(ROOT,x))).size===config.batch_directories.length);
  const generations=config.batch_directories.map(relative=>{
    const directory=path.resolve(ROOT,relative);
    assert(directory.startsWith(path.join(ROOT,'.extract-runs')+path.sep));assert.equal(fs.realpathSync(directory),directory);
    const frozen=JSON.parse(fs.readFileSync(path.join(directory,'frozen.json')));assert.equal(frozen.approval,APPROVAL);
    if(fs.existsSync(path.join(directory,'generation.owned-consideration-reference-recovery.json')))
      return require('./recover-reading-owned-consideration-reference.cjs').recoveredGeneration(directory,prepared);
    if(['generation.summary-limit-recovery.json','generation.title-word-recovery.json','generation.title-set-recovery.json','generation.text-set-recovery.json']
      .some(name=>fs.existsSync(path.join(directory,name)))){
      return require('./assemble-existing-deal-reading-with-summary-recovery.cjs').recoveredGeneration(directory,prepared);
    }
    if(frozen.selection.existing_deal_inputs.execution_hashes[compatibility.FILE]===compatibility.BEFORE){
      const {generation,receipt}=compatibility.replay({directory,prepared});
      return {...generation,recorded_run:{...generation.recorded_run,execution_compatibility:receipt}};
    }
    return recordedGeneration(directory,prepared);
  });
  const result=assemblePrepared({prepared,generations}),output=path.resolve(ROOT,config.output_directory);
  assert(output.startsWith(path.join(ROOT,'.extract-runs')+path.sep)&&!fs.existsSync(output));
  assert.equal(fs.realpathSync(path.dirname(output)),path.dirname(output));fs.mkdirSync(output,{mode:0o700});
  for(const [name,value]of Object.entries({reading:result.reading,basis:result.basis,coverage:result.coverage,'source-units':result.source_units}))saveExclusive(path.join(output,name+'.json'),value);
  return {output_directory:config.output_directory,events:result.reading.draft.events.length,provider_calls:0,human_review:'NOT_REVIEWED',fact_acceptance:false};
}
module.exports={assemble};
if(require.main===module)assemble(JSON.parse(fs.readFileSync(process.argv[2]))).then(result=>console.log(JSON.stringify(result))).catch(error=>{console.error(error.stack);process.exitCode=1;});
