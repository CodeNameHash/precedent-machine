'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {createHash}=require('node:crypto');
const ROOT=path.resolve(__dirname,'../..'),LOCAL=path.join(ROOT,'.extract-runs');
const sha=x=>createHash('sha256').update(x).digest('hex');
function codePath(file,root){const relative=path.relative(root,file);return relative.startsWith('lib/')||relative.startsWith('scripts/')||file.includes('/node_modules/@precedent-machine/shared-source-core/');}
function normaliseCodeStats(rows,original,root){
  const result=structuredClone(rows);
  for(const [file,row] of Object.entries(result)){
    if(row.type!=='file'||!codePath(file,root))continue;
    const expected=original[file];assert(expected?.type==='file','Unrecorded code fingerprint');
    assert.equal(row.sha256,expected.sha256,'Saved code fingerprint changed');
    row.bytes=expected.bytes;
  }
  return result;
}
async function run({config_file,preparation_file,review_file,directory,runtime,receipt_file,receipt_sha256}){
  for(const file of [config_file,preparation_file,review_file,directory,runtime,receipt_file]){
    const absolute=path.resolve(ROOT,file);assert(absolute.startsWith(LOCAL+path.sep));assert.equal(fs.realpathSync(absolute),absolute);
  }
  directory=path.resolve(ROOT,directory);runtime=path.resolve(ROOT,runtime);receipt_file=path.resolve(ROOT,receipt_file);
  const receiptBytes=fs.readFileSync(receipt_file);assert.equal(sha(receiptBytes),receipt_sha256);
  const receipt=JSON.parse(receiptBytes),loaderPath=path.join(runtime,'scripts/experiments/saved-code-loader.cjs');
  assert.equal(sha(fs.readFileSync(loaderPath)),receipt.runtime_hashes['scripts/experiments/saved-code-loader.cjs']);
  const {withSavedCode}=require(loaderPath);
  return withSavedCode({root:ROOT,runtime,receipt_file,receipt_sha256,queue_file:path.join(directory,'queue-inputs.json')},
    async({queue,load})=>{
      const wrapper=load('scripts/experiments/run-separated-reading-queue.cjs');
      const core=load('scripts/experiments/run-reviewed-grouping-reading-queue.cjs');
      const options={mode:'run',config_file,preparation_file,review_file,directory,account_budget:core.POLICY,
        max_concurrency:1,authorised_request_ids:queue.request_ids};
      const deps=wrapper.dependencies(options);
      deps.snapshot=()=>normaliseCodeStats(core.fingerprint(deps.inputPaths),queue.input_fingerprints,ROOT);
      return core.execute(options,deps);
    });
}
module.exports={run,normaliseCodeStats};
if(require.main===module){
  const [config_file,preparation_file,review_file,directory,runtime,receipt_file,receipt_sha256,...extra]=process.argv.slice(2);
  assert(receipt_sha256&&!extra.length);
  run({config_file,preparation_file,review_file,directory,runtime,receipt_file,receipt_sha256})
    .then(result=>console.log(JSON.stringify(result))).catch(error=>{console.error(error.stack);process.exitCode=1;});
}
