'use strict';
const fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto');
const assert = require('node:assert/strict');
const ROOT = path.resolve(__dirname, '../..');
const SCHEMA = 'package-bound-grouping-format-conversion/1';
const PARSER = 'storylines-codex-cli-jsonl/1.2.0';
const sha = value => crypto.createHash('sha256').update(value).digest('hex');
const hash = file => sha(fs.readFileSync(file));
const read = file => JSON.parse(fs.readFileSync(file));
const clone = value => JSON.parse(JSON.stringify(value));
function pin(file, expected) {
  assert(path.isAbsolute(file) && fs.realpathSync(file) === file && fs.lstatSync(file).isFile());
  assert.match(expected, /^[a-f0-9]{64}$/);
  assert.equal(hash(file), expected, 'CONVERSION_PIN_CHANGED');
  return read(file);
}
function directory(value, fresh = false) {
  assert(typeof value === 'string' && path.isAbsolute(value) && path.resolve(value) === value
    && value.startsWith(path.join(ROOT, '.extract-runs') + path.sep), 'CONVERSION_LOCAL_PATH_REQUIRED');
  const existing = fresh ? path.dirname(value) : value;
  assert.equal(fs.realpathSync(existing), existing);
  if (fresh) assert(!fs.existsSync(value), 'CONVERSION_OUTPUT_EXISTS');
}
function save(file, value) {
  const fd = fs.openSync(file, fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_EXCL | fs.constants.O_NOFOLLOW, 0o600);
  try { fs.writeFileSync(fd, JSON.stringify(value) + '\n'); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
  const parent = fs.openSync(path.dirname(file), fs.constants.O_RDONLY);
  try { fs.fsyncSync(parent); } finally { fs.closeSync(parent); }
}
function assertSingleDuplicateRemoval(decoded, converted) {
  assert.equal(converted.receipt.changes.length, 1, 'CONVERSION_NOT_SINGLE');
  const change = converted.receipt.changes[0];
  assert.equal(change.operation, 'REMOVE_DUPLICATE_EDGE_CITATION');
  const location = /^decisions\[(\d+)\]\.evidence\[(\d+)\]$/.exec(change.path);
  const edge = /^context_edges\[(\d+)\]\.evidence$/.exec(change.retained_at);
  assert(location && edge, 'CONVERSION_LOCATION_INVALID');
  const expected = clone(decoded), decision = expected.decisions[Number(location[1])];
  const original = decision.evidence[Number(location[2])];
  assert.deepEqual(original, change.original, 'CONVERSION_QUOTE_CHANGED');
  const retained = expected.context_edges[Number(edge[1])];
  assert(retained.evidence.some(value => require('node:util').isDeepStrictEqual(value, original)),
    'CONVERSION_QUOTE_NOT_RETAINED');
  assert((decision.disposition === 'SEPARATE' && decision.owner_record_id === null
    && retained.event_anchor_record_id === decision.record_id && retained.context_record_id === original.record_id)
    || (decision.disposition === 'CONTEXT' && retained.context_record_id === decision.record_id
      && retained.event_anchor_record_id === original.record_id), 'CONVERSION_EDGE_CHANGED');
  decision.evidence.splice(Number(location[2]), 1);
  assert.deepEqual(converted.output, expected, 'CONVERSION_NON_FORMAT_CHANGE');
  assert.equal(converted.validation.structural_state, 'PASS');
  assert.equal(converted.receipt.source_semantics, 'NOT_CHECKED');
  assert.equal(converted.receipt.selected_fact_mutations, 0);
  assert.equal(converted.receipt.human_review, 'NOT_REVIEWED');
  assert.equal(converted.receipt.fact_acceptance, false);
}
function codePins() {
  return Object.fromEntries([__filename, require.resolve('./run-package-bound-lawyer-reading.cjs'),
    require.resolve('./run-package-bound-lawyer-reading-v2.cjs'),
    require.resolve('./prepare-local-ordinary-package-grouping.cjs'),
    require.resolve('./local-observation-reading-runtime.cjs')].map(file => [file, hash(file)]));
}
function parentInfo(parent) {
  assert.deepEqual(Object.keys(parent || {}).sort(), ['directory', 'frozenSha256']);
  directory(parent.directory);
  const frozen = pin(path.join(parent.directory, 'frozen.json'), parent.frozenSha256);
  assert(['package-bound-lawyer-reading-call/1', 'package-bound-lawyer-reading-call/2'].includes(frozen.schema));
  assert.equal(frozen.stage, 'grouping');
  const grouping = pin(path.join(frozen.grouping.directory, 'receipt.json'), frozen.grouping.receiptSha256);
  return { frozen, downstream: grouping.downstreamRuntime || null };
}
function assertParentChain(parent, ancestors = [], completed = new Set()) {
  directory(parent.directory);
  assert(!ancestors.includes(parent.directory), 'CONVERSION_PARENT_CYCLE');
  assert(ancestors.length < 64, 'CONVERSION_PARENT_DEPTH');
  const key = parent.directory + ':' + parent.frozenSha256;
  if (completed.has(key)) return;
  const frozen = pin(path.join(parent.directory, 'frozen.json'), parent.frozenSha256);
  assert(['package-bound-lawyer-reading-call/1', 'package-bound-lawyer-reading-call/2'].includes(frozen.schema));
  assert(Array.isArray(frozen.reviewedPackets));
  for (const descriptor of frozen.reviewedPackets) {
    let prior;
    if (['CONVERTED_V1', 'CONVERTED_V2'].includes(descriptor.kind)) {
      const receipt = pin(path.join(descriptor.directory, 'receipt.json'), descriptor.receiptSha256);
      assert.equal(receipt.schema, SCHEMA);
      prior = receipt.parent;
    } else {
      assert(frozen.schema === 'package-bound-lawyer-reading-call/1' || descriptor.kind === 'NATIVE_V2');
      prior = { directory: descriptor.directory, frozenSha256: descriptor.frozenSha256 };
    }
    assertParentChain(prior, [...ancestors, parent.directory], completed);
  }
  completed.add(key);
}
async function inspectParent(parent) {
  const { frozen, downstream } = parentInfo(parent);
  const journalDirectory = path.join(parent.directory, 'journal');
  const journalNames = fs.readdirSync(journalDirectory);
  assert.equal(journalNames.length, 1, 'CONVERSION_MULTIPLE_ATTEMPTS');
  const names = ['frozen.json', ...Object.keys(frozen.files), 'reservation.json', 'transport.json', 'final.txt',
    'parsed.json', 'failure.json', 'journal/' + journalNames[0]];
  const inventory = () => Object.fromEntries(names.map(name => {
    const file = path.join(parent.directory, name);
    assert.equal(fs.realpathSync(file), file);
    assert(fs.lstatSync(file).isFile());
    return [name, hash(file)];
  }));
  const before = inventory();
  const wrapper = frozen.schema === 'package-bound-lawyer-reading-call/1'
    ? './run-package-bound-lawyer-reading.cjs' : './run-package-bound-lawyer-reading-v2.cjs';
  await require(wrapper).reopen(parent);
  const runtimeDirectory = downstream?.directory
    || (await require('./prepare-local-ordinary-package-grouping.cjs').reopenPackageGrouping(frozen.grouping)).runtime;
  const use = relative => require(path.join(runtimeDirectory, relative));
  const d = parent.directory, prepared = read(path.join(d, 'prepared.json'));
  const encoding = { model_request: read(path.join(d, 'model-request.json')),
    reference_binding: read(path.join(d, 'reference-binding.json')) };
  const prompt = fs.readFileSync(path.join(d, 'prompt.txt'), 'utf8');
  const reservation = read(path.join(d, 'reservation.json'));
  assert.equal(reservation.frozen_sha256, parent.frozenSha256);
  assert.equal(reservation.request_id, frozen.request_id);
  assert.equal(reservation.request_digest, sha(prompt));
  assert.equal(reservation.invocation.command, frozen.executable.path);
  assert.deepEqual(reservation.invocation.settings, frozen.settings);
  assert.equal(reservation.invocation.parser_version, PARSER);
  const args = reservation.invocation.args, work = args[args.indexOf('-C') + 1];
  assert(path.isAbsolute(work) && path.basename(work).startsWith('package-lawyer-call-'));
  assert.deepEqual(args, use('scripts/experiments/run-metsera-output-pilot.cjs')
    .buildArgs(work, path.join(work, 'final.json')));
  const journal = use('lib/storylines/codex-cli-response-journal')
    .createFileCodexCliResponseJournal({ directory: journalDirectory });
  const attempt = journal.readReceivedAttempt({ attempt_id: reservation.attempt_id,
    request_digest: sha(prompt), provider_invocation: reservation.invocation });
  assert.deepEqual(attempt.validations, [{ parser_version: PARSER, state: 'REFUSED', result_code: 'OUTPUT_REFUSED' }]);
  assert.equal(attempt.response.exit_code, 0);
  assert.equal(attempt.response.exit_signal, null);
  const transport = read(path.join(d, 'transport.json')), final = fs.readFileSync(path.join(d, 'final.txt'), 'utf8');
  assert.equal(transport.exitCode, 0);
  assert.equal(transport.exitSignal, null);
  assert.equal(attempt.response.exit_signal, transport.exitSignal);
  assert(!transport.stdout.split(/\r?\n/).filter(Boolean).some(line => JSON.parse(line).type === 'error'));
  assert.equal(attempt.response.stdout, transport.stdout);
  assert.equal(attempt.response.final_response, final);
  const parsed = use('lib/storylines/codex-cli-model-provider').parseCodexJsonLinesV1_2(transport.stdout,
    { nativeFinalState: 'PRESENT', nativeFinalResponse: final, nativeFinalRequired: true });
  assert.deepEqual(parsed, read(path.join(d, 'parsed.json')));
  assert(!fs.existsSync(path.join(d, 'result.json')), 'CONVERSION_PARENT_NOT_REFUSED');
  const failure = read(path.join(d, 'failure.json'));
  assert.deepEqual(failure, { error: 'COMBINED_GROUPING_PACKET_EVIDENCE_INVALID', provider_calls: 1, retries: 0 });
  const decoded = use('lib/server/combined-model-reference-codec').decodeCombinedModelReferences(parsed.output,
    { request: prepared.request, ...encoding });
  const packet = use('lib/server/combined-event-grouping-packet');
  assert.throws(() => packet.validateCombinedGroupingPacket(decoded, prepared.request),
    error => error.message === failure.error, 'CONVERSION_FAILURE_NOT_REPRODUCED');
  const conversion = packet.convertRecordedGroupingPacket(parsed.output, { request: prepared.request, ...encoding });
  assertSingleDuplicateRemoval(decoded, conversion);
  assert.deepEqual(fs.readdirSync(journalDirectory), journalNames);
  assert.deepEqual(inventory(), before, 'CONVERSION_PARENT_CHANGED_DURING_READ');
  assert(!fs.existsSync(path.join(d, 'result.json')), 'CONVERSION_PARENT_NOT_REFUSED');
  return { frozen, prepared, conversion, output: conversion.output, validation: conversion.validation,
    parent_files: before };
}
async function deriveLocal({ parent, outputDirectory }) {
  directory(outputDirectory, true);
  assert(!outputDirectory.startsWith(parent.directory + path.sep));
  assert.equal(path.dirname(outputDirectory), path.dirname(parentInfo(parent).frozen.grouping.directory),
    'CONVERSION_NEW_SIBLING_REQUIRED');
  const checked = await inspectParent(parent);
  const receipt = { schema: SCHEMA, parent, parent_files: checked.parent_files, code_files: codePins(),
    conversion: checked.conversion, provider_calls: 0, parent_provider_calls: 1,
    human_review: 'NOT_REVIEWED', fact_acceptance: false, publication: false };
  fs.mkdirSync(outputDirectory, { mode: 0o700 });
  save(path.join(outputDirectory, 'receipt.json'), receipt);
  return { directory: outputDirectory, receiptSha256: hash(path.join(outputDirectory, 'receipt.json')), provider_calls: 0 };
}
async function reopenLocal(input) {
  directory(input.directory);
  const receipt = pin(path.join(input.directory, 'receipt.json'), input.receiptSha256);
  assert.equal(receipt.schema, SCHEMA);
  assert.deepEqual(receipt.code_files, codePins(), 'CONVERSION_CODE_CHANGED');
  const checked = await inspectParent(receipt.parent);
  assert.deepEqual(receipt, { schema: SCHEMA, parent: receipt.parent, parent_files: checked.parent_files,
    code_files: codePins(), conversion: checked.conversion, provider_calls: 0, parent_provider_calls: 1,
    human_review: 'NOT_REVIEWED', fact_acceptance: false, publication: false }, 'CONVERSION_REDERIVATION_CHANGED');
  return { ...checked, parent: receipt.parent, directory: input.directory, provider_calls: 0 };
}
async function dispatch(action, input) {
  assert(input && typeof input === 'object');
  if (action === 'derive') {
    assert.deepEqual(Object.keys(input).sort(), ['outputDirectory', 'parent']);
    directory(input.outputDirectory, true);
  } else {
    assert(Object.keys(input).every(key => ['directory', 'receiptSha256', 'provider_calls'].includes(key)));
  }
  const parent = action === 'derive' ? input.parent
    : pin(path.join(input.directory, 'receipt.json'), input.receiptSha256).parent;
  assertParentChain(parent);
  const { downstream } = parentInfo(parent);
  const runtime = require('./local-observation-reading-runtime.cjs');
  if (downstream) runtime.verifyObservationReadingRuntime(downstream);
  const pins = codePins();
  const result = require('node:child_process').spawnSync(process.execPath,
    ['-e', `(${runtime.checkedCodeBootstrap.toString()})()`, '--', JSON.stringify(pins), __filename, 'child'], {
      input: JSON.stringify({ action, input, downstream, pins }), encoding: 'utf8',
      env: { ...process.env, NODE_OPTIONS: '', NODE_PATH: '' }, maxBuffer: 128 * 1024 * 1024, timeout: 1800000 });
  if (downstream) runtime.verifyObservationReadingRuntime(downstream);
  assert.deepEqual(codePins(), pins);
  assert(!result.error && result.status === 0 && result.signal === null,
    `CONVERSION_CHILD_REFUSED: ${result.error?.message || result.stderr}`);
  return JSON.parse(result.stdout);
}
module.exports = { derive: input => dispatch('derive', input), reopen: input => dispatch('reopen', input),
  assertSingleDuplicateRemoval, assertParentChain };
if (require.main === module) {
  const payload = JSON.parse(fs.readFileSync(0, 'utf8'));
  assert.equal(process.argv[2], 'child');
  assert.deepEqual(codePins(), payload.pins);
  if (payload.downstream) require('./local-observation-reading-runtime.cjs').installObservationRuntimeLoader(payload.downstream);
  const action = payload.action === 'derive' ? deriveLocal : payload.action === 'reopen' ? reopenLocal : null;
  assert(action);
  action(payload.input).then(result => {
    if (payload.downstream) require('./local-observation-reading-runtime.cjs').verifyObservationReadingRuntime(payload.downstream);
    assert.deepEqual(codePins(), payload.pins);
    console.log(JSON.stringify(result));
  }).catch(error => { console.error(error.stack); process.exitCode = 1; });
}
