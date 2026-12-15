'use strict';
const target=require.resolve('../../scripts/experiments/prepare-inphi-reviewed-connected-reading-manifest.cjs');
const preflight=require('../../scripts/experiments/inphi-final-assembly-preflight.cjs');
const sourceBundle=require('../../lib/storylines/local-source-bundle');
let selected,selectedBundle;
const original=preflight.reconstructSixCorrectionColdLoad;
const originalBundle=sourceBundle.loadLocalSourceBundle;
preflight.reconstructSixCorrectionColdLoad=(...args)=>selected(...args);
sourceBundle.loadLocalSourceBundle=(...args)=>selectedBundle(...args);
delete require.cache[target];
const production=require(target);
preflight.reconstructSixCorrectionColdLoad=original;
sourceBundle.loadLocalSourceBundle=originalBundle;
function prepareForTest(input,reconstruct){selected=reconstruct;return production.prepareInphiReviewedConnectedReadingManifest(input);}
function prepareFixedForTest(input,reconstruct,bundle){selected=reconstruct;selectedBundle=bundle;
  return production.prepareAndSaveFixedInphiReviewedConnectedReadingManifest(input);}
module.exports={...production,prepareForTest,prepareFixedForTest};
