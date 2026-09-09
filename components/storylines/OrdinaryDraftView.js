const React = require('react');
const { useEffect, useRef, useState } = React;
const { ReadScopeView } = require('./ReadScopeView.js');
const { createOrdinarySelectedReviewClient } = require('../../lib/client/ordinary-selected-review-client.js');
const { createOrdinarySelectedReviewController } = require('../../lib/client/ordinary-selected-review-controller.js');
const { loadOrdinaryReviewedRelease } = require('../../lib/client/ordinary-analysis-client.js');

function saleProcessHref(jobId, scopeView) {
  if (!/^ordinary-analysis-job:[a-f0-9]{64}$/.test(jobId || '')
    || typeof scopeView?.transaction_id !== 'string' || !scopeView.transaction_id) return null;
  const query = new URLSearchParams({ job_id: jobId });
  return `/storylines/deals/${encodeURIComponent(scopeView.transaction_id)}?${query}`;
}

const unavailable = {
  state: 'UNAVAILABLE', mode: 'CALIBRATION', selectedCandidateIds: [], batch: null,
  draftsByCandidateId: {}, busy: false, message: 'Optional selected review is unavailable. The draft remains unchanged.',
  createPending: false
};

function Inner({ jobId, scopeView, reviewScopeExtensionRef,
  selectedReviewClientFactory = createOrdinarySelectedReviewClient,
  selectedReviewControllerFactory = createOrdinarySelectedReviewController, ...props }) {
  const [review, setReview] = useState({ ...unavailable, state: 'LOADING', message: 'Loading optional selected review.' });
  const controllerRef = useRef(null);
  const releaseRequestRef = useRef(0);
  const initialScopeView = useRef(scopeView).current;
  const [displayedScope, setDisplayedScope] = useState(scopeView);
  const [viewMessage, setViewMessage] = useState('');
  const snapshotId = scopeView.analysis_snapshot_id;
  useEffect(() => {
    let controller;
    try {
      if (!window.localStorage || !window.navigator?.locks || typeof window.fetch !== 'function') throw new Error();
      const client = selectedReviewClientFactory({ storage: window.localStorage,
        locks: window.navigator.locks, fetcher: window.fetch.bind(window) });
      controller = selectedReviewControllerFactory({ job_id: jobId, scopeView: initialScopeView, client,
        onChange: setReview });
      controllerRef.current = controller;
      const extend = nextScope => controller.extendVerifiedScope(nextScope);
      if (reviewScopeExtensionRef) reviewScopeExtensionRef.current = {
        state: 'ACTIVE', extendVerifiedScope: extend };
      controller.initialise();
    } catch {
      if (reviewScopeExtensionRef) reviewScopeExtensionRef.current = { state: 'UNAVAILABLE' };
      setReview(unavailable);
    }
    return () => {
      controller?.dispose(); controllerRef.current = null;
      if (reviewScopeExtensionRef) reviewScopeExtensionRef.current = { state: 'PENDING' };
    };
  }, [jobId, snapshotId, initialScopeView, reviewScopeExtensionRef,
    selectedReviewClientFactory, selectedReviewControllerFactory]);
  useEffect(() => {
    try {
      controllerRef.current?.extendVerifiedScope(scopeView);
      setDisplayedScope(current => current.scope_kind === 'ANALYSIS_RUN' ? scopeView : current);
    } catch { /* The parent has retained the last accepted scope. */ }
  }, [scopeView]);
  async function openRelease(storylineReleaseId) {
    const request = ++releaseRequestRef.current;
    setViewMessage('Opening reviewed version…');
    try {
      const loaded = await loadOrdinaryReviewedRelease({ jobId,
        storylineReleaseId, fetcher: window.fetch.bind(window) });
      if (request !== releaseRequestRef.current || controllerRef.current === null) return;
      if (loaded.analysis_snapshot_id !== initialScopeView.analysis_snapshot_id) throw new Error();
      setDisplayedScope(loaded.result); setViewMessage('');
    } catch {
      if (request === releaseRequestRef.current) {
        setViewMessage('The reviewed version could not be verified. The draft remains open.');
      }
    }
  }
  const selectedReview = { ...review,
    onToggle: id => controllerRef.current?.toggle(id),
    onModeChange: mode => controllerRef.current?.setMode(mode),
    onCreate: () => controllerRef.current?.create(),
    onRetryCreate: () => controllerRef.current?.retryCreate(),
    onDraftChange: (candidateId, patch) => controllerRef.current?.updateDraft(candidateId, patch),
    onEditTerminal: candidateId => controllerRef.current?.beginTerminalEdit(candidateId),
    onCloseTerminal: candidateId => controllerRef.current?.closeTerminalEdit(candidateId),
    onDecide: input => controllerRef.current?.decide(input),
    onRefresh: () => controllerRef.current?.refresh(),
    onRetry: candidateId => controllerRef.current?.retryPending(candidateId),
    onBeginNewIntent: candidateId => controllerRef.current?.beginNewIntent?.(candidateId),
    onNewSelection: input => controllerRef.current?.beginNewSelection?.(input),
    onOpenReviewGroup: input => controllerRef.current?.openReviewGroup?.(input),
    onOpenDiscoveredReviewGroup: group => controllerRef.current?.openDiscoveredReviewGroup?.(group),
    onLoadMoreDiscoveredReviewGroups: () => controllerRef.current?.loadMoreDiscoveredReviewGroups?.(),
    onRetryDiscovery: () => controllerRef.current?.retryDiscovery?.(),
    onShowCurrentReview: () => controllerRef.current?.showCurrentReview?.(),
    onNewCreateIntent: () => controllerRef.current?.beginNewCreateIntent?.(),
    onPublish: () => controllerRef.current?.publishReviewedVersion?.(),
    onRetryPublication: () => controllerRef.current?.retryPublication?.(),
    onBeginNewPublicationIntent: () => controllerRef.current?.beginNewPublicationIntent?.(),
    onLoadCorrectionSource: link => controllerRef.current?.loadCorrectionSource?.(link),
    onOpenCorrectionSourceGroup: group => controllerRef.current?.openCorrectionSourceGroup?.(group),
    onReuseCorrection: correction => controllerRef.current?.reuseCorrection?.(correction),
    onRetryCorrectionReuse: () => controllerRef.current?.retryCorrectionReuse?.(),
    onBeginNewCorrectionReuse: () => controllerRef.current?.beginNewCorrectionReuse?.(),
    onOpenRelease: openRelease
  };
  if (displayedScope.scope_kind === 'STORYLINE_RELEASE') return React.createElement(React.Fragment, null,
    React.createElement('nav', { 'aria-label': 'Ordinary saved storyline views' },
      React.createElement('button', { type: 'button', onClick: () => {
        releaseRequestRef.current++;
        setDisplayedScope(scopeView); setViewMessage('');
      } }, 'Return to current draft')),
    viewMessage && React.createElement('p', { role: 'status' }, viewMessage),
    React.createElement(ReadScopeView, { ...props, scopeView: displayedScope, selectedReview: null }));
  return React.createElement(React.Fragment, null,
    viewMessage && React.createElement('p', { role: 'status' }, viewMessage),
    React.createElement(ReadScopeView, { ...props, scopeView, selectedReview }));
}

function OrdinaryDraftView({ jobId, scopeView, ...props }) {
  const href = saleProcessHref(jobId, scopeView);
  return React.createElement(React.Fragment, { key: `${jobId}:${scopeView.analysis_snapshot_id}` },
    href && React.createElement('nav', { 'aria-label': 'Saved analysis destinations' },
      React.createElement('a', { href }, 'Open Sale Process')),
    React.createElement(Inner, { key: `${jobId}:${scopeView.analysis_snapshot_id}`,
      jobId, scopeView, ...props }));
}

module.exports = { OrdinaryDraftView, saleProcessHref };
