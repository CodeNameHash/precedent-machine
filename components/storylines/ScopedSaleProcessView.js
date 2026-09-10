'use strict';

const React = require('react');
const { ReadScopeView } = require('./ReadScopeView.js');
const { ScopedDealOverview } = require('./ScopedDealOverview.js');
const styles = require('./ScopedSaleProcessView.module.css');
const { assertOrdinaryDraftPageMatchesJob, loadOrdinaryDraftPage, loadOrdinaryEvidence,
  loadOrdinaryLinkedProposals }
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

function SaleProcessShell({ jobId, activeView, overviewAvailable, onSelectView, children }) {
  return React.createElement('div', { className: styles.root },
    React.createElement('article', { className: styles.shell,
      'aria-label': 'Storyline deal record', 'data-testid': 'sale-process-shell' },
    React.createElement('nav', { className: styles.nav, 'aria-label': 'Deal navigation' },
      React.createElement('p', { className: styles.product }, 'Corpus'),
      React.createElement('a', { className: styles.allDeals, href: '/storylines/deals' }, 'All deals'),
      React.createElement('div', { className: styles.navList },
        overviewAvailable && React.createElement('button', { className: activeView === 'overview'
          ? styles.navCurrent : styles.navDestination, type: 'button',
        'aria-current': activeView === 'overview' ? 'page' : undefined,
        onClick: () => onSelectView('overview') }, 'Overview'),
        React.createElement('button', { className: activeView === 'sale-process'
          ? styles.navCurrent : styles.navDestination, type: 'button',
        'aria-current': activeView === 'sale-process' ? 'page' : undefined,
        onClick: () => onSelectView('sale-process') }, 'Sale process'),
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
  const [activeView, setActiveView] = React.useState('sale-process');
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
  const overviewAvailable = displayed.scope_kind === 'STORYLINE_RELEASE';
  const selectedView = overviewAvailable ? activeView : 'sale-process';
  return React.createElement(SaleProcessShell, { jobId, activeView: selectedView,
    overviewAvailable, onSelectView: setActiveView },
    selectedView === 'overview'
      ? React.createElement(ScopedDealOverview, { scopeView: displayed,
        evidenceLoader: ({ readScope, evidenceSpanId }) => loadOrdinaryEvidence({
          jobId, readScope, evidenceSpanId }) })
      : React.createElement(React.Fragment, null,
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
      jobId, readScope, evidenceSpanId }),
    linkedProposalsLoader: displayed.scope_kind === 'ANALYSIS_RUN'
      ? ({ analysisSnapshotId, anchorCandidateId, statedRevisionId,
        referencedCandidateId, cursor }) => loadOrdinaryLinkedProposals({ jobId,
        analysisSnapshotId, anchorCandidateId, statedRevisionId, referencedCandidateId, cursor })
      : null })));
}

module.exports = { SaleProcessShell, ScopedSaleProcessView, appendVerifiedDraftPage,
  scopedSaleProcessViewKey };
