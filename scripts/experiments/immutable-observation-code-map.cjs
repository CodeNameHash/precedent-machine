'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const ROOT=path.resolve(__dirname,'../..');
const hash=file=>crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
function snapshotPath(directory,key){
  assert(path.isAbsolute(key)&&path.resolve(key)===key,'HISTORICAL_CODE_PATH_INVALID');
  const shared=fs.realpathSync(path.dirname(require.resolve('@precedent-machine/shared-source-core')));
  if(key.startsWith(path.join(ROOT,'lib')+path.sep))return path.join(directory,path.relative(ROOT,key));
  if(['prepare-local-ordinary-package-grouping.cjs','local-observation-reading-runtime.cjs']
    .some(name=>key===path.join(ROOT,'scripts/experiments',name)))return path.join(directory,path.relative(ROOT,key));
  if(key.startsWith(shared+path.sep))return path.join(directory,'node_modules/@precedent-machine/shared-source-core',path.relative(shared,key));
  if(key===process.execPath)return path.join(directory,'bin/node');
  throw Error('HISTORICAL_CODE_UNMAPPED');
}
function controls(receipt){
  assert.equal(receipt.observation_validator_files[path.join(ROOT,'lib/server/combined-observation-holds.js')],
    receipt.observation_importer_sha256,'HISTORICAL_IMPORTER_CHANGED');
  return {[path.join(ROOT,'scripts/experiments/prepare-local-ordinary-package-grouping.cjs')]:receipt.utility_sha256,
    [path.join(ROOT,'scripts/experiments/local-observation-reading-runtime.cjs')]:receipt.downstream_adapter_sha256};
}
function checkedSnapshot(descriptor,files,grouping=null){
  assert.deepEqual(Object.keys(descriptor).sort(),['directory','receiptSha256']);
  assert(path.isAbsolute(descriptor.directory)&&fs.realpathSync(descriptor.directory)===descriptor.directory);
  const file=path.join(descriptor.directory,'receipt.json');
  assert.equal(fs.realpathSync(file),file);
  assert.equal(hash(file),descriptor.receiptSha256,'HISTORICAL_SNAPSHOT_RECEIPT_CHANGED');
  const receipt=JSON.parse(fs.readFileSync(file));
  const v2=receipt.schema==='historical-observation-validator-snapshot/2';
  assert(v2||receipt.schema==='historical-observation-validator-snapshot/1');
  assert.deepEqual(Object.keys(receipt).sort(),(v2?['control_files']:[]).concat(['directory','files','grouping','schema']).sort());
  assert.equal(receipt.directory,descriptor.directory);
  if(grouping)assert.deepEqual(receipt.grouping,grouping,'HISTORICAL_SNAPSHOT_GROUPING_CHANGED');
  assert.deepEqual(receipt.files,files,'HISTORICAL_SNAPSHOT_INVENTORY_CHANGED');
  const groupingFile=path.join(receipt.grouping.directory,'receipt.json');
  assert.equal(hash(groupingFile),receipt.grouping.receiptSha256,'HISTORICAL_GROUPING_CHANGED');
  const original=JSON.parse(fs.readFileSync(groupingFile));
  assert.deepEqual(original.observation_validator_files,files);
  if(v2)assert.deepEqual(receipt.control_files,controls(original),'HISTORICAL_CONTROLS_CHANGED');
  const mapping=Object.fromEntries(Object.keys(files).map(key=>[key,snapshotPath(descriptor.directory,key)]));
  const allFiles={...files,...(v2?receipt.control_files:{})};
  const allMapping=Object.fromEntries(Object.keys(allFiles).map(key=>[key,snapshotPath(descriptor.directory,key)]));
  const actual=[];
  function walk(directory){for(const name of fs.readdirSync(directory)){
    const item=path.join(directory,name),stat=fs.lstatSync(item);
    assert(!stat.isSymbolicLink(),'HISTORICAL_MAP_SYMLINK');
    if(stat.isDirectory())walk(item);else{assert(stat.isFile());actual.push(item);}
  }}
  walk(descriptor.directory);
  assert.deepEqual(actual.sort(),[file,...Object.values(allMapping)].sort(),'HISTORICAL_SNAPSHOT_EXTRA_FILES');
  verifyFrozenCodeBytes({files:allFiles,mapping:allMapping});return {mapping,controlMapping:v2?allMapping:null};
}
function freezeValidatorSnapshot({grouping,directory}){
  assert(path.isAbsolute(directory)&&path.resolve(directory)===directory
    &&directory.startsWith(path.join(ROOT,'.extract-runs')+path.sep));
  assert.equal(fs.realpathSync(path.dirname(directory)),path.dirname(directory));
  assert(!fs.existsSync(directory),'HISTORICAL_SNAPSHOT_EXISTS');
  const file=path.join(grouping.directory,'receipt.json');
  assert.equal(fs.realpathSync(file),file);
  assert.equal(hash(file),grouping.receiptSha256,'HISTORICAL_GROUPING_CHANGED');
  const receipt=JSON.parse(fs.readFileSync(file));
  const runtime=require('./local-observation-reading-runtime.cjs');
  const runtimeReceipt=runtime.verifyObservationReadingRuntime(receipt.downstreamRuntime);
  const files=receipt.observation_validator_files,sources={},controlFiles=controls(receipt);
  const shared=fs.realpathSync(path.dirname(require.resolve('@precedent-machine/shared-source-core')));
  const expectedKeys=Object.keys(runtimeReceipt.files).flatMap(name=>name.startsWith('lib/')?[path.join(ROOT,name)]
    :name.startsWith('node_modules/@precedent-machine/shared-source-core/')
      ?[path.join(shared,name.slice('node_modules/@precedent-machine/shared-source-core/'.length))]:[]);
  expectedKeys.push(process.execPath);
  assert.deepEqual(Object.keys(files).sort(),expectedKeys.sort(),'HISTORICAL_CODE_INVENTORY_CHANGED');
  assert.equal(files[process.execPath],runtimeReceipt.node.sha256,'HISTORICAL_NODE_CHANGED');
  const allFiles={...files,...controlFiles};
  for(const [key,digest]of Object.entries(allFiles)){
    const candidates=[key,snapshotPath(receipt.downstreamRuntime.directory,key)];
    const source=candidates.find(candidate=>fs.existsSync(candidate)&&fs.realpathSync(candidate)===candidate
      &&fs.lstatSync(candidate).isFile()&&hash(candidate)===digest);
    assert(source,'HISTORICAL_EXACT_BYTES_UNAVAILABLE');sources[key]=source;
  }
  fs.mkdirSync(directory,{mode:0o700});
  for(const [key,source]of Object.entries(sources)){
    const bytes=fs.readFileSync(source);
    assert.equal(crypto.createHash('sha256').update(bytes).digest('hex'),allFiles[key]);
    const target=snapshotPath(directory,key);fs.mkdirSync(path.dirname(target),{recursive:true,mode:0o700});
    const fd=fs.openSync(target,fs.constants.O_WRONLY|fs.constants.O_CREAT|fs.constants.O_EXCL|fs.constants.O_NOFOLLOW,0o600);
    try{fs.writeFileSync(fd,bytes);fs.fsyncSync(fd);}finally{fs.closeSync(fd);}
  }
  assert.equal(hash(file),grouping.receiptSha256,'HISTORICAL_GROUPING_CHANGED');
  runtime.verifyObservationReadingRuntime(receipt.downstreamRuntime);
  const output={schema:'historical-observation-validator-snapshot/2',directory,grouping,files,control_files:controlFiles};
  const receiptFile=path.join(directory,'receipt.json');
  const fd=fs.openSync(receiptFile,'wx',0o600);
  try{fs.writeFileSync(fd,JSON.stringify(output)+'\n');fs.fsyncSync(fd);}finally{fs.closeSync(fd);}
  const parent=fs.openSync(directory,fs.constants.O_RDONLY);
  try{fs.fsyncSync(parent);}finally{fs.closeSync(parent);}
  const descriptor={directory,receiptSha256:hash(receiptFile)};
  checkedSnapshot(descriptor,files);return descriptor;
}
function verifyFrozenCodeBytes({files,mapping}){
  assert.deepEqual(Object.keys(mapping).sort(),Object.keys(files).sort(),'HISTORICAL_MAP_INVENTORY_CHANGED');
  assert.equal(new Set(Object.values(mapping)).size,Object.keys(files).length,'HISTORICAL_MAP_NOT_ONE_TO_ONE');
  for(const [key,file]of Object.entries(mapping)){
    assert(path.isAbsolute(key)&&path.resolve(key)===key&&path.isAbsolute(file)&&path.resolve(file)===file);
    assert.equal(fs.realpathSync(file),file,'HISTORICAL_MAP_SYMLINK');
    assert(fs.lstatSync(file).isFile());assert.equal(hash(file),files[key],'HISTORICAL_BYTES_CHANGED');
  }
}
function verifyCodeMap(state){
  const receipt=require('./local-observation-reading-runtime.cjs').verifyObservationReadingRuntime(state.downstream);
  const expected={};
  const shared=fs.realpathSync(path.dirname(require.resolve('@precedent-machine/shared-source-core')));
  for(const [name,digest]of Object.entries(receipt.files)){
    if(name.startsWith('lib/'))expected[path.join(ROOT,name)]={file:path.join(state.downstream.directory,name),digest};
    else if(name.startsWith('node_modules/@precedent-machine/shared-source-core/')){
      const relative=name.slice('node_modules/@precedent-machine/shared-source-core/'.length);
      expected[path.join(shared,relative)]={file:path.join(state.downstream.directory,name),digest};
    }
  }
  expected[process.execPath]={file:process.execPath,digest:receipt.node.sha256};
  let snapshotControls=null;
  if(state.validatorSnapshot){
    const checked=checkedSnapshot(state.validatorSnapshot,state.files,state.grouping),mapping=checked.mapping;
    snapshotControls=checked.controlMapping;
    for(const key of Object.keys(expected))expected[key]={file:mapping[key],digest:state.files[key]};
  }
  assert.deepEqual(Object.keys(state.files).sort(),Object.keys(expected).sort(),'HISTORICAL_CODE_INVENTORY_CHANGED');
  assert.deepEqual(Object.keys(state.mapping).sort(),Object.keys(expected).sort(),'HISTORICAL_MAP_INVENTORY_CHANGED');
  const targets=new Set();
  for(const [key,value]of Object.entries(expected)){
    assert.equal(state.mapping[key],value.file,'HISTORICAL_MAP_CHANGED');
    assert.equal(state.files[key],value.digest,'HISTORICAL_HASH_CHANGED');
    assert(!targets.has(value.file),'HISTORICAL_MAP_NOT_ONE_TO_ONE');targets.add(value.file);
    assert.equal(fs.realpathSync(value.file),value.file,'HISTORICAL_MAP_SYMLINK');
    assert(fs.lstatSync(value.file).isFile());
    assert.equal(hash(value.file),state.files[key],'HISTORICAL_BYTES_CHANGED');
  }
  const utility=snapshotControls?.[path.join(ROOT,'scripts/experiments/prepare-local-ordinary-package-grouping.cjs')]
    ||path.join(state.downstream.directory,'scripts/experiments/prepare-local-ordinary-package-grouping.cjs');
  assert.equal(hash(utility),state.utilityHash,'HISTORICAL_UTILITY_CHANGED');
  verifyFrozenCodeBytes(state);
}
function prepareCodeMap(receipt,validatorSnapshot=null){
  assert(receipt.downstreamRuntime&&receipt.observation_validator_files,'HISTORICAL_RUNTIME_REQUIRED');
  const state={downstream:receipt.downstreamRuntime,files:receipt.observation_validator_files,
    mapping:{},utilityHash:receipt.utility_sha256,...(validatorSnapshot?{validatorSnapshot,
      grouping:{directory:receipt.outputDirectory,receiptSha256:hash(path.join(receipt.outputDirectory,'receipt.json'))}}:{})};
  const shared=fs.realpathSync(path.dirname(require.resolve('@precedent-machine/shared-source-core')));
  for(const file of Object.keys(state.files)){
    let target;
    if(file.startsWith(path.join(ROOT,'lib')+path.sep))target=path.join(state.downstream.directory,path.relative(ROOT,file));
    else if(file.startsWith(shared+path.sep))target=path.join(state.downstream.directory,
      'node_modules/@precedent-machine/shared-source-core',path.relative(shared,file));
    else if(file===process.execPath)target=file;
    else throw Error('HISTORICAL_CODE_UNMAPPED');
    state.mapping[file]=validatorSnapshot?snapshotPath(validatorSnapshot.directory,file):target;
  }
  verifyCodeMap(state);return state;
}
module.exports={prepareCodeMap,verifyCodeMap,verifyFrozenCodeBytes,freezeValidatorSnapshot};
