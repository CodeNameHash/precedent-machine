'use strict';
const MONTHS=['January','February','March','April','May','June','July','August','September','October','November','December'];
const monthPattern=MONTHS.join('|');
function date(year,month,day) {
  const value=`${year}-${String(month).padStart(2,'0')}-${String(day).padStart(2,'0')}`;
  return Number.isNaN(Date.parse(value))||new Date(value).toISOString().slice(0,10)!==value?null:value;
}
function fullDates(label) {
  const pattern=new RegExp(`\\b(${monthPattern}) ([0-9]{1,2}), ([0-9]{4})\\b`,'g');
  return [...label.matchAll(pattern)].map(match=>date(match[3],MONTHS.indexOf(match[1])+1,match[2])).filter(Boolean);
}
function explicitRange(label) {
  let match=/^(\d{4}-\d{2}-\d{2}) (?:and|to|through) (\d{4}-\d{2}-\d{2})$/.exec(label);
  let dates=match?[match[1],match[2]]:null;
  if(!dates&&/^(?:Between )?(?:January|February|March|April|May|June|July|August|September|October|November|December) /i.test(label)) {
    const full=fullDates(label);if(full.length===2&&/\b(?:and|to|through)\b/i.test(label))dates=full;
    const compact=new RegExp(`^(${monthPattern}) ([0-9]{1,2}) (?:to|through|and) ([0-9]{1,2}), ([0-9]{4})$`).exec(label);
    if(compact)dates=[date(compact[4],MONTHS.indexOf(compact[1])+1,compact[2]),date(compact[4],MONTHS.indexOf(compact[1])+1,compact[3])];
  }
  return dates&&dates.every(value=>value&&date(...value.split('-'))===value)&&dates[0]<=dates[1]
    ?{start:dates[0],end:dates[1]}:null;
}
function orderLawyerReadingEvents(events,anchorSourceIndices=new Map(),{month_precision_order=false}={}) {
  const prepared=events.map((event,index)=>{
    const range=event.date.start?null:explicitRange(event.date.label);
    const revised=range?{...event,date:{...event.date,...range,precision:'RANGE'}}:event;
    const label=event.date.label;
    const relative=/\b(?:following|after|before|connection with|week of)\b/i.test(label)?fullDates(label)[0]:null;
    const month=month_precision_order?new RegExp(`^(${monthPattern}) ([0-9]{4})$`).exec(label):null;
    const monthKey=month&&Number(month[2])>0?`${month[2]}-${String(MONTHS.indexOf(month[1])+1).padStart(2,'0')}`:null;
    const sourceIndex=anchorSourceIndices.get(event.id)??Math.min(...event.source_units);
    return {event:revised,index,sourceIndex,key:revised.date.start||relative||monthKey||null};
  });
  for(const row of prepared)if(!row.key) {
    // Source order is a display fallback, not a new factual event date.
    const earlier=prepared.filter(other=>other.key&&(other.sourceIndex<row.sourceIndex
      ||other.sourceIndex===row.sourceIndex&&other.index<row.index))
      .sort((a,b)=>b.sourceIndex-a.sourceIndex||b.index-a.index)[0];
    row.key=earlier?.key||'';
  }
  const sorted=prepared.sort((a,b)=>a.key.localeCompare(b.key)||a.sourceIndex-b.sourceIndex||a.index-b.index);
  const result=[];
  for(const key of [...new Set(sorted.map(row=>row.key))]) {
    const pending=sorted.filter(row=>row.key===key),sameDay=new Set(pending.map(row=>row.event.id)),emitted=new Set();
    while(pending.length) {
      const index=pending.findIndex(row=>(row.event.related||[])
        .filter(link=>(link.orders_events??['FOLLOWS','RESPONDS_TO','CHANGES'].includes(link.relationship))&&sameDay.has(link.event_id))
        .every(link=>emitted.has(link.event_id)));
      if(index<0)throw Error('LAWYER_READING_ORDER_RELATIONSHIP_CYCLE');
      const [row]=pending.splice(index,1);emitted.add(row.event.id);result.push(row.event);
    }
  }
  return result;
}
module.exports={explicitRange,orderLawyerReadingEvents};
