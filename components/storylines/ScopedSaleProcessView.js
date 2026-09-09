'use strict';

const React = require('react');
const { ReadScopeView } = require('./ReadScopeView.js');
const styles = require('./ScopedSaleProcessView.module.css');
const { assertOrdinaryDraftPageMatchesJob, loadOrdinaryDraftPage, loadOrdinaryEvidence }
  = require('../../lib/client/ordinary-analysis-client.js');
const { appendOrdinaryAnalysisDraftPage, startOrdinaryAnalysisDraftAssembly,
  verifyOrdinaryAnalysisDraftPageSet }
  = require('../../lib/client/ordinary-analysis-draft-pages.js');

function scopedSaleProcessViewKey({ jobId, scopeView = null, initialDraftPage = null } = {}) {
  const identity = scopeView
    ? `${scopeView.analysis_snapshot_id}:${JSON.stringify(scopeView.read_scope)}`
    : `${initialDraftPage?.analysis_snapshot_id}:${initialDraftPage?.result?.page_set_id}`;
  return `${jobId}:${identity}`;
}

async function appendVerifiedDraftPage(current, page) {
  const next = appendOrdinaryAnalysisDraftPage(current, page);
  if (next.complete) await verifyOrdinaryAnalysisDraftPageSet(next, page);
  return next;
}

function SaleProcessShell({ jobId, children }) {
  return React.createElement('div', { className: styles.root },
    React.createElement('article', { className: styles.shell,
      'aria-label': 'Sale Process deal record', 'data-testid': 'sale-process-shell' },
    React.createElement('nav', { className: styles.nav, 'aria-label': 'Deal navigation' },
      React.createElement('p', { className: styles.product }, 'Corpus'),
      React.createElement('a', { className: styles.allDeals, href: '/storylines/deals' }, 'All deals'),
      React.createElement('div', { className: styles.navList },
        React.createElement('span', { className: styles.navCurrent,
          'aria-current': 'page' }, 'Sale process'),
        React.createElement('a', { className: styles.navAction,
          href: `/admin/storyline-analysis?job_id=${encodeURIComponent(jobId)}` },
        'Open saved analysis'))),
    React.createElement('div', { className: styles.content }, children)));
}

function ScopedSaleProcessView({ jobId, scopeView = null, initialDraftPage = null }) {
  const [assembly, setAssembly] = React.useState(() => initialDraftPage
    ? startOrdinaryAnalysisDraftAssembly(initialDraftPage) : null);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState('');
  const loading = React.useRef(false);
  const displayed = scopeView || assembly?.result;
  async function loadMore() {
    if (!assembly?.state.next_cursor || loading.current) return;
    loading.current = true;
    setBusy(true); setError('');
    try {
      const page = await loadOrdinaryDraftPage({ jobId, cursor: assembly.state.next_cursor });
      assertOrdinaryDraftPageMatchesJob(page, { outcome: {
        analysis_run_id: initialDraftPage.analysis_run_id,
        analysis_snapshot_id: initialDraftPage.analysis_snapshot_id,
        candidate_source_audit_id: initialDraftPage.result.diagnostics?.candidate_source_audit_id
      } });
      setAssembly(await appendVerifiedDraftPage(assembly, page));
    } catch {
      setError('The next saved page could not be verified. Loaded proposals remain open.');
    } finally { loading.current = false; setBusy(false); }
  }
  if (!displayed) return null;
  return React.createElement(SaleProcessShell, { jobId },
    assembly && React.createElement('section', { className: styles.paging,
      'aria-label': 'Saved proposal pages' },
    React.createElement('p', { className: styles.pagingStatus, role: 'status' },
      `Loaded ${assembly.loaded} of ${assembly.total} proposals.`),
    !assembly.complete && React.createElement('button', { className: styles.loadButton,
      type: 'button', disabled: busy, onClick: loadMore
    }, busy ? 'Loading saved proposals…' : 'Load more saved proposals')),
    error && React.createElement('p', { className: styles.error, role: 'alert' }, error),
    React.createElement(ReadScopeView, { scopeView: displayed, navigation: null,
    selectedReview: null, displayTitle: 'Sale Process',
    evidenceLoader: ({ readScope, evidenceSpanId }) => loadOrdinaryEvidence({
      jobId, readScope, evidenceSpanId }) }));
}

module.exports = { ScopedSaleProcessView, appendVerifiedDraftPage, scopedSaleProcessViewKey };
