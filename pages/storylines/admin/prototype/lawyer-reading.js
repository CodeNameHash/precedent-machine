// Throwaway: compare three reading structures using the same Background-only sample.
import { useEffect, useState } from 'react';
import { useRouter } from 'next/router';
import Head from 'next/head';
import s from './lawyer-reading.module.css';
import EventConcepts from '../../../../storylines/components/storylines/prototype/EventConcepts';
import { storylinesRoot } from '../../../../storylines/lib/root.js';

export default EventConcepts;

const names = { A: 'Editorial timeline', B: 'Structured events', C: 'Reading room' };
const views = ['Timeline', 'Proposals', 'Process', 'Board meetings', 'Documents', 'Advisers'];
const examples = [
  { id:'nda', date:'15 Jan 2025', type:'NDA', party:'Party 1', title:'NDA signed', summary:['No standstill.'], units:[1], detail:'The Background expressly states that none of the listed confidentiality agreements contained standstill provisions.' },
  { id:'jan-proposal', date:'23 Jan 2025', type:'Proposal', party:'Party 1', title:'Non-binding proposal', price:'$21.13', composition:'per share in cash', total:'$2.0bn total', summary:[], units:[2], detail:'The per-share and total values are both disclosed in the Background. Neither is calculated here.', upfront:21.13, cap:21.13, day:23 },
  { id:'jan-board', date:'23 Jan 2025', timing:'Later that day', type:'Board meeting', party:'Party 1', title:'Value and closing certainty insufficient', attendees:['Management'], summary:['Determined to tell Party 1 its proposal was meaningfully insufficient on value and closing certainty.', 'Proceed with the IPO unless the proposal was materially improved.'], units:[4], detail:'Considered the expected IPO valuation of approximately $1.8bn and regulatory clearance timing and non-clearance risk. Following the meeting, Metsera representatives conveyed the Board’s message to Party 1.', themes:['Value', 'Closing certainty'], related:'jan-proposal' },
  { id:'jan-response', date:'24 Jan 2025', type:'Process', party:'Party 1', title:'Party 1 declines to revise at that time', summary:[], units:[5], detail:'This was not an express permanent withdrawal from the process.' },
  { id:'data-room', date:'24 Jan 2025', type:'Diligence', party:'Pfizer', title:'Granted access to Metsera’s virtual data room', summary:[], units:[6], detail:'Diligence requests, meetings and teleconferences continued through 3 June 2025.' },
  { id:'june-proposal', date:'2 Jun 2025', type:'Proposal', party:'Pfizer', title:'Non-binding proposal', price:'$30.00', composition:'per share in cash', summary:[], units:[9], detail:'Pfizer sent this proposal on 2 June. The Board considered it the following day.', upfront:30, cap:30, day:153 },
  { id:'june-board', date:'3 Jun 2025', type:'Board meeting', party:'Pfizer', title:'Seek improvement; keep alternatives open', attendees:['Management'], summary:['Determined to communicate that Pfizer’s proposal was insufficient.', 'Continue engaging Pfizer to improve its proposal and assess other strategic transactions.'], units:[10], detail:'After the meeting, management sent Pfizer a rejection letter stating that the proposal significantly undervalued Metsera. That communication is distinct from the Board’s decision.', themes:['Value', 'Alternatives'], related:'june-proposal' },
  { id:'summer', date:'Summer 2025', type:'Process', party:'Multiple parties', title:'Discussions and further diligence continue', summary:['Metsera, Party 1, Party 2 and Party 5 held discussions alongside further diligence. Pfizer also continued discussions and diligence.'], units:[11], detail:'The source gives a season, not exact start and end dates. No precise interval is inferred.' },
  { id:'aug-signal', date:'Week of 4 Aug', type:'Process', party:'Party 2', title:'Party 2 signals an intended proposal', summary:['Metsera and its advisers encouraged other active parties, including Pfizer and Party 1, to move quickly if they intended to propose.'], units:[12,13], detail:'The original paragraph crosses a source-unit boundary. Its two parts are read together.' },
  { id:'aug-pfizer', date:'11 Aug 2025', type:'Proposal', party:'Pfizer', title:'Non-binding proposal', price:'$34.00', composition:'cash + up to $5.00 cash CVR, per share', summary:['Signing conditional on voting and support agreements from ARCH- and Validae-affiliated holders.'], units:[14,16], detail:'The contingent value right (CVR) is non-tradeable. Payment depends on milestones by specified deadlines. Pfizer said it had significant constraints on offering additional value.', upfront:34, cap:39, day:223 },
  { id:'aug-party2', date:'11 Aug 2025', type:'Proposal', party:'Party 2', title:'Non-binding proposal', price:'$45.00', composition:'cash / stock initially + up to $45.00 cash / stock CVR, per share', summary:['Only willing to engage if Metsera would execute within a short timeframe; requested exclusivity to 9am ET on 15 September.'], units:[14,18], detail:'Both components use an unspecified cash/stock mix. The contingent value right (CVR) depends on clinical-development milestones, with no specified deadlines. Metsera would remain a free-standing business unit. Party 2 said it did not expect to meaningfully improve its terms.', upfront:45, cap:90, day:223 },
  { id:'aug-board', date:'12 Aug 2025', type:'Board meeting', party:'Party 2', title:'CVR protection and exclusivity need work', attendees:['Management', 'Paul, Weiss'], summary:['CVR value required meaningful efforts commitments; clinical-trial risk should be minimised.', 'Termination fee must not deter later bidders; a month of exclusivity was too long, if granted at all.', 'Directed financial advisers to present preliminary analyses the next day.'], units:[19,20,21], detail:'Management, the Board and Paul, Weiss explained a possible tax-deferred structure. Other open terms included CVR deadlines, equity awards and a regulatory exception to the material adverse effect definition. Paul, Weiss reviewed fiduciary duties. Discussion and advice are not separate meetings.', themes:['CVR protection', 'Exclusivity', 'Closing certainty'] },
  { id:'aug-revision', date:'17 Aug 2025', type:'Proposal', party:'Party 2', title:'Revised non-binding proposal', summary:['Changed CVR milestones.', 'Shortened proposed exclusivity to 9am ET on 8 September.'], units:[30,35], detail:'Other terms remained those of the 16 August proposal, reproduced under Source. Milestones: $2.50 first dosing in a registration trial for weekly MET-097i by 31 December 2026; $10 first dosing in a registrational trial for monthly MET-097i by 31 March 2027; $10 first dosing in a registrational trial for a combination product by 31 March 2028; $10 approval of the biologics licence application (BLA) for MET-097i by 31 March 2030; $15 BLA approval for MET-097o by 31 December 2030. These are contingent payments, not guaranteed value.' },
  { id:'final-board', date:'21 Sep 2025', timing:'Final meeting that evening', type:'Board meeting', party:'Multiple parties', title:'Approve Pfizer transaction', attendees:['Management', 'Paul, Weiss', 'Goldman Sachs', 'Guggenheim'], summary:['No realistic prospect of Party 1 increasing value; delay would risk Pfizer not signing.', 'Goldman Sachs and Guggenheim each presented financial analyses and delivered a fairness opinion, subject to stated qualifications.', 'Unanimously approved the agreement and resolved to recommend stockholder adoption.'], units:[89,90,91,92], detail:'This is a separate meeting from the earlier meeting that evening. The Board also approved the voting and support agreements and directed submission of the merger agreement to stockholders. The opinions concern financial fairness and contain assumptions and qualifications; they are not unconditional endorsements of every transaction term.', themes:['Value', 'Signing risk', 'Fairness opinions'] },
];

const documentTurns = [
  {date:'17 Aug–3 Sep',party:'Party 2',title:'Definitive-document drafts exchanged',text:'Metsera, Party 2 and their advisers exchanged drafts. Individual documents, turn dates and changes are not specified.',units:[38]},
  {date:'14–21 Sep',party:'Pfizer',title:'Merger agreement, CVR and support agreements',text:'Paul, Weiss ↔ Wachtell Lipton. Initial positions: no CVR efforts commitment; termination fee of 4% of equity value including cash and CVRs; no regulatory exception to the material adverse effect definition.',units:[69]},
  {date:'18–21 Sep',party:'Party 1',title:'Alternative-structure documentation',text:'Paul, Weiss ↔ Party 1’s counsel. Drafts and negotiations reported; individual turn changes are not specified.',units:[75]},
  {date:'21 Sep',party:'Pfizer',title:'Execution versions shared',text:'$1.5bn CVR spending commitment, subject to exceptions and conditions that end the obligation. Termination fee: 3.7% of equity value based on upfront consideration. Specified material adverse effect exceptions, not further identified in this passage.',units:[82]},
];
function Chip({children, onClick}) { return onClick ? <button className={s.chip} onClick={onClick}>{children}</button> : <span className={s.chip}>{children}</span>; }

function RejectedLawyerReading({events,turns}) {
  const router = useRouter();
  const variant = names[router.query.variant] ? router.query.variant : 'A';
  const [view,setView] = useState('Timeline');
  const [party,setParty] = useState('All parties');
  const [kind,setKind] = useState('All events');
  const [search,setSearch] = useState('');
  const [selected,setSelected] = useState('jan-board');
  const [tab,setTab] = useState('Detail');
  const [opened,setOpened] = useState(null);
  const [comments,setComments] = useState({});
  const [theme,setTheme] = useState('All themes');
  function changeVariant(delta) { const keys=Object.keys(names); router.replace({pathname:router.pathname,query:{variant:keys[(keys.indexOf(variant)+delta+3)%3]}},undefined,{shallow:true}); }
  useEffect(()=>{ const key=e=>{if(e.target.closest('input,textarea,select,[contenteditable]'))return;if(e.key==='ArrowLeft')changeVariant(-1);if(e.key==='ArrowRight')changeVariant(1);};window.addEventListener('keydown',key);return()=>window.removeEventListener('keydown',key); },[variant]);
  const current=events.find(e=>e.id===selected);
  const filtered=events.filter(e=>(party==='All parties'||e.party===party||(e.id==='aug-board'&&party==='Pfizer'))&&(kind==='All events'||e.type===kind)&&(!search||JSON.stringify([e.title,e.summary,e.party]).toLowerCase().includes(search.toLowerCase())));
  useEffect(()=>{if(view==='Timeline'&&filtered.length&&!filtered.some(e=>e.id===selected))setSelected(filtered[0].id);},[party,kind,search,view]);
  function inspect(e,t='Detail') { setSelected(e.id);setTab(t);setOpened(opened===e.id&&tab===t?null:e.id); }
  function jump(id) {setView('Timeline');setParty('All parties');setKind('All events');setSearch('');setTab('Detail');setSelected(id);setOpened(id);setTimeout(()=>document.getElementById(id)?.scrollIntoView({behavior:'smooth',block:'center'}),60);}
  const details = e => <div className={s.detailContent}>
    <div className={s.tabs}>{['Detail','Source','Comments'].map(t=><button key={t} aria-pressed={tab===t} onClick={()=>setTab(t)}>{t}</button>)}</div>
    {tab==='Detail'&&<><p>{e.detail}</p>{e.themes&&<div className={s.tags}>{e.themes.map(t=><Chip key={t} onClick={()=>{setTheme(t);setView('Board meetings');}}>{t}</Chip>)}</div>}{e.related&&<button className={s.textButton} onClick={()=>jump(e.related)}>Open related proposal →</button>}</>}
    {tab==='Source'&&<><p className={s.meta}>Background of the merger · exact saved text</p>{e.sources.map((u,i)=><blockquote key={i}>{u.text}</blockquote>)}</>}
    {tab==='Comments'&&<label className={s.comment}>Design feedback on this event<textarea value={comments[e.id]||''} onChange={ev=>setComments({...comments,[e.id]:ev.target.value})} placeholder="What should be clearer?"/><small>Prototype only. Notes stay in this tab until reload; they are not saved to your review record.</small></label>}
  </div>;
  function eventBody(e) { return <>
    <div className={s.eventHeading}><span className={s.marker} data-type={e.type}/><h3>{e.type==='Board meeting'?'Board meeting':e.title}</h3>{e.type==='NDA'&&<><em>between</em><Chip>Metsera</Chip><em>and</em></>}{e.type==='Proposal'&&<em>from</em>}{e.type!=='Board meeting'&&!e.title.includes(e.party)&&<Chip onClick={()=>{setParty(e.party);setView('Timeline');}}>{e.party}</Chip>}{e.attendees&&<div className={s.attendees}>{e.attendees.map(a=><span key={a}>{a}</span>)}</div>}</div>
    {e.type==='Board meeting'&&<div className={s.boardHeadline}>{variant==='B'&&<small>ASSESSMENT</small>}<strong>{e.title}</strong></div>}
    {e.price&&<div className={s.price}><button onClick={()=>{setView('Proposals');setSelected(e.id);}}>{e.price}</button><span>{e.composition}</span>{e.total&&<small>({e.total})</small>}</div>}
    {e.summary.length>0&&<div className={s.summaryRows}>{variant==='B'&&<small>{e.type==='Board meeting'?'DIRECTION / CONSIDERATIONS':e.type==='Proposal'?'TERMS / CHANGES':'KEY TERM'}</small>}<ul className={s.bullets}>{e.summary.map((line,i)=><li key={i}>{line.includes('unless')?<>{line.split('unless')[0]}<strong>unless{line.split('unless')[1]}</strong></>:line}</li>)}</ul></div>}
  </>; }
  function timeline(rows) { return <div className={s.timeline}>{rows.length===0&&<p>No matching sample events.</p>}{rows.map(e=><section id={e.id} key={e.id} className={`${s.event} ${selected===e.id?s.selected:''}`}><div className={s.date}><time>{e.date}</time>{e.timing&&<small>{e.timing}</small>}<div className={s.actions}>{['Detail','Source','Comments'].map(t=><button key={t} aria-label={`${t}: ${e.date}, ${e.title}`} aria-expanded={variant==='C'?selected===e.id&&tab===t:opened===e.id&&tab===t} onClick={()=>inspect(e,t)}>{t==='Detail'?'Details':t}</button>)}</div></div><div className={s.eventContent}>{eventBody(e)}{variant==='C'&&<button className={s.textButton} onClick={()=>inspect(e)}>Read alongside →</button>}{variant!=='C'&&opened===e.id&&details(e)}</div></section>)}</div>; }
  function proposalView(){
    const rows=events.filter(e=>e.type==='Proposal');const plotted=rows.filter(e=>e.price);
    return <>
      <div className={s.sectionTitle}><h2>Proposal values</h2><span>Disclosed per-share amounts</span></div>
      <div className={s.chart}>
        <svg viewBox="0 0 820 250" role="img" aria-label="Sample disclosed initial and maximum contingent proposal values, with dated event links below.">
          {[0,30,60,90].map(v=><g key={v}><line x1="55" x2="770" y1={210-v*2} y2={210-v*2} stroke="#e0e0e0"/><text x="8" y={215-v*2} fontSize="12">${v}</text></g>)}
          <line x1="448.4" y1="150" x2="644.4" y2="142" stroke="#286fce" strokeWidth="2"/>
          {plotted.map(e=>{const x=20+e.day*2.8+(e.party==='Party 2'?20:0);return <g key={e.id} onClick={()=>jump(e.id)} style={{cursor:'pointer'}}>
            <rect x={x-8} y="20" width="16" height="220" fill="transparent"/>
            <line x1={x} x2={x} y1={210-e.upfront*2} y2={210-e.cap*2} stroke={e.party==='Pfizer'?'#286fce':'#7459a6'} strokeWidth="9" opacity=".3"/>
            <circle cx={x} cy={210-e.upfront*2} r="5" fill={e.party==='Pfizer'?'#286fce':e.party==='Party 1'?'#2f8b7e':'#7459a6'}/>
            <text x={x-18} y="237" fontSize="11">{e.party==='Party 2'?'':e.date.slice(0,6)}</text>
          </g>;})}
        </svg>
        <div className={s.legend}><span>● Party 1</span><span>● Pfizer</span><span>● Party 2</span><small>Solid point: initial consideration. Pale extension: maximum contingent payment, not expected value.</small></div>
        <div className={s.tags}>{plotted.map(e=><button key={e.id} className={s.textButton} onClick={()=>jump(e.id)}>Jump to {e.party}, {e.date} →</button>)}</div>
      </div>
      <p className={s.note}>Party 2’s initial consideration mixes cash and stock. Values are disclosed, not calculated. The 17 August revision is shown below, not plotted without its prior terms.</p>
      {timeline(rows)}
    </>;
  }
  function boardView(){const rows=events.filter(e=>e.type==='Board meeting'&&(theme==='All themes'||e.themes.includes(theme)));return <><div className={s.sectionTitle}><h2>Decisions, themes and attendance</h2></div><div className={s.tags}>{['All themes','Value','Closing certainty','Exclusivity','Fairness opinions'].map(t=><button className={s.chip} aria-pressed={theme===t} key={t} onClick={()=>setTheme(t)}>{t}</button>)}</div>{timeline(rows)}<h2 className={s.sectionTitle}>Attendance in these sample meetings</h2><table className={s.table}><thead><tr><th>Date</th><th>Management</th><th>Legal adviser</th><th>Financial advisers</th></tr></thead><tbody>{rows.map(e=><tr key={e.id}><td>{e.date}</td><td>Present</td><td>{e.attendees.includes('Paul, Weiss')?'Paul, Weiss':'Not stated'}</td><td>{e.attendees.includes('Goldman Sachs')?'Goldman Sachs; Guggenheim':'Not stated'}</td></tr>)}</tbody></table></>;}
  function processView(){return <><h2 className={s.sectionTitle}>Participation and key turns</h2><p className={s.note}>Dated events, not inferred continuous participation. This sample is not the complete process.</p>{['Party 1','Pfizer','Party 2','Multiple parties'].map(p=><div className={s.lane} key={p}><h3>{p}</h3><div>{events.filter(e=>e.party===p&&e.type!=='Board meeting').map(e=><button key={e.id} onClick={()=>jump(e.id)}><small>{e.date}</small><strong>{e.title}</strong></button>)}</div></div>)}</>;}
  function documentsView(){return <><h2 className={s.sectionTitle}>NDAs</h2><table className={s.table}><thead><tr><th>Between Metsera and</th><th>Signed</th><th>Standstill</th><th>Evidence</th></tr></thead><tbody>{[['Pfizer','22 Apr 2024'],['Party 2','10 Oct 2024'],['Party 6','12 Dec 2024'],['Party 1','15 Jan 2025'],['Party 3','16 Apr 2025'],['Party 5','23 Apr 2025'],['Party 4','15 Sep 2025']].map(([p,d])=><tr key={p}><td><Chip>{p}</Chip></td><td>{d}</td><td>No</td><td><button className={s.textButton} onClick={()=>{setTab('Source');setOpened(opened==='nda'?null:'nda');}}>Shared NDA disclosure</button></td></tr>)}</tbody></table>{opened==='nda'&&details(events[0])}<h2 className={s.sectionTitle}>Transaction-document negotiations</h2><p className={s.note}>Reported exchanges, not a reconstruction of unseen redlines. Initial and execution terms can be compared; intervening draft changes are not invented.</p>{turns.map(t=><section className={s.documentTurn} key={t.date+t.party}><div><time>{t.date} 2025</time><Chip>{t.party}</Chip></div><div><h3>{t.title}</h3><p>{t.text}</p><details><summary>Source</summary>{t.sources.map(u=><blockquote key={u.id}>{u.text}</blockquote>)}</details></div></section>)}</>;}
  function adviserView(){return <><h2 className={s.sectionTitle}>Advisers to Metsera</h2><div className={s.adviserMap}><h3>Metsera</h3><div>{[['Paul, Weiss','Legal counsel','Fiduciary duties and proposed terms'],['Goldman Sachs','Financial adviser','Financial analysis and fairness opinion'],['Guggenheim Securities','Financial adviser','Financial analysis and fairness opinion']].map(([name,role,action])=><section key={name}><small>{role}</small><h3>{name}</h3><p>{action}</p><button className={s.textButton} onClick={()=>jump('final-board')}>21 Sep Board meeting →</button></section>)}</div></div><p className={s.note}>Sample: roles and involvement described in the Background. Engagement dates and other clients are not inferred.</p></>;}
  const hasInspector=variant==='C'&&['Timeline','Proposals','Board meetings'].includes(view);
  return <div className={`${s.root} ${s[variant]}`}>
    <Head><title>Three reading designs · Metsera / Pfizer</title></Head>
    <aside className={s.rail}>
      <div className={s.dealName}>Metsera / Pfizer</div>
      <small className={s.railLabel}>DEAL STORYLINES</small>
      <nav>{views.map(v=><button key={v} aria-current={view===v?'page':undefined} onClick={()=>{setView(v);setOpened(null);setTab('Detail');if(v==='Proposals')setSelected('jan-proposal');if(v==='Board meetings')setSelected('jan-board');}}>{v}</button>)}</nav>
      <p>Design review<br/>Background only</p>
    </aside>
    <main className={s.main}>
      <header className={s.header}><div><span className={s.meta}>Metsera / Pfizer</span><h1>{view}</h1></div><span className={s.sample}>Design sample · not the full chronology</span></header>
      {view==='Timeline'&&<div className={s.filters}>
        <input aria-label="Filter sample events" placeholder="Find in this timeline…" value={search} onChange={e=>setSearch(e.target.value)}/>
        <select aria-label="Party" value={party} onChange={e=>setParty(e.target.value)}>{['All parties','Party 1','Party 2','Pfizer','Multiple parties'].map(p=><option key={p}>{p}</option>)}</select>
        <select aria-label="Event type" value={kind} onChange={e=>setKind(e.target.value)}>{['All events','Proposal','Board meeting','NDA','Diligence','Process'].map(t=><option key={t}>{t}</option>)}</select>
        <small>{filtered.length} sample events</small>
      </div>}
      <div className={s.workspace} style={!hasInspector?{display:'block'}:undefined}>
        <div className={s.reading}>{view==='Timeline'?timeline(filtered):view==='Proposals'?proposalView():view==='Board meetings'?boardView():view==='Process'?processView():view==='Documents'?documentsView():adviserView()}</div>
        {hasInspector&&<aside className={s.inspector}>{view==='Timeline'&&!filtered.length?<p>No matching event selected.</p>:<><span className={s.meta}>{current.date}</span><h2>{current.title}</h2>{details(current)}</>}</aside>}
      </div>
    </main>
    {process.env.NODE_ENV!=='production'&&<div className={s.switcher}>
      <button aria-label="Previous design" onClick={()=>changeVariant(-1)}>←</button>
      {Object.entries(names).map(([k,n])=><button key={k} aria-pressed={variant===k} onClick={()=>router.replace({pathname:router.pathname,query:{variant:k}},undefined,{shallow:true})}>{k} <span>{n}</span></button>)}
      <button aria-label="Next design" onClick={()=>changeVariant(1)}>→</button>
    </div>}
  </div>;
}

export async function getServerSideProps() {
  if(process.env.NODE_ENV==='production') return {notFound:true};
  const fs = await import('node:fs/promises');
  const path = await import('node:path');
  const bundle=JSON.parse(await fs.readFile(path.join(storylinesRoot(),'.extract-runs/metsera-phase1c-process/local-source-bundle.json'),'utf8'));
  const attachSources=e=>({...e,sources:(e.id==='aug-revision'?[18,19,27,28,30,35]:e.units).map(i=>({text:bundle.source_units[i].text,id:bundle.source_units[i].source_unit_id}))});
  return {props:{events:examples.map(attachSources),turns:documentTurns.map(attachSources)}};
}
