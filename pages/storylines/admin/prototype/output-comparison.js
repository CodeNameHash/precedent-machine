import Head from 'next/head';
import Link from 'next/link';
import {useEffect, useRef, useState} from 'react';
import s from '../../../../storylines/components/storylines/prototype/EventConcepts.module.css';
import p from './output-comparison.module.css';
import { storylinesRoot } from '../../../../storylines/lib/root.js';

const methods = {A:'Source-led', B:'Existing extraction', 'C-initial':'Source-led, repeat', 'C-reconcile':'Source-led + extraction check'};
const types = {BOARD_MEETING:'Board meeting', PROPOSAL:'Proposal', NDA:'NDA', PROCESS:'Process', DOCUMENT:'Document', OTHER:'Other event'};
function sourceIndices(event) {
  return [...new Set([...(event.summary || []), ...(event.details || []), ...(event.related || [])]
    .flatMap(row => row.source_units || []))].sort((a,b)=>a-b);
}
function Identity({event}) {
  const kind = event.type==='BOARD_MEETING'?'board':event.type==='NDA'?'nda':'proposal';
  return <div className={s.identityB} data-kind={kind}>
    <div className={s.identityHeading}><strong>{types[event.type] || event.type}</strong></div>
    {event.type==='BOARD_MEETING'&&<div className={s.attendanceStrip}>
      <span>ATTENDEES</span>{event.attendees.map((person,i)=><span className={s.attendeeBadge} key={i}><small>{person.role}</small><b>{person.name}</b></span>)}
      {!event.attendees.length&&<small>Not stated in this draft</small>}
    </div>}
  </div>;
}
function EventBody({event}) {
  if(event.type==='BOARD_MEETING') return <div className={s.unifiedB}><Identity event={event}/><div className={s.unifiedBody}>
    {event.summary.map((row,i)=><div className={s.boardRowB} key={i}><span>{row.label}</span><p>{row.text}</p></div>)}
  </div></div>;
  if(event.type==='PROPOSAL') return <div className={s.unifiedB}><Identity event={event}/><div className={`${s.offerC} ${s.proposalRowsB}`}>
    <header><strong>{event.parties.join(' / ')}</strong></header>
    <dl>{event.summary.map((row,i)=><div className={s.termRow} key={i}><dt>{row.label}</dt><dd>{row.text}</dd></div>)}</dl>
  </div></div>;
  if(event.type==='NDA') return <div className={s.unifiedB}><Identity event={event}/><div className={p.ndaRows}>
    <h3>{event.parties.join(' / ')}</h3>{event.summary.map((row,i)=><div key={i}><small>{row.label}</small><p>{row.text}</p></div>)}
  </div></div>;
  return <div className={s.otherB}><span>{types[event.type] || event.type}</span><div>{event.summary.map((row,i)=><div key={i}>{row.label&&<h3>{row.label}</h3>}<p>{row.text}</p></div>)}</div></div>;
}
export default function OutputComparison({method, result, sources, available}) {
  const events = result?.output?.events || [];
  const [selected,setSelected] = useState(null);
  const [tab,setTab] = useState('Detail');
  const [query,setQuery] = useState('');
  const [kind,setKind] = useState('ALL');
  const [fullSource,setFullSource] = useState(false);
  const [focusedSources,setFocusedSources] = useState(null);
  const [notes,setNotes] = useState({});
  const [notesSaved,setNotesSaved] = useState(true);
  const panel = useRef(null);
  const current = events.find(event=>event.id===selected);
  const shown = events.filter(event=>(kind==='ALL'||event.type===kind)&&JSON.stringify([event.parties,event.attendees,event.summary,event.details]).toLowerCase().includes(query.toLowerCase()));
  function close(){setSelected(null);document.getElementById('pilot-'+selected)?.focus({preventScroll:true});}
  function choose(event){if(!event)return;setSelected(event.id);setTab('Detail');setFocusedSources(null);setFullSource(false);focusPanel();}
  function focusPanel(){requestAnimationFrame(()=>{panel.current?.focus({preventScroll:true});panel.current?.scrollTo({top:0});panel.current?.querySelector('[data-panel-body]')?.scrollTo({top:0});});}
  function showSource(indices){setTab('Source');setFocusedSources(indices);setFullSource(false);focusPanel();}
  function jump(id){const event=events.find(e=>e.id===id);if(!event)return;setKind('ALL');setQuery('');choose(event);focusPanel();requestAnimationFrame(()=>document.getElementById('pilot-'+id)?.scrollIntoView({block:'center'}));}
  function saveNote(text){const next={...notes,[current.id]:text};setNotes(next);try{sessionStorage.setItem('storylines-output-pilot-20260913:'+method,JSON.stringify(next));setNotesSaved(true);}catch{setNotesSaved(false);}}
  useEffect(()=>{setSelected(null);setQuery('');setKind('ALL');try{const saved=JSON.parse(sessionStorage.getItem('storylines-output-pilot-20260913:'+method)||'{}');setNotes(saved&&typeof saved==='object'&&!Array.isArray(saved)?Object.fromEntries(Object.entries(saved).filter(([,value])=>typeof value==='string')):{});setNotesSaved(true);}catch{setNotes({});setNotesSaved(false);}},[method]);
  useEffect(()=>{const handle=e=>{if(e.key==='Escape'&&selected)close();};window.addEventListener('keydown',handle);return()=>window.removeEventListener('keydown',handle);},[selected]);
  useEffect(()=>{if(selected&&!shown.some(e=>e.id===selected))setSelected(null);},[query,kind]);
  const selectedIndices = current ? sourceIndices(current) : [];
  const displayedSources = fullSource ? sources : sources.filter(u=>(focusedSources || selectedIndices).includes(u.index));
  return <div className={`${s.root} ${current?s.withPanel:''}`}>
    <Head><title>Output comparison · Metsera / Pfizer</title></Head>
    <aside className={s.navigation}><div className={s.dealName}>Metsera / Pfizer</div><Link href="/storylines/admin/prototype/lawyer-reading?variant=B">Approved design sample</Link><div className={s.currentNav}>Timeline</div><div className={s.navigationFoot}>LOCAL COMPARISON<br/>Generated drafts</div></aside>
    <main className={s.main}>
      <header className={s.pageHeader}><div><small>BACKGROUND OF THE MERGER</small><h1>Timeline</h1></div><span>{methods[method]}<br/><small>Generated draft, not fact-checked</small></span></header>
      <nav className={p.methods} aria-label="Output methods">{Object.entries(methods).map(([key,label])=><a key={key} href={'?method='+key} aria-current={method===key?'page':undefined}>{label}{!available.includes(key)&&<small>Running / pending</small>}</a>)}</nav>
      {!result?<p role="status">This version is not ready yet. Reload to check its saved result.</p>:<>
        <div className={p.notice}><span>{events.length} events · {result.structural?.summary_words ?? 'Unknown'} summary words</span><details><summary>Test limits and issues</summary><p>All 95 Background passages were supplied. Event coverage and factual accuracy still require inspection. {['B','C-reconcile'].includes(method)?'Existing extraction errors are retained as test input. ':'No existing extraction was supplied to this draft. '}The display does not repair, regroup or reorder the generated result.</p>{(result.output.limitations||[]).map((text,i)=><p key={i}>{text}</p>)}{(result.structural?.issues||[]).map(issue=><p key={issue}>{issue}</p>)}</details></div>
        <div className={s.filters}><div>{[['ALL','All events'],['PROPOSAL','Proposals'],['BOARD_MEETING','Board meetings'],['NDA','NDAs']].map(([value,label])=><button key={value} aria-pressed={kind===value} onClick={()=>setKind(value)}>{label}</button>)}</div><input aria-label="Find in summary and detail" placeholder="Find in summary and detail…" value={query} onChange={e=>setQuery(e.target.value)}/></div>
        <div className={s.timeline}>{shown.map(event=><section className={s.eventRow} key={event.id}>
          <div className={s.date}><time>{event.date.label}</time></div>
          <article id={'pilot-'+event.id} role="button" tabIndex={0} aria-label={`${event.date.label}: ${types[event.type]}, ${event.parties.join(' / ')}. Open event panel`} aria-controls="pilot-panel" aria-expanded={event.id===selected}
            onClick={()=>choose(event)} onKeyDown={e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();choose(event);requestAnimationFrame(()=>panel.current?.focus({preventScroll:true}));}}}
            className={`${s.eventBox} ${event.id===selected?s.selected:''}`} data-event-type={event.type}>
            <span className={s.openCue} aria-hidden="true">›</span><EventBody event={event}/>
          </article>
        </section>)}{!shown.length&&<p>No matching events.</p>}</div>
      </>}
    </main>
    {current&&<aside id="pilot-panel" ref={panel} tabIndex={-1} className={s.panel} aria-label="Event detail">
      <header><small>{current.date.label}</small><button aria-label="Close event panel" onClick={close}>×</button><h2>{types[current.type]}</h2><p>{current.parties.join(' / ')}</p></header>
      <div className={s.panelTabs}>{['Detail','Source','Comments'].map(value=><button key={value} aria-pressed={tab===value} onClick={()=>{setTab(value);setFocusedSources(null);}}>{value}</button>)}</div>
      <div className={s.panelBody} data-panel-body>
        {tab==='Detail'&&<div className={s.structuredDetail}>
          {current.attendees.length>0&&<section><h3>Attendees</h3><dl className={s.attendanceDetail}>{current.attendees.map((person,i)=><div key={i}><dt>{person.role}</dt><dd>{person.name}</dd></div>)}</dl></section>}
          <section><h3>Summary</h3>{current.summary.map((row,i)=><div className={s.topicDetail} key={i}>{row.label&&<h4>{row.label}</h4>}<p>{row.text}</p><button className={s.related} onClick={()=>showSource(row.source_units)}>Source</button></div>)}</section>
          <section><h3>{current.type==='BOARD_MEETING'?'Discussion, advice and decisions':'Terms and context'}</h3>{current.details.map((row,i)=><div className={s.topicDetail} key={i}><h4>{row.topic}</h4><p>{row.text}</p><button className={s.related} onClick={()=>showSource(row.source_units)}>Source</button></div>)}</section>
          {current.related.length>0&&<section><h3>Related events</h3>{current.related.map((link,i)=><div className={s.topicDetail} key={i}><p>{link.basis}</p><button className={s.related} onClick={()=>jump(link.event_id)}>Open {events.find(event=>event.id===link.event_id)?.date.label || 'related event'}</button></div>)}</section>}
        </div>}
        {tab==='Source'&&<><h3>Background of the merger</h3><button className={s.related} onClick={()=>setFullSource(!fullSource)}>{fullSource?'Show cited passages only':'Show full Background'}</button>{displayedSources.map(unit=><section key={unit.index} className={selectedIndices.includes(unit.index)?p.cited:p.source}><h4>Passage {unit.index+1}{selectedIndices.includes(unit.index)?' · cited for this event':''}</h4><blockquote>{unit.text}</blockquote></section>)}</>}
        {tab==='Comments'&&<label>Comment on this draft event<textarea value={notes[current.id]||''} onChange={e=>saveNote(e.target.value)}/><small role="status">{notesSaved?'Kept in this browser tab across reloads and method changes. Not sent to the project or saved permanently. Send feedback in chat to retain it.':'Browser storage is unavailable. Copy this note or send it in chat before leaving.'}</small></label>}
      </div>
    </aside>}
  </div>;
}
export async function getServerSideProps({query,res}) {
  if(process.env.NODE_ENV==='production')return {notFound:true};
  res.setHeader('Cache-Control','private, no-store');
  const fs=await import('node:fs/promises');
  const path=await import('node:path');
  const directory=path.join(storylinesRoot(),'.extract-runs/output-method-pilot-20260913');
  const method=typeof query.method==='string'&&Object.hasOwn(methods,query.method)?query.method:'A';
  const inputs=JSON.parse(await fs.readFile(path.join(directory,'inputs.json'),'utf8'));
  const available=[];
  let result=null;
  for(const key of Object.keys(methods)){
    try{const saved=JSON.parse(await fs.readFile(path.join(directory,key+'.result.json'),'utf8'));available.push(key);if(key===method)result={output:saved.output,structural:saved.structural};}
    catch(error){if(error.code!=='ENOENT')throw error;}
  }
  return {props:{method,result,sources:inputs.source_units.map(({index,text})=>({index,text})),available}};
}
