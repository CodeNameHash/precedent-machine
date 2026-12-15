'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {isDeepStrictEqual:equal}=require('node:util');
const {execute,fingerprint,POLICY}=require('./run-reviewed-grouping-reading-queue.cjs');
const ROOT=path.resolve(__dirname,'../..'),LOCAL=path.join(ROOT,'.extract-runs');
function local(value){const p=path.resolve(ROOT,value);assert(p.startsWith(LOCAL+path.sep));assert.equal(fs.realpathSync(p),p);return p;}
function dependencies({config_file,review_file,preparation_file,directory}){
  const configPath=local(config_file),reviewPath=local(review_file),preparationPath=local(preparation_file);
  const config=JSON.parse(fs.readFileSync(configPath));
  const preparer=require('./prepare-separated-deal-reading.cjs');
  const direct=require('./run-reviewed-grouping-reading.cjs');
  const generation=require('./run-combined-reading-generation.cjs');
  const {saveExclusive}=require('./run-metsera-output-pilot.cjs');
  const code=new Set([__filename]),visited=new Set();
  function visit(mod){if(!mod||visited.has(mod.filename))return;visited.add(mod.filename);code.add(mod.filename);for(const child of mod.children)visit(child);}
  for(const name of ['./prepare-separated-deal-reading.cjs','./run-separated-deal-reading.cjs',
    './run-reviewed-grouping-reading.cjs','./run-combined-reading-generation.cjs','./run-reviewed-grouping-reading-queue.cjs']){
    require(name);visit(require.cache[require.resolve(name)]);
  }
  const inputPaths=[configPath,reviewPath,preparationPath,...['product_directory','input_file','outline_directory','output_directory']
    .map(key=>{assert(typeof config[key]==='string');return local(config[key]);}),...code];
  const output=path.resolve(ROOT,directory);
  assert(output.startsWith(LOCAL+path.sep));assert.equal(fs.realpathSync(path.dirname(output)),path.dirname(output));
  assert(!inputPaths.some(input=>output===input||output.startsWith(input+path.sep)),'Output overlaps input');
  const loadedCode=fingerprint([...code]);
  return {prepare:options=>preparer.prepare({...options,config,review_file}),inputPaths,
    approval:'One bounded reading-generation call under the approved existing-deal reuse item in docs/core/PLAN.md. No retries, new deals, remote writes or fact acceptance.',
    freezeRequest:generation.freezeRequest,verifyBatch:direct.verifyBatch,run:generation.run,saveExclusive,
    snapshot:()=>{assert(equal(fingerprint([...code]),loadedCode),'Loaded code changed');return fingerprint(inputPaths);}};
}
async function run(options){
  assert(options.max_concurrency===undefined||options.max_concurrency===1,'This queue is sequential');
  return execute({...options,account_budget:POLICY,max_concurrency:1},dependencies(options));
}
module.exports={run,dependencies};
if(require.main===module){
  const [mode,config_file,preparation_file,review_file,directory,...extra]=process.argv.slice(2);
  assert(['freeze','run'].includes(mode)&&config_file&&preparation_file&&review_file&&directory&&!extra.length);
  const options={mode,config_file,preparation_file,review_file,directory};
  if(mode==='run'){
    const input=JSON.parse(fs.readFileSync(path.join(local(directory),'queue-inputs.json')));
    assert.equal(input.reviewed_grouping_binding.schema,'reviewed-separated-grouping-reading-basis/1');
    options.authorised_request_ids=input.request_ids;
  }
  run(options).then(result=>console.log(JSON.stringify(result))).catch(error=>{console.error(error.stack);process.exitCode=1;});
}
