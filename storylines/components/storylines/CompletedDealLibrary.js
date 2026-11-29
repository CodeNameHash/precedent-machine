import React, { useState } from 'react';
import Link from 'next/link';
import styles from './CompletedDealLibrary.module.css';
import { dealCompanyLinks } from '../../lib/storylines/company-identity';
import { LibraryLayout } from './CompanyProfiles';

export default function CompletedDealLibrary({ catalogue }) {
  const [query, setQuery] = useState('');
  const deals = catalogue.deals.filter(deal => deal.label.toLowerCase().includes(query.toLowerCase()));
  return <LibraryLayout current="deals"><div className={styles.libraryContent}>
    <div className={styles.heading}><h1>Deals</h1></div>
    <label><span className="sr-only">Find a deal or party</span><input className={styles.search}
      type="search" value={query} onChange={event => setQuery(event.target.value)} placeholder="Find a deal or party" /></label>
    <p className={styles.count}>{catalogue.deals.filter(deal => deal.state === 'ready' || deal.termsHref).length} available deals</p>
    <div className={styles.libraryTable}><table className={styles.table}><thead><tr><th>Deal</th><th>Source coverage</th><th>Open</th></tr></thead>
      <tbody>{deals.map(deal => <tr key={deal.key}>
        <td><span className={styles.deal}>{dealCompanyLinks(deal).map((company, index) => <React.Fragment key={company.name}>
          {index > 0 && ' / '}{company.href ? <Link href={company.href} prefetch={false}>{company.name}</Link> : company.name}
        </React.Fragment>)}</span></td>
        <td className={styles.status}>{deal.state === 'ready'
          ? `${deal.recordCount} facts · ${deal.passageCount} source passages` : deal.termsHref ? 'Agreement terms' : 'Saved files unavailable'}</td>
        <td>{deal.state === 'ready' || deal.termsHref ? <div className={styles.actions}>
          {deal.state === 'ready' && <>
          <Link href={deal.href} prefetch={false}>Timeline</Link>
          <Link href={deal.processHref} prefetch={false}>Process</Link>
          <Link href={deal.searchHref} prefetch={false}>Search</Link>
          </>}
          {deal.termsHref && <Link href={deal.termsHref} prefetch={false}>Agreement terms</Link>}
        </div> : <span className={styles.meta}>Not ready to open</span>}</td>
      </tr>)}</tbody></table></div>
    {!deals.length && <p>No deals match this name.</p>}
    {catalogue.unavailableCount > 0 && <p className={styles.notice}>
      {catalogue.unavailableCount} saved {catalogue.unavailableCount === 1 ? 'reading could' : 'readings could'} not be verified and are excluded from search.
    </p>}
    <p className={styles.foot}><Link href="/storylines/deals?saved=1" prefetch={false}>Earlier saved analyses</Link></p>
  </div></LibraryLayout>;
}
