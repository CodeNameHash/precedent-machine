'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const {saveExclusive}=require('./run-metsera-output-pilot.cjs');
const root=path.resolve(__dirname,'../..'),source=path.join(root,'.extract-runs/qts-meeting-detail-development-20261019');
const destination=path.join(root,'.extract-runs/qts-meeting-detail-development-replay-20261019');
const hash=file=>crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
function files(dir){return fs.readdirSync(dir,{withFileTypes:true}).flatMap(entry=>{
  assert(!entry.isSymbolicLink());const file=path.join(dir,entry.name);return entry.isDirectory()?files(file):[file];
});}
async function replay(){
  assert(!fs.existsSync(destination),'REPLAY_ALREADY_EXISTS');
  const original=Object.fromEntries(files(source).map(file=>[path.relative(source,file),hash(file)]));
  assert.equal(original['frozen.json'],'cb88bab0dca110ccd7e6489d68f35e23b8370948f8b026814c1d1d7c405604ca');
  const dependencies=Object.fromEntries([...files(path.join(root,'lib')),...files(path.join(root,'scripts'))]
    .map(file=>[path.relative(root,file),hash(file)]));
  const result=await require('./run-qts-meeting-detail-development.cjs').plan(2);
  assert.equal(result.completed_source_unit_ids.length,2);
  for(const [name,digest]of Object.entries(original))assert.equal(hash(path.join(source,name)),digest,'ORIGINAL_CHANGED');
  for(const [name,digest]of Object.entries(dependencies))assert.equal(hash(path.join(root,name)),digest,'CODE_CHANGED');
  fs.mkdirSync(destination,{mode:0o700});
  saveExclusive(path.join(destination,'snapshot.json'),result.snapshot);
  saveExclusive(path.join(destination,'receipt.json'),{schema:'qts-meeting-detail-offline-replay/1',
    source_directory:source,original_files:original,dependencies,completed_source_unit_ids:result.completed_source_unit_ids,
    snapshot_sha256:hash(path.join(destination,'snapshot.json')),live_provider_calls:0,saved_responses_replayed:2,
    prior_failure_preserved:true,original_runtime_unchanged:true,source_scope:'Two source units, not whole Background',
    reconciliation_completed:false,acceptance:false,publication:false});
  return {destination,completed_source_units:2,live_provider_calls:0};
}
module.exports={replay};
if(require.main===module)replay().then(result=>console.log(JSON.stringify(result))).catch(error=>{console.error(error.stack);process.exitCode=1;});
