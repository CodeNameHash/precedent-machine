'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {createHash}=require('node:crypto');
const {prepareExistingDealGrouping}=require('./prepare-existing-deal-grouping.cjs');
const {loadLocalSourceBundle}=require('../../lib/storylines/local-source-bundle');
const {freeze,run}=require('./run-metsera-grouping-packet.cjs');
const {saveExclusive}=require('./run-metsera-output-pilot.cjs');
const read=file=>JSON.parse(fs.readFileSync(file));
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const dependencies=[__filename,require.resolve('../../lib/storylines/bounded-source-addition'),
  require.resolve('./prepare-existing-deal-grouping.cjs')];
const hashes=()=>Object.fromEntries(dependencies.map(file=>[path.relative(process.cwd(),file),sha(fs.readFileSync(file))]));
async function freezeAdded({config,packet_index,prior_grouping_file=null}){
  const {basis,plan}=await prepareExistingDealGrouping({productDirectory:config.product_directory,input:read(config.input_file),
    outlineDirectory:config.outline_directory,groupingLimits:config.grouping_limits});
  assert(basis.snapshot.bounded_source_additions?.length,'Recorded additions required');
  assert.deepEqual(basis,read(path.join(config.output_directory,'basis.json')),'Added source basis changed');
  assert.deepEqual(plan,read(path.join(config.output_directory,'plan.json')),'Added source plan changed');
  const selection=read(path.join(config.product_directory,'automated-source-correction-selection.json'));
  assert.equal(selection.snapshot_id,basis.snapshot.analysis_snapshot_id);
  const provenance={kind:'VERIFIED_RECORDED_SOURCE_ADDITION',analysis_snapshot_id:basis.snapshot.analysis_snapshot_id,
    addition_ids:basis.snapshot.bounded_source_additions.map(row=>row.addition_id),selection_sha256:sha(JSON.stringify(selection)),
    model_runs:basis.snapshot.model_runs.map(row=>row.model_run_id),provider_calls:0,fact_acceptance:false};
  const result=await freeze({packet_index,prior_grouping_file,root:process.cwd(),provider_profile:'SOL_HIGH',
    base_directory:path.resolve(config.output_directory,'packets'),activity_scope:'OCCURRENCES_AND_ONGOING_ACTIVITY',
    meeting_reference_policy:require('../../lib/storylines/meeting-reference-policy').MEETING_REFERENCE_POLICY,
    planBuilder:()=>plan,loadInputs:async()=>({...basis,provenance,
      canonical_bytes:loadLocalSourceBundle({directory:config.product_directory}).readCanonicalBytes()})});
  saveExclusive(path.join(result.directory,'source-addition-binding.json'),{provenance,dependency_hashes:hashes()});
  return result;
}
async function runAdded(directory){
  directory=path.resolve(directory);assert(directory.startsWith(path.resolve('.extract-runs')+path.sep));
  const binding=read(path.join(directory,'source-addition-binding.json'));
  assert.deepEqual(binding.dependency_hashes,hashes());
  assert.deepEqual(binding.provenance,read(path.join(directory,'preparation.json')).selection_provenance);
  assert.equal(binding.provenance.analysis_snapshot_id,read(path.join(directory,'fact-account.json')).source_binding.analysis_snapshot_id);
  return run({directory});
}
module.exports={freezeAdded,runAdded};
if(require.main===module){const[action,file,index,prior]=process.argv.slice(2);assert(['freeze','run'].includes(action));
  (action==='freeze'?freezeAdded({config:read(file),packet_index:Number(index),prior_grouping_file:prior||null}):runAdded(file))
    .then(result=>console.log(JSON.stringify(result))).catch(error=>{console.error(error.stack);process.exitCode=1;});}
