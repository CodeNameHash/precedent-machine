import {nativeDealHref, apogeeCashEvidenceHref} from '../../lib/research/native-deal-links';
import Head from 'next/head';
import RegisteredStory from './RegisteredStory';
import PartialProcess from './PartialProcess';
import Link from 'next/link';
import { useRouter } from 'next/router';
import { useEffect, useState } from 'react';
import { dateLabels, dateValue, safeExternal, sectionFor, sections } from '../../lib/research/seed-deal-sections';
import { advisorLabels, feeLabels, premiumLabels } from '../../lib/research/compare-seed';
import styles from './SeedDealDetail.module.css';
import EvidenceDrawer from './EvidenceDrawer';
import { hasPartialAgreement, isAgreementReading, PartialAgreementEvidence, PartialAgreementRail } from './PartialAgreement';
import SeedDealFinancials from './SeedDealFinancials';
import ExecutivePay from './ExecutivePay';
import SeedAdvisers from './SeedAdvisers';
import { legalRows, legalSynopsis } from '../../lib/research/legal-terms';
import { LegalTerms } from './AgreementTerms';
import { dealEnrichments } from '../../lib/research/enrichment-labels';

const legalSections = ['agreement','regulatory','closing','protections','legal-summary'];
const statusText = { reported: 'Reported', corroborated: 'Corroborated', conflict: 'Conflicting values', supplemented: 'Supplemented' };
const sourceNames = { workbook:'Workbook', backup:'Database backup', independent:'Independent research' };
const name = row => row.label.replace(/^Agreement wording · /, '');
function Status({ value }) {
  return <span className={styles.status} data-status={value}>{statusText[value] || value}</span>;
}

function FieldRow({ row, selected, onRead, displayLabel, displayValue }) {
  return <button type="button" className={styles.fieldRow} aria-pressed={selected?.id === row.id} onClick={() => onRead(row)}>
    <span className={styles.fieldName}>{displayLabel || name(row)}</span>
    <span className={styles.rowValue}>{displayValue || row.value}</span>
    <span className={styles.rowEnd}>{row.status === 'conflict' && <Status value="conflict"/>}<span aria-hidden="true">›</span></span>
  </button>;
}

function Rows({ rows, ...props }) {
  return <div className={styles.rows}>{rows.map(row => <FieldRow key={row.id} row={row} {...props}/>)}</div>;
}

function Group({ title, children }) {
  return <section className={styles.group}><h3>{title}</h3>{children}</section>;
}

function SourceLink({ url }) {
  const href = safeExternal(url);
  if (!href) return null;
  const host = new URL(href).hostname.replace(/^www\./,'');
  return <a href={href} target="_blank" rel="noopener noreferrer">Open source at {host}<span className={styles.sr}> (new tab)</span></a>;
}

function SourceEntry({ row, entry, dealId }) {
  const quote = entry.quote;
  let observation = entry.value || '';
  for (const separate of [entry.note,quote]) {
    if (separate && observation.endsWith('\n'+separate)) observation = observation.slice(0,-separate.length-1);
  }
  return <section className={styles.source}>
    <span className={styles.sourceType}>{entry.kind === 'precedent' ? 'Original Precedent Machine analysis' : entry.kind === 'independent' ? 'Independent source' : 'Supplied source check'}</span>
    <h4>{entry.label || 'Source record'}</h4>
    {observation && observation !== row.value && <p className={styles.fullValue}>{observation}</p>}
    {quote && <><h5>{row.label.startsWith('Agreement wording · ') ? 'Quoted agreement text' : 'Quoted source text'}</h5><blockquote>{quote}</blockquote>{row.label.startsWith('Agreement wording · ') && <p className={styles.muted}>Draft reading for lawyer review.</p>}</>}
    {entry.note && <details><summary>Source note</summary><p>{entry.note}</p></details>}
    {entry.location && <span className={styles.locator}>{entry.location}</span>}
    {Number.isSafeInteger(entry.clauseOffset) && <Link prefetch={false} href={{pathname:'/research/agreement',query:{deal:dealId,at:entry.clauseOffset}}}>Read clause in context →</Link>}
    <SourceLink url={entry.url}/>
  </section>;
}

function EvidencePane({ row, fieldUrl, dealId, onClose }) {
  const [copied,setCopied] = useState('');
  useEffect(() => { setCopied(''); },[row?.id]);
  async function copy() {
    try { await navigator.clipboard.writeText(fieldUrl()); setCopied('Link copied'); }
    catch { setCopied('Copy the address from your browser.'); }
  }
  const label = row?.label;
  const peerView = premiumLabels.includes(label) ? 'premiums' : feeLabels.includes(label) ? 'fees' : advisorLabels.includes(label) ? 'advisers' : '';
  return <EvidenceDrawer onClose={onClose}><div className={styles.evidence}>
      <h3>{name(row)}</h3><Status value={row.status}/>
      <h4>{row.sourceId === 'precedent' ? 'Original Precedent Machine analysis' : row.label.startsWith('Agreement wording · ') ? 'Draft legal reading' : 'Recorded value'}</h4>
      <p className={styles.fullValue}>{row.value}</p>
      {row.definition && <details><summary>Field definition</summary><p>{row.definition}</p></details>}
      {row.evidence.slice(0, row.status === 'conflict' ? row.evidence.length : 1).map((entry,index)=><SourceEntry row={row} entry={entry} dealId={dealId} key={index}/>)}
      {row.status !== 'conflict' && row.evidence.length > 1 && <details className={styles.moreSources}>
        <summary>{row.evidence.length-1} additional {row.evidence.length === 2 ? 'citation' : 'citations'}</summary>
        {row.evidence.slice(1).map((entry,index)=><SourceEntry row={row} entry={entry} dealId={dealId} key={index}/>)}
      </details>}
      <h4>Record location</h4>
      <p>{row.sourceName || sourceNames[row.sourceId] || 'Source not recorded'}<br/><span className={styles.locator}>{row.location || 'No locator recorded'}</span></p>
      {row.origin && <p className={styles.origin}>{row.origin}</p>}
      {!row.evidence.length && <p className={styles.muted}>No supporting source check is attached to this field.</p>}
      {!row.dossierOnly && <nav aria-label="Related research" className={styles.related}>
        <Link prefetch={false} href={{pathname:'/research/seed',query:{view:'fields',field:row.sourceLabel ?? row.label}}}>Find this field across deals →</Link>
        {peerView && <Link prefetch={false} href={{pathname:'/research/compare',query:{view:peerView,[peerView === 'advisers' ? 'role' : 'basis']:row.label}}}>Compare {peerView} →</Link>}
      </nav>}
      <button type="button" className={styles.textButton} onClick={copy}>Copy field link</button>
      {copied && <p role="status">{copied}</p>}
  </div></EvidenceDrawer>;
}

function Process({ rows, all, story, ...props }) {
  if (!story) return <PartialProcess rows={rows} all={all} {...props}/>;
  const narrative = rows.filter(row => row.category === 'Process chronology');
  const bids = rows.filter(row => row.category === 'Bid history');
  const milestones = all.filter(row => dateLabels.includes(row.label) && dateValue(row.value))
    .sort((a,b) => a.value.localeCompare(b.value) || a.id - b.id);
  const process = rows.filter(row => !['Bid history','Process chronology'].includes(row.category) && !milestones.includes(row));
  return <>
    {story && <RegisteredStory key={story.revision} story={story} selectedFact={props.selected} onShowEvidence={props.onShowStoryEvidence}/>}
    {(!story || narrative.length > 0) && <Group title={story ? "Additional process records" : "Process chronology"}>{narrative.length ? <ol className={styles.timeline}>
      {narrative.map(row => {
        const [when,...title] = row.label.split(' · ');
        return <li key={row.id}><span className={styles.date}>{when}</span><FieldRow row={row} {...props} displayLabel={title.join(' · ') || row.label}/></li>;
      })}
    </ol> : <p className={styles.muted}>No source-based process narrative is recorded for this deal.</p>}</Group>}
    {!!bids.length && <Group title="Bid history"><ol className={styles.timeline}>{bids.map(row =>
      <li key={row.id}><span className={styles.date}>{dateValue(row.label) || row.label}</span>
        <FieldRow row={row} displayLabel={row.label === 'Signed price' ? 'Signed price' : 'Reported bid'} {...props}/></li>)}</ol></Group>}
    {!!milestones.length && <Group title="Transaction milestones"><ol className={styles.milestones}>{milestones.map(row =>
      <li key={row.id}><time dateTime={row.value}>{dateValue(row.value)}</time>
        <button type="button" onClick={() => props.onRead(row)}>{row.label}</button></li>)}</ol></Group>}
    {!!process.length && <Group title="Process terms"><Rows rows={process} {...props}/></Group>}
  </>;
}

function SectionContent({ active, rows, all, deal, story, ...props }) {
  if (active === 'overview' || active === 'economics') return <SeedDealFinancials active={active} all={all} {...props}/>;
  if (active === 'process') return <Process rows={rows} all={all} deal={deal} story={story} {...props}/>;
  if (active === 'compensation') return <ExecutivePay rows={rows} all={all} {...props}/>;
  if (active === 'advisers') return <SeedAdvisers rows={rows} deal={deal} {...props}/>;
  if (legalSections.includes(active)) {
    return <LegalTerms active={active} rows={all} deal={deal} {...props}/>;
  }
  if (!rows.length) return <p className={styles.empty}>No records are available in this section.</p>;
  return <Rows rows={rows} {...props}/>;
}

function DealReader({ data, initialField, factId, backHref }) {
  const router = useRouter();
  const [search,setSearch] = useState('');
  const { deal, rows } = data;
  const requestedFact = factId ?? router.query.fact;
  const linked = rows.find(row => String(row.id) === String(requestedFact)) || rows.find(row => row.label === initialField);
  const requested = sections.find(([key]) => key === router.query.section)?.[0];
  const active = requested || (linked && sectionFor(linked)) || 'overview';
  const sectionRows = rows.filter(row => sectionFor(row) === active);
  const missingField = (requestedFact || initialField) && !linked;
  const selected = linked;
  const term = search.trim().toLowerCase();
  const results = term ? rows.filter(row => [row.label,row.value,row.origin,row.location,row.category,...row.evidence.map(x=>x.label)].some(v=>v?.toLowerCase().includes(term))) : [];
  const partial = hasPartialAgreement(deal, rows);
  const showRail = partial && !term && ['agreement','legal-summary'].includes(active);
  const conflicts = rows.filter(row => row.status === 'conflict');
  const story = deal.story;
  const enrichments = dealEnrichments(rows, story, deal.precedent);
  function navigate(section, fact, replace = false, hash) {
    const destination = !fact && nativeDealHref(deal.id,section);
    if (destination) return router[replace ? 'replace' : 'push'](destination);
    const query = { ...router.query, deal:deal.id, section };
    if (fact) { query.fact = String(fact.id); query.field = fact.label; }
    else { delete query.fact; delete query.field; }
    return router[replace ? 'replace' : 'push']({pathname:'/research/seed',query,hash},undefined,{shallow:true,scroll:false});
  }
  function read(row, targetSection = active) {
    navigate(targetSection,row);
  }
  function fieldUrl() {
    const url = new URL(window.location.href);
    url.searchParams.set('deal', deal.id);
    url.searchParams.set('fact', String(selected.id));
    url.searchParams.set('field', selected.label);
    url.searchParams.set('section', active);
    return url.href;
  }
  return <main className={styles.detail}>
    <Head><title>{deal.target + ' · Deal research'}</title></Head>
    <Link href={backHref || '/research/seed'} className={styles.back}>Deal directory</Link>
    <header className={styles.header}>
      <div><h1>{deal.target}</h1>
        <div className={styles.acquirer}>Buyer · {deal.buyer}</div></div>
      <dl className={styles.identity}><div><dt>Status</dt><dd>{deal.status || 'Unrecorded'}</dd></div>
        <div><dt>Announced</dt><dd>{dateValue(deal.announced) || deal.announced || 'Unrecorded'}</dd></div></dl>
    </header>
    {!!enrichments.length && <nav className={styles.enrichments} aria-label="Research enrichment">
      {enrichments.map(item => <button key={item.label} type="button" title={item.title}
        onClick={async ()=>{
          setSearch('');
          const anchor = item.label === 'Precedent Machine' ? 'original-precedent-analysis' : undefined;
          await navigate(item.section,null,false,anchor);
          if (anchor) document.getElementById(anchor)?.scrollIntoView({block:'start'});
        }}>{item.label}</button>)}
    </nav>}
    <div className={styles.body}>
      {showRail ? <PartialAgreementRail rows={rows} deal={deal} onReturn={()=>navigate('overview')}/> : <nav className={styles.outline} aria-label="Deal sections"><h2>In this deal</h2>
        <select aria-label="Deal section" value={active} onChange={event=>{setSearch('');navigate(event.target.value);}}>
          {sections.map(([key,label])=><option key={key} value={key}>{label}</option>)}
        </select>
        {sections.map(([key,label]) => {
          const legal = legalSections.includes(key);
          const publication = key === 'legal-summary' && deal.precedent;
          const archiveCount = publication?.publishedCount || publication?.legacyCount;
          const count = archiveCount || (legal ? legalRows(key, rows).length : rows.filter(row=>sectionFor(row) === key).length);
          const synopsis = archiveCount ? (publication.publishedCount ? 'Published findings' : 'Historical agreement findings')
            : legal && count ? legalSynopsis(key,rows) : '';
          return <button key={key} type="button" aria-current={!term && active === key ? 'page' : undefined}
            onClick={()=>{setSearch('');navigate(key);}}>
            <span className={styles.navLabel}>{label}{synopsis && <small className={styles.synopsis} title={synopsis}>{synopsis}</small>}</span>
            <span>{count}</span>
          </button>;
        })}
      </nav>}
      <div className={styles.content}>
        <div className={styles.sectionHead} data-view={term ? 'search' : active}>
          <h2>{term ? <>Matching fields <small>{results.length}</small></> : active === 'process' && !story ? 'Timeline' : sections.find(([key])=>key === active)[1]}</h2>
          <label className={styles.search}><span className={styles.sr}>Find a field in this deal</span><input type="search" value={search} onChange={e=>setSearch(e.target.value)} placeholder="Find a field in this deal"/></label>
        </div>
        {missingField && <p role="status">The linked field is unavailable for this deal. Select another field below.</p>}
        {term ? <>
          {results.length ? <Rows rows={results} selected={selected} onRead={row=>{setSearch('');read(row,sectionFor(row));}}/> : <p>No matching fields.</p>}</>
          : <>
            {active === 'overview' && deal.id === 'd13' && deal.precedent?.publishedCount > 0 && <p>
              <a href={apogeeCashEvidenceHref}>Read the $135.11 cash consideration in Section 2.1 →</a>
            </p>}
            <SectionContent active={active} rows={sectionRows} all={rows} deal={deal} story={story} selected={selected} onRead={read}
              onShowStoryEvidence={()=>{if (selected) navigate(active,null,true);}}/>
            {active === 'overview' && !!conflicts.length && <div className={styles.conflicts}><strong>Conflicting sources</strong>
              {conflicts.map(row=><button key={row.id} onClick={()=>navigate(sectionFor(row),row)}>{name(row)} ›</button>)}</div>}
          </>}
      </div>
      {selected && (partial && isAgreementReading(selected) ?
        <PartialAgreementEvidence key={selected.id} fieldUrl={fieldUrl} row={selected} dealId={deal.id} onClose={()=>navigate(active,null,true)}/> : <EvidencePane dealId={deal.id} row={selected} fieldUrl={fieldUrl} onClose={()=>navigate(active,null,true)}/>)}
    </div>
  </main>;
}

export default function SeedDealDetail({ dealId, initialField, factId, backHref }) {
  const [state,setState] = useState(null);
  const [retry,setRetry] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      try {
        const response = await fetch('/api/research/seed?' + new URLSearchParams({view:'detail',deal:dealId}),{cache:'no-store',signal:controller.signal});
        const payload = response.ok ? await response.json() : null;
        if (!controller.signal.aborted) setState({id:dealId,payload,status:response.status});
      } catch { if (!controller.signal.aborted) setState({id:dealId,status:0}); }
    }
    load();
    return ()=>controller.abort();
  },[dealId,retry]);
  if (!state || state.id !== dealId) return <p className={styles.feedback} role="status">Loading deal research…</p>;
  if (!state.payload) return <div className={styles.feedback} role="alert"><p>{state.status === 404 ? 'Deal not found.' : 'Unable to load this deal.'}</p>
    {state.status !== 404 && <button onClick={()=>{setState(null);setRetry(retry+1);}}>Try again</button>} <Link href={backHref || '/research/seed'}>Return to deal index</Link></div>;
  return <DealReader key={dealId} data={state.payload} initialField={initialField} factId={factId} backHref={backHref}/>;
}
