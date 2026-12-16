import Head from 'next/head';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import { useRouter } from 'next/router';
import { Fragment, useEffect, useState } from 'react';
import { dateValue, safeExternal } from '../../lib/research/seed-deal-sections';
import { availableSections, canonicalSection, recordSections, recordOwner, familyTitles, families } from '../../lib/research/deal-record';
import { advisorLabels, feeLabels, premiumLabels } from '../../lib/research/compare-seed';
import { legalGroup } from '../../lib/research/legal-terms';
import styles from './SeedDealDetail.module.css';
import EvidenceDrawer from './EvidenceDrawer';
import { hasPartialAgreement, isAgreementReading, NativeTermSupplement, PartialAgreementEvidence } from './PartialAgreement';
import PartialProcess from './PartialProcess';
import SeedDealFinancials from './SeedDealFinancials';
import ExecutivePay from './ExecutivePay';
import SeedAdvisers from './SeedAdvisers';
import { LegalTerms } from './AgreementTerms';

const RegisteredProcessSection = dynamic(() => import('./RegisteredProcessSection'));
const IntegratedAgreement = dynamic(() => import('./IntegratedAgreement'));
const DealRecordSearchResults = dynamic(() => import('./DealRecordSearchResults'));
const FiledAgreement = dynamic(() => import('./FiledAgreement'));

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
    {Number.isSafeInteger(entry.clauseOffset) && <Link prefetch={false} href={{pathname:'/research/seed',query:{section:'sources',document:'agreement',deal:dealId,at:entry.clauseOffset}}}>Read clause in context →</Link>}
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

function Sources({ deal, rows, all, router, ...props }) {
  if (router.query.document === 'agreement') return <FiledAgreement dealId={deal.id}/>;
  const files = new Map();
  for (const source of [...(deal.links || []), ...all.flatMap(row => row.evidence)]) {
    const href = safeExternal(source.url);
    if (href && !files.has(href)) files.set(href, source.label || new URL(href).host);
  }
  return <>
    {deal.hasAgreement && <Link href={{pathname:'/research/seed',query:{deal:deal.id,section:'sources',document:'agreement'}}} shallow>Read filed agreement</Link>}
    {files.size > 0 && <section className={styles.group}><h3>Source documents</h3><ul>
      {[...files].map(([href,title]) => <li key={href}><a href={href} target="_blank" rel="noopener noreferrer">{title}</a></li>)}
    </ul></section>}
    {rows.length > 0 && <section className={styles.group}><h3>Source records and checks</h3><Rows rows={rows} {...props}/></section>}
    {!files.size && !rows.length && !deal.hasAgreement && <p>No source documents are recorded for this transaction.</p>}
  </>;
}

function DealReader({ data, initialField, factId, backHref }) {
  const router = useRouter();
  const [search,setSearch] = useState(() => typeof router.query.find === 'string' ? router.query.find : '');
  useEffect(()=>{
    const restoreSearch = () => setSearch(new URL(window.location.href).searchParams.get('find') || '');
    window.addEventListener('popstate',restoreSearch);
    return ()=>window.removeEventListener('popstate',restoreSearch);
  },[]);
  function editSearch(value) {
    setSearch(value);
    const query = {...router.query};
    if (value.trim()) query.find = value; else delete query.find;
    router.replace({pathname:'/research/seed',query},undefined,{shallow:true,scroll:false});
  }
  const [directoryOrigin] = useState(backHref);
  const [matrix,setMatrix] = useState(null);
  const { deal, rows } = data;
  const linked = rows.find(row => factId && String(row.id) === String(factId)) || rows.find(row => initialField && row.label === initialField);
  const requested = canonicalSection(router.query.section);
  const tabs = availableSections(deal,rows);
  const missingSection = recordSections.find(([key]) => key === requested && !tabs.some(([id]) => id === key));
  const active = requested && tabs.some(([key]) => key === requested) ? requested : linked ? recordOwner(linked) : 'overview';
  const sectionRows = rows.filter(row => recordOwner(row) === active);
  const title = recordSections.find(([key]) => key === active)[1];
  const family = families.includes(router.query.family) ? router.query.family : 'all';
  const term = search.trim();
  const hasNativeAgreement = Boolean(deal.precedent?.publishedCount || deal.precedent?.legacyCount);
  const partial = hasPartialAgreement(deal,rows);
  const conflicts = rows.filter(row=>row.status==='conflict');
  const story = Boolean(deal.story);
  // The term families are the Deal terms entry's sub menu in the outline.
  const termFamilies = tabs.some(([key]) => key === 'agreement')
    ? families.filter(key=>hasNativeAgreement || rows.some(row=>legalGroup(row)===key)) : [];
  const onTerms = !term && active === 'agreement';
  function recordQuery(section, edits={}) {
    return { ...directoryOrigin?.query, deal:deal.id, section:canonicalSection(section), ...edits };
  }
  function setLocation(query,replace=false) {
    setSearch('');
    return router[replace?'replace':'push']({pathname:'/research/seed',query},undefined,{shallow:true,scroll:false});
  }
  function read(row) {
    // Source selections retain a view's context; cross-deal search hits use the fact's home.
    const context = term || active==='overview' ? recordQuery(recordOwner(row)) : {...router.query};
    delete context.claim; delete context.evidence;
    return setLocation({...context,fact:String(row.id),field:row.label});
  }
  function close() {
    const query = {...router.query};
    delete query.fact; delete query.field;
    return setLocation(query,true);
  }
  function fieldUrl() {return window.location.href;}
  const common = {deal,selected:linked,onRead:read};
  function content() {
    if (active === 'overview' || active === 'economics') return <SeedDealFinancials active={active} all={rows} {...common}/>;
    if (active === 'process') return story
      ? <RegisteredProcessSection deal={deal.id} view={['timeline','process','documents','board','background','proposals','search'].includes(router.query.view) ? router.query.view : 'timeline'} event={router.query.event} rows={rows} selected={linked} onRead={read}/>
      : <PartialProcess rows={sectionRows} all={rows} {...common}/>;
    if (active === 'advisers') return <>
      {story && <RegisteredProcessSection deal={deal.id} view="advisers" rows={rows} onAdviserMatrix={setMatrix} selected={linked} onRead={read}/>}
      <SeedAdvisers rows={sectionRows} registered={story} registeredMatrix={matrix} {...common}/>
    </>;
    if (active === 'compensation') return <ExecutivePay rows={sectionRows} all={rows} {...common}/>;
    if (active === 'sources') return <Sources all={rows} rows={sectionRows} router={router} {...common}/>;
    const filter = family === 'all' ? 'legal-summary' : family;
    return <>
      {hasNativeAgreement ? <><IntegratedAgreement deal={deal} active={filter}/>
        {!['source','original'].includes(router.query.view) && <NativeTermSupplement active={filter} rows={rows} {...common}/>}</> : <LegalTerms active={filter} rows={rows} {...common}/>}
    </>;
  }
  return <main className={styles.detail}>
    <Head><title>{deal.target+' · '+title+' · Corpus'}</title></Head>
    <Link href={directoryOrigin || '/research/seed'} className={styles.back}>← Deal directory</Link>
    <header className={styles.header}><div><h1>{deal.target}</h1><div className={styles.acquirer}>Buyer · {deal.buyer}</div></div>
      <dl className={styles.identity}><div><dt>Status</dt><dd>{deal.status || 'Unrecorded'}</dd></div>
        <div><dt>Announced</dt><dd>{dateValue(deal.announced) || deal.announced || 'Unrecorded'}</dd></div></dl>
    </header>
    <div className={styles.body}>
      <nav className={styles.outline} aria-label="Deal sections"><h2>In this deal</h2>
        <select aria-label="Deal section" value={active==='agreement'&&family!=='all'?'agreement:'+family:active}
          onChange={e=>{const [section,part]=e.target.value.split(':');setLocation(recordQuery(section,part?{family:part}:{}));}}>
          {(tabs.some(([key])=>key===active) ? tabs : [...tabs,[active,title]]).flatMap(([key,label])=>[<option key={key} value={key}>{label}</option>,
            ...(key==='agreement'?termFamilies.map(part=><option key={part} value={'agreement:'+part}>{label+' · '+familyTitles[part]}</option>):[])])}
        </select>
        {tabs.map(([key,label])=>{
          const parts = key==='agreement' && onTerms ? termFamilies : [];
          const whole = !term && active===key && (key!=='agreement' || family==='all' || !parts.includes(family));
          return <Fragment key={key}>
            <Link href={{pathname:'/research/seed',query:recordQuery(key)}} shallow scroll={false} className={styles.sectionLink}
              onClick={()=>setSearch('')} aria-current={whole?'page':undefined} data-open={parts.length>0&&!whole?'true':undefined}>{label}</Link>
            {parts.length>0 && <ul className={styles.subsections} aria-label={label+' sections'}>
              {parts.map(part=><li key={part}><Link href={{pathname:'/research/seed',query:recordQuery('agreement',{family:part})}} shallow scroll={false}
                aria-current={part===family?'page':undefined}>{familyTitles[part]}</Link></li>)}
            </ul>}
          </Fragment>;
        })}
      </nav>
      <div className={styles.content}>
        <div className={styles.sectionHead} data-view={term?'search':active}>
          <h2 className={onTerms ? styles.sr : undefined}>{term ? 'Search results' : onTerms && family!=='all' ? title+' · '+familyTitles[family] : title}</h2>
          <label className={styles.search}><span className={styles.sr}>Search this deal</span><input type="search" value={search}
            maxLength={160} onChange={event=>editSearch(event.target.value)} placeholder="Search this deal" /></label>
        </div>
        {missingSection && !term && <p role="status">{missingSection[1]} has no recorded data for this transaction.</p>}
        {(factId || initialField) && !linked && <p role="status">This field is unavailable for this transaction.</p>}
        {term ? <DealRecordSearchResults deal={deal} rows={rows} term={term} onRead={read} onNavigate={href=>{setSearch('');return router.push(href);}}/> : content()}
        {!term && active==='overview' && conflicts.length>0 && <details className={styles.conflicts}><summary>Conflicting sources ({conflicts.length})</summary>
          {conflicts.map(row=><button key={row.id} onClick={()=>read(row)}>{name(row)} ›</button>)}</details>}
      </div>
      {linked && (partial && isAgreementReading(linked) ? <PartialAgreementEvidence key={linked.id} fieldUrl={fieldUrl} row={linked} dealId={deal.id} onClose={close}/> :
        <EvidencePane dealId={deal.id} row={linked} fieldUrl={fieldUrl} onClose={close}/>)}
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
        const response = await fetch('/api/research/seed?' + new URLSearchParams({view:'detail',brief:'1',deal:dealId}),{cache:'no-store',signal:controller.signal});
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
