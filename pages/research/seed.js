import Head from 'next/head';
import Link from 'next/link';
import { useRouter } from 'next/router';
import { useEffect, useState } from 'react';
import { seedDatabaseConfigured } from '../../lib/research/seed-database';
import { seedAccessStatus } from '../../lib/research/seed-access';
import styles from './seed.module.css';

const path = '/research/seed';
const evidenceStatuses = {
  reported: 'Reported',
  corroborated: 'Corroborated',
  conflict: 'Conflicting values',
  supplemented: 'Supplemented',
};

export async function getServerSideProps({ req, res }) {
  res.setHeader('Cache-Control', 'private, no-store');
  if (await seedAccessStatus(req) !== 200 || !seedDatabaseConfigured()) return { notFound: true };
  return { props: {} };
}

function publicLink(url) {
  try {
    const parsed = new URL(url);
    return ['https:', 'http:'].includes(parsed.protocol) ? parsed.href : null;
  } catch {
    return null;
  }
}

function DealLink({ item }) {
  if (typeof item.url === 'string' && /^\/(?![\/\\])/.test(item.url) && !item.url.includes('\\')) {
    return <Link href={item.url} prefetch={false}>{item.label}</Link>;
  }
  return publicLink(item.url) ? <Reference item={item} /> : null;
}

function Reference({ item }) {
  const href = publicLink(item.url);
  const reference = [item.label, item.location].filter(Boolean).join(' · ');
  return href
    ? <a href={href} target="_blank" rel="noopener noreferrer">{reference || 'Open source'}</a>
    : <span>{reference}</span>;
}

function Observation({ row, dealHref }) {
  const conflict = row.status === 'conflict';
  return <article className={styles.result}>
    {dealHref && <Link href={dealHref} prefetch={false} className={styles.dealLink}>
      {row.target || row.deal}{row.buyer ? ` / ${row.buyer}` : ''}
    </Link>}
    <div className={styles.recordHeader}>
      <h3>{row.label}</h3>
      <span className={conflict ? styles.conflict : styles.status}>{evidenceStatuses[row.status]}</span>
    </div>
    <p className={styles.value}>{row.value}</p>
    <p className={styles.location}>{[row.sourceName, row.location, row.origin].filter(Boolean).join(' · ')}</p>
    {(row.definition || row.evidence?.length > 0) && <details className={styles.details} open={conflict}>
      <summary>{row.evidence?.length ? 'Evidence' : 'Field definition'}</summary>
      {row.definition && <p>{row.definition}</p>}
      {!!row.evidence?.length && <ul>{row.evidence.map((item, index) => <li key={index}>
        <span className={styles.evidenceKind}>{item.kind === 'independent' ? 'Independent source' : 'Supplied source'}</span>
        <Reference item={item} />
        {item.value != null && item.value !== '' && <p className={styles.sourceValue}>{item.value}</p>}
      </li>)}</ul>}
    </details>}
  </article>;
}

function SearchInput({ value, onChange }) {
  return <label className={styles.search}>Search
    <input type="search" maxLength={1000} value={value} onChange={event => onChange(event.target.value)} />
  </label>;
}

function Filter({ label, all, value, onChange, options }) {
  return <label>{label}
    <select aria-label={label} value={value} onChange={event => onChange(event.target.value)}>
      <option value="">{all}</option>
      {options.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
    </select>
  </label>;
}

function DealTable({ rows, query }) {
  return <div className={styles.tableWrap}><table className={styles.table}>
    <caption className={styles.srOnly}>Deals matching the search</caption>
    <thead><tr>{['Deal', 'Announced', 'Deal status', 'Fields', 'Corroborated', 'Conflicts', 'Supplemented'].map(label =>
      <th key={label} scope="col">{label}</th>)}</tr></thead>
    <tbody>{rows.map(row => <tr key={row.id}>
      <th scope="row"><Link href={{ pathname: path, query: { ...query, deal: row.id } }} prefetch={false}>
        {row.target || row.id}
      </Link><span className={styles.buyer}>{row.buyer}</span></th>
      <td>{row.announced || '—'}</td><td>{row.status || '—'}</td>
      <td>{row.factCount}</td><td>{row.corroborated}</td><td>{row.conflict}</td><td>{row.supplemented}</td>
    </tr>)}</tbody>
  </table></div>;
}

function Explorer({ dealId, crossDeal, initial }) {
  const [filters, setFilters] = useState(initial);
  const [search, setSearch] = useState(initial.q);
  const [retry, setRetry] = useState(0);
  const [response, setResponse] = useState(null);
  const [failure, setFailure] = useState(null);
  const fieldView = Boolean(dealId || crossDeal);
  const query = new URLSearchParams(dealId ? { deal: dealId, ...filters } : { view: crossDeal ? 'fields' : 'deals', ...filters }).toString();
  const requestKey = `${query}|${retry}`;
  const result = response?.key === requestKey ? response.data : null;
  const prior = response?.data;
  const failed = failure?.key === requestKey;
  const router = useRouter();
  const directoryQuery = dealId
    ? Object.fromEntries(Object.entries(router.query).filter(([key]) => ['q', 'status', 'page', 'category', 'source', 'review', 'view'].includes(key)))
    : Object.fromEntries(Object.entries(filters).filter(([key, value]) => value && !(key === 'page' && value === 1)));

  useEffect(() => {
    const controller = new AbortController();
    async function read() {
      try {
        const reply = await fetch(`/api/research/seed?${query}`, { signal: controller.signal, cache: 'no-store' });
        if (!reply.ok) {
          if (!controller.signal.aborted) setFailure({ key: requestKey, status: reply.status });
          return;
        }
        const data = await reply.json();
        if (!controller.signal.aborted) {
          setResponse({ key: requestKey, data });
          setFailure(null);
        }
      } catch {
        if (!controller.signal.aborted) setFailure({ key: requestKey, status: 0 });
      }
    }
    read();
    return () => controller.abort();
  }, [query, requestKey]);

  function updateFilter(name, value) {
    setFilters(previous => ({ ...previous, ...(name === 'q' ? { field: '' } : {}), [name]: value, page: 1 }));
  }
  function clear() {
    setSearch('');
    setFilters({ field: '', q: '', status: '', source: '', category: '', review: '', page: 1 });
  }
  const haveFilters = Boolean(search || filters.q || filters.source || filters.status || filters.category || filters.review);
  const pages = result ? Math.ceil(result.total / result.pageSize) : 0;
  const noun = fieldView ? 'fields' : 'deals';
  const deal = prior?.deal;
  const choices = values => (values || []).map(value => ({ id: value, name: value }));

  return <div className={styles.explorer}>
    <Head><title>{[deal?.target, 'Seed research', 'Corpus'].filter(Boolean).join(' · ')}</title><meta name="robots" content="noindex,nofollow" /></Head>
    {dealId ? <Link href={{ pathname: path, query: directoryQuery }} className={styles.back}>{directoryQuery.view === 'fields' ? 'All seed fields' : 'All seed deals'}</Link>
      : <Link href="/" className={styles.back}>Deal index</Link>}
    <h1>{dealId ? deal?.target || 'Deal research' : 'Seed research'}</h1>
    {!dealId && <nav className={styles.views} aria-label="Seed research views">
      <Link href={path} aria-current={!crossDeal ? 'page' : undefined}>Deals</Link>
      <Link href={{ pathname: path, query: { view: 'fields' } }} aria-current={crossDeal ? 'page' : undefined}>Search all fields</Link>
      <Link href="/research/compare" prefetch={false}>Compare terms</Link>
    </nav>}
    {deal && <div className={styles.dealMeta}>
      {deal.buyer && <span>Buyer <strong>{deal.buyer}</strong></span>}
      {deal.announced && <span>Announced <strong>{deal.announced}</strong></span>}
      {deal.status && <span>Deal status <strong>{deal.status}</strong></span>}
      {deal.links?.map((item, index) => <DealLink key={index} item={item} />)}
    </div>}
    <form className={styles.filters} onSubmit={event => { event.preventDefault(); updateFilter('q', search.trim()); }}>
      <SearchInput value={search} onChange={setSearch} />
      {fieldView && <>
        <Filter label="Category" all="All categories" value={filters.category} options={choices(prior?.categories)} onChange={value => updateFilter('category', value)} />
        <Filter label="Source" all="All sources" value={filters.source} options={prior?.sources || []} onChange={value => updateFilter('source', value)} />
      </>}
      <Filter label={fieldView ? 'Evidence status' : 'Deal status'} all="All statuses" value={filters.status} onChange={value => updateFilter('status', value)}
        options={fieldView ? Object.entries(evidenceStatuses).map(([id, name]) => ({ id, name })) : choices(prior?.statuses)} />
      {!fieldView && <Filter label="Evidence" all="All records" value={filters.review} onChange={value => updateFilter('review', value)}
        options={['conflict', 'corroborated', 'supplemented'].map(id => ({ id, name: evidenceStatuses[id] }))} />}
      <button type="submit" className={styles.primary}>Search</button>
      {haveFilters && <button type="button" className={styles.secondary} onClick={clear}>Clear filters</button>}
    </form>
    {failed && failure.status === 404 && dealId ? <p role="alert" className={styles.feedback}>Deal not found.</p>
      : failed ? <div role="alert" className={styles.feedback}>Unable to load {noun}.{' '}
      <button className={styles.secondary} onClick={() => setRetry(n => n + 1)}>Try again</button>
    </div> : !result ? <p role="status" className={styles.feedback}>Loading {noun}…</p> : <>
      <p role="status" className={styles.count}>
        {result.total ? `${((result.page - 1) * result.pageSize + 1).toLocaleString()}–${Math.min(result.page * result.pageSize, result.total).toLocaleString()} of ${result.total.toLocaleString()} ${noun}`
          : `No matching ${noun}`}
      </p>
      {result.rows.length > 0 && (fieldView
        ? result.rows.map(row => <Observation key={row.id} row={row} dealHref={crossDeal
            ? { pathname: path, query: { ...directoryQuery, view: 'fields', deal: row.deal } } : null} />)
        : <DealTable rows={result.rows} query={directoryQuery} />)}
      {pages > 1 && <nav aria-label="Result pages" className={styles.pagination}>
        <button className={styles.secondary} disabled={result.page <= 1} onClick={() => setFilters({ ...filters, page: result.page - 1 })}>Previous</button>
        <span>Page {result.page.toLocaleString()} of {pages.toLocaleString()}</span>
        <button className={styles.secondary} disabled={result.page >= pages} onClick={() => setFilters({ ...filters, page: result.page + 1 })}>Next</button>
      </nav>}
    </>}
  </div>;
}

export default function SeedResearch() {
  const { query } = useRouter();
  const dealId = typeof query.deal === 'string' ? query.deal : '';
  const crossDeal = !dealId && query.view === 'fields';
  const field = dealId && typeof query.field === 'string' ? query.field : '';
  const initial = {
    q: dealId ? field : typeof query.q === 'string' ? query.q : '',
    field,
    status: !dealId && typeof query.status === 'string' ? query.status : '',
    page: !dealId && Number.isSafeInteger(Number(query.page)) && Number(query.page) > 0 ? Number(query.page) : 1,
    source: crossDeal && typeof query.source === 'string' ? query.source : '',
    category: crossDeal && typeof query.category === 'string' ? query.category : '',
    review: !dealId && !crossDeal && typeof query.review === 'string' ? query.review : '',
  };
  return <Explorer key={JSON.stringify([dealId, field, crossDeal])} dealId={dealId} crossDeal={crossDeal} initial={initial} />;
}
