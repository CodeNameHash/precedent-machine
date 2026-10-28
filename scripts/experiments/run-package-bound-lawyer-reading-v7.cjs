'use strict';
const fs = require('node:fs'), path = require('node:path'), os = require('node:os'), crypto = require('node:crypto');
const assert = require('node:assert/strict');
const adapter = require('./prepare-local-ordinary-package-grouping.cjs');
const ROOT = path.resolve(__dirname, '../..');
const SCHEMA = 'package-bound-lawyer-reading-call/7';
const POLICY = 'DEFER_UNPROCESSED_GROUPING_RECORDS_V1';
const bridge = require('./package-bound-pending-grouping-bridge.cjs');
const conversion=require('./package-bound-grouping-duplicate-conversion.cjs');
const PARSER = 'storylines-codex-cli-jsonl/1.2.0';
const sha = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
const read = file => JSON.parse(fs.readFileSync(file));
const hashFile = file => sha(fs.readFileSync(file));
const pinned = descriptor => {
  assert(descriptor && path.isAbsolute(descriptor.file) && fs.realpathSync(descriptor.file) === descriptor.file);
  assert(fs.lstatSync(descriptor.file).isFile() && /^[a-f0-9]{64}$/.test(descriptor.sha256 || ''));
  assert.equal(hashFile(descriptor.file), descriptor.sha256, 'PIN_CHANGED');
  return read(descriptor.file);
};
function save(file, value, raw = false) {
  const fd = fs.openSync(file, fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_EXCL | fs.constants.O_NOFOLLOW, 0o600);
  try { fs.writeFileSync(fd, raw ? value : JSON.stringify(value) + '\n'); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
  const parent = fs.openSync(path.dirname(file), fs.constants.O_RDONLY);
  try { fs.fsyncSync(parent); } finally { fs.closeSync(parent); }
}
function local(directory, fresh = false) {
  assert(path.isAbsolute(directory) && path.resolve(directory) === directory
    && directory.startsWith(path.join(ROOT, '.extract-runs') + path.sep), 'LOCAL_PATH_REQUIRED');
  assert.equal(fs.realpathSync(fresh ? path.dirname(directory) : directory), fresh ? path.dirname(directory) : directory);
  if (fresh) assert(!fs.existsSync(directory), 'OUTPUT_EXISTS');
  return directory;
}
const modules = context => relative => require(path.join(context.runtime, relative));
const codePins = downstream => Object.fromEntries([__filename, require.resolve('./run-package-bound-lawyer-reading-v6.cjs'),
  require.resolve('./package-bound-grouping-duplicate-conversion-v4.cjs'), require.resolve('./run-package-bound-lawyer-reading-v5.cjs'),
  require.resolve('./package-bound-grouping-duplicate-conversion-v3.cjs'), require.resolve('./run-package-bound-lawyer-reading-v4.cjs'), require.resolve('./run-package-bound-lawyer-reading-v3.cjs'),
  require.resolve('./package-bound-grouping-duplicate-conversion-v2.cjs'),
  require.resolve('./package-bound-grouping-duplicate-conversion.cjs'), require.resolve('./package-bound-pending-grouping-bridge.cjs'),
  require.resolve('./reopen-immutable-grouping-conversion.cjs'), require.resolve('./reopen-immutable-observation-grouping.cjs'),
  require.resolve('./immutable-observation-code-map.cjs'),
  require.resolve('./run-package-bound-lawyer-reading-v2.cjs'), require.resolve('./package-bound-grouping-conversion.cjs'),
  require.resolve('./run-package-bound-lawyer-reading.cjs'), require.resolve('./prepare-local-ordinary-package-grouping.cjs'),
  ...(downstream ? [require.resolve('./local-observation-reading-runtime.cjs')] : [])]
  .map(file => [file, hashFile(file)]));
function downstreamForGrouping(grouping) {
  const receipt = pinned({ file: path.join(grouping.directory, 'receipt.json'), sha256: grouping.receiptSha256 });
  return receipt.downstreamRuntime || null;
}
function executable(value) {
  assert.deepEqual(Object.keys(value || {}).sort(), ['path', 'sha256']);
  assert(path.isAbsolute(value.path) && fs.realpathSync(value.path) === value.path
    && fs.lstatSync(value.path).isFile() && (fs.statSync(value.path).mode & 0o111), 'EXECUTABLE_INVALID');
  assert.equal(hashFile(value.path), value.sha256, 'EXECUTABLE_CHANGED');
}
function environment() {
  return Object.fromEntries(['HOME', 'CODEX_HOME', 'PATH', 'TMPDIR', 'LANG', 'LC_ALL', 'USER', 'LOGNAME',
    'SSL_CERT_FILE', 'SSL_CERT_DIR'].filter(key => process.env[key] !== undefined).map(key => [key, process.env[key]]));
}
async function contextFor(grouping) {
  assert.deepEqual(Object.keys(grouping || {}).sort(), ['directory', 'receiptSha256']);
  local(grouping.directory);
  return adapter.reopenPackageGrouping(grouping);
}
function regularPins(directory, files) {
  for (const [name, hash] of Object.entries(files)) {
    assert.equal(path.basename(name), name);
    const file = path.join(directory, name);
    assert(fs.lstatSync(file).isFile() && !fs.lstatSync(file).isSymbolicLink());
    assert.equal(hashFile(file), hash, 'FROZEN_INPUT_CHANGED');
  }
}

function session() { return {contexts:new Map(),calls:new Map(),active:new Set(),checks:new Map()}; }
function fileStamp(file) {
  assert(path.isAbsolute(file)&&fs.realpathSync(file)===file&&fs.lstatSync(file).isFile(),'SESSION_PATH_CHANGED');
  return hashFile(file);
}
function treeStamp(directory) {
  assert(fs.realpathSync(directory)===directory&&fs.lstatSync(directory).isDirectory(),'SESSION_PATH_CHANGED');
  const rows={};
  for(const name of fs.readdirSync(directory).sort()){
    const file=path.join(directory,name),stat=fs.lstatSync(file);
    assert(!stat.isSymbolicLink(),'SESSION_SYMLINK');
    if(stat.isDirectory())rows[name]=treeStamp(file);else {assert(stat.isFile());rows[name]=fileStamp(file);}
  }
  return rows;
}
function watch(state,file,tree=false) {
  const key=(tree?'tree:':'file:')+file;
  const readNow=()=>tree?treeStamp(file):fileStamp(file);
  if(!state.checks.has(key))state.checks.set(key,{readNow,value:readNow()});
  else assert.deepEqual(readNow(),state.checks.get(key).value,'SESSION_INPUT_CHANGED');
}
function recheck(state) {
  for(const check of state.checks.values())assert.deepEqual(check.readNow(),check.value,'SESSION_INPUT_CHANGED');
}
function watchGrouping(state,grouping) {
  for(const name of ['receipt.json','basis.json','plan.json'])watch(state,path.join(grouping.directory,name));
  const receipt=pinned({file:path.join(grouping.directory,'receipt.json'),sha256:grouping.receiptSha256});
  watch(state,receipt.verificationFile);
  const report=read(receipt.verificationFile);
  watch(state,report.runDirectory,true);watch(state,report.outputDirectory,true);
  if(receipt.downstreamRuntime)watch(state,receipt.downstreamRuntime.directory,true);
  if(receipt.observations?.file)watch(state,receipt.observations.file);
}
function watchBridge(state,descriptor) {
  watch(state,descriptor.directory,true);
  const receipt=pinned({file:path.join(descriptor.directory,'receipt.json'),sha256:descriptor.receiptSha256});
  const bindings=receipt.bindings;
  watch(state,bindings.sourceReview.file);watchGrouping(state,bindings.targetGrouping);
  const prior=bindings.conversion;
  watch(state,prior.directory,true);
  if(prior.validatorSnapshot)watch(state,prior.validatorSnapshot.directory,true);
  const original=read(path.join(prior.directory,'receipt.json'));
  watch(state,original.parent.directory,true);
  const frozen=read(path.join(original.parent.directory,'frozen.json'));
  watchGrouping(state,frozen.grouping);
  for(const file of Object.keys(frozen.code_files))watch(state,file);
}
function pinsForVersion(version,downstream) {
  const pins=codePins(downstream);
  if(version===7)return pins;
  delete pins[__filename];
  delete pins[require.resolve('./package-bound-grouping-duplicate-conversion-v4.cjs')];
  if(version!==6){delete pins[require.resolve('./run-package-bound-lawyer-reading-v6.cjs')];
    delete pins[require.resolve('./package-bound-grouping-duplicate-conversion-v3.cjs')];}
  if(![5,6].includes(version)){delete pins[require.resolve('./run-package-bound-lawyer-reading-v5.cjs')];
    delete pins[require.resolve('./package-bound-grouping-duplicate-conversion-v2.cjs')];}
  if(version===3){delete pins[require.resolve('./run-package-bound-lawyer-reading-v4.cjs')];
    delete pins[require.resolve('./package-bound-grouping-duplicate-conversion.cjs')];}
  assert([3,4,5,6].includes(version),'CALL_VERSION_INVALID');
  const identities={
    6:['./run-package-bound-lawyer-reading-v6.cjs','e3fed7e0569a04a6a651d4dd46e213736900fa7a8ae1fd7dd134e6cecdb81522'],
    5:['./run-package-bound-lawyer-reading-v5.cjs','169114c936d6cc29fa2403d11114eedec807c7022b6e327ddd5584c1ffccd484'],
    3:['./run-package-bound-lawyer-reading-v3.cjs','6f7f4bf960857d313170a774dd5263f423b396818312ec1b7880857b87a35290'],
    4:['./run-package-bound-lawyer-reading-v4.cjs','730f56743f054c82ef0401a93bf3b279a780b6cdd1080c9f6968ac07b7cc41ec']};
  const [name,expected]=identities[version];
  assert.equal(hashFile(require.resolve(name)),expected,'LEGACY_WRAPPER_CHANGED');
  return pins;
}
async function cached(state,key,directory,work) {
  assert(!state.active.has(directory),'CALL_CHAIN_CYCLE');
  recheck(state);
  if(state.calls.has(key))return state.calls.get(key);
  assert(state.active.size<64,'CALL_CHAIN_DEPTH');
  state.active.add(directory);
  try { const result=await work();recheck(state);state.calls.set(key,result);return result; }
  finally {state.active.delete(directory);}
}
async function verified(directory, frozenSha256, state = session()) {
  local(directory);
  const key = directory + ':' + frozenSha256;
  return cached(state,key,directory,async()=>{
  const frozen = pinned({ file: path.join(directory, 'frozen.json'), sha256: frozenSha256 });
  assert.deepEqual(Object.keys(frozen).sort(), ['schema', 'stage', 'index', 'grouping', 'reviewedPackets',
    'request_id', 'executable', 'node', 'parser_version', 'settings', 'environment', 'code_files', 'files',
    'authorised_calls', 'request_retries', 'stream_retries', 'human_review', 'fact_acceptance', 'publication',
    'pending_record_policy'].sort());
  const version=Number(frozen.schema.split('/').at(-1));
  assert.equal(frozen.schema,'package-bound-lawyer-reading-call/'+version);
  assert([3,4,5,6,7].includes(version),'CALL_VERSION_INVALID');
  assert.equal(frozen.pending_record_policy, POLICY);
  assert.equal(frozen.parser_version, PARSER);
  assert.equal(frozen.authorised_calls, 1);
  assert.equal(frozen.request_retries, 0);
  assert.equal(frozen.stream_retries, 0);
  assert.equal(frozen.human_review, 'NOT_REVIEWED');
  assert.equal(frozen.fact_acceptance, false);
  assert.equal(frozen.publication, false);
  assert.equal(directory, path.join(frozen.grouping.directory, `${frozen.stage}-${frozen.index}-v${version}`), 'CALL_PATH_INVALID');
  assert.deepEqual(frozen.code_files, pinsForVersion(version,downstreamForGrouping(frozen.grouping)), 'WRAPPER_CHANGED');
  watch(state,path.join(directory,'frozen.json'));
  for(const name of Object.keys(frozen.files))watch(state,path.join(directory,name));
  for(const file of Object.keys(frozen.code_files))watch(state,file);
  watch(state,frozen.node.path);watch(state,frozen.executable.path);
  watchGrouping(state,frozen.grouping);
  executable(frozen.executable); executable(frozen.node);
  assert.equal(frozen.node.path, fs.realpathSync(process.execPath));
  assert.deepEqual(frozen.environment, environment(), 'ENVIRONMENT_CHANGED');
  regularPins(directory, frozen.files);
  const contextKey = JSON.stringify(frozen.grouping);
  if (!state.contexts.has(contextKey)) state.contexts.set(contextKey, await contextFor(frozen.grouping));
  const context = state.contexts.get(contextKey), use = modules(context);
  const prepared = await prepareStage(frozen, context, state);
  assert.deepEqual(read(path.join(directory, 'request.json')), prepared.request, 'REQUEST_CHANGED');
  assert.deepEqual(read(path.join(directory, 'prepared.json')), prepared, 'PREPARATION_CHANGED');
  const encoding = use('lib/server/combined-model-reference-codec').encodeCombinedModelReferences(prepared.request);
  assert.deepEqual(read(path.join(directory, 'model-request.json')), encoding.model_request);
  assert.deepEqual(read(path.join(directory, 'reference-binding.json')), encoding.reference_binding);
  const prompt = frozen.stage === 'grouping' ? JSON.stringify(encoding.model_request)
    : use('scripts/experiments/run-combined-reading-generation.cjs').promptFor(encoding.model_request);
  assert.equal(fs.readFileSync(path.join(directory, 'prompt.txt'), 'utf8'), prompt);
  assert.equal(frozen.request_id, prepared.request.request_id);
  assert.equal(frozen.settings.timeout_ms, frozen.stage === 'grouping' ? 600000 : 900000);
  assert.deepEqual(frozen.settings, settings(frozen.stage, use));
  const result = { directory, frozenSha256, frozen, context, prepared, encoding, prompt, use,
    recheckInputs:()=>recheck(state) };
  return result;
  });
}
function validate(value, checked) {
  return checked.frozen.stage === 'grouping'
    ? checked.use('lib/server/combined-event-grouping-packet').validateCombinedGroupingPacket(value, checked.prepared.request)
    : checked.use('lib/server/combined-reading-generation').validateCombinedReadingGeneration(value, checked.prepared.request);
}
function recorded(checked) {
  const { directory, frozen, use } = checked, reservation = read(path.join(directory, 'reservation.json'));
  assert.equal(reservation.frozen_sha256, checked.frozenSha256);
  assert.equal(reservation.request_id, frozen.request_id);
  assert.equal(reservation.request_digest, sha(checked.prompt));
  assert.equal(reservation.invocation.command, frozen.executable.path);
  assert.deepEqual(reservation.invocation.settings, frozen.settings);
  assert.equal(reservation.invocation.parser_version, PARSER);
  const args = reservation.invocation.args, work = args[args.indexOf('-C') + 1];
  assert(path.isAbsolute(work) && path.basename(work).startsWith('package-lawyer-call-'), 'INVOCATION_CHANGED');
  assert.deepEqual(args, use('scripts/experiments/run-metsera-output-pilot.cjs').buildArgs(work, path.join(work, 'final.json')),
    'INVOCATION_CHANGED');
  const journal = use('lib/storylines/codex-cli-response-journal').createFileCodexCliResponseJournal({ directory: path.join(directory, 'journal') });
  const attempt = journal.readReceivedAttempt({ attempt_id: reservation.attempt_id,
    request_digest: sha(checked.prompt), provider_invocation: reservation.invocation });
  const transport = read(path.join(directory, 'transport.json')), final = fs.readFileSync(path.join(directory, 'final.txt'), 'utf8');
  assert.equal(attempt.response.stdout, transport.stdout);
  assert.equal(attempt.response.final_response, final);
  assert.equal(transport.exitCode, 0);
  assert.equal(transport.exitSignal,null);
  assert.equal(attempt.response.exit_code,0);
  assert.equal(attempt.response.exit_signal,null);
  assert.equal(fs.readdirSync(path.join(directory,'journal')).length,1);
  assert(!fs.existsSync(path.join(directory,'failure.json')),'SUCCESS_WITH_FAILURE');
  assert(!transport.stdout.split(/\r?\n/).filter(Boolean).some(line => JSON.parse(line).type === 'error'));
  const parsed = use('lib/storylines/codex-cli-model-provider').parseCodexJsonLinesV1_2(transport.stdout,
    { nativeFinalState: 'PRESENT', nativeFinalResponse: final, nativeFinalRequired: true });
  assert.deepEqual(read(path.join(directory, 'parsed.json')), parsed);
  const output = use('lib/server/combined-model-reference-codec').decodeCombinedModelReferences(parsed.output,
    { request: checked.prepared.request, ...checked.encoding });
  const validation = validate(output, checked);
  const result = read(path.join(directory, 'result.json'));
  assert.deepEqual(result, { schema: frozen.schema.replace('-call/','-result/'), frozen_sha256: checked.frozenSha256,
    request_id: frozen.request_id, parser_version: PARSER, output, validation, usage: parsed.usage,
    provider_calls: 1, human_review: 'NOT_REVIEWED', fact_acceptance: false });
  assert.deepEqual(attempt.validations,[{parser_version:PARSER,state:'ACCEPTED',result_code:'OUTPUT_VALID'}]);
  return { output, validation, result };
}
async function reviewed(descriptor,state) {
  const key='review:'+JSON.stringify(descriptor);
  return cached(state,key,'review:'+descriptor.directory,async()=>{
    if(descriptor.kind==='PENDING_CONVERSION_BRIDGE_V1'){
      watchBridge(state,descriptor);return bridge.reopen(descriptor);
    }
    if(['DUPLICATE_CONVERSION_V1','DUPLICATE_CONVERSION_V2','DUPLICATE_CONVERSION_V3','DUPLICATE_CONVERSION_V4'].includes(descriptor.kind))return reviewedConversion(descriptor,state);
    assert(['NATIVE_V3','NATIVE_V4','NATIVE_V5','NATIVE_V6','NATIVE_V7'].includes(descriptor.kind),'REVIEW_KIND_REQUIRED');
    watch(state,descriptor.directory,true);
    const checked=await verified(descriptor.directory,descriptor.frozenSha256,state);
    assert.equal(descriptor.kind,'NATIVE_V'+checked.frozen.schema.split('/').at(-1));
    assert.equal(checked.frozen.stage,'grouping');
    const saved=recorded(checked),source_review=pinned({file:path.join(descriptor.directory,'source-review.json'),sha256:descriptor.reviewSha256});
    const preparation=checked.use('lib/server/combined-event-grouping-packet').assembleReviewedCombinedGroupingPacket({
      packet_input:checked.prepared.packet_input,request:checked.prepared.request,validation:saved.validation,source_review,pending_record_policy:POLICY});
    assert.deepEqual(read(path.join(descriptor.directory,'reviewed-preparation.json')),preparation,'REVIEW_CHANGED');
    return {...checked,...saved,source_review,preparation};
  });
}


function conversionPins(version){
  if(version===4)return {...conversionPins(3),
    [require.resolve('./package-bound-grouping-duplicate-conversion-v4.cjs')]:hashFile(require.resolve('./package-bound-grouping-duplicate-conversion-v4.cjs')),
    [require.resolve('./run-package-bound-lawyer-reading-v7.cjs')]:hashFile(require.resolve('./run-package-bound-lawyer-reading-v7.cjs'))};
  if(version===3)return Object.fromEntries(['package-bound-grouping-duplicate-conversion-v3.cjs',
    'run-package-bound-lawyer-reading-v3.cjs','run-package-bound-lawyer-reading-v4.cjs','run-package-bound-lawyer-reading-v5.cjs',
    'run-package-bound-lawyer-reading-v6.cjs','package-bound-grouping-duplicate-conversion-v2.cjs',
    'package-bound-grouping-duplicate-conversion.cjs','prepare-local-ordinary-package-grouping.cjs','local-observation-reading-runtime.cjs']
    .map(name=>{const file=require.resolve('./'+name);return [file,hashFile(file)];}));
  assert.equal(hashFile(require.resolve('./package-bound-grouping-duplicate-conversion.cjs')),
    'e269c517757cd4b81175193cc89f69a944824333b8f7f013e70de92190bdddd0','LEGACY_CONVERTER_CHANGED');
  return Object.fromEntries([...(version===2?['package-bound-grouping-duplicate-conversion-v2.cjs','run-package-bound-lawyer-reading-v5.cjs']:[]),
    'package-bound-grouping-duplicate-conversion.cjs','run-package-bound-lawyer-reading-v3.cjs',
    'run-package-bound-lawyer-reading-v4.cjs','prepare-local-ordinary-package-grouping.cjs','local-observation-reading-runtime.cjs']
    .map(name=>{const file=require.resolve('./'+name);return [file,hashFile(file)];}));
}
async function inspectConvertedParent(parent,state,version) {
  local(parent.directory);
  const frozen=pinned({file:path.join(parent.directory,'frozen.json'),sha256:parent.frozenSha256});
  assert(['package-bound-lawyer-reading-call/3','package-bound-lawyer-reading-call/4','package-bound-lawyer-reading-call/5','package-bound-lawyer-reading-call/6','package-bound-lawyer-reading-call/7'].includes(frozen.schema));
  assert.equal(frozen.stage,'grouping');
  const journalDirectory = path.join(parent.directory, 'journal');
  const journalNames = fs.readdirSync(journalDirectory);
  assert.equal(journalNames.length, 1, 'CONVERSION_MULTIPLE_ATTEMPTS');
  const names = ['frozen.json', ...Object.keys(frozen.files), 'reservation.json', 'transport.json', 'final.txt',
    'parsed.json', 'failure.json', 'journal/' + journalNames[0]];
  const inventory = () => Object.fromEntries(names.map(name => {
    const file = path.join(parent.directory, name);
    assert.equal(fs.realpathSync(file), file);
    assert(fs.lstatSync(file).isFile());
    return [name, hashFile(file)];
  }));
  const before = inventory();
  watch(state,parent.directory,true);
  const verifiedParent=await verified(parent.directory,parent.frozenSha256,state);
  const use=verifiedParent.use;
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
  require(version>=3?'./package-bound-grouping-duplicate-conversion-v'+version+'.cjs':'./package-bound-grouping-duplicate-conversion.cjs')
    .assertDuplicateRemovals(decoded, conversion,prepared.request);
  assert.deepEqual(fs.readdirSync(journalDirectory), journalNames);
  assert.deepEqual(inventory(), before, 'CONVERSION_PARENT_CHANGED_DURING_READ');
  assert(!fs.existsSync(path.join(d, 'result.json')), 'CONVERSION_PARENT_NOT_REFUSED');
  return { frozen, prepared, conversion, output: conversion.output, validation: conversion.validation,
    parent_files: before };
}

async function reviewedConversion(input,state){
  local(input.directory);watch(state,input.directory,true);
  const receipt=pinned({file:path.join(input.directory,'receipt.json'),sha256:input.receiptSha256});
  const version=Number(input.kind.slice(-1));assert([1,2,3,4].includes(version));
  assert.equal(receipt.schema,'package-bound-grouping-duplicate-conversion/'+version);
  assert.deepEqual(receipt.code_files,conversionPins(version),'CONVERSION_CODE_CHANGED');
  for(const file of Object.keys(receipt.code_files))watch(state,file);
  const checked=await inspectConvertedParent(receipt.parent,state,version);
  assert(version===4?['package-bound-lawyer-reading-call/5','package-bound-lawyer-reading-call/6','package-bound-lawyer-reading-call/7'].includes(checked.frozen.schema)
    :version===3?['package-bound-lawyer-reading-call/5','package-bound-lawyer-reading-call/6'].includes(checked.frozen.schema)
    :version===2?checked.frozen.schema==='package-bound-lawyer-reading-call/5':
    ['package-bound-lawyer-reading-call/3','package-bound-lawyer-reading-call/4'].includes(checked.frozen.schema),'CONVERSION_PARENT_VERSION');
  assert.deepEqual(receipt,{schema:'package-bound-grouping-duplicate-conversion/'+version,parent:receipt.parent,
    parent_files:checked.parent_files,code_files:conversionPins(version),conversion:checked.conversion,
    provider_calls:0,parent_provider_calls:1,human_review:'NOT_REVIEWED',fact_acceptance:false,publication:false},
    'CONVERSION_REDERIVATION_CHANGED');
  const source_review=pinned({file:path.join(input.directory,'source-review.json'),sha256:input.reviewSha256});
  const runtime=downstreamForGrouping(checked.frozen.grouping);assert(runtime,'CONVERSION_FROZEN_RUNTIME_REQUIRED');
  const preparation=require(path.join(runtime.directory,'lib/server/combined-event-grouping-packet'))
    .assembleReviewedCombinedGroupingPacket({packet_input:checked.prepared.packet_input,request:checked.prepared.request,
      validation:checked.validation,source_review,pending_record_policy:POLICY});
  assert.deepEqual(read(path.join(input.directory,'reviewed-preparation.json')),preparation,'CONVERSION_REVIEW_CHANGED');
  return {...checked,directory:input.directory,source_review,preparation,chain:{grouping:checked.frozen.grouping,
    index:checked.frozen.index,reviewedPackets:checked.frozen.reviewedPackets}};
}

async function prepareStage(input, context, state) {
  assert(['grouping', 'reading'].includes(input.stage));
  assert(Number.isSafeInteger(input.index) && input.index >= 0);
  assert(Array.isArray(input.reviewedPackets));
  const { basis, plan } = context, use = modules(context);
  const indices = plan.packets.map((packet, index) => ({ packet, index })).filter(row => row.packet.input.owned_record_ids.length);
  assert(!plan.packets.some(row => row.state !== 'PREPARED_NOT_AUTHORISED'), 'GROUPING_BLOCKED');
  const steps = [];
  for (const [i, descriptor] of input.reviewedPackets.entries()) {
    const step = await reviewed(descriptor, state);
    const chain = step.chain || step.frozen;
    assert.deepEqual(chain.grouping, input.grouping, 'GROUPING_CHANGED');
    assert.equal(chain.index, indices[i]?.index, 'PACKET_ORDER_CHANGED');
    assert.deepEqual(chain.reviewedPackets, input.reviewedPackets.slice(0, i), 'PRIOR_CHAIN_CHANGED');
    steps.push(step);
  }
  const source = use('lib/storylines/local-source-bundle').loadLocalSourceBundle({ directory: context.packageDirectory });
  const canonical_bytes = source.readCanonicalBytes();
  if (input.stage === 'grouping') {
    assert.equal(input.index, indices[steps.length]?.index, 'PACKET_ORDER_CHANGED');
    const originalFile = path.join(context.packageDirectory, 'analysis/registered-snapshot.json');
    const prepared = await use('scripts/experiments/run-metsera-grouping-packet.cjs').prepare({
      packet_index: input.index, root: ROOT, activity_scope: 'OCCURRENCES_AND_ONGOING_ACTIVITY',
      original_read_scope: { file: path.relative(ROOT, originalFile), sha256: hashFile(originalFile) },
      prior_grouping_file: steps.length ? path.relative(ROOT, path.join(steps.at(-1).directory, 'reviewed-preparation.json')) : null,
      loadInputs: async () => ({ ...basis, canonical_bytes }) });
    assert.equal(prepared.state, 'PREPARED_NO_CALL');
    return JSON.parse(JSON.stringify({ request: prepared.request, packet_input: prepared.packet_input, preparation: prepared.preparation }));
  }
  assert(steps.length && steps.length === indices.length, 'GROUPING_INCOMPLETE');
  const last = steps.at(-1);
  assert.equal((last.preparation.event_account.pending_record_ids || []).length, 0, 'READING_PENDING_RECORDS');
  const packets = steps.map(step => ({packet_input: step.prepared.packet_input, request: step.prepared.request,
    validation: step.validation, source_review: step.source_review, pending_record_policy: POLICY}));
  const selected_replay = use('lib/server/selected-ownership-replay').replaySelectedOwnership({packets});
  const prepared = use('scripts/experiments/prepare-reviewed-grouping-reading.cjs').prepareFromSelectedReplay({
    packets, selected_replay, canonical_bytes, source_units: source.bundle.source_units,
    source_context_groups: basis.source_context_groups
  }, { whole_account_budget: 'LAWYER_READING_2400_15000_V1' });
  assert.equal(prepared.batches.blocked.length, 0, 'READING_BLOCKED');
  const ids = prepared.batches.requests.flatMap(row => row.event_ids);
  assert.equal(new Set(ids).size, ids.length);
  assert.deepEqual([...ids].sort(), selected_replay.event_account.events.map(row => row.event_id).sort());
  assert(prepared.batches.requests[input.index], 'READING_INDEX_INVALID');
  return { request: prepared.batches.requests[input.index], requests: prepared.batches.requests,
    preparation: selected_replay, original_grouping_preparation: last.preparation,
    packet_input: last.prepared.packet_input, coverage: prepared.coverage,
    binding: { fact_account_id: basis.fact_account.account_id,
      event_account_id: selected_replay.event_account.event_account_id,
      source_account_id: basis.fact_account.source_account_id, batch_plan_id: prepared.batches.batch_plan_id } };
}
function settings(stage, use) {
  return { ...use('scripts/experiments/run-metsera-output-pilot.cjs').SETTINGS,
    timeout_ms: stage === 'grouping' ? 600000 : 900000,
    max_input_bytes: stage === 'grouping' ? 500000 : 1500000,
    max_output_bytes: stage === 'grouping' ? 524288 : 1048576 };
}
async function freeze(input) {
  local(input.directory, true);
  assert.deepEqual(Object.keys(input).sort(), ['stage', 'index', 'grouping', 'reviewedPackets', 'directory', 'executable'].sort());
  assert.equal(input.directory, path.join(input.grouping.directory, `${input.stage}-${input.index}-v7`), 'CALL_PATH_INVALID');
  executable(input.executable);
  const downstream = downstreamForGrouping(input.grouping);
  const pins = codePins(downstream), state = session();
  watchGrouping(state,input.grouping);
  for(const file of Object.keys(pins))watch(state,file);
  const context = await contextFor(input.grouping), use = modules(context);
  state.contexts.set(JSON.stringify(input.grouping),context);
  const prepared = await prepareStage(input, context, state);
  const encoding = use('lib/server/combined-model-reference-codec').encodeCombinedModelReferences(prepared.request);
  const prompt = input.stage === 'grouping' ? JSON.stringify(encoding.model_request)
    : use('scripts/experiments/run-combined-reading-generation.cjs').promptFor(encoding.model_request);
  const limits = settings(input.stage, use);
  assert(Buffer.byteLength(prompt) <= limits.max_input_bytes, 'INPUT_LIMIT');
  executable(input.executable); assert.deepEqual(codePins(downstream), pins);
  const files = { 'request.json': prepared.request, 'prepared.json': prepared,
    'model-request.json': encoding.model_request, 'reference-binding.json': encoding.reference_binding };
  recheck(state);
  fs.mkdirSync(input.directory, { mode: 0o700 });
  for (const [name, value] of Object.entries(files)) save(path.join(input.directory, name), value);
  save(path.join(input.directory, 'prompt.txt'), prompt, true);
  const frozen = { schema: SCHEMA, pending_record_policy: POLICY, stage: input.stage, index: input.index, grouping: input.grouping,
    reviewedPackets: input.reviewedPackets, request_id: prepared.request.request_id,
    executable: input.executable, node: { path: fs.realpathSync(process.execPath), sha256: hashFile(process.execPath) },
    parser_version: PARSER, settings: limits, environment: environment(), code_files: pins,
    files: Object.fromEntries([...Object.keys(files), 'prompt.txt'].map(name => [name, hashFile(path.join(input.directory, name))])),
    authorised_calls: 1, request_retries: 0, stream_retries: 0,
    human_review: 'NOT_REVIEWED', fact_acceptance: false, publication: false };
  save(path.join(input.directory, 'frozen.json'), frozen);
  return { directory: input.directory, frozenSha256: hashFile(path.join(input.directory, 'frozen.json')),
    request_id: frozen.request_id, prompt_bytes: Buffer.byteLength(prompt), provider_calls: 0 };
}
async function run({ directory, frozenSha256 }) {
  const checked = await verified(directory, frozenSha256), { use, frozen } = checked;
  assert.equal(frozen.schema,SCHEMA,'LEGACY_RUN_REFUSED');
  const lock = use('lib/storylines/private-kernel-lock').acquirePrivateKernelLock({
    directory, name: '.call.kernel-lock', legacy_name: '.call.legacy-lock' });
  let work;
  try {
    assert(!fs.existsSync(path.join(directory, 'reservation.json')), 'CALL_ALREADY_RESERVED');
    regularPins(directory, frozen.files); executable(frozen.executable);
    assert.deepEqual(codePins(checked.context.downstreamRuntime), frozen.code_files, 'WRAPPER_CHANGED');
    work = fs.mkdtempSync(path.join(os.tmpdir(), 'package-lawyer-call-')); fs.chmodSync(work, 0o700);
    const finalFile = path.join(work, 'final.json'), args = use('scripts/experiments/run-metsera-output-pilot.cjs').buildArgs(work, finalFile);
    const invocation = { command: frozen.executable.path, args, settings: frozen.settings, parser_version: PARSER };
    const journal = use('lib/storylines/codex-cli-response-journal').createFileCodexCliResponseJournal({ directory: path.join(directory, 'journal') });
    const attempt = journal.prepareAttempt({ request_digest: sha(checked.prompt), provider_invocation: invocation });
    assert.equal(attempt.action, 'EXECUTE', 'REPEAT_REFUSED');
    save(path.join(directory, 'reservation.json'), { frozen_sha256: frozenSha256,
      request_id: frozen.request_id, request_digest: sha(checked.prompt), invocation, attempt_id: attempt.attempt_id });
    let received = false;
    try {
      const transport = await use('lib/storylines/codex-cli-model-provider').createCodexCliTransport()({
        command: invocation.command, args, cwd: work, env: { ...frozen.environment, NO_COLOR: '1' },
        stdin: checked.prompt, timeoutMs: frozen.settings.timeout_ms,
        maxStdoutBytes: frozen.settings.max_output_bytes, maxStderrBytes: frozen.settings.max_stderr_bytes });
      save(path.join(directory, 'transport.json'), transport);
      const final = fs.existsSync(finalFile) ? fs.readFileSync(finalFile, 'utf8') : null;
      if (final !== null) save(path.join(directory, 'final.txt'), final, true);
      journal.recordReceived({ attempt_id: attempt.attempt_id, stdout: transport.stdout, final_response: final,
        exit_code: transport.exitCode, exit_signal: transport.exitSignal || null,
        exit_classification: transport.exitCode === 0 ? null : 'CODEX_CLI_NONZERO_EXIT' });
      received = true;
      assert.equal(transport.exitCode, 0, 'CALL_FAILED');
      assert(!transport.stdout.split(/\r?\n/).filter(Boolean).some(line => JSON.parse(line).type === 'error'), 'TOP_LEVEL_ERROR_REFUSED');
      const parsed = use('lib/storylines/codex-cli-model-provider').parseCodexJsonLinesV1_2(transport.stdout,
        { nativeFinalState: final === null ? 'MISSING' : 'PRESENT', nativeFinalResponse: final, nativeFinalRequired: true });
      save(path.join(directory, 'parsed.json'), parsed);
      const output = use('lib/server/combined-model-reference-codec').decodeCombinedModelReferences(parsed.output,
        { request: checked.prepared.request, ...checked.encoding });
      const validation = validate(output, checked);
      checked.recheckInputs();
      const result = { schema: 'package-bound-lawyer-reading-result/7', frozen_sha256: frozenSha256,
        request_id: frozen.request_id, parser_version: PARSER, output, validation, usage: parsed.usage,
        provider_calls: 1, human_review: 'NOT_REVIEWED', fact_acceptance: false };
      save(path.join(directory, 'result.json'), result);
      journal.recordValidation({ attempt_id: attempt.attempt_id, parser_version: PARSER, state: 'ACCEPTED', result_code: 'OUTPUT_VALID' });
      return result;
    } catch (error) {
      if (received) journal.recordValidation({ attempt_id: attempt.attempt_id, parser_version: PARSER, state: 'REFUSED', result_code: 'OUTPUT_REFUSED' });
      else {
        const partial = error.transportResult || null, final = fs.existsSync(finalFile) ? fs.readFileSync(finalFile, 'utf8') : null;
        if (partial && !fs.existsSync(path.join(directory, 'transport.json'))) save(path.join(directory, 'failed-transport.json'), partial);
        if (final !== null && !fs.existsSync(path.join(directory, 'final.txt'))) save(path.join(directory, 'final.txt'), final, true);
        journal.recordTransportFailure({ attempt_id: attempt.attempt_id, failure_code: 'CALL_FAILED',
          stdout: partial?.stdout || null, final_response: final, exit_signal: partial?.exitSignal || null });
      }
      save(path.join(directory, 'failure.json'), { error: error.message, provider_calls: 1, retries: 0 });
      throw error;
    }
  } finally { if (work) fs.rmSync(work, { recursive: true, force: true }); lock(); }
}
async function reviewGrouping({ directory, frozenSha256, reviewFile, reviewSha256 }) {
  const checked = await verified(directory, frozenSha256);
  assert.equal(checked.frozen.schema,SCHEMA,'LEGACY_WRITE_REFUSED');
  assert.equal(checked.frozen.stage, 'grouping');
  const saved = recorded(checked), source_review = pinned({ file: reviewFile, sha256: reviewSha256 });
  const preparation = checked.use('lib/server/combined-event-grouping-packet').assembleReviewedCombinedGroupingPacket({
    request: checked.prepared.request, packet_input: checked.prepared.packet_input, validation: saved.validation, source_review, pending_record_policy: POLICY });
  checked.recheckInputs();
  assert(!fs.existsSync(path.join(directory, 'source-review.json')) && !fs.existsSync(path.join(directory, 'reviewed-preparation.json')));
  save(path.join(directory, 'source-review.json'), source_review);
  save(path.join(directory, 'reviewed-preparation.json'), preparation);
  return { kind: 'NATIVE_V7', directory, frozenSha256, reviewSha256: hashFile(path.join(directory, 'source-review.json')), provider_calls: 0 };
}
async function assembleReading({ calls, outputDirectory }) {
  local(outputDirectory, true);
  assert(Array.isArray(calls) && calls.length);
  const state = session(), generations = [];
  let prepared, use, first;
  for (const descriptor of calls) {
    watch(state,descriptor.directory,true);
    const checked = await verified(descriptor.directory, descriptor.frozenSha256, state);
    assert.equal(checked.frozen.stage, 'reading');
    if (!first) { first = checked; prepared = checked.prepared; use = checked.use; }
    assert.deepEqual(checked.frozen.grouping, first.frozen.grouping);
    assert.deepEqual(checked.frozen.reviewedPackets, first.frozen.reviewedPackets);
    const saved = recorded(checked);
    generations.push({ request: checked.prepared.request, output: saved.output, batch_index: checked.frozen.index,
      recorded_run: { directory: descriptor.directory, frozen_sha256: descriptor.frozenSha256,
        result_sha256: hashFile(path.join(descriptor.directory, 'result.json')), parser_version: PARSER } });
  }
  const createReading = use('lib/server/combined-generated-reading-adapter').createCombinedGeneratedReading;
  const result = use('scripts/experiments/run-reviewed-grouping-reading.cjs').assemblePrepared({ prepared, generations },
    input => createReading({ ...input,
      selected_bid_reference_policy: prepared.preparation.event_account.selected_bid_reference_policy }));
  recheck(state);
  fs.mkdirSync(outputDirectory, { mode: 0o700 });
  for (const [name, value] of Object.entries({ basis: result.basis, reading: result.reading,
    coverage: result.coverage, 'source-units': result.source_units })) save(path.join(outputDirectory, name + '.json'), value);
  return { outputDirectory, source_semantic_review: result.source_semantic_review, provider_calls: 0,
    fact_acceptance: false, registration_changes: false, publication: false };
}
async function reopen(input) {
  const checked = await verified(input.directory, input.frozenSha256);
  return { request_id: checked.frozen.request_id, stage: checked.frozen.stage, provider_calls: 0 };
}
const actions = { freeze, reopen, run, reviewGrouping, assembleReading };
function actionGrouping(action, input) {
  if (action === 'freeze') return input.grouping;
  const descriptor = action === 'assembleReading' ? input.calls?.[0] : input;
  assert(descriptor, 'CALL_REQUIRED');
  return pinned({ file: path.join(descriptor.directory, 'frozen.json'),
    sha256: descriptor.frozenSha256 }).grouping;
}
async function dispatch(action, input) {
  const downstream = downstreamForGrouping(actionGrouping(action, input));
  if (!downstream) return actions[action](input);
  const runtime = require('./local-observation-reading-runtime.cjs');
  runtime.verifyObservationReadingRuntime(downstream);
  const pins = codePins(downstream);
  const result = require('node:child_process').spawnSync(process.execPath,
    ['-e', `(${runtime.checkedCodeBootstrap.toString()})()`, '--',
      JSON.stringify(pins), __filename, 'pinned-runtime-action'], {
      input: JSON.stringify({ action, input, downstream, pins }),
      encoding: 'utf8', env: { ...process.env, NODE_OPTIONS: '', NODE_PATH: '' },
      maxBuffer: 128 * 1024 * 1024, timeout: 1800000
    });
  runtime.verifyObservationReadingRuntime(downstream);
  assert.deepEqual(codePins(downstream), pins, 'WRAPPER_CHANGED');
  assert(!result.error && result.status === 0 && result.signal === null,
    `READING_RUNTIME_ACTION_REFUSED: ${result.error?.message || result.stderr}`);
  return JSON.parse(result.stdout);
}
module.exports = Object.fromEntries(Object.keys(actions).map(action => [action, input => dispatch(action, input)]));
if (require.main === module) {
  async function main() {
    if (process.argv[2] === 'pinned-runtime-action') {
      const payload = JSON.parse(fs.readFileSync(0, 'utf8'));
      assert(Object.hasOwn(actions, payload.action));
      assert.deepEqual(codePins(payload.downstream), payload.pins, 'WRAPPER_CHANGED');
      assert.deepEqual(downstreamForGrouping(actionGrouping(payload.action, payload.input)), payload.downstream);
      const runtime = require('./local-observation-reading-runtime.cjs');
      runtime.installObservationRuntimeLoader(payload.downstream);
      const result = await actions[payload.action](payload.input);
      runtime.verifyObservationReadingRuntime(payload.downstream);
      assert.deepEqual(codePins(payload.downstream), payload.pins, 'WRAPPER_CHANGED');
      return result;
    }
    const action = process.argv[2], input = read(path.resolve(process.argv[3]));
    assert(Object.hasOwn(actions, action));
    return module.exports[action](input);
  }
  main().then(value => console.log(JSON.stringify(value)))
    .catch(error => { console.error(error.stack); process.exitCode = 1; });
}
