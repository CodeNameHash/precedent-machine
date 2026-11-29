'use strict';

const React = require('react');
const { decodeReadingPage, decodeAssembledReadingPage, loadAllReadingPages }
  = require('../../lib/client/ordinary-reading-client');

const JOB_ID = /^ordinary-analysis-job:[a-f0-9]{64}$/;
const ACCOUNT_ID = /^ordinary-chronological-account:[a-f0-9]{64}$/;
const SNAPSHOT_ID = /^analysis-snapshot:[a-f0-9]{64}$/;
const RUN_ID = /^analysis-run:[a-f0-9]{64}$/;
const RELEASE_ID = /^storyline-release:[a-f0-9]{64}$/;
const SUBVIEWS = new Set(['proposals', 'meetings', 'documents', 'advisers']);
const EMPTY_FILTER = Object.freeze({ bidder: '', event: '', topic: '' });

function same(left, right) {
  return JSON.stringify(left) === JSON.stringify(right);
}

function validReadScope(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const keys = Object.keys(value);
  return keys.length === 1 && ((keys[0] === 'analysis_run_id'
    && RUN_ID.test(value.analysis_run_id || '')) || (keys[0] === 'storyline_release_id'
    && RELEASE_ID.test(value.storyline_release_id || '')));
}

function validCoverage(value) {
  return value && typeof value === 'object' && !Array.isArray(value)
    && Object.keys(value).sort().join(',')
      === 'qualification,source_gaps_present,source_scope,status'
    && typeof value.status === 'string' && value.status.length > 0
    && typeof value.source_gaps_present === 'boolean'
    && (value.source_scope === null || (typeof value.source_scope === 'object'
      && !Array.isArray(value.source_scope)))
    && ['UNQUALIFIED_DRAFT', 'REVIEWED_RELEASE'].includes(value.qualification);
}

function pageMatchesBinding(page, binding) {
  return page?.ordinary_chronological_account_id === binding.accountId
    && page.analysis_snapshot_id === binding.snapshotId
    && page.transaction_id === binding.transactionId
    && same(page.read_scope, binding.readScope)
    && same(page.coverage, binding.coverage);
}

function uniqueGroups(page) {
  return Array.isArray(page?.groups)
    && new Set(page.groups.map(group => group.group_id)).size === page.groups.length;
}

function selectedInitialPage(initialReadingPage) {
  return initialReadingPage?.schema !== 'storylines-reading-page/1.3.0'
    ? null : initialReadingPage;
}

function verifiedReadingBinding({ jobId, account = null, initialReadingPage = null }) {
  if (!JOB_ID.test(jobId || '') || (!account && !initialReadingPage)) {
    throw new Error('DEAL_SUBVIEW_SCOPE_INVALID');
  }
  const accountId = initialReadingPage?.ordinary_chronological_account_id
    || account?.ordinary_chronological_account_id;
  const snapshotId = initialReadingPage?.analysis_snapshot_id || account?.analysis_snapshot_id;
  const readScope = initialReadingPage?.read_scope || account?.read_scope;
  const transactionId = initialReadingPage?.transaction_id || account?.transaction_id;
  const coverage = initialReadingPage?.coverage || account?.coverage;
  const expectedSchema = initialReadingPage?.schema === 'storylines-reading-page/1.3.0'
    ? 'storylines-reading-page/1.3.0' : 'storylines-reading-page/1.2.0';
  if (!ACCOUNT_ID.test(accountId || '') || !SNAPSHOT_ID.test(snapshotId || '')
    || !validReadScope(readScope) || typeof transactionId !== 'string' || !transactionId
    || !validCoverage(coverage)
    || (initialReadingPage && (initialReadingPage.schema !== expectedSchema
      || initialReadingPage.cursor !== null || initialReadingPage.start_ordinal !== 0
      || initialReadingPage.matching_groups !== initialReadingPage.total_groups
      || !uniqueGroups(initialReadingPage)
      || !same(initialReadingPage.filter, EMPTY_FILTER)))
    || (account && (account.ordinary_chronological_account_id !== accountId
      || account.analysis_snapshot_id !== snapshotId || account.transaction_id !== transactionId
      || !same(account.read_scope, readScope) || (initialReadingPage
        && !same(account.coverage, coverage))))) throw new Error('DEAL_SUBVIEW_SCOPE_INVALID');
  if (initialReadingPage) {
    try {
      decodeReadingPage({ job_id: jobId, result: initialReadingPage }, { jobId, accountId,
        snapshotId, readScope, filter: EMPTY_FILTER, cursor: initialReadingPage.cursor,
        timelineScope: expectedSchema === 'storylines-reading-page/1.3.0'
          ? 'background' : null });
    } catch { throw new Error('DEAL_SUBVIEW_SCOPE_INVALID'); }
  }
  return { jobId, accountId, snapshotId, readScope, transactionId, coverage };
}

async function loadCompleteSubviewReadingPage({ jobId, account = null,
  initialReadingPage = null, isCurrent = () => true,
  loader = loadAllReadingPages } = {}) {
  const selectedInitial = selectedInitialPage(initialReadingPage);
  const binding = verifiedReadingBinding({ jobId, account, initialReadingPage: selectedInitial });
  const timelineScope = 'background';
  const page = await loader({ ...binding, filter: EMPTY_FILTER, initialPage: selectedInitial,
    timelineScope,
    isCurrent, onPage(current) {
      if (!pageMatchesBinding(current, binding)) throw new Error('DEAL_SUBVIEW_SCOPE_INVALID');
    } });
  if (!isCurrent()) return null;
  if (!page || page.next_cursor !== null || page.start_ordinal !== 0
    || page.groups.length !== page.matching_groups
    || page.matching_groups !== page.total_groups || !uniqueGroups(page)
    || !same(page.filter, EMPTY_FILTER)
    || !pageMatchesBinding(page, binding)) throw new Error('DEAL_SUBVIEW_SCOPE_INVALID');
  try {
    decodeAssembledReadingPage({ job_id: jobId, result: page }, { ...binding,
      filter: EMPTY_FILTER, cursor: null, timelineScope });
  } catch { throw new Error('DEAL_SUBVIEW_SCOPE_INVALID'); }
  return page;
}

function DealSubviewContainer({ view, renderer: Renderer, jobId, account = null,
  initialReadingPage = null, styles, onOpenTimeline, timelineHref,
  rendererProps = null,
  dealTitle = 'Saved deal',
  completePageLoader = loadCompleteSubviewReadingPage }) {
  if (!SUBVIEWS.has(view) || typeof Renderer !== 'function' || !styles
    || typeof onOpenTimeline !== 'function' || typeof timelineHref !== 'function'
    || (rendererProps !== null && (typeof rendererProps !== 'object'
      || Array.isArray(rendererProps) || Object.getPrototypeOf(rendererProps) !== Object.prototype))) {
    throw new Error('DEAL_SUBVIEW_SCOPE_INVALID');
  }
  const selectedInitial = selectedInitialPage(initialReadingPage);
  const binding = verifiedReadingBinding({ jobId, account, initialReadingPage: selectedInitial });
  const initialComplete = selectedInitial?.next_cursor === null
    && selectedInitial?.start_ordinal === 0
    && selectedInitial?.groups?.length === selectedInitial?.matching_groups
    && selectedInitial?.matching_groups === selectedInitial?.total_groups
    && uniqueGroups(selectedInitial);
  const [state, setState] = React.useState(() => initialComplete
    ? { status: 'READY', page: selectedInitial, message: null }
    : { status: 'LOADING', page: null, message: null });
  const generation = React.useRef(0);
  const load = React.useCallback(async () => {
    const request = ++generation.current;
    setState({ status: 'LOADING', page: null, message: null });
    try {
      const page = await completePageLoader({ jobId, account, initialReadingPage: selectedInitial,
        isCurrent: () => generation.current === request });
      if (generation.current === request && page) {
        setState({ status: 'READY', page, message: null });
      }
    } catch {
      if (generation.current === request) setState({ status: 'ERROR', page: null,
        message: 'The saved deal view could not be verified. Retry.' });
    }
  }, [jobId, account, selectedInitial, completePageLoader]);
  React.useEffect(() => {
    if (!initialComplete) void load();
    return () => { generation.current += 1; };
  }, [initialComplete, load]);
  React.useEffect(() => {
    if (state.status === 'READY' && typeof document !== 'undefined'
      && typeof window !== 'undefined') {
      restoreSubviewReturnAnchor(document, window.location.hash, view);
    }
  }, [view, state.status]);
  if (state.status !== 'READY') return React.createElement('main', {
    'aria-label': `${view} view`, 'data-testid': 'deal-subview-status' },
  React.createElement('h1', null, view === 'proposals' ? 'Proposal history'
    : view === 'meetings' ? 'Board meetings'
    : view[0].toUpperCase() + view.slice(1)),
  React.createElement('p', null, dealTitle),
  React.createElement('p', { role: state.status === 'ERROR' ? 'alert' : 'status' },
    state.message || 'Loading the saved deal view…'),
  state.status === 'ERROR' && React.createElement('button', { type: 'button',
    onClick: () => void load() }, 'Retry saved view'));
  const reviewed = Object.hasOwn(binding.readScope, 'storyline_release_id');
  const partial = binding.coverage?.source_scope?.whole_filing_complete === false
    || binding.coverage?.source_scope?.state === 'PARTIAL'
    || binding.coverage?.source_gaps_present === true
    || binding.coverage?.status !== 'COMPLETE';
  return React.createElement('main', { 'aria-label': `${view} view` },
    React.createElement('p', { className: styles.dealSubviewEyebrow }, dealTitle),
    React.createElement('section', { className: styles.dealSubviewStatus,
      'aria-label': 'Saved view scope' },
    React.createElement('p', null, reviewed
      ? 'Saved reviewed version. Only facts accepted in that version can appear here.'
      : 'Saved machine draft. These events have not been accepted as facts.'),
    partial && React.createElement('p', null,
      'Source coverage is partial. A missing row does not prove that an event did not occur.')),
    React.createElement(Renderer, { ...(rendererProps || {}), groups: state.page.groups, complete: true,
      styles, onOpenTimeline, timelineHref }));
}

const RETURN_ANCHOR_BY_VIEW = Object.freeze({
  advisers: /^adviser-row-occurrence:[a-f0-9]{64}$/,
  documents: /^document-row-occurrence:[a-f0-9]{64}$/,
  meetings: /^board-(?:meeting|record)-occurrence:[a-f0-9]{64}$/,
  proposals: /^proposal-row-occurrence:[a-f0-9]{64}$/
});

function restoreSubviewReturnAnchor(documentObject, hash, view) {
  if (!documentObject || typeof documentObject.getElementById !== 'function'
    || typeof hash !== 'string') return false;
  let id;
  try { id = decodeURIComponent(hash.replace(/^#/, '')); } catch { return false; }
  if (!RETURN_ANCHOR_BY_VIEW[view]?.test(id)) return false;
  const target = documentObject.getElementById(id);
  if (!target || typeof target.scrollIntoView !== 'function') return false;
  target.scrollIntoView({ block: 'start' });
  return true;
}

function restoreDocumentReturnAnchor(documentObject, hash) {
  return restoreSubviewReturnAnchor(documentObject, hash, 'documents');
}

module.exports = { DealSubviewContainer, loadCompleteSubviewReadingPage,
  restoreDocumentReturnAnchor, restoreSubviewReturnAnchor, verifiedReadingBinding };
