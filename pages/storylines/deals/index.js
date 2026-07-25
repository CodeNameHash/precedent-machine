// WP-V5-018c-front-door/019 — Library: the 12 deals from deal_summaries (L3,
// live) with headline typed facts + phase digest, linking to deal pages;
// plus the market-stats panel over the 14 agg_stats rows. Server-rendered
// only, via lib/server/library-data.js.

import Shell from '../../../components/chrome/Shell';
import EmptyState from '../../../components/chrome/EmptyState';
import { DealsGrid } from '../../../components/storylines/library/DealsGrid';
import { StatsPanel } from '../../../components/storylines/library/StatsPanel';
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
      deals: result.deals,
      stats: result.stats,
    },
  };
}

export default function DealsLibraryPage({ error, release, deals, stats }) {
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
      <h1 className="mtx-page-title">Deals</h1>
      <p className="mtx-library-release-note">
        release {release.release_id || '(live head)'} · as-of: {release.as_of}
      </p>

      {deals && deals.length ? (
        <DealsGrid deals={deals} />
      ) : (
        <EmptyState title="No deals published" reason="deal_summaries_empty" detail="No deal_summaries rows resolve at this release." />
      )}

      <section className="mtx-deal-page-section">
        <p className="mtx-deal-page-section-title">Market stats</p>
        {stats && stats.length ? (
          <StatsPanel stats={stats} />
        ) : (
          <EmptyState title="No stats published" reason="agg_stats_empty" detail="No agg_stats rows resolve at this release." />
        )}
      </section>
    </Shell>
  );
}
