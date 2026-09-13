'use strict';

const { createClient } = require('@supabase/supabase-js');

const { assertOrdinaryAnalysisJob } = require('../storylines/ordinary-analysis-job');
const { loadOrdinaryAnalysisJobStoreConfig, createSupabaseOrdinaryAnalysisJobStore }
  = require('./ordinary-analysis-job-store');
const { resolveOrdinaryAnalysisProfilesForBinding }
  = require('./ordinary-analysis-profile-resolver');
const { createSupabaseOrdinaryAnalysisResultStorage }
  = require('./ordinary-analysis-result-storage');
const { createSupabaseOrdinaryAnalysisServingAttachmentStore }
  = require('./ordinary-analysis-serving-attachment-store');
const { DERIVATION_VERSION_1_1, DERIVATION_VERSION_1_2,
  createOrdinaryAnalysisServingArtifactReader }
  = require('./ordinary-analysis-serving-artifact');
const { appendOrdinaryAnalysisDraftPage, decodeOrdinaryAnalysisDraftPage,
  startOrdinaryAnalysisDraftAssembly, verifyOrdinaryAnalysisDraftPageSet }
  = require('../client/ordinary-analysis-draft-pages');
const { projectOrdinaryChronologicalAccount }
  = require('../client/ordinary-chronological-account');
const { selectOrdinaryChronologicalAccountPage,
  selectOrdinaryChronologicalOccurrencePage }
  = require('./ordinary-chronological-account-pages');
const { classifyPinnedOrdinaryBackground } = require('./ordinary-background-snapshot');

const JOB_ID = /^ordinary-analysis-job:[a-f0-9]{64}$/;
const EVIDENCE_ID = /^evidence-span:[a-f0-9]{64}$/;
const CURSOR = /^ordinary-analysis-draft-page-cursor:[a-f0-9]{64}$/;
const ACCOUNT_CURSOR = /^ordinary-chronological-account-page-cursor:[a-f0-9]{64}$/;
const OCCURRENCE_ID = /^occurrence:[a-f0-9]{64}$/;
const OCCURRENCE_CURSOR = /^ordinary-chronological-occurrence-page-cursor:[a-f0-9]{64}$/;
const READING_CURSOR = /^reading-cursor:[a-f0-9]{64}$/;
const PAGE_READ_CONCURRENCY = 4;

function fail(code) { throw new Error(`ORDINARY_ANALYSIS_SERVING_READ_RUNTIME_${code}`); }
function clone(value) { return JSON.parse(JSON.stringify(value)); }
function plainData(value, seen = new WeakSet()) {
  if (value === null) return true;
  if (typeof value !== 'object') return typeof value === 'string'
    || typeof value === 'boolean' || (typeof value === 'number' && Number.isFinite(value));
  if (seen.has(value)) return false;
  seen.add(value);
  try {
    const prototype = Object.getPrototypeOf(value);
    if (Array.isArray(value) ? prototype !== Array.prototype
      : prototype !== Object.prototype && prototype !== null) return false;
    const keys = Reflect.ownKeys(value);
    if (keys.some(key => typeof key !== 'string')) return false;
    if (Array.isArray(value)) {
      const expected = [...value.keys()].map(String).concat('length');
      if (keys.length !== expected.length || keys.some(key => !expected.includes(key))) return false;
    }
    for (const key of keys) {
      const descriptor = Object.getOwnPropertyDescriptor(value, key);
      if (!descriptor || !Object.hasOwn(descriptor, 'value')) return false;
      if (Array.isArray(value) && key === 'length') continue;
      if (!descriptor.enumerable || !plainData(descriptor.value, seen)) return false;
    }
    return true;
  } finally { seen.delete(value); }
}
function selectedInput(input, requiredKeys, optionalKeys = []) {
  if (!plainData(input) || !input || typeof input !== 'object' || Array.isArray(input)) {
    fail('INPUT_INVALID');
  }
  const keys = Reflect.ownKeys(input);
  if (requiredKeys.some(key => !keys.includes(key))
    || keys.some(key => !requiredKeys.includes(key) && !optionalKeys.includes(key))
    || typeof input.job_id !== 'string' || !JOB_ID.test(input.job_id)) fail('INPUT_INVALID');
  return clone(input);
}
function pending(job) {
  return { state: 'PENDING', ordinary_analysis_job_id: job.ordinary_analysis_job_id,
    analysis_status: job.status, reason: 'ANALYSIS_NOT_READY' };
}
function historical(job) {
  return { state: 'HISTORICAL_NO_ATTACHMENT',
    ordinary_analysis_job_id: job.ordinary_analysis_job_id };
}
function ready(job, result) {
  return { state: 'READY', ordinary_analysis_job_id: job.ordinary_analysis_job_id,
    analysis_run_id: job.outcome.analysis_run_id,
    analysis_snapshot_id: job.outcome.analysis_snapshot_id, result: clone(result) };
}
function objectKey(descriptor) { return `objects/${descriptor.sha256}.json`; }

function createOrdinaryAnalysisServingReadRuntime({ env = process.env,
  clientFactory = createClient, storageClientFactory = clientFactory } = {}) {
  if (typeof window !== 'undefined') throw fail('SERVER_ONLY');
  if (typeof clientFactory !== 'function' || typeof storageClientFactory !== 'function') {
    throw fail('CONFIG_INVALID');
  }
  const config = loadOrdinaryAnalysisJobStoreConfig(env);
  const client = clientFactory(config.url, config.serviceKey,
    { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } });
  const jobs = createSupabaseOrdinaryAnalysisJobStore({ client });
  const attachments = createSupabaseOrdinaryAnalysisServingAttachmentStore({ client });
  const storage = createSupabaseOrdinaryAnalysisResultStorage({ env,
    clientFactory: storageClientFactory });

  async function open(jobId) {
    const job = await jobs.readJob(jobId);
    if (job === null) return { state: 'NOT_FOUND' };
    try { assertOrdinaryAnalysisJob(job); } catch { throw fail('JOB_INVALID'); }
    if (job.ordinary_analysis_job_id !== jobId) throw fail('JOB_INVALID');
    if (job.status !== 'READY') return pending(job);
    const profiles = resolveOrdinaryAnalysisProfilesForBinding(job.request.binding);
    if (profiles === null) {
      throw fail('PROFILE_UNSUPPORTED');
    }
    const attachment = await attachments.read({ job });
    if (attachment === null) return historical(job);
    const readSession = await storage.openVerifiedReadSession();
    const reader = createOrdinaryAnalysisServingArtifactReader({
      expected_manifest: attachment.manifest_descriptor,
      expected_authority: attachment.authority,
      read_object: descriptor => readSession.read({ key: objectKey(descriptor),
        sha256: descriptor.sha256, byteLength: descriptor.byte_length }) });
    return { state: 'READY', job, attachment, profiles, readSession, opened: await reader.open() };
  }

  async function readDraftFromLoaded(loaded) {
      if (loaded.state !== 'READY') return loaded;
      const descriptors = loaded.opened.manifest.draft_page_set.pages;
      const pages = [];
      for (let start = 0; start < descriptors.length; start += PAGE_READ_CONCURRENCY) {
        const group = descriptors.slice(start, start + PAGE_READ_CONCURRENCY);
        pages.push(...await Promise.all(group.map(row => loaded.opened.readDraftPage({
          cursor: row.cursor
        }))));
      }
      const decoded = pages.map(page => decodeOrdinaryAnalysisDraftPage(
        200, page, loaded.job.ordinary_analysis_job_id));
      let assembly = startOrdinaryAnalysisDraftAssembly(decoded[0]);
      for (const page of decoded.slice(1)) {
        assembly = appendOrdinaryAnalysisDraftPage(assembly, page);
      }
      const verified = await verifyOrdinaryAnalysisDraftPageSet(
        assembly, decoded[decoded.length - 1]);
      const diagnostics = verified.result.diagnostics;
      if ((!diagnostics && [DERIVATION_VERSION_1_1, DERIVATION_VERSION_1_2]
        .includes(loaded.opened.manifest.authority.derivation_version)) || (diagnostics
          && diagnostics.candidate_source_audit_id
            !== loaded.job.outcome.candidate_source_audit_id)) {
        fail('AUDIT_MISMATCH');
      }
      return ready(loaded.job, verified.result);
  }

  async function readDraft(input) {
    const selected = selectedInput(input, ['job_id']);
    return readDraftFromLoaded(await open(selected.job_id));
  }

  async function meetingAnchorsFor(loaded, account) {
    if (typeof loaded.opened.readMeetingAnchors !== 'function') return null;
    const value = await loaded.opened.readMeetingAnchors(account);
    const accountId = selectOrdinaryChronologicalAccountPage(account)
      .ordinary_chronological_account_id;
    if (value.analysis_snapshot_id !== loaded.job.outcome.analysis_snapshot_id
      || value.ordinary_chronological_account_id !== accountId) fail('MEETING_ANCHORS_MISMATCH');
    return value;
  }

  return Object.freeze({
    readDraft,
    async readBackgroundRecordScope(input) {
      const selected = selectedInput(input, ['job_id']);
      const loaded = await open(selected.job_id);
      if (loaded.state !== 'READY') return loaded;
      const descriptors = loaded.attachment.authority.package_files.filter(row =>
        row.relative_path === 'analysis/phase1a-analysis.json');
      if (descriptors.length !== 1) fail('BACKGROUND_SNAPSHOT_INVALID');
      const descriptor = descriptors[0];
      // The database attachment pins the original bytes, not a newly supplied receipt.
      const bytes = await loaded.readSession.read({ key: objectKey(descriptor),
        sha256: descriptor.sha256, byteLength: descriptor.byte_length });
      if (!Buffer.isBuffer(bytes)) fail('BACKGROUND_SNAPSHOT_INVALID');
      return ready(loaded.job, classifyPinnedOrdinaryBackground({ bytes,
        job: loaded.job, extractionProfile: loaded.profiles.extractionProfile }));
    },
    async readDraftWithMeetingAnchors(input) {
      const selected = selectedInput(input, ['job_id']);
      const opened = await open(selected.job_id);
      const loaded = await readDraftFromLoaded(opened);
      if (loaded.state !== 'READY') return loaded;
      const account = projectOrdinaryChronologicalAccount(loaded.result);
      return { ...loaded, meeting_anchors: await meetingAnchorsFor(opened, account) };
    },
    async readReadingView(input) {
      const selected = selectedInput(input, ['job_id'], ['bidder', 'event', 'topic', 'cursor']);
      if (['bidder', 'event', 'topic'].some(key => selected[key] !== undefined
        && (typeof selected[key] !== 'string' || selected[key].length > 1000))
        || (selected.cursor !== undefined && (typeof selected.cursor !== 'string'
          || !READING_CURSOR.test(selected.cursor)))) fail('INPUT_INVALID');
      const opened = await open(selected.job_id);
      const loaded = await readDraftFromLoaded(opened);
      if (loaded.state !== 'READY') return loaded;
      const account = projectOrdinaryChronologicalAccount(loaded.result);
      const meetingAnchors = await meetingAnchorsFor(opened, account);
      const { selectReadingPage } = require('./ordinary-reading-pages');
      return { ...loaded, result: selectOrdinaryChronologicalAccountPage(account),
        reading: selectReadingPage(account, { bidder: selected.bidder || '',
          event: selected.event || '', topic: selected.topic || '', cursor: selected.cursor || null },
        loaded.result.facts, meetingAnchors?.anchors || [], meetingAnchors?.source_links || []),
        meeting_anchors: meetingAnchors };
    },
    async readChronologicalAccountPage(input) {
      const selected = selectedInput(input, ['job_id'], ['cursor', 'occurrence_id']);
      if (selected.cursor !== undefined && (typeof selected.cursor !== 'string'
        || (!ACCOUNT_CURSOR.test(selected.cursor) && !OCCURRENCE_CURSOR.test(selected.cursor)))) {
        throw fail('INPUT_INVALID');
      }
      if (selected.occurrence_id !== undefined
        && (typeof selected.occurrence_id !== 'string'
          || !OCCURRENCE_ID.test(selected.occurrence_id))) throw fail('INPUT_INVALID');
      if (selected.occurrence_id === undefined
        ? selected.cursor !== undefined && !ACCOUNT_CURSOR.test(selected.cursor)
        : selected.cursor !== undefined && !OCCURRENCE_CURSOR.test(selected.cursor)) {
        throw fail('INPUT_INVALID');
      }
      const loaded = await readDraft({ job_id: selected.job_id });
      if (loaded.state !== 'READY') return loaded;
      const account = projectOrdinaryChronologicalAccount(loaded.result);
      const page = selected.occurrence_id === undefined
        ? selectOrdinaryChronologicalAccountPage(account, selected.cursor ?? null)
        : selectOrdinaryChronologicalOccurrencePage(account, selected.occurrence_id,
          selected.cursor ?? null);
      return { ...loaded, result: page };
    },
    async readDraftPage(input) {
      const selected = selectedInput(input, ['job_id'], ['cursor']);
      if (selected.cursor !== undefined && (typeof selected.cursor !== 'string'
        || !CURSOR.test(selected.cursor))) throw fail('INPUT_INVALID');
      const loaded = await open(selected.job_id);
      if (loaded.state !== 'READY') return loaded;
      const page = await loaded.opened.readDraftPage({ cursor: selected.cursor ?? null });
      if (page.status !== 'ready'
        || page.ordinary_analysis_job_id !== loaded.job.ordinary_analysis_job_id
        || page.analysis_run_id !== loaded.job.outcome.analysis_run_id
        || page.analysis_snapshot_id !== loaded.job.outcome.analysis_snapshot_id) {
        throw fail('PAGE_INVALID');
      }
      return ready(loaded.job, page.result);
    },
    async readEvidence(input) {
      const selected = selectedInput(input, ['job_id', 'evidence_span_id']);
      if (typeof selected.evidence_span_id !== 'string'
        || !EVIDENCE_ID.test(selected.evidence_span_id)) throw fail('INPUT_INVALID');
      const loaded = await open(selected.job_id);
      if (loaded.state !== 'READY') return loaded;
      if (typeof loaded.opened.readEvidence !== 'function') throw fail('EVIDENCE_UNSUPPORTED');
      return ready(loaded.job, await loaded.opened.readEvidence(selected.evidence_span_id));
    },
    async readTrust(input) {
      const selected = selectedInput(input, ['job_id']);
      const loaded = await open(selected.job_id);
      if (loaded.state !== 'READY') return loaded;
      return ready(loaded.job, await loaded.opened.readTrust());
    }
  });
}

module.exports = { createOrdinaryAnalysisServingReadRuntime };
