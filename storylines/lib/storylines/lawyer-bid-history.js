'use strict';

function buildBidHistory(event,events,process=[]) {
  if(event.card.kind!=='proposal')return null;
  const lanes=process.filter(lane=>lane.event_ids.includes(event.id));
  const own=lanes.find(lane=>lane.party===event.card.party);
  const lane=own||(lanes.length===1?lanes[0]:null);
  if(!lane)return null;
  const members=new Set(lane.event_ids);
  const selected=events.filter(row=>members.has(row.id)&&(row.card.kind==='proposal'||row.card.kind==='board'
    ||row.related?.some(link=>link.relationship==='RESPONDS_TO'&&members.has(link.event_id))));
  return {party:lane.party,events:selected.map(row=>({id:row.id,date:row.date,card:row.card,
    card_sources:row.card_sources,source_units:row.source_units}))};
}

module.exports={buildBidHistory};
