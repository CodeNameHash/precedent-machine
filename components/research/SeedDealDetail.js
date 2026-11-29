import Head from 'next/head';
import Link from 'next/link';
import { useRouter } from 'next/router';
import { useEffect, useRef, useState } from 'react';
import { dateLabels, dateValue, headlineValue, safeExternal, sectionFor, sections } from '../../lib/research/seed-deal-sections';
import { advisorLabels, feeLabels, premiumLabels } from '../../lib/research/compare-seed';
import styles from './SeedDealDetail.module.css';

const statusText = { reported: 'Reported', corroborated: 'Corroborated', conflict: 'Conflicting values', supplemented: 'Supplemented' };
const sourceNames = { workbook:'Workbook', backup:'Database backup', independent:'Independent research' };
const name = row => row.label.replace(/^Agreement wording · /, '');
const order = labels => (left, right) => {
  const rank = row => labels.includes(row.label) ? labels.indexOf(row.label) : labels.length;
  return rank(left) - rank(right) || left.id - right.id;
};
const overviewOrder = order(['Consideration', 'Structure', 'Signed', 'Announced', 'Closed', 'Status', 'Equity value ($M)', 'Enterprise value ($M)', 'Price per share ($)', 'CVR']);
const economicsOrder = order(['Premium to unaffected price', 'Premium, 1 day before', 'Premium, 30 days before', 'Cash (% of consideration)', 'Break fee ($M)', 'Break fee (% of equity value)', 'Reverse fee ($M)', 'Reverse fee (% of equity value)']);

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
  return <a href={href} target="_blank" rel="noopener noreferrer">Open source at {host} <span aria-hidden="true">↗</span><span className={styles.sr}> (new tab)</span></a>;
}

function SourceEntry({ row, entry, dealId }) {
  const quote = entry.quote;
  let observation = entry.value || '';
  for (const separate of [entry.note,quote]) {
    if (separate && observation.endsWith('\n'+separate)) observation = observation.slice(0,-separate.length-1);
  }
  return <section className={styles.source}>
    <span className={styles.sourceType}>{entry.kind === 'independent' ? 'Independent source' : 'Supplied source check'}</span>
    <h4>{entry.label || 'Source record'}</h4>
    {observation && observation !== row.value && <p className={styles.fullValue}>{observation}</p>}
    {quote && <><h5>{sectionFor(row) === 'agreement' ? 'Quoted agreement text' : 'Quoted source text'}</h5><blockquote>{quote}</blockquote>{sectionFor(row) === 'agreement' && <p className={styles.muted}>Draft reading for lawyer review.</p>}</>}
    {entry.note && <details><summary>Source note</summary><p>{entry.note}</p></details>}
    {entry.location && <span className={styles.locator}>{entry.location}</span>}
    {Number.isSafeInteger(entry.clauseOffset) && <Link prefetch={false} href={{pathname:'/research/agreement',query:{deal:dealId,at:entry.clauseOffset}}}>Read clause in context →</Link>}
    <SourceLink url={entry.url}/>
  </section>;
}

function EvidencePane({ row, paneRef, fieldUrl, dealId }) {
  const [copied,setCopied] = useState('');
  useEffect(() => { setCopied(''); },[row?.id]);
  async function copy() {
    try { await navigator.clipboard.writeText(fieldUrl()); setCopied('Link copied'); }
    catch { setCopied('Copy the address from your browser.'); }
  }
  const label = row?.label;
  const peerView = premiumLabels.includes(label) ? 'premiums' : feeLabels.includes(label) ? 'fees' : advisorLabels.includes(label) ? 'advisers' : '';
  return <aside className={styles.evidence} aria-label="Selected field evidence" ref={paneRef} tabIndex={-1}>
    <h2>Evidence</h2>
    {!row ? <p className={styles.muted}>Select a recorded field to read its source.</p> : <>
      <h3>{name(row)}</h3><Status value={row.status}/>
      <h4>{sectionFor(row) === 'agreement' ? 'Draft legal reading' : 'Recorded value'}</h4>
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
      <nav aria-label="Related research" className={styles.related}>
        <Link prefetch={false} href={{pathname:'/research/seed',query:{view:'fields',field:row.label}}}>Find this field across deals →</Link>
        {peerView && <Link prefetch={false} href={{pathname:'/research/compare',query:{view:peerView,[peerView === 'advisers' ? 'role' : 'basis']:row.label}}}>Compare {peerView} →</Link>}
      </nav>
      <button type="button" className={styles.textButton} onClick={copy}>Copy field link</button>
      {copied && <p role="status">{copied}</p>}
    </>}
  </aside>;
}

function Process({ rows, all, ...props }) {
  const narrative = rows.filter(row => row.category === 'Process chronology');
  const bids = rows.filter(row => row.category === 'Bid history');
  const milestones = all.filter(row => dateLabels.includes(row.label) && dateValue(row.value))
    .sort((a,b) => a.value.localeCompare(b.value) || a.id - b.id);
  const process = rows.filter(row => !['Bid history','Process chronology'].includes(row.category) && !milestones.includes(row));
  return <>
    <Group title="Process chronology">{narrative.length ? <ol className={styles.timeline}>
      {narrative.map(row => {
        const [when,...title] = row.label.split(' · ');
        return <li key={row.id}><span className={styles.date}>{when}</span><FieldRow row={row} {...props} displayLabel={title.join(' · ') || row.label}/></li>;
      })}
    </ol> : <p className={styles.muted}>No source-based process narrative is recorded for this deal.</p>}</Group>
    {!!bids.length && <Group title="Bid history"><ol className={styles.timeline}>{bids.map(row =>
      <li key={row.id}><span className={styles.date}>{dateValue(row.label) || row.label}</span>
        <FieldRow row={row} displayLabel={row.label === 'Signed price' ? 'Signed price' : 'Reported bid'} {...props}/></li>)}</ol></Group>}
    {!!milestones.length && <Group title="Transaction milestones"><ol className={styles.milestones}>{milestones.map(row =>
      <li key={row.id}><time dateTime={row.value}>{dateValue(row.value)}</time>
        <button type="button" onClick={() => props.onRead(row)}>{row.label}</button></li>)}</ol></Group>}
    {!!process.length && <Group title="Process terms"><Rows rows={process} {...props}/></Group>}
  </>;
}

function SectionContent({ active, rows, all, ...props }) {
  if (active === 'process') return <Process rows={rows} all={all} {...props}/>;
  if (!rows.length) return <p className={styles.empty}>No {sections.find(([id]) => id === active)[1].toLowerCase()} records are available for this deal.</p>;
  if (active === 'compensation') {
    const people = rows.filter(row => row.category === 'Executive pay');
    const terms = rows.filter(row => row.category !== 'Executive pay');
    return <>{!!terms.length && <Group title="Compensation terms"><Rows rows={terms} {...props}/></Group>}
      {!!people.length && <Group title="Named executives"><Rows rows={people} {...props}/></Group>}</>;
  }
  if (active === 'advisers') {
    const target = rows.filter(row => row.label.startsWith('Target '));
    const buyer = rows.filter(row => row.label.startsWith('Buyer '));
    const other = rows.filter(row => !target.includes(row) && !buyer.includes(row));
    return <>{[['Target advisers',target],['Buyer advisers',buyer],['Other recorded roles',other]].map(([title,group]) =>
      group.length > 0 && <Group title={title} key={title}><Rows rows={group} {...props}/></Group>)}</>;
  }
  return <Rows rows={rows} {...props}/>;
}

function DealReader({ data, initialField, factId, backHref }) {
  const router = useRouter();
  const panel = useRef(null);
  const [search,setSearch] = useState('');
  const { deal, rows } = data;
  const requestedFact = factId ?? router.query.fact;
  const linked = rows.find(row => String(row.id) === String(requestedFact)) || rows.find(row => row.label === initialField);
  const requested = sections.find(([key]) => key === router.query.section)?.[0];
  const active = requested || (linked && sectionFor(linked)) || 'overview';
  const sectionRows = rows.filter(row => sectionFor(row) === active);
  if (active === 'overview') sectionRows.sort(overviewOrder);
  if (active === 'economics') sectionRows.sort(economicsOrder);
  const missingField = (requestedFact || initialField) && !linked;
  const selected = missingField ? null : linked || sectionRows[0];
  const term = search.trim().toLowerCase();
  const results = term ? rows.filter(row => [row.label,row.value,row.origin,row.location,row.category,...row.evidence.map(x=>x.label)].some(v=>v?.toLowerCase().includes(term))) : [];
  const conflicts = rows.filter(row => row.status === 'conflict');
  const factsByLabel = label => rows.find(row=>row.label === label && row.category !== 'Sources and checks');
  const consideration = factsByLabel('Consideration');
  function navigate(section, fact) {
    const query = { ...router.query, deal:deal.id, section };
    if (fact) { query.fact = String(fact.id); query.field = fact.label; }
    else { delete query.fact; delete query.field; }
    router.push({pathname:'/research/seed',query},undefined,{shallow:true,scroll:false});
  }
  function read(row, targetSection = active) {
    navigate(targetSection,row);
    if (window.matchMedia('(max-width: 1000px)').matches) {
      panel.current?.focus({preventScroll:true});
      panel.current?.scrollIntoView({block:'start'});
    }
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
    <Link href={backHref || '/research/seed'} className={styles.back}>← Deal index</Link>
    <header className={styles.header}>
      <div><p className={styles.overline}>Acquisition of</p><h1>{deal.target}</h1>
        <div className={styles.acquirer}>by {deal.buyer}</div></div>
      <dl className={styles.identity}><div><dt>Status</dt><dd>{deal.status || 'Unrecorded'}</dd></div>
        <div><dt>Announced</dt><dd>{dateValue(deal.announced) || deal.announced || 'Unrecorded'}</dd></div></dl>
    </header>
    <dl className={styles.metrics}>{['Price per share ($)','Equity value ($M)','Premium to unaffected price','Structure'].map(label => {
      const row = factsByLabel(label);
      return <div key={label}><dt>{label === 'Equity value ($M)' ? 'Equity value' : label === 'Price per share ($)' ? 'Price per share' : label}</dt><dd>{row ? <button onClick={()=>{setSearch('');navigate(sectionFor(row),row);}}>{headlineValue(row)}</button> : 'Not recorded'}</dd></div>;
    })}</dl>
    {consideration && <details className={styles.consideration}><summary>Full consideration</summary><p>{consideration.value}</p>
      <button className={styles.textButton} onClick={()=>navigate('overview',consideration)}>Inspect consideration source ›</button></details>}
    <div className={styles.body}>
      <nav className={styles.outline} aria-label="Deal sections"><h2>In this deal</h2>
        {sections.map(([key,label]) => <button key={key} type="button" aria-current={!term && active === key ? 'page' : undefined}
          onClick={()=>{setSearch('');navigate(key);}}><span>{label}</span><span>{rows.filter(row=>sectionFor(row) === key).length}</span></button>)}
      </nav>
      <div className={styles.content}>
        <label className={styles.search}>Find a field in this deal<input type="search" value={search} onChange={e=>setSearch(e.target.value)} placeholder="Field, term or source"/></label>
        {missingField && <p role="status">The linked field is unavailable for this deal. Select another field below.</p>}
        {term ? <><h2>Matching fields <small>{results.length}</small></h2>
          {results.length ? <Rows rows={results} selected={selected} onRead={row=>{setSearch('');read(row,sectionFor(row));}}/> : <p>No matching fields.</p>}</>
          : <>
            <h2>{sections.find(([key])=>key === active)[1]}</h2>
            {active === 'overview' && !!conflicts.length && <div className={styles.conflicts}><strong>Conflicting sources</strong>
              {conflicts.map(row=><button key={row.id} onClick={()=>navigate(sectionFor(row),row)}>{name(row)} ›</button>)}</div>}
            {active === 'agreement' && deal.hasAgreement && <Link className={styles.agreementLink} href={{pathname:'/research/agreement',query:{deal:deal.id}}}>Open signed agreement →</Link>}
            <SectionContent active={active} rows={sectionRows} all={rows} selected={selected} onRead={read}/>
          </>}
      </div>
      <div><EvidencePane dealId={deal.id} paneRef={panel} row={selected} fieldUrl={fieldUrl}/></div>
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
