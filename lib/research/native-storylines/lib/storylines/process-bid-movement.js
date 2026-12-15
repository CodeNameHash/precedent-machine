'use strict';

const {proposalChart}=require('../../../../../storylines/lib/storylines/lawyer-proposal-chart');
const {termText}=require('./negotiation-display');
const YEAR=365*24*60*60*1000;
const {processBidEvidence}=require('../../../../../storylines/lib/storylines/process-bid-evidence');
const {acquisitionProposalScope}=require('../../../../../storylines/lib/storylines/acquisition-proposal-scope');
const {processSequenceBreaks,beforeBreak,afterBreak}=require('../../../../../storylines/lib/storylines/process-bid-sequence');
const {upfrontPrice,upfrontComparable}=require('../../../../../storylines/lib/storylines/process-upfront-price');
function movementEvidence(event){
  const detail=event.preparedDetail,proof=detail?.proposal?.movement_evidence||processBidEvidence(detail);
  return proof?.schema==='process-bid-evidence/1'&&proof.event_id===event.id
    &&proof.reading_revision===detail?.binding?.reading_revision
    &&detail.proposal?.origin?.status==='STATED'&&detail.proposal.origin.is_bidder_proposal===true
    &&detail.proposal.origin.references?.some(ref=>ref.owner_event_id===event.id
      &&ref.record_ref?.record_id===proof.origin_record_id&&ref.record_ref.concept_id==='bid.proposal')?proof:null;
}

function dateBounds(event){
  const timing=event.date;
  if(!['DAY','RANGE'].includes(timing?.precision))return null;
  const parse=value=>typeof value==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(value)
    &&Number.isFinite(Date.parse(value))&&new Date(value).toISOString().slice(0,10)===value?Date.parse(value):NaN;
  const start=parse(timing.start),end=parse(timing.precision==='DAY'?timing.start:timing.end);
  return Number.isFinite(start)&&Number.isFinite(end)&&start<=end?{start,end}:null;
}
const dateOf=event=>dateBounds(event)?.start??NaN;
function money(value,currency='$'){
  return `${currency==='USD'?'$':currency}${currency.length>1&&currency!=='USD'?' ':''}${Number(value).toLocaleString('en-US',{maximumFractionDigits:2,minimumFractionDigits:2})}`;
}
function compatible(left,right){
  return left&&right&&left.basis==='PER_SHARE'&&left.currency===right.currency&&left.basis===right.basis&&left.metric===right.metric
    &&left.metric!=='SOURCE_ADJUSTED_PRICE'&&left.qualifier===right.qualifier&&['STATED','UP_TO'].includes(left.qualifier);
}
function movement(current,previous){
  if(!compatible(current,previous))return null;
  const delta=Number((current.value-previous.value).toFixed(8));
  return {delta,percent:previous.value?delta/previous.value*100:null,currency:current.currency,basis:current.basis,
    label:`${delta<0?'−':'+'}${money(Math.abs(delta),current.currency)} per share`};
}
function primaryPoint(point){
  if(!point)return null;
  if(point.maximum)return {...point.maximum,metric:'MAXIMUM'};
  if(point.equivalent)return {...point.equivalent,metric:'TOTAL'};
  const scoped=(point.scoped||[]).filter(row=>row.range_role==='POINT'&&row.amount_source?.kind==='RESULT');
  const offered=scoped.filter(row=>row.metric==='OFFERED_PRICE');
  if(offered.length===1)return {...offered[0],metric:'TOTAL'};
  const adjusted=scoped.filter(row=>row.metric==='SOURCE_ADJUSTED_PRICE');
  if(adjusted.length===1)return adjusted[0];
  if(point.initial)return {...point.initial,metric:'UPFRONT'};
  return null;
}

function ownedConsideration(event){
  const detail=event.preparedDetail,field=detail?.proposal?.current?.consideration,origin=detail?.proposal?.origin;
  if(detail?.schema!=='combined-event-detail/1'||detail.event?.event_id!==event.id||!detail.binding?.reading_revision
    ||origin?.status!=='STATED'||origin.is_bidder_proposal!==true||field?.status!=='STATED'||typeof field.value!=='string'
    ||!field.references?.length)return null;
  const owned=field.references.every(ref=>ref.owner_event_id===event.id&&ref.record_ref?.concept_id==='bid.proposal'
    &&ref.source_indices?.length&&ref.evidence_span_ids?.length&&origin.references?.some(other=>other.owner_event_id===event.id
      &&other.record_ref?.concept_id==='bid.proposal'&&other.record_ref.record_id===ref.record_ref.record_id
      &&ref.source_indices.every(index=>other.source_indices?.includes(index))
      &&ref.evidence_span_ids.every(id=>other.evidence_span_ids?.includes(id))));
  return owned?{text:field.value,source_units:[...new Set(field.references.flatMap(ref=>ref.source_indices))]}:null;
}

function statedTotal(event){
  const field=event.preparedDetail?.proposal?.current?.consideration;
  const terms=field?[ownedConsideration(event)].filter(Boolean):(event.card?.terms||[])
    .filter(term=>/^(?:Consideration|Total value|Per-share equivalent)$/i.test(term.label)
      &&term.source_units?.length&&term.record_ids?.length);
  if(terms.length!==1)return null;
  const term=terms[0],text=termText(term).replace(/,?\s+with no contingent value rights or other contingent consideration\.?\s*$/i,'');
  if(/approximately|approx\.|about |up to |between |at least |at most |\b(?:less|more|greater|higher|lower)\s+than\b|\b(?:below|above|under|over)\s+\$|[<>≤≥]\s*\$?\d|\b(?:maximum|minimum|ceiling|floor|bound|unvalued|unquantified)\b|contingent|\bCVR\b|\brange\b|\beither\b|\bnot\b|previously|initially/i.test(text))return null;
  const cashMatches=[...text.matchAll(/\$([\d,]+(?:\.\d+)?) (?:in )?cash per Share\b/gi)];
  const paymentText=text.replace(/\b(?:acquir(?:e|ing)|for)\s+(?:all|100%)\s+(?:of\s+)?(?:the\s+)?(?:[A-Za-z][\w’'-]*\s+){0,4}capital stock(?:\s+of\s+[A-Za-z][\w’'-]*)?/gi,'');
  if(cashMatches.length&&/\bstock\b|\bCVR\b|\bcontingent\b/i.test(paymentText))return null;
  const matches=[...text.matchAll(/\$([\d,]+(?:\.\d+)?)\s+per\s+(?:[A-Za-z][\w’'-]*\s+)?share\b/gi),...cashMatches];
  if(matches.length!==1)return null;
  const match=matches[0],before=text.slice(0,match.index),after=text.slice(match.index+match[0].length);
  const paymentTail=after.replace(/\b(?:all\s+(?:of\s+the\s+)?)?issued\s+and\s+outstanding\s+shares\b/gi,'');
  if(cashMatches.length&&/\band\b.*\bshares?\b/i.test(paymentTail))return null;
  if(!/^\s*:/.test(after)&&/\b(?:and|plus|with)\s+(?:an?\s+)?(?:stock|share)\s+(?:consideration|component|payment)\b/i.test(after)
    &&(/\bcash\s+(?:consideration|component|payment)\s+of\s*$/i.test(before)||/^\s+(?:in\s+)?cash\b/i.test(after)))return null;
  if(/(?:\d\s*[-–−]\s*|\$[\d,.]+\s+(?:to|or)\s*)$/.test(before)
    ||/^\s*(?:to|or|[-–−])\s*\$?\d/.test(after)
    ||/\bplus\b|\band\s+\d+(?:\.\d+)?\s+(?:[A-Za-z][\w’'-]*\s+)?shares\b/i.test(after)&&!/^\s*:/.test(after))return null;
  const value=Number(match[1].replace(/,/g,''));
  if(!Number.isFinite(value)||value<=0)return null;
  return {value,currency:'$',basis:'PER_SHARE',metric:'TOTAL',qualifier:'STATED',
    ...(cashMatches.length||/^\s+in cash\b/i.test(after)?{form:'cash'}:{}),
    label:`${money(value)} per share`,source_units:term.source_units};
}

function sequenceStart(events){
  let start=0,end=dateBounds(events[0]||{})?.end;
  for(let index=1;index<events.length;index++){
    const next=dateBounds(events[index]);
    if(next.start-end>=YEAR)start=index;
    end=Math.max(end,next.end);
  }
  return start;
}

function sourceOrderedAdditions(current,undated,scope){
  if(!current.length)return [];
  const known=current.map(event=>movementEvidence(event));
  if(known.some(proof=>!proof)||new Set(known.map(proof=>proof.document_id)).size!==1
    ||known.some((proof,index)=>index&&proof.start_byte<known[index-1].end_byte))return [];
  const last=known.at(-1),candidates=undated.map(event=>({event,proof:movementEvidence(event)}))
    .filter(({event,proof})=>['UNKNOWN','RELATIVE'].includes(event.date?.precision)&&proof
      &&proof.document_id===last.document_id
      &&((proof.change?.type==='INCREASE'&&proof.start_byte>=last.end_byte)
        ||(scope&&proof.document_id===scope.document_id&&proof.single_source&&proof.consideration_bound
          &&proof.start_byte>=scope.start_byte&&proof.end_byte<=scope.end_byte))
      &&!known.some(other=>proof.start_byte<other.end_byte&&proof.end_byte>other.start_byte))
    .sort((a,b)=>a.proof.start_byte-b.proof.start_byte);
  if(candidates.some((row,index)=>index&&row.proof.start_byte<candidates[index-1].proof.end_byte))return [];
  return candidates.map(row=>row.event);
}

function bidderMovement({events,bidderEvents,parties,targetName,chartRows,partyName=value=>value}){
  const sequenceBreaks=events.flatMap(event=>processSequenceBreaks(event).map(boundary=>({...boundary,event})));
  const dated=bidderEvents.filter(event=>Number.isFinite(dateOf(event))).sort((a,b)=>dateOf(a)-dateOf(b));
  const cutoff=dateOf(dated[sequenceStart(dated)]||{});
  const scopeProofs=dated.slice(sequenceStart(dated)).map(event=>movementEvidence(event));
  const sourceScope=scopeProofs.length&&scopeProofs.every(Boolean)
    &&new Set(scopeProofs.map(proof=>proof.document_id)).size===1?{
      document_id:scopeProofs[0].document_id,start_byte:Math.min(...scopeProofs.map(proof=>proof.start_byte)),
      end_byte:Math.max(...scopeProofs.map(proof=>proof.end_byte))}:null;
  const points=Array.isArray(chartRows)?proposalChart(events,targetName,chartRows).points:[];
  const byEvent=new Map(points.map(point=>[point.eventId,point]));
  const suppliedIds=new Set((chartRows||[]).map(row=>row.event_id));
  const amount=event=>{
    if(acquisitionProposalScope(event,event.preparedDetail?.binding?.reading_revision).kind==='OWNERSHIP_ONLY')return null;
    const value=suppliedIds.has(event.id)?primaryPoint(byEvent.get(event.id)):movementEvidence(event)?.price||statedTotal(event);
    return value?.basis==='PER_SHARE'?value:null;
  };
  return parties.map(party=>{
    const all=bidderEvents.filter(event=>partyName(event.preparedDetail?.proposal?.origin?.actor||event.card.party)===party);
    const boundaries=sequenceBreaks.filter(boundary=>partyName(boundary.actor)===party
      &&all.some(event=>beforeBreak(event,boundary))&&all.some(event=>afterBreak(event,boundary)));
    const earlierIds=new Set(all.filter(event=>boundaries.some(boundary=>beforeBreak(event,boundary))).map(event=>event.id));
    const eligible=all.filter(event=>!earlierIds.has(event.id));
    const candidates=eligible.filter(event=>Number.isFinite(dateOf(event))&&dateOf(event)>=cutoff).sort((a,b)=>dateOf(a)-dateOf(b));
    const active=candidates.slice(sequenceStart(candidates));
    const unordered=active.filter(event=>event.date.precision==='RANGE'&&active.some(other=>{
      if(other.id===event.id)return false;
      const left=dateBounds(event),right=dateBounds(other);
      return left.start<=right.end&&right.start<=left.end;
    }));
    const unorderedIds=new Set(unordered.map(event=>event.id));
    const datedCurrent=active.filter(event=>!unorderedIds.has(event.id));
    const sourceTail=unordered.length?[]:sourceOrderedAdditions(datedCurrent,eligible.filter(event=>!Number.isFinite(dateOf(event))),sourceScope);
    const current=sourceTail.length?[...datedCurrent,...sourceTail].sort((a,b)=>movementEvidence(a).start_byte-movementEvidence(b).start_byte):datedCurrent;
    const sourceTailIds=new Set(sourceTail.map(event=>event.id));
    const activeIds=new Set(active.map(event=>event.id));
    const earlier=all.filter(event=>earlierIds.has(event.id)||Number.isFinite(dateOf(event))&&!activeIds.has(event.id)).sort((a,b)=>dateOf(a)-dateOf(b));
    const undated=eligible.filter(event=>(!Number.isFinite(dateOf(event))&&!sourceTailIds.has(event.id))||unorderedIds.has(event.id));
    const steps=current.map((event,index)=>{
      const value=amount(event),prior=index?amount(current[index-1]):null;
      const upfront=upfrontPrice(ownedConsideration(event)),priorUpfront=index?upfrontPrice(ownedConsideration(current[index-1])):null;
      const orderUncertain=index>0&&unordered.some(other=>dateBounds(other).start<=dateBounds(event).end
        &&dateBounds(other).end>=dateBounds(current[index-1]).start);
      return {event,value,priorEvent:current[index-1]||null,prior,change:index&&!orderUncertain?movement(value,prior):null,
        upfront,priorUpfront,upfrontChange:index&&!orderUncertain&&upfrontComparable(upfront,priorUpfront)?movement(upfront,priorUpfront):null,
        sourceOrderOnly:sourceTailIds.has(event.id),statedIncrease:movementEvidence(event)?.change||null};
    });
    const first=steps[0]||null,last=steps.at(-1)||null;
    const priced=steps.filter(step=>step.value&&compatible(step.value,first?.value));
    const lastPriced=priced.at(-1)||null;
    const increases=steps.filter(step=>step.change?.delta>0);
    const unquantifiedIncreases=steps.filter(step=>step.priorEvent&&!step.value&&step.statedIncrease?.type==='INCREASE'
      &&/\b(?:increase[ds]?|rais(?:e[ds]?|ing)|improve[ds]?)\s+(?:its|their)\s+(?:(?:proposed|purchase)\s+)*(?:offer|proposal|bid|price)\b/i.test(step.statedIncrease.description||'')
      &&movementEvidence(step.event)?.amount_not_stated);
    const uncompared=steps.slice(1).filter(step=>!step.change).length;
    const upfront=steps.some(step=>step.upfront)?{first:first?.upfront||null,latest:last?.upfront||null,
      change:!unordered.length&&upfrontComparable(last?.upfront,first?.upfront)?movement(last.upfront,first.upfront):null,
      increaseCount:steps.filter(step=>step.upfrontChange?.delta>0).length,
      decreaseCount:steps.filter(step=>step.upfrontChange?.delta<0).length,
      uncomparedCount:steps.slice(1).filter(step=>!step.upfrontChange).length,
      separate:steps.some(step=>step.upfront&&(!step.value||step.value.metric!=='TOTAL'||step.value.value!==step.upfront.value))}:null;
    return {party,bids:current.length,allBids:all.length,first:first?.value||null,latest:last?.value||null,
      firstEvent:first?.event||null,lastEvent:last?.event||null,lastPriced,
      change:unordered.length?null:movement(last?.value,first?.value),pricedChange:unordered.length?null:movement(lastPriced?.value,first?.value),
      increases,upfront,unquantifiedIncreases,sourceOrdered:sourceTail.length>0,uncompared,steps,earlier:earlier.map(event=>({event,value:amount(event)})),undated,boundaries,
      orderingUncertain:unordered.length>0,delta:unordered.length?null:movement(last?.value,first?.value)?.delta??null};
  });
}

module.exports={bidderMovement,statedTotal,primaryPoint,compatible,movement,money};
