'use strict';

const SECTIONS = Object.freeze(['discussion','advice','decisions','terms','follow_up']);
const id = value => typeof value==='string'&&/^[a-zA-Z0-9][a-zA-Z0-9:_-]{0,159}$/.test(value);
const text = value => typeof value==='string'&&value.trim().length>0&&value.length<=20000;
const optional = value => value===undefined||value===null||typeof value==='string';
const object = value => value!==null&&typeof value==='object'&&!Array.isArray(value);
const date = value => value===null||(typeof value==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(value)
  &&!Number.isNaN(Date.parse(value))&&new Date(value).toISOString().slice(0,10)===value);
function cardWords(value) {
  if(typeof value==='string')return value.trim().split(/\s+/).filter(Boolean).length;
  if(Array.isArray(value))return value.reduce((sum,item)=>sum+cardWords(item),0);
  if(object(value))return Object.entries(value).filter(([key])=>!['kind','source_units','record_ids'].includes(key))
    .reduce((sum,[,item])=>sum+cardWords(item),0);
  return 0;
}

function eventSourceIndices(event) {
  return [...new Set([...(event.source_units||[]),...Object.values(event.card_sources||{}).flat(),
    ...(event.card.kind==='board'?event.card.attendees:[]).flatMap(row=>row.source_units||[]),
    ...({board:['determinations'],proposal:['terms'],nda:[],event:['points']}[event.card.kind]||[])
      .flatMap(key=>(event.card[key]||[]).flatMap(row=>row.source_units||[])),
    ...SECTIONS.flatMap(key=>(event.detail[key]||[]).flatMap(row=>row.source_units||[])),
    ...(event.card_support||[]).flatMap(row=>row.source_units||[]),
    ...(event.related||[]).flatMap(row=>row.source_units||[])])].sort((a,b)=>a-b);
}

function inspectLawyerReadingDraft(draft,sourceCount,{detailWordLimit=5000}={}) {
  if(![5000,15000].includes(detailWordLimit))throw new Error('DETAIL_WORD_LIMIT_INVALID');
  const issues=[];
  const add=(path,message)=>issues.push({path,message});
  const citations=(value,path)=>{
    const valid=Array.isArray(value)&&value.length>0&&new Set(value).size===value.length
      &&value.every(index=>Number.isInteger(index)&&index>=0&&index<sourceCount);
    if(!valid)add(path,'Expected non-empty, unique Background passage indices.');
    return valid;
  };
  if(!Number.isInteger(sourceCount)||sourceCount<1)throw new Error('BACKGROUND_SOURCE_COUNT_REQUIRED');
  if(!object(draft)||draft.schema!=='lawyer-reading-draft/1'||!Array.isArray(draft.events)
    ||draft.events.length===0||draft.events.length>500||!Array.isArray(draft.coverage)
    ||!Array.isArray(draft.limitations)||!draft.limitations.every(text)) {
    return [{path:'draft',message:'Unsupported or incomplete reading draft.'}];
  }
  if(new TextEncoder().encode(JSON.stringify(draft)).length>2000000)return [{path:'draft',message:'Draft exceeds the two-megabyte display limit.'}];
  const ids=new Set();
  const allRecordIds=new Set();
  for(const [index,event] of draft.events.entries()) {
    const base=`events[${index}]`;
    if(!object(event)){add(base,'Expected an event.');continue;}
    if(event.reading_limitations!==undefined&&(!Array.isArray(event.reading_limitations)
      ||!event.reading_limitations.every(text)||new Set(event.reading_limitations).size!==event.reading_limitations.length)) {
      add(base+'.reading_limitations','Expected distinct reading limitations, separate from factual claims.');
    }
    if(!id(event.id)||ids.has(event.id))add(base+'.id','Expected a unique event ID.');
    if(event.timeline_visibility!==undefined&&!['TIMELINE','DETAIL_ONLY'].includes(event.timeline_visibility)) {
      add(base+'.timeline_visibility','Expected explicit summary or detail-only placement.');
    }
    if(id(event.id))ids.add(event.id);
    const timing=event.date;
    if(!object(timing)||!text(timing.label)||!date(timing.start)||!date(timing.end)
      ||!['DAY','RANGE','MONTH','RELATIVE','UNKNOWN'].includes(timing.precision)
      ||(timing.start&&timing.end&&timing.start>timing.end)
      ||(timing.precision==='DAY'&&(!timing.start||timing.end!==timing.start))) {
      add(base+'.date','Expected a valid date or explicitly uncertain date.');
    }
    citations(event.source_units,base+'.source_units');
    const records=new Map();
    if(!object(event.detail))add(base+'.detail','Expected named detail sections.');
    else for(const section of SECTIONS) {
      if(!Array.isArray(event.detail[section])){add(base+'.detail.'+section,'Expected an array.');continue;}
      for(const [i,row] of event.detail[section].entries()) {
        const where=`${base}.detail.${section}[${i}]`;
        if(!object(row)){add(where,'Expected a detail row.');continue;}
        if(!id(row.id)||allRecordIds.has(row.id))add(where+'.id','Expected a unique detail ID.');
        records.set(row.id,{row,section});allRecordIds.add(row.id);
        if(!text(row.topic)||!text(row.text))add(where,'Expected a topic and complete text.');
        citations(row.source_units,where+'.source_units');
      }
    }
    const supportIds=new Set();
    if(Object.hasOwn(event,'card_support')) {
      if(!Array.isArray(event.card_support)||!event.card_support.length)add(base+'.card_support','Expected non-empty card support records.');
      else for(const [i,row] of event.card_support.entries()) {
        const where=`${base}.card_support[${i}]`;
        if(!object(row)){add(where,'Expected a card support record.');continue;}
        if(Object.keys(row).sort().join(',')!=='id,section,source_units,text,topic'
          ||!SECTIONS.includes(row.section)||!text(row.topic)||!text(row.text))add(where,'Expected an exact card support record and detail section.');
        if(!id(row.id)||allRecordIds.has(row.id))add(where+'.id','Expected a unique card support ID.');
        citations(row.source_units,where+'.source_units');
        records.set(row.id,{row,section:row.section});allRecordIds.add(row.id);supportIds.add(row.id);
      }
    }
    const card=event.card;
    if(!object(card)||!['board','proposal','nda','event'].includes(card.kind)||!text(card.title)) {
      add(base+'.card','Expected a supported card with a title.');continue;
    }
    if(!object(event.card_sources))add(base+'.card_sources','Expected field citations.');
    else Object.entries(event.card_sources).forEach(([key,value])=>citations(value,base+'.card_sources.'+key));
    function fieldSource(field){citations(event.card_sources?.[field],base+'.card_sources.'+field);}
    fieldSource('title');
    const cardReferences=new Set(({board:['determinations'],proposal:['terms'],nda:[],event:['points']}[card.kind]||[])
      .flatMap(key=>Array.isArray(card[key])?card[key].flatMap(row=>Array.isArray(row?.record_ids)?row.record_ids:[]):[]));
    for(const ref of supportIds)if(!cardReferences.has(ref))add(base+'.card_support','Every support record must support a timeline card row.');
    function rows(key,requiredSection=null) {
      if(!Array.isArray(card[key])){add(base+'.card.'+key,'Expected card rows.');return;}
      for(const [i,row] of card[key].entries()) {
        const where=`${base}.card.${key}[${i}]`;
        if(!object(row)){add(where,'Expected a card row.');continue;}
        citations(row.source_units,where+'.source_units');
        if(!Array.isArray(row.record_ids)||row.record_ids.length===0
          ||new Set(row.record_ids).size!==row.record_ids.length
          ||row.record_ids.some(ref=>!records.has(ref)||(requiredSection&&records.get(ref).section!==requiredSection))) {
          add(where+'.record_ids','Expected references to this event’s matching detail records.');
        }
        if(key==='terms') {
          if(!text(row.label)||!optional(row.prefix)||!optional(row.emphasis)||!optional(row.text)
            ||!optional(row.previous)||![row.prefix,row.emphasis,row.text].some(text))add(where,'Expected labelled proposal terms.');
        } else if(!text(row.text)||!optional(row.lead))add(where,'Expected complete card text.');
        if(key==='determinations'&&row.condition!==undefined&&row.condition!==null
          &&(!object(row.condition)||row.condition.operator!=='UNLESS'||!text(row.condition.text)))add(where+'.condition','Expected an explicit UNLESS condition.');
      }
    }
    if(card.kind==='board') {
      if(card.summary_label!==undefined&&card.summary_label!=='Key points')add(base+'.card.summary_label','Expected a supported summary label.');
      if(!optional(card.subject)||!optional(card.assessment))add(base+'.card','Invalid Board subject or assessment.');
      if(card.subject)fieldSource('subject');if(card.assessment)fieldSource('assessment');
      if(!Array.isArray(card.attendees))add(base+'.card.attendees','Expected attendees.');
      else card.attendees.forEach((person,i)=>{
        const where=`${base}.card.attendees[${i}]`;
        if(!object(person)||!text(person.role)||!optional(person.name))add(where,'Expected a stated role and optional name.');
        if(object(person))citations(person.source_units,where+'.source_units');
      });
      rows('determinations',card.summary_label==='Key points'?null:'decisions');
    } else if(card.kind==='proposal') {
      if(card.partyLabel!=='FROM'||!text(card.party)||!optional(card.note))add(base+'.card','Expected FROM, proposal origin and optional note.');
      fieldSource('party');if(card.note)fieldSource('note');rows('terms');
      if(card.terms?.length===0&&!require('./title-only-unpriced-proposal').isTitleOnlyProposalDraft(event))
        add(base+'.card.terms','Expected at least one proposal term.');
    } else if(card.kind==='nda') {
      if(!Array.isArray(card.parties)||card.parties.length<2||!card.parties.every(text)
        ||new Set(card.parties).size!==card.parties.length||!optional(card.standstill))add(base+'.card','Expected distinct NDA parties and an explicit or unknown standstill.');
      fieldSource('parties');if(card.standstill)fieldSource('standstill');
    } else {
      rows('points');
      if(card.points?.length===0){
        const title=Array.isArray(card.record_ids)&&card.record_ids.length===1?records.get(card.record_ids[0])?.row:null;
        if(!title||title.text!==card.title||JSON.stringify(title.source_units)!==JSON.stringify(event.card_sources?.title))
          add(base+'.card.points','Expected a source-bound title claim or at least one material point.');
      }
    }
    if(!Array.isArray(event.related))add(base+'.related','Expected related-event links.');
    else {const seenLinks=new Set();event.related.forEach((row,i)=>{
      const where=`${base}.related[${i}]`;
      if(!object(row)||!id(row.event_id)||!['SAME_SUBJECT','CHANGES','FOLLOWS','RESPONDS_TO'].includes(row.relationship)
        ||!text(row.basis)||(Object.hasOwn(row,'orders_events')&&typeof row.orders_events!=='boolean'))add(where,'Expected an explicit related-event link.');
      if(object(row))citations(row.source_units,where+'.source_units');
      const key=JSON.stringify(row);
      if(seenLinks.has(key))add(where,'Duplicate related-event link.');seenLinks.add(key);
    });}
  }
  for(const [i,event] of draft.events.entries())for(const row of Array.isArray(event?.related)?event.related:[]) {
    if(!object(row)||!ids.has(row.event_id)||row.event_id===event.id)add(`events[${i}].related`,'Related event must exist and differ from this event.');
  }
  const coverage=new Map();
  draft.coverage.forEach((row,index)=>{
    if(!object(row)||!Number.isInteger(row.unit)||row.unit<0||row.unit>=sourceCount
      ||coverage.has(row.unit)||!Array.isArray(row.events)||new Set(row.events).size!==row.events.length
      ||row.events.some(ref=>!ids.has(ref))||(!row.events.length&&!text(row.omission_reason))) {
      add(`coverage[${index}]`,'Expected one valid coverage entry or a specific omission reason.');return;
    }
    coverage.set(row.unit,row);
  });
  if(coverage.size!==sourceCount)add('coverage','Every Background passage needs exactly one entry.');
  if(!issues.length)for(const event of draft.events)for(const unit of eventSourceIndices(event)) {
    if(!coverage.get(unit)?.events.includes(event.id))add('coverage',`Passage ${unit} must include ${event.id}.`);
  }
  if(!issues.length) {
    if(draft.events.reduce((sum,event)=>sum+SECTIONS.flatMap(key=>event.detail[key])
      .reduce((total,row)=>total+cardWords(row.text),0),0)>detailWordLimit)add('detail',`Detail text exceeds ${detailWordLimit.toLocaleString('en-US')} words.`);
  }
  return issues;
}

module.exports = {SECTIONS,cardWords,eventSourceIndices,inspectLawyerReadingDraft};
