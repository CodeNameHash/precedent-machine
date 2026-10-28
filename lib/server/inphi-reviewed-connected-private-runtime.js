'use strict';
const {registration,artifact}=require('./registered-inphi-reviewed-connected-reading');
const searchBinding=require('../../server-data/inphi-reviewed-connected-search-binding.json');
const {createRegisteredCombinedReadingRuntime,selectionOf}=require('./registered-combined-reading-runtime');
const {createRegisteredCombinedReadingSearchRuntime}=require('./registered-combined-reading-search');

function browserPreview(value){return{draft:structuredClone(value.draft),sourceUnits:structuredClone(value.sourceUnits),revision:value.revision,
  fixture:false,issues:[],viewSelections:structuredClone(value.viewSelections),viewIssues:[],sourceMode:'shared',previewId:value.preview_id,
  sourceAccountId:value.source_account_id,factAccountId:value.fact_account_id,eventAccountId:value.event_account_id,
  sourceIndexId:value.source_index_id,layoutId:value.layout_id,...(value.source_origin_id?{sourceOriginId:value.source_origin_id}:{}),
  ...(value.preview_status?{previewStatus:structuredClone(value.preview_status)}:{})};}
function freezeData(value){if(value&&typeof value==='object'&&!Object.isFrozen(value)){Object.values(value).forEach(freezeData);Object.freeze(value);}return value;}

let saved;
function inphiReviewedConnectedPrivateRuntimes(){
  if(saved)return saved;
  const preview=process.env.VERCEL_ENV==='preview';
  const verified=preview?require('./inphi-reviewed-connected-deploy-package').verifyInphiDeployPackage()
    :require('./inphi-reviewed-connected-private-package').verifyFixedInphiPrivatePackage();
  const sourceDirectory=preview?'server-data/inphi-reviewed-connected-private-20261028-v1/source':artifact.sourceDirectory;
  const source=require('../storylines/local-source-bundle').loadLocalSourceBundle({directory:require('node:path').join(verified.root,sourceDirectory)});
  if(source.bundle.bundle_id!==registration.source_bundle_id||source.bundle.transaction_id!==registration.transaction_id)
    throw Error('INPHI_PRIVATE_SOURCE_BUNDLE_CHANGED');
  freezeData(source.bundle);Object.freeze(source);
  const reading=createRegisteredCombinedReadingRuntime({directory:verified.root,registrations:[registration],
    artifacts:{[registration.registration_id]:artifact},useCompiled:false,
    loadPreview:async()=>browserPreview(verified.preview),loadBasis:async()=>structuredClone(verified.basis),
    loadSourceBundle:async()=>source});
  const search=createRegisteredCombinedReadingSearchRuntime({readingRuntime:reading,searchBindings:[searchBinding],
    loadSearch:preparationId=>{
      if(preparationId!==searchBinding.preparation_id)throw Error('INPHI_PRIVATE_SEARCH_VERSION_INVALID');
      return structuredClone(verified.search);
    }});
  saved=Object.freeze({reading,search,selection:selectionOf(registration)});return saved;
}
module.exports={inphiReviewedConnectedPrivateRuntimes};
