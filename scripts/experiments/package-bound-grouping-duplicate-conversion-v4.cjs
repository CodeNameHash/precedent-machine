'use strict';
const fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto');
const assert = require('node:assert/strict');
const ROOT = path.resolve(__dirname, '../..');
const SCHEMA = 'package-bound-grouping-duplicate-conversion/4';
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
function assertDuplicateRemovals(decoded, converted, request) {
  const changes=converted.receipt.changes;
  assert(Array.isArray(changes)&&changes.length>0,'CONVERSION_NO_DUPLICATES');
  const inventory=[...decoded.decisions,...decoded.context_edges,...decoded.reference_resolutions].reduce((sum,row)=>sum+row.evidence.length,0);
  assert(changes.length<=inventory,'CONVERSION_TOO_MANY');
  const expected=clone(decoded),locations=new Set(),removals=[];
  const same=(a,b)=>require('node:util').isDeepStrictEqual(a,b);

  const record=id=>request?.records.find(row=>row.record_ref.record_id===id);
  const nonHeld=row=>row&&!row.required_unresolved&&!row.semantic_ownership_hold&&!(row.held_fields?.length);
  const exactQuote=q=>{
    const row=record(q?.record_id),span=request?.evidence.find(item=>item.evidence_span_id===q?.evidence_span_id);
    return q&&Object.keys(q).sort().join('|')==='evidence_span_id|quotation|record_id|source_unit_id'
      &&row?.evidence_span_ids.includes(q.evidence_span_id)&&span?.source_unit_id===q.source_unit_id&&span?.quotation===q.quotation;
  };
  const locked=decision=>decision?.disposition==='OWNED'&&nonHeld(record(decision.record_id))
    &&nonHeld(record(decision.owner_record_id))&&record(decision.record_id).locked_owner_record_id===decision.owner_record_id
    &&request.owned_record_ids.includes(decision.record_id);
  for(const change of changes){
    assert(!locations.has(change.path),'CONVERSION_LOCATION_INVALID');locations.add(change.path);
    if(change.operation==='REMOVE_DUPLICATE_EDGE_CITATION'){
      const location=/^decisions\[(\d+)\]\.evidence\[(\d+)\]$/.exec(change.path);
      const edgeLocation=/^context_edges\[(\d+)\]\.evidence$/.exec(change.retained_at);
      assert(location&&edgeLocation,'CONVERSION_LOCATION_INVALID');
      const i=Number(location[1]),j=Number(location[2]),decision=decoded.decisions[i],original=decision?.evidence[j];
      assert(original&&same(original,change.original),'CONVERSION_QUOTE_CHANGED');
      const edge=decoded.context_edges[Number(edgeLocation[1])];
      assert(edge?.evidence.some(item=>same(item,original)),'CONVERSION_QUOTE_NOT_RETAINED');
      assert(decision.owner_record_id===null&&(
        decision.disposition==='SEPARATE'&&edge.event_anchor_record_id===decision.record_id&&edge.context_record_id===original.record_id
        ||decision.disposition==='CONTEXT'&&edge.context_record_id===decision.record_id&&edge.event_anchor_record_id===original.record_id),
        'CONVERSION_EDGE_CHANGED');
      removals.push(['decisions',i,j]);continue;
    }
    if(['REMOVE_DUPLICATE_CONTEXT_MEMBER_CITATION','REMOVE_DUPLICATE_UNRESOLVED_COMPARATOR_TO_AUDIT',
      'REMOVE_DUPLICATE_UNRESOLVED_COMPARATOR_CITATION','REMOVE_DUPLICATE_RELATED_MEMBER_CITATION'].includes(change.operation)){
      const decisionSource=['REMOVE_DUPLICATE_CONTEXT_MEMBER_CITATION','REMOVE_DUPLICATE_UNRESOLVED_COMPARATOR_TO_AUDIT'].includes(change.operation);
      const collection=decisionSource?'decisions':'reference_resolutions';
      const location=new RegExp('^'+collection+'\\[(\\d+)\\]\\.evidence\\[(\\d+)\\]$').exec(change.path);
      const retained=/^decisions\[(\d+)\]\.evidence$/.exec(change.retained_at);
      assert(location&&retained,'CONVERSION_LOCATION_INVALID');
      const i=Number(location[1]),j=Number(location[2]),row=decoded[collection][i],original=row?.evidence[j];
      const retainedIndex=Number(retained[1]),decision=decoded.decisions[retainedIndex];
      assert(original&&same(original,change.original)&&exactQuote(original),'CONVERSION_SELECTED_QUOTE_CHANGED');
      assert(decision?.record_id===original.record_id&&decision.evidence.some(item=>same(item,original))
        &&converted.output.decisions[retainedIndex]?.evidence.some(item=>same(item,original)),'CONVERSION_QUOTE_NOT_RETAINED');
      const keys=['path','operation','original','retained_at'];
      if(change.operation==='REMOVE_DUPLICATE_CONTEXT_MEMBER_CITATION'){
        assert(row.disposition==='CONTEXT'&&row.owner_record_id===null&&row.record_id!==original.record_id
          &&locked(decision),'CONVERSION_CONTEXT_OWNER_INVALID');
        const edge=decoded.context_edges.find(edge=>edge.context_record_id===row.record_id&&edge.event_anchor_record_id===decision.owner_record_id
          &&edge.evidence.some(item=>same(item,original)));
        assert(edge,'CONVERSION_CONTEXT_EDGE_MISSING');
        const finalEdge=converted.output.context_edges.find(item=>item.context_record_id===edge.context_record_id
          &&item.event_anchor_record_id===edge.event_anchor_record_id);
        assert(finalEdge&&[edge.context_record_id,edge.event_anchor_record_id].every(id=>
          finalEdge.evidence.some(item=>item.record_id===id&&exactQuote(item))),'CONVERSION_ENDPOINT_MISSING');
      }else if(change.operation==='REMOVE_DUPLICATE_UNRESOLVED_COMPARATOR_TO_AUDIT'){
        assert(row.disposition==='UNRESOLVED'&&row.owner_record_id===null&&row.record_id!==original.record_id
          &&locked(decision),'CONVERSION_UNRESOLVED_CHANGED');
        assert.equal(change.audit_copy,'conversion_receipt.changes.original');
        assert.equal(change.use,'AUDIT_ONLY_NOT_ENDPOINT_EVIDENCE');keys.push('audit_copy','use');
      }else{
        const endpoints=[row.owner_record_ref?.record_id,...row.proposed_target_record_refs.map(ref=>ref.record_id)];
        assert(!endpoints.includes(original.record_id),'CONVERSION_ENDPOINT_REMOVAL');
        if(change.operation==='REMOVE_DUPLICATE_UNRESOLVED_COMPARATOR_CITATION'){
          assert(row.state==='UNRESOLVED'&&row.proposed_target_record_refs.length===0
            &&decision.disposition==='SEPARATE'&&decision.owner_record_id===null&&nonHeld(record(decision.record_id)),
            'CONVERSION_UNRESOLVED_CHANGED');
        }else{
          const ownerDecision=decoded.decisions.find(item=>item.record_id===row.owner_record_ref.record_id);
          assert(locked(decision)&&(endpoints.includes(decision.owner_record_id)
            ||locked(ownerDecision)&&ownerDecision.owner_record_id===decision.owner_record_id),'CONVERSION_RELATED_OWNER_INVALID');
          assert.equal(change.related_owner_record_id,decision.owner_record_id);keys.push('related_owner_record_id');
        }
        assert(endpoints.every(id=>converted.output.reference_resolutions[i].evidence.some(q=>q.record_id===id&&exactQuote(q))),
          'CONVERSION_ENDPOINT_MISSING');
      }
      assert.deepEqual(Object.keys(change).sort(),keys.sort());
      removals.push([collection,i,j]);continue;
    }
    assert.equal(change.operation,'REMOVE_DUPLICATE_OWNED_MEMBER_CITATION');
    const location=/^context_edges\[(\d+)\]\.evidence\[(\d+)\]$/.exec(change.path);
    const retained=/^decisions\[(\d+)\]\.evidence$/.exec(change.retained_at);
    assert(location&&retained,'CONVERSION_LOCATION_INVALID');
    const i=Number(location[1]),j=Number(location[2]),edge=decoded.context_edges[i],original=edge?.evidence[j];
    const decision=decoded.decisions[Number(retained[1])];
    assert(original&&same(original,change.original),'CONVERSION_QUOTE_CHANGED');
    assert(decision?.record_id===original.record_id&&decision.disposition==='OWNED'
      &&decision.evidence.some(item=>same(item,original)),'CONVERSION_QUOTE_NOT_RETAINED');
    const endpoints=[edge.event_anchor_record_id,edge.context_record_id];
    assert(!endpoints.includes(original.record_id)&&endpoints.includes(decision.owner_record_id),'CONVERSION_EDGE_CHANGED');
    const ownedRecord=request?.records.find(row=>row.record_ref.record_id===decision.record_id);
    const owner=request?.records.find(row=>row.record_ref.record_id===decision.owner_record_id);
    assert(nonHeld(ownedRecord)&&nonHeld(owner)&&ownedRecord.locked_owner_record_id===decision.owner_record_id,'CONVERSION_UNLOCKED_OR_HELD');
    const selected=request.evidence.find(row=>row.evidence_span_id===original.evidence_span_id);
    assert(ownedRecord.evidence_span_ids.includes(original.evidence_span_id)&&selected
      &&selected.source_unit_id===original.source_unit_id&&selected.quotation===original.quotation,'CONVERSION_SELECTED_QUOTE_CHANGED');
    const ownerKey=decision.owner_record_id===edge.event_anchor_record_id?'destination_anchor_record_id':'context_owner_record_id';
    assert.equal(change[ownerKey],decision.owner_record_id,'CONVERSION_OWNER_CHANGED');
    assert.deepEqual(Object.keys(change).sort(),['path','operation','original','retained_at',ownerKey].sort());
    assert(endpoints.every(id=>edge.evidence.some(item=>item.record_id===id)),'CONVERSION_ENDPOINT_MISSING');
    removals.push(['context_edges',i,j]);
  }
  for(const [collection,i,j]of removals.sort((a,b)=>a[0].localeCompare(b[0])||b[1]-a[1]||b[2]-a[2]))
    expected[collection][i].evidence.splice(j,1);
  assert.deepEqual(converted.output,expected,'CONVERSION_NON_FORMAT_CHANGE');
  assert.equal(converted.validation.structural_state,'PASS');
  assert.equal(converted.receipt.source_semantics,'NOT_CHECKED');
  assert.equal(converted.receipt.selected_fact_mutations,0);
  assert.equal(converted.receipt.human_review,'NOT_REVIEWED');
  assert.equal(converted.receipt.fact_acceptance,false);
}
function codePins() {
  return Object.fromEntries([__filename, require.resolve('./run-package-bound-lawyer-reading-v3.cjs'),
    require.resolve('./run-package-bound-lawyer-reading-v4.cjs'), require.resolve('./run-package-bound-lawyer-reading-v5.cjs'),require.resolve('./run-package-bound-lawyer-reading-v6.cjs'),require.resolve('./run-package-bound-lawyer-reading-v7.cjs'),
    require.resolve('./package-bound-grouping-duplicate-conversion-v3.cjs'),
    require.resolve('./package-bound-grouping-duplicate-conversion-v2.cjs'),
    require.resolve('./package-bound-grouping-duplicate-conversion.cjs'),
    require.resolve('./prepare-local-ordinary-package-grouping.cjs'),
    require.resolve('./local-observation-reading-runtime.cjs')].map(file => [file, hash(file)]));
}
function parentInfo(parent) {
  assert.deepEqual(Object.keys(parent || {}).sort(), ['directory', 'frozenSha256']);
  directory(parent.directory);
  const frozen = pin(path.join(parent.directory, 'frozen.json'), parent.frozenSha256);
  assert(['package-bound-lawyer-reading-call/5','package-bound-lawyer-reading-call/6','package-bound-lawyer-reading-call/7'].includes(frozen.schema));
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
  assert(['package-bound-lawyer-reading-call/3','package-bound-lawyer-reading-call/4','package-bound-lawyer-reading-call/5','package-bound-lawyer-reading-call/6','package-bound-lawyer-reading-call/7'].includes(frozen.schema));
  assert(Array.isArray(frozen.reviewedPackets));
  for (const descriptor of frozen.reviewedPackets) {
    let prior;
    if(descriptor.kind==='PENDING_CONVERSION_BRIDGE_V1'){
      const bridge=pin(path.join(descriptor.directory,'receipt.json'),descriptor.receiptSha256);
      assert.equal(bridge.schema,'package-bound-pending-grouping-bridge/1');continue;
    }
    if (['DUPLICATE_CONVERSION_V1','DUPLICATE_CONVERSION_V2','DUPLICATE_CONVERSION_V3','DUPLICATE_CONVERSION_V4'].includes(descriptor.kind)) {
      const receipt = pin(path.join(descriptor.directory, 'receipt.json'), descriptor.receiptSha256);
      assert.equal(receipt.schema,'package-bound-grouping-duplicate-conversion/'+descriptor.kind.slice(-1));
      prior = receipt.parent;
    } else {
      assert(['NATIVE_V3','NATIVE_V4','NATIVE_V5','NATIVE_V6','NATIVE_V7'].includes(descriptor.kind));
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
  const wrapper = './run-package-bound-lawyer-reading-v'+frozen.schema.split('/').at(-1)+'.cjs';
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
  assertDuplicateRemovals(decoded, conversion, prepared.request);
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
async function reviewedLocal(input,write=false){
  const checked=await reopenLocal({directory:input.directory,receiptSha256:input.receiptSha256});
  const file=write?input.reviewFile:path.join(input.directory,'source-review.json');
  const source_review=pin(file,input.reviewSha256);
  const runtime=parentInfo(checked.parent).downstream;
  assert(runtime,'CONVERSION_FROZEN_RUNTIME_REQUIRED');
  const preparation=require(path.join(runtime.directory,'lib/server/combined-event-grouping-packet'))
    .assembleReviewedCombinedGroupingPacket({packet_input:checked.prepared.packet_input,request:checked.prepared.request,
      validation:checked.validation,source_review,pending_record_policy:'DEFER_UNPROCESSED_GROUPING_RECORDS_V1'});
  if(write){
    assert(!fs.existsSync(path.join(input.directory,'source-review.json'))&&!fs.existsSync(path.join(input.directory,'reviewed-preparation.json')));
    save(path.join(input.directory,'source-review.json'),source_review);
    save(path.join(input.directory,'reviewed-preparation.json'),preparation);
    return {kind:'DUPLICATE_CONVERSION_V4',directory:input.directory,receiptSha256:input.receiptSha256,
      reviewSha256:hash(path.join(input.directory,'source-review.json'))};
  }
  assert.deepEqual(read(path.join(input.directory,'reviewed-preparation.json')),preparation,'CONVERSION_REVIEW_CHANGED');
  return {...checked,source_review,preparation,chain:{grouping:checked.frozen.grouping,index:checked.frozen.index,
    reviewedPackets:checked.frozen.reviewedPackets}};
}
async function dispatch(action, input) {
  assert(input && typeof input === 'object');
  if (action === 'derive') {
    assert.deepEqual(Object.keys(input).sort(), ['outputDirectory', 'parent']);
    directory(input.outputDirectory, true);
  } else {
    const keys=action==='reopen'?['directory','receiptSha256','provider_calls']
      :action==='review'?['directory','receiptSha256','reviewFile','reviewSha256']:['directory','receiptSha256','reviewSha256','kind'];
    assert(Object.keys(input).every(key=>keys.includes(key)));
    if(action==='reopenReviewed')assert.equal(input.kind,'DUPLICATE_CONVERSION_V4');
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
  review:input=>dispatch('review',input),reopenReviewed:input=>dispatch('reopenReviewed',input),
  assertDuplicateRemovals, assertParentChain };
if (require.main === module) {
  const payload = JSON.parse(fs.readFileSync(0, 'utf8'));
  assert.equal(process.argv[2], 'child');
  assert.deepEqual(codePins(), payload.pins);
  if (payload.downstream) require('./local-observation-reading-runtime.cjs').installObservationRuntimeLoader(payload.downstream);
  const action = payload.action === 'derive' ? deriveLocal : payload.action === 'reopen' ? reopenLocal
    :payload.action==='review'?input=>reviewedLocal(input,true):payload.action==='reopenReviewed'?reviewedLocal:null;
  assert(action);
  action(payload.input).then(result => {
    if (payload.downstream) require('./local-observation-reading-runtime.cjs').verifyObservationReadingRuntime(payload.downstream);
    assert.deepEqual(codePins(), payload.pins);
    console.log(JSON.stringify(result));
  }).catch(error => { console.error(error.stack); process.exitCode = 1; });
}
