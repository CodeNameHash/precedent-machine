'use strict';

const { authenticateReviewer } = require('./phase1b-review-route');
const { createOrdinaryAnalysisServingReadRuntime } = require('./ordinary-analysis-serving-read-runtime');
const { createOrdinaryAnalysisResultRuntime } = require('./ordinary-analysis-result-runtime');
const { projectOrdinaryChronologicalAccount } = require('../client/ordinary-chronological-account');
const { selectReadingPage } = require('./ordinary-reading-pages');
const { decodeReadingPage, READING_BATCH_SCHEMA, MAX_READING_BATCH_PAGES,
  MAX_READING_BATCH_RECORDS, MAX_READING_BATCH_BYTES }
  = require('../client/ordinary-reading-client');
const { readBackgroundLawyerRecordIds } = require('./ordinary-background-lawyer-records');
const { readOrdinaryBackgroundRecordScope } = require('./ordinary-background-scope-reader');

function createOrdinaryReadingHandler({ env = process.env,
  servingProvider = () => createOrdinaryAnalysisServingReadRuntime({ env }),
  resultProvider = () => createOrdinaryAnalysisResultRuntime({ env }) } = {}) {
  let resultRuntime = null;
  const result = async () => {
    if (resultRuntime === null) resultRuntime = Promise.resolve().then(resultProvider);
    return resultRuntime;
  };
  return async function handler(req, res) {
    res.setHeader('Cache-Control', 'private, no-store, max-age=0');
    res.setHeader('Vary', 'Authorization');
    if (env.VERCEL_ENV !== 'preview') return res.status(404).json({ error: 'not_found' });
    try {
      authenticateReviewer(req, env);
      if (req.method !== 'GET') {
        res.setHeader('Allow', 'GET');
        return res.status(405).json({ error: 'method_not_allowed' });
      }
      const q = req.query || {};
      if (Object.keys(q).some(key => !['job_id', 'storyline_release_id', 'bidder', 'event',
        'cursor', 'topic', 'timeline_scope', 'batch'].includes(key)) || Object.values(q).some(value => typeof value !== 'string')
        || !/^ordinary-analysis-job:[a-f0-9]{64}$/.test(q.job_id || '')
        || (q.storyline_release_id !== undefined
          && !/^storyline-release:[a-f0-9]{64}$/.test(q.storyline_release_id))
        || (q.cursor !== undefined && !/^reading-cursor:[a-f0-9]{64}$/.test(q.cursor))
        || q.timeline_scope !== 'background'
        || (q.batch !== undefined && q.batch !== '1')
        || ['bidder', 'event', 'topic'].some(key => (q[key] || '').length > 1000)) {
        return res.status(400).json({ error: 'invalid_request' });
      }
      const filter = { bidder: q.bidder || '', event: q.event || '', topic: q.topic || '', cursor: q.cursor || null };
      async function readDraft() {
        const serving = await servingProvider();
        if (q.timeline_scope === 'background' && !q.storyline_release_id
          && typeof serving.readBackgroundReadingView === 'function') {
          return serving.readBackgroundReadingView({ job_id: q.job_id });
        }
        if (q.timeline_scope === 'background' && typeof serving.readDraftWithMeetingAnchors === 'function') {
          return serving.readDraftWithMeetingAnchors({ job_id: q.job_id });
        }
        return q.timeline_scope !== 'background' && typeof serving.readReadingView === 'function'
          ? serving.readReadingView({ job_id: q.job_id,
            ...Object.fromEntries(Object.entries(q).filter(([key]) => ['bidder', 'event', 'topic', 'cursor'].includes(key))) })
          : serving.readDraft({ job_id: q.job_id });
      }
      let loaded = q.storyline_release_id
        ? await (await result()).read({ job_id: q.job_id,
          storyline_release_id: q.storyline_release_id })
        : await readDraft();
      if (loaded?.state === 'HISTORICAL_NO_ATTACHMENT') {
        loaded = await (await result()).read({ job_id: q.job_id });
      }
      if (loaded?.state === 'NOT_FOUND') return res.status(404).json({ error: 'not_found' });
      if (loaded?.state === 'PENDING') return res.status(202).json({ error: 'not_ready' });
      if (loaded?.state !== 'READY' || loaded.ordinary_analysis_job_id !== q.job_id
        || loaded.analysis_snapshot_id !== loaded.result?.analysis_snapshot_id
        || JSON.stringify(loaded.result?.read_scope) !== JSON.stringify(q.storyline_release_id
          ? { storyline_release_id: q.storyline_release_id }
          : { analysis_run_id: loaded.analysis_run_id })) throw new Error('READING_BINDING_INVALID');
      if (loaded.reading) {
        decodeReadingPage({ job_id: q.job_id, result: loaded.reading }, {
          jobId: q.job_id, accountId: loaded.result.ordinary_chronological_account_id,
          snapshotId: loaded.analysis_snapshot_id, readScope: loaded.result.read_scope, filter,
          cursor: q.cursor || null, timelineScope: q.timeline_scope });
        if (loaded.reading.transaction_id !== loaded.result.transaction_id) throw new Error('READING_BINDING_INVALID');
        return res.status(200).json({ job_id: q.job_id, result: loaded.reading });
      }
      const account = projectOrdinaryChronologicalAccount(loaded.result);
      let backgroundScope = null;
      if (q.timeline_scope === 'background') {
        const scoped = loaded.background_scope ? { state: 'READY',
          ordinary_analysis_job_id: loaded.ordinary_analysis_job_id,
          analysis_run_id: loaded.analysis_run_id,
          analysis_snapshot_id: loaded.analysis_snapshot_id,
          result: loaded.background_scope } : await readOrdinaryBackgroundRecordScope({
          serving: q.storyline_release_id ? null : await servingProvider(), result, jobId: q.job_id });
        if (scoped?.state !== 'READY' || scoped.ordinary_analysis_job_id !== q.job_id
          || scoped.analysis_run_id !== loaded.analysis_run_id
          || scoped.analysis_snapshot_id !== loaded.analysis_snapshot_id) {
          throw new Error('READING_BINDING_INVALID');
        }
        backgroundScope = scoped.result;
      }
      const backgroundLawyerIds = backgroundScope ? await readBackgroundLawyerRecordIds({
        runtime: await result(), jobId: q.job_id, projection: loaded.result, backgroundScope }) : [];
      const select = cursor => selectReadingPage(account, { ...filter, cursor },
        loaded.result.facts, loaded.meeting_anchors?.anchors || [],
        loaded.meeting_anchors?.source_links || [], backgroundScope,
        loaded.result.lawyer_authored_facts || [], backgroundLawyerIds);
      if (q.batch === '1') {
        const pages = [];
        let cursor = q.cursor || null;
        let recordCount = 0;
        while (pages.length < MAX_READING_BATCH_PAGES) {
          const page = select(cursor);
          const pageRecords = page.groups.reduce((count, group) => count + group.members.length, 0);
          const candidate = { schema: READING_BATCH_SCHEMA, job_id: q.job_id,
            cursor: q.cursor || null, next_cursor: page.next_cursor,
            pages: [...pages, page] };
          if (recordCount + pageRecords > MAX_READING_BATCH_RECORDS
            || Buffer.byteLength(JSON.stringify(candidate)) > MAX_READING_BATCH_BYTES) {
            if (pages.length === 0) throw new Error('READING_BATCH_LIMIT_INVALID');
            break;
          }
          pages.push(page); recordCount += pageRecords;
          if (page.next_cursor === null) break;
          cursor = page.next_cursor;
        }
        const body = { schema: READING_BATCH_SCHEMA, job_id: q.job_id,
          cursor: q.cursor || null, next_cursor: pages.at(-1).next_cursor, pages };
        return res.status(200).json(body);
      }
      return res.status(200).json({ job_id: q.job_id, result: select(q.cursor || null) });
    } catch (error) {
      if (error.message === 'PHASE1B_AUTH_REQUIRED') {
        res.setHeader('WWW-Authenticate', 'Basic realm="Deal Storylines review", charset="UTF-8"');
        return res.status(401).json({ error: 'authentication_required' });
      }
      if (error.message === 'READING_CURSOR_INVALID') return res.status(409).json({ error: 'invalid_cursor' });
      return res.status(503).json({ error: 'reading_unavailable' });
    }
  };
}
module.exports = { createOrdinaryReadingHandler };
