'use strict';

const {isDeepStrictEqual:equal}=require('node:util');
const review=require('../../server-data/inphi-card-copy-review.json');
const expected=new Map(review.map(row=>[row.event_id,row]));
const fail=()=>{throw Error('INPHI_CARD_COPY_EVIDENCE_CHANGED');};

function inphiEventCardCopy(event) {
  const row=expected.get(event.id);
  if(!row){if(event.card?.kind==='event')fail();return event;}
  if(event.card.kind!=='event'||event.card.title!==row.title
    ||!equal(event.date,row.date)||!equal(event.source_units,row.source_units)
    ||!equal(event.card_sources,row.card_sources)||!Array.isArray(event.card.points)
    ||!equal(event.card.points.slice(0,row.points.length),row.points))fail();
  const display=Object.freeze(row.display_text.map(text=>Object.freeze({text,
    record_ids:Object.freeze([...new Set(row.points.flatMap(point=>point.record_ids))]),
    source_units:Object.freeze([...new Set(row.points.flatMap(point=>point.source_units))])})));
  return Object.freeze({...event,card:Object.freeze({...event.card,display_points:display})});
}

function inphiDraftCardCopy(draft) {
  const ids=new Set(draft.events.map(event=>event.id));
  if(ids.size!==draft.events.length||review.some(row=>!ids.has(row.event_id)))fail();
  return Object.freeze({...draft,events:Object.freeze(draft.events.map(inphiEventCardCopy))});
}

module.exports={inphiEventCardCopy,inphiDraftCardCopy};
