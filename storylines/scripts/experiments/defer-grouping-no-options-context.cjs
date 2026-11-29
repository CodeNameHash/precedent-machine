'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),{createHash}=require('node:crypto');
const {verify}=require('./run-grouping-evidence-correction.cjs');
const {saveExclusive}=require('./run-metsera-output-pilot.cjs');
const {deferNoOptionsContext,verifyNoOptionsReview}=require('../../lib/server/combined-grouping-no-options-hold');
const ROOT=path.resolve(__dirname,'../..'),LOCAL=path.join(ROOT,'.extract-runs');
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
const read=(directory,name)=>JSON.parse(fs.readFileSync(path.join(directory,name)));
const names=['frozen.json','request.json','model-request.json','no-options-result.json','no-options-review.json'];
function replay(directory){
  directory=path.resolve(ROOT,directory);assert(directory.startsWith(LOCAL+path.sep));
  for(const name of ['reservation.json','invocation.json','transport.json','parsed.json','result.json','failure.json'])
    assert(!fs.existsSync(path.join(directory,name)),'NO_OPTIONS_HOLD_PROVIDER_CALL_REFUSED');
  const checked=verify(directory);
  const result=deferNoOptionsContext({request:checked.request,output:checked.decoded,correction_request:checked.correction_request});
  return {checked,result};
}
function files(directory){return Object.fromEntries(names.map(name=>{
  const file=path.join(directory,name);assert.equal(fs.realpathSync(file),file,'NO_OPTIONS_HOLD_SYMBOLIC_FILE');
  return [path.relative(ROOT,file),hash(fs.readFileSync(file))];
}));}
function prepare(directory){directory=path.resolve(ROOT,directory);const {result}=replay(directory);
  saveExclusive(path.join(directory,'no-options-result.json'),result);return result;}
function select({directory,reviewFile}){
  directory=path.resolve(ROOT,directory);const {checked,result}=replay(directory);
  assert.deepEqual(result,read(directory,'no-options-result.json'));
  const review=JSON.parse(fs.readFileSync(reviewFile));verifyNoOptionsReview(result,review);
  for(const name of ['no-options-context-hold-selection.json','evidence-correction-selection.json','evidence-deferral-selection.json',
    'converted-output.json','source-review.json','reviewed-preparation.json'])assert(!fs.existsSync(path.join(checked.packet_directory,name)),'NO_OPTIONS_HOLD_ALREADY_SELECTED');
  saveExclusive(path.join(directory,'no-options-review.json'),review);
  saveExclusive(path.join(checked.packet_directory,'no-options-context-hold-selection.json'),{
    schema:'grouping-no-options-context-hold-selection/1',directory:path.relative(ROOT,directory),hold_id:result.receipt.hold_id,
    files:files(directory),provider_calls:0,human_review:'NOT_REVIEWED',fact_acceptance:false});
  return {hold_id:result.receipt.hold_id,provider_calls:0};
}
function replaySelected(packet,verified){
  packet=path.resolve(ROOT,packet);const selected=read(packet,'no-options-context-hold-selection.json');
  assert.equal(selected.schema,'grouping-no-options-context-hold-selection/1');assert.equal(selected.provider_calls,0);
  assert.equal(selected.human_review,'NOT_REVIEWED');assert.equal(selected.fact_acceptance,false);
  const directory=path.resolve(ROOT,selected.directory);const {checked,result}=replay(directory);
  assert.equal(checked.packet_directory,packet);if(verified)assert.deepEqual(checked.request,verified.request);
  assert.deepEqual(files(directory),selected.files);assert.deepEqual(result,read(directory,'no-options-result.json'));
  assert.equal(result.receipt.hold_id,selected.hold_id);verifyNoOptionsReview(result,read(directory,'no-options-review.json'));
  return result;
}
function selectedFiles(packet){const file=path.join(packet,'no-options-context-hold-selection.json');if(!fs.existsSync(file))return [];
  replaySelected(packet);return [file,...Object.keys(read(packet,'no-options-context-hold-selection.json').files).map(name=>path.resolve(ROOT,name))];}
module.exports={replay,prepare,select,replaySelected,selectedFiles};
if(require.main===module){const[action,directory,reviewFile,...extra]=process.argv.slice(2);assert(!extra.length&&['prepare','select'].includes(action));
  console.log(JSON.stringify(action==='prepare'?prepare(directory):select({directory,reviewFile})));}
