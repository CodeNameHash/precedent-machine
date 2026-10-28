const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { isDeepStrictEqual } = require('node:util');
const { candidateSourceAuditInputKey } = require('../storylines/local-analysis-runner');
const { readCandidateSourceAuditResult } = require('../storylines/phase1c-candidate-source-audit-runner');
const { createFileCandidateSourceAuditStore } = require('../storylines/phase1c-candidate-source-audit-store');
const { createFilePhase1AStore } = require('../storylines/phase1a-store');
const { contentId } = require('../storylines/phase0-analysis');

function packagedAuditStore({ snapshot, directory, selectedAudit }) {
  const fail = () => { throw new Error('SELECTED_SOURCE_AUDIT_INVALID'); };
  if (!isDeepStrictEqual(Object.keys(selectedAudit).sort(), ['schema', 'receipt_sha256'].sort())
    || selectedAudit.schema !== 'packaged-source-audit-selection/1'
    || !/^[a-f0-9]{64}$/.test(selectedAudit.receipt_sha256)
    || !path.isAbsolute(directory) || fs.realpathSync(directory) !== directory) fail();
  const read = (name, digest, limit) => {
    const file = path.join(directory, name), stat = fs.lstatSync(file);
    if (!stat.isFile() || stat.isSymbolicLink() || fs.realpathSync(file) !== file || stat.size > limit) fail();
    const fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW);
    let bytes;
    try {
      const opened = fs.fstatSync(fd);
      if (opened.ino !== stat.ino || opened.dev !== stat.dev || opened.size !== stat.size) fail();
      const buffer = Buffer.alloc(stat.size + 1); let count = 0, length;
      while (count < buffer.length && (length = fs.readSync(fd, buffer, count, buffer.length - count, count)) > 0) count += length;
      if (count !== stat.size || fs.fstatSync(fd).size !== stat.size) fail();
      bytes = buffer.subarray(0, count);
    } finally { fs.closeSync(fd); }
    if (crypto.createHash('sha256').update(bytes).digest('hex') !== digest) fail();
    return JSON.parse(bytes);
  };
  const receipt = read('source-audit-selection.json', selectedAudit.receipt_sha256, 1024 * 1024);
  const names = ['analysis/phase1a-analysis.json', 'analysis/candidate-source-audit.json'];
  if (receipt.schema !== 'packaged-source-audit-receipt/1'
    || receipt.analysis_run_id !== snapshot.analysis_run_id
    || receipt.analysis_snapshot_id !== snapshot.analysis_snapshot_id
    || receipt.snapshot_digest !== contentId('candidate-source-audit-base-snapshot', snapshot)
    || !isDeepStrictEqual(Object.keys(receipt.files || {}).sort(), names.sort())) fail();
  const verifyUnchanged = () => {
    read('source-audit-selection.json', selectedAudit.receipt_sha256, 1024 * 1024);
    for (const name of names) read(name, receipt.files[name], 64 * 1024 * 1024);
  };
  verifyUnchanged();
  const analysis = createFilePhase1AStore({ directory: path.join(directory, 'analysis'), readOnly: true });
  const sourceRun = analysis.getRun(snapshot.analysis_run_id);
  if (!isDeepStrictEqual(analysis.getSnapshot(snapshot.analysis_snapshot_id), snapshot)
    || sourceRun?.analysis_snapshot_id !== snapshot.analysis_snapshot_id
    || sourceRun.source_bundle_id !== receipt.source_bundle_id) fail();
  const store = createFileCandidateSourceAuditStore({ directory: path.join(directory, 'analysis'), readOnly: true });
  const run = store.findRunByIdempotencyKey(receipt.idempotency_key);
  if (!run || run.audit_run_id !== receipt.audit_run_id
    || run.candidate_source_audit_id !== receipt.candidate_source_audit_id
    || !isDeepStrictEqual(run.profile, receipt.profile)) fail();
  return { store, profile: receipt.profile, idempotency_key: receipt.idempotency_key, verifyUnchanged };
}

function selectedAuditStore({ snapshot, directory, selectedAudit }) {
  const fail = () => { throw new Error('SELECTED_SOURCE_AUDIT_INVALID'); };
  const expectedKeys = ['directory', 'files', 'audit_run_id', 'candidate_source_audit_id', 'idempotency_key', 'profile'];
  if (!selectedAudit || !isDeepStrictEqual(Object.keys(selectedAudit).sort(), expectedKeys.sort())) fail();
  const review = selectedAudit.directory;
  if (!path.isAbsolute(directory) || fs.realpathSync(directory) !== directory || !path.isAbsolute(review)
    || fs.realpathSync(review) !== review || review === directory || path.dirname(review) !== path.dirname(directory)
    || !fs.lstatSync(review).isDirectory() || fs.lstatSync(review).isSymbolicLink()) fail();
  let names = ['prepared.json', 'snapshot.json', 'analysis/candidate-source-audit.json'];
  const limits = { 'prepared.json': 8 * 1024 * 1024, 'snapshot.json': 64 * 1024 * 1024,
    'analysis/candidate-source-audit.json': 64 * 1024 * 1024 };
  const readPinned = (file, expectedHash, limit) => {
    const stat = fs.lstatSync(file);
    if (!stat.isFile() || stat.isSymbolicLink() || fs.realpathSync(file) !== file || stat.size > limit
      || !/^[a-f0-9]{64}$/.test(expectedHash)) fail();
    const fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW);
    let bytes;
    try {
      const opened = fs.fstatSync(fd);
      if (opened.ino !== stat.ino || opened.dev !== stat.dev || opened.size !== stat.size) fail();
      const buffer = Buffer.alloc(stat.size + 1); let count = 0, readCount;
      while (count < buffer.length && (readCount = fs.readSync(fd, buffer, count, buffer.length - count, count)) > 0) count += readCount;
      if (count !== stat.size || fs.fstatSync(fd).size !== stat.size) fail();
      bytes = buffer.subarray(0, count);
    } finally { fs.closeSync(fd); }
    if (crypto.createHash('sha256').update(bytes).digest('hex') !== expectedHash) fail();
    return JSON.parse(bytes);
  };
  const read = name => readPinned(path.join(review, name), selectedAudit.files?.[name], limits[name]);
  const prepared = read('prepared.json');
  const inphi = prepared.schema === 'inphi-full-source-review-preparation/1';
  if (inphi) names = ['prepared.json', 'analysis/candidate-source-audit.json'];
  if (!isDeepStrictEqual(Object.keys(selectedAudit.files || {}).sort(), [...names].sort())) fail();
  let proof = prepared, verifySource = () => {};
  if (inphi) {
    const sourceFile = path.join(directory, 'analysis/phase1a-analysis.json');
    const pins = Object.entries(prepared.files || {}).filter(([name]) => name.endsWith('/analysis/phase1a-analysis.json'));
    if (pins.length !== 1 || path.resolve(path.dirname(path.dirname(directory)), pins[0][0]) !== sourceFile
      || prepared.snapshot_digest !== contentId('candidate-source-audit-base-snapshot', snapshot)
      || prepared.execution?.idempotency_key !== selectedAudit.idempotency_key
      || prepared.coverage?.unique_targets !== snapshot.candidates.length
      || prepared.coverage?.batches !== prepared.batches?.length) fail();
    verifySource = () => readPinned(sourceFile, pins[0][1], 64 * 1024 * 1024);
    verifySource();
    proof = { schema: 'pilot-candidate-review/1', source: directory, snapshot_id: prepared.snapshot_id,
      candidates: prepared.coverage.candidates, source_units: prepared.coverage.source_units,
      profile: prepared.profile, batches: prepared.batches.map(batch => ({ id: batch.audit_batch_id,
        targets: batch.target_candidate_ids })) };
  }
  const savedSnapshot = inphi ? snapshot : read('snapshot.json');
  read('analysis/candidate-source-audit.json');
  if (proof.schema !== 'pilot-candidate-review/1' || proof.source !== directory
    || proof.snapshot_id !== snapshot.analysis_snapshot_id
    || (!inphi && proof.snapshot_sha256 !== selectedAudit.files['snapshot.json'])
    || proof.candidates !== snapshot.candidates.length || proof.source_units !== snapshot.source_units.length
    || !isDeepStrictEqual(savedSnapshot, snapshot) || !isDeepStrictEqual(proof.profile, selectedAudit.profile)) fail();
  const sourceStore = createFilePhase1AStore({ directory: path.join(directory, 'analysis'), readOnly: true });
  if (!isDeepStrictEqual(sourceStore.getSnapshot(snapshot.analysis_snapshot_id), snapshot)
    || sourceStore.getRun(snapshot.analysis_run_id)?.analysis_snapshot_id !== snapshot.analysis_snapshot_id) fail();
  const store = createFileCandidateSourceAuditStore({ directory: path.join(review, 'analysis'), readOnly: true });
  const run = store.findRunByIdempotencyKey(selectedAudit.idempotency_key);
  if (!run || run.audit_run_id !== selectedAudit.audit_run_id
    || run.candidate_source_audit_id !== selectedAudit.candidate_source_audit_id
    || !isDeepStrictEqual(run.profile, selectedAudit.profile)) fail();
  if (!Array.isArray(proof.batches)
    || !isDeepStrictEqual(proof.batches.map(batch => batch.id), run.batch_ids)
    || !isDeepStrictEqual(proof.batches.flatMap(batch => batch.targets).sort(), snapshot.candidates.map(row => row.candidate_id).sort())) fail();
  return { store, profile: selectedAudit.profile, idempotency_key: selectedAudit.idempotency_key,
    verifyUnchanged: () => { for (const name of names) read(name); verifySource(); } };
}

function readSavedCandidateSourceAudit({ snapshot, directory, sourceAuditProfile, selectedAudit }) {
  if (typeof window !== 'undefined') throw new Error('PROCESS_SOURCE_AUDIT_SERVER_ONLY');
  if (!directory || !['completed', 'ready'].includes(snapshot?.status)
    || snapshot.execution_coverage?.status !== 'COMPLETE') return { status: 'not_run', audit: null };
  const selected = selectedAudit === undefined ? null
    : selectedAudit.schema === 'packaged-source-audit-selection/1'
      ? packagedAuditStore({ snapshot, directory, selectedAudit })
      : selectedAuditStore({ snapshot, directory, selectedAudit });
  if (selected && sourceAuditProfile !== undefined && !isDeepStrictEqual(sourceAuditProfile, selected.profile)) {
    throw new Error('SELECTED_SOURCE_AUDIT_INVALID');
  }
  const analysisDirectory = path.join(directory, 'analysis');
  if (!selected) {
    try {
      fs.lstatSync(path.join(analysisDirectory, 'candidate-source-audit.json'));
    } catch (error) {
      if (error.code === 'ENOENT') return { status: 'not_run', audit: null };
      throw error;
    }
  }
  const store = selected?.store || createFileCandidateSourceAuditStore({ directory: analysisDirectory, readOnly: true });
  const profile = selected?.profile || sourceAuditProfile;
  let originalRecords = {};
  if (['2.6.0', '2.7.0'].includes(profile?.version)) {
    const sourceStore = createFilePhase1AStore({ directory: analysisDirectory, readOnly: true });
    if (!isDeepStrictEqual(sourceStore.getSnapshot(snapshot.analysis_snapshot_id), snapshot)
      || sourceStore.getRun(snapshot.analysis_run_id)?.analysis_snapshot_id !== snapshot.analysis_snapshot_id) {
      throw new Error('SELECTED_SOURCE_AUDIT_INVALID');
    }
    originalRecords = { original_model_records: sourceStore.listModelRuns(snapshot.analysis_run_id)
      .filter(record => record.status === 'COMPLETED' && record.purpose === 'source-unit-extraction') };
  }
  const status = readCandidateSourceAuditResult({ analysis_snapshot: snapshot, store,
    ...originalRecords,
    ...(snapshot.candidate_proof_processing?{candidate_proof_context:require('./saved-candidate-proof-context')
      .loadSavedCandidateProofContext({directory,snapshot})}:{}),
    idempotency_key: selected?.idempotency_key || candidateSourceAuditInputKey(snapshot.analysis_snapshot_id, sourceAuditProfile),
    ...(selected ? { profile: selected.profile } : sourceAuditProfile === undefined ? {} : { profile: sourceAuditProfile }) });
  selected?.verifyUnchanged();
  if (!status) return { status: 'not_run', audit: null };
  return { status: status.status === 'queued' ? 'partial' : status.status,
    candidate_source_audit_id: status.candidate_source_audit_id || null,
    completed_batches: status.completed_batch_count, total_batches: status.total_batch_count,
    pause_reason: status.pause_reason || null,
    failure: status.failure ? { code: status.failure.code } : null,
    audit: status.audit };
}

module.exports = { readSavedCandidateSourceAudit };
