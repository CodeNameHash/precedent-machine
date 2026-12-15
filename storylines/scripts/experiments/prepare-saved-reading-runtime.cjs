'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {createHash}=require('node:crypto');
const ROOT=path.resolve(__dirname,'../..'),LOCAL=path.join(ROOT,'.extract-runs');
const sha=x=>createHash('sha256').update(x).digest('hex');
function prepare({queue_file,directory,receipt_file}){
  for(const value of [queue_file,directory,receipt_file])assert(path.resolve(ROOT,value).startsWith(LOCAL+path.sep));
  queue_file=path.resolve(ROOT,queue_file);directory=path.resolve(ROOT,directory);receipt_file=path.resolve(ROOT,receipt_file);
  assert(!fs.existsSync(directory)&&!fs.existsSync(receipt_file));
  const queueBytes=fs.readFileSync(queue_file),queue=JSON.parse(queueBytes),runtime_hashes={};
  fs.mkdirSync(directory,{mode:0o700});
  function copy(source,destination){
    const stat=fs.lstatSync(source);assert(!stat.isSymbolicLink(),'Source code symlink');
    if(stat.isDirectory()){
      fs.mkdirSync(destination,{recursive:true,mode:0o700});
      for(const name of fs.readdirSync(source).sort())copy(path.join(source,name),path.join(destination,name));
    }else{
      assert(stat.isFile());const before=fs.readFileSync(source);
      fs.copyFileSync(source,destination,fs.constants.COPYFILE_EXCL);fs.chmodSync(destination,0o600);
      assert.equal(sha(fs.readFileSync(destination)),sha(before));assert.equal(sha(fs.readFileSync(source)),sha(before));
      runtime_hashes[path.relative(directory,destination)]=sha(before);
    }
  }
  for(const name of ['lib','scripts'])copy(path.join(ROOT,name),path.join(directory,name));
  copy(fs.realpathSync(path.join(ROOT,'node_modules/@precedent-machine/shared-source-core')),
    path.join(directory,'node_modules/@precedent-machine/shared-source-core'));
  let checked=0;
  for(const [file,proof] of Object.entries(queue.input_fingerprints)){
    if(proof.type!=='file')continue;
    let relative=path.relative(ROOT,file),marker='/node_modules/@precedent-machine/shared-source-core/';
    if(file.includes(marker))relative='node_modules/@precedent-machine/shared-source-core/'+file.split(marker).at(-1);
    if(!relative.startsWith('lib/')&&!relative.startsWith('scripts/')&&!relative.startsWith('node_modules/@precedent-machine/shared-source-core/'))continue;
    assert.equal(runtime_hashes[relative],proof.sha256,'Original queued code changed: '+relative);checked++;
  }
  assert(checked>0);assert.equal(sha(fs.readFileSync(queue_file)),sha(queueBytes));
  const receipt={schema:'saved-reading-shared-runtime/1',directory,verified_queues:[{deal:'explicit-selected-reading',
    queue_inputs_file:queue_file,queue_inputs_sha256:sha(queueBytes),verified_original_code_files:checked}],
    package_path_mapping:'Original shared-source-core files map by exact package-relative path; each selected hash matches.',runtime_hashes,provider_calls:0};
  fs.writeFileSync(receipt_file,JSON.stringify(receipt,null,2)+'\n',{flag:'wx',mode:0o600});
  return {directory,receipt_file,receipt_sha256:sha(fs.readFileSync(receipt_file)),files:Object.keys(runtime_hashes).length,verified_original_code_files:checked,provider_calls:0};
}
module.exports={prepare};
if(require.main===module){const [queue_file,directory,receipt_file,...extra]=process.argv.slice(2);assert(queue_file&&directory&&receipt_file&&!extra.length);console.log(JSON.stringify(prepare({queue_file,directory,receipt_file})));}
