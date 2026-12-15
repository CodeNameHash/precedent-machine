'use strict';

const React = require('react');
const { ReadScopeView, includedRecordIdSet } = require('./ReadScopeView.js');
const { loadOrdinaryInspectionIssueDetail, loadOrdinarySourceMetadata }
  = require('../../lib/client/ordinary-inspection-issue-detail-client');
const { ScopedDealOverview } = require('./ScopedDealOverview.js');
const { ReadingDealAccount } = require('./ReadingDealAccount.js');
const { dealDisplay } = require('./ChronologicalDealAccount.js');
const { DealSubviewContainer } = require('./DealSubviewContainer.js');
const { ProposalHistoryView } = require('./ProposalHistoryView.js');
const { DocumentsView } = require('./DocumentsView.js');
const { BoardMeetingsView } = require('./BoardMeetingsView.js');
const { AdvisersView } = require('./AdvisersView.js');
const subviewStyles = require('./DealSubview.module.css');
const { createItemCommentsClient } = require('../../lib/client/ordinary-item-comments-client.js');
const { createInspectionIssueLoader }
  = require('../../lib/client/ordinary-inspection-issue-client.js');
const styles = require('./ScopedSaleProcessView.module.css');
const lawyerStyles = require('./OrdinaryLawyerTimeline.module.css');
const { assertOrdinaryDraftPageMatchesJob, loadOrdinaryDraftPage, loadOrdinaryEvidence,
  loadOrdinaryLinkedProposals, loadOrdinaryChronologicalAccountPage }
  = require('../../lib/client/ordinary-analysis-client.js');
const { appendOrdinaryAnalysisDraftPage, startOrdinaryAnalysisDraftAssembly,
  verifyOrdinaryAnalysisDraftPageSet }
  = require('../../lib/client/ordinary-analysis-draft-pages.js');
const { loadReadingPage } = require('../../lib/client/ordinary-reading-client.js');

const JOB_ID = /^ordinary-analysis-job:[a-f0-9]{64}$/;
const RELEASE_ID = /^storyline-release:[a-f0-9]{64}$/;
const VIEWS = new Set(['account', 'overview', 'proposals', 'meetings', 'documents', 'advisers', 'inspection']);
const SUBVIEW_RENDERERS = Object.freeze({ proposals: ProposalHistoryView,
  meetings: BoardMeetingsView, documents: DocumentsView, advisers: AdvisersView });
const mergedSubviewStyles = { ...styles, ...subviewStyles };

function scopedViewHref({ jobId, transactionId, storylineReleaseId = null, view }) {
  if (!JOB_ID.test(jobId || '') || typeof transactionId !== 'string' || !transactionId
    || !VIEWS.has(view) || (storylineReleaseId !== null
      && !RELEASE_ID.test(storylineReleaseId || ''))) return null;
  const query = new URLSearchParams({ job_id: jobId });
  if (storylineReleaseId) query.set('storyline_release_id', storylineReleaseId);
  query.set('view', view);
  return `/storylines/deals/${encodeURIComponent(transactionId)}?${query}`;
}

function scopedOccurrenceHref({ jobId, transactionId, storylineReleaseId = null,
  occurrenceId }) {
  if (!/^occurrence:[a-f0-9]{64}$/.test(occurrenceId || '')) return null;
  const href = scopedViewHref({ jobId, transactionId, storylineReleaseId, view: 'account' });
  return href ? `${href}#${encodeURIComponent(occurrenceId)}` : null;
}

const RETURN_ANCHOR_BY_VIEW = Object.freeze({
  advisers: /^adviser-row-occurrence:[a-f0-9]{64}$/,
  documents: /^document-row-occurrence:[a-f0-9]{64}$/,
  meetings: /^board-(?:meeting|record)-occurrence:[a-f0-9]{64}$/,
  proposals: /^proposal-row-occurrence:[a-f0-9]{64}$/
});

function preserveSubviewReturnAnchor(windowObject, returnAnchor) {
  if (!windowObject?.history?.replaceState) return false;
  let current;
  try { current = new URL(windowObject.location.href); } catch { return false; }
  const matcher = RETURN_ANCHOR_BY_VIEW[current.searchParams.get('view')];
  if (!matcher?.test(returnAnchor || '')) return false;
  current.hash = encodeURIComponent(returnAnchor);
  const href = `${current.pathname}${current.search}${current.hash}`;
  const state = windowObject.history.state && typeof windowObject.history.state === 'object'
    && !Array.isArray(windowObject.history.state)
    ? { ...windowObject.history.state, url: href, as: href } : windowObject.history.state;
  windowObject.history.replaceState(state, '', href);
  return true;
}

function preserveDocumentReturnAnchor(windowObject, returnAnchor) {
  return preserveSubviewReturnAnchor(windowObject, returnAnchor);
}

function pushScopedOccurrence(windowObject, href) {
  if (!windowObject?.history?.pushState || typeof href !== 'string' || !href) return false;
  const state = windowObject.history.state && typeof windowObject.history.state === 'object'
    && !Array.isArray(windowObject.history.state)
    ? { ...windowObject.history.state, url: href, as: href } : windowObject.history.state;
  windowObject.history.pushState(state, '', href);
  return true;
}

function scopedSaleProcessViewKey({ jobId, scopeView = null, initialDraftPage = null,
  initialAccountPage = null, initialView = null, initialBoardMeetingFilters = null } = {}) {
  const identity = scopeView
    ? scopeView.analysis_snapshot_id + ':' + JSON.stringify(scopeView.read_scope)
    : initialAccountPage
      ? initialAccountPage.analysis_snapshot_id + ':'
        + initialAccountPage.ordinary_chronological_account_id
      : initialDraftPage?.analysis_snapshot_id + ':' + initialDraftPage?.result?.page_set_id;
  return jobId + ':' + identity + ':' + (initialView || 'default')
    + ':' + JSON.stringify(initialBoardMeetingFilters);
}

async function appendVerifiedDraftPage(current, page) {
  const next = appendOrdinaryAnalysisDraftPage(current, page);
  if (next.complete) await verifyOrdinaryAnalysisDraftPageSet(next, page);
  return next;
}

function appendChronologicalAccountPage(current, page) {
  if (!current || !page
    || current.schema !== 'storylines-ordinary-chronological-account-page/1.0.0'
    || page.schema !== current.schema
    || page.ordinary_chronological_account_id !== current.ordinary_chronological_account_id
    || page.analysis_snapshot_id !== current.analysis_snapshot_id
    || JSON.stringify(page.read_scope) !== JSON.stringify(current.read_scope)
    || page.transaction_id !== current.transaction_id
    || page.total_occurrences !== current.total_occurrences
    || page.total_records !== current.total_records
    || page.cursor !== current.next_cursor
    || page.start_ordinal !== current.occurrences.length
    || page.occurrences.some(row => current.occurrences
      .some(existing => existing.occurrence_id === row.occurrence_id))) {
    throw new Error('ORDINARY_CHRONOLOGICAL_ACCOUNT_PAGE_INVALID');
  }
  return { ...page, start_ordinal: 0, cursor: null,
    occurrences: [...current.occurrences, ...page.occurrences] };
}

function assertChronologicalInspectionPage(page, account) {
  if (!page || !account || page.analysis_run_id !== account.read_scope?.analysis_run_id
    || page.analysis_snapshot_id !== account.analysis_snapshot_id
    || page.result?.analysis_snapshot_id !== account.analysis_snapshot_id
    || JSON.stringify(page.result?.read_scope) !== JSON.stringify(account.read_scope)) {
    throw new Error('ORDINARY_CHRONOLOGICAL_ACCOUNT_PAGE_INVALID');
  }
  return page;
}

function createScopedItemCommentsClient({ jobId, account, fetcher }) {
  if (!account) return null;
  return createItemCommentsClient({ jobId, analysisSnapshotId: account.analysis_snapshot_id,
    accountId: account.ordinary_chronological_account_id,
    storylineReleaseId: account.read_scope?.storyline_release_id || null,
    ...(fetcher ? { fetcher } : {}) });
}

function backgroundIncludedRecordIds(page) {
  if (page?.schema !== 'storylines-reading-page/1.3.0'
    || page.timeline_scope?.basis !== 'VERIFIED_BACKGROUND_RANGE') {
    throw new Error('BACKGROUND_RECORD_SCOPE_INVALID');
  }
  return [...includedRecordIdSet(page.timeline_scope.included_record_ids)];
}

function SaleProcessShell({ jobId, transactionId, storylineReleaseId, activeView,
  accountAvailable, overviewAvailable, subviewsAvailable, inspectionAvailable,
  dealTitle, onSelectView, children }) {
  const viewLink = (view, label, available) => available && React.createElement('a', {
    className: activeView === view ? styles.navCurrent : styles.navDestination,
    href: scopedViewHref({ jobId, transactionId, storylineReleaseId, view }),
    'aria-current': activeView === view ? 'page' : undefined,
    onClick: event => {
      if (event && (event.button !== 0 || event.metaKey || event.ctrlKey
        || event.shiftKey || event.altKey)) return;
      event?.preventDefault();
      onSelectView(view);
    }
  }, label);
  const analysisQuery = new URLSearchParams({ job_id: jobId });
  if (storylineReleaseId) analysisQuery.set('storyline_release_id', storylineReleaseId);
  return React.createElement('div', { className: styles.root },
    React.createElement('article', { className: styles.shell,
      'aria-label': 'Storyline deal record', 'data-testid': 'sale-process-shell' },
    React.createElement('nav', { className: styles.nav, 'aria-label': 'Deal navigation' },
      React.createElement('p', { className: styles.product }, dealTitle),
      React.createElement('a', { className: styles.allDeals, href: '/storylines/deals' }, 'All deals'),
      React.createElement('a', { className: styles.allDeals, href: '/storylines/search' }, 'Search'),
      React.createElement('div', { className: styles.navList },
        viewLink('account', 'Timeline', accountAvailable),
        viewLink('proposals', 'Proposal history', subviewsAvailable),
        viewLink('meetings', 'Board meetings', subviewsAvailable),
        viewLink('documents', 'Documents', subviewsAvailable),
        viewLink('advisers', 'Advisers', subviewsAvailable),
        viewLink('overview', 'Overview', overviewAvailable),
        viewLink('inspection', 'Inspection', inspectionAvailable),
        React.createElement('a', { className: styles.navAction,
          href: `/storylines/admin/storyline-analysis?${analysisQuery}` },
        storylineReleaseId ? 'Open reviewed analysis' : 'Open saved analysis'))),
    React.createElement('div', { className: styles.content }, children)));
}

function ScopedSaleProcessView({ jobId, scopeView = null, initialDraftPage = null,
  initialAccountPage = null, initialReadingPage = null, displayMetadata = null,
  storylineReleaseId: suppliedReleaseId = null, initialView = null,
  initialBoardMeetingFilters = null }) {
  const [assembly, setAssembly] = React.useState(() => initialDraftPage
    ? startOrdinaryAnalysisDraftAssembly(initialDraftPage) : null);
  const [account, setAccount] = React.useState(initialAccountPage);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState('');
  const [backgroundPage, setBackgroundPage] = React.useState(() =>
    initialReadingPage?.timeline_scope ? initialReadingPage : null);
  const [backgroundScopeError, setBackgroundScopeError] = React.useState('');
  const defaultView = initialAccountPage ? 'account'
    : scopeView?.scope_kind === 'STORYLINE_RELEASE' ? 'overview' : 'inspection';
  const [activeView, setActiveView] = React.useState(initialView || defaultView);
  const [boardMeetingFilters, setBoardMeetingFilters] = React.useState(() =>
    initialBoardMeetingFilters || { query: '', topic: '' });
  const loading = React.useRef(false);
  const backgroundLoading = React.useRef(false);
  const displayed = scopeView || assembly?.result;
  const accountAvailable = Boolean(account);
  const overviewAvailable = displayed?.scope_kind === 'STORYLINE_RELEASE';
  const inspectionAvailable = Boolean(scopeView || initialDraftPage || initialAccountPage);
  const subviewsAvailable = Boolean(account || initialReadingPage);
  const storylineReleaseId = suppliedReleaseId
    || account?.read_scope?.storyline_release_id || null;
  const transactionId = account?.transaction_id || displayed?.transaction_id || null;
  const commentsClient = createScopedItemCommentsClient({ jobId, account });
  const accountRunId = account?.read_scope?.analysis_run_id || null;
  const accountSnapshotId = account?.analysis_snapshot_id || null;
  const inspectionLoader = React.useMemo(() => accountRunId
    ? createInspectionIssueLoader({ jobId, analysisSnapshotId: accountSnapshotId,
      readScope: { analysis_run_id: accountRunId }, initialDraftPage,
      fetchIssueDetail: loadOrdinaryInspectionIssueDetail }) : null,
  [jobId, accountRunId, accountSnapshotId, initialDraftPage]);
  const sourcePurposeLoader = React.useCallback(({ candidateId, revisionId, occurrenceId }) =>
    loadOrdinarySourceMetadata({ jobId, analysisRunId: accountRunId,
      analysisSnapshotId: accountSnapshotId, candidateId, revisionId, occurrenceId }),
  [jobId, accountRunId, accountSnapshotId]);
  const sourcePurposeEnabled = account?.scope_kind === 'ANALYSIS_RUN'
    && account?.coverage?.qualification === 'UNQUALIFIED_DRAFT'
    && Boolean(accountRunId && accountSnapshotId);
  const sourcePurposeScopeKey = sourcePurposeEnabled
    ? JSON.stringify([jobId, accountRunId, accountSnapshotId]) : null;
  let includedRecordIds = null;
  let initialBackgroundScopeInvalid = false;
  if (backgroundPage) {
    try { includedRecordIds = backgroundIncludedRecordIds(backgroundPage); }
    catch { initialBackgroundScopeInvalid = true; }
  }
  const backgroundBoundaryError = backgroundScopeError || (initialBackgroundScopeInvalid
    ? 'The Background item scope could not be verified.' : '');
  const backgroundProposalIds = includedRecordIds?.filter(id => id.startsWith('candidate:')) || [];
  const backgroundProposalIdSet = new Set(backgroundProposalIds);
  const loadedBackgroundProposalCount = assembly ? new Set(assembly.result.proposals
    .map(proposal => proposal.candidate_id)
    .filter(id => backgroundProposalIdSet.has(id))).size : 0;
  const detailLoader = ({ occurrenceId, cursor }) => loadOrdinaryChronologicalAccountPage({
    jobId, occurrenceId, cursor, accountId: account?.ordinary_chronological_account_id,
    storylineReleaseId });
  const evidenceLoader = input => loadOrdinaryEvidence({ jobId, ...input });
  const occurrenceHref = occurrenceId => scopedOccurrenceHref({ jobId, transactionId,
    storylineReleaseId, occurrenceId });
  function openTimeline(occurrenceId, returnAnchor = null) {
    const href = occurrenceHref(occurrenceId);
    if (!href) return;
    if (typeof window !== 'undefined' && window.history?.pushState) {
      preserveSubviewReturnAnchor(window, returnAnchor);
      pushScopedOccurrence(window, href);
      setActiveView('account');
    }
  }

  const loadInspectionFirstPage = React.useCallback(async () => {
    if (assembly || scopeView || loading.current) return;
    loading.current = true; setBusy(true); setError('');
    try {
      const page = await loadOrdinaryDraftPage({ jobId });
      assertChronologicalInspectionPage(page, account);
      setAssembly(startOrdinaryAnalysisDraftAssembly(page));
    } catch {
      setError('The saved inspection view could not be verified.');
    } finally { loading.current = false; setBusy(false); }
  }, [assembly, scopeView, jobId, account]);
  const loadBackgroundScope = React.useCallback(async () => {
    const binding = account || initialReadingPage;
    if (backgroundPage) {
      try { backgroundIncludedRecordIds(backgroundPage); return; }
      catch { setBackgroundScopeError('The Background item scope could not be verified.'); }
    }
    if (backgroundLoading.current || !binding) return;
    backgroundLoading.current = true; setBackgroundScopeError('');
    try {
      const page = await loadReadingPage({ jobId,
        accountId: binding.ordinary_chronological_account_id,
        snapshotId: binding.analysis_snapshot_id, readScope: binding.read_scope,
        timelineScope: 'background' });
      backgroundIncludedRecordIds(page);
      setBackgroundPage(page);
    } catch {
      setBackgroundScopeError('The Background item scope could not be verified.');
    } finally { backgroundLoading.current = false; }
  }, [account, initialReadingPage, backgroundPage, jobId]);
  function selectView(next) {
    const href = scopedViewHref({ jobId, transactionId, storylineReleaseId, view: next });
    if (href && typeof window !== 'undefined' && window.history?.pushState) {
      window.history.pushState(window.history.state, '', href);
    }
    setActiveView(next);
    if (next === 'inspection') void loadInspectionFirstPage();
    if (next === 'inspection' || next === 'overview') void loadBackgroundScope();
  }
  React.useEffect(() => {
    if (typeof window === 'undefined' || !window.addEventListener) return undefined;
    const onPopState = () => {
      const requested = new URLSearchParams(window.location.search).get('view');
      const next = requested || defaultView;
      const available = next === 'account' ? accountAvailable
        : next === 'overview' ? overviewAvailable
          : SUBVIEW_RENDERERS[next] ? subviewsAvailable
            : next === 'inspection' && inspectionAvailable;
      if (available) {
        setActiveView(next);
        if (next === 'inspection') void loadInspectionFirstPage();
        if (next === 'inspection' || next === 'overview') void loadBackgroundScope();
      }
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, [defaultView, accountAvailable, overviewAvailable, subviewsAvailable, inspectionAvailable,
    loadInspectionFirstPage, loadBackgroundScope]);
  React.useEffect(() => {
    if (activeView === 'inspection' || activeView === 'overview') void loadBackgroundScope();
  }, [activeView, loadBackgroundScope]);
  React.useEffect(() => {
    if (activeView === 'inspection') void loadInspectionFirstPage();
  }, [activeView, loadInspectionFirstPage]);
  async function loadMoreInspection() {
    if (!assembly?.state.next_cursor || loading.current) return;
    loading.current = true; setBusy(true); setError('');
    try {
      const page = await loadOrdinaryDraftPage({ jobId, cursor: assembly.state.next_cursor });
      assertOrdinaryDraftPageMatchesJob(page, { outcome: {
        analysis_run_id: initialDraftPage?.analysis_run_id || page.analysis_run_id,
        analysis_snapshot_id: initialDraftPage?.analysis_snapshot_id || page.analysis_snapshot_id,
        candidate_source_audit_id: assembly.result.diagnostics?.candidate_source_audit_id
      } });
      setAssembly(await appendVerifiedDraftPage(assembly, page));
    } catch {
      setError('The next saved page could not be verified. Loaded proposals remain open.');
    } finally { loading.current = false; setBusy(false); }
  }
  async function loadMoreAccount() {
    if (!account?.next_cursor || loading.current) return;
    loading.current = true; setBusy(true); setError('');
    try {
      const body = await loadOrdinaryChronologicalAccountPage({ jobId,
        cursor: account.next_cursor,
        accountId: account.ordinary_chronological_account_id, storylineReleaseId });
      setAccount(appendChronologicalAccountPage(account, body.result));
    } catch {
      setError('The next chronological page could not be verified.');
    } finally { loading.current = false; setBusy(false); }
  }
  if (!account && !displayed) return null;
  const dealTitle = dealDisplay(displayMetadata, 'Saved deal').title;
  return React.createElement(SaleProcessShell, { jobId, transactionId, storylineReleaseId,
    activeView, accountAvailable, overviewAvailable, subviewsAvailable,
    inspectionAvailable, dealTitle, onSelectView: selectView },
    activeView === 'account'
      ? React.createElement(ReadingDealAccount, { account, jobId, initialReadingPage, busy, error,
        backgroundTimeline: true, lawyerStyles,
        loadComments: commentsClient.loadComments, saveComment: commentsClient.saveComment,
        inspectionLoader,
        onLoadMore: loadMoreAccount,
        detailLoader,
        evidenceLoader,
        sourcePurposeLoader: sourcePurposeEnabled ? sourcePurposeLoader : null,
        sourcePurposeScopeKey,
        onOpenInspection: () => selectView('inspection'), styles, displayMetadata })
      : SUBVIEW_RENDERERS[activeView]
        ? React.createElement(DealSubviewContainer, { view: activeView,
          renderer: SUBVIEW_RENDERERS[activeView], jobId, account,
          initialReadingPage, styles: mergedSubviewStyles, onOpenTimeline: openTimeline,
          dealTitle,
          rendererProps: activeView === 'meetings' ? { filterState: boardMeetingFilters,
            onFilterStateChange: setBoardMeetingFilters } : null,
          timelineHref: occurrenceHref })
      : activeView === 'overview'
        ? includedRecordIds
          ? React.createElement(ScopedDealOverview, { scopeView: displayed,
          displayMetadata, jobId,
          includedRecordIds,
          evidenceLoader: input => loadOrdinaryEvidence({ jobId, ...input }) })
          : React.createElement('p', { className: backgroundBoundaryError
            ? styles.error : styles.pagingStatus,
          role: backgroundBoundaryError ? 'alert' : 'status' }, backgroundBoundaryError
            || 'Checking which saved facts belong to the Background section.')
        : React.createElement(React.Fragment, null,
          assembly && React.createElement('section', { className: styles.paging,
            'aria-label': 'Saved proposal pages' },
          React.createElement('p', { className: styles.pagingStatus, role: 'status' },
            includedRecordIds
              ? `Loaded ${loadedBackgroundProposalCount} of ${backgroundProposalIds.length} Background proposals.`
              : 'Checking which saved proposals belong to the Background section.'),
          !assembly.complete && React.createElement('button', { className: styles.loadButton,
            type: 'button', disabled: busy, onClick: loadMoreInspection
          }, busy ? 'Loading saved proposals…' : 'Load more saved proposals')),
          !assembly && React.createElement('p', { className: styles.pagingStatus, role: 'status' },
            busy ? 'Opening saved inspection…' : 'Saved inspection is available.'),
          error && React.createElement('p', { className: styles.error, role: 'alert' }, error),
          !includedRecordIds && React.createElement('p', { className: backgroundBoundaryError
            ? styles.error : styles.pagingStatus,
          role: backgroundBoundaryError ? 'alert' : 'status' }, backgroundBoundaryError
            || 'Checking which saved proposals belong to the Background section.'),
          !assembly && error && React.createElement('button', { className: styles.loadButton,
            type: 'button', disabled: busy, onClick: loadInspectionFirstPage
          }, busy ? 'Opening saved inspection…' : 'Retry saved inspection'),
          displayed && includedRecordIds && React.createElement(ReadScopeView, {
            scopeView: displayed, navigation: null,
            selectedReview: null, displayTitle: 'Inspection',
            includedRecordIds,
            issueDetailLoader: displayed.scope_kind === 'ANALYSIS_RUN' && displayed.diagnostics
              ? args => loadOrdinaryInspectionIssueDetail({ ...args, jobId,
                analysisRunId: displayed.read_scope.analysis_run_id,
                analysisSnapshotId: displayed.analysis_snapshot_id,
                candidateSourceAuditId: displayed.diagnostics.candidate_source_audit_id }) : null,
            loadComments: commentsClient?.loadComments,
            saveComment: commentsClient?.saveComment,
            commentStyles: styles,
            evidenceLoader: input => loadOrdinaryEvidence({ jobId, ...input }),
            linkedProposalsLoader: displayed.scope_kind === 'ANALYSIS_RUN'
              ? ({ analysisSnapshotId, anchorCandidateId, statedRevisionId,
                referencedCandidateId, cursor }) => loadOrdinaryLinkedProposals({ jobId,
                analysisSnapshotId, anchorCandidateId, statedRevisionId,
                referencedCandidateId, cursor }) : null })));
}

module.exports = { SaleProcessShell, ScopedSaleProcessView, appendChronologicalAccountPage,
  assertChronologicalInspectionPage, appendVerifiedDraftPage, createScopedItemCommentsClient,
  backgroundIncludedRecordIds, preserveDocumentReturnAnchor, preserveSubviewReturnAnchor,
  pushScopedOccurrence,
  scopedSaleProcessViewKey, scopedViewHref, scopedOccurrenceHref };
