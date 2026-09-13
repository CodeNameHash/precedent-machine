'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { isDeepStrictEqual } = require('node:util');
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
const { createSavedStorylineReadScopeReader } = require('./storyline-read-scope');

const JOB_ID = /^ordinary-analysis-job:[a-f0-9]{64}$/;
const EVIDENCE_ID = /^evidence-span:[a-f0-9]{64}$/;
const CURSOR = /^ordinary-analysis-draft-page-cursor:[a-f0-9]{64}$/;
const ACCOUNT_CURSOR = /^ordinary-chronological-account-page-cursor:[a-f0-9]{64}$/;
const OCCURRENCE_ID = /^occurrence:[a-f0-9]{64}$/;
const SNAPSHOT_ID = /^analysis-snapshot:[a-f0-9]{64}$/;
const CANDIDATE_ID = /^candidate:[a-f0-9]{64}$/;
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

function packageDescriptor(loaded, relativePath) {
  const matches = loaded.attachment.authority.package_files.filter(row =>
    row.relative_path === relativePath);
  if (matches.length !== 1) fail('SOURCE_CONTEXT_LAYOUT_INVALID');
  return matches[0];
}

function exactSnapshotEvidence(snapshot, evidenceSpanId) {
  const rows = snapshot.candidates.flatMap(candidate => [candidate.evidence,
    ...(candidate.supporting_evidence || [])])
    .concat((snapshot.revisions || []).flatMap(row => {
      const provenance = row.reference_followup_provenance;
      return Array.isArray(provenance?.evidence) ? provenance.evidence
        : Object.values(provenance || {}).filter(value => value?.evidence_span_id);
    }))
    .concat((snapshot.unresolved_references || []).map(row => row.evidence))
    .concat((snapshot.links || []).map(row => row.relation_evidence))
    .concat((snapshot.candidate_exclusions || []).map(row => row.evidence))
    .filter(row => row?.evidence_span_id === evidenceSpanId);
  if (rows.length === 0 || rows.some(row => !isDeepStrictEqual(row, rows[0]))) {
    fail('SOURCE_CONTEXT_BINDING_MISMATCH');
  }
  return rows[0];
}

async function withPinnedSourceReader({ analysisBytes, sourceBytes, combinedSource = false }, read) {
  if (!Buffer.isBuffer(analysisBytes) || !Buffer.isBuffer(sourceBytes)
    || typeof read !== 'function') fail('SOURCE_CONTEXT_BINDING_MISMATCH');
  const root = fs.realpathSync(os.tmpdir());
  const directory = fs.mkdtempSync(path.join(root, 'storylines-source-context-'));
  fs.chmodSync(directory, 0o700);
  try {
    const analysisDirectory = path.join(directory, 'analysis');
    fs.mkdirSync(analysisDirectory, { mode: 0o700 });
    fs.writeFileSync(path.join(directory, combinedSource
      ? 'combined-source-bundle.json' : 'local-source-bundle.json'), sourceBytes,
      { flag: 'wx', mode: 0o600 });
    fs.writeFileSync(path.join(analysisDirectory, 'phase1a-analysis.json'), analysisBytes,
      { flag: 'wx', mode: 0o600 });
    const reader = createSavedStorylineReadScopeReader({ directory,
      reviewStore: { async readByStorylineReleaseId() { fail('SOURCE_CONTEXT_SCOPE_INVALID'); } } });
    return await read(reader);
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
}

async function readPinnedSourceContext({ analysisBytes, sourceBytes, scope,
  evidenceSpanId, options }) {
  return withPinnedSourceReader({ analysisBytes, sourceBytes }, reader =>
    reader.readEvidence(scope, evidenceSpanId, options));
}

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

  async function readBackgroundScopeFromLoaded(loaded) {
    if (loaded.state !== 'READY') return loaded;
    return ready(loaded.job, (await readPinnedAnalysisFromLoaded(loaded)).background);
  }

  async function readPinnedAnalysisFromLoaded(loaded) {
    const descriptor = packageDescriptor(loaded, 'analysis/phase1a-analysis.json');
    const bytes = await loaded.readSession.read({ key: objectKey(descriptor),
      sha256: descriptor.sha256, byteLength: descriptor.byte_length });
    if (!Buffer.isBuffer(bytes)) fail('BACKGROUND_SNAPSHOT_INVALID');
    const background = classifyPinnedOrdinaryBackground({ bytes,
      job: loaded.job, extractionProfile: loaded.profiles.extractionProfile });
    let state;
    try { state = JSON.parse(bytes.toString('utf8')); }
    catch { fail('BACKGROUND_SNAPSHOT_INVALID'); }
    const snapshot = state.snapshots?.[loaded.job.outcome.analysis_snapshot_id];
    if (!snapshot) fail('BACKGROUND_SNAPSHOT_INVALID');
    return { bytes, snapshot, background };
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
    async readProposalReferenceBindings(input) {
      const selected = selectedInput(input, ['job_id']);
      const loaded = await open(selected.job_id);
      if (loaded.state !== 'READY') return loaded;
      const pinned = await readPinnedAnalysisFromLoaded(loaded);
      const combinedSource = Object.hasOwn(loaded.attachment.authority.request_binding,
        'combined_source_bundle_id');
      const sourceDescriptor = packageDescriptor(loaded, combinedSource
        ? 'combined-source-bundle.json' : 'local-source-bundle.json');
      const sourceBytes = await loaded.readSession.read({ key: objectKey(sourceDescriptor),
        sha256: sourceDescriptor.sha256, byteLength: sourceDescriptor.byte_length });
      const candidates = pinned.snapshot.candidates.filter(row => row.concept_id === 'bid.proposal'
        && row.evidence?.verification_state === 'EXACT_UNIQUE_MATCH');
      const scope = { analysis_run_id: loaded.job.outcome.analysis_run_id };
      const bindings = await withPinnedSourceReader({ analysisBytes: pinned.bytes,
        sourceBytes, combinedSource }, async reader => {
        const evidenceRows = await reader.readAllEvidence(scope,
          { before_bytes: 0, after_bytes: 0 });
        const evidenceById = new Map(evidenceRows.map(row => [row.evidence_span_id, row]));
        const rows = [];
        for (const candidate of candidates) {
          const evidence = candidate.evidence;
          if (!CANDIDATE_ID.test(candidate.candidate_id || '')
            || !EVIDENCE_ID.test(evidence.evidence_span_id || '')) {
            fail('PROPOSAL_REFERENCE_BINDING_INVALID');
          }
          const exact = evidenceById.get(evidence.evidence_span_id);
          if (!exact || exact.evidence_span_id !== evidence.evidence_span_id
            || exact.document_id !== evidence.document_id
            || exact.source_unit_id !== evidence.source_unit_id
            || exact.quotation !== evidence.quotation
            || candidate.document_id !== evidence.document_id
            || candidate.source_unit_id !== evidence.source_unit_id) {
            fail('PROPOSAL_REFERENCE_BINDING_INVALID');
          }
          rows.push({ candidate_id: candidate.candidate_id,
            document_id: evidence.document_id, source_unit_id: evidence.source_unit_id,
            evidence_span_id: evidence.evidence_span_id });
        }
        return rows.sort((left, right) => left.candidate_id.localeCompare(right.candidate_id));
      });
      return ready(loaded.job, { analysis_snapshot_id: loaded.job.outcome.analysis_snapshot_id,
        bindings });
    },
    async readSourceContext(input) {
      const selected = selectedInput(input, ['job_id', 'analysis_snapshot_id',
        'occurrence_id', 'record_id', 'evidence_span_id']);
      if (!SNAPSHOT_ID.test(selected.analysis_snapshot_id || '')
        || !OCCURRENCE_ID.test(selected.occurrence_id || '')
        || !CANDIDATE_ID.test(selected.record_id || '')
        || !EVIDENCE_ID.test(selected.evidence_span_id || '')) fail('INPUT_INVALID');
      const loaded = await open(selected.job_id);
      if (loaded.state !== 'READY') return loaded;
      if (selected.analysis_snapshot_id !== loaded.job.outcome.analysis_snapshot_id) {
        fail('SOURCE_CONTEXT_BINDING_MISMATCH');
      }
      const files = loaded.attachment.authority.package_files;
      if (Object.hasOwn(loaded.attachment.authority.request_binding,
        'combined_source_bundle_id')) {
        if (files.filter(row => row.relative_path === 'combined-source-bundle.json').length !== 1) {
          fail('SOURCE_CONTEXT_LAYOUT_INVALID');
        }
        return { state: 'UNSUPPORTED_SOURCE_CONTEXT_LAYOUT',
          ordinary_analysis_job_id: selected.job_id, reason: 'COMBINED_SOURCE_PACKAGE' };
      }
      const analysisDescriptor = packageDescriptor(loaded, 'analysis/phase1a-analysis.json');
      const sourceDescriptor = packageDescriptor(loaded, 'local-source-bundle.json');
      const [draft, analysisBytes, sourceBytes] = await Promise.all([
        readDraftFromLoaded(loaded),
        loaded.readSession.read({ key: objectKey(analysisDescriptor),
          sha256: analysisDescriptor.sha256, byteLength: analysisDescriptor.byte_length }),
        loaded.readSession.read({ key: objectKey(sourceDescriptor),
          sha256: sourceDescriptor.sha256, byteLength: sourceDescriptor.byte_length })
      ]);
      if (draft.state !== 'READY'
        || draft.analysis_snapshot_id !== selected.analysis_snapshot_id) {
        fail('SOURCE_CONTEXT_BINDING_MISMATCH');
      }
      const background = classifyPinnedOrdinaryBackground({ bytes: analysisBytes,
        job: loaded.job, extractionProfile: loaded.profiles.extractionProfile });
      let analysisState;
      try { analysisState = JSON.parse(analysisBytes.toString('utf8')); }
      catch { fail('SOURCE_CONTEXT_BINDING_MISMATCH'); }
      const snapshot = analysisState.snapshots?.[selected.analysis_snapshot_id];
      const exact = snapshot && exactSnapshotEvidence(snapshot, selected.evidence_span_id);
      if (!exact) fail('SOURCE_CONTEXT_BINDING_MISMATCH');
      let account;
      try { account = projectOrdinaryChronologicalAccount(draft.result); }
      catch { fail('SOURCE_CONTEXT_RECORD_INVALID'); }
      const occurrences = [...account.dated_occurrences, ...account.uncertain_occurrences]
        .filter(row => row.occurrence_id === selected.occurrence_id);
      const records = occurrences.flatMap(row => row.records)
        .filter(row => row.record_id === selected.record_id);
      if (occurrences.length !== 1 || records.length !== 1
        || !records[0].evidence_span_ids.includes(selected.evidence_span_id)) {
        fail('SOURCE_CONTEXT_RECORD_INVALID');
      }
      if (!background.background_candidate_ids.includes(selected.record_id)) {
        fail('SOURCE_CONTEXT_OUTSIDE_BACKGROUND');
      }
      const range = background.background_range;
      const sameBackgroundRange = exact.document_id === background.document_id
        && range.source_unit_ids.includes(exact.source_unit_id)
        && exact.start_byte >= range.start_byte && exact.end_byte <= range.end_byte;
      const sideBytes = sameBackgroundRange || exact.document_id !== background.document_id
        ? 1024 : 0;
      const result = await readPinnedSourceContext({ analysisBytes, sourceBytes,
        scope: { analysis_run_id: loaded.job.outcome.analysis_run_id },
        evidenceSpanId: selected.evidence_span_id,
        options: { before_bytes: sideBytes, after_bytes: sideBytes,
          ...(sameBackgroundRange ? { context_range: {
            range_id: range.range_id, range_key: range.range_key,
            scope_role: range.scope_role, start_byte: range.start_byte,
            end_byte: range.end_byte, text_sha256: range.text_sha256
          } } : {}) } });
      const exactFields = ['evidence_span_id', 'document_id', 'source_unit_id',
        'start_byte', 'end_byte', 'quotation'];
      if (!isDeepStrictEqual(Object.fromEntries(exactFields.map(key => [key, result[key]])),
        Object.fromEntries(exactFields.map(key => [key, exact[key]])))) {
        fail('SOURCE_CONTEXT_BINDING_MISMATCH');
      }
      return ready(loaded.job, result);
    },
    async readBackgroundRecordScope(input) {
      const selected = selectedInput(input, ['job_id']);
      const loaded = await open(selected.job_id);
      return readBackgroundScopeFromLoaded(loaded);
    },
    async readBackgroundReadingView(input) {
      const selected = selectedInput(input, ['job_id']);
      const opened = await open(selected.job_id);
      if (opened.state !== 'READY') return opened;
      const [loaded, scoped] = await Promise.all([
        readDraftFromLoaded(opened), readBackgroundScopeFromLoaded(opened)
      ]);
      if (loaded.state !== 'READY' || scoped.state !== 'READY'
        || loaded.analysis_run_id !== scoped.analysis_run_id
        || loaded.analysis_snapshot_id !== scoped.analysis_snapshot_id) {
        fail('BACKGROUND_SNAPSHOT_INVALID');
      }
      const account = projectOrdinaryChronologicalAccount(loaded.result);
      return { ...loaded, background_scope: scoped.result,
        meeting_anchors: await meetingAnchorsFor(opened, account) };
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
