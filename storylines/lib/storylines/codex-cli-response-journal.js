const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const JOURNAL_SCHEMA = 'storylines-codex-cli-response-journal/1.0.0';
const RETRY_JOURNAL_SCHEMA = 'storylines-codex-cli-response-journal/1.1.0';

function stable(value) {
  if (Array.isArray(value)) return value.map(stable);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.keys(value).sort().map((key) => [key, stable(value[key])]));
  }
  return value;
}

function digest(value) {
  return crypto.createHash('sha256').update(typeof value === 'string' ? value : JSON.stringify(stable(value))).digest('hex');
}

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function seal(record) {
  const { record_sha256, ...body } = record;
  return { ...body, record_sha256: digest(body) };
}

function createFileCodexCliResponseJournal({ directory, maxResponseBytes = 1024 * 1024,
  maxJournalRecordBytes = null, retryFailedAttemptId = null } = {}) {
  if (typeof directory !== 'string' || !path.isAbsolute(directory)) {
    throw new TypeError('CODEX_CLI_JOURNAL_DIRECTORY_REQUIRED');
  }
  if (retryFailedAttemptId != null && (typeof retryFailedAttemptId !== 'string'
    || !/^codex-cli-attempt:[a-f0-9]{64}$/.test(retryFailedAttemptId)
    || !fs.existsSync(directory))) throw new Error('CODEX_CLI_JOURNAL_ATTEMPT_UNKNOWN');
  if (!Number.isSafeInteger(maxResponseBytes) || maxResponseBytes <= 0) {
    throw new TypeError('CODEX_CLI_JOURNAL_RESPONSE_LIMIT_INVALID');
  }
  maxJournalRecordBytes ??= (2 * maxResponseBytes) + (256 * 1024);
  if (!Number.isSafeInteger(maxJournalRecordBytes) || maxJournalRecordBytes <= maxResponseBytes) {
    throw new TypeError('CODEX_CLI_JOURNAL_RECORD_LIMIT_INVALID');
  }
  let resolvedDirectory = path.resolve(directory);
  if (fs.existsSync(resolvedDirectory)) {
    if (fs.lstatSync(resolvedDirectory).isSymbolicLink()) throw new Error('CODEX_CLI_JOURNAL_DIRECTORY_UNSAFE');
    resolvedDirectory = fs.realpathSync(resolvedDirectory);
  } else {
    const requestedParent = path.dirname(resolvedDirectory);
    if (fs.lstatSync(requestedParent).isSymbolicLink()) throw new Error('CODEX_CLI_JOURNAL_DIRECTORY_UNSAFE');
    resolvedDirectory = path.join(fs.realpathSync(requestedParent), path.basename(resolvedDirectory));
  }
  if ([path.parse(resolvedDirectory).root, os.homedir(), process.cwd()].includes(resolvedDirectory)) {
    throw new Error('CODEX_CLI_JOURNAL_DIRECTORY_SCOPE_REFUSED');
  }
  if (fs.existsSync(resolvedDirectory)) {
    const metadata = fs.lstatSync(resolvedDirectory);
    if (metadata.isSymbolicLink() || !metadata.isDirectory() || (metadata.mode & 0o077) !== 0) {
      throw new Error('CODEX_CLI_JOURNAL_DIRECTORY_UNSAFE');
    }
  } else {
    const parent = fs.lstatSync(path.dirname(resolvedDirectory));
    if (parent.isSymbolicLink() || !parent.isDirectory()) throw new Error('CODEX_CLI_JOURNAL_DIRECTORY_UNSAFE');
    fs.mkdirSync(resolvedDirectory, { recursive: false, mode: 0o700 });
  }
  directory = resolvedDirectory;

  function syncDirectory() {
    const descriptor = fs.openSync(directory, 'r');
    try {
      fs.fsyncSync(descriptor);
    } finally {
      fs.closeSync(descriptor);
    }
  }

  function writeTemporary(file, record) {
    const contents = `${JSON.stringify(seal(record))}\n`;
    if (Buffer.byteLength(contents, 'utf8') > maxJournalRecordBytes) {
      throw new Error('CODEX_CLI_JOURNAL_RECORD_LIMIT_EXCEEDED');
    }
    const temporary = `${file}.${process.pid}.${crypto.randomUUID()}.tmp`;
    const descriptor = fs.openSync(temporary, 'wx', 0o600);
    try {
      fs.writeFileSync(descriptor, contents, 'utf8');
      fs.fsyncSync(descriptor);
    } catch (error) {
      try { fs.closeSync(descriptor); } catch {}
      try { fs.unlinkSync(temporary); } catch {}
      throw error;
    }
    fs.closeSync(descriptor);
    return temporary;
  }

  function fileFor(attemptId) {
    if (typeof attemptId !== 'string' || !/^codex-cli-attempt:[a-f0-9]{64}$/.test(attemptId)) {
      throw new Error('CODEX_CLI_JOURNAL_ATTEMPT_UNKNOWN');
    }
    return path.join(directory, `${attemptId.slice(attemptId.indexOf(':') + 1)}.json`);
  }

  function read(attemptId, depth = 0) {
    if (depth > 16) throw new Error('CODEX_CLI_JOURNAL_RETRY_DEPTH_EXCEEDED');
    const file = fileFor(attemptId);
    if (!fs.existsSync(file)) throw new Error('CODEX_CLI_JOURNAL_ATTEMPT_UNKNOWN');
    const metadata = fs.lstatSync(file);
    if (metadata.isSymbolicLink() || !metadata.isFile() || (metadata.mode & 0o077) !== 0
      || metadata.size > maxJournalRecordBytes) throw new Error('CODEX_CLI_JOURNAL_RECORD_UNSAFE');
    let record;
    try {
      record = JSON.parse(fs.readFileSync(file, 'utf8'));
    } catch {
      throw new Error('CODEX_CLI_JOURNAL_RECORD_INVALID');
    }
    if (!record || typeof record !== 'object' || Array.isArray(record)
      || !record.provider_invocation || typeof record.provider_invocation !== 'object'
      || Array.isArray(record.provider_invocation)) throw new Error('CODEX_CLI_JOURNAL_RECORD_INVALID');
    const { record_sha256: recordedDigest, ...body } = record;
    const retry = record.schema === RETRY_JOURNAL_SCHEMA;
    if ((!retry && Object.hasOwn(record, 'retry_of_attempt_id'))
      || (retry && (typeof record.retry_of_attempt_id !== 'string'
        || !/^codex-cli-attempt:[a-f0-9]{64}$/.test(record.retry_of_attempt_id)))) {
      throw new Error('CODEX_CLI_JOURNAL_RETRY_IDENTITY_INVALID');
    }
    const recomputedAttemptId = `codex-cli-attempt:${digest({ request_digest: record.request_digest,
      provider_invocation: record.provider_invocation,
      ...(retry ? { retry_of_attempt_id: record.retry_of_attempt_id } : {}) })}`;
    if (![JOURNAL_SCHEMA, RETRY_JOURNAL_SCHEMA].includes(record.schema) || recordedDigest !== digest(body)
      || record.attempt_id !== attemptId || recomputedAttemptId !== attemptId
      || record.provider_invocation_digest !== digest(record.provider_invocation)) {
      throw new Error('CODEX_CLI_JOURNAL_RECORD_TAMPERED');
    }
    if (!['PENDING', 'RECEIVED', 'TRANSPORT_FAILED'].includes(record.state)
      || !Array.isArray(record.validations)) throw new Error('CODEX_CLI_JOURNAL_RECORD_INVALID');
    if (record.validations.some((row) => !row || typeof row.parser_version !== 'string'
      || !/^[a-z0-9._/-]+$/i.test(row.parser_version)
      || !['ACCEPTED', 'REFUSED'].includes(row.state)
      || typeof row.result_code !== 'string' || !/^[A-Z0-9_:]+$/.test(row.result_code))) {
      throw new Error('CODEX_CLI_JOURNAL_RECORD_INVALID');
    }
    if (record.state === 'RECEIVED' && (!record.response || typeof record.response !== 'object'
      || typeof record.response.stdout !== 'string'
      || (record.response.final_response != null && typeof record.response.final_response !== 'string')
      || record.response.stdout_sha256 !== digest(record.response.stdout)
      || record.response.final_response_sha256 !== (record.response.final_response == null
        ? null : digest(record.response.final_response))
      || Buffer.byteLength(record.response.stdout, 'utf8') > maxResponseBytes
      || (record.response.final_response != null
        && Buffer.byteLength(record.response.final_response, 'utf8') > maxResponseBytes))) {
      throw new Error('CODEX_CLI_JOURNAL_RESPONSE_TAMPERED');
    }
    if (record.state === 'RECEIVED' && (!['PRESENT', 'MISSING', 'INVALID_TYPE', 'LIMIT_EXCEEDED', 'IO_FAILURE']
      .includes(record.response.final_response_state)
      || (record.response.final_response_state === 'PRESENT') !== (record.response.final_response != null)
      || (!Number.isSafeInteger(record.response.exit_code) && record.response.exit_code !== null)
      || (Number.isSafeInteger(record.response.exit_code) && record.response.exit_code < 0)
      || (record.response.exit_signal != null && !/^SIG[A-Z0-9]+$/.test(record.response.exit_signal))
      || (record.response.exit_classification != null
        && !/^CODEX_CLI_[A-Z0-9_:]+$/.test(record.response.exit_classification))
      || (record.response.exit_code === 0) !== (record.response.exit_classification === null))) {
      throw new Error('CODEX_CLI_JOURNAL_RESPONSE_TAMPERED');
    }
    if (record.state !== 'RECEIVED' && record.response !== null) {
      throw new Error('CODEX_CLI_JOURNAL_RECORD_INVALID');
    }
    if (record.state !== 'TRANSPORT_FAILED' && record.transport_failure !== null) {
      throw new Error('CODEX_CLI_JOURNAL_RECORD_INVALID');
    }
    if (record.state === 'TRANSPORT_FAILED'
      && (!record.transport_failure || typeof record.transport_failure.failure_code !== 'string'
        || !/^CODEX_CLI_[A-Z0-9_:]+$/.test(record.transport_failure.failure_code)
        || (record.transport_failure.stdout != null
          && (typeof record.transport_failure.stdout !== 'string'
            || record.transport_failure.stdout.length === 0
            || Buffer.byteLength(record.transport_failure.stdout, 'utf8') > maxResponseBytes
            || record.transport_failure.stdout_sha256 !== digest(record.transport_failure.stdout)))
        || (record.transport_failure.stdout == null && record.transport_failure.stdout_sha256 != null)
        || !['PRESENT', 'MISSING', 'INVALID_TYPE', 'LIMIT_EXCEEDED', 'IO_FAILURE']
          .includes(record.transport_failure.final_response_state)
        || (record.transport_failure.final_response_state === 'PRESENT')
          !== (record.transport_failure.final_response != null)
        || (record.transport_failure.final_response != null
          && (typeof record.transport_failure.final_response !== 'string'
            || Buffer.byteLength(record.transport_failure.final_response, 'utf8') > maxResponseBytes
            || record.transport_failure.final_response_sha256
              !== digest(record.transport_failure.final_response)))
        || (record.transport_failure.final_response == null
          && record.transport_failure.final_response_sha256 != null)
        || (record.transport_failure.exit_signal != null
          && !/^SIG[A-Z0-9]+$/.test(record.transport_failure.exit_signal)))) {
      throw new Error('CODEX_CLI_JOURNAL_RECORD_INVALID');
    }
    if (retry) {
      const parent = read(record.retry_of_attempt_id, depth + 1);
      if (parent.state !== 'TRANSPORT_FAILED' || parent.request_digest !== record.request_digest
        || digest(parent.provider_invocation) !== digest(record.provider_invocation)) {
        throw new Error('CODEX_CLI_JOURNAL_RETRY_PARENT_INVALID');
      }
    }
    return record;
  }

  function create(record) {
    const file = fileFor(record.attempt_id);
    const temporary = writeTemporary(file, record);
    try {
      fs.linkSync(temporary, file);
      syncDirectory();
    } finally {
      try { fs.unlinkSync(temporary); } catch {}
      syncDirectory();
    }
  }

  function update(record) {
    const file = fileFor(record.attempt_id);
    const temporary = writeTemporary(file, record);
    try {
      fs.renameSync(temporary, file);
      syncDirectory();
    } catch (error) {
      try { fs.unlinkSync(temporary); } catch {}
      throw error;
    }
  }

  function prepareAttempt({ request_digest: requestDigest, provider_invocation: providerInvocation }) {
    if (typeof requestDigest !== 'string' || !/^[a-f0-9]{64}$/.test(requestDigest)
      || !providerInvocation || typeof providerInvocation !== 'object' || Array.isArray(providerInvocation)) {
      throw new TypeError('CODEX_CLI_JOURNAL_IDENTITY_INVALID');
    }
    const invocation = clone(providerInvocation);
    const parent = retryFailedAttemptId == null ? null : read(retryFailedAttemptId, 1);
    const retry = parent && parent.request_digest === requestDigest;
    if (retry && digest(parent.provider_invocation) !== digest(invocation)) {
      throw new Error('CODEX_CLI_JOURNAL_INVOCATION_MISMATCH');
    }
    if (retry && parent.state !== 'TRANSPORT_FAILED') {
      throw new Error('CODEX_CLI_JOURNAL_RETRY_FAILED_ATTEMPT_REQUIRED');
    }
    const retryFields = retry ? { retry_of_attempt_id: parent.attempt_id } : {};
    const attemptId = `codex-cli-attempt:${digest({ request_digest: requestDigest,
      provider_invocation: invocation, ...retryFields })}`;
    const file = fileFor(attemptId);
    if (!fs.existsSync(file)) {
      try {
        create({ schema: retry ? RETRY_JOURNAL_SCHEMA : JOURNAL_SCHEMA, ...retryFields,
          attempt_id: attemptId, request_digest: requestDigest,
          provider_invocation: invocation, provider_invocation_digest: digest(invocation), state: 'PENDING',
          response: null, transport_failure: null, validations: [] });
        return { action: 'EXECUTE', attempt_id: attemptId };
      } catch (error) {
        if (error.code !== 'EEXIST') throw error;
      }
    }
    const existing = read(attemptId);
    if (existing.request_digest !== requestDigest
      || JSON.stringify(stable(existing.provider_invocation)) !== JSON.stringify(stable(invocation))) {
      throw new Error('CODEX_CLI_JOURNAL_INVOCATION_MISMATCH');
    }
    if (existing.state === 'PENDING') throw new Error('CODEX_CLI_JOURNAL_ATTEMPT_PENDING');
    if (existing.state === 'TRANSPORT_FAILED') {
      throw new Error('CODEX_CLI_JOURNAL_TRANSPORT_FAILURE_RETRY_REFUSED');
    }
    if (existing.state !== 'RECEIVED') throw new Error('CODEX_CLI_JOURNAL_STATE_INVALID');
    return { action: 'REUSE_RECEIVED', attempt_id: attemptId, attempt: clone(existing),
      response: clone(existing.response) };
  }

  function readReceivedAttempt({ attempt_id: attemptId, request_digest: requestDigest,
    provider_invocation: providerInvocation }) {
    if (typeof requestDigest !== 'string' || !/^[a-f0-9]{64}$/.test(requestDigest)
      || !providerInvocation || typeof providerInvocation !== 'object' || Array.isArray(providerInvocation)) {
      throw new TypeError('CODEX_CLI_JOURNAL_IDENTITY_INVALID');
    }
    const record = read(attemptId);
    if (record.request_digest !== requestDigest
      || JSON.stringify(stable(record.provider_invocation))
        !== JSON.stringify(stable(providerInvocation))) {
      throw new Error('CODEX_CLI_JOURNAL_INVOCATION_MISMATCH');
    }
    if (record.state !== 'RECEIVED') throw new Error('CODEX_CLI_JOURNAL_RECEIVED_REQUIRED');
    return { attempt_id: record.attempt_id, request_digest: record.request_digest,
      provider_invocation: clone(record.provider_invocation),
      provider_invocation_digest: record.provider_invocation_digest,
      response: clone(record.response), validations: clone(record.validations) };
  }

  function inspectExplicitRetry({ request_digest: requestDigest,
    provider_invocation: providerInvocation }) {
    if (retryFailedAttemptId == null) throw new Error('CODEX_CLI_JOURNAL_RETRY_ATTEMPT_REQUIRED');
    if (typeof requestDigest !== 'string' || !/^[a-f0-9]{64}$/.test(requestDigest)
      || !providerInvocation || typeof providerInvocation !== 'object' || Array.isArray(providerInvocation)) {
      throw new TypeError('CODEX_CLI_JOURNAL_IDENTITY_INVALID');
    }
    const parent = read(retryFailedAttemptId, 1);
    if (parent.request_digest !== requestDigest
      || JSON.stringify(stable(parent.provider_invocation))
        !== JSON.stringify(stable(providerInvocation))) {
      throw new Error('CODEX_CLI_JOURNAL_INVOCATION_MISMATCH');
    }
    const retryAttemptId = `codex-cli-attempt:${digest({ request_digest: requestDigest,
      provider_invocation: providerInvocation, retry_of_attempt_id: parent.attempt_id })}`;
    const retryFile = fileFor(retryAttemptId);
    return { parent: clone(parent), retry_attempt_id: retryAttemptId,
      retry_attempt: fs.existsSync(retryFile) ? clone(read(retryAttemptId)) : null };
  }

  function recordReceived({ attempt_id: attemptId, stdout, final_response: finalResponse = null,
    final_response_state: finalResponseState = finalResponse == null ? 'MISSING' : 'PRESENT',
    exit_code: exitCode, exit_signal: exitSignal, exit_classification: exitClassification }) {
    const record = read(attemptId);
    if (record.state !== 'PENDING') throw new Error('CODEX_CLI_JOURNAL_STATE_CONFLICT');
    if (typeof stdout !== 'string' || (finalResponse != null && typeof finalResponse !== 'string')
      || Buffer.byteLength(stdout, 'utf8') > maxResponseBytes
      || (finalResponse != null && Buffer.byteLength(finalResponse, 'utf8') > maxResponseBytes)) {
      throw new Error('CODEX_CLI_JOURNAL_RESPONSE_LIMIT_EXCEEDED');
    }
    if ((!Number.isSafeInteger(exitCode) && exitCode !== null) || (Number.isSafeInteger(exitCode) && exitCode < 0)
      || !['PRESENT', 'MISSING', 'INVALID_TYPE', 'LIMIT_EXCEEDED', 'IO_FAILURE'].includes(finalResponseState)
      || (finalResponseState === 'PRESENT') !== (finalResponse != null)
      || (exitSignal != null && !/^SIG[A-Z0-9]+$/.test(exitSignal))
      || (exitClassification != null && !/^CODEX_CLI_[A-Z0-9_:]+$/.test(exitClassification))
      || (exitCode === 0) !== (exitClassification == null)) {
      throw new Error('CODEX_CLI_JOURNAL_RESPONSE_INVALID');
    }
    const response = { stdout, stdout_sha256: digest(stdout), final_response: finalResponse,
      final_response_sha256: finalResponse == null ? null : digest(finalResponse),
      final_response_state: finalResponseState,
      exit_code: exitCode, exit_signal: exitSignal || null, exit_classification: exitClassification || null };
    update({ ...record, state: 'RECEIVED', response, transport_failure: null });
    return clone(response);
  }

  function recordTransportFailure({ attempt_id: attemptId, failure_code: failureCode, stdout = null,
    final_response: finalResponse = null,
    final_response_state: finalResponseState = finalResponse == null ? 'MISSING' : 'PRESENT',
    exit_signal: exitSignal = null }) {
    const record = read(attemptId);
    if (record.state !== 'PENDING') throw new Error('CODEX_CLI_JOURNAL_STATE_CONFLICT');
    if (typeof failureCode !== 'string' || !/^CODEX_CLI_[A-Z0-9_:]+$/.test(failureCode)
      || (stdout != null && (typeof stdout !== 'string' || stdout.length === 0
        || Buffer.byteLength(stdout, 'utf8') > maxResponseBytes))
      || !['PRESENT', 'MISSING', 'INVALID_TYPE', 'LIMIT_EXCEEDED', 'IO_FAILURE'].includes(finalResponseState)
      || (finalResponseState === 'PRESENT') !== (finalResponse != null)
      || (finalResponse != null && (typeof finalResponse !== 'string'
        || Buffer.byteLength(finalResponse, 'utf8') > maxResponseBytes))
      || (exitSignal != null && !/^SIG[A-Z0-9]+$/.test(exitSignal))) {
      throw new Error('CODEX_CLI_JOURNAL_TRANSPORT_FAILURE_INVALID');
    }
    update({ ...record, state: 'TRANSPORT_FAILED', transport_failure: {
      failure_code: failureCode,
      ...(stdout == null ? {} : { stdout, stdout_sha256: digest(stdout) }),
      final_response: finalResponse,
      final_response_sha256: finalResponse == null ? null : digest(finalResponse),
      final_response_state: finalResponseState,
      exit_signal: exitSignal
    } });
  }

  function recordValidation({ attempt_id: attemptId, parser_version: parserVersion, state,
    result_code: resultCode }) {
    const record = read(attemptId);
    if (record.state !== 'RECEIVED') throw new Error('CODEX_CLI_JOURNAL_STATE_CONFLICT');
    if (typeof parserVersion !== 'string' || !/^[a-z0-9._/-]+$/i.test(parserVersion)
      || !['ACCEPTED', 'REFUSED'].includes(state)
      || typeof resultCode !== 'string' || !/^[A-Z0-9_:]+$/.test(resultCode)) {
      throw new Error('CODEX_CLI_JOURNAL_VALIDATION_INVALID');
    }
    const validation = { parser_version: parserVersion, state, result_code: resultCode };
    const prior = record.validations.find((row) => row.parser_version === parserVersion);
    if (prior && JSON.stringify(prior) !== JSON.stringify(validation)) {
      throw new Error('CODEX_CLI_JOURNAL_VALIDATION_CONFLICT');
    }
    if (!prior) update({ ...record, validations: [...record.validations, validation] });
  }

  if (retryFailedAttemptId != null && read(retryFailedAttemptId, 1).state !== 'TRANSPORT_FAILED') {
    throw new Error('CODEX_CLI_JOURNAL_RETRY_FAILED_ATTEMPT_REQUIRED');
  }

  return { directory, prepareAttempt, readReceivedAttempt, inspectExplicitRetry,
    recordReceived, recordTransportFailure, recordValidation };
}

module.exports = { JOURNAL_SCHEMA, RETRY_JOURNAL_SCHEMA, createFileCodexCliResponseJournal };
