'use strict';

const ENDPOINT = '/api/storylines/narrative';
const SCHEMA = 'storylines-ordinary-narrative/1.0.0';
const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const id = (value, prefix) => typeof value === 'string'
  && new RegExp(`^${prefix}:[a-f0-9]{64}$`).test(value);
const keys = (value, expected) => value && typeof value === 'object' && !Array.isArray(value)
  && Object.keys(value).sort().join('|') === [...expected].sort().join('|');
function invalid() { throw new Error('NARRATIVE_RESPONSE_INVALID'); }

function assertNarrativeHistory(body, { jobId, scopeView }) {
  if (!keys(body, ['schema', 'job_id', 'storyline_release_id', 'analysis_snapshot_id',
    'transaction_id', 'narrative_head_id', 'revisions']) || body.schema !== SCHEMA
    || body.job_id !== jobId || body.storyline_release_id !== scopeView.read_scope.storyline_release_id
    || body.analysis_snapshot_id !== scopeView.analysis_snapshot_id
    || body.transaction_id !== scopeView.transaction_id || !Array.isArray(body.revisions)) invalid();
  const facts = new Map([...(scopeView.facts || []), ...(scopeView.lawyer_authored_facts || [])]
    .map(fact => [fact.occurrence_id + ':' + (fact.authored_revision_id || fact.revision_id), fact]));
  let parent = null;
  const seen = new Set();
  for (const revision of body.revisions) {
    if (!keys(revision, ['narrative_revision_id', 'parent_narrative_revision_id', 'revision_kind',
      'support_status', 'recorded_at', 'assertions'])
      || !id(revision.narrative_revision_id, 'narrative-revision')
      || seen.has(revision.narrative_revision_id) || revision.parent_narrative_revision_id !== parent
      || !['GENERATED', 'EDITED', 'ACCEPTED'].includes(revision.revision_kind)
      || revision.support_status !== (revision.revision_kind === 'ACCEPTED' ? 'HUMAN_REVIEWED' : 'DRAFT')
      || (!parent && revision.revision_kind !== 'GENERATED')
      || typeof revision.recorded_at !== 'string' || !Number.isFinite(Date.parse(revision.recorded_at))
      || !Array.isArray(revision.assertions) || revision.assertions.length > 80) invalid();
    const assertionIds = new Set();
    for (const assertion of revision.assertions) {
      if (!keys(assertion, ['assertion_id', 'text', 'references'])
        || !id(assertion.assertion_id, 'narrative-assertion') || assertionIds.has(assertion.assertion_id)
        || typeof assertion.text !== 'string' || !assertion.text.trim() || assertion.text.length > 1500
        || !Array.isArray(assertion.references) || !assertion.references.length) invalid();
      assertionIds.add(assertion.assertion_id);
      for (const reference of assertion.references) {
        if (!keys(reference, ['occurrence_id', 'revision_id', 'evidence_span_ids'])) invalid();
        const fact = facts.get(reference.occurrence_id + ':' + reference.revision_id);
        if (!fact || !Array.isArray(reference.evidence_span_ids) || !reference.evidence_span_ids.length
          || new Set(reference.evidence_span_ids).size !== reference.evidence_span_ids.length
          || reference.evidence_span_ids.some(span => !(fact.evidence_span_ids
            || [fact.evidence_span_id || fact.primary_evidence_span_id]).includes(span))) invalid();
      }
    }
    seen.add(revision.narrative_revision_id);
    parent = revision.narrative_revision_id;
  }
  if (body.narrative_head_id !== parent) invalid();
  return body;
}

function createOrdinaryNarrativeClient({ jobId, scopeView, fetcher = (...args) => fetch(...args) }) {
  const releaseId = scopeView?.read_scope?.storyline_release_id;
  if (!id(jobId, 'ordinary-analysis-job') || !id(releaseId, 'storyline-release')
    || scopeView?.scope_kind !== 'STORYLINE_RELEASE') throw new Error('NARRATIVE_SCOPE_INVALID');
  async function send(url, options = {}) {
    let response;
    let body;
    try {
      response = await fetcher(url, { credentials: 'same-origin', cache: 'no-store', ...options });
      body = await response.json();
    } catch { throw new Error('NARRATIVE_UNAVAILABLE'); }
    if (!response.ok) {
      const error = new Error(response.status === 409 ? 'NARRATIVE_CHANGED' : 'NARRATIVE_UNAVAILABLE');
      error.status = response.status;
      throw error;
    }
    return assertNarrativeHistory(body, { jobId, scopeView });
  }
  return Object.freeze({
    load() { return send(ENDPOINT + '?' + new URLSearchParams({ job_id: jobId,
      storyline_release_id: releaseId })); },
    save({ action, requestId, parentId, assertions }) {
      if (!['edit_narrative', 'accept_narrative'].includes(action) || !UUID.test(requestId || '')
        || !id(parentId, 'narrative-revision')) throw new Error('NARRATIVE_REQUEST_INVALID');
      const body = { action, job_id: jobId, storyline_release_id: releaseId,
        request_id: requestId, expected_narrative_head_id: parentId,
        parent_narrative_revision_id: parentId };
      if (action === 'edit_narrative') {
        if (!Array.isArray(assertions) || assertions.length > 80 || assertions.some(row =>
          !keys(row, ['text', 'references']) || typeof row.text !== 'string'
          || !row.text.trim() || row.text.length > 1500)) throw new Error('NARRATIVE_REQUEST_INVALID');
        body.assertions = assertions;
      }
      return send(ENDPOINT, { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body) });
    }
  });
}

module.exports = { createOrdinaryNarrativeClient, assertNarrativeHistory };
