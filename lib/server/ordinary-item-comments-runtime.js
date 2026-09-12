'use strict';

const { createOrdinaryAnalysisServingReadRuntime }
  = require('./ordinary-analysis-serving-read-runtime');
const { createOrdinaryAnalysisResultRuntime } = require('./ordinary-analysis-result-runtime');
const { createSupabaseOrdinaryItemCommentsStore }
  = require('./ordinary-item-comments-store');
const { projectOrdinaryChronologicalAccount }
  = require('../client/ordinary-chronological-account');
const { selectOrdinaryChronologicalOccurrencePage }
  = require('./ordinary-chronological-account-pages');

const PATTERNS = { job_id: /^ordinary-analysis-job:[a-f0-9]{64}$/,
  analysis_snapshot_id: /^analysis-snapshot:[a-f0-9]{64}$/,
  ordinary_chronological_account_id: /^ordinary-chronological-account:[a-f0-9]{64}$/,
  occurrence_id: /^occurrence:[a-f0-9]{64}$/,
  storyline_release_id: /^storyline-release:[a-f0-9]{64}$/ };
const UUID_V4 = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;
const COMMENT_ID = /^ordinary-item-comment:[a-f0-9]{64}$/;
function fail(code) { throw new Error(`ORDINARY_ITEM_COMMENTS_${code}`); }
function exact(value, keys) { return value && typeof value === 'object' && !Array.isArray(value)
  && Reflect.ownKeys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key)); }
function binding(input, extra = []) {
  const keys = [...Object.keys(PATTERNS), ...extra];
  if (!exact(input, keys) || Object.entries(PATTERNS).some(([key, pattern]) => key === 'storyline_release_id'
    ? input[key] !== null && !pattern.test(input[key] || '') : !pattern.test(input[key] || ''))) fail('INPUT_INVALID');
  return input;
}
function publicComment(value) {
  if (!exact(value, ['comment_id', 'comment_request_id', 'text', 'created_at'])
    || !COMMENT_ID.test(value.comment_id || '') || !UUID_V4.test(value.comment_request_id || '')
    || typeof value.text !== 'string' || value.text.length < 1 || value.text.length > 5000
    || new Date(value.created_at).toISOString() !== value.created_at) fail('STORE_RESULT_INVALID');
  return structuredClone(value);
}
function exactReadScope(value, releaseId, analysisRunId) {
  return releaseId === null
    ? value && typeof value === 'object' && !Array.isArray(value)
      && Reflect.ownKeys(value).length === 1
      && value.analysis_run_id === analysisRunId
    : value && typeof value === 'object' && !Array.isArray(value)
      && Reflect.ownKeys(value).length === 1
      && value.storyline_release_id === releaseId;
}

function createOrdinaryItemCommentsRuntime(options = {}) {
  if (!options || typeof options !== 'object' || Array.isArray(options)) fail('CONFIG_INVALID');
  const store = options.store || createSupabaseOrdinaryItemCommentsStore(options);
  const servingRuntime = options.servingRuntime || createOrdinaryAnalysisServingReadRuntime(options);
  const resultRuntime = options.resultRuntime || createOrdinaryAnalysisResultRuntime(options);
  if (!store || typeof store.list !== 'function' || typeof store.append !== 'function'
    || !servingRuntime || typeof servingRuntime.readChronologicalAccountPage !== 'function'
    || !resultRuntime || typeof resultRuntime.read !== 'function') fail('CONFIG_INVALID');

  async function verify(input) {
    let opened;
    if (input.storyline_release_id === null) {
      opened = await servingRuntime.readChronologicalAccountPage({ job_id: input.job_id,
        occurrence_id: input.occurrence_id });
      if (opened?.state === 'HISTORICAL_NO_ATTACHMENT') {
        opened = await resultRuntime.read({ job_id: input.job_id });
        if (opened?.state === 'READY') {
          const account = projectOrdinaryChronologicalAccount(opened.result);
          opened = { ...opened,
            result: selectOrdinaryChronologicalOccurrencePage(account, input.occurrence_id) };
        }
      }
    } else {
      opened = await resultRuntime.read({ job_id: input.job_id,
        storyline_release_id: input.storyline_release_id });
      if (opened?.state === 'READY') {
        const account = projectOrdinaryChronologicalAccount(opened.result);
        opened = { ...opened,
          result: selectOrdinaryChronologicalOccurrencePage(account, input.occurrence_id) };
      }
    }
    if (opened?.state !== 'READY') fail('OCCURRENCE_NOT_FOUND');
    if (opened.ordinary_analysis_job_id !== input.job_id
      || opened.analysis_snapshot_id !== input.analysis_snapshot_id
      || opened.result?.analysis_snapshot_id !== input.analysis_snapshot_id
      || opened.result?.ordinary_chronological_account_id
        !== input.ordinary_chronological_account_id
      || opened.result?.occurrence_id !== input.occurrence_id
      || !exactReadScope(opened.result?.read_scope, input.storyline_release_id,
        opened.analysis_run_id)) {
      fail('BINDING_MISMATCH');
    }
  }
  function response(input, value) { return { job_id: input.job_id,
    analysis_snapshot_id: input.analysis_snapshot_id,
    ordinary_chronological_account_id: input.ordinary_chronological_account_id,
    occurrence_id: input.occurrence_id, storyline_release_id: input.storyline_release_id,
    ...value }; }
  return Object.freeze({
    async list(input) {
      binding(input, ['after', 'limit']);
      if (input.after !== null && !COMMENT_ID.test(input.after || '')) fail('INPUT_INVALID');
      if (!Number.isSafeInteger(input.limit) || input.limit < 1 || input.limit > 20) fail('INPUT_INVALID');
      await verify(input);
      const page = await store.list(input);
      if (!exact(page, ['comments', 'next_cursor']) || !Array.isArray(page.comments)
        || page.comments.length > input.limit || (page.next_cursor !== null
          && !COMMENT_ID.test(page.next_cursor || ''))) fail('STORE_RESULT_INVALID');
      return response(input, { comments: page.comments.map(publicComment),
        next_cursor: page.next_cursor });
    },
    async append(input) {
      binding(input, ['comment_request_id', 'text', 'reviewer_id']);
      const text = typeof input.text === 'string' ? input.text.trim() : '';
      if (!UUID_V4.test(input.comment_request_id || '') || text.length < 1 || text.length > 5000
        || typeof input.reviewer_id !== 'string' || input.reviewer_id.length < 3
        || input.reviewer_id.length > 128) fail('INPUT_INVALID');
      const selected = { ...input, text };
      await verify(selected);
      return response(selected, { comment: publicComment(await store.append(selected)) });
    }
  });
}

module.exports = { createOrdinaryItemCommentsRuntime };
