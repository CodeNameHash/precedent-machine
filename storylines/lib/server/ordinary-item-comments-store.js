'use strict';

const { createClient } = require('@supabase/supabase-js');
const { contentId } = require('../storylines/phase0-analysis');
const { loadOrdinaryAnalysisJobStoreConfig } = require('./ordinary-analysis-job-store');

const TABLE = 'storyline_ordinary_item_comments';
const FIELDS = 'comment_id,comment_request_id,ordinary_analysis_job_id,analysis_snapshot_id,'
  + 'ordinary_chronological_account_id,occurrence_id,storyline_release_id,reviewer_id,'
  + 'comment_text,created_at,comment_sequence';

function fail(code) { throw new Error(`ORDINARY_ITEM_COMMENTS_STORE_${code}`); }
function same(row, input) {
  return row.ordinary_analysis_job_id === input.job_id
    && row.analysis_snapshot_id === input.analysis_snapshot_id
    && row.ordinary_chronological_account_id === input.ordinary_chronological_account_id
    && row.occurrence_id === input.occurrence_id
    && row.storyline_release_id === input.storyline_release_id
    && row.comment_request_id === input.comment_request_id
    && row.reviewer_id === input.reviewer_id && row.comment_text === input.text;
}
function publicComment(row) {
  return { comment_id: row.comment_id, comment_request_id: row.comment_request_id,
    text: row.comment_text, created_at: new Date(row.created_at).toISOString() };
}
async function one(query) {
  const { data, error } = await query.maybeSingle();
  if (error) fail('READ_FAILED');
  return data;
}

function createSupabaseOrdinaryItemCommentsStore(options = {}) {
  if (!options || typeof options !== 'object' || Array.isArray(options)) fail('CONFIG_INVALID');
  let client = options.client;
  if (!client) {
    const factory = options.clientFactory || createClient;
    if (typeof factory !== 'function') fail('CONFIG_INVALID');
    const config = loadOrdinaryAnalysisJobStoreConfig(options.env || process.env);
    client = factory(config.url, config.serviceKey, { auth: { persistSession: false,
      autoRefreshToken: false, detectSessionInUrl: false } });
  }
  if (!client || typeof client.from !== 'function') fail('CONFIG_INVALID');

  async function byRequest(requestId) {
    return one(client.from(TABLE).select(FIELDS).eq('comment_request_id', requestId));
  }
  return Object.freeze({
    async append(input) {
      const prior = await byRequest(input.comment_request_id);
      if (prior) {
        if (!same(prior, input)) fail('REQUEST_CONFLICT');
        return publicComment(prior);
      }
      const identity = { ordinary_analysis_job_id: input.job_id,
        analysis_snapshot_id: input.analysis_snapshot_id,
        ordinary_chronological_account_id: input.ordinary_chronological_account_id,
        occurrence_id: input.occurrence_id, storyline_release_id: input.storyline_release_id,
        comment_request_id: input.comment_request_id, reviewer_id: input.reviewer_id,
        comment_text: input.text };
      const row = { comment_id: contentId('ordinary-item-comment', identity), ...identity };
      let result;
      try {
        result = await client.from(TABLE).insert([row]).select(FIELDS).single();
      } catch {
        result = { error: true };
      }
      if (result.error) {
        const raced = await byRequest(input.comment_request_id);
        if (raced) {
          if (!same(raced, input)) fail('REQUEST_CONFLICT');
          return publicComment(raced);
        }
        fail('WRITE_FAILED');
      }
      if (!same(result.data, input)) fail('WRITE_INVALID');
      return publicComment(result.data);
    },
    async list(input) {
      let afterSequence = null;
      if (input.after !== null) {
        const cursor = await one(client.from(TABLE).select(FIELDS)
          .eq('comment_id', input.after));
        if (!cursor || cursor.ordinary_analysis_job_id !== input.job_id
          || cursor.analysis_snapshot_id !== input.analysis_snapshot_id
          || cursor.ordinary_chronological_account_id !== input.ordinary_chronological_account_id
          || cursor.occurrence_id !== input.occurrence_id
          || cursor.storyline_release_id !== input.storyline_release_id) fail('CURSOR_INVALID');
        afterSequence = cursor.comment_sequence;
      }
      let query = client.from(TABLE).select(FIELDS)
        .eq('ordinary_analysis_job_id', input.job_id)
        .eq('analysis_snapshot_id', input.analysis_snapshot_id)
        .eq('ordinary_chronological_account_id', input.ordinary_chronological_account_id)
        .eq('occurrence_id', input.occurrence_id);
      query = input.storyline_release_id === null
        ? query.is('storyline_release_id', null)
        : query.eq('storyline_release_id', input.storyline_release_id);
      if (afterSequence !== null) query = query.gt('comment_sequence', afterSequence);
      const { data, error } = await query.order('comment_sequence', { ascending: true })
        .limit(input.limit + 1);
      if (error || !Array.isArray(data)) fail('READ_FAILED');
      const hasMore = data.length > input.limit;
      const rows = data.slice(0, input.limit);
      return { comments: rows.map(publicComment),
        next_cursor: hasMore ? rows.at(-1).comment_id : null };
    }
  });
}

module.exports = { createSupabaseOrdinaryItemCommentsStore };
