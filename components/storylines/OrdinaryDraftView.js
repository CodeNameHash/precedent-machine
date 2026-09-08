const React = require('react');
const { useEffect, useRef, useState } = React;
const { ReadScopeView } = require('./ReadScopeView.js');
const { createOrdinarySelectedReviewClient } = require('../../lib/client/ordinary-selected-review-client.js');
const { createOrdinarySelectedReviewController } = require('../../lib/client/ordinary-selected-review-controller.js');
const { loadOrdinaryReviewedRelease } = require('../../lib/client/ordinary-analysis-client.js');

const unavailable = {
  state: 'UNAVAILABLE', mode: 'CALIBRATION', selectedCandidateIds: [], batch: null,
  draftsByCandidateId: {}, busy: false, message: 'Optional selected review is unavailable. The draft remains unchanged.',
  createPending: false
};

function Inner({ jobId, scopeView, ...props }) {
  const [review, setReview] = useState({ ...unavailable, state: 'LOADING', message: 'Loading optional selected review.' });
  const controllerRef = useRef(null);
  const releaseRequestRef = useRef(0);
  const stableScopeView = useRef(scopeView).current;
  const [displayedScope, setDisplayedScope] = useState(scopeView);
  const [viewMessage, setViewMessage] = useState('');
  const snapshotId = scopeView.analysis_snapshot_id;
  useEffect(() => {
    let controller;
    try {
      if (!window.localStorage || !window.navigator?.locks || typeof window.fetch !== 'function') throw new Error();
      const client = createOrdinarySelectedReviewClient({ storage: window.localStorage,
        locks: window.navigator.locks, fetcher: window.fetch.bind(window) });
      controller = createOrdinarySelectedReviewController({ job_id: jobId, scopeView: stableScopeView, client,
        onChange: setReview });
      controllerRef.current = controller;
      controller.initialise();
    } catch {
      setReview(unavailable);
    }
    return () => { controller?.dispose(); controllerRef.current = null; };
  }, [jobId, snapshotId, stableScopeView]);
  async function openRelease(storylineReleaseId) {
    const request = ++releaseRequestRef.current;
    setViewMessage('Opening reviewed version…');
    try {
      const loaded = await loadOrdinaryReviewedRelease({ jobId,
        storylineReleaseId, fetcher: window.fetch.bind(window) });
      if (request !== releaseRequestRef.current || controllerRef.current === null) return;
      if (loaded.analysis_snapshot_id !== stableScopeView.analysis_snapshot_id) throw new Error();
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
    onOpenRelease: openRelease
  };
  if (displayedScope.scope_kind === 'STORYLINE_RELEASE') return React.createElement(React.Fragment, null,
    React.createElement('nav', { 'aria-label': 'Ordinary saved storyline views' },
      React.createElement('button', { type: 'button', onClick: () => {
        releaseRequestRef.current++;
        setDisplayedScope(stableScopeView); setViewMessage('');
      } }, 'Return to current draft')),
    viewMessage && React.createElement('p', { role: 'status' }, viewMessage),
    React.createElement(ReadScopeView, { ...props, scopeView: displayedScope, selectedReview: null }));
  return React.createElement(React.Fragment, null,
    viewMessage && React.createElement('p', { role: 'status' }, viewMessage),
    React.createElement(ReadScopeView, { ...props, scopeView, selectedReview }));
}

function OrdinaryDraftView({ jobId, scopeView, ...props }) {
  return React.createElement(Inner, { key: `${jobId}:${scopeView.analysis_snapshot_id}`,
    jobId, scopeView, ...props });
}

module.exports = { OrdinaryDraftView };
