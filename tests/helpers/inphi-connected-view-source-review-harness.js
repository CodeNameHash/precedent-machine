'use strict';

const Module=require('node:module');
const target=require.resolve('../../scripts/experiments/prepare-inphi-connected-view-source-reviews.cjs');
const replacements=new Map([
  [require.resolve('../../lib/server/combined-process-participants.js'),['createProcessParticipants','process']],
  [require.resolve('../../lib/server/combined-reading-classifications.js'),['createReviewedDocumentHistory','documents']],
  [require.resolve('../../lib/server/combined-adviser-work.js'),['createReviewedAdviserWork','advisers']]
]);

function prepareForTest(input,constructors={}){
  const original=Module._load;
  Module._load=function(request,parent,isMain){
    if(parent?.filename===target){
      let resolved;try{resolved=Module._resolveFilename(request,parent,isMain);}catch{return original.apply(this,arguments);}
      const replacement=replacements.get(resolved),api=original.apply(this,arguments);
      if(replacement&&constructors[replacement[1]])return {...api,[replacement[0]]:constructors[replacement[1]]};
      return api;
    }
    return original.apply(this,arguments);
  };
  delete require.cache[target];
  try{return require(target).prepareInphiConnectedViewSourceReviews(input);}finally{Module._load=original;delete require.cache[target];}
}

module.exports={prepareForTest};
