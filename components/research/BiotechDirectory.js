import {nativeDealHref,primaryDealHref} from '../../lib/research/native-deal-links';
import Head from 'next/head';
import Link from 'next/link';
import { useRouter } from 'next/router';
import { useEffect, useMemo, useState } from 'react';
import { browseDirectory } from '../../lib/research/directory-filter';
import { enrichmentLabels } from '../../lib/research/enrichment-labels';
import ResearchShell from './ResearchShell';
import { dateValue, headlineValue } from '../../lib/research/seed-deal-sections';
import styles from './BiotechDirectory.module.css';

const path = '/research/seed';
const reviewChoices = {
  agreement: 'With selected agreement readings',
  storyline: 'With Deal Storylines',
  precedent: 'With Precedent Machine analysis',
  chronology: 'With a process chronology',
  document: 'With a signed agreement',
  conflict: 'With conflicting evidence',
  corroborated: 'With corroborated fields',
  supplemented: 'With supplemented fields',
};
const sortChoices = { recent: 'Latest announced', earliest: 'Earliest announced', target: 'Target A–Z' };
const formatter = new Intl.NumberFormat('en-US');

function directoryHref(params = {}, changes = {}) {
  const query = Object.fromEntries(Object.entries({ ...params, ...changes })
    .filter(([key, value]) => value && !(key === 'sort' && value === 'recent') && !(key === 'page' && Number(value) === 1)));
  return { pathname: path, query };
}

function CoverageChart({ data }) {
  const { years, filters, stats, chartSource } = data;
  if (!years.length) return null;
  const max = Math.max(...years.map(item => item.count));
  return <figure className={styles.chart} aria-label="Deals by announcement year">
    <div className={styles.chartHead}><h2>Announcements by year</h2></div>
    <div id="year-plot" className={styles.plot}>
      {years.map(({ year, count }) => <Link prefetch={false} key={year}
        className={styles.column} aria-current={filters.year === year ? 'true' : undefined}
        title={`${year} · ${count} announcements`} aria-label={`Filter to ${year}, ${count} deals`} href={directoryHref(filters, { year: filters.year === year ? '' : year })}>
        <span className={styles.columnSpace}>
          <span className={styles.bar} style={{ height: `${count / max * 100}%` }}>
            <span className={styles.barValue}>{count}</span>
          </span>
        </span>
        <span className={styles.year}><span>{year.slice(0, 2)}</span>{year.slice(-2)}</span>
      </Link>)}
    </div>
    <figcaption className={styles.chartSource}><details><summary>Source and scope</summary>
      <p>{chartSource || 'Research snapshot, export date unavailable'}. Public biopharma targets, {dateValue(stats.firstAnnounced)} to {dateValue(stats.lastAnnounced)} (n = {formatter.format(stats.deals)}). Counts include separate competing bids and withdrawn proposals.</p>
    </details></figcaption>
  </figure>;
}

function Filters({ data, onChange, queryText, onType }) {
  const { filters, years, buyers, statuses } = data;
  const activeFilters = ['year','buyer','status','review'].filter(key => filters[key]).length;
  const [expanded, setExpanded] = useState(activeFilters > 0);
  const selects = [
    { name: 'year', title: 'Announcement year', all: 'All years', options: [...years].reverse().map(({ year }) => [year, year]) },
    { name: 'buyer', title: 'Buyer', all: 'All buyers', options: buyers.map(value => [value, value]) },
    { name: 'status', title: 'Deal status', all: 'All statuses', options: statuses.map(value => [value, value]) },
    { name: 'review', title: 'Research coverage', all: 'All coverage', options: Object.entries(reviewChoices).filter(([key]) => (key !== 'precedent' || data.stats.precedents > 0) && (key !== 'storyline' || data.stats.stories > 0) && (key !== 'document' || data.stats.documents > 0) && (key !== 'chronology' || data.stats.chronologies > 0)) },
  ];

  return <form action={path} method="get" className={styles.filters} onSubmit={event => {
    event.preventDefault();
    onChange(Object.fromEntries(new FormData(event.currentTarget)));
  }}>
    <div className={styles.searchLine}>
      <label className={styles.search}>
        <span className={styles.srOnly}>Search by company</span>

        <input type="search" name="q" maxLength={1000} placeholder="Search target or buyer" value={queryText} onChange={event => onType(event.target.value)} />
      </label>
      <button type="submit" className={styles.searchButton}>Search</button>
    </div>
    <button type="button" className={styles.filterDisclosure} aria-expanded={expanded} aria-controls="directory-filters"
      onClick={() => setExpanded(!expanded)}>{expanded ? 'Hide filters' : 'Show filters'}{activeFilters > 0 ? ` (${activeFilters})` : ''}</button>
    <div id="directory-filters" className={styles.choices} data-open={expanded}>{selects.map(select => <label key={select.name}>
      <span>{select.title}</span>
      <select name={select.name} defaultValue={filters[select.name]} onChange={event => onChange(Object.fromEntries(new FormData(event.target.form)))}>
        <option value="">{select.all}</option>
        {select.options.map(([key, label]) => <option key={key} value={key}>{label}</option>)}
      </select>
    </label>)}</div>
    <input type="hidden" name="sort" value={filters.sort} />
  </form>;
}

function Transactions({ data }) {
  const { rows, filters, page } = data;
  return <table className={styles.table}>
    <caption className={styles.srOnly}>Biotech transactions matching selected filters</caption>
    <thead><tr>{['Target', 'Buyer', 'Announced', 'Equity value', 'Deal status'].map(label => <th key={label} scope="col">{label}</th>)}</tr></thead>
    <tbody>{rows.map(row => <tr key={row.id}>
      <th scope="row" className={styles.parties}><Link prefetch={false} href={primaryDealHref(row) || directoryHref(filters, { page, deal: row.id })}>{row.target}</Link>
        {enrichmentLabels(row).length > 0 && <span className={styles.researchTags}>
          {enrichmentLabels(row).map(tag => <Link prefetch={false} key={tag.section} title={tag.title}
            href={nativeDealHref(row.id,tag.section) || {...directoryHref(filters, {page, deal:row.id, section:tag.section}), ...(tag.section === 'legal-summary' ? {hash:'original-precedent-analysis'} : {})}}>{tag.label}</Link>)}
        </span>}
      </th>
      <td className={styles.buyerName}>{row.buyer}</td>
      <td className={styles.date}><time dateTime={row.announced}>{dateValue(row.announced) || '—'}</time></td>
      <td className={styles.equity} data-label="Equity value">{row.equityConflict ? 'Conflicting' : headlineValue({ label: 'Equity value ($M)', value: row.equity }) || '—'}</td>
      <td className={styles.status}><span data-status={row.status?.toLowerCase()}>{row.status || '—'}</span></td>
    </tr>)}</tbody>
  </table>;
}

function ResearchLinks({ data }) {
  const { stats, featured } = data;
  const [open, setOpen] = useState(false);
  return <aside className={styles.aside} aria-label="Research shortcuts">
    <button type="button" className={styles.researchDisclosure} aria-expanded={open} aria-controls="research-collections"
      onClick={() => setOpen(!open)}>Research collections <span>{open ? 'Close' : 'Browse'}</span></button>
    <div id="research-collections" className={styles.collections} data-open={open}>
    <CoverageChart data={data} />
    {featured && <div className={styles.featured}>
      <h2>Deal in focus</h2>
      <Link prefetch={false} className={styles.featureTitle} href={directoryHref({}, { deal: featured.id })}>{featured.target}</Link>
      <p>{featured.buyer}</p>
      <div className={styles.featurePaths}>
        <Link prefetch={false} href={directoryHref({}, { deal: featured.id, section: 'agreement' })}>{featured.readings} draft agreement readings</Link>
        {featured.events > 0 && <Link prefetch={false} href={directoryHref({}, { deal: featured.id, section: 'process' })}>{featured.events} chronology entries</Link>}
        {featured.document && <Link prefetch={false} href={{ pathname: '/research/agreement', query: {deal: featured.id} }}>Read signed agreement</Link>}
      </div>
    </div>}
    <div className={styles.asideGroup}>
      <h2>Research coverage</h2>
      <ul className={styles.coverage}>
        {[[stats.documents, 'Signed agreements', 'document'], [stats.chronologies, 'Process chronologies', 'chronology', `${formatter.format(stats.events)} recorded events`],
          [stats.agreements, 'Draft agreement readings', 'agreement', `${formatter.format(stats.readings)} cited readings`]].filter(([count]) => count > 0).map(([count, label, filter, detail]) =>
          <li key={filter}><Link prefetch={false} href={directoryHref({}, { review: filter })}>
            <span className={styles.coverageLabel}>{label}{detail && <small>{detail}</small>}</span>
            <span className={styles.coverageNumber}>{formatter.format(count)} {count === 1 ? 'deal' : 'deals'}</span>
          </Link></li>)}
      </ul>
      <details className={styles.scopeNote}><summary>Which deals are included?</summary><p>The source collection covers public biotechnology and pharmaceutical targets, including diagnostics and radiopharma. Competing bids appear as separate transactions.</p></details>
    </div>
    <div className={styles.asideGroup}>
      <h2>Acquirer research</h2>
      <Link prefetch={false} className={styles.textLink} href="/research/bms">Bristol Myers Squibb acquisitions</Link>
      <p className={styles.collectionScope}>Public benchmark deals and supplemental private targets.</p>
    </div>
    <div className={styles.asideGroup}>
      <h2>Research by question</h2>
      <ul className={styles.topics}>
        <li><Link prefetch={false} href="/research/compare?view=premiums">How do premiums compare?</Link></li>
        <li><Link prefetch={false} href="/research/seed?view=fields&category=Bid+history">Which bids preceded signing?</Link></li>
        <li><Link prefetch={false} href="/research/seed?view=fields&category=Executive+compensation">What did executives receive?</Link></li>
        <li><Link prefetch={false} href="/research/compare?view=fees">How large are termination fees?</Link></li>
      </ul>
    </div>
    {stats.conflicts > 0 && <div className={styles.disagreements}>
      <h2>Source discrepancies</h2>
      <p>{formatter.format(stats.conflicts)} field{stats.conflicts === 1 ? '' : 's'} with conflicting evidence.</p>
      <Link prefetch={false} className={styles.textLink} href="/research/seed?view=fields&status=conflict">Inspect differences</Link>
    </div>}
    </div>
  </aside>;
}

function SupplementalMatches({ suggestion }) {
  if (!suggestion) return null;
  const { size, privateCount, targets } = suggestion;
  return <aside aria-label="Supplemental BMS research" className={styles.related}>
    <div><strong>BMS acquisition collection</strong>
      <p>{targets.length ? 'Private-target research matching this company search.' : `The collection includes ${privateCount} privately held targets outside the public benchmark.`}</p>
    </div>
    {targets.length ? <ul>{targets.map(row => <li key={row.slug}>
      <Link prefetch={false} href={{pathname:'/research/bms',query:{type:'private',target:row.slug}}}>{row.target}</Link>
      <small>{row.announced.slice(0,4)}</small></li>)}</ul>
      : <Link prefetch={false} href="/research/bms">See all {size} BMS acquisitions</Link>}
  </aside>;
}

export default function BiotechDirectory({ initial: loaded }) {
  const router = useRouter();
  const [typed, setTyped] = useState(null);
  useEffect(() => { setTyped(null); }, [router.asPath]);
  const query = router.isReady ? router.query : { ...loaded?.filters, page: loaded?.page };
  const queryText = typed ?? (typeof query.q === 'string' ? query.q : '');
  const initial = useMemo(() => {
    if (!loaded?.directoryIndex) return loaded;
    return { ...loaded, ...browseDirectory(loaded.directoryIndex, {...query, q:queryText, page:typed === null ? query.page : 1}) };
  }, [loaded, query, queryText, typed]);
  const go = (changes, reset = false) => router.push(directoryHref(reset ? {} : initial?.filters, changes), undefined,
    {scroll:false, shallow:true});
  const title = <Head><title>Biotech deal directory · Corpus</title><meta name="robots" content="noindex,nofollow" /></Head>;
  if (!initial) return <ResearchShell active="deals">{title}<main className={styles.restricted}>
    <h1>Biotech deal directory</h1>
    <p role="alert">The deal directory could not be loaded. <button type="button" className={styles.textLink} onClick={() => router.reload()}>Try again</button></p>
  </main></ResearchShell>;

  const { stats, filters, page, pageSize, count, years } = initial;
  const pages = Math.ceil(count / pageSize);
  const filtered = Boolean(filters.q || filters.buyer || filters.year || filters.review || filters.status);
  const range = years.length ? [years[0].year, years[years.length - 1].year].filter((year, index, pair) => pair.indexOf(year) === index).join('–') : '';
  return <ResearchShell active="deals">{title}
    <main className={styles.directory}>
      <div className={styles.hero}>
        <div className={styles.intro}>
          <h1 id="directory-heading">Biotech M&amp;A directory</h1>
          <p className={styles.scope}><span>{formatter.format(stats.deals)} deals</span><span>{formatter.format(stats.fields)} fields</span>{range && <span>{range}</span>}</p>
        </div>
      </div>
      <div className={styles.grid}>
        <ResearchLinks data={initial} />
        <section aria-labelledby="directory-heading" className={styles.list}>
          <Filters key={[filters.year, filters.buyer, filters.status, filters.review, filters.sort].join("|")} data={initial} queryText={queryText} onType={setTyped} onChange={changes => go(changes, true)} />
          <SupplementalMatches suggestion={initial.supplemental} />
          <div className={styles.tools}>
            <div role="status">{count ? <><strong>{formatter.format((page - 1) * pageSize + 1)}–{formatter.format(Math.min(page * pageSize, count))}</strong> of {formatter.format(count)} deals</> : '0 matching deals'}
              {filtered && <Link onClick={() => setTyped(null)} shallow className={styles.clear} prefetch={false} scroll={false} href={path}>Clear filters</Link>}
            </div>
            <label className={styles.sort}><span>Sort</span>
              <select aria-label="Sort deals" value={filters.sort} onChange={event => go({ sort: event.target.value })}>{Object.entries(sortChoices).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select>
            </label>
          </div>
          {count ? <Transactions data={initial} /> : <div className={styles.empty}><h3>{initial.supplemental ? 'No matching public-target deals' : 'No matching deals'}</h3><p>Change a filter or search for another buyer or target.</p></div>}
          {pages > 1 && <nav aria-label="Directory pages" className={styles.pages}>
            {page > 1 ? <Link shallow scroll={false} prefetch={false} href={directoryHref(filters, { page: page - 1 })}>Previous</Link> : <span aria-disabled="true">Previous</span>}
            <span>Page {page} of {pages}</span>
            {page < pages ? <Link shallow scroll={false} prefetch={false} href={directoryHref(filters, { page: page + 1 })}>Next</Link> : <span aria-disabled="true">Next</span>}
          </nav>}
        </section>
      </div>
    </main>
  </ResearchShell>;
}
