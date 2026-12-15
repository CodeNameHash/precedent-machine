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

test('portable failed parent conversion and native v2 successor retain package and holds', async t => {
  const executionProfile = 'phase2-meeting-owner-context/2.14', sourceAuditProfile = null, populated = true;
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

  const input = { verificationFile: verified.report_file, verificationSha256: verified.report_sha256,
    frozenSha256: prepared.frozen_sha256, readyReceiptSha256: verified.readyReceiptSha256,
    outputDirectory: path.join(root, 'grouping') };
  await preparePackageGrouping(input);
  const groupingProof = {directory:input.outputDirectory, receiptSha256:sha(fs.readFileSync(path.join(input.outputDirectory,'receipt.json')))};
  const v1 = require('../scripts/experiments/run-package-bound-lawyer-reading.cjs');
  const v2 = require('../scripts/experiments/run-package-bound-lawyer-reading-v2.cjs');
  const conversion = require('../scripts/experiments/package-bound-grouping-conversion.cjs');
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
if(mode==='duplicate'&&request.output_schema){
const anchor=output.decisions.find(row=>row.disposition==='SEPARATE');
const other=output.decisions.find(row=>row.disposition==='SEPARATE'&&row.record_id!==anchor.record_id);
const quote=JSON.parse(JSON.stringify(other.evidence[0]));
anchor.evidence.push(quote);
output.context_edges.push({event_anchor_record_id:anchor.record_id,context_record_id:other.record_id,
evidence:[JSON.parse(JSON.stringify(anchor.evidence[0])),quote],rationale:'Synthetic selected context.'});}
if(mode==='invalid-grouping'&&request.output_schema||mode==='invalid-reading'&&!request.output_schema)output={};
fs.writeFileSync(process.argv[process.argv.indexOf('--output-last-message')+1],JSON.stringify(output));
if(mode==='top-error')console.log(JSON.stringify({type:'error',message:'Synthetic failure'}));
for(const row of [{type:'thread.started',thread_id:'offline'},
{type:'item.completed',item:{type:'error',message:'Code Mode is unavailable because code-mode host is disabled. Falling back to direct tools; enable \`features.code_mode_host\` and install \`codex-code-mode-host\`.'}},
{type:'turn.started'},{type:'item.completed',item:{type:'agent_message',text:JSON.stringify(output)}},
{type:'turn.completed',usage:{input_tokens:1,cached_input_tokens:0,cache_write_input_tokens:0,output_tokens:1,reasoning_output_tokens:0}}])console.log(JSON.stringify(row));})();
`, { mode: 0o700 });
    const executable = { path: generationBinary, sha256: sha(fs.readFileSync(generationBinary)) };

  fs.writeFileSync(responseMode, 'duplicate');
  const call = await v1.freeze({stage:'grouping',index:0,grouping:groupingProof,reviewedPackets:[],
    directory:path.join(groupingProof.directory,'grouping-0'),executable});
  await assert.rejects(v1.run(call), /COMBINED_GROUPING_PACKET_EVIDENCE_INVALID/);
  const parent = {directory:call.directory,frozenSha256:call.frozenSha256};
  const derived = await conversion.derive({parent,outputDirectory:path.join(root,'converted')});
  const checked = await conversion.reopen(derived);
  assert.equal(checked.provider_calls,0);
  assert.equal(checked.conversion.receipt.changes.length,1);
  const held = checked.output.decisions.find(row=>row.disposition==='UNRESOLVED');
  assert(held);
  const review = {schema:'combined-event-grouping-packet-source-review/3',
    validation_id:checked.validation.validation_id,request_id:checked.frozen.request_id,
    reviewer_kind:'AGENT_SOURCE_REVIEW',provider_run_id:null,
    decisions:checked.validation.decision_bindings.map(binding=>{
      const row=checked.output.decisions.find(row=>row.record_id===binding.record_id);
      return {decision_id:binding.decision_id,state:row.disposition==='UNRESOLVED'?'UNRESOLVED':'SUPPORTED',
        rationale:'Synthetic review only.',evidence:row.evidence};
    }),
    context_edges:checked.validation.context_edge_bindings.map(binding=>({
      edge_id:binding.edge_id,state:'SUPPORTED',rationale:'Synthetic review only.'})),
    human_review:'NOT_REVIEWED',fact_acceptance:false};
  const reviewFile=path.join(root,'review.json');
  const reviewValue={...review,review_id:require('../lib/storylines/phase0-analysis').contentId('combined-event-grouping-packet-source-review',review)};
  fs.writeFileSync(reviewFile,JSON.stringify(reviewValue));
  const step=await v2.reviewConverted({directory:derived.directory,receiptSha256:derived.receiptSha256,
    reviewFile,reviewSha256:sha(fs.readFileSync(reviewFile))});
  assert.equal(step.kind,'CONVERTED_V1');
  fs.writeFileSync(responseMode,'valid');
  const next=await v2.freeze({stage:'reading',index:0,grouping:groupingProof,reviewedPackets:[step],
    directory:path.join(groupingProof.directory,'reading-0-v2'),executable});
  const result2=await v2.run(next);
  assert.equal(result2.provider_calls,1);
  const assembled=await v2.assembleReading({calls:[next],outputDirectory:path.join(root,'reading')});
  assert.equal(assembled.fact_acceptance,false);
  assert.equal(fs.existsSync(path.join(call.directory,'result.json')),false);
  fs.writeFileSync(responseMode, 'duplicate');
  const v2Parent = await v2.freeze({stage:'grouping',index:0,grouping:groupingProof,reviewedPackets:[],
    directory:path.join(groupingProof.directory,'grouping-0-v2'),executable});
  await assert.rejects(v2.run(v2Parent), /COMBINED_GROUPING_PACKET_EVIDENCE_INVALID/);
  const derivedV2 = await conversion.derive({parent:{directory:v2Parent.directory,frozenSha256:v2Parent.frozenSha256},
    outputDirectory:path.join(root,'converted-v2')});
  const checkedV2 = await conversion.reopen(derivedV2);
  assert.equal(checkedV2.frozen.schema,'package-bound-lawyer-reading-call/2');
  assert.deepEqual(checkedV2.output,checked.output);
  for (const name of ['failure.json', 'parsed.json', 'final.txt', 'transport.json']) {
    const file = path.join(call.directory, name), before = fs.readFileSync(file);
    try {
      if (name === 'failure.json') {
        const value = JSON.parse(before); value.error = 'OTHER_FAILURE';
        fs.writeFileSync(file, JSON.stringify(value));
      } else if (name === 'transport.json') {
        const value = JSON.parse(before); value.exitSignal = 'SIGTERM';
        fs.writeFileSync(file, JSON.stringify(value));
      } else fs.writeFileSync(file, name === 'parsed.json' ? '{}' : before.toString() + ' changed');
      await assert.rejects(conversion.reopen(derived));
    } finally { fs.writeFileSync(file, before); }
  }
  const nextFrozenFile = path.join(next.directory, 'frozen.json'), nextFrozen = fs.readFileSync(nextFrozenFile);
  try {
    const changed = JSON.parse(nextFrozen);
    changed.reviewedPackets[0].kind = 'NATIVE_V2';
    fs.writeFileSync(nextFrozenFile, JSON.stringify(changed));
    await assert.rejects(v2.reopen({directory:next.directory,frozenSha256:sha(fs.readFileSync(nextFrozenFile))}));
  } finally { fs.writeFileSync(nextFrozenFile, nextFrozen); }
  const receiptFile=path.join(derived.directory,'receipt.json'),original=fs.readFileSync(receiptFile);
  for(const mutate of [
    row=>{row.conversion.output.decisions[0].owner_record_id='changed';},
    row=>{row.conversion.receipt.changes=[];},
    row=>{row.parent_files['failure.json']='0'.repeat(64);}
  ]){
    const row=JSON.parse(original);mutate(row);fs.writeFileSync(receiptFile,JSON.stringify(row));
    await assert.rejects(conversion.reopen({directory:derived.directory,receiptSha256:sha(fs.readFileSync(receiptFile))}));
    fs.writeFileSync(receiptFile,original);
  }
});
