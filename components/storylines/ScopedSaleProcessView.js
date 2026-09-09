'use strict';

const React = require('react');
const { ReadScopeView } = require('./ReadScopeView.js');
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
  return React.createElement(React.Fragment, null,
    React.createElement('nav', { 'aria-label': 'Saved analysis navigation' },
      React.createElement('a', { href: `/admin/storyline-analysis?job_id=${encodeURIComponent(jobId)}` },
        'Open saved analysis')),
    assembly && React.createElement('p', { role: 'status' },
      `Loaded ${assembly.loaded} of ${assembly.total} proposals.`),
    assembly && !assembly.complete && React.createElement('button', {
      type: 'button', disabled: busy, onClick: loadMore
    }, busy ? 'Loading saved proposals…' : 'Load more saved proposals'),
    error && React.createElement('p', { role: 'alert' }, error),
    React.createElement(ReadScopeView, { scopeView: displayed, navigation: null,
    selectedReview: null, displayTitle: 'Sale Process',
    evidenceLoader: ({ readScope, evidenceSpanId }) => loadOrdinaryEvidence({
      jobId, readScope, evidenceSpanId }) }));
}

module.exports = { ScopedSaleProcessView, appendVerifiedDraftPage, scopedSaleProcessViewKey };
