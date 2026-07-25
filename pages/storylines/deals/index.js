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
import { format, parseISO } from 'date-fns';
import Shell from '../../../components/chrome/Shell';
import EmptyState from '../../../components/chrome/EmptyState';
import { TrustStrip } from '../../../components/chrome/fidelity/TrustStrip';
import { TypedNumber } from '../../../components/chrome/fidelity/TypedNumber';
import { StatsStrip } from '../../../components/storylines/library/StatsStrip';
import { DealTable } from '../../../components/legacy/DealTable';
import { loadLibraryPage } from '../../../lib/server/library-data';

export async function getServerSideProps() {
  let result;
  try {
    result = await loadLibraryPage();
  } catch (err) {
    return { props: { error: err.message || String(err) } };
  }
  return {
    props: {
      release: { release_id: result.release.release_id, as_of: result.release.as_of },
      releaseStamp: result.releaseStamp,
      deals: result.deals,
      stats: result.stats,
    },
  };
}

const DEAL_COLUMNS = [
  {
    key: 'target',
    label: 'Target',
    render: (d) => (
      <span className="block font-body text-[13px] font-bold text-foreground group-hover:text-brand">
        {d.target || 'target unknown'}
      </span>
    ),
  },
  {
    key: 'acquirer',
    label: 'Acquirer',
    render: (d) => <span className="font-body text-[12px] text-foreground/80">{d.acquirer || 'acquirer unknown'}</span>,
  },
  {
    key: 'announced',
    label: 'Announced',
    render: (d) => (
      <span className="font-body text-[12px] tabular-nums text-muted-foreground">
        {d.announce_date ? format(parseISO(d.announce_date), 'MMM yyyy') : '—'}
      </span>
    ),
  },
  {
    key: 'sector',
    label: 'Sector',
    render: (d) => <span className="font-body text-[11px] text-muted-foreground">{d.sector || 'sector unrecorded'}</span>,
  },
  {
    key: 'value',
    label: 'Value',
    align: 'right',
    render: (d) =>
      d.headline_per_share ? (
        <TypedNumber number={d.headline_per_share} className="mtx-library-deal-headline-value" />
      ) : (
        <span className="font-body text-[12px] text-muted-foreground">—</span>
      ),
  },
];

export default function DealsLibraryPage({ error, release, releaseStamp, deals, stats }) {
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
