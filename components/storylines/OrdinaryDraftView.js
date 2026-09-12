const React = require('react');
const { useEffect, useRef, useState } = React;
const { ReadScopeView } = require('./ReadScopeView.js');
const { createOrdinarySelectedReviewClient } = require('../../lib/client/ordinary-selected-review-client.js');
const { createOrdinarySelectedReviewController } = require('../../lib/client/ordinary-selected-review-controller.js');
const { createOrdinarySelectedReviewActionDraftClient }
  = require('../../lib/client/ordinary-selected-review-action-draft-client.js');
const { createOrdinarySelectedReviewActionDraftController }
  = require('../../lib/client/ordinary-selected-review-action-draft-controller.js');
const { createOrdinaryLawyerFactWorkspaceClient }
  = require('../../lib/client/ordinary-lawyer-fact-workspace-client.js');
const { loadOrdinaryReviewedRelease } = require('../../lib/client/ordinary-analysis-client.js');

function saleProcessHref(jobId, scopeView) {
  if (!/^ordinary-analysis-job:[a-f0-9]{64}$/.test(jobId || '')
    || typeof scopeView?.transaction_id !== 'string' || !scopeView.transaction_id) return null;
  const query = new URLSearchParams({ job_id: jobId });
  if (scopeView?.scope_kind === 'STORYLINE_RELEASE') {
    if (!/^storyline-release:[a-f0-9]{64}$/.test(
      scopeView?.read_scope?.storyline_release_id || '')) return null;
    query.set('storyline_release_id', scopeView.read_scope.storyline_release_id);
  }
  return `/storylines/deals/${encodeURIComponent(scopeView.transaction_id)}?${query}`;
}

const unavailable = {
  state: 'UNAVAILABLE', mode: 'CALIBRATION', selectedCandidateIds: [], batch: null,
  draftsByCandidateId: {}, busy: false, message: 'Optional selected review is unavailable. The draft remains unchanged.',
  createPending: false
};

function authoredWorkBlocksTransitions(actionState) {
  return actionState?.state !== 'READY' || actionState.busy
    || actionState.drafts.some(row => !row.closed && !row.accepted);
}

function Inner({ jobId, scopeView, reviewScopeExtensionRef,
  selectedReviewClientFactory = createOrdinarySelectedReviewClient,
  selectedReviewControllerFactory = createOrdinarySelectedReviewController,
  actionDraftClientFactory = createOrdinarySelectedReviewActionDraftClient,
  actionDraftControllerFactory = createOrdinarySelectedReviewActionDraftController,
  lawyerFactWorkspaceClientFactory = createOrdinaryLawyerFactWorkspaceClient, ...props }) {
  const [review, setReview] = useState({ ...unavailable, state: 'LOADING', message: 'Loading optional selected review.' });
  const controllerRef = useRef(null);
  const selectedClientRef = useRef(null);
  const actionControllerRef = useRef(null);
  const [authoredReview, setAuthoredReview] = useState(null);
  const releaseRequestRef = useRef(0);
  const initialScopeView = useRef(scopeView).current;
  const [displayedScope, setDisplayedScope] = useState(scopeView);
  const [viewMessage, setViewMessage] = useState('');
  const snapshotId = scopeView.analysis_snapshot_id;
  const displayedReviewOverlayHead = review.batch?.overlay_head_id ?? null;
  useEffect(() => {
    let controller;
    try {
      if (!window.localStorage || !window.navigator?.locks || typeof window.fetch !== 'function') throw new Error();
      const client = selectedReviewClientFactory({ storage: window.localStorage,
        locks: window.navigator.locks, fetcher: window.fetch.bind(window) });
      selectedClientRef.current = client;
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
      controller?.dispose(); controllerRef.current = null; selectedClientRef.current = null;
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
  useEffect(() => {
    const batchId = review.displayedSelectedReviewBatchId;
    if (review.state !== 'SAVED' || !batchId || !selectedClientRef.current) {
      actionControllerRef.current?.dispose(); actionControllerRef.current = null;
      setAuthoredReview(null);
      controllerRef.current?.setAuthoredWorkBlocked?.(false);
      return undefined;
    }
    let disposed = false;
    let workspace = null;
    let actionState = { state: 'LOADING', drafts: [], busy: false, message: null };
    const workspaceClient = lawyerFactWorkspaceClientFactory({ fetcher: window.fetch.bind(window),
      cryptoProvider: window.crypto });
    const actionClient = actionDraftClientFactory({ storage: window.localStorage,
      locks: window.navigator.locks,
      transport: requestJson => selectedClientRef.current.appendLawyerAuthoredFact(requestJson) });
    const publish = () => {
      if (disposed) return;
      const blocked = authoredWorkBlocksTransitions(actionState);
      controllerRef.current?.setAuthoredWorkBlocked?.(blocked);
      setAuthoredReview({ ...actionState, workspace,
        onCreate: createDraft, onUpdate: (id, draft) => actionController.updateDraft(id, draft),
        onAccept: acceptDraft, onRetry: retryDraft,
        onBeginNewIntent: id => actionController.beginNewIntent(id),
        onSetClosed: (id, closed) => actionController.setDraftClosed(id, closed),
        onLoadSourceUnit: metadata => workspaceClient.loadSourceUnit({ job_id: jobId,
          analysis_snapshot_id: snapshotId, selected_review_batch_id: batchId,
          lawyer_fact_head_id: workspace?.lawyer_fact_head_id || null, source_unit: metadata }) });
    };
    const actionController = actionDraftControllerFactory({ job_id: jobId,
      selected_review_batch_id: batchId, analysis_snapshot_id: snapshotId, client: actionClient,
      onChange: state => { actionState = state; publish(); } });
    actionControllerRef.current = actionController;
    async function valueIdentity(value) {
      const stable = item => Array.isArray(item) ? item.map(stable)
        : item && typeof item === 'object' ? Object.fromEntries(Object.keys(item).sort()
          .map(key => [key, stable(item[key])])) : item;
      const digest = new Uint8Array(await window.crypto.subtle.digest('SHA-256',
        new TextEncoder().encode(JSON.stringify(stable(value)))));
      return `ordinary-draft-value:${Array.from(digest,
        byte => byte.toString(16).padStart(2, '0')).join('')}`;
    }
    async function createDraft(effect, source) {
      if (!workspace || disposed) return null;
      const spans = [...(source?.current_evidence_span_ids || [])].sort();
      const evidence = effect === 'REVISE_AUTHORED_FACT' ? source.evidence_selection
        : effect === 'RECLASSIFY_FINDING' && spans.length > 0
          ? { kind: 'EXISTING_SPANS', primary_evidence_span_id: spans[0], evidence_span_ids: spans }
          : null;
      const priorValueId = effect === 'REVISE_AUTHORED_FACT' ? await valueIdentity(source.value) : null;
      return actionController.createDraft({ effect,
        source_candidate_id: effect === 'RECLASSIFY_FINDING' ? source.candidate_id : null,
        expected_source_revision_id: effect === 'RECLASSIFY_FINDING'
          ? source.current_displayed_revision_id : null,
        expected_source_value_id: effect === 'RECLASSIFY_FINDING'
          ? source.current_displayed_value_id : null,
        previous_lawyer_fact_id: effect === 'REVISE_AUTHORED_FACT' ? source.lawyer_fact_id : null,
        expected_authored_revision_id: effect === 'REVISE_AUTHORED_FACT'
          ? source.authored_revision_id : null,
        expected_authored_value_id: priorValueId,
        concept_id: effect === 'REVISE_AUTHORED_FACT' ? source.concept_id : '',
        value: effect === 'REVISE_AUTHORED_FACT' ? source.value : {}, evidence_selection: evidence,
        expected_overlay_head_id: displayedReviewOverlayHead,
        expected_lawyer_fact_head_id: workspace.lawyer_fact_head_id, reason: '' });
    }
    async function reloadWorkspace() {
      workspace = await workspaceClient.loadWorkspace({ job_id: jobId,
        analysis_snapshot_id: snapshotId, selected_review_batch_id: batchId });
      publish();
    }
    async function acceptDraft(id) {
      const result = await actionController.acceptDraft(id);
      if (result && !disposed) { await reloadWorkspace(); await controllerRef.current?.refresh?.(); }
      return result;
    }
    async function retryDraft(id) {
      const result = await actionController.retryPending(id);
      if (result && !disposed) { await reloadWorkspace(); await controllerRef.current?.refresh?.(); }
      return result;
    }
    controllerRef.current?.setAuthoredWorkBlocked?.(true);
    Promise.all([reloadWorkspace(), actionController.initialise()]).catch(() => {
      if (!disposed) {
        controllerRef.current?.setAuthoredWorkBlocked?.(true);
        setAuthoredReview({ state: 'UNAVAILABLE', drafts: [], busy: false,
          message: 'Lawyer-authored facts could not be opened.' });
      }
    });
    return () => { disposed = true; actionController.dispose();
      if (actionControllerRef.current === actionController) actionControllerRef.current = null;
      controllerRef.current?.setAuthoredWorkBlocked?.(false); };
  }, [jobId, snapshotId, review.state, review.displayedSelectedReviewBatchId,
    displayedReviewOverlayHead, actionDraftClientFactory, actionDraftControllerFactory,
    lawyerFactWorkspaceClientFactory]);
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
  const selectedReview = { ...review, authoredReview,
    onStartNegativeDisclosure: () => controllerRef.current?.startNegativeDisclosure?.(),
    onReadNegativeDisclosureSource: () => controllerRef.current?.readNegativeDisclosureSource?.(),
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

module.exports = { OrdinaryDraftView, authoredWorkBlocksTransitions, saleProcessHref };
