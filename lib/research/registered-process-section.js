'use strict';

const { VIEW_NAMES } = require('../../storylines/lib/storylines/lawyer-reading-views');
const { compactReadingPreview } = require('../../storylines/lib/storylines/reading-page-payload');
const { eligibleStory, storyData } = require('./native-story');
const { seedAccessStatus } = require('./seed-access');
const searchFields = new Set(['q','concept','party','from','to','value_min','value_max','value_kind','value_unit','value_currency','value_basis','value_timing']);

function sectionPayload(deal, search, initialView) {
  const page = storyData(deal,'page');
  if (search) {
    const runtime = require('./storyline-search').getSearchRuntime(deal);
    if (!runtime || !page.searchAvailable) return null;
    return {metadata:{...runtime.metadata(runtime.selection),endpoint:'/api/research/storyline-search',
      searchPath:'/research/seed',route:{pathname:'/research/seed',query:{deal,section:'process'}}}};
  }
  const {preview,binding}=page;
  return {reading:compactReadingPreview({dealName:page.dealName,draft:preview.draft,presentation:preview.presentation??null,
    sourceUnits:preview.sourceUnits,revision:preview.revision,viewSelections:preview.viewSelections,
    viewIssues:preview.viewIssues,hideSearch:page.searchAvailable===false,
    demand:{...preview.demand,endpoint:'/api/research/storyline',request_context:page.selection,
      registration_id:binding.registration_id,binding_id:binding.binding_id,...(initialView==='process'?{initial_process_view:page.processSummary}:{})}})};
}

function storyDestination(deal, query, defaultView='timeline') {
  const view=query.view??defaultView;
  if(typeof view!=='string'||view!=='search'&&!Object.hasOwn(VIEW_NAMES,view))return null;
  const page=storyData(deal,'page');
  if(!page||view==='search'&&page.searchAvailable===false)return null;
  const target=new URLSearchParams({deal,section:view==='advisers'?'advisers':'process',view});
  for(const [key,value] of Object.entries(query)) {
    if(key==='deal'||key==='view')continue;
    if(typeof value!=='string'||value.length>300)return null;
    if(key==='event'&&view!=='search'&&page.preview.draft.events.some(row=>row.id===value))target.set(key,value);
    else if(view==='background'&&key==='paragraph'&&/^(?:0|[1-9]\d*)$/.test(value)&&Number(value)<page.preview.demand.source_count)target.set(key,value);
    else if(view==='search'&&searchFields.has(key))target.set(key,value);
    else return null;
  }
  return '/research/seed?'+target;
}

async function redirectStory({req,res,query},defaultView='timeline') {
  res.setHeader('Cache-Control','private, no-store');
  if(await seedAccessStatus(req)!==200||!await eligibleStory(query.deal))return {notFound:true};
  const destination=storyDestination(query.deal,query,defaultView);
  return destination?{redirect:{destination,permanent:false}}:{notFound:true};
}

module.exports={sectionPayload,redirectStory,storyDestination};
