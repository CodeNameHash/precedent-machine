import React, { useState } from 'react';
import Link from 'next/link';
import styles from './CompanyProfiles.module.css';
import identity from '../../lib/storylines/company-identity';

const roleLabel = role => ({ buyer: 'Buyer', target: 'Target', bidder: 'Bidder' }[role]);
const number = value => Number(value).toLocaleString('en-US', { maximumFractionDigits: 1 });

// Where the company library is served and how it words coverage. Sale Process
// is the default; the research release supplies its own edition
// (components/research/research-library.js) through LibraryEdition.
export const SALE_PROCESS_LIBRARY = Object.freeze({
  companiesBase: '/storylines/companies',
  siteNavigation: true,
  navigationLabel: 'Library navigation',
  statusLabels: Object.freeze({ ready: 'Reading available', source_limited: 'Source-limited', source_identified: 'Process filing identified',
    in_progress: 'Reading in preparation', unavailable: 'Reading unavailable', terms_only: 'Agreement terms available' }),
  roleColumn: 'Role in the library',
  coverageColumn: 'Reading coverage',
  coverageUnavailableCount: true,
  directoryNotice: 'This is the current saved library, not a complete acquisition history. Unavailable readings do not count as zero bids.',
  readingKind: 'available',
});
export const LibraryEdition = React.createContext(SALE_PROCESS_LIBRARY);

function EntityLink({ company }) {
  const href = identity.companyHref(company, React.useContext(LibraryEdition).companiesBase);
  return href ? <Link href={href} prefetch={false}>{company.name}</Link> : <>{company?.name || 'Not identified'}</>;
}

const dealAnchor = deal => `company-deal-${deal.key}`;

export function LibraryLayout({ company, current = 'companies', relatedLinks = [], children }) {
  const [navigationOpen, setNavigationOpen] = useState(false);
  const edition = React.useContext(LibraryEdition);
  if (!edition.siteNavigation && !company && !relatedLinks.length) return <main className={styles.shell}>{children}</main>;
  return <div className={styles.layout}>
    <aside className={styles.navigation} aria-label={edition.navigationLabel}>
      <button className={styles.browseNavigation} type="button" aria-expanded={navigationOpen}
        aria-controls="company-navigation" onClick={() => setNavigationOpen(open => !open)}>
        Browse navigation<span aria-hidden="true">{navigationOpen ? '−' : '+'}</span></button>
      <div className={styles.navigationPanel} id="company-navigation" data-open={navigationOpen}>
        {edition.siteNavigation ? <nav aria-label="Site pages">
          <Link href="/storylines/companies" prefetch={false} aria-current={!company && current === 'companies' ? 'page' : undefined}>Companies</Link>
          <Link href="/storylines/deals" prefetch={false} aria-current={!company && current === 'deals' ? 'page' : undefined}>Deal library</Link>
          <Link href="/storylines/explore" prefetch={false} aria-current={!company && current === 'search' ? 'page' : undefined}>General search</Link>
          {company && <Link href={identity.companyHref(company)} prefetch={false} aria-current="page"
            className={styles.currentCompany}>{company.name}</Link>}
        </nav> : company && <nav aria-label="Companies"><Link href={edition.companiesBase} prefetch={false}>All companies</Link></nav>}
        {relatedLinks.length > 0 && <nav className={styles.dealNavigation} aria-label="Related pages">
          {relatedLinks.map(link => <Link key={link.href} href={link.href} prefetch={false}
            aria-current={link.current ? 'page' : undefined}>{link.label}</Link>)}
        </nav>}
        {company?.deals.length > 0 && <nav className={styles.dealNavigation} aria-label={`${company.name} deals`}>
          <p>Deals</p>{company.deals.map(({ deal }) => <div key={deal.key}>
            <a href={`#${dealAnchor(deal)}`} className={styles.dealJump}>{deal.label}</a>
            {(deal.recordHref || deal.href || deal.processHref || deal.termsHref) && <div className={styles.dealViews}>
              {deal.recordHref && <Link href={deal.recordHref} prefetch={false}>Deal dossier</Link>}
              {deal.href && <Link href={deal.href} prefetch={false}>Timeline</Link>}
              {deal.processHref && <Link href={deal.processHref} prefetch={false}>Process</Link>}
              {deal.termsHref && <Link href={deal.termsHref} prefetch={false}>Agreement terms</Link>}
            </div>}
          </div>)}
        </nav>}
      </div>
    </aside>
    <main className={styles.shell}>{children}</main>
  </div>;
}

function ScopeNote() {
  return <details className={styles.scope}><summary>How these comparisons work</summary>
    <p>Counts cover the saved source events, not every approach made in a transaction. A bid event is a disclosed proposal by a bidder. Target proposals, asset purchases and collaboration proposals are excluded.</p>
    <p>An increase compares consecutive offers by the same bidder, on the same value basis and in the same currency. It does not establish that the bidder topped a rival. Missing prices and different value bases are not compared.</p>
    <p>Upfront increases are shown separately when contingent payments prevent a total-price comparison. They exclude CVR payments and are not added to total-price increases.</p>
    <p>Opening and latest prices refer to the latest disclosed process. A source-reported withdrawal or pause followed by a later offer from that bidder, or a gap of at least a year, separates earlier proposals. Dates or source order must support the sequence. “Latest” does not mean signed consideration.</p>
    <p>Unnamed parties stay within their own deal. These extracted readings have not been human-reviewed. Check the linked source before relying on a figure.</p>
  </details>;
}

export function CompanyIndex({ catalogue }) {
  const edition = React.useContext(LibraryEdition);
  const [query, setQuery] = useState(''), [role, setRole] = useState('all');
  const companies = catalogue.companies.filter(company => [company.name, ...company.aliases].some(name => name.toLowerCase().includes(query.toLowerCase()))
    && (role === 'all' || company.counts[role] > 0));
  return <LibraryLayout>
    <header className={styles.heading}><h1>Companies</h1></header>
    <div className={styles.filters}><label>Find a company<input type="search" value={query} onChange={event => setQuery(event.target.value)}
      placeholder="For example, J&J or BMS" /></label><label>Company role<select value={role} onChange={event => setRole(event.target.value)}>
        <option value="all">All roles</option><option value="buyer">Buyers</option><option value="bidder">Disclosed bidders</option><option value="target">Targets</option>
      </select></label></div>
    <p className={styles.meta} role="status">{companies.length} companies</p>
    <div className={styles.tableScroll} tabIndex={0} role="region" aria-label="Company directory"><table className={styles.directory}>
      <thead><tr><th>Company</th><th>{edition.roleColumn}</th><th>Deals</th><th>{edition.coverageColumn}</th></tr></thead>
      <tbody>{companies.map(company => <tr key={company.id}><th scope="row"><EntityLink company={company} /></th>
        <td>{['buyer', 'target', 'bidder'].filter(role => company.counts[role] && !(role === 'bidder' && company.counts.buyer)).map(roleLabel).join(' · ')}</td>
        <td className={styles.numeric}>{company.counts.deals}</td>
        <td>{company.counts.available}{edition.coverageUnavailableCount && <> available{company.counts.unavailable > 0 && <span className={styles.subtle}> · {company.counts.unavailable} not yet available</span>}</>}</td></tr>)}</tbody>
    </table></div>
    {!companies.length && <p className={styles.empty}>No companies match these filters.</p>}
    <p className={styles.notice}>{edition.directoryNotice}</p>
    <ScopeNote />
  </LibraryLayout>;
}

// A filing states some dates in words and the reading records others as
// YYYY-MM-DD. Show both the way the filing writes them.
function longDate(value) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value || '');
  if (!match) return value;
  const date = new Date(Date.UTC(+match[1], +match[2] - 1, +match[3]));
  if (date.getUTCMonth() !== +match[2] - 1) return value;
  return new Intl.DateTimeFormat('en-US', { year:'numeric', month:'long', day:'numeric', timeZone:'UTC' }).format(date);
}

function Price({ value, event }) {
  return <><span className={styles.price}>{value?.label || 'Not established'}</span>
    {event && <Link className={styles.source} href={event.href} prefetch={false}>{longDate(event.date)}</Link>}</>;
}

function Change({ change }) {
  if (!change) return <span className={styles.subtle}>Not comparable</span>;
  if (change.delta === 0) return <strong className={styles.price}>No change</strong>;
  return <><strong className={styles.price}>{change.label}</strong>
    {change.percent !== null && <span className={styles.subtle}>{change.percent > 0 ? '+' : ''}{number(change.percent)}%</span>}</>;
}

function ComparisonTable({ rows, targetView = false }) {
  return <><p className={styles.scrollHint}>Scroll the table sideways to compare offers.</p><div className={styles.tableScroll} tabIndex={0} role="region" aria-label={targetView ? 'Bidder comparison' : 'Company bid history'}>
    <table className={styles.comparison}><thead><tr><th>{targetView ? 'Bidder' : 'Target'}</th><th>Recent-process bids</th><th>Comparable increases</th>
      <th>Opening offer</th><th>Latest offer</th><th>Opening to latest</th></tr></thead><tbody>
      {rows.map(({ deal, bidder }) => <tr key={`${deal.key}-${bidder?.company.id || 'unavailable'}`}>
        <th scope="row">{targetView ? <><EntityLink company={bidder.company} />{bidder.company.anonymous && <span className={styles.subtle}>Unnamed in this deal</span>}</>
          : <><EntityLink company={deal.target} /><Link className={styles.source} href={deal.processHref || deal.href} prefetch={false}>Open process</Link></>}</th>
        <td className={styles.numeric}>{bidder ? bidder.orderedBidCount || (bidder.unorderedCount ? 'Order not established' : 0) : 'Not established'}
          {!!bidder?.earlierCount && <span className={styles.subtle}>{bidder.earlierCount} earlier, excluded</span>}
          {!!bidder?.unorderedCount && <span className={styles.subtle}>{bidder.unorderedCount} with order not established</span>}</td>
        <td className={styles.numeric}>{bidder?.upfront?.separate ? `${bidder.upfront.increaseCount} upfront` : bidder ? bidder.increaseCount : 'Not established'}
          {bidder?.upfront?.separate && <span className={styles.subtle}>{bidder.steps.some(step=>step.change) ? `${bidder.increaseCount} comparable total increases` : 'Total increases not comparable'}</span>}
          {!!bidder?.unquantifiedIncreaseCount && <span className={styles.subtle}>Plus {bidder.unquantifiedIncreaseCount} without a stated amount</span>}</td>
        <td><Price value={bidder?.first} event={bidder?.firstEvent} />{bidder?.upfront?.separate && <span className={styles.subtle}>Upfront: {bidder.upfront.first?.label || 'Not established'}</span>}</td>
        <td><Price value={bidder?.latest} event={bidder?.lastEvent} />{bidder?.upfront?.separate && <span className={styles.subtle}>Upfront: {bidder.upfront.latest?.label || 'Not established'}</span>}</td>
        <td><Change change={bidder?.change} />{bidder?.upfront?.separate && <div className={styles.subtle}>Upfront: <Change change={bidder.upfront.change} /></div>}</td></tr>)}
    </tbody></table></div></>;
}

function BidEvidence({ bidder }) {
  return <details className={styles.bidEvidence}><summary>{bidder.company.name}: {bidder.bidCount} disclosed bid {bidder.bidCount === 1 ? 'event' : 'events'}</summary>
    <ol>{bidder.steps.map(step => <li key={step.event.id}>
      <div><Link href={step.event.href} prefetch={false}>{step.event.date}</Link>{step.sourceOrderOnly && <span className={styles.subtle}>Source order, exact date not stated</span>}</div>
      <div><strong>{step.ownershipTerms ? 'Ownership terms, not a cash price' : step.value?.label || 'Amount not established'}</strong><p>{step.ownershipTerms || step.event.title}</p>
        {bidder.upfront?.separate && step.upfront && <p>Upfront: {step.upfront.label}{step.upfrontChange && <>. Change: {step.upfrontChange.label}</>}</p>}
        {step.change && <p className={styles.change}>{step.change.delta > 0 ? 'Increase' : step.change.delta < 0 ? 'Decrease' : 'No price change'}
          {' '}from its previous comparable offer: {step.change.label}.
          {step.priorEvent && <> <Link href={step.priorEvent.href} prefetch={false}>Previous offer source</Link></>}</p>}</div>
    </li>)}</ol>
    {bidder.earlier.length > 0 && <><h4>Earlier process, excluded from this price comparison</h4><ul className={styles.additional}>{bidder.earlier.map(step =>
      <li key={step.event.id}><Link href={step.event.href} prefetch={false}>{step.event.date}</Link>: {step.value?.label || step.event.title}</li>)}</ul></>}
    {bidder.boundaries?.map(boundary=><p key={`${boundary.event.id}-${boundary.recordId}`}>{boundary.text}{' '}<Link href={boundary.event.href} prefetch={false}>Source</Link></p>)}
    {bidder.unordered.length > 0 && <><h4>Order not established, excluded from this price comparison</h4><ul className={styles.additional}>{bidder.unordered.map(event =>
      <li key={event.id}><Link href={event.href} prefetch={false}>{event.date}: {event.title}</Link></li>)}</ul></>}
  </details>;
}

function DealSources({ deal }) {
  return <div className={styles.actions}>{deal.recordHref && <Link href={deal.recordHref} prefetch={false}>Deal dossier</Link>}
    {deal.href && <Link href={deal.href} prefetch={false}>Timeline and sources</Link>}
    {deal.processHref && <Link href={deal.processHref} prefetch={false}>Process</Link>}
    {deal.termsHref && <Link href={deal.termsHref} prefetch={false}>Agreement terms</Link>}
    {deal.sources?.map(source => <a href={source.url} key={source.url} target="_blank" rel="noreferrer">{source.label}</a>)}</div>;
}

// `overview` is the host page's own account of the company, shown under the
// name. The deals it already covers (coveredDealKeys) leave the history below,
// and the page-level note about missing readings goes with them.
export function CompanyDetail({ company, overview = null, coveredDealKeys = [] }) {
  const edition = React.useContext(LibraryEdition);
  const history = company.deals.filter(({ deal }) => !coveredDealKeys.includes(deal.key));
  const bidRelations = company.deals.filter(row => row.roles.includes('buyer') || row.roles.includes('bidder'));
  const comparisons = bidRelations.filter(row => row.deal.state === 'ready').map(row => ({ deal: row.deal,
    bidder: row.deal.bidders.find(bidder => bidder.company.id === company.id) })).filter(row => row.bidder);
  const canCount = company.counts.bidder > 0;
  return <LibraryLayout company={company}>
    <header className={styles.heading}><h1>{company.name}</h1></header>
    {overview}
    {canCount && <dl className={styles.metrics}>
      <div><dt>Disclosed bid events</dt><dd>{company.counts.bidEvents}<span>Across saved bidder histories</span></dd></div>
      <div><dt>Comparable total-price increases</dt><dd>{company.counts.increases}<span>Same bidder and value basis</span></dd></div>
      {company.counts.separateUpfrontHistories > 0 && <div><dt>Separate upfront increases</dt><dd>{company.counts.upfrontIncreases}
        <span>Mixed-consideration histories, not added to total-price increases</span></dd></div>}
    </dl>}
    {!overview && company.counts.unavailable > 0 && <p className={styles.notice}>{company.counts.unavailable} linked {company.counts.unavailable === 1 ? 'deal has' : 'deals have'} no {edition.readingKind} process reading. Bid counts and increases for those deals are unavailable, not zero.</p>}
    {comparisons.length > 0 && <section className={styles.section}><div className={styles.sectionHeading}><h2>Bid history across deals</h2>
      <p>Only comparable, source-linked values are used to calculate changes.</p></div><ComparisonTable rows={comparisons} /></section>}
    {history.length > 0 && <section className={styles.section}><div className={styles.sectionHeading}><h2>{overview ? 'Sale process and other deals' : 'Deal history'}</h2></div>
      {history.map(({ deal, roles }) => <article className={styles.deal} key={deal.key} id={dealAnchor(deal)}>
        <div className={styles.dealHeading}><div><p className={styles.eyebrow}>{roles.filter(role => role !== 'bidder' || !roles.includes('buyer')).map(roleLabel).join(' · ')}</p>
          <h3><EntityLink company={deal.target} /><span className={styles.slash}> / </span><EntityLink company={deal.buyer} /></h3></div>
          <span className={styles.status}>{edition.statusLabels[deal.state]}</span></div>
        {deal.announcedOn && <p className={styles.meta}>Announced {deal.announcedOn}</p>}
        {deal.consideration && <p className={styles.consideration}>{deal.consideration}<span className={styles.subtle}>Announced consideration, not an opening bid</span></p>}
        <DealSources deal={deal} />
        {deal.state !== 'ready' && deal.state !== 'directory' && <p className={styles.notice}>{deal.coverageNote || 'The saved process reading could not be verified. No bid metrics are calculated.'}</p>}
        {deal.state === 'ready' && roles.includes('target') && <>
          {deal.bidders.length ? <ComparisonTable rows={deal.bidders.map(bidder => ({ deal, bidder }))} targetView />
            : <p className={styles.notice}>No bidder proposals could be identified from the saved facts. This does not establish that no bids were made.</p>}</>}
        {deal.state === 'ready' && deal.bidders.filter(bidder => roles.includes('target') || bidder.company.id === company.id).map(bidder =>
          <BidEvidence key={bidder.company.id} bidder={bidder} />)}
        {deal.excludedAssetProposals?.length > 0 && <details className={styles.bidEvidence}>
          <summary>{deal.excludedAssetProposals.length} {deal.excludedAssetProposals.some(event=>event.scope==='COLLABORATION')?'asset or collaboration':'asset'} {deal.excludedAssetProposals.length === 1 ? 'proposal' : 'proposals'} excluded from company-acquisition counts</summary>
          <ul className={styles.additional}>{deal.excludedAssetProposals.map(event => <li key={event.id}>
            <Link href={event.href} prefetch={false}>{event.date}: {event.title}</Link></li>)}</ul></details>}
        {deal.state === 'ready' && roles.includes('buyer') && !deal.bidders.some(bidder => bidder.company.id === company.id)
          && <p className={styles.notice}>The saved facts do not identify this company as the individual maker of a proposal. Joint or unnamed bidders remain separate. <Link href={deal.processHref} prefetch={false}>View all bidders in the process</Link>.</p>}
      </article>)}
    </section>}
    {(!overview || history.length > 0) && <ScopeNote />}
  </LibraryLayout>;
}

export function CompanyAccessRequired() {
  return <LibraryLayout><header className={styles.heading}><h1>Reviewer access required</h1></header>
    <p>Reload this page with the saved review credentials.</p></LibraryLayout>;
}
