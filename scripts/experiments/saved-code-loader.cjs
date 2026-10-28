'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const Module=require('node:module'),{createHash}=require('node:crypto');
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
let active=false;

async function withSavedCode({root,runtime,receipt_file,receipt_sha256,queue_file},operation){
  assert(!active,'Saved code loading is already active');
  const read=fs.readFileSync,extension=Module._extensions['.js'],jsonExtension=Module._extensions['.json'];
  const receiptBytes=read(receipt_file);assert.equal(sha(receiptBytes),receipt_sha256,'Saved code receipt changed');
  const receipt=JSON.parse(receiptBytes);
  assert.equal(receipt.directory,runtime);
  const queueProof=receipt.verified_queues.find(row=>row.queue_inputs_file===queue_file);
  assert(queueProof,'Queue is not covered by saved code receipt');
  const queueBytes=read(queue_file);assert.equal(sha(queueBytes),queueProof.queue_inputs_sha256,'Queue changed');
  const queue=JSON.parse(queueBytes),mapping=new Map();
  for(const [relative,expected] of Object.entries(receipt.runtime_hashes)){
    assert(!path.isAbsolute(relative)&&!relative.split(path.sep).includes('..'),'Invalid saved code path');
    const file=path.join(runtime,relative);assert.equal(fs.realpathSync(file),file,'Saved code symlink');
    const bytes=read(file);assert.equal(sha(bytes),expected,'Saved code bytes changed: '+relative);
    if(relative.startsWith('lib/')||relative.startsWith('scripts/'))mapping.set(path.join(root,relative),bytes);
  }
  for(const [file,proof] of Object.entries(queue.input_fingerprints)){
    const marker='/node_modules/@precedent-machine/shared-source-core/';
    if(file.includes(marker)){
      const relative='node_modules/@precedent-machine/shared-source-core/'+file.split(marker).at(-1);
      assert(receipt.runtime_hashes[relative],'Unrecorded shared source file');
      mapping.set(file,read(path.join(runtime,relative)));
    }
    if(mapping.has(file))assert.equal(sha(mapping.get(file)),proof.sha256,'Original code binding changed');
  }
  for(const file of mapping.keys())assert(!require.cache[file],'Saved code must load in a fresh process: '+file);
  const loadedBefore=new Set(Object.keys(require.cache));
  active=true;
  fs.readFileSync=function(file,options){
    const bytes=typeof file==='string'?mapping.get(path.resolve(file)):null;
    if(!bytes)return read.apply(this,arguments);
    const encoding=typeof options==='string'?options:options?.encoding;
    return encoding?bytes.toString(encoding):Buffer.from(bytes);
  };
  function assertRecorded(filename){
    const relative=path.relative(root,filename);
    assert(!relative.startsWith('lib/')&&!relative.startsWith('scripts/')
      &&!filename.includes('/node_modules/@precedent-machine/shared-source-core/'),'Unrecorded project code: '+relative);
  }
  Module._extensions['.js']=function(module,filename){
    if(mapping.has(filename))return module._compile(mapping.get(filename).toString('utf8'),filename);
    assertRecorded(filename);
    return extension(module,filename);
  };
  Module._extensions['.json']=function(module,filename){
    if(mapping.has(filename)){module.exports=JSON.parse(mapping.get(filename).toString('utf8'));return;}
    assertRecorded(filename);return jsonExtension(module,filename);
  };
  try{return await operation({queue,load:relative=>require(path.join(root,relative))});}
  finally{
    fs.readFileSync=read;Module._extensions['.js']=extension;Module._extensions['.json']=jsonExtension;active=false;
    for(const file of Object.keys(require.cache))if(!loadedBefore.has(file))delete require.cache[file];
  }
}
module.exports={withSavedCode};
