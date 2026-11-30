import {processRecords} from '../../lib/research/process-source-checks';
import {useState} from 'react';
import {LawyerEventBody} from '../../storylines/components/storylines/LawyerEventBody';
import native from '../../storylines/components/storylines/prototype/EventConcepts.module.css';
import {dateLabels,dateValue} from '../../lib/research/seed-deal-sections';
import styles from './PartialProcess.module.css';

const months=['January','February','March','April','May','June','July','August','September','October','November','December'];
const negotiationDates=new Set(['NDA date','Exclusivity start','Exclusivity end']);

function dateParts(label) {
  const iso=/^(\d{4})-(\d\d)(?:-(\d\d))?$/.exec(label);
  if(iso)return {year:iso[1],month:months[Number(iso[2])-1],sort:label};
  const month=months.find(item=>label.startsWith(item+' '));
  const year=label.match(/\b(?:19|20)\d{2}\b/)?.[0];
  if(!month||!year)return {sort:'9999'};
  const day=label.slice(month.length).trim().match(/^\d{1,2}\b/)?.[0]||'01';
  return {month,year,sort:[year,String(months.indexOf(month)+1).padStart(2,'0'),day.padStart(2,'0')].join('-')};
}

function timelineEvent(row) {
  let when,title,kind;
  if(row.category==='Process chronology'){
    const parts=row.label.split(' · ');
    when=parts.shift();title=parts.join(' · ')||'Process observation';kind='Background';
  }else if(row.category==='Bid history'&&dateValue(row.label)){
    when=row.label;title='Reported bid';kind='Bids';
  }else if(negotiationDates.has(row.label)&&dateValue(row.value)){
    when=row.value;title=row.label;kind='Process dates';
  }else return null;
  return {row,when,title,kind,...dateParts(when)};
}

function EventCard({item,previous,selected,onRead,dealName}){
  const {row,when,title,kind,month,year}=item;
  const period=year&&(previous?.month!==month||previous?.year!==year);
  const points=kind==='Process dates'?[]:row.value.split('\n').filter(Boolean).map(text=>({text}));
  return <section className={native.eventRow}>
    <div className={native.date}>
      {period&&<div className={native.periodMarker}><strong>{year}</strong>{month&&<span>{month}</span>}</div>}
      <time>{when}</time>
    </div>
    <button type="button" className={native.eventBox+' '+styles.card+(selected?.id===row.id?' '+native.selected:'')}
      data-event-kind="event" aria-label={when+' · '+title+'. Inspect source'} onClick={()=>onRead(row)}>
      <span aria-hidden="true" className={native.openCue}>›</span>
      <LawyerEventBody card={{kind:'event',title,points}} styles={native} dealName={dealName}/>
    </button>
  </section>;
}

function SourceTable({title,rows,onRead,selected,paired}){
  if(!rows.length)return null;
  return <section className={styles.records}><h3>{title}</h3>
    <dl>{rows.map(row=><div key={row.id}><dt>{row.label}</dt><dd><button type="button"
      aria-label={'Inspect source for '+row.label} aria-pressed={selected?.id===row.id} onClick={()=>onRead(row)}>
      <span>{row.label==='Draft process extraction'?'View source notes':dateLabels.includes(row.label)?dateValue(row.value)||row.value:row.value}</span><b aria-hidden="true">›</b>
    </button>{paired?.has(row.id) && <button type="button" className={styles.extraSource} onClick={()=>onRead(paired.get(row.id))}>
      Additional source record →
    </button>}</dd></div>)}</dl>
  </section>;
}

export default function PartialProcess({rows,all,deal,selected,onRead}){
  const [filter,setFilter]=useState('All events');
  const {records,paired}=processRecords(rows,all);
  const events=records.map(timelineEvent).filter(Boolean).sort((a,b)=>a.sort.localeCompare(b.sort)||a.row.id-b.row.id);
  const kinds=[...new Set(events.map(item=>item.kind))];
  const visible=filter==='All events'?events:events.filter(item=>item.kind===filter);
  const used=new Set(events.map(item=>item.row.id));
  const milestones=all.filter(row=>!used.has(row.id)&&dateLabels.includes(row.label)&&dateValue(row.value))
    .sort((a,b)=>a.value.localeCompare(b.value));
  const milestonesIds=new Set(milestones.map(row=>row.id));
  const summary=records.filter(row=>!used.has(row.id)&&!milestonesIds.has(row.id));
  return <div className={native.root+' '+styles.reader}>
    {kinds.length>1&&<div className={native.filters+' '+styles.filters} role="group" aria-label="Timeline filters">
      <div>{['All events',...kinds].map(kind=><button type="button" key={kind} aria-pressed={kind===filter}
        onClick={()=>setFilter(kind)}>{kind}</button>)}</div>
    </div>}
    {visible.length?<div className={native.timeline+' '+styles.events}>{visible.map((item,index)=>
      <EventCard key={item.row.id} item={item} previous={visible[index-1]} dealName={deal.target} selected={selected} onRead={onRead}/>)}</div>:
      <p className={styles.empty}>No dated negotiations are recorded for this deal.</p>}
    <SourceTable title="Transaction milestones" rows={milestones} selected={selected} onRead={onRead}/>
    <SourceTable title="Process details" rows={summary} paired={paired} selected={selected} onRead={onRead}/>
  </div>;
}
