'use strict';
const test = require('node:test'), assert = require('node:assert/strict'), crypto = require('node:crypto');
const { contentId } = require('../lib/storylines/phase0-analysis');
const { verifyQuotation, createRevisionId } = require('../lib/storylines/phase1a-analysis');
const { modelRequestDigest } = require('../lib/storylines/phase1a-model-provider');
const audit = require('../lib/storylines/phase1c-candidate-source-audit');
const { prepareProspectiveAuditProposalCorrection: prepare } = require('../lib/server/prospective-audit-proposal-correction');
const seal = (kind, body, key) => ({ [key]: contentId(kind, body), ...body });
function fixture(mutate = () => {}, proseSupport = true, incompleteOriginal = false) {
  const profile = require('../lib/storylines/phase2-dedicated-meeting-owner-profile').DEDICATED_MEETING_OWNER_PROCESS_PROFILE;
  const text = 'On October 28, Adviser delivered its oral opinion to Board that the consideration was fair financially, subject to assumptions, subsequently confirmed in writing. Adviser also advised Board on the transaction, without stated substance or date. Parties conducted diligence over this period, without a stated count.';
  const unit = { document_id: 'a'.repeat(64), start_byte: 0, end_byte: Buffer.byteLength(text), text,
    text_sha256: crypto.createHash('sha256').update(text).digest('hex') };
  unit.source_unit_id = 'source-unit:' + crypto.createHash('sha256').update(`${unit.document_id}:0:${unit.end_byte}`).digest('hex');
  const value = { opinion_date: 'October 28', relative_time: null, adviser: 'Adviser', recipient: 'Board',
    subject: 'Consideration', disclosed_conclusion: 'Fair financially', opinion_form: 'ORAL_CONFIRMED_IN_WRITING',
    written_opinion_date: null, delivery_state: 'EXPRESSLY_DELIVERED', qualifications: [], advice_reference: null };
  const fullValue = structuredClone(value);
  if (incompleteOriginal) Object.assign(value, { opinion_date: null, recipient: null, opinion_form: null,
    disclosed_conclusion: 'Consideration received was fair' });
  const cb = { concept_id: 'adviser.opinion', value, document_id: unit.document_id,
    source_unit_id: unit.source_unit_id, evidence: verifyQuotation(unit, text), producer_model_run_id: 'model-run:original',
    extraction_profile_id: profile.profile_id, extraction_profile_version: profile.version };
  const candidate = { ...cb, candidate_id: contentId('candidate', cb), disposition: 'review_queue', review_state: 'PROPOSED',
    route_provenance: { model_run_id: cb.producer_model_run_id } };
  const revision = { candidate_id: candidate.candidate_id, occurrence_id: 'occurrence:synthetic', proposed_value: value,
    disposition: 'review_queue', review_state: 'PROPOSED', revision_id: createRevisionId(candidate, 'occurrence:synthetic') };
  const section_manifest = seal('ordered-section-manifest', { units: [{ sequence_index: 0,
    source_unit_id: unit.source_unit_id, document_id: unit.document_id, start_byte: 0,
    end_byte: unit.end_byte, text_sha256: unit.text_sha256 }] }, 'section_manifest_id');
  const original_model_records = proseSupport ? [require('../lib/storylines/phase1a-analysis').createCompletedModelRunRecord({
    analysis_run_id: 'analysis-run:'+'b'.repeat(64), purpose: 'source-unit-extraction',
    request: { purpose: 'source-unit-extraction', source_unit: unit, extraction_profile: profile,
      section_manifest_id: section_manifest.section_manifest_id },
    response: { provider: 'offline-test', model: 'fixture', parameters: {}, usage: { input_tokens: 0, output_tokens: 0, cost_usd: 0 },
      output: { candidates: [{ concept_id: candidate.concept_id, value }], unresolved_references: [] } },
    prompt_template_digest: 'fixture', extraction_profile_version: profile.version,
    source_unit_digest: unit.text_sha256, started_at_ms: 0, completed_at_ms: 1
  })] : undefined;
  const snapshot = seal('analysis-snapshot', { analysis_run_id: 'analysis-run:'+'b'.repeat(64), extraction_profile: profile,
    source_units: [unit], candidates: [candidate], revisions: [revision], section_manifest,
    ...(proseSupport ? { model_runs: original_model_records.map(({model_run_id, purpose, request_digest, response_digest}) =>
      ({ model_run_id, purpose, request_digest, response_digest })) } : {}) }, 'analysis_snapshot_id');
  const ap = proseSupport ? audit.PHASE2_PROSE_SUPPORT_SOURCE_AUDIT_PROFILE : audit.PHASE2_CONCEPT_FIT_SOURCE_AUDIT_PROFILE;
  const [batch] = audit.planCandidateSourceAuditBatches({ analysis_snapshot: snapshot, profile: ap, target_candidate_ids: [candidate.candidate_id],
    original_model_records,
    rendered_prompt_byte_count: b => require('../lib/storylines/phase1c-candidate-source-audit-runner')
      .candidateSourceAuditRenderedPromptByteCount({ analysis_snapshot: snapshot, profile: ap, batch: b }) });
  const citations = [{ source_unit_id: unit.source_unit_id, quotation: text }];
  const rows = v => audit.candidateSourceAuditValuePointers(v).map(json_pointer => ({ json_pointer, origin: 'CANDIDATE_QUOTATION', citations }));
  const proposed_value = { ...fullValue, qualifications: ['Subject to assumptions'] };
  const output = { audit_batch_id: batch.audit_batch_id, target_process_profile_binding: batch.target_process_profile_binding,
    findings: [{ candidate_id: candidate.candidate_id, field_support: rows(value), source_findings: [],
      concept_fit: { state: 'SUPPORTED', reason: 'Express oral opinion with later written confirmation.', citations } }],
    audit_proposals: [{ proposal_kind: 'NORMALISED_CANDIDATE_VALUE', candidate_id: candidate.candidate_id,
      proposed_value, field_support: rows(proposed_value), consideration_components: [] }] };
  mutate(output);
  if (incompleteOriginal) Object.assign(output.findings[0].field_support.find(row => row.json_pointer === '/disclosed_conclusion'),
    { origin: 'UNSUPPORTED', citations: [] });
  const prior_audit = audit.buildCandidateSourceAuditBundle({ analysis_snapshot: snapshot, batches: [batch], outputs: [output],
    profile: ap, original_model_records, rendered_prompt_byte_count: b => require('../lib/storylines/phase1c-candidate-source-audit-runner')
      .candidateSourceAuditRenderedPromptByteCount({ analysis_snapshot: snapshot, profile: ap, batch: b }) });
  const request = { purpose: 'candidate-source-audit', source_audit_profile: ap,
    prompt: proseSupport ? require('../lib/storylines/phase1c-candidate-source-audit').PROSE_SUPPORT_SOURCE_AUDIT_PROMPT
      : require('../lib/storylines/phase1c-candidate-source-audit-runner').SOURCE_AUDIT_PROMPT,
    target_scope: prior_audit.target_scope, base_analysis_snapshot_id: snapshot.analysis_snapshot_id,
    base_analysis_snapshot_digest: prior_audit.base_analysis_snapshot_digest, ...batch };
  request.request_digest = modelRequestDigest(request);
  const raw_response = { provider: 'offline-test', model: 'fixture', output };
  const model_run = seal('candidate-source-audit-model-run', { status: 'COMPLETED', audit_batch_id: batch.audit_batch_id,
    request, request_digest: request.request_digest, raw_response, response_digest: contentId('model-response', raw_response) }, 'model_run_id');
  return { snapshot, prior_audit, model_run, candidate_id: candidate.candidate_id, revision_id: revision.revision_id,
    proposal_id: prior_audit.audit_proposals[0].audit_proposal_id,
    target_profile: require('../lib/storylines/phase2-oral-confirmation-profile').ORAL_CONFIRMATION_PROCESS_PROFILE,
    ...(proseSupport ? { original_model_records } : {}) };
}

function consumerFixture() {
  const seed = fixture(), snapshot = structuredClone(seed.snapshot), unit = snapshot.source_units[0];
  const first = snapshot.candidates[0];
  const secondBody = { ...first, value: { ...first.value, recipient: null, opinion_date: null,
    opinion_form: null, disclosed_conclusion: 'Consideration received was fair' } };
  delete secondBody.candidate_id;
  const candidateId = value => contentId('candidate', Object.fromEntries(Object.entries(value)
    .filter(([key]) => !['disposition', 'review_state', 'route_provenance'].includes(key))));
  const second = { ...secondBody, candidate_id: candidateId(secondBody) };
  const otherBody = { ...first, concept_id: 'contact.event', value: {
    contact_date: 'October 28', relative_time: null, actors: ['Adviser', 'Board'],
    contact_form: 'Oral presentation', subject: 'Opinion presentation', conditions: [], related_event_references: [] } };
  delete otherBody.candidate_id;
  const other = { ...otherBody, candidate_id: candidateId(otherBody) };
  snapshot.candidates = [first, second, other];
  const addCandidate = (concept_id,value) => {
    const body={...otherBody,concept_id,value};
    const candidate={...body,candidate_id:candidateId(body)};
    snapshot.candidates.push(candidate);return candidate;
  };
  for(let index=0;index<11;index++)addCandidate('contact.event',{...other.value,subject:`Unassigned synthetic contact ${index}`});
  addCandidate('adviser.advice',{advice_date:null,relative_time:null,adviser:'Adviser',recipient:'Board',
    subject:'Transaction',disclosed_substance:null,meeting_reference:null,substance_disclosure:'ADVICE_REPORTED_ONLY',
    occurrence_scope:'INDIVIDUAL_EVENT',attribution_mode:'ADVISER_ONLY',joint_attributors:[]});
  addCandidate('process.aggregate_activity',{activity_kind:'DILIGENCE',activity_description:'Parties conducted diligence',
    reported_count:null,count_unit:'OTHER',count_qualifier:'UNKNOWN',period:'Over this period',known_participants:[],conditions:[]});
  const heldIds=new Set(Array.from({length:4},(_,index)=>addCandidate('contact.event',
    {...other.value,subject:`Missing selected evidence ${index}`}).candidate_id));
  for(const candidate of snapshot.candidates.filter(c=>heldIds.has(c.candidate_id))) {
    candidate.evidence=verifyQuotation(unit,'Parties conducted diligence');
    delete candidate.candidate_id;
    candidate.candidate_id=candidateId(candidate);
  }
  snapshot.revisions = snapshot.candidates.map(candidate => {
    const occurrence_id = contentId('occurrence', { candidate_id: candidate.candidate_id });
    return { candidate_id: candidate.candidate_id, occurrence_id, proposed_value: candidate.value,
      evidence_span_id: candidate.evidence.evidence_span_id,
      disposition: 'review_queue', review_state: 'PROPOSED', revision_id: createRevisionId(candidate, occurrence_id) };
  });
  snapshot.transaction_id = contentId('transaction', { fixture: 'opinion-consumer' });
  snapshot.documents = [{ document_id: unit.document_id, canonical_sha256: unit.text_sha256,
    canonical_byte_derivation: { canonical_byte_length: Buffer.byteLength(unit.text) } }];
  const range = { range_id: 'range:background', range_key: 'BACKGROUND', scope_role: 'BACKGROUND',
    start_byte: 0, end_byte: unit.end_byte, text_sha256: unit.text_sha256 };
  const { section_manifest_id, ...manifest } = snapshot.section_manifest;
  Object.assign(manifest, { document_id: unit.document_id, ranges: [range],
    source_scope: { state: 'SELECTED_RANGES_ONLY', whole_document_complete: false, selected_range_ids: [range.range_id] },
    unit_provenance: [{ source_unit_id: unit.source_unit_id,
      range_ref: { range_id: range.range_id, range_key: 'BACKGROUND', scope_role: 'BACKGROUND' } }] });
  snapshot.section_manifest = seal('ordered-section-manifest', manifest, 'section_manifest_id');
  snapshot.source_scope = { state: 'PARTIAL', basis: 'SELECTED_STRUCTURAL_RANGES', whole_filing_complete: false,
    document_id: unit.document_id, selected_source_unit_ids: [unit.source_unit_id], selected_ranges: [range] };
  const original = seed.original_model_records[0];
  const original_model_records = [require('../lib/storylines/phase1a-analysis').createCompletedModelRunRecord({
    analysis_run_id: snapshot.analysis_run_id, purpose: original.purpose,
    request: { ...original.request, request_digest: undefined, section_manifest_id: snapshot.section_manifest.section_manifest_id },
    response: { ...original.response, output: { candidates: snapshot.candidates.map(c => ({ concept_id: c.concept_id, value: c.value })), unresolved_references: [] } },
    prompt_template_digest: original.prompt_template_digest, extraction_profile_version: snapshot.extraction_profile.version,
    source_unit_digest: unit.text_sha256, started_at_ms: 0, completed_at_ms: 1
  })];
  delete original_model_records[0].request.request_digest;
  snapshot.model_runs = original_model_records.map(({model_run_id, purpose, request_digest, response_digest}) =>
    ({ model_run_id, purpose, request_digest, response_digest }));
  delete snapshot.analysis_snapshot_id;
  snapshot.analysis_snapshot_id = contentId('analysis-snapshot', snapshot);
  const profile = audit.PHASE2_PROSE_SUPPORT_SOURCE_AUDIT_PROFILE;
  const runner = require('../lib/storylines/phase1c-candidate-source-audit-runner');
  const rendered_prompt_byte_count = batch => runner.candidateSourceAuditRenderedPromptByteCount({ analysis_snapshot: snapshot, profile, batch });
  const batches = audit.planCandidateSourceAuditBatches({ analysis_snapshot: snapshot, profile, original_model_records,
    target_candidate_ids: snapshot.candidates.map(c => c.candidate_id), rendered_prompt_byte_count });
  const batch = batches[0], citations = [{ source_unit_id: unit.source_unit_id, quotation: unit.text }];
  const support = value => audit.candidateSourceAuditValuePointers(value).map(json_pointer => ({ json_pointer, origin: 'CANDIDATE_QUOTATION', citations }));
  const proposed = seed.prior_audit.audit_proposals[0].proposed_value;
  const output = { audit_batch_id: batch.audit_batch_id, target_process_profile_binding: batch.target_process_profile_binding,
    findings: snapshot.candidates.map(c => ({ candidate_id: c.candidate_id, source_findings: [],
      field_support: support(c.value).map(row => c === second && row.json_pointer === '/disclosed_conclusion'
        ? { ...row, origin: 'UNSUPPORTED', citations: [] } : row),
      concept_fit: { state: 'SUPPORTED', reason: 'Synthetic source review.', citations } })),
    audit_proposals: [first, second].map(c => ({ proposal_kind: 'NORMALISED_CANDIDATE_VALUE',
      candidate_id: c.candidate_id, proposed_value: structuredClone(proposed),
      field_support: support(proposed), consideration_components: [] })) };
  const outputs=batches.map(b=>({...output,audit_batch_id:b.audit_batch_id,target_process_profile_binding:b.target_process_profile_binding,
    findings:output.findings.filter(f=>b.target_candidate_ids.includes(f.candidate_id)),
    audit_proposals:output.audit_proposals.filter(p=>b.target_candidate_ids.includes(p.candidate_id))}));
  const prior_audit = audit.buildCandidateSourceAuditBundle({ analysis_snapshot: snapshot, profile, batches, outputs,
    original_model_records, rendered_prompt_byte_count });
  const modelRuns=batches.map((b,index)=>{
    const request=runner.buildCandidateSourceAuditRequest({analysis_snapshot:snapshot,profile,batch:b});
    const raw_response={provider:'offline-test',model:'fixture',output:outputs[index]};
    return seal('candidate-source-audit-model-run',{status:'COMPLETED',audit_batch_id:b.audit_batch_id,request,
      request_digest:request.request_digest,raw_response,response_digest:contentId('model-response',raw_response)},'model_run_id');
  });
  const inputs = [first, second].map(c => ({ snapshot, prior_audit,
    model_run:modelRuns.find(r=>r.raw_response.output.audit_proposals.some(p=>p.candidate_id===c.candidate_id)),original_model_records,
    candidate_id: c.candidate_id, revision_id: snapshot.revisions.find(r => r.candidate_id === c.candidate_id).revision_id,
    proposal_id: prior_audit.audit_proposals.find(p => p.candidate_id === c.candidate_id).audit_proposal_id,
    target_profile: seed.target_profile }));
  const read_scope = { schema: 'storylines-read-scope/1.0.0', scope_kind: 'ANALYSIS_RUN',
    read_scope: { analysis_run_id: snapshot.analysis_run_id }, transaction_id: snapshot.transaction_id,
    analysis_snapshot_id: snapshot.analysis_snapshot_id, status: 'ready', release: null, facts: [],
    proposals: snapshot.candidates.map(c => ({ candidate_id: c.candidate_id, concept_id: c.concept_id, value: c.value,
      disposition: c.disposition, review_state: c.review_state, evidence_span_ids: [c.evidence.evidence_span_id],
      revisions: snapshot.revisions.filter(r => r.candidate_id === c.candidate_id) })) };
  const base_input = { snapshot, read_scope, canonical_bytes: Buffer.from(unit.text),
    background_scope: require('../lib/storylines/ordinary-background-record-scope').classifyOrdinaryBackgroundRecordScope({ analysis_snapshot: snapshot }),
    evidence_catalog: [{ ...first.evidence, schema: 'storylines-scoped-evidence/1.0.0', read_scope: read_scope.read_scope }] };
  return { inputs, base_input, unrelated_id: other.candidate_id };
}


const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const corrections=require('../lib/server/draft-correction-selection');
const {createCombinedEventAccount}=require('../lib/server/combined-event-account');
const {buildCombinedReadingGenerationRequest,OUTPUT_SCHEMA}=require('../lib/server/combined-reading-generation');
const {createCombinedGeneratedReading}=require('../lib/server/combined-generated-reading-adapter');
const {freezeRequest,run}=require('../scripts/experiments/run-combined-reading-generation.cjs');

function correctedFixture() {
  const {inputs,base_input}=consumerFixture();
  const selections=inputs.map(input=>{
    const correction=prepare(input);
    const source_review={version:'ordered-source-repair-review/1',state:'SOURCE_REVIEWED_NOT_ACCEPTED',
      correction_id:correction.correction_id,request_digest:correction.request_digest,response_digest:correction.response_digest,
      reviewed_operations:[{candidate_id:input.candidate_id,field:'prospective_audit_proposal',status:'SOURCE_SUPPORTED',
        evidence_span_ids:correction.evidence.map(e=>e.evidence_span_id),explanation:'Independent synthetic whole-value review.'}],
      reviewer_kind:'INDEPENDENT_AGENT_SOURCE_REVIEW',human_acceptance:false,publication:false};
    return corrections.prepareDraftCorrectionSelection({snapshot:input.snapshot,correction,source_review,
      expected_review_id:contentId('draft-correction-source-review',source_review)});
  });
  const input={base_input,selections,source_review_ids:selections.map(s=>s.source_review_id)};
  const applied=corrections.applyDraftCorrectionSelections(input);
  const draft_correction_input=corrections.createDraftCorrectionContext(input);
  assert.deepEqual(corrections.verifiedDraftCorrectionApplication(applied.fact_account,draft_correction_input),applied);
  const {source_account,fact_account}=applied;
  const opinions=fact_account.records.filter(r=>r.record_ref.concept_id!=='contact.event');
  const ref=row=>({record_ref:row.record_ref,evidence_span_ids:row.selected_evidence_span_ids});
  const event_account=createCombinedEventAccount({source_account,fact_account,draft_correction_input,
    event_draft:{fact_account_id:fact_account.account_id,events:opinions.map(row=>({anchor:ref(row),members:[],context:[],claims:[]}))}});
  const request=buildCombinedReadingGenerationRequest({source_account,fact_account,event_account,
    source_units:base_input.snapshot.source_units,canonical_bytes:base_input.canonical_bytes,event_ids:event_account.events.map(e=>e.event_id)});
  const reference=ref(opinions[0]);
  const output={schema:OUTPUT_SCHEMA,request_id:request.request_id,proposed_claims:[{
    event_id:request.event_ids[0],title:{text:'Adviser delivers oral opinion',references:[reference]},
    summary:[{text:'Adviser found the consideration fair financially, subject to assumptions.',references:[reference],
      detail_section:'advice',card_role:'EVENT_POINT',term_label:null}],
    detail:{discussion:[],advice:[{text:'The oral opinion was subsequently confirmed in writing; the written date is not stated.',references:[reference]}],decisions:[],terms:[],follow_up:[]},limitations:['Written confirmation date is not stated.']}]};
  const opinionClaim=output.proposed_claims[0];
  output.proposed_claims=opinions.map(row=>{
    const reference=ref(row),references=[reference];
    if(row.record_ref.concept_id==='adviser.opinion')return {...structuredClone(opinionClaim),event_id:row.record_ref.occurrence_id,
      title:{...opinionClaim.title,references},summary:opinionClaim.summary.map(c=>({...c,references})),
      detail:{...opinionClaim.detail,advice:opinionClaim.detail.advice.map(c=>({...c,references}))}};
    const advice=row.record_ref.concept_id==='adviser.advice';
    return {event_id:row.record_ref.occurrence_id,title:{text:advice?'Adviser advises Board':'Parties conduct diligence',references},
      summary:[{text:advice?'Advice was reported without its substance or date.':'Diligence took place over the stated period; its count is unknown.',
        references,detail_section:advice?'advice':'discussion',card_role:'EVENT_POINT',term_label:null}],
      detail:{discussion:[],advice:[],decisions:[],terms:[],follow_up:[]},limitations:[advice?'Advice substance and date are not stated.':'Activity count is not stated.']};
  });
  return {source_account,fact_account,event_account,draft_correction_input,request,output,base_input};
}

function responseTransport(output,onDispatch=()=>{}) {
  return async invocation=>{
    onDispatch();const final=JSON.stringify(output);
    fs.writeFileSync(invocation.args[invocation.args.indexOf('--output-last-message')+1],final);
    return {exitCode:0,exitSignal:null,stderr:'',stdout:[{type:'thread.started',thread_id:'synthetic'},
      {type:'turn.started'},{type:'item.completed',item:{type:'agent_message',text:final}},
      {type:'turn.completed',usage:{input_tokens:10,cached_input_tokens:0,cache_write_input_tokens:0,output_tokens:5,reasoning_output_tokens:0}}].map(JSON.stringify).join('\n')};
  };
}

test('generic runner validates a synthetic response and assembles selected corrections with a real context',async t=>{
  const f=correctedFixture(),before=structuredClone({facts:f.fact_account,source:f.source_account,events:f.event_account});
  const parent=fs.mkdtempSync(path.join(os.tmpdir(),'corrected-reading-integration-'));
  t.after(()=>fs.rmSync(parent,{recursive:true,force:true}));
  const directory=path.join(parent,'one-attempt');let calls=0;
  freezeRequest({directory,request:f.request,selection:[{event_id:f.request.event_ids[0]}],approval:'Synthetic transport only; no provider authority.'});
  const result=await run({directory,command:process.execPath,transport:responseTransport(f.output,()=>calls++)});
  assert.equal(result.state,'STRUCTURE_VALID');assert.equal(calls,1);
  const saved=JSON.parse(fs.readFileSync(path.join(directory,'generation.result.json')));
  assert.deepEqual(saved.output,f.output);
  const assembly={source_account:f.source_account,fact_account:f.fact_account,event_account:f.event_account,
    generations:[{request:f.request,output:saved.output}],draft_correction_input:f.draft_correction_input,
    source_origin_snapshot:f.base_input.snapshot};
  const reading=createCombinedGeneratedReading(assembly);
  assert.equal(f.event_account.unassigned_fact_refs.length,12);
  assert.equal(f.event_account.held_fact_refs.length,4);
  assert.deepEqual(reading.event_account.unassigned_fact_refs,f.event_account.unassigned_fact_refs);
  assert.deepEqual(reading.event_account.held_fact_refs,f.event_account.held_fact_refs);
  assert.equal(f.request.records.find(r=>r.record_ref.concept_id==='adviser.advice').value.disclosed_substance,null);
  assert.equal(f.request.records.find(r=>r.record_ref.concept_id==='adviser.advice').value.advice_date,null);
  assert.equal(f.request.records.find(r=>r.record_ref.concept_id==='process.aggregate_activity').value.reported_count,null);
  assert.equal(reading.generation_lineage[0].source_semantics,'NOT_CHECKED');
  assert.deepEqual({facts:f.fact_account,source:f.source_account,events:f.event_account},before);
  for(const row of f.fact_account.records.filter(r=>r.record_ref.concept_id==='adviser.opinion')) {
    assert.equal(row.record.value.written_opinion_date,null);
    assert.equal(row.checks.model.state,'NOT_CHECKED');assert.equal(row.checks.human.state,'NOT_REVIEWED');
  }
  assert.throws(()=>createCombinedGeneratedReading({...assembly,draft_correction_input:{}}));
  await assert.rejects(run({directory,command:process.execPath,transport:responseTransport(f.output,()=>calls++)}),{code:'EEXIST'});
  assert.equal(calls,1);
});

test('wrong request or evidence preserves refusal artefacts and consumes the one simulated attempt',async t=>{
  const f=correctedFixture(),parent=fs.mkdtempSync(path.join(os.tmpdir(),'corrected-reading-refusal-'));
  t.after(()=>fs.rmSync(parent,{recursive:true,force:true}));
  for(const kind of ['request','evidence']) {
    const output=structuredClone(f.output),directory=path.join(parent,kind);let calls=0;
    if(kind==='request')output.request_id='combined-reading-generation-request:'+'f'.repeat(64);
    else output.proposed_claims[0].title.references[0].evidence_span_ids=['evidence-span:'+'f'.repeat(64)];
    freezeRequest({directory,request:f.request,selection:[],approval:'Synthetic transport only; no provider authority.'});
    await assert.rejects(run({directory,command:process.execPath,transport:responseTransport(output,()=>calls++)}),/COMBINED_READING_GENERATION_/);
    assert.equal(calls,1);assert.equal(fs.existsSync(path.join(directory,'generation.result.json')),false);
    assert.deepEqual(JSON.parse(fs.readFileSync(path.join(directory,'generation.final.txt'))),output);
    assert.deepEqual(JSON.parse(fs.readFileSync(path.join(directory,'generation.parsed.json'))).output,output);
    assert.equal(JSON.parse(fs.readFileSync(path.join(directory,'generation.failure.json'))).fact_acceptance,false);
    await assert.rejects(run({directory,command:process.execPath,transport:responseTransport(output,()=>calls++)}),{code:'EEXIST'});
    assert.equal(calls,1);
  }
});

test('changed frozen prompt refuses before simulated dispatch',async t=>{
  const f=correctedFixture(),parent=fs.mkdtempSync(path.join(os.tmpdir(),'corrected-reading-pin-'));
  t.after(()=>fs.rmSync(parent,{recursive:true,force:true}));
  const directory=path.join(parent,'changed');let calls=0;
  freezeRequest({directory,request:f.request,selection:[],approval:'Synthetic transport only; no provider authority.'});
  fs.appendFileSync(path.join(directory,'generation.prompt.txt'),'Changed source instruction');
  await assert.rejects(run({directory,command:process.execPath,transport:responseTransport(f.output,()=>calls++)}),/FROZEN_REQUEST_CHANGED/);
  assert.equal(calls,0);assert.equal(fs.existsSync(path.join(directory,'generation.reservation.json')),false);
});
