import Link from 'next/link';
import Layout from '../components/Layout';

export async function getServerSideProps() {
  const { listDeals } = require('../lib/ui/data');
  const deals = await listDeals();
  return { props: { deals } };
}

function statusChip(deal) {
  if (deal.storylines_status === 'evaluated') return <span className="chip">evaluated</span>;
  if (deal.storylines_status === 'pending') return <span className="chip warn">extraction queued</span>;
  return <span className="chip warn">{deal.storylines_status}</span>;
}

export default function Home({ deals }) {
  const totalEvents = deals.reduce((n, d) => n + d.event_count, 0);
  const totalStorylines = deals.reduce((n, d) => n + d.storyline_count, 0);
  return (
    <Layout title="Deals">
      <div className="eyebrow">Corpus</div>
      <h1>Deals</h1>
      <p className="sub">
        {deals.length} deals · {totalEvents} extracted events · {totalStorylines} active storylines. Every fact
        links to its verbatim span in the source SEC filing. <Link href="/query">Run a cross-deal query</Link>.
      </p>

      {deals.length === 0 ? (
        <div className="empty">
          No deals in the corpus yet.
          <span className="why">
            deals_local is empty — run the seed ingest (scripts/ingest-seed-corpus.js) to resolve deals from
            Precedent Machine and fetch filings.
          </span>
        </div>
      ) : (
        <div className="dealgrid" style={{ marginTop: 18 }}>
          {deals.map((d) => (
            <Link key={d.deal_id} href={`/deals/${d.deal_id}`} className="dealcard">
              <div className="names">
                {d.pm_target || d.deal_id} <span className="vs">←</span>{' '}
                <span style={{ fontWeight: 500 }}>{d.pm_acquirer || 'unknown acquirer'}</span>
              </div>
              <div className="sub" style={{ marginTop: 4 }}>
                {d.pm_announce_date || 'no announce date'} · {d.pm_sector || 'sector unknown'}
              </div>
              <div className="facts">
                {d.form_types.map((f) => (
                  <span key={f} className="chip form">
                    {f}
                  </span>
                ))}
                {statusChip(d)}
              </div>
              <div className="counts">
                <span>
                  <b>{d.event_count}</b> events
                </span>
                <span>
                  <b>{d.storyline_count}</b> storylines
                </span>
              </div>
            </Link>
          ))}
        </div>
      )}
    </Layout>
  );
}
