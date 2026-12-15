'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const root=path.resolve(__dirname,'../..');
const read=file=>JSON.parse(fs.readFileSync(file));
const hash=file=>crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const save=(file,value)=>fs.writeFileSync(file,JSON.stringify(value,null,2),{flag:'wx',mode:0o600});
function files(dir){return fs.readdirSync(dir,{withFileTypes:true}).flatMap(entry=>{assert(!entry.isSymbolicLink());const file=path.join(dir,entry.name);return entry.isDirectory()?files(file):[file];});}
function prepare(preparationFile,destination,binary){
  preparationFile=path.resolve(preparationFile);destination=path.resolve(destination);
  assert(!fs.existsSync(destination));
  const preparation=read(preparationFile),receiptFile=path.join(path.dirname(preparationFile),'receipt.json'),receipt=read(receiptFile);
  assert.equal(hash(preparationFile),receipt.preparation_sha256);
  assert.equal(preparation.provider_calls,0);assert.equal(preparation.fact_acceptance,false);
  assert(preparation.source_audit_handoff);assert(preparation.batches.requests.length);
  binary=fs.realpathSync(binary);
  fs.mkdirSync(destination,{mode:0o700});const runtime=path.join(destination,'runtime');fs.mkdirSync(runtime);
  for(const name of ['lib','scripts'])fs.cpSync(path.join(root,name),path.join(runtime,name),{recursive:true});
  fs.cpSync(path.dirname(require.resolve('@precedent-machine/shared-source-core')),path.join(runtime,'node_modules/@precedent-machine/shared-source-core'),{recursive:true});
  const generation=require(path.join(runtime,'scripts/experiments/run-combined-reading-generation.cjs'));
  save(path.join(destination,'preparation.json'),preparation);
  const batches=preparation.batches.requests.map((request,index)=>{
    const directory=path.join(destination,`batch-${String(index).padStart(2,'0')}`);
    generation.freezeRequest({directory,request,selection:{selected_replay_id:preparation.selected_replay_id,
      source_audit_receipt_id:preparation.source_audit_handoff.receipt_id,batch_index:index},pack_references:true,
      approval:'One sequential bounded draft reading call within the released five-deal evaluation. No retries, fact acceptance or publication. Preserve all review placeholders.'});
    return {index,directory,request_id:request.request_id,files:Object.fromEntries(files(directory).map(file=>[path.relative(directory,file),hash(file)]))};
  });
  const manifest={schema:'selected-ownership-reading-execution/1',preparation_sha256:hash(path.join(destination,'preparation.json')),
    original_preparation_file:preparationFile,original_preparation_sha256:hash(preparationFile),receipt_file:receiptFile,receipt_sha256:hash(receiptFile),
    binary,binary_sha256:hash(binary),runtime_hashes:Object.fromEntries(files(runtime).map(file=>[path.relative(runtime,file),hash(file)])),
    batches,maximum_calls_per_execution:1,retries:0,fact_acceptance:false,publication:false};
  save(path.join(destination,'frozen.json'),manifest);
  return {directory:destination,frozen_sha256:hash(path.join(destination,'frozen.json')),batches:batches.length};
}
function verify(directory,expected){
  const p=verifyRetainedInputs(directory,expected);
  assert.equal(hash(__filename),p.runtime_hashes['scripts/experiments/run-selected-ownership-reading.cjs']);
  assert.equal(fs.realpathSync(p.binary),p.binary);assert.equal(hash(p.binary),p.binary_sha256);
  return p;
}
function verifyRetainedInputs(directory,expected){
  directory=path.resolve(directory);
  assert.equal(hash(path.join(directory,'frozen.json')),expected);const p=read(path.join(directory,'frozen.json'));
  for(const [file,digest]of Object.entries(p.runtime_hashes))assert.equal(hash(path.join(directory,'runtime',file)),digest,file);
  assert.equal(hash(path.join(directory,'preparation.json')),p.preparation_sha256);
  assert.equal(hash(p.original_preparation_file),p.original_preparation_sha256);assert.equal(hash(p.receipt_file),p.receipt_sha256);
  for(const row of p.batches)for(const [file,digest]of Object.entries(row.files))assert.equal(hash(path.join(row.directory,file)),digest);
  return p;
}
async function execute(directory,expected){
  directory=path.resolve(directory);
  const p=verify(directory,expected);let next=null;
  for(const row of p.batches){
    const resultFile=path.join(row.directory,'execution-result.json');
    if(!fs.existsSync(resultFile)){assert(!fs.existsSync(path.join(row.directory,'execution-reservation.json')),'UNCERTAIN_ATTEMPT_NO_RETRY');next=row;break;}
    const result=read(resultFile);assert.equal(result.state,'STRUCTURE_VALID','FAILED_ATTEMPT_NO_RETRY');
    const review=read(path.join(row.directory,'source-review.json'));
    assert.equal(review.request_id,row.request_id);assert.equal(review.state,'REVIEWED');assert.equal(review.acceptance,false);
  }
  if(!next)return {state:'COMPLETE',batches:p.batches.length,acceptance:false};
  const runtime=path.join(directory,'runtime'),moduleFile=path.join(runtime,'scripts/experiments/run-combined-reading-generation.cjs');
  assert.equal(fs.realpathSync(moduleFile),path.join(fs.realpathSync(runtime),'scripts/experiments/run-combined-reading-generation.cjs'),'RUNTIME_PATH_CHANGED');
  assert(Object.hasOwn(p.runtime_hashes,path.relative(runtime,moduleFile)),'RUNTIME_MODULE_NOT_PINNED');
  const generation=require(moduleFile);assert.equal(typeof generation.run,'function');
  assert.equal(path.resolve(next.directory),path.join(directory,`batch-${String(next.index).padStart(2,'0')}`),'BATCH_PATH_CHANGED');
  save(path.join(next.directory,'execution-reservation.json'),{request_id:next.request_id,started_at:new Date().toISOString(),retries:0});
  let result;
  try{result=await generation.run({directory:next.directory,command:p.binary});}
  catch(error){result={state:'FAILED',failure:error.message};}
  verify(directory,expected);save(path.join(next.directory,'execution-result.json'),result);
  return {batch:next.index,...result};
}
module.exports={prepare,verify,verifyRetainedInputs,execute};
if(require.main===module){const [action,directory,pin,binary]=process.argv.slice(2);Promise.resolve().then(()=>{
  assert(['--prepare','--verify','--execute'].includes(action));
  return action==='--prepare'?prepare(directory,pin,binary):action==='--verify'?verify(directory,pin):execute(directory,pin);
}).then(value=>console.log(JSON.stringify(value))).catch(error=>{console.error(error.message);process.exitCode=1;});}
