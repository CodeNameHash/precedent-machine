import PartialProcess from './PartialProcess';
import css from './RegisteredProcessSection.module.css';

function additionalRows(rows,account,view) {
  if(view==='timeline')return rows.filter(row=>row.category==='Process chronology'
    && !row.evidence?.some(entry=>entry.note?.includes(account.revision))
    && !account.draft.events.some(event=>row.label===event.date.label+' · '+event.card.title
      && event.card.points?.map(point=>point.text).join('\n')===row.value));
  if(view==='process')return rows.filter(row=>row.category==='Sale process');
  if(view!=='proposals')return [];
  const eventDates=new Map(account.draft.events.filter(event=>event.date.precision==='DAY').map(event=>[event.id,event.date.start]));
  const stated=new Map();
  for(const value of account.viewSelections?.proposal_chart||[]){
    if(value.currency!=='$'||value.basis!=='PER_SHARE'||value.metric!=='EQUIVALENT'||value.qualifier!=='STATED')continue;
    const day=eventDates.get(value.event_id);
    if(!stated.has(day))stated.set(day,new Set());
    stated.get(day).add(value.value);
  }
  return rows.filter(row=>{
    if(row.category!=='Bid history')return false;
    const values=row.value.split('\n').map(line=>/^(?:Lowest|Highest) bid \(\$\) · ([\d.]+)$/.exec(line));
    return !values.every(match=>match&&stated.get(row.label)?.has(Number(match[1])));
  });
}

export default function RegisteredProcessSources({rows,account,view,onRead,selected}){
  if(!onRead)return null;
  const extra=additionalRows(rows,account,view);
  if(!extra.length)return null;
  if(view==='timeline')return <details className={css.sources}><summary>Additional source observations ({extra.length})</summary>
    <PartialProcess rows={extra} all={[]} deal={{target:account.dealName.split(' / ')[0]}} selected={selected} onRead={onRead}/>
  </details>;
  const process=view==='process';
  const highlights=process?['Parties contacted before signing','First bid to signed price','Bids received']
    .map(label=>extra.find(row=>row.label===label)).filter(Boolean):[];
  return <section className={css.supplement} aria-label={process?'Supplied process figures':'Supplied bid figures'}>
    {highlights.length>0&&<dl className={css.highlights}>{highlights.map(row=><div key={row.id}>
      <dt>{row.label}</dt><dd><button type="button" onClick={()=>onRead(row)} aria-label={'Inspect source for '+row.label}>{row.value}</button></dd>
      <small>{row.sourceId==='workbook'?'Workbook':'Database export'}</small>
    </div>)}</dl>}
    <details className={css.sources}><summary>{process?'Supplied process records':'Additional reported bid figures'} ({extra.length})</summary>
    <p>{process?'Counts and percentages use the definitions in each source record.':'Source records give low and high bid figures by date. The valuation basis for contingent payments is unspecified.'}</p>
    <table><thead><tr><th scope="col">{process?'Process measure':'Reported date or stage'}</th>
      <th scope="col">Recorded value</th><th scope="col">Source</th></tr></thead><tbody>{extra.map(row=><tr key={row.id}>
        <th scope="row">{row.label}</th><td>{row.label==='Draft process extraction'?'Draft source notes':row.value}</td><td><button type="button" aria-pressed={selected?.id===row.id}
          onClick={()=>onRead(row)} title={row.location} aria-label={'Inspect source for '+row.label+' · '+row.location}>
          {row.sourceId==='workbook'?'Workbook':row.sourceId==='backup'?'Database export':row.sourceName||'Source record'}
        </button></td>
      </tr>)}</tbody></table></details></section>;
}
