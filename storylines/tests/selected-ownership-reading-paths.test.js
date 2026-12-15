'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os'),crypto=require('node:crypto');
const driver=path.resolve(__dirname,'../scripts/experiments/run-selected-ownership-reading.cjs'),{execute}=require(driver);
const hash=f=>crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');
function fixture({missing=false,invalid=false}={}){
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'reading-path-test-')),runtime=path.join(dir,'runtime'),scripts=path.join(runtime,'scripts/experiments'),batch=path.join(dir,'batch-00');fs.mkdirSync(scripts,{recursive:true});fs.mkdirSync(batch);
 const copy=path.join(scripts,path.basename(driver));fs.copyFileSync(driver,copy);
 const moduleFile=path.join(scripts,'run-combined-reading-generation.cjs');if(!missing)fs.writeFileSync(moduleFile,invalid?'throw Error("BROKEN_RUNTIME")':'module.exports={run:async()=>({state:"STRUCTURE_VALID",provider_calls:0})};');
 const preparation=path.join(dir,'preparation.json'),receipt=path.join(dir,'receipt.json');fs.writeFileSync(preparation,'{}');fs.writeFileSync(receipt,'{}');
 const body={runtime_hashes:{'scripts/experiments/run-selected-ownership-reading.cjs':hash(copy),...(!missing?{'scripts/experiments/run-combined-reading-generation.cjs':hash(moduleFile)}:{})},binary:fs.realpathSync(process.execPath),binary_sha256:hash(fs.realpathSync(process.execPath)),preparation_sha256:hash(preparation),original_preparation_file:preparation,original_preparation_sha256:hash(preparation),receipt_file:receipt,receipt_sha256:hash(receipt),batches:[{index:0,directory:batch,request_id:'request',files:{}}]};
 const frozen=path.join(dir,'frozen.json');fs.writeFileSync(frozen,JSON.stringify(body));return {dir,batch,pin:hash(frozen)};
}
test('relative execution paths resolve before reservation and run only the pinned runtime',async()=>{
 const f=fixture();try{assert.equal((await execute(path.relative(process.cwd(),f.dir),f.pin)).provider_calls,0);assert(fs.existsSync(path.join(f.batch,'execution-reservation.json')));}finally{fs.rmSync(f.dir,{recursive:true,force:true});}
});
test('missing or unloadable runtime refuses before reserving any attempt',async()=>{
 for(const options of [{missing:true},{invalid:true}]){const f=fixture(options);try{await assert.rejects(execute(path.relative(process.cwd(),f.dir),f.pin));assert(!fs.existsSync(path.join(f.batch,'execution-reservation.json')));assert(!fs.existsSync(path.join(f.batch,'execution-result.json')));}finally{fs.rmSync(f.dir,{recursive:true,force:true});}}
});
test('retained input verification permits an older runner but never authorises execution',async()=>{
 const f=fixture();try{
  const frozen=path.join(f.dir,'frozen.json'),body=JSON.parse(fs.readFileSync(frozen));
  const copy=path.join(f.dir,'runtime/scripts/experiments/run-selected-ownership-reading.cjs');
  fs.appendFileSync(copy,'\n// Earlier saved runner.\n');
  body.runtime_hashes['scripts/experiments/run-selected-ownership-reading.cjs']=hash(copy);
  body.binary=path.join(f.dir,'retired-provider-binary');
  fs.writeFileSync(frozen,JSON.stringify(body));const pin=hash(frozen);
  const api=require(driver);assert.equal(typeof api.verifyRetainedInputs,'function');
  assert.deepEqual(api.verifyRetainedInputs(f.dir,pin),body);
  await assert.rejects(execute(f.dir,pin));assert(!fs.existsSync(path.join(f.batch,'execution-reservation.json')));
  fs.appendFileSync(copy,'\n');assert.throws(()=>api.verifyRetainedInputs(f.dir,pin));
 }finally{fs.rmSync(f.dir,{recursive:true,force:true});}
});
test('retained verification does not load a retired executable while new execution still refuses it',async()=>{
 const f=fixture();try{
  const frozen=path.join(f.dir,'frozen.json'),body=JSON.parse(fs.readFileSync(frozen));
  body.binary=path.join(f.dir,'retired-provider-binary');
  fs.writeFileSync(frozen,JSON.stringify(body));const pin=hash(frozen);
  assert.deepEqual(require(driver).verifyRetainedInputs(f.dir,pin),body);
  await assert.rejects(execute(f.dir,pin));assert(!fs.existsSync(path.join(f.batch,'execution-reservation.json')));
  fs.appendFileSync(path.join(f.dir,'preparation.json'),' ');
  assert.throws(()=>require(driver).verifyRetainedInputs(f.dir,pin));
 }finally{fs.rmSync(f.dir,{recursive:true,force:true});}
});
test('saved reading assemblers use retained-input verification, never execution verification',()=>{
 const directory=path.dirname(driver);
 const names=fs.readdirSync(directory).filter(name=>name.startsWith('assemble-')&&name.endsWith('.cjs'));
 const callers=names.map(name=>({name,text:fs.readFileSync(path.join(directory,name),'utf8')}))
  .filter(row=>row.text.includes('run-selected-ownership-reading.cjs'));
 assert.equal(callers.length,8);
 for(const {name,text}of callers){assert.match(text,/verifyRetainedInputs/,name);assert.doesNotMatch(text,/const \{verify\}=|\.cjs'\)\)\.verify;|\.cjs'\)\.verify;/,name);}
});
