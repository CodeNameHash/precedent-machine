'use strict';
const fs=require('node:fs');
const path=require('node:path');
const Module=require('node:module');
const target=require.resolve('../../scripts/experiments/assemble-inphi-reviewed-connected-reading.cjs');
const source=fs.readFileSync(target,'utf8')+'\nmodule.exports={verifySelectionPartition};\n';
const loaded=new Module(target,module);loaded.filename=target;loaded.paths=Module._nodeModulePaths(path.dirname(target));loaded._compile(source,target);
module.exports=loaded.exports;
