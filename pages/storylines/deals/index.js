// WP-V5-018c-front-door/019 — Library: the 12 deals from deal_summaries (L3,
// live) with headline typed facts + phase digest, linking to deal pages;
// plus the market-stats panel over the 14 agg_stats rows. Server-rendered
// only, via lib/server/library-data.js.
//
// Design-polish reversal (Ben, 2026-07-25): "go back to exactly what we had
// before — the table style that looks like the precedent machine landing
// page, just with the data added at the top." The deals list is the legacy
// Deal Repo table (pages/index.js), reused wholesale through
// components/legacy/DealTable.jsx rather than the card grid this page used
// to render (DealsGrid.js, still on disk but no longer wired here). Above
// the table: the release stamp (TrustStrip) and the market stats as a
// condensed strip (StatsStrip.js) — not a card grid — so the "data at the
// top" reads in the same legacy typographic language as the table below it.

import Head from 'next/head';
import Link from 'next/link';
import { format, parseISO } from 'date-fns';
import Shell from '../../../storylines/components/chrome/Shell';
import EmptyState from '../../../storylines/components/chrome/EmptyState';
import { TrustStrip } from '../../../storylines/components/chrome/fidelity/TrustStrip';
import { TypedNumber } from '../../../storylines/components/chrome/fidelity/TypedNumber';
import { StatsStrip } from '../../../storylines/components/storylines/library/StatsStrip';
import { DealTable } from '../../../storylines/components/legacy/DealTable';
import { loadLibraryPage } from '../../../storylines/lib/server/library-data';
import ProductNavigation from '../../../storylines/components/chrome/ProductNavigation';
import { savedDealHref } from '../../../storylines/components/chrome/ProductNavigation';
import CompletedDealLibrary from '../../../storylines/components/storylines/CompletedDealLibrary';

export async function getServerSideProps(context) {
  const { resolveDealsPage } = require('../../../storylines/lib/admin/deals-page');
  const { loadOrdinaryAnalysisSearchPage } = require('../../../storylines/lib/server/ordinary-analysis-search-route');
  return resolveDealsPage({ context, env: process.env,
    completedLoader: require('../../../storylines/lib/server/deal-terms-product').loadUnifiedDealCatalogue,
    searchLoader: loadOrdinaryAnalysisSearchPage, libraryLoader: loadLibraryPage });
}

const DEAL_COLUMNS = [
  {
    key: 'target',
    label: 'Target',
    render: (d) => (
      <span className="block font-ui text-[13px] font-bold text-ink group-hover:text-accent">
        {d.target || 'target unknown'}
      </span>
    ),
  },
  {
    key: 'acquirer',
    label: 'Acquirer',
    render: (d) => <span className="font-ui text-[12px] text-ink/80">{d.acquirer || 'acquirer unknown'}</span>,
  },
  {
    key: 'announced',
    label: 'Announced',
    render: (d) => (
      <span className="font-ui text-[12px] tabular-nums text-inkLight">
        {d.announce_date ? format(parseISO(d.announce_date), 'MMM yyyy') : '—'}
      </span>
    ),
  },
  {
    key: 'sector',
    label: 'Sector',
    render: (d) => <span className="font-ui text-[11px] text-inkLight">{d.sector || 'sector unrecorded'}</span>,
  },
  {
    key: 'value',
    label: 'Value',
    align: 'right',
    render: (d) =>
      d.headline_per_share ? (
        <TypedNumber number={d.headline_per_share} className="mtx-library-deal-headline-value" />
      ) : (
        <span className="font-ui text-[12px] text-inkLight">—</span>
      ),
  },
];

function DealsLibraryContent({ error, release, releaseStamp, deals, stats,
  savedCatalogue = null, authenticationRequired = false, catalogueUnavailable = false, currentReadings = null,
  completedCatalogue = null }) {
  if (authenticationRequired) return <><ProductNavigation pathname="/storylines/deals" privateTools />
    <main className="brf" style={{ minHeight: '100vh', padding: 32 }}><h1>Reviewer access required</h1>
      <p>Reload this page with the saved review credentials.</p></main></>;
  if (completedCatalogue) return <><ProductNavigation pathname="/storylines/deals" privateTools />
    <CompletedDealLibrary catalogue={completedCatalogue} /></>;
  if (currentReadings) return <><ProductNavigation pathname="/storylines/deals" privateTools />
    <main className="brf" style={{ minHeight: '100vh', padding: 32 }}>
      <h1>Deals</h1>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 280px), 1fr))', gap: 16, marginTop: 24 }}>
        {currentReadings.map(reading => <article key={reading.href} style={{ border: '1px solid #ccc', padding: 20 }}>
          <h2 style={{ margin: '0 0 18px', fontSize: 22 }}>{reading.label}</h2>
          <Link className="brf-btn" href={reading.href}>Open deal</Link>
        </article>)}
      </div>
      <p style={{ marginTop: 32 }}><Link href="/storylines/deals?saved=1" prefetch={false} className="brf-btn">Earlier saved analyses</Link></p>
    </main></>;
  if (catalogueUnavailable) return <><ProductNavigation pathname="/storylines/deals" privateTools />
    <main className="brf" style={{ minHeight: '100vh', padding: 32 }}><h1>Deals</h1>
      <p role="alert">Saved deals could not be verified. Reload to retry.</p></main></>;
  if (savedCatalogue) return <><ProductNavigation pathname="/storylines/deals" privateTools />
    <main className="brf" style={{ minHeight: '100vh', padding: 32 }}>
      <h1>Deals</h1><p>Saved evaluation results. Drafts are not reviewed precedent.</p>
      <div style={{ borderTop: '2px solid #111', marginTop: 24 }}>
        {savedCatalogue.scopes.length === 0 && <p>No verified saved deals are available.</p>}
        {savedCatalogue.scopes.map(scope => {
          const locator = scope.result_locator;
          const href = savedDealHref(locator);
          return <article key={scope.scope_key} style={{ padding: '18px 0', borderBottom: '1px solid #bbb' }}>
            <p className="brf-label brf-label-9">{scope.lane === 'REVIEWED' ? 'Reviewed' : 'Saved draft, not precedent'}</p>
            <h2 style={{ margin: '6px 0 10px', fontSize: 20 }}>{scope.label}</h2>
            <Link href={href} className="brf-btn">Open deal</Link>
          </article>;
        })}
      </div>
    </main></>;
  if (error) {
    return (
      <Shell title="Deals">
        <h1 className="mtx-page-title">Deals</h1>
        <EmptyState title="Library could not load" reason="server_read_error" detail={error} />
      </Shell>
    );
  }

  return (
    <Shell title="Deals">
      <Head>
        <title>Deal Repo — Deal Storylines</title>
      </Head>
      <h1 className="mtx-page-title">Deals</h1>
      <TrustStrip release={releaseStamp} emptyReason="no coverage block on this page — release stamp only" />

      <section className="mtx-deal-page-section">
        <p className="mtx-deal-page-section-title">Market stats</p>
        {stats && stats.length ? (
          <StatsStrip stats={stats} />
        ) : (
          <EmptyState title="No stats published" reason="agg_stats_empty" detail="No agg_stats rows resolve at this release." />
        )}
      </section>

      {deals && deals.length ? (
        <DealTable deals={deals} hrefFor={(d) => `/storylines/deals/${d.deal_id}`} columns={DEAL_COLUMNS} emptyMessage="No deals published." />
      ) : (
        <EmptyState title="No deals published" reason="deal_summaries_empty" detail="No deal_summaries rows resolve at this release." />
      )}
    </Shell>
  );
}

export default function DealsLibraryPage(props) {
  return <><Head><title>Deals | Deal Storylines</title></Head>
    <DealsLibraryContent {...props} /></>;
}
