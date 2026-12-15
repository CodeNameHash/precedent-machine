const test=require('node:test'),assert=require('node:assert/strict');
test('public 2.7 pre-validation resolves the original prior bid before testing response categories', async () => {
  const {createOrderedSectionFixture,createOrderedSectionSourceCore}=require('./helpers/phase1c-ordered-section-fixture');
  const {createPhase1AAnalysis,createMemoryPhase1AStore}=require('../lib/storylines/phase1a-analysis');
  const {createModelProvider}=require('../lib/storylines/phase1a-model-provider');
  const f=createOrderedSectionFixture(), store=createMemoryPhase1AStore();
  let observed=false, rawResponse;
  const provider=createModelProvider({provider:'synthetic-offline',model:'checked-response',complete:async request=>{
    if(request.purpose==='section-reconciliation') return {resolved_reference_ids:[],clarifications:[],links:[]};
    let candidates=[];
    if(request.sequence_index===0) {
      const value={bidder:'Party 1',target:'Target',proposal_date:'2025-01-23',consideration:'$20 per share',
        proposal_label:null,source_binding_characterisation:null};
      candidates=[{concept_id:'bid.proposal',value,quotation:request.source_unit.text,
        field_evidence:Object.fromEntries(Object.keys(value).map(k=>[k,{origin:'CURRENT_EVIDENCE',evidence_span_ids:[]}]))}];
    } else if(request.sequence_index===1) {
      const bid=request.section_context.candidates.find(c=>c.concept_id==='bid.proposal');
      assert.equal(bid.reference_eligibility,undefined);observed=true;
      const value={decision_date:null,relative_time:null,decision_body:'Board',decision_action:'Continue only at a higher price',
        subject:'Party 1 proposal',conditions:['Higher price required'],
        related_event_references:[{kind:'PRIOR_CONTEXT',concept_id:'bid.proposal',candidate_id:bid.candidate_id,evidence_span_id:bid.evidence_span_id}],
        proposal_response_category:'CONDITIONAL_REFUSAL',proposal_response_stated_reason:null};
      candidates=[{concept_id:'governance.decision',value,quotation:request.source_unit.text,
        field_evidence:Object.fromEntries(Object.keys(value).map(k=>[k,k==='related_event_references'
          ?{origin:'PRIOR_CONTEXT',evidence_span_ids:[bid.evidence_span_id]}
          :{origin:'CURRENT_EVIDENCE',evidence_span_ids:[]}]))}];
    }
    const output={candidates,unresolved_references:[],proposed_coverage:{state:'COMPLETE',concept_ids:candidates.map(c=>c.concept_id)}};
    if(request.sequence_index===1) rawResponse=JSON.stringify(output);
    return output;
  }});
  const engine=createPhase1AAnalysis({sourceCore:createOrderedSectionSourceCore(f),store,provider,extractionProfile:profile});
  const start=await engine.startStorylineAnalysis({transaction_id:f.transactionId,admission_set_id:f.admissionSetId,
    extraction_profile_id:profile.profile_id,idempotency_key:'checked-response-engine',ordered_section:f.orderedSection});
  const result=await engine.resumeStorylineAnalysis(start.analysis_run_id);
  assert.equal(result.status,'ready',JSON.stringify(store.getSnapshot(result.analysis_snapshot_id).trust_envelope));assert.equal(observed,true);
  const decision=store.getSnapshot(result.analysis_snapshot_id).candidates.find(c=>c.concept_id==='governance.decision');
  assert.equal(decision.value.proposal_response_category,'CONDITIONAL_REFUSAL');
  assert.equal(decision.value.related_event_references[0].kind,'CANDIDATE');
  const saved=store.getSnapshot(result.analysis_snapshot_id);
  const records=store.listModelRuns(start.analysis_run_id);
  const raw=records.find(m=>m.response?.output?.candidates?.some(c=>c.concept_id==='governance.decision'));
  assert.equal(JSON.stringify(raw.response.output),rawResponse);
  assert.equal(raw.response.output.candidates[0].value.related_event_references[0].kind,'PRIOR_CONTEXT');
  const noCalls=createModelProvider({provider:'synthetic-offline',model:'checked-response',complete:async()=>{throw new Error('NO_REPEAT');}});
  const reopened=createPhase1AAnalysis({sourceCore:createOrderedSectionSourceCore(f),store,provider:noCalls,extractionProfile:profile});
  const replay=await reopened.resumeStorylineAnalysis(start.analysis_run_id);
  assert.equal(replay.analysis_snapshot_id,result.analysis_snapshot_id);
  assert.equal(noCalls.callCount,0);
  assert.equal(JSON.stringify(store.getSnapshot(replay.analysis_snapshot_id).model_runs),JSON.stringify(saved.model_runs));
  assert.deepEqual(store.listModelRuns(start.analysis_run_id),records);
});

const {CHECKED_PROPOSAL_RESPONSE_PROFILE:old}=require('../lib/storylines/phase2-checked-proposal-response-profile');
const {validateAggregateProcessValue}=require('../lib/storylines/phase2-aggregate-process-profile');
const {MEETING_DETAIL_PROCESS_PROFILE:profile,validateMeetingDetailProcessValue:validate}=require('../lib/storylines/phase2-meeting-detail-profile');
function detail(){return {event_date:'May 13, 2021',relative_time:'During the meeting',actors:['the directors'],
  subject:'Business performance and independent prospects',description:'The directors discussed the performance of the business and its prospects as an independent public company.',
  conditions:[],related_event_references:[],proposal_response_category:null,proposal_response_stated_reason:null,
  occurrence_scope:'MEETING_DETAIL',meeting_reference:{kind:'SOURCE_ANCHOR',concept_id:'meeting.occurrence',quotation:'On May 13, 2021, the board held a meeting.'}};}
test('prospective meeting detail reuses material-event fields and explicit ownership without changing 2.6',()=>{
  const before=JSON.stringify(old),value=detail();assert.deepEqual(validate('process.material_event',value),value);
  assert.equal(profile.version,'2.7.0');assert.match(profile.concepts['process.material_event'].semantics,/not a separate timeline event/);
  assert.match(profile.concepts['process.material_event'].semantics,/Do not turn discussion into a decision/);
  assert.equal(old.version,'2.6.0');assert(!old.concepts['process.material_event'].value_schema.occurrence_scope);
  assert.equal(JSON.stringify(old),before);assert.throws(()=>validateAggregateProcessValue('process.material_event',value));
});

test('meeting detail refuses missing, foreign-concept, ambiguous and extra-key owner shapes or decision assertions',()=>{
  for(const change of [v=>v.meeting_reference.concept_id='bid.proposal',
    v=>v.meeting_reference.extra='untrusted',v=>v.occurrence_scope=null,
    v=>v.proposal_response_stated_reason='This caused the Board to reject the offer',
    v=>{v.proposal_response_category='CONCERN_WITHOUT_REJECTION';},
    v=>v.related_event_references.push(structuredClone(v.meeting_reference))]){
    const value=detail();change(value);assert.throws(()=>validate('process.material_event',value));
  }
});

test('standalone event retains old fields and cannot masquerade as meeting-owned detail',()=>{
  const value=detail();value.occurrence_scope='INDIVIDUAL_EVENT';value.meeting_reference=null;
  assert.deepEqual(validate('process.material_event',value),value);
  value.meeting_reference=detail().meeting_reference;assert.throws(()=>validate('process.material_event',value),/OWNER_NOT_ALLOWED/);
  assert.deepEqual(profile.concepts['governance.decision'].value_schema,old.concepts['governance.decision'].value_schema);
});

const {contentId}=require('../lib/storylines/phase0-analysis');
const {resolveProcessValuesForProfile:resolve,isProcessValueCompleteForProfile:complete}=require('../lib/storylines/process-profile-runtime');
function resolutionFixture(prior=false){
  const quotation=detail().meeting_reference.quotation;
  const unit={document_id:'document:test',source_unit_id:'source-unit:current',text:quotation};
  const evidenceBody={document_id:unit.document_id,source_unit_id:prior?'source-unit:prior':unit.source_unit_id,
    quotation,verification_state:'EXACT_UNIQUE_MATCH'};
  const evidence={evidence_span_id:contentId('evidence-span',evidenceBody),...evidenceBody};
  const meeting={concept_id:'meeting.occurrence',value:{meeting_date:'May 13, 2021',meeting_label:'Board meeting'},quotation};
  const proposed={concept_id:'process.material_event',value:detail(),quotation:detail().description};
  const candidate={concept_id:meeting.concept_id,value:meeting.value,document_id:unit.document_id,
    source_unit_id:evidence.source_unit_id,evidence,producer_model_run_id:'model:test',
    extraction_profile_id:profile.profile_id,extraction_profile_version:profile.version,field_evidence:{}};
  candidate.candidate_id=contentId('candidate',candidate);candidate.disposition='resolved';candidate.review_state='PROPOSED';
  if(prior)proposed.value.meeting_reference={kind:'PRIOR_CONTEXT',concept_id:'meeting.occurrence',
    candidate_id:candidate.candidate_id,evidence_span_id:evidence.evidence_span_id};
  const args={profile,unit,proposals:prior?[proposed]:[proposed,meeting],contextPacket:{candidates:prior?[structuredClone(candidate)]:[]},
    priorCandidates:prior?[candidate]:[],sourceUnits:[{...unit,source_unit_id:evidence.source_unit_id}],
    verifyQuotation:(u,q)=>u.text.includes(q)?evidence:{verification_state:'NOT_FOUND'}};
  args.lookupOriginalCandidates=id=>args.priorCandidates.filter(c=>c.candidate_id===id).map(c=>structuredClone(c));
  return args;
}
test('2.7 existing resolver binds one current or prior meeting; unresolved ownership remains incomplete',()=>{
  for(const prior of [false,true]){
    const args=resolutionFixture(prior),result=resolve(args);
    assert.equal(result.generated_unresolved_references.length,0);
    assert.equal(result.values[0].meeting_reference.kind,prior?'CANDIDATE':'SOURCE_ANCHOR');
    assert.equal(complete(profile,'process.material_event',result.values[0]),true);
  }
  const mutations=[
    a=>{a.proposals.pop();},a=>{a.proposals.push(structuredClone(a.proposals[1]));},
    a=>{a.proposals[0].value.meeting_reference.quotation='A different meeting';},
    a=>{a.proposals[0].value.meeting_reference=null;}
  ];
  for(const mutate of mutations){const args=resolutionFixture();mutate(args);const result=resolve(args);
    assert.equal(result.values[0].meeting_reference,null);assert.deepEqual(result.unresolved_owner_indexes,[0]);
    assert.equal(complete(profile,'process.material_event',result.values[0]),false);}
});
test('2.7 prior meeting resolver refuses foreign, held, duplicate, changed and unproved parents',()=>{
  for(const mutate of [a=>{a.contextPacket.candidates=[];},
    a=>{a.contextPacket.candidates.push(structuredClone(a.contextPacket.candidates[0]));},
    a=>{a.contextPacket.candidates[0].document_id='foreign';},
    a=>{a.contextPacket.candidates[0].review_state='HELD';},
    a=>{a.contextPacket.candidates[0].disposition='review_queue';},
    a=>{a.contextPacket.candidates[0].value.meeting_label='Changed';},
    a=>{a.priorCandidates[0].review_state='HELD';},
    a=>{a.priorCandidates[0].disposition='review_queue';},
    a=>{a.priorCandidates=[];},
    a=>{a.sourceUnits[0].text='Other meeting';},
    a=>{a.proposals[0].value.meeting_reference.evidence_span_id='foreign';}]){
    const args=resolutionFixture(true);mutate(args);const result=resolve(args);
    assert.equal(result.values[0].meeting_reference,null);assert.deepEqual(result.unresolved_owner_indexes,[0]);
  }
});

test('meeting scope and exact owning evidence distinguish detail identity from a standalone event',()=>{
  const {processOccurrenceDiscriminatorForProfile:identity}=require('../lib/storylines/process-profile-runtime');
  const resolved=resolve(resolutionFixture()).values[0];
  const first=identity(profile,{concept_id:'process.material_event',value:resolved});
  const standalone={...resolved,occurrence_scope:'INDIVIDUAL_EVENT',meeting_reference:null};
  assert.notDeepEqual(first,identity(profile,{concept_id:'process.material_event',value:standalone}));
  resolved.meeting_reference.evidence_span_id='different-owner';
  assert.notDeepEqual(first,identity(profile,{concept_id:'process.material_event',value:resolved}));
});

test('full parent lookup cannot substitute a resealed eligible record for the referenced context',()=>{
  const args=resolutionFixture(true),original=args.priorCandidates[0];
  original.value.meeting_label='A different meeting';
  const fields=['concept_id','value','document_id','source_unit_id','evidence','producer_model_run_id',
    'extraction_profile_id','extraction_profile_version','field_evidence'];
  original.candidate_id=contentId('candidate',Object.fromEntries(fields.map(key=>[key,original[key]])));
  assert.equal(resolve(args).values[0].meeting_reference,null);
  args.proposals[0].value.meeting_reference.candidate_id=original.candidate_id;
  assert.equal(resolve(args).values[0].meeting_reference,null);
  args.contextPacket.candidates[0].candidate_id=original.candidate_id;
  assert.equal(resolve(args).values[0].meeting_reference,null);
});

test('public 2.7 engine resolves reduced prior meeting context using originals and preserves raw response on cold replay',async()=>{
  const {createOrderedSectionFixture,createOrderedSectionSourceCore}=require('./helpers/phase1c-ordered-section-fixture');
  const {createPhase1AAnalysis,createMemoryPhase1AStore}=require('../lib/storylines/phase1a-analysis');
  const {createModelProvider}=require('../lib/storylines/phase1a-model-provider');
  const {sha256}=require('../lib/storylines/utf8-coordinates');
  const fixture=createOrderedSectionFixture(),store=createMemoryPhase1AStore();
  const texts=[detail().meeting_reference.quotation,detail().description];
  let offset=0;fixture.bytes=Buffer.from(texts.join('\n'));
  fixture.source_units=texts.map((text,index)=>{const start_byte=offset;offset+=Buffer.byteLength(text)+1;
    return {source_unit_id:`synthetic-unit:${index+1}`,document_id:fixture.document.document_id,
      ordinal:index+1,start_byte,end_byte:offset-1,text,text_sha256:sha256(Buffer.from(text))};});
  fixture.document.canonical_sha256=sha256(fixture.bytes);
  fixture.document.canonical_byte_derivation.canonical_byte_length=fixture.bytes.length;
  fixture.orderedSection={...fixture.orderedSection,end_byte:fixture.bytes.length,
    source_unit_ids:fixture.source_units.map(u=>u.source_unit_id),structural_segments:[{
      kind:'separator',start_byte:fixture.source_units[0].end_byte,end_byte:fixture.source_units[0].end_byte+1,
      text_sha256:sha256(Buffer.from('\n'))}]};
  let raw;
  const provider=createModelProvider({provider:'synthetic-offline',model:'meeting-detail',complete:async request=>{
    if(request.purpose==='section-reconciliation')return {resolved_reference_ids:[],clarifications:[],links:[]};
    let value,concept_id,prior;
    if(request.sequence_index===0){concept_id='meeting.occurrence';value={meeting_date:'May 13, 2021',meeting_label:'Board meeting'};}
    else {concept_id='process.material_event';value=detail();prior=request.section_context.candidates[0];
      assert.equal(prior.review_state,undefined);assert.equal(prior.disposition,undefined);
      value.meeting_reference={kind:'PRIOR_CONTEXT',concept_id:'meeting.occurrence',candidate_id:prior.candidate_id,
        evidence_span_id:prior.evidence_span_id};}
    const output={candidates:[{concept_id,value,quotation:request.source_unit.text,
      field_evidence:Object.fromEntries(Object.keys(value).map(key=>[key,key==='meeting_reference'
        ?{origin:'PRIOR_CONTEXT',evidence_span_ids:[prior.evidence_span_id]}
        :{origin:'CURRENT_EVIDENCE',evidence_span_ids:[]}]))}],unresolved_references:[],
      proposed_coverage:{state:'COMPLETE',concept_ids:[concept_id]}};
    if(request.sequence_index===1)raw=JSON.stringify(output);return output;
  }});
  const options={sourceCore:createOrderedSectionSourceCore(fixture),store,provider,extractionProfile:profile};
  const engine=createPhase1AAnalysis(options),start=await engine.startStorylineAnalysis({transaction_id:fixture.transactionId,
    admission_set_id:fixture.admissionSetId,extraction_profile_id:profile.profile_id,
    idempotency_key:'meeting-detail-public-path',ordered_section:fixture.orderedSection});
  const result=await engine.resumeStorylineAnalysis(start.analysis_run_id);assert.equal(result.status,'ready');
  const snapshot=store.getSnapshot(result.analysis_snapshot_id),saved=snapshot.candidates.find(c=>c.concept_id==='process.material_event');
  assert.equal(saved.disposition,'resolved');assert.equal(saved.value.meeting_reference.kind,'CANDIDATE');
  const records=store.listModelRuns(start.analysis_run_id),record=records.find(row=>row.response?.output?.candidates?.[0]?.concept_id==='process.material_event');
  assert.equal(JSON.stringify(record.response.output),raw);
  const noCalls=createModelProvider({provider:'synthetic-offline',model:'meeting-detail',complete:async()=>{throw Error('NO_REPEAT');}});
  const replay=await createPhase1AAnalysis({...options,provider:noCalls}).resumeStorylineAnalysis(start.analysis_run_id);
  assert.equal(replay.analysis_snapshot_id,result.analysis_snapshot_id);assert.equal(noCalls.callCount,0);
  assert.deepEqual(store.listModelRuns(start.analysis_run_id),records);
});

test('2.7 proposal responses use full original bid proof without changing 2.6 token semantics',()=>{
  const fixture=require('./fixtures/qts-proposal-response-reference.json');
  const bid=structuredClone(fixture.prior_bid);bid.extraction_profile_version='2.7.0';
  const fields=['concept_id','value','document_id','source_unit_id','evidence','producer_model_run_id',
    'extraction_profile_id','extraction_profile_version','field_evidence'];
  bid.candidate_id=contentId('candidate',Object.fromEntries(fields.map(key=>[key,bid[key]])));
  const proposed=structuredClone(fixture.native);proposed.value.proposal_response_category='CONDITIONAL_REFUSAL';
  proposed.value.related_event_references=[{kind:'PRIOR_CONTEXT',concept_id:'bid.proposal',candidate_id:bid.candidate_id,
    evidence_span_id:bid.evidence.evidence_span_id}];
  const context=structuredClone(bid);delete context.review_state;delete context.disposition;
  const args={profile,unit:fixture.source,proposals:[proposed],contextPacket:{candidates:[context]},
    lookupOriginalCandidates:id=>id===bid.candidate_id?[structuredClone(bid)]:[],
    sourceUnits:[{source_unit_id:bid.source_unit_id,document_id:bid.document_id,text:bid.evidence.quotation}],
    verifyQuotation:(unit,quote)=>unit.text===quote?bid.evidence:{verification_state:'NOT_FOUND'}};
  const before=JSON.stringify(proposed);
  assert.equal(resolve(args).values[0].related_event_references[0].kind,'CANDIDATE');
  assert.equal(JSON.stringify(proposed),before);assert.equal(profile.proposal_response_reference_version,undefined);
  assert.equal(old.proposal_response_reference_version,'1.0.0');
  bid.disposition='review_queue';assert.throws(()=>resolve(args),/PROPOSAL_REFERENCE_UNCHECKED/);
});

test('forged context eligibility cannot promote an authoritative held parent with the same content ID',()=>{
  const args=resolutionFixture(true),original=args.priorCandidates[0],id=original.candidate_id;
  original.disposition='review_queue';original.review_state='PROPOSED';
  args.contextPacket.candidates[0].disposition='resolved';args.contextPacket.candidates[0].review_state='PROPOSED';
  assert.equal(args.contextPacket.candidates[0].candidate_id,id);
  assert.equal(resolve(args).values[0].meeting_reference,null);
  assert.equal(original.candidate_id,id);assert.equal(original.disposition,'review_queue');
});

test('opt-in 2.7 extraction and concept-fit audit render exact meeting-detail rules, refusing stale or weaker audits',async()=>{
  const crypto=require('node:crypto'),audit=require('../lib/storylines/phase1c-candidate-source-audit');
  const {createCodexCliModelProvider}=require('../lib/storylines/codex-cli-model-provider');
  const {sourceAuditValueGuidanceForProcessProfile}=require('../lib/storylines/phase1c-candidate-source-audit-runner');
  const stable=v=>Array.isArray(v)?v.map(stable):v&&typeof v==='object'
    ?Object.fromEntries(Object.keys(v).sort().map(k=>[k,stable(v[k])])):v;
  const binding={profile_id:profile.profile_id,version:profile.version,process_contract_version:profile.process_contract_version,
    occurrence_identity_version:profile.occurrence_identity_version,
    concepts_digest:crypto.createHash('sha256').update(JSON.stringify(stable(profile.concepts))).digest('hex')};
  audit.assertPhase2BatchBinding(binding);
  assert.equal(audit.assertCandidateSourceAuditSnapshotProfile({extraction_profile:profile},
    audit.PHASE2_CONCEPT_FIT_SOURCE_AUDIT_PROFILE),'PHASE2_CONCEPT_FIT');
  assert.throws(()=>audit.assertCandidateSourceAuditSnapshotProfile({extraction_profile:profile},
    audit.PHASE2_CANDIDATE_SOURCE_AUDIT_PROFILE),/SELECTION_REQUIRED/);
  assert.match(sourceAuditValueGuidanceForProcessProfile(profile),/not a separate timeline event/);
  let calls=0,prompt;
  const provider=createCodexCliModelProvider({transport:async input=>{calls++;prompt=input.stdin;throw Error('OFFLINE_CAPTURE');}});
  const request={purpose:'candidate-source-audit',contract_version:audit.PHASE2_CONCEPT_FIT_SOURCE_AUDIT_PROFILE.contract_version,
    source_audit_profile:audit.PHASE2_CONCEPT_FIT_SOURCE_AUDIT_PROFILE,audit_batch_id:'candidate-source-audit-batch:meeting',
    target_process_profile_binding:binding,target_candidate_ids:['candidate:meeting'],candidates:[{
      candidate_id:'candidate:meeting',concept_id:'process.material_event',value:{},
      extraction_profile_id:profile.profile_id,extraction_profile_version:profile.version}],
    reference_candidate_ids:[],reference_candidates:[],source_units:[]};
  await assert.rejects(provider.complete(request),/OFFLINE_CAPTURE/);
  assert.match(prompt,/MEETING_DETAIL/);assert.match(prompt,/not a separate occurrence beyond that meeting/);
  assert.match(prompt,/null makes no positive classification or reason assertion/);
  assert.match(prompt,/Do not mark such nulls UNSUPPORTED solely/);
  assert.match(prompt,/Null values and empty arrays have no leaf pointer/);
  assert.match(prompt,/enumerate its own non-null leaves, not the original candidate pointers/);
  assert.match(prompt,/does not establish absence, completeness or support/);
  assert.match(prompt,/independently match its full original record/);
  const stale=structuredClone(request);stale.candidates[0].extraction_profile_version='2.6.0';
  await assert.rejects(provider.complete(stale),/PROCESS_PROFILE_BINDING_INVALID/);assert.equal(calls,1);
  const weak={...request,contract_version:audit.PHASE2_CANDIDATE_SOURCE_AUDIT_PROFILE.contract_version,
    source_audit_profile:audit.PHASE2_CANDIDATE_SOURCE_AUDIT_PROFILE};
  await assert.rejects(provider.complete(weak),/PROCESS_PROFILE_BINDING_INVALID/);assert.equal(calls,1);
  await assert.rejects(provider.complete({purpose:'source-unit-extraction',extraction_profile:profile,
    source_unit:{text:'The directors discussed prospects.'}}),/OFFLINE_CAPTURE/);
  assert.match(prompt,/MEETING_DETAIL/);assert.match(prompt,/meeting_reference/);assert.equal(calls,2);
});

test('saved 2.6 QTS requests retain exact provider identities after additive 2.7 support',{skip:!require('node:fs')
  .existsSync('.extract-runs/qts-checked-response-development-20261019/frozen.json')},()=>{
  const fs=require('node:fs'),path=require('node:path'),directory='.extract-runs/qts-checked-response-development-20261019';
  const read=name=>JSON.parse(fs.readFileSync(path.join(directory,name)));
  const frozen=read('frozen.json'),journals=fs.readdirSync(path.join(directory,'journal')).map(name=>read('journal/'+name));
  const sha=bytes=>require('node:crypto').createHash('sha256').update(bytes).digest('hex');
  assert.equal(sha(fs.readFileSync(frozen.binary)),frozen.binary_sha256);
  for(const [file,digest]of Object.entries(frozen.files))assert.equal(sha(fs.readFileSync(path.join(directory,file))),digest);
  const {checkedHistoricalInvocationBase,describeCodexCliRequest}=require('../lib/storylines/codex-cli-model-provider');
  const {output_contract_version,output_contract_digest,...base}=journals.find(j=>j.provider_invocation).provider_invocation;
  assert.equal(base.binary_file_identity.resolved_path,fs.realpathSync(frozen.binary));
  const providerInvocationBase=checkedHistoricalInvocationBase(base,{...frozen.settings,binaryPath:frozen.binary});
  const journal=require('../lib/storylines/codex-cli-response-journal').createFileCodexCliResponseJournal({directory:path.resolve(directory,'journal')});
  for(const stage of [0,1]){
    const identity=describeCodexCliRequest(read(`stage-${stage}-request.json`),{providerInvocationBase,maxInputBytes:frozen.settings.maxInputBytes});
    const original=journals.find(j=>j.request_digest===identity.requestIdentity);
    assert(original,'historical request identity changed');assert.equal(sha(identity.prompt),original.request_digest);
    assert.deepEqual(identity.providerInvocation,original.provider_invocation);
    assert.deepEqual(journal.readReceivedAttempt({attempt_id:original.attempt_id,request_digest:identity.requestIdentity,
      provider_invocation:identity.providerInvocation}).provider_invocation,original.provider_invocation);
  }
});
