'use strict';
const {registration,artifact}=require('./registered-inphi-reviewed-connected-reading');
const searchBinding=require('../../server-data/inphi-reviewed-connected-search-binding.json');
const {createRegisteredCombinedReadingRuntime,selectionOf}=require('./registered-combined-reading-runtime');
const {createRegisteredCombinedReadingSearchRuntime}=require('./registered-combined-reading-search');

let saved;
function inphiReviewedConnectedPrivateRuntimes(){
  if(saved)return saved;
  if(process.env.VERCEL_ENV!=='preview')return saved=require('./inphi-dynamic-reading').createDynamicInphiPrivateRuntimes();
  const compiled=require('./inphi-compiled-reading').loadInphiCompiledReading();
  const reading=require('./inphi-reader-presentation').withInphiPresentationDemand(createRegisteredCombinedReadingRuntime({registrations:[registration],
    artifacts:{[registration.registration_id]:artifact},resolver:compiled.resolver,
    initialPage:compiled.readPage}));
  const search=createRegisteredCombinedReadingSearchRuntime({readingRuntime:reading,
    searchBindings:[searchBinding],loadSearch:compiled.loadSearch});
  return saved=Object.freeze({reading,search,selection:selectionOf(registration)});
}
module.exports={inphiReviewedConnectedPrivateRuntimes};
