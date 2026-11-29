'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {createHash}=require('node:crypto');
const occurrence=require('../lib/storylines/reported-result-occurrence');
const source=require('../lib/storylines/phase2-reported-occurrence-profile');
const sha=x=>createHash('sha256').update(x).digest('hex');
const contract='storylines-process-extraction/2.16.0';
function fixture(amount='30',date='September 29, 2020') {
  const comparison=`Inphi’s closing share price on ${date}.`;
  const sentence=`The per share price proposed represented a premium of approximately ${amount}% over ${comparison}`;
  const value={calculation_kind:'PREMIUM',subject:'Disclosed premium',inputs:[],formula:null,
    result_amount:amount,result_unit:'PERCENT',result_currency:null,result_basis:null,
    conversion_inputs:[],conversion_formula:null,result_origin:'SOURCE_REPORTED',related_event_references:[],
    reported_result_text:sentence,reported_result_clause:sentence,reported_comparison_text:comparison};
  const canonical_bytes=Buffer.from(sentence),text_sha256=sha(canonical_bytes);
  const source_unit={document_id:'document:fixture',source_unit_id:'source-unit:fixture',
    start_byte:0,end_byte:canonical_bytes.length,text_sha256,text:sentence};
  return {value,source_unit,canonical_bytes,expected_source:{canonical_sha256:text_sha256,
    document_id:source_unit.document_id,source_unit_id:source_unit.source_unit_id,
    selected_background:{start_byte:0,end_byte:canonical_bytes.length,units:[{
      source_unit_id:source_unit.source_unit_id,start_byte:0,end_byte:canonical_bytes.length,text_sha256}]}},
    process_contract_version:contract};
}
test('explicit v3 proves all three Inphi premium-of sentences without changing values or old refusal',()=>{
  for(const [amount,date] of [['30','September 29, 2020'],['33','October 6, 2020'],['38','October 8, 2020']]){
    const input=fixture(amount,date),before=structuredClone(input.value);
    assert.throws(()=>source.verifyReportedOccurrenceSource({...input,process_contract_version:'storylines-process-extraction/2.14.0'}),/REPORTED_OCCURRENCE_COMPARISON/);
    const proof=source.verifyReportedOccurrenceSource(input);
    assert.equal(proof.schema,'canonical-reported-result-occurrence-proof/3');
    assert.equal(proof.occurrence.schema,'source-reported-result-occurrence-proof/3');
    assert.equal(proof.occurrence.percent.quotation,amount+'%');
    assert.equal(proof.occurrence.comparison.quotation,`Inphi’s closing share price on ${date}.`);
    assert(proof.occurrence.clause.quotation.includes('approximately'));
    assert.equal(proof.semantic_field_audit,'REQUIRED');assert.equal(proof.human_review,'NOT_REVIEWED');
    assert.equal(Object.hasOwn(proof,'disposition'),false);assert.deepEqual(input.value,before);
  }
});
test('explicit 2.16 generic routing preserves 2.15 completeness and refuses substituted profile identity',()=>{
  const {PREMIUM_OF_PROCESS_PROFILE:profile}=require('../lib/storylines/phase2-premium-of-profile');
  const {ORAL_CONFIRMATION_PROCESS_PROFILE:previous}=require('../lib/storylines/phase2-oral-confirmation-profile');
  const runtime=require('../lib/storylines/process-profile-runtime'),value=fixture().value;
  const before=JSON.stringify(previous);
  assert.equal(profile.reported_result_occurrence_version,'3.0.0');
  assert.equal(runtime.isSupportedProcessProfile(profile),true);
  assert.deepEqual(runtime.validateProcessValueForProfile(profile,'process.consideration_calculation',value),value);
  assert.equal(runtime.isProcessValueCompleteForProfile(profile,'process.consideration_calculation',value),true);
  const restored=structuredClone(profile);restored.version=previous.version;restored.process_contract_version=previous.process_contract_version;
  restored.reported_result_occurrence_version=previous.reported_result_occurrence_version;
  restored.concepts['process.consideration_calculation']=structuredClone(previous.concepts['process.consideration_calculation']);
  assert.deepEqual(restored,previous);assert.equal(JSON.stringify(previous),before);
  assert.equal(runtime.isSupportedProcessProfile({...profile,reported_result_occurrence_version:'2.0.0'}),false);
  assert.equal(require('../lib/server/ordinary-analysis-profile-resolver').resolveOrdinaryAnalysisProfiles({extractionProfileKey:'phase2-premium-of/2.16'}),null);
});
test('v3 rejects changed reported amount, approximation, base, source identity and invented calculations',()=>{
  const changes=[
    x=>{x.value.result_amount='31';},
    x=>{x.value.result_origin='CALCULATED';},
    x=>{x.value.formula='145 / 100 - 1';},
    x=>{x.value.reported_result_text=x.value.reported_result_text.replace('approximately ','');
      x.value.reported_result_clause=x.value.reported_result_text;},
    x=>{x.value.reported_comparison_text='Inphi’s closing share price on October 6, 2020.';},
    x=>{x.value.reported_comparison_text='closing share price on September 29, 2020.';},
    x=>{x.value.reported_result_clause=x.value.reported_result_clause.replace('The per share price proposed represented a ','');},
    x=>{x.source_unit.document_id='foreign';},
    x=>{x.source_unit.text_sha256='0'.repeat(64);},
    x=>{x.canonical_bytes=Buffer.from(x.source_unit.text.replace('30%','31%'));},
    x=>{x.expected_source.selected_background.units[0].end_byte--;},
    x=>{x.process_contract_version='storylines-process-extraction/2.15.0';}
  ];
  for(const change of changes){const x=fixture();change(x);assert.throws(()=>source.verifyReportedOccurrenceSource(x));}
});
function replaceSentence(x,sentence,comparison= x.value.reported_comparison_text,clause=sentence){
  x.value.reported_result_text=sentence;x.value.reported_result_clause=clause;x.value.reported_comparison_text=comparison;
  x.canonical_bytes=Buffer.from(sentence);x.source_unit.text=sentence;x.source_unit.end_byte=x.canonical_bytes.length;
  x.source_unit.text_sha256=sha(x.canonical_bytes);x.expected_source.canonical_sha256=sha(x.canonical_bytes);
  x.expected_source.selected_background.end_byte=x.canonical_bytes.length;
  Object.assign(x.expected_source.selected_background.units[0],{end_byte:x.canonical_bytes.length,text_sha256:sha(x.canonical_bytes)});
  return x;
}
test('v3 refuses non-premium wording, repeated percentages and clipped compound comparisons',()=>{
  for(const transform of [
    s=>s.replace('premium of','discount of'),
    s=>s.replace('30%','30 percentage points'),
    s=>s.replace('approximately 30%','30% to 35%'),
    s=>s.replace('approximately','allegedly')
  ]){const x=fixture();replaceSentence(x,transform(x.source_unit.text));assert.throws(()=>source.verifyReportedOccurrenceSource(x));}
  const x=fixture(),clause=x.value.reported_result_clause.replace(/\.$/,''),comparison=x.value.reported_comparison_text.replace(/\.$/,'');
  replaceSentence(x,clause+' and the trailing VWAP.',comparison,clause);
  assert.throws(()=>source.verifyReportedOccurrenceSource(x),/REPORTED_OCCURRENCE_/);
  const y=fixture('40','October 8, 2020');
  const sentence='Also on October 9, 2020, the Audit Committee of the Inphi Board met in a regularly scheduled meeting and discussed, among other things, the written non-binding proposal received from Marvell earlier that day, noting that the proposed purchase price represented a premium of approximately 40% to the closing price per Inphi Share of $116.13 on October 8, 2020, and that the proposal contemplated a fixed exchange ratio as to approximately 60% of the consideration that could increase or decrease the total deal value as Marvell’s share price changed.';
  replaceSentence(y,sentence,'the closing price per Inphi Share of $116.13 on October 8, 2020,',sentence.split(' and that')[0]);
  assert.throws(()=>source.verifyReportedOccurrenceSource(y),/REPORTED_OCCURRENCE_PARENTHESIS_DEPTH/);
});
test('existing premium ordering keeps exact v2 proof fields and v3 cannot be relabelled as v2',()=>{
  const x=fixture();replaceSentence(x,x.source_unit.text.replace('a premium of approximately 30%','approximately 30% premium'));
  const old=source.verifyReportedOccurrenceSource({...x,process_contract_version:'storylines-process-extraction/2.14.0'});
  const newer=source.verifyReportedOccurrenceSource(x);
  const {proof_id:oldId,schema:oldSchema,...oldFields}=old.occurrence;
  const {proof_id:newId,schema:newSchema,...newFields}=newer.occurrence;
  assert.deepEqual(newFields,oldFields);assert.notEqual(newId,oldId);
  const binding=source.deriveReportedOccurrenceBinding(x.value,contract);
  const value={...x.value};delete value.reported_comparison_text;delete value.reported_result_clause;
  assert.throws(()=>occurrence.verifyParenthesisedReportedResultOccurrence({value,source_text:x.source_unit.text,binding}),/REPORTED_OCCURRENCE_VERSION/);
  const bad={...binding,percent:{...binding.percent,start_byte:binding.percent.start_byte+1}};
  assert.throws(()=>occurrence.verifyPremiumOfReportedResultOccurrence({value,source_text:x.source_unit.text,binding:bad}));
});
test('explicit 2.16 public engine, audit and cold reopen preserve numeric and semantic independence',async()=>{
  const engine=require('../lib/storylines/phase1a-analysis');
  const {createModelProvider}=require('../lib/storylines/phase1a-model-provider');
  const helpers=require('./helpers/phase1c-ordered-section-fixture'),f=helpers.createOrderedSectionFixture();
  const {PREMIUM_OF_PROCESS_PROFILE:profile}=require('../lib/storylines/phase2-premium-of-profile');
  const values=[fixture().value,{...fixture('33','October 6, 2020').value,subject:'Unsupported subject'},
    {...fixture('38','October 8, 2020').value,reported_comparison_text:'closing share price on October 8, 2020.'}];
  const texts=['Earlier background.',values.map(v=>v.reported_result_text).join(' '),'Later background.'];
  f.bytes=Buffer.from(texts.join('\n'));let offset=0;
  f.source_units=f.source_units.map((unit,index)=>{const row={...unit,text:texts[index],start_byte:offset,
    end_byte:offset+Buffer.byteLength(texts[index]),text_sha256:sha(texts[index])};offset=row.end_byte+1;return row;});
  f.document.canonical_sha256=sha(f.bytes);f.document.canonical_byte_derivation.canonical_byte_length=f.bytes.length;
  f.orderedSection.end_byte=f.bytes.length;
  f.orderedSection.structural_segments=f.source_units.slice(0,-1).map(unit=>({kind:'separator',start_byte:unit.end_byte,
    end_byte:unit.end_byte+1,text_sha256:sha('\n')}));
  const sourceCore=helpers.createOrderedSectionSourceCore(f),store=engine.createMemoryPhase1AStore();
  const provider=createModelProvider({provider:'offline-test',model:'premium-of',complete:async request=>{
    if(request.purpose==='section-reconciliation')return {resolved_reference_ids:[],clarifications:[],links:[]};
    const candidates=request.sequence_index===1?values.map(value=>({concept_id:'process.consideration_calculation',value,
      quotation:value.reported_result_text,field_evidence:Object.fromEntries(Object.keys(value).map(key=>[key,{origin:'CURRENT_EVIDENCE',evidence_span_ids:[]}]))})):[];
    return {candidates,unresolved_references:[],proposed_coverage:{state:'COMPLETE',concept_ids:candidates.length?['process.consideration_calculation']:[]}};
  }});
  const api=engine.createPhase1AAnalysis({sourceCore,store,provider,extractionProfile:profile});
  const startInput={transaction_id:f.transactionId,admission_set_id:f.admissionSetId,
    extraction_profile_id:profile.profile_id,idempotency_key:'premium-of-integration',ordered_section:f.orderedSection,
    extraction_prompt_version:'1.5.0',candidate_proof_processing:{version:'reported-occurrence-candidate-disposition/1',mode:'DEVELOPMENT'}};
  await assert.rejects(api.startStorylineAnalysis({...startInput,extraction_prompt_version:'1.4.0'}),/RECENT_MEETING_PROFILE_PROMPT_REQUIRED/);
  const started=await api.startStorylineAnalysis(startInput);
  const result=await api.resumeStorylineAnalysis(started.analysis_run_id);
  assert.equal(result.status,'ready',JSON.stringify(store.getRun(started.analysis_run_id).failure));
  const run=store.getRun(started.analysis_run_id),snapshot=store.getSnapshot(result.analysis_snapshot_id),before=JSON.stringify(snapshot);
  assert.equal(snapshot.candidates.length,3);
  assert.equal(snapshot.candidates.filter(c=>c.reported_result_proof?.schema==='canonical-reported-result-occurrence-proof/3').length,2);
  const held=snapshot.candidates.find(c=>c.value.result_amount==='38');
  assert.equal(held.disposition,'review_queue');assert.match(held.disposition_reason,/REPORTED_OCCURRENCE_COMPARISON/);
  const context={run,snapshot,modelRuns:store.listModelRuns(run.analysis_run_id),sourceUnits:f.source_units,
    canonicalBytes:f.bytes,documents:[f.document],sourceGaps:[]};
  const verify=require('../lib/storylines/candidate-proof-processing-verification').verifyCandidateProofProcessing;
  const verified=verify(context);assert.equal(verified.holds.length,1);assert.equal(verified.holds[0].candidate_id,held.candidate_id);
  const child=require('node:child_process').spawnSync(process.execPath,['-e',`
    const x=JSON.parse(require('node:fs').readFileSync(0,'utf8'));
    x.canonicalBytes=Buffer.from(x.canonicalBytes.data);
    process.stdout.write(JSON.stringify(require('./lib/storylines/candidate-proof-processing-verification').verifyCandidateProofProcessing(x)));
  `],{cwd:require('node:path').resolve(__dirname,'..'),input:JSON.stringify(context),encoding:'utf8',timeout:30000,maxBuffer:4*1024*1024});
  assert.equal(child.status,0,child.stderr);assert.deepEqual(JSON.parse(child.stdout),verified);
  const noCalls=createModelProvider({provider:'offline-test',model:'premium-of',complete:async()=>{throw Error('NO_NEW_CALL');}});
  const cold=engine.createPhase1AAnalysis({sourceCore,store,provider:noCalls,extractionProfile:profile});
  assert.equal((await cold.resumeStorylineAnalysis(run.analysis_run_id)).analysis_snapshot_id,snapshot.analysis_snapshot_id);
  const audit=require('../lib/storylines/phase1c-candidate-source-audit'),runner=require('../lib/storylines/phase1c-candidate-source-audit-runner');
  const format=require('../lib/storylines/phase1c-candidate-source-audit-format');
  const auditProvider=createModelProvider({provider:'offline-test',model:'audit',parameters:{
    output_contract_version:format.PHASE2_CONCEPT_FIT_SOURCE_AUDIT_OUTPUT_CONTRACT_VERSION,
    output_contract_digest:format.PHASE2_CONCEPT_FIT_SOURCE_AUDIT_OUTPUT_CONTRACT_DIGEST},complete:async request=>({
      audit_batch_id:request.audit_batch_id,target_process_profile_binding:request.target_process_profile_binding,
      findings:request.target_candidate_ids.map(id=>{const c=request.candidates.find(c=>c.candidate_id===id),citations=[{source_unit_id:c.source_unit_id,quotation:c.evidence.quotation}];
        return {candidate_id:id,source_findings:[],field_support:audit.candidateSourceAuditValuePointers(c.value).map(json_pointer=>
          json_pointer==='/subject'&&c.value.subject==='Unsupported subject'?{json_pointer,origin:'UNSUPPORTED',citations:[]}:
            {json_pointer,origin:'CANDIDATE_QUOTATION',citations}),concept_fit:{state:'SUPPORTED',reason:'Synthetic independent source review.',citations}};}),audit_proposals:[]})});
  const args={analysis_snapshot:snapshot,candidate_proof_context:context,
    store:require('../lib/storylines/phase1c-candidate-source-audit-store').createMemoryCandidateSourceAuditStore(),
    provider:auditProvider,profile:audit.PHASE2_CONCEPT_FIT_SOURCE_AUDIT_PROFILE,idempotency_key:'premium-audit',max_model_calls:10};
  assert.equal((await runner.runCandidateSourceAudit(args)).status,'ready');
  const reread=runner.readCandidateSourceAuditResult({...args,provider:noCalls});
  assert.deepEqual(reread.candidate_proof_holds,verified.holds);
  const target=snapshot.candidates.find(c=>c.value.subject==='Unsupported subject');
  assert.equal(reread.audit.field_support_assessments.find(c=>c.candidate_id===target.candidate_id).evidence_state,'PARTIAL');
  assert.equal(JSON.stringify(store.getSnapshot(snapshot.analysis_snapshot_id)),before);
});
