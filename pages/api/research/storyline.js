import { seedAccessStatus } from '../../../lib/research/seed-access';
import { storyData, selectedDeal, searchEvents, eligibleStory } from '../../../lib/research/native-story';
import { parseDemandQuery } from '../../../lib/research/native-storylines/lib/server/parse-demand-query';
import { READING_DEMAND_MAX_BYTES } from '../../../storylines/lib/storylines/lawyer-reading-demand-contract';

export default async function handler(req,res) {
  res.setHeader('Cache-Control','private, no-store');
  const access=await seedAccessStatus(req);
  if(access!==200) return res.status(access).json({error:'Owner access required.'});
  if(req.method!=='GET')return res.status(405).setHeader('Allow','GET').end();
  if(req.query.mode==='page') {
    const {deal,kind}=req.query;
    if(!['reading','search'].includes(kind)||!await eligibleStory(deal))return res.status(404).json({error:'Reading unavailable.'});
    const payload=require('../../../lib/research/registered-process-section').sectionPayload(deal,kind==='search',req.query.initial);
    return payload?res.json(payload):res.status(404).json({error:'Reading unavailable.'});
  }
  const {selection_kind,registration_key,transaction_id,reading_revision,...input}=req.query;
  const deal=selectedDeal({selection_kind,registration_key,transaction_id,reading_revision});
  if(!await eligibleStory(deal))return res.status(404).json({error:'Reading unavailable.'});
  let query;
  try {query=parseDemandQuery(input);} catch {return res.status(400).json({error:'Invalid reading request.'});}
  const page=storyData(deal,'page'), {binding}=page;
  if(query.revision!==binding.reading_revision || query.preview_id!==binding.preview_id)
    return res.status(409).json({error:'Reading version changed.'});
  const data=storyData(deal,'detail');
  const common={schema:page.preview.demand.schema,revision:query.revision,preview_id:query.preview_id,mode:query.mode,registration_id:binding.registration_id,binding_id:binding.binding_id};
  let body;
  switch(query.mode){
    case 'view': body=data.views[query.view]; break;
    case 'events': {
      const events=query.event_ids.map(id=>data.events[id]);
      if(events.every(Boolean))body={...common,events};
      break;
    }
    case 'sources': {
      const sources=query.indices.map(index=>data.sourceUnits[index]);
      if(sources.every(Boolean))body={...common,all:false,source_units:sources};
      break;
    }
    case 'background': {
      const paragraph=data.paragraphs[query.index];
      if(paragraph)body={...common,index:query.index,paragraph,availability:'SAVED_BASIS'};
      break;
    }
    case 'search': body={...common,...searchEvents(query,page,data.events)}; break;
  }
  if(!body)return res.status(404).json({error:'This saved reading item is unavailable.'});
  if(Buffer.byteLength(JSON.stringify(body))>READING_DEMAND_MAX_BYTES)return res.status(413).json({error:'This saved detail exceeds the display limit.'});
  return res.status(200).json(body);
}
