'use strict';

const {dealParties,presentationPartyName}=require('./presentation-party-name');
const normal=value=>String(value||'').toLocaleLowerCase('en-US').replace(/^the\s+/,'').replace(/\s+/g,' ').trim();
const clean=value=>typeof value==='string'?value.replace(/^(?:representatives|members) (?:of|from) (?:the )?/i,'').trim():'';

function actorName(value,dealLabel) {
  const name=clean(value),{target,buyer}=dealParties(dealLabel);
  if(target&&/^(?:the )?board(?: of directors)?$/i.test(name))return `${target} board`;
  if(target&&/^(?:the )?(?:company|target)(?:['’]s)? board(?: of directors)?$/i.test(name))return `${target} board`;
  if(buyer&&/^(?:the )?parent(?:['’]s)? board(?: of directors)?$/i.test(name))return `${buyer} board`;
  return presentationPartyName(name,dealLabel,{boardAsEntity:false});
}

function recordValue(record) {
  if(record.value)return record.value;
  if(Array.isArray(record.fields))return Object.fromEntries(record.fields);
  return Object.fromEntries(Object.entries(record.fields||{}).filter(([,field])=>field?.status==='STATED')
    .map(([key,field])=>[key,field.value]));
}

function mergeAttributions(rows) {
  const groups=new Map();
  for(const row of rows||[]) {
    const key=`${row.kind}:${row.label}:${normal(row.actor)}`;
    if(!groups.has(key))groups.set(key,{...row,record_ids:[]});
    const selected=groups.get(key);
    selected.record_ids=[...new Set([...selected.record_ids,...(row.record_ids||[])])];
  }
  return [...groups.values()];
}

function recordAttributions(record,{dealLabel='',bidderNames=[]}={}) {
  if(!record||record.coded_search_eligible===false||record.withheld_group_id||record.held_fields?.length
    ||record.status&&record.status!=='STATED')return [];
  const supported=record.source?.some(source=>source.quotation?.trim())
    ||record.references?.some(reference=>reference.record_ref&&reference.source_indices?.length);
  if(!supported)return [];
  const concept=record.record_ref?.concept_id||record.concept_id;
  const value=recordValue(record),{target,buyer}=dealParties(dealLabel);
  let kind,label,rawActor;
  if(concept==='bid.proposal') {
    rawActor=value.bidder;
    const actor=actorName(rawActor,dealLabel),namedTarget=actorName(value.target||target,dealLabel);
    const isTarget=actor&&namedTarget&&normal(actor)===normal(namedTarget);
    kind=isTarget?'target':'bidder';label=isTarget?'Target counterproposal':'Bidder proposal';
  } else if(concept==='negotiation.event') {
    rawActor=value.position_owner;
    const actor=actorName(rawActor,dealLabel);
    if(!actor)return [];
    if(target&&normal(actor)===normal(target)) {kind='target';label='Target position';}
    else if([buyer,...bidderNames].filter(Boolean).some(name=>normal(actorName(name,dealLabel))===normal(actor))) {
      kind='bidder';label='Bidder statement';
    } else {kind='position';label='Stated position';}
  } else if(concept==='governance.decision') {
    rawActor=value.decision_body;
    if(!/\b(?:board|committee)\b/i.test(rawActor||'')||/\bFDA\b|Food and Drug Administration/i.test(rawActor||''))return [];
    kind='board';label='Board assessment / decision';
  } else if(concept==='adviser.advice'||concept==='adviser.opinion') {
    rawActor=value.adviser;
    if(!rawActor)return [];
    if(concept==='adviser.opinion') {
      kind='adviser';label=value.delivery_state==='EXPRESSLY_DELIVERED'?'Adviser opinion':'Adviser opinion status';
    } else if(/^(?:(?:the )?(?:company['’]s|target['’]s) )?management(?: team)?$/i.test(clean(rawActor))) {
      kind='management';label='Management assessment';
    } else {
      kind='adviser';label=/\bmanagement\b/i.test(rawActor)?'Adviser / management assessment':'Adviser advice';
    }
  } else return [];
  const actor=actorName(rawActor,dealLabel);
  if(!actor)return [];
  const ids=record.record_ref?.record_id?[record.record_ref.record_id]
    :(record.references||[]).map(reference=>reference.record_ref?.record_id).filter(Boolean);
  return [{kind,label,actor,record_ids:[...new Set(ids)]}];
}

function claimAttributions(detail,claimId,options={}) {
  return mergeAttributions((detail?.fallback?.owned_records||[]).filter(record=>record.claim_ids?.includes(claimId))
    .flatMap(record=>recordAttributions(record,options)));
}

module.exports={recordAttributions,mergeAttributions,claimAttributions};
