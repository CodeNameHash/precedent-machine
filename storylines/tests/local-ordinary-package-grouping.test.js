'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), os = require('node:os'), crypto = require('node:crypto');
const { createBackgroundSourceFixture } = require('./helpers/background-section-structure-fixture');
const { buildBackgroundSection } = require('../lib/storylines/background-section-source');
const { createLocalSourceBundle, saveLocalSourceBundle } = require('../lib/storylines/local-source-bundle');
const harness = require('../scripts/experiments/run-local-ordinary-development.cjs');
const { verifyReadyPackage } = require('../scripts/experiments/verify-local-ordinary-ready-package.cjs');
const { preparePackageGrouping, reopenPackageGrouping } = require('../scripts/experiments/prepare-local-ordinary-package-grouping.cjs');
const sha = bytes => crypto.createHash('sha256').update(bytes).digest('hex');

for (const { executionProfile, sourceAuditProfile } of [
  {},
  { executionProfile: 'phase2-meeting-owner-context/2.14' },
  { executionProfile: 'phase2-meeting-owner-context/2.14',
    sourceAuditProfile: 'phase2-prose-support/development-six-candidate-96k-sixteen-source/2.7' }
])
for (const populated of [false, true]) test(`package-bound grouping rechecks READY and preserves holds (${populated ? 'populated' : 'empty'}, ${executionProfile || 'legacy default'}${sourceAuditProfile ? ', prose audit 2.7' : ''}) without calls`, async t => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(__dirname, '../.extract-runs/ordinary-package-grouping-test-')));
  fs.chmodSync(root, 0o700);
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const good = 'The offer represented (a 22% premium to closing price and a 20.5% premium to VWAP) and included a dividend.';
  const bad = 'The offer represented (a 22% premium to closing price and a 20.5% premium to VWAP (May 6) and May 7) and included cash.';
  const contact = 'Buyer discussed the process with Target.';
  const ownerContext=populated&&executionProfile==='phase2-meeting-owner-context/2.14';
  const priorMeeting='On May 12, 2021, the board met to discuss the process.';
  const currentMeeting='On May 13, 2021, the board met again.';
  const detailText='At the May 13 meeting, the board received an update on discussions since its May 12 meeting.';
  const source = await createBackgroundSourceFixture(populated ? {
    html: require('./helpers/background-section-structure-fixture').defaultHtml()
      .replace('The board met and discussed several paths.', `${good} ${bad} ${contact}${ownerContext?` ${priorMeeting} ${currentMeeting} ${detailText}`:''}`)
  } : {});
  const section = buildBackgroundSection(source);
  const rows = [false, true].map(invalid => {
    const text = invalid ? bad : good;
    return { concept_id: 'process.consideration_calculation', quotation: text, value: {
      calculation_kind: 'PREMIUM', subject: 'Reported premium', inputs: [], formula: null,
      result_amount: '20.5', result_unit: 'PERCENT', result_currency: null, result_basis: null,
      conversion_inputs: [], conversion_formula: null, result_origin: 'SOURCE_REPORTED', related_event_references: [],
      reported_result_text: text, reported_result_clause: invalid ? 'a 20.5% premium to VWAP (May 6)' : 'a 20.5% premium to VWAP)',
      reported_comparison_text: invalid ? 'VWAP (May 6)' : 'VWAP)' } };
  });
  rows.push({ concept_id: 'contact.event', quotation: contact, value: { contact_date: null, relative_time: null,
    actors: ['Buyer', 'Target'], contact_form: null, subject: 'Process discussion', conditions: [], related_event_references: [] } });
  if(ownerContext){
    rows.push(...[[priorMeeting,'May 12, 2021'],[currentMeeting,'May 13, 2021']].map(([quotation,meeting_date])=>({
      concept_id:'meeting.occurrence',quotation,value:{meeting_date,meeting_label:'Board meeting'}
    })));
    rows.push({concept_id:'process.material_event',quotation:detailText,value:{
      actors:['the board'],conditions:[],description:detailText,event_date:'May 13, 2021',relative_time:null,
      subject:'Update since the prior meeting',occurrence_scope:'MEETING_DETAIL',
      proposal_response_category:null,proposal_response_stated_reason:null,
      meeting_reference:{kind:'SOURCE_ANCHOR',concept_id:'meeting.occurrence',quotation:currentMeeting},
      related_event_references:[{kind:'SOURCE_ANCHOR',concept_id:'meeting.occurrence',quotation:priorMeeting}]
    }});
  }
  rows.forEach(row => { row.field_evidence = Object.fromEntries(Object.keys(row.value).map(key => [key,
    { origin: 'CURRENT_EVIDENCE', evidence_span_ids: [] }])); });
  const bundle = createLocalSourceBundle({ transactionId: source.transactionId, admissionSetId: source.admissionSetId,
    packageDocument: [...source.core.store.documents.values()][0], sourceUnits: section.source_units, orderedSection: section.ordered_section });
  const sourceDirectory = path.join(root, 'source');
  saveLocalSourceBundle({ directory: sourceDirectory, bundle });
  const binary = path.join(root, 'synthetic-cli'), calls = path.join(root, 'calls');
  fs.writeFileSync(binary, `#!${process.execPath}
const fs=require('node:fs');(async()=>{let text='';for await(const part of process.stdin)text+=part;
const request=JSON.parse(text.slice(text.lastIndexOf('REQUEST_JSON:')+13));
fs.appendFileSync(${JSON.stringify(calls)},'call\\n');
const candidates=${populated ? JSON.stringify(rows) : '[]'};
const pointers=(value,prefix='')=>value==null?[]:typeof value!=='object'||['CANDIDATE','PRIOR_CONTEXT','SOURCE_ANCHOR'].includes(value.kind)?[prefix||'/']:
Object.entries(value).flatMap(([key,item])=>pointers(item,prefix+'/'+key.replaceAll('~','~0').replaceAll('/','~1')));
const output=request.purpose==='candidate-source-audit'?{
audit_batch_id:request.audit_batch_id,target_process_profile_binding:request.target_process_profile_binding,
findings:request.candidates.map(candidate=>({candidate_id:candidate.candidate_id,
field_support:pointers(candidate.value).map(json_pointer=>({json_pointer,origin:'CANDIDATE_QUOTATION',
citations:[{source_unit_id:candidate.source_unit_id,quotation:candidate.evidence.quotation}]})),source_findings:[],
concept_fit:{state:candidate.concept_id==='contact.event'?'UNCERTAIN':'SUPPORTED',reason:'Synthetic test, no real source conclusion.',
citations:[{source_unit_id:candidate.source_unit_id,quotation:candidate.evidence.quotation}]}})),audit_proposals:[]}
:{candidates:request.source_unit.text.includes(${JSON.stringify(good)})?candidates:[],
unresolved_references:[],proposed_coverage:{state:'COMPLETE',concept_ids:request.source_unit.text.includes(${JSON.stringify(good)})?[...new Set(candidates.map(row=>row.concept_id))]:[]}};
fs.writeFileSync(process.argv[process.argv.indexOf('--output-last-message')+1],JSON.stringify(output));
for(const row of [{type:'thread.started',thread_id:'offline'},{type:'turn.started'},
{type:'item.completed',item:{type:'agent_message',text:JSON.stringify(output)}},
{type:'turn.completed',usage:{input_tokens:1,cached_input_tokens:0,cache_write_input_tokens:0,output_tokens:1,reasoning_output_tokens:0}}])
console.log(JSON.stringify(row));})();\n`, { mode: 0o700 });
  const auth = path.join(root, 'auth'); fs.mkdirSync(auth, { mode: 0o700 });
  const prepared = await harness.prepare({ directory: path.join(root, 'run'), sourceDirectory, executionProfile,
    ...(sourceAuditProfile ? { sourceAuditProfile } : {}),
    sourceAdmission: { transaction_input: { target_identity: '0000000001',
      transaction_anchor: { issuer_cik: '0000000001', accession_number: '0000000001-26-000001',
        document_role: 'MERGER_PROXY_DEFINITIVE' }, announced_transaction_ordinal: 0 },
    source_role: 'MERGER_PROXY_DEFINITIVE', expected_source_roles: ['MERGER_PROXY_DEFINITIVE'],
    source_policy: { policy_id: 'synthetic-source', version: '1', digest: 'a'.repeat(64) }, assessment_partition: 'DEVELOPMENT' },
    providerOptions: { model: 'synthetic-no-model', reasoningEffort: 'medium', binaryPath: binary,
      parentEnv: { CODEX_HOME: auth }, maxInputBytes: 262144, maxStdoutBytes: 1048576, maxStderrBytes: 65536 },
    providerTimeoutMs: 5000, leaseMs: 120000 });
  const copied = require(path.join(prepared.runtime, 'scripts/experiments/run-local-ordinary-development.cjs'));
  const result = await copied.execute(prepared.directory, prepared.frozen_sha256, 1);
  assert.equal(result.result.status, 'READY');
  const verified = await verifyReadyPackage({ runDirectory: prepared.directory, frozenSha256: prepared.frozen_sha256,
    readyBatch: 1, readyReceiptSha256: sha(fs.readFileSync(path.join(prepared.directory, 'batches/1/result.json'))),
    outputDirectory: path.join(root, 'package') });
  if (sourceAuditProfile) {
    assert.equal(verified.job.schema, 'storylines-ordinary-analysis-job/1.10.0');
    assert.equal(verified.receipt.schema, 'storylines-ordinary-analysis-result-package/1.6.0');
    assert.equal(verified.job.request.binding.source_audit_profile_identity.version, '2.7.0');
    const packageApi = require(path.join(prepared.runtime, 'lib/server/ordinary-analysis-result-package'));
    const profiles = require(path.join(prepared.runtime, 'lib/server/ordinary-analysis-profile-resolver'))
      .resolveOrdinaryAnalysisProfilesForBinding(verified.job.request.binding);
    const wrongReceipt = structuredClone(verified.receipt);
    wrongReceipt.schema = 'storylines-ordinary-analysis-result-package/1.5.0';
    const { receipt_id, ...body } = wrongReceipt;
    wrongReceipt.receipt_id = require('../lib/storylines/phase0-analysis')
      .contentId('ordinary-analysis-result-package-receipt', body);
    await assert.rejects(packageApi.reopenOrdinaryAnalysisResultPackageWithArtifact({
      job: verified.job, directory: verified.outputDirectory, receipt: wrongReceipt, ...profiles
    }), /RESULT_PACKAGE_JOB_MISMATCH/);
    await assert.rejects(packageApi.reopenOrdinaryAnalysisResultPackageWithArtifact({
      job: verified.job, directory: verified.outputDirectory, receipt: verified.receipt, ...profiles,
      sourceAuditProfile: require(path.join(prepared.runtime, 'lib/storylines/phase1c-candidate-source-audit'))
        .PHASE2_CONCEPT_FIT_SOURCE_AUDIT_PROFILE
    }), /RESULT_PACKAGE_PROFILE_MISMATCH/);
  }
  const input = { verificationFile: verified.report_file, verificationSha256: verified.report_sha256,
    frozenSha256: prepared.frozen_sha256, readyReceiptSha256: verified.readyReceiptSha256,
    outputDirectory: path.join(root, 'grouping') };
  const before = copied.inventory(prepared.directory), callBytes = fs.readFileSync(calls);
  await assert.rejects(preparePackageGrouping({ ...input, verificationSha256: '0'.repeat(64) }), /VERIFICATION_CHANGED/);
  await assert.rejects(preparePackageGrouping({ ...input, readyReceiptSha256: '0'.repeat(64) }), /READY_RECEIPT_CHANGED/);
  await assert.rejects(preparePackageGrouping({ ...input, frozenSha256: '0'.repeat(64) }), /FROZEN_CHANGED/);
  assert(!fs.existsSync(input.outputDirectory));
  const originalReport = fs.readFileSync(verified.report_file);
  const changedReport = JSON.parse(originalReport);
  changedReport.job.request.binding.source_audit_profile_identity.digest = 'f'.repeat(64);
  fs.writeFileSync(verified.report_file, JSON.stringify(changedReport));
  await assert.rejects(preparePackageGrouping({ ...input,
    verificationSha256: sha(fs.readFileSync(verified.report_file)) }), /READY_JOB_CHANGED/);
  fs.writeFileSync(verified.report_file, originalReport);
  if(ownerContext){
    const snapshot=JSON.parse(fs.readFileSync(path.join(verified.outputDirectory,'analysis/registered-snapshot.json')));
    const detail=snapshot.candidates.find(row=>row.concept_id==='process.material_event');
    assert.equal(detail.disposition,'resolved',JSON.stringify(detail));
    const reader=require(path.join(prepared.runtime,'lib/server/saved-combined-fact-account'));
    const scope={analysis_run_id:snapshot.analysis_run_id},reviewStore={readByStorylineReleaseId:async()=>null};
    const facts=await reader.readSavedCombinedFactAccount({directory:verified.outputDirectory,read_scope:scope,reviewStore});
    const projection=await require(path.join(prepared.runtime,'lib/server/storyline-read-scope')).createSavedStorylineReadScopeReader({
      directory:verified.outputDirectory,reviewStore}).read(scope);
    const sourceAccount=require(path.join(prepared.runtime,'lib/client/ordinary-chronological-account')).projectOrdinaryChronologicalAccount(projection);
    const holds=require(path.join(prepared.runtime,'lib/server/combined-source-audit-holds')).prepareSavedSourceAuditHolds({
      snapshot,directory:verified.outputDirectory,source_account:sourceAccount,fact_account:facts,
      sourceAuditProfile:require(path.join(prepared.runtime,'lib/server/ordinary-analysis-profile-resolver'))
        .resolveOrdinaryAnalysisProfilesForBinding(verified.job.request.binding).sourceAuditProfile});
    assert(!holds.model_assessments.some(row=>row.record_ref.record_id===detail.candidate_id&&row.state!=='SUPPORTED'),JSON.stringify(holds));
  }
  const grouped = await preparePackageGrouping(input);
  const groupingProof = { directory: input.outputDirectory, receiptSha256: sha(fs.readFileSync(path.join(input.outputDirectory, 'receipt.json'))) };
  const reopenedGrouping = await reopenPackageGrouping(groupingProof);
  assert.equal(reopenedGrouping.receipt.fact_account_id, grouped.fact_account_id);
  for (const name of ['basis.json', 'plan.json', 'receipt.json']) {
    const file = path.join(input.outputDirectory, name), original = fs.readFileSync(file);
    const changed = JSON.parse(original); changed.unchecked_extra = true;
    fs.writeFileSync(file, JSON.stringify(changed));
    await assert.rejects(reopenPackageGrouping({ ...groupingProof,
      ...(name === 'receipt.json' ? { receiptSha256: sha(fs.readFileSync(file)) } : {}) }), /GROUPING_/);
    fs.writeFileSync(file, original);
  }
  assert.equal(grouped.model_calls, 0);
  assert.equal(grouped.fact_acceptance, false);
  assert.equal(grouped.human_review, 'NOT_REVIEWED');
  assert.equal(grouped.registration_changes, false);
  const basis = JSON.parse(fs.readFileSync(path.join(input.outputDirectory, 'basis.json')));
  assert.equal(basis.source_outline, null);
  assert.equal(basis.snapshot.analysis_snapshot_id, verified.job.outcome.analysis_snapshot_id);
  assert.equal(basis.source_units.length, bundle.source_units.length);
  assert.equal(basis.source_audit_holds.positive_support_inferred, false);
  assert(basis.source_context_groups.length > 0);
  let heldGroupingProof = null;
  if (ownerContext) {
    const { contentId } = require('../lib/storylines/phase0-analysis');
    const selected = basis.fact_account.records.find(row => row.record_ref.concept_id === 'process.material_event');
    const candidate = basis.snapshot.candidates.find(row => row.candidate_id === selected.record_ref.record_id);
    const sourceUnit = basis.snapshot.source_units.find(row => row.source_unit_id === candidate.source_unit_id);
    const sourceStore = require(path.join(prepared.runtime, 'lib/storylines/phase1a-store'))
      .createFilePhase1AStore({ directory: path.join(verified.outputDirectory, 'analysis'), readOnly: true });
    const producer = sourceStore.listModelRuns(basis.snapshot.analysis_run_id)
      .find(row => row.model_run_id === candidate.producer_model_run_id);
    const quotation = candidate.evidence.quotation;
    const start = sourceUnit.start_byte + Buffer.from(sourceUnit.text).indexOf(Buffer.from(quotation));
    const observation = { schema: 'combined-negative-observations/1',
      analysis_run_id: basis.snapshot.analysis_run_id, analysis_snapshot_id: basis.snapshot.analysis_snapshot_id,
      source_account_id: basis.fact_account.source_account_id, observations: [{
        record_ref: selected.record_ref,
        selected_value_id: contentId('combined-semantic-selected-value', selected.record.value),
        json_pointers: ['/description'], state: 'CONFLICTING', reason: 'Synthetic independent concern, no real source conclusion.',
        original_producer: { model_run_id: producer.model_run_id, request_digest: producer.request_digest,
          response_digest: producer.response_digest },
        source: { source_unit_id: sourceUnit.source_unit_id, document_id: sourceUnit.document_id,
          text_sha256: sourceUnit.text_sha256, quotation, quotation_sha256: sha(quotation),
          start_byte: start, end_byte: start + Buffer.byteLength(quotation) }
      }] };
    const observationFile = path.join(root, 'independent-observations.json');
    const observationBytes = Buffer.from(JSON.stringify(observation));
    fs.writeFileSync(observationFile, observationBytes);
    const runtimeDirectory = `${root}-reading-runtime`;
    t.after(() => fs.rmSync(runtimeDirectory, { recursive: true, force: true }));
    const downstreamRuntime = require('../scripts/experiments/local-observation-reading-runtime.cjs')
      .freezeObservationReadingRuntime({ directory: runtimeDirectory });
    const heldInput = { ...input, outputDirectory: path.join(root, 'grouping-with-observations'),
      downstreamRuntime,
      observations: { file: observationFile, sha256: sha(observationBytes) } };
    const importer = require('../lib/server/combined-observation-holds');
    const originalImporter = importer.prepareCombinedObservationHolds;
    importer.prepareCombinedObservationHolds = () => { throw Error('PARENT_CACHE_MUST_NOT_EXECUTE'); };
    try { await preparePackageGrouping(heldInput); }
    finally { importer.prepareCombinedObservationHolds = originalImporter; }
    const heldProof = { directory: heldInput.outputDirectory,
      receiptSha256: sha(fs.readFileSync(path.join(heldInput.outputDirectory, 'receipt.json'))) };
    heldGroupingProof = heldProof;
    const held = await reopenPackageGrouping(heldProof);
    assert.equal(held.runtime, downstreamRuntime.directory);
    assert.equal(held.extractionRuntime, prepared.runtime);
    assert.deepEqual(held.downstreamRuntime, downstreamRuntime);
    const copiedDisplayFile = path.join(runtimeDirectory, 'lib/storylines/ordinary-reading-display-groups.js');
    const copiedDisplayBytes = fs.readFileSync(copiedDisplayFile);
    fs.appendFileSync(copiedDisplayFile, '\n');
    await assert.rejects(reopenPackageGrouping(heldProof), /READING_RUNTIME_CODE_CHANGED/);
    fs.writeFileSync(copiedDisplayFile, copiedDisplayBytes);
    const validatorFiles = held.receipt.observation_validator_files;
    assert(validatorFiles[require.resolve('../lib/storylines/phase1a-analysis')]);
    assert(validatorFiles[require.resolve('../lib/storylines/phase0-analysis')]);
    assert(validatorFiles[process.execPath]);
    const receiptFile = path.join(heldInput.outputDirectory, 'receipt.json');
    const receiptBytes = fs.readFileSync(receiptFile), changedReceipt = JSON.parse(receiptBytes);
    changedReceipt.observation_validator_files[require.resolve('../lib/storylines/phase1a-analysis')] = '0'.repeat(64);
    fs.writeFileSync(receiptFile, JSON.stringify(changedReceipt));
    await assert.rejects(reopenPackageGrouping({ ...heldProof, receiptSha256: sha(fs.readFileSync(receiptFile)) }),
      /OBSERVATION_VALIDATOR_CHANGED/);
    fs.writeFileSync(receiptFile, receiptBytes);
    const byId = new Map(held.basis.fact_account.records.map(row => [row.record_ref.record_id, row]));
    assert.equal(byId.get(selected.record_ref.record_id).checks.model.state, 'CONFLICTING');
    const existingHeld = basis.fact_account.records.find(row => row.record_ref.concept_id === 'contact.event');
    assert.equal(byId.get(existingHeld.record_ref.record_id).checks.model.state, 'UNRESOLVED');
    assert.deepEqual(byId.get(selected.record_ref.record_id).record.value, selected.record.value);
    assert.equal(held.basis.independent_observation_holds.fact_acceptance, false);
    assert.equal(held.basis.independent_observation_holds.positive_support_inferred, false);
    assert.deepEqual(held.basis.snapshot, basis.snapshot);
    const heldSource = require('../lib/storylines/local-source-bundle')
      .loadLocalSourceBundle({ directory: verified.outputDirectory });
    const heldPacket = await require('../scripts/experiments/run-metsera-grouping-packet.cjs').prepare({
      packet_index: 0, root, activity_scope: 'OCCURRENCES_AND_ONGOING_ACTIVITY',
      loadInputs: async () => ({ ...held.basis, canonical_bytes: heldSource.readCanonicalBytes() })
    });
    assert.equal(heldPacket.request.records.find(row => row.record_ref.record_id === selected.record_ref.record_id)
      .required_unresolved, true);
    fs.writeFileSync(observationFile, Buffer.concat([observationBytes, Buffer.from(' ')]));
    await assert.rejects(reopenPackageGrouping(heldProof), /OBSERVATION_INPUT_CHANGED/);
    fs.writeFileSync(observationFile, observationBytes);
    const invalid = structuredClone(observation);
    invalid.observations[0].state = 'SUPPORTED';
    const invalidBytes = Buffer.from(JSON.stringify(invalid));
    fs.writeFileSync(observationFile, invalidBytes);
    const invalidOutput = path.join(root, 'invalid-observation-grouping');
    await assert.rejects(preparePackageGrouping({ ...heldInput, outputDirectory: invalidOutput,
      observations: { file: observationFile, sha256: sha(invalidBytes) } }), /NEGATIVE_REQUIRED/);
    assert(!fs.existsSync(invalidOutput));
    fs.writeFileSync(observationFile, observationBytes);
    assert.deepEqual(copied.inventory(prepared.directory), before);
    assert.deepEqual(fs.readFileSync(calls), callBytes);
  }
  if (populated) {
    assert.equal(basis.snapshot.candidates.length, ownerContext?6:3);
    assert.equal(basis.fact_account.held_records.length, 1, 'semantic support cannot clear the numeric proof hold');
    assert.equal(basis.fact_account.records.length, ownerContext?5:2);
    if(ownerContext){
      const detail=basis.fact_account.records.find(row=>row.record_ref.concept_id==='process.material_event');
      assert.equal(detail.record.value.related_event_references.length,1);
      assert.notEqual(detail.record.value.meeting_reference.evidence_span_id,
        detail.record.value.related_event_references[0].evidence_span_id);
      assert.equal(basis.fact_account.source_binding.meeting_reference_policy.version,'PROFILE_214_DEDICATED_MEETING_OWNER_V1');
      assert.equal(basis.fact_account.meeting_owner_policy_proof.candidates.length,1);
    }
    const unknown = basis.fact_account.records.find(row => row.record_ref.concept_id === 'contact.event');
    assert.equal(unknown.record.value.contact_date, null);
    assert.equal(unknown.checks.model.state, 'UNRESOLVED');
    assert(basis.source_audit_holds.model_assessments.some(row => row.record_ref.record_id === unknown.record_ref.record_id));
    assert.equal(basis.fact_account.records.find(row => row.record_ref.concept_id === 'process.consideration_calculation').record.value.result_amount, '20.5');
    const packetApi = require('../scripts/experiments/run-metsera-grouping-packet.cjs');
    assert.equal(packetApi.verifyOriginalReadScope(basis.snapshot, basis).analysis_snapshot_id,
      verified.job.outcome.analysis_snapshot_id);
    const sourceBundle = require('../lib/storylines/local-source-bundle').loadLocalSourceBundle({ directory: verified.outputDirectory });
    const packet = await packetApi.prepare({ packet_index: 0, root,
      activity_scope: 'OCCURRENCES_AND_ONGOING_ACTIVITY',
      loadInputs: async () => ({ ...basis, canonical_bytes: sourceBundle.readCanonicalBytes() }) });
    assert.equal(packet.state, 'PREPARED_NO_CALL');
    assert.equal(packet.preparation.provider_calls, 0);
    assert.equal(packet.request.fact_account_id, basis.fact_account.account_id);
    const wrapper = require('../scripts/experiments/run-package-bound-lawyer-reading.cjs');
    const generationBinary = path.join(root, 'synthetic-generation-cli');
    const responseMode = path.join(root, 'synthetic-response-mode');
    fs.writeFileSync(generationBinary, `#!${process.execPath}
const fs=require('node:fs');(async()=>{let text='';for await(const part of process.stdin)text+=part;
const request=JSON.parse(text.startsWith('{')?text:text.slice(text.indexOf('REQUEST\\n')+8));
const mode=fs.existsSync(${JSON.stringify(responseMode)})?fs.readFileSync(${JSON.stringify(responseMode)},'utf8'):'valid';
let output;
if(request.output_schema){output={schema:request.output_schema,request_id:request.request_id,
decisions:request.owned_record_ids.map(id=>{const row=request.records.find(r=>r.record_ref.record_id===id);
const evidence=request.evidence.find(e=>row.evidence_span_ids.includes(e.evidence_span_id));
const held=row.record_ref.concept_id==='contact.event',owner=row.locked_owner_record_id;
const supporting=owner?request.records.find(r=>r.record_ref.record_id===owner):null;
const ownerEvidence=supporting?request.evidence.find(e=>supporting.evidence_span_ids.includes(e.evidence_span_id)):null;
return {record_id:id,disposition:held?'UNRESOLVED':owner?'OWNED':'SEPARATE',
owner_record_id:owner||null,evidence:[{record_id:id,evidence_span_id:evidence.evidence_span_id,source_unit_id:evidence.source_unit_id,quotation:evidence.quotation},
...(ownerEvidence?[{record_id:owner,evidence_span_id:ownerEvidence.evidence_span_id,source_unit_id:ownerEvidence.source_unit_id,quotation:ownerEvidence.quotation}]:[])],
rationale:'Synthetic test disposition only.',uncertainty:held?['Synthetic source uncertainty remains.']:[]};}),
context_edges:[],reference_resolutions:[],source_examination:'MODEL_REPORTED_ONLY',human_review:'NOT_REVIEWED',fact_acceptance:false};}
else {output={schema:request.output_contract.schema,request_id:request.request_id,
proposed_claims:request.events.map(event=>{const references=[event.anchor],meeting=event.anchor.record_ref.concept_id==='meeting.occurrence';
const member=event.members.find(row=>row.record_ref.concept_id==='process.material_event');return {event_id:event.event_id,
title:{text:meeting?'Board meeting':'Reported premium',references},summary:[{text:meeting?'The board met to discuss the process.':'20.5% premium to VWAP',references,detail_section:'discussion',card_role:meeting?'BOARD_POINT':'EVENT_POINT',term_label:null}],
detail:{discussion:member?[{text:${JSON.stringify(detailText)},references:[member]}]:[],advice:[],decisions:[],terms:[],follow_up:[]},limitations:[]};})};}
if(mode==='invalid-grouping'&&request.output_schema||mode==='invalid-reading'&&!request.output_schema)output={};
fs.writeFileSync(process.argv[process.argv.indexOf('--output-last-message')+1],JSON.stringify(output));
if(mode==='top-error')console.log(JSON.stringify({type:'error',message:'Synthetic failure'}));
for(const row of [{type:'thread.started',thread_id:'offline'},
{type:'item.completed',item:{type:'error',message:'Code Mode is unavailable because code-mode host is disabled. Falling back to direct tools; enable \`features.code_mode_host\` and install \`codex-code-mode-host\`.'}},
{type:'turn.started'},{type:'item.completed',item:{type:'agent_message',text:JSON.stringify(output)}},
{type:'turn.completed',usage:{input_tokens:1,cached_input_tokens:0,cache_write_input_tokens:0,output_tokens:1,reasoning_output_tokens:0}}])console.log(JSON.stringify(row));})();
`, { mode: 0o700 });
    const executable = { path: generationBinary, sha256: sha(fs.readFileSync(generationBinary)) };
    if (heldGroupingProof) {
      const heldCall = await wrapper.freeze({ stage: 'grouping', index: 0, grouping: heldGroupingProof,
        reviewedPackets: [], directory: path.join(heldGroupingProof.directory, 'grouping-0'), executable });
      const openedHeld = await wrapper.reopen(heldCall);
      assert.equal(openedHeld.provider_calls, 0);
      const heldRequest = JSON.parse(fs.readFileSync(path.join(heldCall.directory, 'request.json')));
      assert(heldRequest.records.some(row => row.record_ref.concept_id === 'process.material_event'
        && row.required_unresolved === true));
    }
    const frozenCall = await wrapper.freeze({ stage: 'grouping', index: 0, grouping: groupingProof,
      reviewedPackets: [], directory: path.join(groupingProof.directory, 'grouping-0'), executable });
    const opened = await wrapper.reopen(frozenCall);
    assert.equal(opened.request_id, packet.request.request_id);
    assert.equal(opened.provider_calls, 0);
    const frozen = JSON.parse(fs.readFileSync(path.join(frozenCall.directory, 'frozen.json')));
    assert.equal(frozen.parser_version, 'storylines-codex-cli-jsonl/1.2.0');
    assert.equal(frozen.request_retries, 0);
    assert.equal(frozen.stream_retries, 0);
    const frozenFile = path.join(frozenCall.directory, 'frozen.json'), frozenBytes = fs.readFileSync(frozenFile);
    for (const change of [
      value => { value.parser_version = 'storylines-codex-cli-jsonl/1.1.0'; },
      value => { value.fact_acceptance = true; },
      value => { value.request_retries = 1; }
    ]) {
      const altered = structuredClone(frozen); change(altered);
      fs.writeFileSync(frozenFile, JSON.stringify(altered));
      await assert.rejects(wrapper.reopen({ ...frozenCall, frozenSha256: sha(fs.readFileSync(frozenFile)) }));
      fs.writeFileSync(frozenFile, frozenBytes);
    }
    for (const name of ['request.json', 'model-request.json', 'prompt.txt', 'reference-binding.json']) {
      const file = path.join(frozenCall.directory, name), original = fs.readFileSync(file);
      fs.appendFileSync(file, ' ');
      await assert.rejects(wrapper.reopen(frozenCall), /FROZEN_INPUT_CHANGED/);
      fs.writeFileSync(file, original);
    }
    const binaryBytes = fs.readFileSync(generationBinary);
    fs.appendFileSync(generationBinary, '\n');
    await assert.rejects(wrapper.reopen(frozenCall), /EXECUTABLE_CHANGED/);
    fs.writeFileSync(generationBinary, binaryBytes);
    const groupedOutput = await wrapper.run(frozenCall);
    assert.equal(groupedOutput.parser_version, 'storylines-codex-cli-jsonl/1.2.0');
    assert.equal(groupedOutput.provider_calls, 1);
    await assert.rejects(wrapper.run(frozenCall), /CALL_ALREADY_RESERVED/);
    async function reviewResult(call, output, label) {
      const review = { schema: 'combined-event-grouping-packet-source-review/3',
        validation_id: output.validation.validation_id, request_id: output.request_id,
        reviewer_kind: 'AGENT_SOURCE_REVIEW', provider_run_id: null,
        decisions: output.validation.decision_bindings.map(binding => {
          const decision = output.output.decisions.find(row => row.record_id === binding.record_id);
          return { decision_id: binding.decision_id, state: decision.disposition === 'UNRESOLVED' ? 'UNRESOLVED' : 'SUPPORTED',
            rationale: 'Synthetic test review, not a real source review.', evidence: decision.evidence };
        }), context_edges: [], human_review: 'NOT_REVIEWED', fact_acceptance: false };
      const reviewFile = path.join(root, label + '-review.json');
      fs.writeFileSync(reviewFile, JSON.stringify({ ...review,
        review_id: require('../lib/storylines/phase0-analysis').contentId('combined-event-grouping-packet-source-review', review) }));
      return wrapper.reviewGrouping({ ...call, reviewFile, reviewSha256: sha(fs.readFileSync(reviewFile)) });
    }
    const reviewedPacket = await reviewResult(frozenCall, groupedOutput, 'valid');
    const readingCall = await wrapper.freeze({ stage: 'reading', index: 0, grouping: groupingProof,
      reviewedPackets: [{ directory: reviewedPacket.directory, frozenSha256: reviewedPacket.frozenSha256, reviewSha256: reviewedPacket.reviewSha256 }],
      directory: path.join(groupingProof.directory, 'reading-0'), executable });
    const readingOutput = await wrapper.run(readingCall);
    assert.equal(readingOutput.provider_calls, 1);
    const assembled = await wrapper.assembleReading({ calls: [readingCall], outputDirectory: path.join(root, 'synthetic-reading') });
    assert.equal(assembled.fact_acceptance, false);
    assert.equal(assembled.registration_changes, false);
    assert.equal(assembled.source_semantic_review, 'NOT_PERFORMED_BY_ASSEMBLY');
    if(ownerContext){
      const finalBasis=JSON.parse(fs.readFileSync(path.join(assembled.outputDirectory,'basis.json')));
      const detail=basis.fact_account.records.find(row=>row.record_ref.concept_id==='process.material_event');
      const owners=finalBasis.event_account.events.filter(event=>event.members.some(member=>member.record_ref.record_id===detail.record_ref.record_id));
      assert.equal(owners.length,1);
      const owner=basis.fact_account.records.find(row=>row.record_ref.record_id===owners[0].anchor.record_ref.record_id);
      assert.equal(owner.record.value.meeting_date,'May 13, 2021');
      assert.equal(finalBasis.event_account.events.length,3,'two meetings and one valid calculation, no standalone detail');
      const finalReading=JSON.parse(fs.readFileSync(path.join(assembled.outputDirectory,'reading.json')));
      assert(!JSON.stringify(finalReading).includes('meeting_owner_policy_proof'));
      assert(!JSON.stringify(finalReading).includes('producer_model_run_id'));
      const rendered=finalReading.draft.events.filter(event=>event.detail.discussion.some(row=>row.text===detailText));
      assert.equal(rendered.length,1);
      assert.equal(rendered[0].id,owners[0].event_id);
    }
    await assert.rejects(wrapper.assembleReading({ calls: [], outputDirectory: path.join(root, 'missing-reading') }));
    await assert.rejects(wrapper.assembleReading({ calls: [readingCall, readingCall], outputDirectory: path.join(root, 'duplicate-reading') }),
      /OUTPUT_COVERAGE_INCOMPLETE/);
    for (const mode of ['invalid-grouping', 'top-error', 'invalid-reading']) {
      const another = path.join(root, mode + '-basis');
      await preparePackageGrouping({ ...input, outputDirectory: another });
      const grouping = { directory: another, receiptSha256: sha(fs.readFileSync(path.join(another, 'receipt.json'))) };
      const call = await wrapper.freeze({ stage: 'grouping', index: 0, grouping,
        reviewedPackets: [], directory: path.join(another, 'grouping-0'), executable });
      let target = call;
      if (mode === 'invalid-reading') {
        fs.writeFileSync(responseMode, 'valid');
        const output = await wrapper.run(call), review = await reviewResult(call, output, mode);
        target = await wrapper.freeze({ stage: 'reading', index: 0, grouping,
          reviewedPackets: [{ directory: review.directory, frozenSha256: review.frozenSha256, reviewSha256: review.reviewSha256 }],
          directory: path.join(another, 'reading-0'), executable });
      }
      fs.writeFileSync(responseMode, mode);
      await assert.rejects(wrapper.run(target), mode === 'top-error' ? /TOP_LEVEL_ERROR_REFUSED/
        : /COMBINED_(GROUPING_PACKET|READING_GENERATION)/);
      assert(!fs.existsSync(path.join(target.directory, 'result.json')));
      assert(fs.existsSync(path.join(target.directory, 'failure.json')));
      assert(fs.existsSync(path.join(target.directory, 'final.txt')));
      await assert.rejects(wrapper.run(target), /CALL_ALREADY_RESERVED/);
      if (mode === 'invalid-reading') {
        await assert.rejects(wrapper.assembleReading({ calls: [target], outputDirectory: path.join(root, 'invalid-reading-output') }));
        assert(!fs.existsSync(path.join(root, 'invalid-reading-output')));
      } else {
        await assert.rejects(wrapper.reviewGrouping({ ...target,
          reviewFile: path.join(root, 'valid-review.json'), reviewSha256: sha(fs.readFileSync(path.join(root, 'valid-review.json'))) }));
        assert(!fs.existsSync(path.join(target.directory, 'reviewed-preparation.json')));
      }
    }
  }
  assert.deepEqual(copied.inventory(prepared.directory), before);
  assert.deepEqual(fs.readFileSync(calls), callBytes);
  await assert.rejects(preparePackageGrouping(input), /OUTPUT_EXISTS/);
  const file = path.join(verified.outputDirectory, 'analysis/registered-snapshot.json');
  fs.appendFileSync(file, '\n');
  await assert.rejects(preparePackageGrouping({ ...input, outputDirectory: path.join(root, 'altered') }), /RESULT_PACKAGE/);
  assert(!fs.existsSync(path.join(root, 'altered')));
});
