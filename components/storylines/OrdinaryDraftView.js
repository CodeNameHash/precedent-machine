const React = require('react');
const { useEffect, useRef, useState } = React;
const { ReadScopeView } = require('./ReadScopeView.js');
const { createOrdinarySelectedReviewClient } = require('../../lib/client/ordinary-selected-review-client.js');
const { createOrdinarySelectedReviewController } = require('../../lib/client/ordinary-selected-review-controller.js');

const unavailable = {
  state: 'UNAVAILABLE', mode: 'CALIBRATION', selectedCandidateIds: [], batch: null,
  draftsByCandidateId: {}, busy: false, message: 'Optional selected review is unavailable. The draft remains unchanged.',
  createPending: false
};

function Inner({ jobId, scopeView, ...props }) {
  const [review, setReview] = useState({ ...unavailable, state: 'LOADING', message: 'Loading optional selected review.' });
  const controllerRef = useRef(null);
  const stableScopeView = useRef(scopeView).current;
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
    onShowCurrentReview: () => controllerRef.current?.showCurrentReview?.(),
    onNewCreateIntent: () => controllerRef.current?.beginNewCreateIntent?.()
  };
  return React.createElement(ReadScopeView, { ...props, scopeView, selectedReview });
}

function OrdinaryDraftView({ jobId, scopeView, ...props }) {
  return React.createElement(Inner, { key: `${jobId}:${scopeView.analysis_snapshot_id}`,
    jobId, scopeView, ...props });
}

module.exports = { OrdinaryDraftView };
