'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { isDeepStrictEqual } = require('node:util');
const { validateManifest, REQUIRED_BATCH_FILES } = require('./inphi-final-assembly-preflight.cjs');
const { contentId } = require('../../lib/storylines/phase0-analysis');

const SCHEMA = 'inphi-final-assembly-measurement/1';
const MANIFEST_RELATIVE = '.extract-runs/inphi-final-reading-input-manifest-20261027-v1/manifest.json';
const OUTPUT_RELATIVE = '.extract-runs/inphi-final-assembly-measurement-20261027-v1';
const OUTPUT_FILE = 'measurement.json';
const REQUIRED = [...REQUIRED_BATCH_FILES];
const HASH = /^[a-f0-9]{64}$/;
const TOKEN_FIELDS = ['input_tokens', 'cached_input_tokens', 'cache_write_input_tokens',
  'output_tokens', 'reasoning_output_tokens'];
const sha = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
const fail = code => { throw Error(`INPHI_FINAL_ASSEMBLY_MEASUREMENT_${code}`); };
const plain = value => value && typeof value === 'object' && !Array.isArray(value)
  && Object.getPrototypeOf(value) === Object.prototype;
const nonnegative = value => Number.isSafeInteger(value) && value >= 0;

function safeFile(root, relative) {
  if (typeof relative !== 'string' || !relative || relative.includes('\\')) fail('PATH_INVALID');
  const base = path.resolve(root), file = path.resolve(base, relative);
  if (file === base || !file.startsWith(base + path.sep)) fail('PATH_OUTSIDE_ROOT');
  if (!fs.existsSync(file)) fail('PINNED_FILE_MISSING');
  const stat = fs.lstatSync(file);
  if (!stat.isFile() || stat.isSymbolicLink() || fs.realpathSync(file) !== file) fail('PINNED_FILE_INVALID');
  return file;
}

function readPinned(root, descriptor, name) {
  const expected = descriptor.files[name];
  if (!HASH.test(expected || '')) fail('PIN_MISSING');
  const file = safeFile(root, path.join(descriptor.directory, name));
  const bytes = fs.readFileSync(file);
  if (sha(bytes) !== expected) fail('PIN_CHANGED');
  try { return { file, bytes, value: JSON.parse(bytes) }; }
  catch { fail('PINNED_JSON_INVALID'); }
}

function readDescriptor(root, descriptor) {
  if (!plain(descriptor) || typeof descriptor.file !== 'string' || !HASH.test(descriptor.sha256 || '')) fail('PIN_MISSING');
  const file = safeFile(root, descriptor.file), bytes = fs.readFileSync(file);
  if (sha(bytes) !== descriptor.sha256) fail('PIN_CHANGED');
  try { return { file, bytes, value: JSON.parse(bytes) }; }
  catch { fail('PINNED_JSON_INVALID'); }
}

function bindManifest({ root, manifest, manifest_file, manifest_bytes }) {
  let bytes;
  if (manifest_file !== undefined) bytes = fs.readFileSync(safeFile(root, manifest_file));
  else if (Buffer.isBuffer(manifest_bytes)) bytes = manifest_bytes;
  else fail('MANIFEST_BYTES_REQUIRED');
  let parsed;
  try { parsed = JSON.parse(bytes); } catch { fail('MANIFEST_INVALID'); }
  if (manifest !== undefined && !isDeepStrictEqual(parsed, manifest)) fail('MANIFEST_BINDING_INVALID');
  validateManifest(parsed);
  return { manifest: parsed, sha256: sha(bytes) };
}

function validateMeetingKindReviewPin(pin, preparation) {
  const review=pin.value,{review_id,...body}=review||{};
  if(review?.schema!=='combined-meeting-kind-review/1'
    ||review_id!==contentId('combined-meeting-kind-review',body)
    ||review.fact_account_id!==preparation.fact_account?.account_id
    ||review.event_account_id!==preparation.event_account?.event_account_id
    ||review.reviewer_kind!=='AGENT_SOURCE_REVIEW'||review.human_review!=='NOT_REVIEWED'
    ||review.fact_acceptance!==false||!Array.isArray(review.classifications)||!review.classifications.length
    ||new Set(review.classifications.map(row=>row?.event_id)).size!==review.classifications.length
    ||review.classifications.some(row=>row?.classification!=='NON_BOARD_MEETING'))fail('MEETING_KIND_REVIEW_INVALID');
  return {review_id,classification_count:review.classifications.length};
}

function countNamedArrays(value, key) {
  if (!value || typeof value !== 'object') return 0;
  let count = 0;
  if (!Array.isArray(value) && Array.isArray(value[key])) count += value[key].length;
  for (const [name, child] of Object.entries(value)) {
    if (name === key && Array.isArray(child)) {
      for (const item of child) count += countNamedArrays(item, key);
    } else count += countNamedArrays(child, key);
  }
  return count;
}

function reportedInteger(value) {
  return nonnegative(value) ? { status: 'REPORTED', value } : { status: 'UNKNOWN_UNREPORTED', value: null };
}

function retryConfiguration(frozen, reservation) {
  const settings = plain(frozen.settings) ? frozen.settings
    : plain(reservation.invocation?.settings) ? reservation.invocation.settings : null;
  if (!settings) return { status: 'UNKNOWN_UNREPORTED', request: null, stream: null, total: null };
  const request = settings.request_retries, stream = settings.stream_retries;
  if (!nonnegative(request) || !nonnegative(stream)) fail('RETRY_VALUE_INVALID');
  return { status: 'REPORTED', request, stream, total: request + stream };
}

function retryMeasurement(configuration) {
  return configuration.status === 'REPORTED' && configuration.total === 0
    ? { status: 'REPORTED', request: 0, stream: 0, total: 0,
      basis: 'ZERO_CONFIGURED_ALLOWANCE' }
    : { status: 'UNKNOWN_UNREPORTED', request: null, stream: null, total: null, basis: null };
}

function tokenMeasurement(result) {
  const usage = plain(result.usage) ? result.usage : null;
  return Object.fromEntries(TOKEN_FIELDS.map(field => [field, reportedInteger(usage?.[field])]));
}

function costMeasurement(result) {
  const value = result.usage?.cost_usd ?? result.cost_usd;
  if (value === undefined || value === null) return { status: 'UNKNOWN_UNREPORTED', usd: null };
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) fail('COST_VALUE_INVALID');
  return { status: 'REPORTED', usd: value };
}

function evidence(kind, value) {
  return { kind, detail_sha256: sha(Buffer.from(JSON.stringify(value))) };
}

function failureEvidence(transport, result, review, descriptor) {
  const rows = [];
  if (transport.exitCode !== 0) rows.push(evidence('TRANSPORT_NONZERO_EXIT', { exit_code: transport.exitCode }));
  if ((transport.exitSignal ?? null) !== null) rows.push(evidence('TRANSPORT_SIGNAL', { exit_signal: transport.exitSignal }));
  for (const finding of Array.isArray(result.validation_findings) ? result.validation_findings : [])
    rows.push(evidence('GENERATION_VALIDATION_FINDING', finding));
  for (const finding of Array.isArray(review.findings) ? review.findings : [])
    rows.push(evidence('SOURCE_REVIEW_FINDING', finding));
  for (const [name, kind] of [['generation.failure.json', 'PINNED_GENERATION_FAILURE_ARTIFACT'],
    ['generation.failed-transport.json', 'PINNED_FAILED_TRANSPORT_ARTIFACT']]) {
    if (HASH.test(descriptor.files[name] || '')) rows.push({ kind, detail_sha256: descriptor.files[name] });
  }
  return rows;
}

function measureBatch(root, descriptor, preparedRequestHash) {
  for (const name of REQUIRED) if (!HASH.test(descriptor.files?.[name] || '')) fail('PIN_MISSING');
  for (const [name, expected] of Object.entries(descriptor.files)) {
    if (!HASH.test(expected)) fail('PIN_INVALID');
    const file = safeFile(root, path.join(descriptor.directory, name));
    if (sha(fs.readFileSync(file)) !== expected) fail('PIN_CHANGED');
  }
  const requestPin = readPinned(root, descriptor, 'request.json');
  const request = requestPin.value;
  const frozen = readPinned(root, descriptor, 'frozen.json').value;
  const reservation = readPinned(root, descriptor, 'generation.reservation.json').value;
  const transport = readPinned(root, descriptor, 'generation.transport.json').value;
  const resultPin = readPinned(root, descriptor, 'generation.result.json');
  const result = resultPin.value, review = readPinned(root, descriptor, 'source-review.json').value;
  if (frozen.authorised_calls !== 1 || request.request_id !== frozen.request_id
    || frozen.request_sha256 !== descriptor.files['request.json']
    || reservation.request_id !== frozen.request_id
    || reservation.request_sha256 !== descriptor.files['request.json']
    || reservation.generation_id !== frozen.generation_id
    || result.generation_id !== frozen.generation_id || result.output?.request_id !== frozen.request_id
    || result.request_sha256 !== descriptor.files['request.json']
    || review.request_id !== frozen.request_id||review.request_file_sha256 !== descriptor.files['request.json']
    || review.prepared_request_file_sha256 !== preparedRequestHash
    || review.result_file_sha256 !== descriptor.files['generation.result.json']
    || review.frozen_file_sha256 !== descriptor.files['frozen.json']) fail('BINDING_INVALID');
  const humanState = review.human_review ?? review.human_review_state;
  if (frozen.fact_acceptance !== false || (result.fact_acceptance !== undefined && result.fact_acceptance !== false)
    || review.schema !== 'independent-generated-reading-source-review/1'
    || review.state !== 'SOURCE_SUPPORT_REVIEWED_NOT_ACCEPTED'||review.reviewer_kind !== 'INDEPENDENT_AGENT_SOURCE_REVIEW'
    || review.fact_acceptance !== false || review.publication !== false||humanState !== 'NOT_REVIEWED'
    || review.original_result_modified === true) fail('ACCEPTANCE_LABEL_INVALID');
  const claims = Array.isArray(result.output?.proposed_claims) ? result.output.proposed_claims : null;
  if (!claims) fail('RESULT_INVALID');
  if (!Array.isArray(review.event_reviews) || !Array.isArray(review.findings)) fail('REVIEW_INVALID');
  const eventReviews = review.event_reviews;
  const requestedIds=Array.isArray(request.event_ids)?request.event_ids:null;
  const claimIds=claims.map(row=>row?.event_id),reviewIds=eventReviews.map(row=>row?.event_id);
  if(!requestedIds||new Set(requestedIds).size!==requestedIds.length||new Set(claimIds).size!==claimIds.length
    ||new Set(reviewIds).size!==reviewIds.length||!isDeepStrictEqual([...claimIds].sort(),[...requestedIds].sort())
    ||!isDeepStrictEqual([...reviewIds].sort(),[...requestedIds].sort())||review.findings.length
    ||eventReviews.some(row=>row?.verdict!=='NO_MATERIAL_UNSUPPORTED_MEANING_FOUND'))fail('REVIEW_INVALID');
  const reviewedIds = new Set(reviewIds);
  const elapsed = reportedInteger(result.elapsed_ms ?? transport.elapsed_ms);
  const retry_configuration = retryConfiguration(frozen, reservation);
  return {
    index: descriptor.index,
    request_id: frozen.request_id,
    calls: 1,
    attempts: { status: 'REPORTED', value: 1 },
    retry_configuration,
    retries: retryMeasurement(retry_configuration),
    elapsed_ms: elapsed,
    transport_elapsed_ms: reportedInteger(transport.elapsed_ms),
    tokens: tokenMeasurement(result),
    cost: costMeasurement(result),
    content_counts: {
      claims: claims.length,
      limitations: countNamedArrays(result.output, 'limitations'),
      references: countNamedArrays(result.output, 'references')
    },
    source_review_counts: {
      events: eventReviews.length,
      claims_with_reviewed_event: claims.filter(row => reviewedIds.has(row.event_id)).length,
      findings: review.findings.length
    },
    failure_evidence: failureEvidence(transport, result, review, descriptor),
    semantic_acceptance: 'NOT_ESTABLISHED',
    fact_acceptance: false,
    lawyer_time: { status: 'NOT_MEASURED', minutes: null }
  };
}

function sumReported(rows, select) {
  const values = rows.map(select);
  return values.every(row => row.status === 'REPORTED')
    ? { status: 'REPORTED', value: values.reduce((sum, row) => sum + row.value, 0) }
    : { status: 'UNKNOWN_UNREPORTED', value: null };
}

function consolidateInphiMeasurements({ root, manifest, manifest_file, manifest_bytes } = {}) {
  const bound=bindManifest({root,manifest,manifest_file,manifest_bytes});manifest=bound.manifest;
  if (manifest.batches.some(row => REQUIRED.some(name => !HASH.test(row.files?.[name] || '')))) fail('PIN_MISSING');
  const preparation=readDescriptor(root,manifest.preparation),receipt=readDescriptor(root,manifest.receipt);
  if(receipt.value.files?.['preparation.json']!==manifest.preparation.sha256)fail('BINDING_INVALID');
  const meetingKindPin=readDescriptor(root,manifest.meeting_kind_review);
  const meetingKindReview=validateMeetingKindReviewPin(meetingKindPin,preparation.value);
  const batches = manifest.batches.map(row => {
    const prepared=receipt.value.files?.[`requests/${row.index}.json`];if(!HASH.test(prepared||''))fail('BINDING_INVALID');
    return measureBatch(root,row,prepared);
  });
  const reportedCosts = batches.filter(row => row.cost.status === 'REPORTED');
  const totals = {
    batches: batches.length,
    calls: batches.reduce((sum, row) => sum + row.calls, 0),
    attempts: { status: 'REPORTED', value: batches.reduce((sum, row) => sum + row.attempts.value, 0) },
    retry_configuration: batches.every(row => row.retry_configuration.status === 'REPORTED')
      ? { status: 'REPORTED', request: batches.reduce((sum, row) => sum + row.retry_configuration.request, 0),
        stream: batches.reduce((sum, row) => sum + row.retry_configuration.stream, 0),
        total: batches.reduce((sum, row) => sum + row.retry_configuration.total, 0) }
      : { status: 'UNKNOWN_UNREPORTED', request: null, stream: null, total: null },
    retries: batches.every(row => row.retries.status === 'REPORTED')
      ? { status: 'REPORTED', request: batches.reduce((sum, row) => sum + row.retries.request, 0),
        stream: batches.reduce((sum, row) => sum + row.retries.stream, 0),
        total: batches.reduce((sum, row) => sum + row.retries.total, 0), basis: 'ZERO_CONFIGURED_ALLOWANCE' }
      : { status: 'UNKNOWN_UNREPORTED', request: null, stream: null, total: null, basis: null },
    elapsed_ms: sumReported(batches, row => row.elapsed_ms),
    transport_elapsed_ms: sumReported(batches, row => row.transport_elapsed_ms),
    tokens: Object.fromEntries(TOKEN_FIELDS.map(field => [field,
      sumReported(batches, row => row.tokens[field])])),
    cost: reportedCosts.length === batches.length
      ? { status: 'REPORTED', usd: reportedCosts.reduce((sum, row) => sum + row.cost.usd, 0), reported_batches: batches.length }
      : { status: 'UNKNOWN_UNREPORTED', usd: null, reported_batches: reportedCosts.length },
    content_counts: {
      claims: batches.reduce((sum, row) => sum + row.content_counts.claims, 0),
      limitations: batches.reduce((sum, row) => sum + row.content_counts.limitations, 0),
      references: batches.reduce((sum, row) => sum + row.content_counts.references, 0)
    },
    source_review_counts: {
      events: batches.reduce((sum, row) => sum + row.source_review_counts.events, 0),
      claims_with_reviewed_event: batches.reduce((sum, row) => sum + row.source_review_counts.claims_with_reviewed_event, 0),
      findings: batches.reduce((sum, row) => sum + row.source_review_counts.findings, 0)
    },
    failure_evidence_count: batches.reduce((sum, row) => sum + row.failure_evidence.length, 0),
    semantic_acceptance: 'NOT_ESTABLISHED',
    fact_acceptance: false,
    lawyer_time: { status: 'NOT_MEASURED', minutes: null }
  };
  const input_pins={manifest_sha256:bound.sha256,preparation:{...manifest.preparation},receipt:{...manifest.receipt},
    meeting_kind_review:{...manifest.meeting_kind_review,review_id:meetingKindReview.review_id,
      classification_count:meetingKindReview.classification_count},
    batches:manifest.batches.map(row=>({index:row.index,directory:row.directory,
      files:Object.fromEntries(REQUIRED.map(name=>[name,row.files[name]]))}))};
  const meetingKindAfter=readDescriptor(root,manifest.meeting_kind_review);
  if(!meetingKindAfter.bytes.equals(meetingKindPin.bytes))fail('MEETING_KIND_REVIEW_CHANGED_DURING_MEASUREMENT');
  const preservation={meeting_kind_review:{state:'PINNED_BYTES_UNCHANGED',sha256:manifest.meeting_kind_review.sha256}};
  const body = { schema: SCHEMA, input_pins, batches, totals, provider_calls_during_measurement: 0,
    writes: 0, assembly: false, registration: false, preservation };
  return Object.freeze({ ...body, measurement_id: `inphi-final-assembly-measurement:${sha(Buffer.from(JSON.stringify(body)))}` });
}

function exists(pathname) {
  try { fs.lstatSync(pathname); return true; }
  catch (error) { if (error?.code === 'ENOENT') return false; throw error; }
}

function saveInphiFinalAssemblyMeasurement({ root, manifest_file = MANIFEST_RELATIVE,
  output_directory = OUTPUT_RELATIVE } = {}) {
  if (manifest_file !== MANIFEST_RELATIVE || output_directory !== OUTPUT_RELATIVE) fail('FIXED_PATH_REQUIRED');
  if (typeof root !== 'string' || !path.isAbsolute(root)) fail('ROOT_INVALID');
  const repositoryRoot = path.resolve(root);
  if (!fs.statSync(repositoryRoot).isDirectory() || fs.realpathSync(repositoryRoot) !== repositoryRoot) fail('ROOT_INVALID');
  const extractRuns = path.join(repositoryRoot, '.extract-runs');
  const extractStat = fs.lstatSync(extractRuns);
  if (!extractStat.isDirectory() || extractStat.isSymbolicLink() || fs.realpathSync(extractRuns) !== extractRuns)
    fail('OUTPUT_PARENT_INVALID');
  const outputDirectory = path.join(repositoryRoot, OUTPUT_RELATIVE);
  if (exists(outputDirectory)) fail('OUTPUT_EXISTS');
  const lock = `${outputDirectory}.publish.lock`;
  let lockFile = null, lockIdentity = null, stage = null, published = false, committed = false;
  try {
    lockFile = fs.openSync(lock, 'wx', 0o600);
    const lockStat = fs.fstatSync(lockFile);
    lockIdentity = { dev: lockStat.dev, ino: lockStat.ino };
    if (exists(outputDirectory)) fail('OUTPUT_EXISTS');
    const measurement = consolidateInphiMeasurements({ root: repositoryRoot, manifest_file: MANIFEST_RELATIVE });
    stage = fs.mkdtempSync(path.join(extractRuns, `.${path.basename(outputDirectory)}.tmp-`));
    const bytes = Buffer.from(`${JSON.stringify(measurement)}\n`);
    const stagedFile = path.join(stage, OUTPUT_FILE);
    fs.writeFileSync(stagedFile, bytes, { flag: 'wx', mode: 0o600 });
    const stagedStat = fs.lstatSync(stagedFile);
    if (!stagedStat.isFile() || stagedStat.isSymbolicLink() || !isDeepStrictEqual(JSON.parse(fs.readFileSync(stagedFile)), measurement))
      fail('STAGED_OUTPUT_INVALID');
    const rechecked = consolidateInphiMeasurements({ root: repositoryRoot, manifest_file: MANIFEST_RELATIVE });
    if (!isDeepStrictEqual(rechecked, measurement) || exists(outputDirectory)) fail('INPUT_CHANGED_DURING_SAVE');
    fs.renameSync(stage, outputDirectory);
    stage = null;published = true;
    const savedFile = path.join(outputDirectory, OUTPUT_FILE), savedStat = fs.lstatSync(savedFile);
    if (!savedStat.isFile() || savedStat.isSymbolicLink() || fs.realpathSync(savedFile) !== savedFile
      || !fs.readFileSync(savedFile).equals(bytes)) fail('PUBLISHED_OUTPUT_INVALID');
    committed = true;
    return Object.freeze({ directory: OUTPUT_RELATIVE, file: `${OUTPUT_RELATIVE}/${OUTPUT_FILE}`,
      sha256: sha(bytes), measurement_id: measurement.measurement_id, provider_calls: 0 });
  } finally {
    if (stage && exists(stage)) fs.rmSync(stage, { recursive: true, force: true });
    if (published && !committed && exists(outputDirectory)) fs.rmSync(outputDirectory, { recursive: true, force: true });
    if (lockFile !== null) {
      fs.closeSync(lockFile);
      if (exists(lock)) {
        const current = fs.lstatSync(lock);
        if (lockIdentity && !current.isSymbolicLink()
          && current.dev === lockIdentity.dev && current.ino === lockIdentity.ino)
          fs.unlinkSync(lock);
      }
    }
  }
}

if (require.main === module) {
  try {
    if (process.argv.length !== 2) fail('ARGUMENTS_NOT_ALLOWED');
    const root = fs.realpathSync(path.resolve(__dirname, '../..'));
    process.stdout.write(`${JSON.stringify(saveInphiFinalAssemblyMeasurement({ root }))}\n`);
  } catch (error) {
    process.stderr.write(`${error.stack || error}\n`);
    process.exitCode = 1;
  }
}

module.exports = { SCHEMA, REQUIRED, TOKEN_FIELDS, MANIFEST_RELATIVE, OUTPUT_RELATIVE, OUTPUT_FILE,
  consolidateInphiMeasurements, saveInphiFinalAssemblyMeasurement };
