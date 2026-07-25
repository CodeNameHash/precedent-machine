// WP-V5-018c-front-door/019 — the trust report route (scope item 5): a
// simple server-rendered page over lib/trust/report.js's buildTrustReport()
// (import only, never modified), rendered with the Mergertrace tokens. Reads
// the report directly server-side (one call, same process) rather than
// round-tripping through /api/trust/report — that HTTP route exists too
// (pages/api/trust/report.js) for external/CLI consumers, matching the
// scripts/trust-report.js CLI pattern already documented in lib/trust/report.js.
//
// Note: buildTrustReport's numbers are NOT the query-exec {value, unit,
// basis_ref} envelope (IV.5 rule 1 governs SERVING payloads; this is an
// internal audit report over the lineage ledger, II.8) — TypedNumber is not
// used here for that reason; every percentage still names its denominator in
// the report JSON itself (examined_pct/raw_pct, both disclosed), and every
// null is rendered with its plain-English meaning, never a fabricated 0%.

import Shell from '../../components/chrome/Shell';
import EmptyState from '../../components/chrome/EmptyState';
import { getServerClient } from '../../lib/server/data-layer';
import { buildTrustReport } from '../../lib/trust/report';

export async function getServerSideProps({ query }) {
  const dealId = typeof query.deal_id === 'string' ? query.deal_id : null;
  try {
    const client = getServerClient();
    const report = await buildTrustReport(client, { deal_id: dealId });
    return { props: { report } };
  } catch (err) {
    return { props: { error: err.message || String(err) } };
  }
}

function pct(v) {
  return v === null || v === undefined ? '— (not computed)' : `${(v * 100).toFixed(1)}%`;
}

export default function TrustReportPage({ error, report }) {
  if (error) {
    return (
      <Shell title="Trust report">
        <h1 className="mtx-page-title">Trust report</h1>
        <EmptyState title="Trust report could not load" reason="server_read_error" detail={error} />
      </Shell>
    );
  }

  const h = report.headline;
  return (
    <Shell title="Trust report">
      <h1 className="mtx-page-title">Trust report</h1>
      <p className="mtx-trust-report-scope">
        scope: {report.scope.deal_id ? `deal ${report.scope.deal_id}` : `corpus (${h.deals} deals)`} · report version {report.report_version}
      </p>

      <div className="mtx-trust-report-headline" data-testid="trust-report-headline">
        <div className="mtx-trust-report-stat">
          <span className="mtx-trust-report-stat-label">actions</span>
          <span className="mtx-trust-report-stat-value">{h.actions}</span>
        </div>
        <div className="mtx-trust-report-stat">
          <span className="mtx-trust-report-stat-label">quotes verified</span>
          <span className="mtx-trust-report-stat-value">{pct(h.quotes_verified_pct)}</span>
        </div>
        <div className="mtx-trust-report-stat">
          <span className="mtx-trust-report-stat-label">quotes unjudgeable (&lt;12 chars)</span>
          <span className="mtx-trust-report-stat-value">{h.quotes_unjudgeable}</span>
        </div>
        <div className="mtx-trust-report-stat">
          <span className="mtx-trust-report-stat-label">chain intact</span>
          <span className="mtx-trust-report-stat-value">{h.chain_intact ? 'yes' : `no — ${h.chain_exceptions} exception(s)`}</span>
        </div>
        <div className="mtx-trust-report-stat">
          <span className="mtx-trust-report-stat-label">open receipts</span>
          <span className="mtx-trust-report-stat-value">{h.open_receipts}</span>
        </div>
        <div className="mtx-trust-report-stat">
          <span className="mtx-trust-report-stat-label">revision law</span>
          <span className="mtx-trust-report-stat-value">{h.revision_law_ok ? 'ok' : 'mismatches found'}</span>
        </div>
        <div className="mtx-trust-report-stat">
          <span className="mtx-trust-report-stat-label">active release</span>
          <span className="mtx-trust-report-stat-value">{h.active_release_id || 'none'}</span>
        </div>
      </div>

      <section className="mtx-deal-page-section">
        <p className="mtx-deal-page-section-title">Per-deal ({report.per_deal.length})</p>
        <table className="mtx-trust-report-table">
          <thead>
            <tr>
              <th>deal</th>
              <th>actions</th>
              <th>quotes verified</th>
              <th>coverage (examined)</th>
              <th>open-world</th>
              <th>guard-failed</th>
            </tr>
          </thead>
          <tbody>
            {report.per_deal.map((d) => (
              <tr key={d.deal_id}>
                <td>
                  <a href={`/storylines/deals/${d.deal_id}`}>{d.target || d.deal_id}</a>
                </td>
                <td>{d.actions}</td>
                <td>{pct(d.quotes.verified_pct)}</td>
                <td>{pct(d.coverage.examined_pct)}</td>
                <td>{d.flags.open_world}</td>
                <td>{d.flags.guard_failed}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      <p className="mtx-trust-report-api-note">
        machine-readable: <code>/api/trust/report{report.scope.deal_id ? `?deal_id=${report.scope.deal_id}` : ''}</code>
      </p>
    </Shell>
  );
}
