'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const engine=require('../lib/storylines/phase1a-analysis');
const profile=require('../lib/storylines/phase2-expanded-context-profile').EXPANDED_CONTEXT_PROCESS_PROFILE;
const old=require('../lib/storylines/phase2-reported-occurrence-profile').REPORTED_OCCURRENCE_PROCESS_PROFILE;
test('larger explicit request cap preserves all mandatory context, but does not enlarge the context budget',async()=>{
  const h=require('./helpers/phase1c-ordered-section-fixture');
  for(const repetitions of [80,150])for(const p of [old,profile]){
    const f=h.createOrderedSectionFixture(),unit=f.source_units[0],requests=[];
    const provider=require('../lib/storylines/phase1a-model-provider').createModelProvider({
      provider:'SYNTHETIC_OFFLINE',model:'NO_MODEL',complete:async request=>{
        requests.push(request);if(request.sequence_index!==0)throw Error('OFFLINE_CAPTURE_COMPLETE');
        return {candidates:[],unresolved_references:Array.from({length:28},(_,i)=>({
          reference_text:i+' '+('unresolved '.repeat(repetitions)),quotation:unit.text})),
        proposed_coverage:{state:'COMPLETE',concept_ids:[]}};
      }});
    const store=engine.createMemoryPhase1AStore(),analysis=engine.createPhase1AAnalysis({
      sourceCore:h.createOrderedSectionSourceCore(f),store,provider,extractionProfile:p});
    const start=await analysis.startStorylineAnalysis({transaction_id:f.transactionId,admission_set_id:f.admissionSetId,
      extraction_profile_id:p.profile_id,idempotency_key:'capacity-only',ordered_section:f.orderedSection,
      extraction_prompt_version:'1.4.0',persistent_source_evidence:{
        version:'storylines-persistent-source-evidence/1.0.0',sources:[{
          transaction_id:f.transactionId,admission_set_id:f.admissionSetId,
          ...Object.fromEntries(['document_id','source_unit_id','start_byte','end_byte','text_sha256'].map(k=>[k,unit[k]]))}]}});
    await analysis.resumeStorylineAnalysis(start.analysis_run_id);
    if(p===profile&&repetitions===80){
      assert.equal(requests.length,2);
      const request=requests[1],bytes=Buffer.byteLength(JSON.stringify(request));
      assert(bytes>old.limits.max_extraction_request_bytes&&bytes<=p.limits.max_extraction_request_bytes);
      assert.equal(request.section_context.unresolved_references.length,28);
      assert.equal(request.section_context.prior_source_evidence.sources[0].evidence.quotation,unit.text);
      let rendered;
      const native=require('../lib/storylines/codex-cli-model-provider').createCodexCliModelProvider({
        maxInputBytes:262144,transport:async input=>{rendered=input.stdin;throw Error('OFFLINE_NATIVE_CAPTURE');}});
      await assert.rejects(native.complete(request),/OFFLINE_NATIVE_CAPTURE/);
      assert(Buffer.byteLength(rendered)<262144);
    }else{
      assert.equal(requests.length,1);
      assert.equal(store.getRun(start.analysis_run_id).failure.message,
        'PERSISTENT_SOURCE_EVIDENCE_MANDATORY_CONTEXT_BOUND_EXCEEDED');
    }
  }
});

test('actual source64 sizing keeps the complete recorded prefix and all earlier role passages, without adopting old results',async t=>{
  const fs=require('node:fs'),path=require('node:path');
  const directory=path.resolve(__dirname,'../.extract-runs/qts-normal-profile210-prompt14-proof-processing-20261019-v1/work');
  if(!fs.existsSync(path.join(directory,'local-source-bundle.json')))return t.skip('Private pilot absent');
  const original=engine.createFilePhase1AStore({directory:path.join(directory,'analysis'),readOnly:true});
  const saved=original.listRuns()[0],models=original.listModelRuns(saved.analysis_run_id);
  const store=engine.createMemoryPhase1AStore();store.putRun(saved);models.forEach(row=>store.putModelRun(row));
  store.putSnapshot(original.getSnapshot(saved.analysis_snapshot_id));
  const loaded=require('../lib/storylines/local-source-bundle').loadLocalSourceBundle({directory});
  const analysis=engine.createPhase1AAnalysis({sourceCore:loaded.sourceCore,store,extractionProfile:old,
    provider:{complete(){throw Error('NO_PROVIDER_CALL');}}});
  await analysis.resumeStorylineAnalysis(saved.analysis_run_id);
  const run=store.getRun(saved.analysis_run_id);
  assert.equal(run.completed_source_unit_ids.length,64);
  const admission={documents:[loaded.document],sourceUnits:loaded.bundle.source_units,sourceGaps:[],
    documentBytes:new Map([[loaded.document.document_id,loaded.readCanonicalBytes()]])};
  assert.throws(()=>analysis.rebuildSavedExtractionRequest({run,admission,sequenceIndex:64,unitResults:run.unit_results}),
    /MANDATORY_CONTEXT_BOUND_EXCEEDED/);
  const planner=engine.createPhase1AAnalysis({sourceCore:{state:'READY'},extractionProfile:profile,
    provider:{complete(){throw Error('NO_PROVIDER_CALL');}}});
  const request=planner.rebuildSavedExtractionRequest({run:{...run,extraction_profile:profile},
    admission,sequenceIndex:64,unitResults:run.unit_results});
  assert(Buffer.byteLength(JSON.stringify(request))<=131072);
  assert.equal(request.section_context.unresolved_references.length,28);
  const sources=request.section_context.prior_source_evidence.sources;
  assert.deepEqual(sources.map(row=>row.evidence.source_unit_id),
    [12,20,26,63].map(index=>loaded.bundle.source_units[index].source_unit_id));
  for(const row of sources)assert.equal(row.evidence.quotation,
    loaded.bundle.source_units.find(unit=>unit.source_unit_id===row.evidence.source_unit_id).text);
  assert.deepEqual(original.listRuns()[0],saved);
  assert.deepEqual(original.listModelRuns(saved.analysis_run_id),models);
});
