'use strict';
require('../scripts/experiments/run-package-bound-lawyer-reading-v5.cjs');
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), os = require('node:os'), crypto = require('node:crypto');
const { createBackgroundSourceFixture } = require('./helpers/background-section-structure-fixture');
const { buildBackgroundSection } = require('../lib/storylines/background-section-source');
const { createLocalSourceBundle, saveLocalSourceBundle } = require('../lib/storylines/local-source-bundle');
const harness = require('../scripts/experiments/run-local-ordinary-development.cjs');
const { verifyReadyPackage } = require('../scripts/experiments/verify-local-ordinary-ready-package.cjs');
const { preparePackageGrouping, reopenPackageGrouping } = require('../scripts/experiments/prepare-local-ordinary-package-grouping.cjs');
const sha = bytes => crypto.createHash('sha256').update(bytes).digest('hex');

test('portable v5 reuses checked legacy prefixes and preserves complete reading', async t => {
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
  const laterText='On May 14, 2021, the board discussed later process matters.';
  const finalText='On May 15, 2021, the board discussed final process matters.';
  const futureText='On May 16, 2021, the board discussed further process matters.';
  const source = await createBackgroundSourceFixture(populated ? {
    html: require('./helpers/background-section-structure-fixture').defaultHtml()
      .replace('The board met and discussed several paths.', `${good} ${bad} ${contact}${ownerContext?` ${priorMeeting} ${currentMeeting} ${detailText}`:''}</p>\n<p>${laterText}</p>\n<p>${finalText}`)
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
  const extra=Array.from({length:18},(_,i)=>({concept_id:'process.material_event',quotation:laterText,value:{
    actors:['the board'],conditions:[],description:laterText,event_date:'May 14, 2021',relative_time:null,
    subject:'Later process matter '+i,occurrence_scope:'INDIVIDUAL_EVENT',proposal_response_category:null,
    proposal_response_stated_reason:null,meeting_reference:null,related_event_references:[]}}));
  const finalRows=extra.map(row=>({...structuredClone(row),quotation:finalText,value:{...structuredClone(row.value),
    description:finalText,event_date:'May 15, 2021',subject:row.value.subject.replace('Later','Final')}}));
  const futureRows=finalRows.map(row=>({...structuredClone(row),quotation:futureText,value:{...structuredClone(row.value),
    description:futureText,event_date:'May 16, 2021',subject:row.value.subject.replace('Final','Further')}}));
  rows.push(...Array.from({length:12},(_,i)=>({...structuredClone(extra[0]),quotation:detailText,
    value:{...structuredClone(extra[0].value),description:detailText,event_date:'May 13, 2021',subject:'Earlier matter '+i}})));
  [...extra,...finalRows,...futureRows].forEach(row=>{row.field_evidence=Object.fromEntries(Object.keys(row.value).map(key=>[key,{origin:'CURRENT_EVIDENCE',evidence_span_ids:[]}]))});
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
const candidates=request.source_unit?.text.includes(${JSON.stringify(futureText)})?${JSON.stringify(futureRows)}:request.source_unit?.text.includes(${JSON.stringify(finalText)})?${JSON.stringify(finalRows)}:request.source_unit?.text.includes(${JSON.stringify(laterText)})?${JSON.stringify(extra)}:${populated ? JSON.stringify(rows) : '[]'};
const pointers=(value,prefix='')=>value==null?[]:typeof value!=='object'||['CANDIDATE','PRIOR_CONTEXT','SOURCE_ANCHOR'].includes(value.kind)?[prefix||'/']:
Object.entries(value).flatMap(([key,item])=>pointers(item,prefix+'/'+key.replaceAll('~','~0').replaceAll('/','~1')));
const output=request.purpose==='candidate-source-audit'?{
audit_batch_id:request.audit_batch_id,target_process_profile_binding:request.target_process_profile_binding,
findings:request.candidates.map(candidate=>({candidate_id:candidate.candidate_id,
field_support:pointers(candidate.value).map(json_pointer=>({json_pointer,origin:'CANDIDATE_QUOTATION',
citations:[{source_unit_id:candidate.source_unit_id,quotation:candidate.evidence.quotation}]})),source_findings:[],
concept_fit:{state:candidate.concept_id==='contact.event'?'UNCERTAIN':'SUPPORTED',reason:'Synthetic test, no real source conclusion.',
citations:[{source_unit_id:candidate.source_unit_id,quotation:candidate.evidence.quotation}]}})),audit_proposals:[]}
:{candidates:(request.source_unit.text.includes(${JSON.stringify(good)})||request.source_unit.text.includes(${JSON.stringify(laterText)})||request.source_unit.text.includes(${JSON.stringify(finalText)})||request.source_unit.text.includes(${JSON.stringify(futureText)}))?candidates:[],
unresolved_references:[],proposed_coverage:{state:'COMPLETE',concept_ids:(request.source_unit.text.includes(${JSON.stringify(good)})||request.source_unit.text.includes(${JSON.stringify(laterText)})||request.source_unit.text.includes(${JSON.stringify(finalText)})||request.source_unit.text.includes(${JSON.stringify(futureText)}))?[...new Set(candidates.map(row=>row.concept_id))]:[]}};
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
  let batch=1,result=await copied.execute(prepared.directory,prepared.frozen_sha256,batch);
  while(result.result.status!=='READY'&&batch<30){
    const prior=sha(fs.readFileSync(path.join(prepared.directory,'batches',String(batch),'result.json')));
    batch++;result=await copied.execute(prepared.directory,prepared.frozen_sha256,batch,prior);
  }
  assert.equal(result.result.status,'READY');
  const verified = await verifyReadyPackage({ runDirectory: prepared.directory, frozenSha256: prepared.frozen_sha256,
    readyBatch: batch, readyReceiptSha256: sha(fs.readFileSync(path.join(prepared.directory, 'batches',String(batch),'result.json'))),
    outputDirectory: path.join(root, 'package') });

  const input = { verificationFile: verified.report_file, verificationSha256: verified.report_sha256,
    frozenSha256: prepared.frozen_sha256, readyReceiptSha256: verified.readyReceiptSha256,
    outputDirectory: path.join(root, 'grouping') };
  await preparePackageGrouping(input);
  let groupingProof = {directory:input.outputDirectory, receiptSha256:sha(fs.readFileSync(path.join(input.outputDirectory,'receipt.json')))};
  const v1 = require('../scripts/experiments/run-package-bound-lawyer-reading.cjs');
  const v3 = require('../scripts/experiments/run-package-bound-lawyer-reading-v3.cjs');
  const v4=require('../scripts/experiments/run-package-bound-lawyer-reading-v5.cjs');
  const duplicates=require('../scripts/experiments/package-bound-grouping-duplicate-conversion.cjs');
  const duplicates2=require('../scripts/experiments/package-bound-grouping-duplicate-conversion-v2.cjs');
  const bridge=require('../scripts/experiments/package-bound-pending-grouping-bridge.cjs');
  const conversion = require('../scripts/experiments/package-bound-grouping-conversion.cjs');
  const generationBinary = path.join(root, 'synthetic-generation-cli');
    const responseMode = path.join(root, 'synthetic-response-mode');
    const tamperTarget=path.join(root,'synthetic-tamper-target');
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
if(mode==='double-duplicate'&&request.output_schema){
const choices=output.decisions.filter(row=>row.disposition==='SEPARATE');
for(let index=0;index<2;index++){
const anchor=choices[index*2],other=choices[index*2+1],quote=JSON.parse(JSON.stringify(other.evidence[0]));
anchor.evidence.push(quote);output.context_edges.push({event_anchor_record_id:anchor.record_id,
context_record_id:other.record_id,evidence:[JSON.parse(JSON.stringify(anchor.evidence[0])),quote],rationale:'Synthetic selected context.'});
}}
if(mode==='invalid-grouping'&&request.output_schema||mode==='invalid-reading'&&!request.output_schema)output={};
if(mode==='mutate-input')fs.appendFileSync(fs.readFileSync(${JSON.stringify(tamperTarget)},'utf8'),' ');
fs.writeFileSync(process.argv[process.argv.indexOf('--output-last-message')+1],JSON.stringify(output));
if(mode==='top-error')console.log(JSON.stringify({type:'error',message:'Synthetic failure'}));
for(const row of [{type:'thread.started',thread_id:'offline'},
{type:'item.completed',item:{type:'error',message:'Code Mode is unavailable because code-mode host is disabled. Falling back to direct tools; enable \`features.code_mode_host\` and install \`codex-code-mode-host\`.'}},
{type:'turn.started'},{type:'item.completed',item:{type:'agent_message',text:JSON.stringify(output)}},
{type:'turn.completed',usage:{input_tokens:1,cached_input_tokens:0,cache_write_input_tokens:0,output_tokens:1,reasoning_output_tokens:0}}])console.log(JSON.stringify(row));})();
`, { mode: 0o700 });
    const executable = { path: generationBinary, sha256: sha(fs.readFileSync(generationBinary)) };


  const basis=JSON.parse(fs.readFileSync(path.join(input.outputDirectory,'basis.json')));
  const selected=basis.fact_account.records.find(row=>row.record_ref.concept_id==='contact.event');
  const candidate=basis.snapshot.candidates.find(row=>row.candidate_id===selected.record_ref.record_id);
  const unit=basis.snapshot.source_units.find(row=>row.source_unit_id===candidate.source_unit_id);
  const store=require(path.join(prepared.runtime,'lib/storylines/phase1a-store')).createFilePhase1AStore({
    directory:path.join(verified.outputDirectory,'analysis'),readOnly:true});
  const producer=store.listModelRuns(basis.snapshot.analysis_run_id).find(row=>row.model_run_id===candidate.producer_model_run_id);
  const quotation=candidate.evidence.quotation,start=unit.start_byte+Buffer.from(unit.text).indexOf(Buffer.from(quotation));
  const observation={schema:'combined-negative-observations/1',analysis_run_id:basis.snapshot.analysis_run_id,
    analysis_snapshot_id:basis.snapshot.analysis_snapshot_id,source_account_id:basis.fact_account.source_account_id,
    observations:[{record_ref:selected.record_ref,
      selected_value_id:require('../lib/storylines/phase0-analysis').contentId('combined-semantic-selected-value',selected.record.value),
      json_pointers:['/subject'],state:'CONFLICTING',reason:'Synthetic retained uncertainty.',
      original_producer:{model_run_id:producer.model_run_id,request_digest:producer.request_digest,response_digest:producer.response_digest},
      source:{source_unit_id:unit.source_unit_id,document_id:unit.document_id,text_sha256:unit.text_sha256,quotation,
        quotation_sha256:sha(quotation),start_byte:start,end_byte:start+Buffer.byteLength(quotation)}}]};
  const observationFile=path.join(root,'observations.json');fs.writeFileSync(observationFile,JSON.stringify(observation));
  const descriptors=[];
  for(const label of ['old','target']){
    const runtimeDirectory=root+'-'+label+'-runtime';
    t.after(()=>fs.rmSync(runtimeDirectory,{recursive:true,force:true}));
    const downstreamRuntime=require('../scripts/experiments/local-observation-reading-runtime.cjs')
      .freezeObservationReadingRuntime({directory:runtimeDirectory});
    const outputDirectory=path.join(root,label+'-grouping');
    await preparePackageGrouping({...input,outputDirectory,downstreamRuntime,
      observations:{file:observationFile,sha256:sha(fs.readFileSync(observationFile))}});
    descriptors.push({directory:outputDirectory,receiptSha256:sha(fs.readFileSync(path.join(outputDirectory,'receipt.json')))});
  }
  groupingProof=descriptors[0];
  const codeMap=require('../scripts/experiments/immutable-observation-code-map.cjs');
  const oldGroupingReceipt=JSON.parse(fs.readFileSync(path.join(groupingProof.directory,'receipt.json')));
  const mapped=codeMap.prepareCodeMap(oldGroupingReceipt);
  const key=Object.keys(mapped.mapping).find(file=>file.endsWith('/lib/server/combined-event-account.js'));
  assert(key);
  const changedMap=structuredClone(mapped);changedMap.mapping[key]=changedMap.mapping[key].replace('-old-runtime/','-target-runtime/');
  assert.throws(()=>codeMap.verifyCodeMap(changedMap),/HISTORICAL_MAP_CHANGED/);
  const validatorSnapshot=codeMap.freezeValidatorSnapshot({grouping:groupingProof,
    directory:path.join(root,'historical-validator')});
  const snapshotMap=codeMap.prepareCodeMap(oldGroupingReceipt,validatorSnapshot);
  assert.deepEqual(snapshotMap.files,mapped.files);
  assert.notEqual(snapshotMap.mapping[key],mapped.mapping[key]);
  const snapshotCode=snapshotMap.mapping[key],snapshotBytes=fs.readFileSync(snapshotCode);
  try {fs.appendFileSync(snapshotCode,'\n');assert.throws(()=>codeMap.verifyCodeMap(snapshotMap),/HISTORICAL_BYTES_CHANGED/);}
  finally {fs.writeFileSync(snapshotCode,snapshotBytes);}
  const extraFile=path.join(validatorSnapshot.directory,'extra.js');fs.writeFileSync(extraFile,'unexpected');
  assert.throws(()=>codeMap.verifyCodeMap(snapshotMap),/HISTORICAL_SNAPSHOT_EXTRA_FILES/);fs.unlinkSync(extraFile);
  const frozenCode=mapped.mapping[key],frozenCodeBytes=fs.readFileSync(frozenCode);
  try {fs.appendFileSync(frozenCode,'\n');assert.throws(()=>codeMap.verifyCodeMap(mapped),/READING_RUNTIME_CODE_CHANGED/);}
  finally {fs.writeFileSync(frozenCode,frozenCodeBytes);}
  assert.equal(JSON.parse(fs.readFileSync(path.join(groupingProof.directory,'plan.json'))).packets.filter(row=>row.input.owned_record_ids.length).length,3);
  fs.writeFileSync(responseMode,'duplicate');
  const call=await v1.freeze({stage:'grouping',index:0,grouping:groupingProof,reviewedPackets:[],
    directory:path.join(groupingProof.directory,'grouping-0'),executable});
  await assert.rejects(v1.run(call),/COMBINED_GROUPING_PACKET_EVIDENCE_INVALID/);
  const converted=await conversion.derive({parent:{directory:call.directory,frozenSha256:call.frozenSha256},
    outputDirectory:path.join(root,'converted')});
  const checked=await conversion.reopen(converted);
  const review={schema:'combined-event-grouping-packet-source-review/3',validation_id:checked.validation.validation_id,
    request_id:checked.frozen.request_id,reviewer_kind:'AGENT_SOURCE_REVIEW',provider_run_id:null,
    decisions:checked.validation.decision_bindings.map(binding=>{
      const row=checked.output.decisions.find(row=>row.record_id===binding.record_id);
      return {decision_id:binding.decision_id,state:row.disposition==='UNRESOLVED'?'UNRESOLVED':'SUPPORTED',
        rationale:'Synthetic review only.',evidence:row.evidence};}),
    context_edges:checked.validation.context_edge_bindings.map(binding=>({edge_id:binding.edge_id,state:'SUPPORTED',rationale:'Synthetic context.'})),
    human_review:'NOT_REVIEWED',fact_acceptance:false};
  const reviewFile=path.join(root,'review.json');
  fs.writeFileSync(reviewFile,JSON.stringify({...review,
    review_id:require('../lib/storylines/phase0-analysis').contentId('combined-event-grouping-packet-source-review',review)}));
  const derived=await bridge.derive({conversion:{directory:converted.directory,receiptSha256:converted.receiptSha256,validatorSnapshot},
    targetGrouping:descriptors[1],sourceReview:{file:reviewFile,sha256:sha(fs.readFileSync(reviewFile))},
    outputDirectory:path.join(root,'bridge')});
  const reopened=await bridge.reopen(derived);
  assert.deepEqual(reopened.output,checked.output);
  assert.equal(reopened.preparation.event_account.pending_record_ids.length,36);
  const next=await v3.freeze({stage:'grouping',index:1,grouping:descriptors[1],reviewedPackets:[derived],
    directory:path.join(descriptors[1].directory,'grouping-1-v3'),executable});
  assert.equal((await v3.reopen(next)).provider_calls,0);
  assert.equal(fs.existsSync(path.join(next.directory,'reservation.json')),false);
  await assert.rejects(v3.freeze({stage:'reading',index:0,grouping:descriptors[1],reviewedPackets:[derived],
    directory:path.join(descriptors[1].directory,'reading-0-v3'),executable}),/GROUPING_INCOMPLETE/);
  fs.writeFileSync(responseMode,'double-duplicate');
  await assert.rejects(v3.run(next),/COMBINED_GROUPING_PACKET_EVIDENCE_INVALID/);
  const failedBefore=fs.readFileSync(path.join(next.directory,'failure.json'));
  const convertedNext=await duplicates.derive({parent:{directory:next.directory,frozenSha256:next.frozenSha256},
    outputDirectory:path.join(root,'converted-next')});
  const nextOutput=await duplicates.reopen(convertedNext);
  assert.equal(nextOutput.conversion.receipt.changes.length,2);
  const makeReview=output=>{const body={schema:'combined-event-grouping-packet-source-review/3',
    validation_id:output.validation.validation_id,request_id:output.prepared.request.request_id,
    reviewer_kind:'AGENT_SOURCE_REVIEW',provider_run_id:null,
    decisions:output.validation.decision_bindings.map(binding=>{const row=output.output.decisions.find(r=>r.record_id===binding.record_id);
      return {decision_id:binding.decision_id,state:row.disposition==='UNRESOLVED'?'UNRESOLVED':'SUPPORTED',
        rationale:'Synthetic review only.',evidence:row.evidence};}),
    context_edges:output.validation.context_edge_bindings.map(binding=>({edge_id:binding.edge_id,state:'SUPPORTED',
      rationale:'Synthetic selected context only.'})),human_review:'NOT_REVIEWED',fact_acceptance:false};
    return {...body,review_id:require('../lib/storylines/phase0-analysis').contentId('combined-event-grouping-packet-source-review',body)};};
  const nextReviewFile=path.join(root,'next-review.json');fs.writeFileSync(nextReviewFile,JSON.stringify(makeReview(nextOutput)));
  const nextStep=await duplicates.review({directory:convertedNext.directory,receiptSha256:convertedNext.receiptSha256,
    reviewFile:nextReviewFile,reviewSha256:sha(fs.readFileSync(nextReviewFile))});
  const steps=[derived,nextStep];
  const third=await v4.freeze({stage:'grouping',index:2,grouping:descriptors[1],reviewedPackets:steps,
    directory:path.join(descriptors[1].directory,'grouping-2-v5'),executable});
  assert.equal((await v4.reopen(third)).provider_calls,0);
  fs.writeFileSync(responseMode,'double-duplicate');
  await assert.rejects(v4.run(third),/COMBINED_GROUPING_PACKET_EVIDENCE_INVALID/);
  const thirdFailure=fs.readFileSync(path.join(third.directory,'failure.json'));
  const thirdConversion=await duplicates2.derive({parent:{directory:third.directory,frozenSha256:third.frozenSha256},
    outputDirectory:path.join(root,'converted-v5')});
  const thirdOutput=await duplicates2.reopen(thirdConversion);
  assert.equal(thirdOutput.conversion.receipt.changes.length,2);
  const thirdReviewFile=path.join(root,'third-review.json');
  fs.writeFileSync(thirdReviewFile,JSON.stringify(makeReview(thirdOutput)));
  const thirdStep=await duplicates2.review({directory:thirdConversion.directory,receiptSha256:thirdConversion.receiptSha256,
    reviewFile:thirdReviewFile,reviewSha256:sha(fs.readFileSync(thirdReviewFile))});
  steps.push(thirdStep);
  fs.writeFileSync(responseMode,'valid');
  const reading=await v4.freeze({stage:'reading',index:0,grouping:descriptors[1],reviewedPackets:steps,
    directory:path.join(descriptors[1].directory,'reading-0-v5'),executable});
  const readingPrepared=JSON.parse(fs.readFileSync(path.join(reading.directory,'prepared.json')));
  assert.equal(readingPrepared.binding.event_account_id,readingPrepared.preparation.event_account.event_account_id);
  assert.equal(readingPrepared.preparation.schema,'verified-selected-ownership-replay/1');
  assert.equal((readingPrepared.preparation.event_account.pending_record_ids||[]).length,0);
  const pristineReading=Object.fromEntries(fs.readdirSync(reading.directory).map(name=>[name,fs.readFileSync(path.join(reading.directory,name))]));
  const readingCalls=[reading];await v4.run(reading);
  for(let index=1;index<readingPrepared.requests.length;index++){
    const item=await v4.freeze({stage:'reading',index,grouping:descriptors[1],reviewedPackets:steps,
      directory:path.join(descriptors[1].directory,`reading-${index}-v5`),executable});
    await v4.run(item);readingCalls.push(item);
  }
  const assembled=await v4.assembleReading({calls:readingCalls,outputDirectory:path.join(root,'final-reading')});
  assert.equal(assembled.fact_acceptance,false);
  assert.deepEqual(fs.readFileSync(path.join(next.directory,'failure.json')),failedBefore);
  assert.equal(fs.existsSync(path.join(next.directory,'result.json')),false);
  assert.deepEqual(fs.readFileSync(path.join(third.directory,'failure.json')),thirdFailure);
  assert.equal(fs.existsSync(path.join(third.directory,'result.json')),false);
  assert(readingCalls.length>1);
  const firstResult=path.join(reading.directory,'result.json'),resultBefore=fs.readFileSync(firstResult);
  const laterInput=path.join(readingCalls[1].directory,'prepared.json');
  fs.utimesSync(laterInput,new Date(0),fs.statSync(laterInput).mtime);
  const watcher=require('node:child_process').spawn(process.execPath,['-e',`
    const fs=require('node:fs');const timer=setInterval(()=>{
      if(fs.statSync(process.argv[1]).atimeMs>1000){fs.appendFileSync(process.argv[2],' ');clearInterval(timer);process.exit(0);}
    },5);setTimeout(()=>process.exit(2),120000);process.send('ready');`,laterInput,firstResult],
    {stdio:['ignore','ignore','pipe','ipc']});
  const watcherExit=new Promise(resolve=>watcher.on('exit',resolve));
  await new Promise(resolve=>watcher.once('message',resolve));
  await assert.rejects(v4.assembleReading({calls:readingCalls,outputDirectory:path.join(root,'mutated-reading')}),/SESSION_INPUT_CHANGED/);
  assert.equal(await watcherExit,0);assert(!fs.existsSync(path.join(root,'mutated-reading')));
  fs.writeFileSync(firstResult,resultBefore);
  // Independent synthetic pre-transport state, not an operational retry of a failed call.
  const passedDirectory=reading.directory+'-passed';fs.renameSync(reading.directory,passedDirectory);
  fs.mkdirSync(reading.directory,{mode:0o700});
  for(const [name,bytes]of Object.entries(pristineReading))fs.writeFileSync(path.join(reading.directory,name),bytes);
  const priorReview=path.join(thirdStep.directory,'source-review.json'),reviewBefore=fs.readFileSync(priorReview);
  fs.writeFileSync(tamperTarget,priorReview);fs.writeFileSync(responseMode,'mutate-input');
  await assert.rejects(v4.run(reading),/SESSION_INPUT_CHANGED/);
  assert(!fs.existsSync(path.join(reading.directory,'result.json')));
  const journalFile=fs.readdirSync(path.join(reading.directory,'journal'))[0];
  const journal=JSON.parse(fs.readFileSync(path.join(reading.directory,'journal',journalFile)));
  assert(!JSON.stringify(journal).includes('"state":"ACCEPTED"'));
  fs.writeFileSync(priorReview,reviewBefore);
  fs.renameSync(reading.directory,reading.directory+'-negative-transport');
  fs.renameSync(passedDirectory,reading.directory);
});
