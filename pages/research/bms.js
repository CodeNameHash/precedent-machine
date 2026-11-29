import Head from 'next/head';
import Link from 'next/link';
import { useState } from 'react';
import ResearchShell from '../../components/research/ResearchShell';
import { seedAccessStatus } from '../../lib/research/seed-access';
import { resolveSeedDatabase, seedDatabaseConfigured } from '../../lib/research/seed-database';
import { readBmsAcquisitions } from '../../lib/research/bms-acquisitions';
import { dateValue, safeExternal } from '../../lib/research/seed-deal-sections';
import styles from './bms.module.css';

const path = '/research/bms';
const scopes = [['all', 'All acquisitions'], ['private', 'Private targets'], ['public', 'Public targets']];

function recordHref(type, target) {
  return { pathname: path, query: { ...(type === 'all' ? {} : { type }), ...(target ? { target } : {}) } };
}

export async function getServerSideProps({ req, res, query = {} }) {
  res.setHeader('Cache-Control', 'private, no-store');
  if (await seedAccessStatus(req) !== 200 || !seedDatabaseConfigured()) return { notFound: true };
  if (query.type != null && !scopes.some(([type]) => type === query.type)) return { notFound: true };
  if (query.target != null && (typeof query.target !== 'string' || query.target.length > 150)) return { notFound: true };
  try {
    const records = readBmsAcquisitions(await resolveSeedDatabase());
    const type = query.type || 'all';
    const entries = records.filter(row => type === 'all' || row.targetType === type)
      .sort((a, b) => b.announced.localeCompare(a.announced) || a.target.localeCompare(b.target));
    const selected = query.target ? entries.find(row => row.slug === query.target) : entries[0];
    if (!selected) return { notFound: true };
    const counts = Object.fromEntries(scopes.map(([key]) => [key, records.filter(row => key === 'all' || row.targetType === key).length]));
    const index = entries.map(({ slug, target, announced, targetType }) => ({ slug, target, announced, targetType }));
    return { props: { index, selected, counts, type, firstYear: records.map(row => row.announced).sort()[0].slice(0,4) } };
  } catch {
    res.statusCode = 503;
    return { props: { selected: null } };
  }
}

function Source({ label, url }) {
  const href = safeExternal(url);
  return href ? <a href={href} target="_blank" rel="noopener noreferrer">{label}</a> : <span>{label}</span>;
}

function CollectionIndex({ index, type, selected, open, toggle }) {
  return <aside className={styles.index} aria-label="Acquisitions in this collection">
    <h2>Acquisitions <span>{index.length}</span></h2>
    <button type="button" className={styles.indexToggle} aria-controls="bms-acquisition-index" aria-expanded={open}
      onClick={() => toggle(!open)}>Browse acquisitions <span>{open ? 'Close' : index.length}</span></button>
    <nav id="bms-acquisition-index" className={styles.entries} data-open={open} aria-label="Select an acquisition">
      {index.map(row => <Link key={row.slug} href={recordHref(type, row.slug)} prefetch={false} scroll={false}
        aria-current={selected.slug === row.slug ? 'page' : undefined} onClick={() => toggle(false)}>
        <span>{row.target}</span><small>{row.announced.slice(0,4)} · {row.targetType === 'private' ? 'Private' : 'Public'} target</small>
      </Link>)}
    </nav>
  </aside>;
}

function Acquisition({ row }) {
  const sources = new Map(row.sources.map(item => [item.url, item.label]));
  const publicTarget = row.targetType === 'public';
  const dates = [['Announced',row.announced], ['Agreement dated',row.agreementDate], ['Completion reported',row.closed]];
  return <article className={styles.record} aria-labelledby="acquisition-name">
    <span className={styles.classification}>{publicTarget ? 'Public target · benchmark member' : 'Private target · supplemental research'}</span>
    <h2 id="acquisition-name">{row.target}</h2>
    <dl className={styles.dates}>{dates.filter(([,value]) => value).map(([label,value]) => <div key={label}>
      <dt>{label}</dt><dd><time dateTime={value}>{dateValue(value) || value}</time></dd>
    </div>)}</dl>
    <div className={styles.economics}><h3>Consideration</h3><p>{row.consideration}</p><a href="#bms-sources">Source documents</a></div>
    <section className={styles.section}><h3>Transaction structure</h3><p>{row.structure}</p></section>
    {row.notes.map((note, i) => <section className={styles.section} key={i}>
      <h3>{note.label}</h3><p>{note.text}</p>
      {note.sourceUrls?.length > 0 && <ul className={styles.inlineSources}>{note.sourceUrls.map(url => <li key={url}>
        <Source url={url} label={sources.get(url) || (safeExternal(url) ? new URL(url).hostname : 'Source')} />
      </li>)}</ul>}
    </section>)}
    {publicTarget && row.dealId && <section className={styles.section}><h3>Public-target research</h3>
      <Link prefetch={false} href={{ pathname:'/research/seed',query:{deal:row.dealId} }}>Open full deal record</Link>
    </section>}
    <section id="bms-sources" className={styles.sources}><h3>Source documents</h3>
      <ul>{row.sources.map(source => <li key={source.url}><Source {...source} /></li>)}
        {row.agreementUrl && !sources.has(row.agreementUrl) && <li><Source url={row.agreementUrl} label="Executed agreement" /></li>}
      </ul>
    </section>
  </article>;
}

export default function BmsAcquisitions({ index, selected, counts, type, firstYear }) {
  const [open, toggle] = useState(false);
  return <ResearchShell active="deals">
    <Head><title>{(selected ? selected.target + ' · ' : '') + 'BMS acquisitions · Corpus'}</title><meta name="robots" content="noindex,nofollow" /></Head>
    <main className={styles.page}>
      <Link className={styles.back} prefetch={false} href="/research/seed">Deal directory</Link>
      {!selected ? <div className={styles.unavailable}><h1>BMS acquisitions</h1><p role="alert">The acquisition collection could not be loaded. <a href={path}>Try again</a></p></div> : <>
        <header className={styles.header}>
          <p className={styles.kicker}>Acquirer research · Since {firstYear}</p>
          <h1>Bristol Myers Squibb acquisitions</h1>
          <p>{counts.all} acquisitions. The {counts.public} public targets appear in the benchmark. This collection also covers {counts.private} privately held targets through disclosures, filings and court records.</p>
        </header>
        <nav aria-label="Target ownership" className={styles.tabs}>
          {scopes.map(([key,label]) => <Link key={key} prefetch={false} href={recordHref(key)}
            scroll={false} onClick={() => toggle(false)} aria-current={key === type ? 'page' : undefined}>{label} <span>{counts[key]}</span></Link>)}
        </nav>
        <div className={styles.workspace}>
          <CollectionIndex index={index} selected={selected} type={type} open={open} toggle={toggle} />
          <Acquisition row={selected} />
        </div>
      </>}
    </main>
  </ResearchShell>;
}

BmsAcquisitions.noLayout = true;
