'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),Module=require('node:module');
const {createHash}=require('node:crypto');
const root=path.resolve(__dirname,'../..');
const saved=require('../fixtures/retained-reading-code-20261101.json');
const hashes={
  'scripts/experiments/prepare-existing-deal-reading.cjs':'897e320199c58342f628515fd8bd20465801ee9ed3e7ff56d6a7c7be47912338',
  'scripts/experiments/prepare-reviewed-grouping-reading.cjs':'450f719e989a8bed591e5035854b272b8081fc8976461eabfee76cfef960cefd'
};
function retainedBytes(relative){
  assert(Object.hasOwn(hashes,relative));const bytes=Buffer.from(saved[relative]);
  assert.equal(createHash('sha256').update(bytes).digest('hex'),hashes[relative]);return bytes;
}
function retainedRuntime(){
  const cache=new Map(),bytes=new Map(Object.keys(hashes).map(relative=>[path.join(root,relative),retainedBytes(relative)]));
  const selectedFs=new Proxy(fs,{get(target,key){
    if(key!=='readFileSync')return target[key];
    return (file,options)=>{
      const selected=typeof file==='string'&&bytes.get(path.resolve(file));
      if(!selected)return fs.readFileSync(file,options);
      const encoding=typeof options==='string'?options:options?.encoding;
      return encoding?selected.toString(encoding):Buffer.from(selected);
    };
  }});
  function load(file){
    if(cache.has(file))return cache.get(file).exports;
    const value=new Module(file,module);value.filename=file;value.paths=Module._nodeModulePaths(path.dirname(file));cache.set(file,value);
    const native=Module.createRequire(file);
    value.require=request=>{
      if(request==='node:fs'||request==='fs')return selectedFs;
      const resolved=native.resolve(request);
      if(resolved.startsWith(root+path.sep)&&!resolved.includes(path.sep+'node_modules'+path.sep)&&/\.(?:js|cjs)$/.test(resolved))return load(resolved);
      return native(request);
    };
    value._compile(selectedFs.readFileSync(file,'utf8'),file);value.loaded=true;return value.exports;
  }
  return relative=>load(path.join(root,relative));
}
module.exports={retainedBytes,retainedRuntime};
