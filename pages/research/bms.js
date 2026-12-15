import Head from 'next/head';
import { dateValue } from '../../lib/research/seed-deal-sections';
import Link from 'next/link';
import ResearchShell from '../../components/research/ResearchShell';
import { seedAccessStatus } from '../../lib/research/seed-access';
import { resolveSeedDatabase, seedDatabaseConfigured } from '../../lib/research/seed-database';
import { readBmsAcquisitions } from '../../lib/research/bms-acquisitions';
import styles from './bms.module.css';

const path = '/research/bms';
const scopes = [['all', 'All acquisitions'], ['private', 'Private targets'], ['public', 'Public targets']];

function recordHref(type) {
  return { pathname: path, query: type === 'all' ? {} : { type } };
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
    const requested = [query.target,query.deal].filter(value=>value != null);
    if (requested.length) {
      const match = entries.find(row=>row.dossierId && requested.every(value=>value === row.slug || value === row.dossierId));
      return match ? {redirect:{destination:'/research/seed?deal='+encodeURIComponent(match.dossierId),permanent:false}} : {notFound:true};
    }
    const counts = Object.fromEntries(scopes.map(([key]) => [key, records.filter(row => key === 'all' || row.targetType === key).length]));
    const index = entries.map(({ slug, target, announced, targetType, dossierId }) => ({ slug, target, announced, targetType, dossierId }));
    return { props: { index, counts, type, firstYear: records.map(row => row.announced).sort()[0].slice(0,4) } };
  } catch {
    res.statusCode = 503;
    return { props: { index: null } };
  }
}

export default function BmsAcquisitions({ index, counts, type, firstYear }) {
  return <ResearchShell active="deals">
    <Head><title>BMS acquisitions · Corpus</title><meta name="robots" content="noindex,nofollow" /></Head>
    <main className={styles.page}>
      <Link className={styles.back} prefetch={false} href="/research/seed">Deal directory</Link>
      {!index ? <div className={styles.unavailable}><h1>BMS acquisitions</h1><p role="alert">The acquisition collection could not be loaded. <a href={path}>Try again</a></p></div> : <>
        <header className={styles.header}>
          <h1>Bristol Myers Squibb acquisitions</h1>
          <p>{counts.all} acquisitions since {firstYear}. The {counts.public} public targets appear in the benchmark. This collection also covers {counts.private} privately held targets through disclosures, filings and court records.</p>
        </header>
        <nav aria-label="Target ownership" className={styles.tabs}>
          {scopes.map(([key,label]) => <Link key={key} prefetch={false} href={recordHref(key)}
            scroll={false} aria-current={key === type ? 'page' : undefined}>{label} <span>{counts[key]}</span></Link>)}
        </nav>
        <nav className={styles.collection} aria-label="Select an acquisition">
          {index.map(row=><div key={row.slug}>
            {row.dossierId ? <Link prefetch={false} href={{pathname:'/research/seed',query:{deal:row.dossierId}}}>{row.target}</Link> : <span>{row.target}</span>}
            <small><time dateTime={row.announced}>{dateValue(row.announced) || row.announced}</time> · {row.targetType === 'private' ? 'Private' : 'Public'} target</small>
          </div>)}
        </nav>
      </>}
    </main>
  </ResearchShell>;
}

BmsAcquisitions.noLayout = true;
