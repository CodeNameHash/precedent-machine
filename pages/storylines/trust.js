import Shell from '../../storylines/components/chrome/Shell';
import EmptyState from '../../storylines/components/chrome/EmptyState';

let scopedTrustPageLoader;

export async function getServerSideProps(context) {
  const scopedTrust = require('../../storylines/lib/server/scoped-trust-report.js');
  scopedTrustPageLoader ??= scopedTrust.createScopedTrustPageLoader();
  return scopedTrustPageLoader(context);
}

const ERROR_TEXT = {
  authentication_required: 'Sign in with an authorised reviewer credential.',
  trust_not_ready: 'The selected saved analysis is not ready.',
  trust_unavailable: 'The selected saved trust record is unavailable.'
};
const PAGE_STYLE = { boxSizing: 'border-box', minWidth: 0, width: '100%',
  maxWidth: 'calc(100vw - 2 * var(--mtx-space-3))', overflowWrap: 'anywhere' };
const ID_STYLE = { display: 'block', maxWidth: '100%', whiteSpace: 'normal',
  overflowWrap: 'anywhere' };

function countLabel(count, singular) {
  return `${count} ${singular}${count === 1 ? '' : 's'}`;
}

function JsonDetails({ label, value }) {
  return (
    <details>
      <summary style={{ overflowWrap: 'anywhere' }}>{label}</summary>
      <pre style={{ whiteSpace: 'break-spaces', overflowWrap: 'anywhere', maxWidth: '100%' }}>
        {JSON.stringify(value, null, 2)}
      </pre>
    </details>
  );
}

function RecordedList({ items, empty, label }) {
  if (items.length === 0) return <p>{empty}</p>;
  return (
    <ul>
      {items.map((item, index) => (
        <li key={item.candidate_id || item.candidate_exclusion_id || index}>
          <JsonDetails label={`${item.concept_id || item.validation_error || label}: ${
            item.candidate_id || item.candidate_exclusion_id || index + 1}`} value={item} />
        </li>
      ))}
    </ul>
  );
}

export function ScopedTrustReportView({ errorCode, report }) {
  if (errorCode || !report) {
    return (
      <Shell title="Trust report">
        <div style={PAGE_STYLE}>
          <h1 className="mtx-page-title">Trust report</h1>
          <EmptyState title="Trust report could not load" reason={errorCode || 'trust_unavailable'}
            detail={ERROR_TEXT[errorCode] || ERROR_TEXT.trust_unavailable} />
        </div>
      </Shell>
    );
  }

  const coverage = report.execution_coverage;
  const trustExcluded = report.recorded_exclusions.trust_excluded_items;
  const extractionExcluded = report.recorded_exclusions.extraction_exclusions;
  const human = report.provenance.human_review_scope;
  return (
    <Shell title="Trust report">
      <div style={PAGE_STYLE} data-testid="scoped-trust-report">
        <h1 className="mtx-page-title">Trust report</h1>
        <p className="mtx-trust-report-scope">
          Selected saved scope: <code style={ID_STYLE}>
          {JSON.stringify(report.read_scope)}
          </code>
        </p>

      <div className="mtx-trust-report-headline" data-testid="trust-report-headline">
        <div className="mtx-trust-report-stat">
          <span className="mtx-trust-report-stat-label">scope</span>
          <span className="mtx-trust-report-stat-value">{report.scope_kind}</span>
        </div>
        <div className="mtx-trust-report-stat">
          <span className="mtx-trust-report-stat-label">saved status</span>
          <span className="mtx-trust-report-stat-value">{report.status}</span>
        </div>
        <div className="mtx-trust-report-stat">
          <span className="mtx-trust-report-stat-label">source execution</span>
          <span className="mtx-trust-report-stat-value">{coverage.status}</span>
        </div>
        <div className="mtx-trust-report-stat">
          <span className="mtx-trust-report-stat-label">processed source units</span>
          <span className="mtx-trust-report-stat-value">
            {countLabel(coverage.processed_source_unit_ids.length, 'processed source unit')}
          </span>
        </div>
        <div className="mtx-trust-report-stat">
          <span className="mtx-trust-report-stat-label">failed source units</span>
          <span className="mtx-trust-report-stat-value">
            {countLabel(coverage.failed_source_unit_ids.length, 'failed source unit')}
          </span>
        </div>
      </div>
      <p>Source execution is a processing status. Even COMPLETE does not mean that the facts are complete.</p>

      <section className="mtx-deal-page-section">
        <p className="mtx-deal-page-section-title">Saved identity</p>
        <dl>
          <div><dt>Transaction</dt><dd><code style={ID_STYLE}>{report.transaction_id}</code></dd></div>
          <div><dt>Analysis snapshot</dt><dd><code style={ID_STYLE}>{report.analysis_snapshot_id}</code></dd></div>
          {report.release && <>
            <div><dt>Storyline release</dt><dd>
              <code style={ID_STYLE}>{report.release.storyline_release_id}</code>
            </dd></div>
            <div><dt>Reviewed snapshot</dt><dd>
              <code style={ID_STYLE}>{report.release.reviewed_snapshot_id}</code>
            </dd></div>
          </>}
        </dl>
      </section>

      <section className="mtx-deal-page-section">
        <p className="mtx-deal-page-section-title">Saved provenance</p>
        <p>{report.provenance.machine_draft ? 'Machine draft. No displayed item is a reviewed fact.'
          : 'Reviewed release. Only its saved accepted revisions are in this scope.'}</p>
        {human ? <dl>
          <div><dt>Human review coverage</dt><dd>{human.coverage_state}</dd></div>
          <div><dt>Legal coverage confirmed</dt><dd>{String(human.legal_coverage_confirmed)}</dd></div>
          <div><dt>Absence confirmed</dt><dd>{String(human.absence_confirmed)}</dd></div>
          <div><dt>Qualification effect</dt><dd>{human.qualification_effect}</dd></div>
        </dl> : <p>No human-review scope is recorded for this saved view.</p>}
      </section>

      <section className="mtx-deal-page-section">
        <p className="mtx-deal-page-section-title">
          {countLabel(trustExcluded.length, 'trust exclusion recorded')}
        </p>
        <p>The counts show only findings recorded in this scope. This does not prove that no other issue exists.</p>
        <RecordedList items={trustExcluded} label="Trust exclusion"
          empty="No trust exclusion is recorded in this scope. This does not prove that no other issue exists." />
      </section>

      <section className="mtx-deal-page-section">
        <p className="mtx-deal-page-section-title">
          {countLabel(extractionExcluded.length, 'extraction exclusion recorded')}
        </p>
        <RecordedList items={extractionExcluded} label="Extraction exclusion"
          empty="No extraction exclusion is recorded in this scope. This does not prove that no other issue exists." />
      </section>

      <section className="mtx-deal-page-section">
        <p className="mtx-deal-page-section-title">Saved source gaps</p>
        <JsonDetails label={`${countLabel(coverage.source_gaps.length, 'source gap')} recorded`}
          value={coverage.source_gaps} />
      </section>

      <section className="mtx-deal-page-section">
        <p className="mtx-deal-page-section-title">Saved trust record</p>
        <JsonDetails label="Open exact saved trust data" value={report.trust} />
      </section>
      </div>
    </Shell>
  );
}

export default ScopedTrustReportView;
