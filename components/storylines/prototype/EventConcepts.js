import {useEffect, useRef, useState} from 'react';
import {useRouter} from 'next/router';
import Head from 'next/head';
import Link from 'next/link';
import s from './EventConcepts.module.css';
import {LawyerEventBody} from '../LawyerEventBody';

const concepts={A:'Offer & decision',B:'Decision first',C:'Annotated file'};
const boardContent={
  'jan-board':{subject:'Party 1 proposal',assessment:'Value and closing certainty meaningfully insufficient',action:'Inform Party 1: Metsera would proceed with its IPO',condition:'unless the proposal materially improved',notes:['Value and closing certainty meaningfully insufficient.','Inform Party 1: Metsera would proceed with its IPO unless the proposal materially improved.']},
  'june-board':{subject:'Pfizer proposal',assessment:'Proposal insufficient',action:'Seek an improved Pfizer proposal',secondary:'Continue assessing other strategic transactions.',notes:['Communicate that Pfizer’s proposal was insufficient.','Keep engaging Pfizer for improvement and assess other opportunities.']},
  'aug-board':{subject:'Pfizer and Party 2 proposals',assessment:'Party 2: CVR protections and exclusivity need work',action:'Obtain preliminary financial analyses the next day',secondary:'Meaningful CVR efforts commitments needed. A month of exclusivity was too long, if granted at all.',notes:['Party 2’s unusually large CVR component needed meaningful efforts commitments; minimise clinical-trial risk.','Termination fee must not deter later bidders; a month of exclusivity was too long, if granted at all.','Advisers to present preliminary analyses the next day before next steps.']},
  'final-board':{subject:'Pfizer transaction',assessment:'Further delay risked losing Pfizer; no realistic prospect of a Party 1 increase',action:'Unanimously approved the agreement and resolved to recommend stockholder adoption',secondary:'Goldman Sachs and Guggenheim each presented analyses and a fairness opinion, subject to stated qualifications.',notes:['No realistic prospect of a Party 1 increase; delay risked Pfizer not signing.','Both advisers presented financial analyses and fairness opinions, subject to stated assumptions and qualifications.','Unanimously approved the agreement and resolved to recommend stockholder adoption.']},
};
const proposalChanges=[
  ['Upfront consideration','$45 per share; unspecified cash / stock mix','$47.50 per share in Party 2 stock','15 Aug'],
  ['Contingent consideration','Up to $45 per share; unspecified cash / stock mix','Up to $47.50 per share in Party 2 stock','15 Aug'],
  ['Maximum, including CVR','Up to $90 per share','Up to $95 per share','15 Aug'],
  ['CVR milestones','Clinical milestones; no specific deadlines','Five specified milestones with deadlines through December 2030','Deadlines mentioned 15 Aug; revised schedule 17 Aug'],
  ['Requested exclusivity','Through 9am ET, 15 September','Through 9am ET, 8 September','17 Aug'],
  ['Metsera termination fee','3.9% of “fully diluted equity value to be paid”','3.7% of fully diluted equity value based on upfront consideration','16 Aug'],
  ['Regulatory MAE exception','Not included','Expected, subject to completion of confirmatory due diligence','16 Aug'],
];
const milestoneSchedule=[
  ['$2.50','Weekly MET-097i: first dosing in a registration trial','31 Dec 2026'],
  ['$10.00','Monthly MET-097i: first dosing in a registrational trial','31 Mar 2027'],
  ['$10.00','Combination product: first dosing in a registrational trial','31 Mar 2028'],
  ['$10.00','MET-097i: biologics licence application approval','31 Mar 2030'],
  ['$15.00','MET-097o: biologics licence application approval','31 Dec 2030'],
];
const meetingDetail={
  'jan-board':{discussion:[['IPO alternative','The planned early-February IPO was expected to value Metsera at approximately $1.8bn.'],['Closing certainty','A Party 1 transaction raised concerns about the time required for regulatory clearance and the possibility of not obtaining it.']],decisions:['Inform Party 1 that its proposal was meaningfully insufficient on value and closing certainty.','Metsera would proceed with its IPO unless the proposal was materially improved.'],following:'Metsera representatives subsequently conveyed the Board’s message to Party 1.'},
  'june-board':{discussion:[['Pfizer’s 2 June proposal','The Board considered the proposal insufficient.']],decisions:['Communicate that the proposal was insufficient.','Continue engaging Pfizer to improve its proposal.','Continue assessing other strategic opportunities.'],following:'Management sent Pfizer a rejection letter stating that the proposal significantly undervalued Metsera.'},
  'aug-board':{discussion:[['CVR protection','The unusually large contingent component required meaningful efforts commitments, including employee incentives and retention. Clinical-trial risk should be minimised.'],['Other Party 2 terms','Open points included CVR deadlines, equity awards, a regulatory exception to the material adverse effect definition and a 3.9% termination fee. The fee must not deter later bidders.'],['Exclusivity','A month was longer than the Board was prepared to agree to, if it granted exclusivity at all.'],['Possible tax deferral','Management, the Board and Paul, Weiss explained that Party 2 stock and the CVR could be structured for tax-deferred receipt.']],advice:[['Paul, Weiss','Reviewed fiduciary duties, including in relation to granting exclusivity.']],decisions:['Directed financial advisers to present preliminary financial analyses the next day, before the Board determined next steps.']},
  'final-board':{discussion:[['Further Party 1 improvement','No realistic prospect of an increase. Even if one were possible, the delay would create significant risk that Pfizer would not sign.']],advice:[['Goldman Sachs','Presented its financial analysis and delivered an oral fairness opinion, confirmed in writing.'],['Guggenheim Securities','Presented its financial analysis and delivered an oral fairness opinion, confirmed in writing.']],qualification:'Both opinions addressed financial fairness to Metsera stockholders other than Pfizer and its affiliates, subject to their stated assumptions and qualifications.',decisions:['Unanimously found the merger agreement and transactions fair and in the best interests of Metsera and its stockholders.','Approved the merger agreement and the voting and support agreements.','Directed submission of the merger agreement to stockholders and resolved to recommend adoption and approval.']},
};
function Icon({kind}){return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">{kind==='board'?<><path d="M6 13h12v7H6zM3 11h18"/><circle cx="7" cy="5" r="2"/><circle cx="17" cy="5" r="2"/><path d="M3 11V9h8v2m2 0V9h8v2"/></>:kind==='proposal'?<><path d="M5 3h14v18H5zM8 7h8M8 17h8M8 11h3m2 3h3"/></>:<><path d="M6 2h9l4 4v16H6zM14 2v5h5M9 11h7M9 14h7M9 18h4"/></>}</svg>;}
function Chevron(){return <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true"><path d="m7 4 6 6-6 6"/></svg>;}
function Party({children}){return <span className={s.party}>{children}</span>;}
function economics(e){return {initial:e.id==='aug-revision'?'$47.50':e.price,form:e.id==='aug-revision'?'Party 2 stock':e.id==='aug-party2'?'cash / stock':'cash',cvr:e.id==='aug-revision'?'$47.50':e.id==='aug-pfizer'?'$5.00':e.id==='aug-party2'?'$45.00':null,total:e.total?.replace(' total','')};}
function Conditions({e}){return e.summary.length?<div className={s.conditions}><small>{e.id==='aug-revision'?'CHANGED TERMS':'PROPOSAL TERMS'}</small>{e.summary.map((x,i)=><p key={i}>{x}</p>)}</div>:null;}
function Attendees({e}){return <span className={s.attendees}>{e.attendees?.join(' · ')}</span>;}

function ConceptA({e}){
  if(e.type==='NDA')return <div className={s.agreementA}><div className={s.agreementCaption}><Icon kind="nda"/><span>NDA signed</span></div><div className={s.counterparties}><Party>Metsera</Party><span className={s.agreementLine}/><Party>{e.party}</Party></div><div className={s.agreementTerm}>No standstill</div></div>;
  if(e.type==='Proposal') {const x=economics(e);return <div className={s.offerA}><header><Party>{e.party}</Party><span>{e.title}</span></header>{x.initial?<div className={s.equation}><div><strong>{x.initial}</strong><span>{x.form} per share</span></div>{x.cvr&&<><b className={s.plus}>+</b><div className={s.contingent}><small>UP TO</small><strong>{x.cvr}</strong><span>{x.form} CVR per share</span></div></>}{x.total&&<div className={s.total}><b>{x.total}</b><span>total consideration</span></div>}</div>:<div className={s.revisionTitle}>CVR milestones and exclusivity revised</div>}<Conditions e={e}/></div>;}
  if(e.type==='Board meeting'){const b=boardContent[e.id];return <div className={s.boardA}><header><Icon kind="board"/><span>Board meeting</span><Attendees e={e}/></header><div className={s.boardDecisionA}><div className={s.assessmentA}><small>{b.subject}</small><p>{b.assessment}</p></div><div className={s.directionA}><small>{e.id==='final-board'?'BOARD DECISION':'BOARD DIRECTION'}</small><strong>{b.action}</strong>{b.condition&&<div className={s.unlessA}><b>UNLESS</b><span>{b.condition.replace('unless ','')}</span></div>}{b.secondary&&<p>{b.secondary}</p>}</div></div></div>;}
  return <div className={s.other}><small>{e.type} · {e.party}</small><h3>{e.title}</h3>{e.summary.map((x,i)=><p key={i}>{x}</p>)}</div>;
}

function Attendance({e,full=false}){
  const groups=[['Management',e.attendees.includes('Management')?'Present':null],['Legal adviser',e.attendees.includes('Paul, Weiss')?'Paul, Weiss':null],['Financial advisers',e.attendees.filter(x=>['Goldman Sachs','Guggenheim'].includes(x)).join(' + ')||null]];
  return full?<dl className={s.attendanceDetail}>{groups.filter(([,v])=>v).map(([role,value])=><div key={role}><dt>{role}</dt><dd>{value}</dd></div>)}</dl>:<div className={s.attendanceStrip}><span>ATTENDEES</span>{groups.filter(([,v])=>v).map(([role,value])=><span className={s.attendeeBadge} key={role}><small>{role}</small>{role!=='Management'&&<b>{value}</b>}</span>)}</div>;
}
function ConceptB({e}){
  if(e.type==='NDA')return <LawyerEventBody styles={s} card={{kind:'nda',title:'NDA signed',parties:['Metsera',e.party],standstill:'None'}}/>;
  if(e.type==='Proposal'){
    const x=economics(e);const revised=e.id==='aug-revision';
    const terms=[{label:'Upfront consideration',emphasis:x.initial,text:` per share, ${x.form}`,previous:revised?'11 Aug: $45 per share, cash / stock':null},
      ...(x.cvr?[{label:'Contingent consideration',emphasis:`Up to ${x.cvr}`,text:` per share, ${x.form} CVR`,previous:revised?'11 Aug: up to $45 per share, cash / stock':null}]:[]),
      ...(x.total?[{label:'Transaction value',text:x.total}]:[]),
      ...(revised?[{label:'CVR milestones',text:'Milestone deadlines specified.'},
        {label:'Requested exclusivity',prefix:'15 Sep → ',emphasis:'8 Sep',text:', 9am ET'},
        {label:'Termination fee',prefix:'3.9% → ',emphasis:'3.7%',text:', with the revised upfront-value basis'}]
        :e.summary.map((text,i)=>({label:i===0?'Terms':'Condition',text})))];
    return <LawyerEventBody styles={s} card={{kind:'proposal',title:e.title,partyLabel:'FROM',party:e.party,terms,note:revised?'Changes since 11 Aug. Economics changed 15 Aug; fee 16 Aug; milestones and exclusivity revised 17 Aug.':null}}/>;
  }
  if(e.type==='Board meeting'){
    const b=boardContent[e.id];
    const attendees=[...(e.attendees.includes('Management')?[{role:'Management'}]:[]),
      ...(e.attendees.includes('Paul, Weiss')?[{role:'Legal adviser',name:'Paul, Weiss'}]:[]),
      ...(e.attendees.some(x=>['Goldman Sachs','Guggenheim'].includes(x))?[{role:'Financial advisers',name:e.attendees.filter(x=>['Goldman Sachs','Guggenheim'].includes(x)).join(' + ')}]:[])];
    return <LawyerEventBody styles={s} card={{kind:'board',title:'Board meeting',subject:b.subject,attendees,
      determinations:[b.condition?{lead:'Inform Party 1:',text:'Metsera would proceed with IPO',condition:{operator:'UNLESS',text:'Proposal materially improved'}}:{text:b.action}],
      assessment:b.assessment+'.'+(b.secondary?' '+b.secondary:'')}}/>;
  }
  return <div className={s.otherB}><span>{e.type}</span><div><h3>{e.title}</h3>{e.summary.map((x,i)=><p key={i}>{x}</p>)}</div></div>;
}

function StructuredDetail({e,onRelated}){
  if(e.type==='Board meeting'){const d=meetingDetail[e.id];return <div className={s.structuredDetail}><section><h3>Attendees</h3><Attendance e={e} full/></section><section><h3>Discussion</h3>{d.discussion.map(([title,text])=><div className={s.topicDetail} key={title}><h4>{title}</h4><p>{text}</p></div>)}</section>{d.advice&&<section><h3>Advice and opinions</h3>{d.advice.map(([who,what])=><div className={s.topicDetail} key={who}><h4>{who}</h4><p>{what}</p></div>)}{d.qualification&&<p className={s.qualification}>{d.qualification}</p>}</section>}<section className={s.decisionsDetail}><h3>Decisions and directions</h3><ul>{d.decisions.map(x=><li key={x}>{x.includes('unless')?<>{x.split('unless')[0]}<strong>unless{x.split('unless')[1]}</strong></>:x}</li>)}</ul></section>{d.following&&<section><h3>After the meeting</h3><p>{d.following}</p></section>}{e.related&&<button className={s.related} onClick={()=>onRelated(e.related)}>Related proposal →</button>}</div>;}
  if(e.type==='Proposal'){const x=economics(e);return <div className={s.structuredDetail}><section><h3>{e.title}</h3><dl className={s.proposalDetailValues}><div><dt>Initial, per share</dt><dd>{x.initial} · {x.form}</dd></div>{x.cvr&&<div><dt>Contingent, per share</dt><dd>Up to {x.cvr} · {x.form} CVR</dd></div>}{x.total&&<div><dt>Total value</dt><dd>{x.total}</dd></div>}</dl></section>{e.id==='aug-revision'?<><section><h3>Changes since 11 August</h3><p className={s.comparisonNote}>Cumulative comparison. Each row notes when the changed term was first disclosed.</p>{proposalChanges.map(([term,before,after,date])=><div className={s.changeItem} key={term}><h4>{term}</h4><div><span><small>11 AUG</small>{before}</span><span><small>17 AUG</small>{after}</span></div><p>First disclosed: {date}</p></div>)}</section><section><h3>Unchanged: CVR efforts</h3><p>Still no commitment to pursue CVR payments, expressly stated on 16 August and carried forward on 17 August.</p></section><section><h3>17 August milestone schedule</h3><p className={s.comparisonNote}>Per-share payments in Party 2 stock. Earlier individual milestone terms are not specified in these passages, so no item-by-item change is inferred.</p>{milestoneSchedule.map(([amount,trigger,date])=><div className={s.milestone} key={trigger}><b>{amount}</b><div>{trigger}<small>By {date}</small></div></div>)}</section><section><h3>Source qualifications</h3><p>The regulatory exception was expected, not confirmed, and remained subject to confirmatory due diligence. MAE means material adverse effect.</p><p>The 15 August passage mentions deadlines but also says that none of the earlier open items were addressed. This comparison does not treat that statement as proof that the deadline concerns were resolved.</p><p>These are proposed exclusivity terms, not evidence that exclusivity had been granted.</p></section></>:<section><h3>Terms and context</h3>{e.summary.map(x=><p key={x}>{x}</p>)}<p>{e.detail}</p></section>}</div>;}
  if(e.type==='NDA')return <div className={s.structuredDetail}><section><h3>Agreement</h3><dl className={s.proposalDetailValues}><div><dt>Parties</dt><dd>Metsera / {e.party}</dd></div><div><dt>Signed</dt><dd>{e.date}</dd></div><div><dt>Standstill</dt><dd>None</dd></div></dl></section><section><h3>Source basis</h3><p>{e.detail}</p></section></div>;
  return <div className={s.structuredDetail}><section><h3>{e.title}</h3>{e.summary.map(x=><p key={x}>{x}</p>)}<p>{e.detail}</p></section></div>;
}

function ConceptC({e}){
  if(e.type==='NDA')return <div className={s.ndaC}><div className={s.documentC}><Icon kind="nda"/><div><span>NDA signed</span><strong>Metsera / {e.party}</strong></div></div><div className={s.exceptionTab}><small>STANDSTILL</small><strong>None</strong></div></div>;
  if(e.type==='Proposal'){const x=economics(e);return <div className={s.offerC}><header><span>PROPOSAL</span><strong>{e.party}</strong><small>{e.title.replace(' proposal','')}</small></header><dl>{x.initial&&<><dt>Upfront consideration</dt><dd><b>{x.initial}</b> per share, {x.form}</dd></>}{x.cvr&&<><dt>Contingent consideration</dt><dd><b>Up to {x.cvr}</b> per share, {x.form} CVR</dd></>}{x.total&&<><dt>Transaction value</dt><dd>{x.total}</dd></>}{e.summary.map((x,i)=><span className={s.termRow} key={i}><dt>{e.id==='aug-revision'?'Revision':i===0?'Terms':'Condition'}</dt><dd>{x}</dd></span>)}</dl></div>;}
  if(e.type==='Board meeting'){const b=boardContent[e.id];return <div className={s.boardC}><div className={s.marginC}><Icon kind="board"/><span>BOARD<br/>MEETING</span></div><div className={s.minute}><Attendees e={e}/><h3>{b.subject}</h3><ul>{b.notes.map((x,i)=><li key={i}>{i===b.notes.length-1?<mark>{x}</mark>:x}</li>)}</ul></div></div>;}
  return <div className={s.otherC}><span>{e.type}</span><h3>{e.title}</h3>{e.summary.map((x,i)=><p key={i}>{x}</p>)}</div>;
}

export default function EventConcepts({events}){
  const router=useRouter();
  const variant=concepts[router.query.variant]?router.query.variant:'B';
  const [selected,setSelected]=useState(null);
  const [tab,setTab]=useState('Detail');
  const [type,setType]=useState('All events');
  const [query,setQuery]=useState('');
  const [notes,setNotes]=useState({});
  const panel=useRef(null);
  const current=events.find(e=>e.id===selected);
  const shown=events.filter(e=>(type==='All events'||e.type===type)&&JSON.stringify([e.party,e.title,e.summary]).toLowerCase().includes(query.toLowerCase()));
  const Component={A:ConceptA,B:ConceptB,C:ConceptC}[variant];
  function choose(e){setSelected(e.id);setTab('Detail');}
  function close(){setSelected(null);document.getElementById('concept-'+selected)?.focus({preventScroll:true});}
  function change(delta){const keys=Object.keys(concepts);router.replace({pathname:router.pathname,query:{variant:keys[(keys.indexOf(variant)+delta+3)%3]}},undefined,{shallow:true});}
  useEffect(()=>{const fn=e=>{if(e.key==='Escape'&&selected){close();return;}if(e.target.closest('input,textarea,select,[contenteditable]'))return;if(e.key==='ArrowLeft')change(-1);if(e.key==='ArrowRight')change(1);};window.addEventListener('keydown',fn);return()=>window.removeEventListener('keydown',fn);},[variant,selected]);
  useEffect(()=>{if(selected&&!shown.some(e=>e.id===selected))setSelected(null);},[type,query]);
  return <div className={`${s.root} ${current?s.withPanel:''}`}>
    <Head><title>Event design concepts · Metsera / Pfizer</title></Head>
    <aside className={s.navigation}><div className={s.dealName}>Metsera / Pfizer</div><Link href="/storylines/deals">All deals</Link><Link href="/storylines/search">Search</Link><div className={s.currentNav}>Timeline</div><div className={s.navigationFoot}>DESIGN REVIEW<br/>Round 2 · selected examples</div></aside>
    <main className={s.main}>
      <header className={s.pageHeader}><div><small>BACKGROUND OF THE MERGER</small><h1>Timeline</h1></div><span>Metsera / Pfizer<br/><small>Selected source-checked events</small></span></header>
      <div className={s.filters}><div>{['All events','Proposal','Board meeting','NDA'].map(t=><button key={t} aria-pressed={type===t} onClick={()=>setType(t)}>{t==='Proposal'?'Proposals':t==='Board meeting'?'Board meetings':t==='NDA'?'NDAs':t}</button>)}</div><input aria-label="Filter events" placeholder="Find a party or event…" value={query} onChange={e=>setQuery(e.target.value)}/></div>
      <div className={s.timeline}>{shown.map(e=><section className={s.eventRow} key={e.id}>
        <div className={s.date}><time>{e.date}</time>{e.timing&&<small>{e.timing}</small>}</div>
        <article id={'concept-'+e.id} role="button" tabIndex={0}
          aria-label={`${e.date}: ${e.type}, ${e.party}. Open event panel`}
          aria-controls="event-detail-panel" aria-expanded={selected===e.id}
          onClick={()=>choose(e)}
          onKeyDown={ev=>{if(ev.key==='Enter'||ev.key===' '){ev.preventDefault();choose(e);requestAnimationFrame(()=>panel.current?.focus({preventScroll:true}));}}}
          className={`${s.eventBox} ${selected===e.id?s.selected:''}`} data-event-type={e.type} data-concept={variant}>
          <span className={s.openCue}><Chevron/></span><Component e={e}/>
        </article>
      </section>)}{!shown.length&&<p>No matching sample events.</p>}</div>
    </main>
    {current&&<aside id="event-detail-panel" ref={panel} tabIndex={-1} className={s.panel} aria-label="Event detail"><header><small>{current.date}</small><button aria-label="Close event panel" onClick={close}>×</button><h2>{current.type}</h2><p>{current.type==='Board meeting'?boardContent[current.id].subject:current.party}</p></header><div className={s.panelTabs}>{['Detail','Source','Comments'].map(t=><button key={t} aria-pressed={tab===t} onClick={()=>setTab(t)}>{t}</button>)}</div><div className={s.panelBody}>
      {tab==='Detail'&&<StructuredDetail e={current} onRelated={id=>{setType('All events');setQuery('');choose(events.find(e=>e.id===id));}}/>}
      {tab==='Source'&&<><h3>Background of the merger</h3>{current.sources.map(u=><blockquote key={u.id}>{u.text}</blockquote>)}</>}
      {tab==='Comments'&&<label>Comment on this sample<textarea value={notes[current.id]||''} onChange={e=>setNotes({...notes,[current.id]:e.target.value})} placeholder="What should change?"/><small>Temporary prototype notes. Not saved after reload. Send feedback in chat to retain it.</small></label>}
    </div></aside>}
    {process.env.NODE_ENV!=='production'&&<nav className={s.switcher} aria-label="Design alternatives"><button aria-label="Previous concept" onClick={()=>change(-1)}>←</button>{Object.entries(concepts).map(([k,n])=><button key={k} aria-pressed={variant===k} onClick={()=>router.replace({pathname:router.pathname,query:{variant:k}},undefined,{shallow:true})}>{k}<span>{n}</span></button>)}<button aria-label="Next concept" onClick={()=>change(1)}>→</button></nav>}
  </div>;
}
