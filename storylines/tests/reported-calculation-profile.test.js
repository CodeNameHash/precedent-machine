'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),{createHash}=require('crypto');
const prior=require('../lib/storylines/phase2-meeting-detail-profile');
const oldBytes=JSON.stringify(prior.MEETING_DETAIL_PROCESS_PROFILE);
const api=require('../lib/storylines/phase2-reported-calculation-profile');
const concept='process.consideration_calculation',sha=x=>createHash('sha256').update(x).digest('hex');
function fixture(sentence='The proposal represented a premium of approximately 30% over the closing price on September 28, 2020.'){
 const text=`The parties discussed a transaction. ${sentence} A later proposal carried a premium of 38%.`,bytes=Buffer.from(text);
 return {value:{calculation_kind:'PREMIUM',subject:'premium',inputs:[],formula:null,result_amount:'30',result_unit:'PERCENT',result_currency:null,result_basis:null,conversion_inputs:[],conversion_formula:null,result_origin:'SOURCE_REPORTED',related_event_references:[],reported_result_text:sentence},source_unit:{document_id:'doc',source_unit_id:'unit',start_byte:0,end_byte:bytes.length,text,text_sha256:sha(bytes)},canonical_bytes:bytes,expected_source:{document_id:'doc',source_unit_id:'unit',canonical_sha256:sha(bytes),selected_background:{start_byte:0,end_byte:bytes.length,units:[{source_unit_id:'unit',start_byte:0,end_byte:bytes.length,text_sha256:sha(bytes)}]}}};
}
test('2.8 preserves the exact reported percentage without inventing absent operands or a formula',()=>{
 const x=fixture(),before=structuredClone(x.value);assert(api.isReportedCalculationComplete(x.value));
 const proof=api.verifyReportedCalculationSource(x);assert.equal(proof.scope,'REPORTED_RESULT_ONLY');assert.equal(proof.quotation,x.value.reported_result_text);assert.deepEqual(x.value,before);
 const {reported_result_text,...legacy}=x.value;assert.equal(require('../lib/storylines/phase2-aggregate-process-profile').isAggregateProcessValueComplete(concept,legacy),false);
 assert.equal(JSON.stringify(prior.MEETING_DETAIL_PROCESS_PROFILE),oldBytes);assert.equal(api.REPORTED_CALCULATION_PROCESS_PROFILE.version,'2.8.0');
});
test('a source without a comparison date remains usable without inventing one',()=>{
 const x=fixture('The proposal represented a premium of approximately 30% over the closing price.');assert(api.verifyReportedCalculationSource(x));
});
test('reported amount and unit must match this sentence, not another percentage in the same source',()=>{
 for(const change of [x=>x.value.result_amount='38',x=>x.value.result_unit='MONEY',x=>x.value.result_currency='USD']){const x=fixture();change(x);assert.throws(()=>api.verifyReportedCalculationSource(x));}
});
test('exact complete sentence preserves approximation, comparison basis and comparison date',()=>{
 for(const change of [s=>s.replace('approximately ',''),s=>s.replace('September 28','September 29'),s=>s.replace('closing price','volume-weighted average price'),s=>s.slice(s.indexOf('30%'))]){const x=fixture();x.value.reported_result_text=change(x.value.reported_result_text);assert.throws(()=>api.verifyReportedCalculationSource(x));}
});
test('foreign source, changed canonical bytes and invented formula refuse',()=>{
 for(const change of [x=>x.source_unit.document_id='foreign',x=>x.source_unit.source_unit_id='foreign',x=>x.canonical_bytes=Buffer.from('Different source.'),x=>x.value.formula='(145 / 111.54 - 1) * 100',x=>x.value.result_origin='SYSTEM_CALCULATED']){const x=fixture();change(x);assert.throws(()=>api.verifyReportedCalculationSource(x));}
});
test('missing result text stays incomplete and ambiguous percentages need a narrower source review',()=>{
 const x=fixture();x.value.reported_result_text=null;assert.equal(api.isReportedCalculationComplete(x.value),false);
 const y=fixture('The premium increased from 30% to 38%.');assert.throws(()=>api.verifyReportedCalculationSource(y));
});
test('historical profile and unrelated concept contracts do not change',()=>{
 assert.equal(JSON.stringify(prior.MEETING_DETAIL_PROCESS_PROFILE),oldBytes);
 for(const [id,definition] of Object.entries(prior.MEETING_DETAIL_PROCESS_PROFILE.concepts))if(id!==concept)assert.deepEqual(api.REPORTED_CALCULATION_PROCESS_PROFILE.concepts[id],definition);
 assert.throws(()=>prior.validateMeetingDetailProcessValue(concept,fixture().value));
});
test('money results still require the legacy operands and formula and signed results do not change sign',()=>{
 const x=fixture();x.value.result_unit='MONEY';x.value.result_currency='USD';x.value.result_basis='PER_SHARE';assert.equal(api.isReportedCalculationComplete(x.value),false);
 assert.throws(()=>api.verifyReportedCalculationSource(fixture('The premium was -30%.')));
});
const fs=require('node:fs'),path=require('node:path'),bundlePath=path.resolve(__dirname,'../.extract-runs/inphi-selected-audit-source-package-20261019/local-source-bundle.json');
test('saved Inphi 30, 33 and 38 percent sentences bind to original canonical bytes without selecting facts',{skip:!fs.existsSync(bundlePath)},()=>{
 const raw=fs.readFileSync(bundlePath),bundle=JSON.parse(raw),canonical_bytes=Buffer.from(bundle.package_document.canonical_utf8_base64,'base64');
 for(const amount of ['30','33','38']){
  const unit=bundle.source_units.find(u=>u.text.includes(`premium of approximately ${amount}%`));assert(unit);
  const sentence=[...new Intl.Segmenter('en',{granularity:'sentence'}).segment(unit.text)].find(s=>s.segment.includes(`premium of approximately ${amount}%`)).segment.trim();
  const x=fixture(sentence);x.value.result_amount=amount;
  const units=bundle.source_units.map(({source_unit_id,start_byte,end_byte,text_sha256})=>({source_unit_id,start_byte,end_byte,text_sha256}));
  const proof=api.verifyReportedCalculationSource({value:x.value,source_unit:unit,canonical_bytes,expected_source:{document_id:bundle.package_document.document_id,source_unit_id:unit.source_unit_id,canonical_sha256:bundle.package_document.canonical_sha256,selected_background:{start_byte:Math.min(...units.map(u=>u.start_byte)),end_byte:Math.max(...units.map(u=>u.end_byte)),units}}});
  assert.equal(canonical_bytes.subarray(proof.start_byte,proof.end_byte).toString(),sentence);assert.equal(proof.human_review,'NOT_REVIEWED');
 }
 assert.deepEqual(fs.readFileSync(bundlePath),raw);
});
test('same-document units outside the selected Background and changed or duplicated membership refuse',()=>{
 for(const change of [x=>delete x.expected_source.selected_background,x=>x.expected_source.selected_background.units=[],x=>x.expected_source.selected_background.start_byte=1,x=>x.expected_source.selected_background.units[0].text_sha256='foreign',x=>x.expected_source.selected_background.units.push({...x.expected_source.selected_background.units[0]})]){const x=fixture();change(x);assert.throws(()=>api.verifyReportedCalculationSource(x));}
});
test('malformed numeric tokens and price-kind keyword coincidence cannot certify a premium result',()=>{
 for(const number of ['1,030','1e30','0.30.30','--30','+30','-30','−30','30%'])assert.throws(()=>api.verifyReportedCalculationSource(fixture(`The premium was ${number}%.`)));
 for(const kind of ['PRICE','CONSIDERATION']){const x=fixture();x.value.calculation_kind=kind;assert.equal(api.isReportedCalculationComplete(x.value),false);assert.throws(()=>api.verifyReportedCalculationSource(x));}
});
for(const profile of [api.REPORTED_CALCULATION_PROCESS_PROFILE,require('../lib/storylines/phase2-proposal-origin-profile').PROPOSAL_ORIGIN_PROCESS_PROFILE])test(`public ${profile.version} extraction checks admitted Background bytes, full prior bid and cold replay without changing raw output`,async()=>{
 const {createOrderedSectionFixture,createOrderedSectionSourceCore}=require('./helpers/phase1c-ordered-section-fixture');
 const {createPhase1AAnalysis,createMemoryPhase1AStore}=require('../lib/storylines/phase1a-analysis');
 const {createModelProvider}=require('../lib/storylines/phase1a-model-provider');
 const f=createOrderedSectionFixture(),sentence=fixture().value.reported_result_text;
 const paragraphs=['Party 1 proposed $20 per share for Target on January 23, 2025.',sentence,'The Board would continue discussions only at a higher price.'];
 f.bytes=Buffer.from(paragraphs.join('\n'));let offset=0;
 f.source_units=f.source_units.map((u,i)=>{const row={...u,text:paragraphs[i],start_byte:offset,end_byte:offset+Buffer.byteLength(paragraphs[i]),text_sha256:sha(paragraphs[i])};offset=row.end_byte+1;return row;});
 f.document.canonical_sha256=sha(f.bytes);f.document.canonical_byte_derivation.canonical_byte_length=f.bytes.length;
 f.orderedSection.end_byte=f.bytes.length;f.orderedSection.structural_segments=f.source_units.slice(0,-1).map(u=>({kind:'separator',start_byte:u.end_byte,end_byte:u.end_byte+1,text_sha256:sha('\n')}));
 const store=createMemoryPhase1AStore();let raw;
 const provider=createModelProvider({provider:'synthetic-offline',model:'reported-result',complete:async request=>{
  if(request.purpose==='section-reconciliation')return {resolved_reference_ids:[],clarifications:[],links:[]};
  const i=request.sequence_index,bid=request.section_context.candidates.find(c=>c.concept_id==='bid.proposal');
  const value=i===0?{bidder:'Party 1',target:'Target',proposal_date:'2025-01-23',consideration:'$20 per share',proposal_label:null,source_binding_characterisation:null}:i===1?fixture().value:{decision_date:null,relative_time:null,decision_body:'Board',decision_action:'Continue only at a higher price',subject:'Party 1 proposal',conditions:['Higher price required'],related_event_references:[{kind:'PRIOR_CONTEXT',concept_id:'bid.proposal',candidate_id:bid.candidate_id,evidence_span_id:bid.evidence_span_id}],proposal_response_category:'CONDITIONAL_REFUSAL',proposal_response_stated_reason:null};
  const candidate={concept_id:i===0?'bid.proposal':i===1?concept:'governance.decision',value,quotation:request.source_unit.text,field_evidence:Object.fromEntries(Object.keys(value).map(k=>[k,i===2&&k==='related_event_references'?{origin:'PRIOR_CONTEXT',evidence_span_ids:[bid.evidence_span_id]}:{origin:'CURRENT_EVIDENCE',evidence_span_ids:[]}]))};
  const output={candidates:[candidate],unresolved_references:[],proposed_coverage:{state:'COMPLETE',concept_ids:[candidate.concept_id]}};if(i===2)raw=JSON.stringify(output);return output;
 }});
 const sourceCore=createOrderedSectionSourceCore(f),engine=createPhase1AAnalysis({sourceCore,store,provider,extractionProfile:profile});
 const start=await engine.startStorylineAnalysis({transaction_id:f.transactionId,admission_set_id:f.admissionSetId,extraction_profile_id:profile.profile_id,idempotency_key:'reported-result',ordered_section:f.orderedSection});
 const result=await engine.resumeStorylineAnalysis(start.analysis_run_id);assert.equal(result.status,'ready',JSON.stringify(store.getRun(start.analysis_run_id).failure));
 const snapshot=store.getSnapshot(result.analysis_snapshot_id),calculation=snapshot.candidates.find(c=>c.concept_id===concept),decision=snapshot.candidates.find(c=>c.concept_id==='governance.decision');
 assert.equal(calculation.disposition,'resolved');assert.equal(calculation.reported_result_proof.quotation,sentence);assert.equal(calculation.reported_result_proof.scope,'REPORTED_RESULT_ONLY');assert.equal(decision.value.related_event_references[0].kind,'CANDIDATE');
 const records=store.listModelRuns(start.analysis_run_id);assert.equal(JSON.stringify(records.find(r=>r.response?.output?.candidates?.some(c=>c.concept_id==='governance.decision')).response.output),raw);
 const originalBid=snapshot.candidates.find(c=>c.concept_id==='bid.proposal'),owner=JSON.parse(raw).candidates[0];
 const normalise=require('../lib/storylines/process-profile-runtime').normaliseProcessCandidateInput;
 const args={profile,unit:f.source_units[2],contextPacket:{candidates:[originalBid]},sourceUnits:f.source_units,lookupOriginalCandidates:()=>[originalBid],verifyQuotation:require('../lib/storylines/phase1a-analysis').verifyQuotation};
 assert.equal(normalise(args,owner).related_event_references[0].kind,'CANDIDATE');
 for(const change of [b=>b.disposition='review_queue',b=>b.review_state='HELD',b=>b.extraction_profile_version='2.7.0',b=>b.document_id='foreign']){const altered=structuredClone(originalBid);change(altered);assert.throws(()=>normalise({...args,lookupOriginalCandidates:()=>[altered]},owner));}
 const recorded=records.find(r=>r.response?.output?.candidates?.some(c=>c.concept_id===concept));
 assert.throws(()=>require('../lib/storylines/phase1a-analysis').validateRecordedExtractionOutput({request:recorded.request,response:recorded.response,model_run_id:recorded.model_run_id,original_candidates:[],source_units:f.source_units}),/REPORTED_CANONICAL_SOURCE_CHANGED/);
 const validateRecorded=require('../lib/storylines/phase1a-analysis').validateRecordedExtractionOutput;
 const selected_background={start_byte:0,end_byte:f.bytes.length,units:f.source_units.map(({source_unit_id,start_byte,end_byte,text_sha256})=>({source_unit_id,start_byte,end_byte,text_sha256}))};
 const replayArgs={request:recorded.request,response:recorded.response,model_run_id:recorded.model_run_id,original_candidates:[],source_units:f.source_units,reported_calculation_source:{canonical_bytes:f.bytes,expected_source:{document_id:f.document.document_id,source_unit_id:f.source_units[1].source_unit_id,canonical_sha256:sha(f.bytes),selected_background}}};
 assert.deepEqual(validateRecorded(replayArgs).candidates[0],calculation);
 const foreign=structuredClone({...replayArgs,reported_calculation_source:undefined});foreign.request.source_unit=f.source_units[0];foreign.response.output.candidates[0].quotation=f.source_units[0].text;
 assert.throws(()=>validateRecorded({...foreign,reported_calculation_source:{...replayArgs.reported_calculation_source,expected_source:{...replayArgs.reported_calculation_source.expected_source,source_unit_id:f.source_units[0].source_unit_id}}}),/REPORTED_FULL_UNIQUE_SENTENCE_REQUIRED/);
 const reopened=createPhase1AAnalysis({sourceCore,store,extractionProfile:profile,provider:createModelProvider({provider:'synthetic-offline',model:'reported-result',complete:async()=>{throw Error('NO_REPEAT');}})});
 assert.equal((await reopened.resumeStorylineAnalysis(start.analysis_run_id)).analysis_snapshot_id,result.analysis_snapshot_id);assert.deepEqual(store.listModelRuns(start.analysis_run_id),records);
});
for(const profile of [api.REPORTED_CALCULATION_PROCESS_PROFILE,require('../lib/storylines/phase2-proposal-origin-profile').PROPOSAL_ORIGIN_PROCESS_PROFILE])test(`${profile.version} provider and source audit use the exact new schema, preserving weaker-audit refusals`,async()=>{
 const audit=require('../lib/storylines/phase1c-candidate-source-audit');
 const stable=v=>Array.isArray(v)?v.map(stable):v&&typeof v==='object'?Object.fromEntries(Object.keys(v).sort().map(k=>[k,stable(v[k])])):v;
 const binding={profile_id:profile.profile_id,version:profile.version,process_contract_version:profile.process_contract_version,occurrence_identity_version:profile.occurrence_identity_version,concepts_digest:sha(JSON.stringify(stable(profile.concepts)))};audit.assertPhase2BatchBinding(binding);
 assert.equal(audit.assertCandidateSourceAuditSnapshotProfile({extraction_profile:profile},audit.PHASE2_CONCEPT_FIT_SOURCE_AUDIT_PROFILE),'PHASE2_CONCEPT_FIT');
 assert.throws(()=>audit.assertCandidateSourceAuditSnapshotProfile({extraction_profile:profile},audit.PHASE2_CANDIDATE_SOURCE_AUDIT_PROFILE));
 let prompt,calls=0;const provider=require('../lib/storylines/codex-cli-model-provider').createCodexCliModelProvider({transport:async input=>{prompt=input.stdin;calls++;throw Error('OFFLINE_CAPTURE');}});
 const request={purpose:'candidate-source-audit',contract_version:audit.PHASE2_CONCEPT_FIT_SOURCE_AUDIT_PROFILE.contract_version,source_audit_profile:audit.PHASE2_CONCEPT_FIT_SOURCE_AUDIT_PROFILE,audit_batch_id:'reported-result',target_process_profile_binding:binding,target_candidate_ids:['candidate:premium'],candidates:[{candidate_id:'candidate:premium',concept_id:concept,value:fixture().value,extraction_profile_id:profile.profile_id,extraction_profile_version:profile.version}],reference_candidate_ids:[],reference_candidates:[],source_units:[]};
 await assert.rejects(provider.complete(request),/OFFLINE_CAPTURE/);assert.match(prompt,/reported_result_text/);assert.match(prompt,/not arithmetic verification/);assert.match(prompt,/Null values and empty arrays/);
 if(profile.version==='2.9.0'){assert.match(prompt,/only for terms expressly offered or indicated by the prospective buyer/);assert.match(prompt,/target or its representative as position_owner/);assert.match(prompt,/not a completed withdrawal/);}
 const stale=structuredClone(request);stale.candidates[0].extraction_profile_version='2.7.0';await assert.rejects(provider.complete(stale),/PROCESS_PROFILE_BINDING_INVALID/);assert.equal(calls,1);
 await assert.rejects(provider.complete({purpose:'source-unit-extraction',extraction_profile:profile,source_unit:{text:fixture().value.reported_result_text}}),/OFFLINE_CAPTURE/);assert.match(prompt,/SOURCE_REPORTED PREMIUM percentage/);assert.equal(calls,2);
 if(profile.version==='2.9.0'){assert.match(prompt,/target or its representative as position_owner/);assert.match(prompt,/not a completed withdrawal/);}
});
test('saved 2.7 extraction request identities remain byte-identical after 2.8 integration',{skip:!fs.existsSync(path.resolve(__dirname,'../.extract-runs/qts-meeting-detail-development-20261019/frozen.json'))},()=>{
 const directory=path.resolve(__dirname,'../.extract-runs/qts-meeting-detail-development-20261019'),read=name=>JSON.parse(fs.readFileSync(path.join(directory,name))),frozen=read('frozen.json');
 const journals=fs.readdirSync(path.join(directory,'journal')).map(name=>read('journal/'+name));
 assert.equal(sha(fs.readFileSync(frozen.binary)),frozen.binary_sha256);
 for(const [file,digest]of Object.entries(frozen.files))assert.equal(sha(fs.readFileSync(path.join(directory,file))),digest);
 for(const stage of [0,1])assertHistoricalRequest(frozen,read(`stage-${stage}-request.json`),journals,path.join(directory,'journal'));
});
function assertHistoricalRequest(frozen,request,rows,journalDirectory){
 const {checkedHistoricalInvocationBase,describeCodexCliRequest}=require('../lib/storylines/codex-cli-model-provider');
 const {output_contract_version,output_contract_digest,...base}=rows.find(row=>row.provider_invocation).provider_invocation;
 assert.equal(base.binary_file_identity.resolved_path,fs.realpathSync(frozen.binary));
 const providerInvocationBase=checkedHistoricalInvocationBase(base,{...frozen.settings,binaryPath:frozen.binary});
 const identity=describeCodexCliRequest(request,{providerInvocationBase,maxInputBytes:frozen.settings.maxInputBytes});
 const saved=rows.find(row=>row.request_digest===identity.requestIdentity);assert(saved,'Historical request changed');
 assert.equal(sha(identity.prompt),saved.request_digest);assert.deepEqual(identity.providerInvocation,saved.provider_invocation);
 const journal=require('../lib/storylines/codex-cli-response-journal').createFileCodexCliResponseJournal({directory:journalDirectory});
 assert.deepEqual(journal.readReceivedAttempt({attempt_id:saved.attempt_id,request_digest:identity.requestIdentity,
   provider_invocation:identity.providerInvocation}).provider_invocation,saved.provider_invocation);
}
test('saved 2.8 premium requests and native invocation identities survive opt-in 2.9 unchanged',{skip:!fs.existsSync(path.resolve(__dirname,'../.extract-runs/inphi-reported-premium-development-20261019/frozen.json'))},()=>{
 const directory=path.resolve(__dirname,'../.extract-runs/inphi-reported-premium-development-20261019'),read=name=>JSON.parse(fs.readFileSync(path.join(directory,name))),frozen=read('frozen.json');
 assert.equal(sha(fs.readFileSync(frozen.binary)),frozen.binary_sha256);
 for(const [file,digest]of Object.entries(frozen.files))assert.equal(sha(fs.readFileSync(path.join(directory,file))),digest);
 for(const stage of [0,1,2]){
  const rows=fs.readdirSync(path.join(directory,`journal-${stage}`)).map(name=>read(`journal-${stage}/${name}`));
  assertHistoricalRequest(frozen,read(`stage-${stage}-request.json`),rows,path.join(directory,`journal-${stage}`));
 }
});
