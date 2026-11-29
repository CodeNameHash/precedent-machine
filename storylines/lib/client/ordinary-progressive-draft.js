'use strict';

const { loadOrdinaryDraftPage, assertOrdinaryDraftPageMatchesJob, readyResult }
  = require('./ordinary-analysis-client');
const { startOrdinaryAnalysisDraftAssembly, appendOrdinaryAnalysisDraftPage,
  verifyOrdinaryAnalysisDraftPageSet } = require('./ordinary-analysis-draft-pages');

async function acceptDraftPage(current, page, jobId) {
  const next = current ? appendOrdinaryAnalysisDraftPage(current, page)
    : startOrdinaryAnalysisDraftAssembly(page);
  if (!next.complete) return { assembly: next, scopeView: null };
  const complete = await verifyOrdinaryAnalysisDraftPageSet(next, page);
  return { assembly: next, scopeView: readyResult(complete, jobId).result };
}

async function loadRemainingDraftPages({ assembly, job, jobId, fetcher,
  loadAll = false, isCurrent = () => true, onProgress = () => {} }) {
  let current = assembly;
  while (current.state.next_cursor) {
    if (!isCurrent()) return { assembly: current, scopeView: null, cancelled: true };
    const page = await loadOrdinaryDraftPage({ jobId, cursor: current.state.next_cursor, fetcher });
    assertOrdinaryDraftPageMatchesJob(page, job);
    const accepted = await acceptDraftPage(current, page, jobId);
    if (!isCurrent()) return { assembly: current, scopeView: null, cancelled: true };
    if (accepted.scopeView) return { assembly: accepted.assembly,
      scopeView: accepted.scopeView, cancelled: false };
    current = accepted.assembly;
    onProgress(current);
    if (!loadAll) break;
  }
  return { assembly: current, scopeView: null, cancelled: false };
}

function commitDraftAssemblyForReview({ current, next, reviewScopeAuthority, commit }) {
  if (next === current) return current;
  if (!reviewScopeAuthority || !['ACTIVE', 'UNAVAILABLE'].includes(reviewScopeAuthority.state)
    || typeof commit !== 'function') {
    throw new Error('REVIEW_SCOPE_UNAVAILABLE');
  }
  if (reviewScopeAuthority.state === 'ACTIVE') {
    if (typeof reviewScopeAuthority.extendVerifiedScope !== 'function') {
      throw new Error('REVIEW_SCOPE_UNAVAILABLE');
    }
    reviewScopeAuthority.extendVerifiedScope(next.result);
  }
  commit(next);
  return next;
}

module.exports = { acceptDraftPage, loadRemainingDraftPages, commitDraftAssemblyForReview };
