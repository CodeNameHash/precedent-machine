'use strict';

const Module=require('node:module');
const fs=require('node:fs');
const path=require('node:path');

const target=require.resolve('../../scripts/experiments/assemble-inphi-raw-full-reading.cjs');
const preflightFile=require.resolve('../../scripts/experiments/inphi-final-assembly-preflight.cjs');
const adapterFile=require.resolve('../../lib/server/combined-generated-reading-adapter.js');
const worklistFile=require.resolve('../../scripts/experiments/prepare-inphi-connected-view-worklist.cjs');

function load(dependencies={}){
  const original=Module._load,realPreflight=original(preflightFile,module,false),realAdapter=original(adapterFile,module,false),
    realWorklist=original(worklistFile,module,false);let stageWrites=0;
  Module._load=function(request,parent,isMain){
    if(parent?.filename===target){
      let resolved;try{resolved=Module._resolveFilename(request,parent,isMain);}catch{return original.apply(this,arguments);}
      if(resolved===preflightFile)return {...realPreflight,
        ...(dependencies.preflight?{preflightFinalInphiAssembly:dependencies.preflight}:{}),
        ...(dependencies.reconstruct?{reconstructSixCorrectionColdLoad:dependencies.reconstruct}:{})};
      if(resolved===adapterFile&&dependencies.createReading)return {...realAdapter,createCombinedGeneratedReading:dependencies.createReading};
      if(resolved===worklistFile&&dependencies.createWorklist)return {...realWorklist,createInphiConnectedViewWorklist:dependencies.createWorklist};
      if(request==='node:fs'&&(dependencies.writeFile||dependencies.beforeFinalPreservation))return {...fs,writeFileSync(file,bytes,options){
        if(dependencies.writeFile)dependencies.writeFile(file,bytes,options);else fs.writeFileSync(file,bytes,options);
        stageWrites+=1;if(stageWrites===3&&dependencies.beforeFinalPreservation)dependencies.beforeFinalPreservation({stage_directory:path.dirname(file)});
      }};
    }
    return original.apply(this,arguments);
  };
  delete require.cache[target];
  try{return require(target);}finally{Module._load=original;delete require.cache[target];}
}

function assembleForTest(input,dependencies){return load(dependencies).assembleRawInphiReading(input);}
function loadContextForTest(input,dependencies){return load(dependencies).loadRawInphiCorrectionContext(input);}

module.exports={assembleForTest,loadContextForTest};
