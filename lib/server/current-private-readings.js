'use strict';
const {authenticateReviewer}=require('./phase1b-review-route');
const {isPublicCombinedPreviewEnvironment}=require('./public-combined-preview-read-access');
const {METSERA_BOARD_VALUATIONS_20261018,SECUREWORKS_PRIOR_BIDS_20261018,selectionOf}
  =require('./registered-combined-reading-runtime');
const CURRENT_PRIVATE_READINGS=Object.freeze([
  Object.freeze({label:'Metsera / Pfizer',registration:METSERA_BOARD_VALUATIONS_20261018}),
  Object.freeze({label:'SecureWorks / Sophos',registration:SECUREWORKS_PRIOR_BIDS_20261018})
]);
function enabled(env){return env.STORYLINES_SAVED_PREVIEW_ENABLED==='1'
  &&env.VERCEL_ENV!=='production'&&(env.VERCEL_ENV==='preview'||env.NODE_ENV==='development');}
function privateReadingEntryRedirect({query={},env=process.env}={}){
  return enabled(env)&&Object.keys(query).length===0
    ?{redirect:{destination:'/storylines/deals',permanent:false}}:null;
}
function loadCurrentPrivateReadings({req,res,env=process.env},{authenticate=authenticateReviewer}={}){
  if(!enabled(env))return null;
  res.setHeader('Cache-Control','private, no-store, max-age=0');
  res.setHeader('Pragma','no-cache');res.setHeader('Vary','Authorization');
  try{authenticate(req,env);}catch{
    if(isPublicCombinedPreviewEnvironment(req,env)){
      res.statusCode=200;res.removeHeader?.('WWW-Authenticate');
      return {authenticationRequired:false,currentReadings:CURRENT_PRIVATE_READINGS.map(({label,registration})=>{
        const {transaction_id,...query}=selectionOf(registration);
        return {label,href:'/storylines/deals/'+transaction_id+'?'+new URLSearchParams(query),
          reading_revision:registration.reading_revision};
      })};
    }
    res.statusCode=401;res.setHeader('WWW-Authenticate','Basic realm="Deal Storylines review", charset="UTF-8"');
    return {authenticationRequired:true,currentReadings:null};
  }
  return {authenticationRequired:false,currentReadings:CURRENT_PRIVATE_READINGS.map(({label,registration})=>{
    const {transaction_id,...query}=selectionOf(registration);
    return {label,href:'/storylines/deals/'+transaction_id+'?'+new URLSearchParams(query),
      reading_revision:registration.reading_revision};
  })};
}
module.exports={CURRENT_PRIVATE_READINGS,privateReadingEntryRedirect,loadCurrentPrivateReadings};
