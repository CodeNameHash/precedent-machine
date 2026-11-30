'use strict';

const DATE_FIELDS=['meeting_date','proposal_date','contact_date','negotiation_date','decision_date','signing_date',
  'engagement_date','event_date','request_date','entered_date','termination_date','authorisation_date','opinion_date','written_opinion_date','advice_date','change_date'];
const TEXT_FIELDS=['disclosed_position','decision_action','description','consideration','subject','agreement_name',
  'request','requested_terms','action','meeting_purpose','purpose'];
const strings=value=>Array.isArray(value)?value.flatMap(strings):typeof value==='string'?[value]:[];
const normal=value=>String(value||'').normalize('NFKC').replace(/[’‘]/g,"'").replace(/\s+/g,' ').trim().toLowerCase();
const identity=fact=>fact.source_record_id||fact.record_id;

function exactDate(value) {
  if(typeof value!=='string')return null;
  let iso=value;
  if(!/^\d{4}-\d{2}-\d{2}$/.test(iso)){
    const match=/^(January|February|March|April|May|June|July|August|September|October|November|December) (\d{1,2}), (\d{4})$/i.exec(value);
    if(!match)return null;
    const month=['january','february','march','april','may','june','july','august','september','october','november','december'].indexOf(match[1].toLowerCase())+1;
    iso=`${match[3]}-${String(month).padStart(2,'0')}-${match[2].padStart(2,'0')}`;
  }
  const date=new Date(iso+'T00:00:00.000Z');
  return Number.isFinite(+date)&&date.toISOString().slice(0,10)===iso?iso:null;
}

function datedTime(value) {
  if(typeof value!=='string')return null;
  const match=/^(\d{4}-\d{2}-\d{2}|[A-Za-z]+ \d{1,2}, \d{4})(?:,?\s+(?:at\s+)?)(\d{1,2}(?::\d{2})?\s*[ap]\.?m\.?(?:\s+(?:Eastern|Central|Mountain|Pacific)(?:\s+(?:Standard|Daylight))?\s+Time|\s+(?:ET|CT|MT|PT|EST|EDT|CST|CDT|MST|MDT|PST|PDT))?)$/i.exec(value.trim());
  return match&&exactDate(match[1])?{date:exactDate(match[1]),time:match[2]}:null;
}

function clock(value) {
  const match=/^(\d{1,2})(?::(\d{2}))?\s*([ap])\.?m\.?(?:\s+(.+))?$/i.exec(String(value||'').replace(/^at\s+/i,'').trim());
  if(!match||+match[1]<1||+match[1]>12||+(match[2]||0)>59)return null;
  const zone=normal(match[4]);
  const zones={'eastern time':'et','eastern standard time':'est','eastern daylight time':'edt',
    'central time':'ct','central standard time':'cst','central daylight time':'cdt',
    'mountain time':'mt','mountain standard time':'mst','mountain daylight time':'mdt',
    'pacific time':'pt','pacific standard time':'pst','pacific daylight time':'pdt'};
  if(zone&&![...Object.keys(zones),...Object.values(zones)].includes(zone))return null;
  return {minutes:(+match[1]%12+(match[3].toLowerCase()==='p'?12:0))*60+(+(match[2]||0)),zone:zones[zone]||zone};
}

function createSourceEventOrder(index) {
  const records=new Map(index.records.map(record=>[record.record_ref.record_id,record]));
  const passages=index.background_passages||[];
  const cache=new Map(),relations=new Map();
  function metadata(record,dateField) {
    const key=record.record_ref.record_id+'|'+(dateField||'');
    if(cache.has(key))return cache.get(key);
    const held=new Set((record.held_fields||[]).map(item=>typeof item==='string'?item:item.field));
    const values=(dateField?[dateField]:DATE_FIELDS).filter(field=>!held.has(field)).map(field=>record.value[field]);
    const dates=[...new Set(values.map(value=>exactDate(value)||datedTime(value)?.date).filter(Boolean))];
    const explicit=(record.explicit_dates||[]).filter(value=>exactDate(value));
    const date=dates.length===1?dates[0]:!dateField&&!dates.length&&explicit.length===1?explicit[0]:null;
    const anchors=[];
    const primary=TEXT_FIELDS.filter(field=>!held.has(field)).flatMap(field=>strings(record.value[field])).map(value=>value.replace(/[.!?;]+$/,'').trim())
      .filter(value=>value.length>=18&&value.split(/\s+/).length>=4);
    for(const source of record.source||[]){
      if(!source.document_id||!source.source_unit_id||!Number.isInteger(source.start_byte)||!Number.isInteger(source.end_byte))continue;
      const passage=passages.find(row=>row.document_id===source.document_id&&row.source_unit_id===source.source_unit_id
        &&row.start_byte<=source.start_byte&&row.end_byte>=source.end_byte);
      if(!passage)continue;
      const bytes=Buffer.from(passage.text);
      if(bytes.subarray(source.start_byte-passage.start_byte,source.end_byte-passage.start_byte).toString()!==source.quotation)continue;
      if(!primary.some(value=>normal(source.quotation).includes(normal(value))))continue;
      let start=bytes.subarray(0,source.start_byte-passage.start_byte).toString().length;
      const end=start+source.quotation.length;
      const leading=source.quotation.match(/^(?:Later (?:that|the same) day|Afterwards?|Subsequently)[\s,:]+/i);
      if(leading)start+=leading[0].length;
      if(!anchors.some(anchor=>anchor.source.evidence_span_id===source.evidence_span_id))anchors.push({passage,source,start,end});
    }
    const times=[];
    const relativeTime=held.has('relative_time')?null:record.value.relative_time;
    for(const value of [...values.map(value=>datedTime(value)?.time),relativeTime]){
      const parsed=clock(value);if(!parsed)continue;
      const compact=text=>normal(text).replace(/\./g,'').replace(/\s+/g,'');
      const sources=anchors.filter(anchor=>compact(anchor.source.quotation).includes(compact(value))
        &&!/\b(?:not|before|after|about|around|approximately|by|until|since|from|between|as of|at least|at most|(?:no )?earlier than|(?:no )?later than|at or before|at or after)\s+(?:at\s+)?\d{1,2}(?::\d{2})?\s*[ap]\.?m\.?/i.test(anchor.source.quotation)
        &&!/\b\d{1,2}(?::\d{2})?\s*[ap]\.?m\.?\s+(?:or (?:earlier|later)|at the (?:earliest|latest))/i.test(anchor.source.quotation)
        &&![...anchor.source.quotation.matchAll(/\b\d{1,2}(?::\d{2})?\s*[ap]\.?m\.?(?:\s+(?:(?:Eastern|Central|Mountain|Pacific)(?:\s+(?:Standard|Daylight))?\s+Time|ET|CT|MT|PT|EST|EDT|CST|CDT|MST|MDT|PST|PDT)\b)?/gi)]
          .some(match=>{const stated=clock(match[0]);return stated?.minutes!==parsed.minutes||stated.zone!==parsed.zone;}));
      if(sources.length)times.push({...parsed,sources:sources.map(anchor=>anchor.source)});
    }
    const distinctTimes=[...new Map(times.map(time=>[time.minutes+'|'+time.zone,time])).values()];
    const result={date,dateLabel:date||values.find(value=>typeof value==='string'&&value.trim())||relativeTime||'Date not stated',
      clock:distinctTimes.length===1?distinctTimes[0]:null,anchors};
    cache.set(key,result);return result;
  }
  const recordFor=fact=>records.get(identity(fact));
  const details=fact=>recordFor(fact)?metadata(recordFor(fact),fact.date_field):{date:fact.date,anchors:[],clock:null};
  const sameEvent=(a,b)=>identity(a)===identity(b)||a.event_id&&a.event_id===b.event_id;
  function relative(a,b) {
    const first=details(a),second=details(b),found=[];
    for(const left of first.anchors)for(const right of second.anchors){
      if(left.passage.passage_id!==right.passage.passage_id||!left.passage.passage_id||left.end>right.start)continue;
      const text=left.passage.text,between=text.slice(left.end,right.start);
      let cue=null,direction=1;
      const then=/^[\s.;,]*(Later (?:that|the same) day|Afterwards?|Subsequently)[\s,:;]*$/i.exec(between);
      if(then)cue=then[1];
      const infix=!/[.!?]\s*$/.test(text.slice(left.start,left.end))&&/^[\s,;]*(before|after|following)\s*$/i.exec(between);
      if(infix){cue=infix[1];direction=/before/i.test(cue)?1:-1;}
      if(!cue&&/^[\s,;]+$/.test(between)){
        const prefix=text.slice(0,left.start).match(/(?:^|[.!?;]\s*)(After|Before|Following)\s*$/i);
        if(prefix){cue=prefix[1];direction=/before/i.test(cue)?-1:1;}
      }
      if(!cue)continue;
      const quoted=text.slice(Math.max(0,left.start-35),right.end);
      if(/\b(?:would|could|might|planned to|expected to|if)\b/i.test(quoted))continue;
      found.push({direction,basis:'SOURCE_RELATIVE',explanation:`The source states “${cue}”.`,sources:[{
        passage_id:left.passage.passage_id,document_id:left.passage.document_id,source_unit_id:left.passage.source_unit_id,
        start_byte:left.passage.start_byte,end_byte:left.passage.end_byte,quotation:left.passage.text}],
        anchorEvidence:[left.source,right.source]});
    }
    return found;
  }
  function compare(a,b) {
    if(sameEvent(a,b))return null;
    const key=identity(a)+'|'+identity(b),prior=relations.get(key);if(prior!==undefined)return prior;
    const first=details(a),second=details(b);
    const proofs=[...relative(a,b),...relative(b,a).map(proof=>({...proof,direction:-proof.direction}))];
    if(first.date&&second.date&&first.date!==second.date)proofs.push({direction:first.date<second.date?1:-1,basis:'CALENDAR_DATE',
      explanation:'The saved events have distinct calendar dates.',sources:[]});
    if(first.date&&first.date===second.date&&first.clock&&second.clock&&first.clock.zone===second.clock.zone
      &&first.clock.minutes!==second.clock.minutes&&first.clock.sources.some(source=>second.clock.sources.some(other=>source.document_id===other.document_id)))
      proofs.push({direction:first.clock.minutes<second.clock.minutes?1:-1,basis:'SOURCE_TIME',
        explanation:'The source states distinct times on the same day.',sources:[...first.clock.sources,...second.clock.sources]});
    const directions=new Set(proofs.map(proof=>proof.direction));
    const result=directions.size===1?proofs.find(proof=>proof.basis!=='CALENDAR_DATE')||proofs[0]:null;
    relations.set(key,result);return result;
  }
  return {metadata,compare,before:(a,b)=>compare(a,b)?.direction===1};
}

module.exports={exactDate,datedTime,createSourceEventOrder};
