import Head from 'next/head';
import Link from 'next/link';
import { useState } from 'react';
import { premiumLabels, advisorLabels, compareRows } from '../../lib/research/compare-seed';
import { seedDatabaseConfigured, resolveSeedDatabase } from '../../lib/research/seed-database';
import loadSeedComparison from '../../lib/research/load-seed-comparison';
import { seedAccessStatus } from '../../lib/research/seed-access';
import styles from './seed.module.css';

export async function getServerSideProps({ req, res }) {
  res.setHeader('Cache-Control', 'private, no-store');
  if (await seedAccessStatus(req) !== 200 || !seedDatabaseConfigured()) return { notFound: true };
  return { props: { deals: loadSeedComparison(await resolveSeedDatabase()) } };
}

function Choice({ label, values, value, onChange, all }) {
  return <label>{label}<select value={value} onChange={e => onChange(e.target.value)}>
    {all && <option value="">{all}</option>}
    {values.map(name => <option key={name}>{name}</option>)}
  </select></label>;
}

export default function CompareDeals({ deals }) {
  const [filters, setFilters] = useState({ basis: premiumLabels[0], query: '', year: '', role: '', advisor: '', status: '' });
  const [page, setPage] = useState(1);
  const change = key => value => { setFilters(previous => ({ ...previous, [key]: value })); setPage(1); };
  const { selected, median, numericCount } = compareRows(deals, filters);
  const years = [...new Set(deals.map(r => r.announced?.slice(0,4)).filter(Boolean))].sort().reverse();
  const statuses = [...new Set(deals.map(r => r.status).filter(Boolean))].sort();
  const roles = filters.role ? [filters.role] : advisorLabels;
  const pageSize = 20;
  return <div className={styles.explorer}>
    <Head><title>Compare terms · Corpus</title><meta name="robots" content="noindex,nofollow" /></Head>
    <Link href="/research/seed" className={styles.back}>Seed research</Link>
    <h1>Compare deal terms</h1>
    <div className={styles.filters}>
      <label>Buyer or target<input type="search" value={filters.query} onChange={e => change('query')(e.target.value)} /></label>
      <Choice label="Announcement year" all="All years" values={years} value={filters.year} onChange={change('year')} />
      <Choice label="Deal status" all="All statuses" values={statuses} value={filters.status} onChange={change('status')} />
      <Choice label="Premium benchmark" values={premiumLabels} value={filters.basis} onChange={change('basis')} />
      <Choice label="Advisor role" all="All advisor roles" values={advisorLabels} value={filters.role} onChange={change('role')} />
      <label>Advisor firm<input type="search" value={filters.advisor} onChange={e => change('advisor')(e.target.value)} /></label>
    </div>
    <p role="status" className={styles.count}><strong>{selected.length} deal records</strong> · {filters.basis} · Median {median === null ? 'unavailable' : median.toFixed(2) + '%'} across {numericCount} numeric values. Missing and disputed values are excluded from the median. Competing bids count separately.</p>
    <div className={styles.tableWrap}><table className={styles.table}>
      <caption className={styles.srOnly}>Deal terms and advisors by side</caption>
      <thead><tr>{['Target / buyer', 'Announced', filters.basis, ...roles].map(item => <th scope="col" key={item}>{item}</th>)}</tr></thead>
      <tbody>{selected.slice((page-1)*pageSize,page*pageSize).map(deal => <tr key={deal.id}>
        <th scope="row"><Link prefetch={false} href={{pathname:'/research/seed',query:{deal:deal.id}}}>{deal.target}</Link><span className={styles.buyer}>{deal.buyer}</span></th>
        <td>{deal.announced}</td>{[filters.basis,...roles].map(label => <td key={label}>{deal.fields[label] ? <Link prefetch={false} href={{pathname:'/research/seed',query:{deal:deal.id,field:label}}}>{deal.fields[label].value}</Link> : '—'}
          {deal.fields[label]?.status === 'supplemented' && <span className={styles.buyer}>Independent source</span>}{deal.fields[label]?.status === 'conflict' && <span className={styles.conflict}> · Disputed</span>}</td>)}
      </tr>)}</tbody>
    </table></div>
    {selected.length > pageSize && <nav aria-label="Result pages" className={styles.pagination}>
      <button className={styles.secondary} disabled={page===1} onClick={()=>setPage(page-1)}>Previous</button>
      <span>Page {page} of {Math.ceil(selected.length/pageSize)}</span>
      <button className={styles.secondary} disabled={page*pageSize>=selected.length} onClick={()=>setPage(page+1)}>Next</button>
    </nav>}
  </div>;
}
