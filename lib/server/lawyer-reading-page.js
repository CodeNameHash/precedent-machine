'use strict';

const {localLawyerReadingPageRequest,createSharedReadingInitialPayload}=require('./lawyer-reading-demand');
const {VIEW_NAMES}=require('../storylines/lawyer-reading-views');

async function getLawyerReadingPageProps({query,res,req},{environment=process.env.NODE_ENV,loadPreview}={}) {
  if(environment==='production'||!localLawyerReadingPageRequest(req,environment))return {notFound:true};
  res.setHeader('Cache-Control','private, no-store');
  const load=loadPreview||((options)=>require('./lawyer-reading-preview').loadLawyerReadingPreview(options));
  const view=Object.hasOwn(VIEW_NAMES,query.view)?query.view:'timeline';
  const source=query.source==='shared'?'shared':'historical';
  const revision=source==='shared'&&Object.hasOwn(query,'revision')
    ?(typeof query.revision==='string'?query.revision:''):null;
  const preview=await load({fixture:source==='historical'&&query.fixture==='1',source,revision});
  const initialEventId=typeof query.event==='string'&&preview.draft?.events.some(event=>event.id===query.event)?query.event:null;
  return {props:{...(source==='shared'?createSharedReadingInitialPayload(preview):preview),view,initialEventId}};
}

module.exports={getLawyerReadingPageProps};
