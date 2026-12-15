'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {createOrdinaryAnalysisResultFixture}=require('./helpers/ordinary-analysis-result-fixture');
const legacyProfile=require('../lib/storylines/phase2-reported-occurrence-profile').REPORTED_OCCURRENCE_PROCESS_PROFILE;
const auditProfile=require('../lib/server/ordinary-analysis-profile-resolver').DEVELOPMENT_SIXTEEN_SOURCE_AUDIT_PROFILE;
const packageApi=require('../lib/server/ordinary-analysis-result-package');
const sha=bytes=>crypto.createHash('sha256').update(bytes).digest('hex');
const root=path.resolve(__dirname,'..'),relative=file=>path.relative(root,file);
const save=(file,value)=>fs.writeFileSync(file,JSON.stringify(value),{flag:'wx',mode:0o600});

for(const [sameResponse,processing,recent]of [[false,false,false],[true,false,false],[true,true,false],[true,true,true]])test(`job${recent?'1.8':processing?'1.7':'1.6'} private package feeds existing reading preparation and compiler with ${sameResponse?'same-response source anchor':'prior candidate reference'}`,async t=>{
 const profile=recent?require('../lib/storylines/phase2-recent-meeting-occurrence-profile').RECENT_MEETING_OCCURRENCE_PROCESS_PROFILE:legacyProfile;
 const bidQuote='Buyer proposed $75 per share for Target on May 7, 2021.';
 const premiumQuote=recent?'That proposal represented (a 22% premium to VWAP and approximately 19% premium to the May 6 closing price) and included a dividend.':'That proposal represented approximately 19% premium to the May 6 closing price.';
 const heldQuote='The offer represented a 22% premium to the closing price and a 20.5% premium to the trailing VWAP and included a dividend.';
 const text=bidQuote+(sameResponse?' ':'</p><p>')+premiumQuote+(processing?' '+heldQuote:'');
 const saved=await createOrdinaryAnalysisResultFixture(t,{extractionProfile:profile,sourceAuditProfile:auditProfile,
  assessmentPartition:'DEVELOPMENT',extractionPromptVersion:recent?'1.5.0':'1.4.0',roleSourceSelection:true,
  roleSourceSelectionVersion:'ordinary-role-source-selection/2',sourceText:text,
  ...(processing?{candidateProofProcessing:{version:'reported-occurrence-candidate-disposition/1',mode:'DEVELOPMENT'}}:{}),
  extractionCandidateFactory:request=>{
   if(!request.source_unit.text.includes(bidQuote)&&!request.source_unit.text.includes(premiumQuote))return [];
   const rows=[{concept_id:'bid.proposal',quotation:bidQuote,value:{bidder:'Buyer',target:'Target',proposal_date:'2021-05-07',
    consideration:'$75 per share',proposal_label:null,source_binding_characterisation:null}},
    {concept_id:'process.consideration_calculation',quotation:premiumQuote,value:{calculation_kind:'PREMIUM',subject:'Reported premium',
     inputs:[],formula:null,result_amount:'19',result_unit:'PERCENT',result_currency:null,result_basis:null,
     conversion_inputs:[],conversion_formula:null,result_origin:'SOURCE_REPORTED',reported_result_text:premiumQuote,
     reported_result_clause:recent?'approximately 19% premium to the May 6 closing price)':premiumQuote,reported_comparison_text:recent?'the May 6 closing price)':'the May 6 closing price.',
     related_event_references:[{kind:'SOURCE_ANCHOR',concept_id:'bid.proposal',quotation:bidQuote}]}},
    {concept_id:'contact.event',quotation:bidQuote,value:{contact_date:null,relative_time:null,actors:['Buyer'],contact_form:null,
     subject:'Synthetic held interpretation',conditions:[],related_event_references:[]}}];
   const selected=sameResponse?rows:request.source_unit.text.includes(bidQuote)?[rows[0],rows[2]]:[rows[1]];
   if(processing)selected.push({...structuredClone(rows[1]),quotation:heldQuote,value:{...structuredClone(rows[1].value),
    result_amount:'20.5',reported_result_text:heldQuote,reported_result_clause:'a 20.5% premium to the trailing VWAP',reported_comparison_text:'the trailing VWAP'}});
   if(selected[0].concept_id==='process.consideration_calculation'){
    const prior=request.section_context.candidates.find(row=>row.concept_id==='bid.proposal');assert(prior);
    selected[0].value.related_event_references=[{kind:'CANDIDATE',concept_id:'bid.proposal',candidate_id:prior.candidate_id,evidence_span_id:prior.evidence_span_id}];
   }
   return selected.map(row=>({...row,field_evidence:Object.fromEntries(Object.keys(row.value).map(key=>[key,
    !sameResponse&&key==='related_event_references'&&row.concept_id==='process.consideration_calculation'
     ?{origin:'PRIOR_CONTEXT',evidence_span_ids:[row.value.related_event_references[0].evidence_span_id]}
     :{origin:'CURRENT_EVIDENCE',evidence_span_ids:[]}]))}));
  },sourceAuditFindingFactory:(finding,request)=>{
   const candidate=request.candidates.find(row=>row.candidate_id===finding.candidate_id);
   return candidate.concept_id==='contact.event'?finding:{...finding,
    ...(candidate.concept_id==='bid.proposal'?{source_findings:Object.entries({PROPOSAL_BASIS:'BIDDER_COMMUNICATION',
     DOCUMENT_ORIGIN:'BIDDER_SIDE',COMMUNICATION_FORM:'CONCRETE_PROPOSAL',COMPOSITION:'SELF_CONTAINED'})
     .map(([kind,value])=>({kind,value,citations:[{source_unit_id:candidate.source_unit_id,quotation:bidQuote}]}))}:{}),
    concept_fit:{...finding.concept_fit,state:'SUPPORTED',reason:'Synthetic source fixture.'}};
  }});
 assert.equal(saved.job.schema,'storylines-ordinary-analysis-job/'+(recent?'1.8.0':processing?'1.7.0':'1.6.0'));
 const work=fs.mkdtempSync(path.join(root,'.extract-runs','registered-package-test-'));t.after(()=>fs.rmSync(work,{recursive:true,force:true}));
 const directory=path.join(work,'package'),calls=saved.provider.callCount;
 const verifier=require('../lib/storylines/candidate-proof-processing-verification');
 const originalVerify=verifier.verifyCandidateProofProcessing;let replayCount=0,replayMs=0;
 const engine=require('../lib/storylines/phase1a-analysis'),originalEngine=engine.storePhase1ASnapshot;
 let reconstructionCount=0;
 if(processing){engine.storePhase1ASnapshot=(...args)=>{reconstructionCount++;return originalEngine(...args);};
  t.after(()=>{engine.storePhase1ASnapshot=originalEngine;});}
 if(processing){verifier.verifyCandidateProofProcessing=(...args)=>{const start=performance.now();try{return originalVerify(...args);}
  finally{replayCount++;replayMs+=performance.now()-start;}};t.after(()=>{verifier.verifyCandidateProofProcessing=originalVerify;});}
 const measure=label=>{if(processing)t.diagnostic(JSON.stringify({phase:label,verification_calls:replayCount,verification_ms:Math.round(replayMs),proof_snapshot_rebuilds:reconstructionCount}));replayCount=0;replayMs=0;reconstructionCount=0;};
 const receipt=await packageApi.prepareOrdinaryAnalysisResultPackage({job:saved.job,sourceDirectory:saved.sourceDirectory,outputDirectory:directory,
  extractionProfile:profile,sourceAuditProfile:auditProfile});
 if(processing)assert.equal(reconstructionCount,1,'one complete reconstruction within package preparation');
 measure('prepare_package');
 assert.equal(receipt.schema,'storylines-ordinary-analysis-result-package/'+(recent?'1.4.0':processing?'1.3.0':'1.2.0'));assert.equal(receipt.files.length,5);
 const originalStore=require('../lib/storylines/phase1a-store').createFilePhase1AStore({directory:path.join(saved.sourceDirectory,'analysis'),readOnly:true});
 assert.deepEqual(JSON.parse(fs.readFileSync(path.join(directory,'analysis/registered-full-run.json'))),originalStore.getRun(saved.job.outcome.analysis_run_id));
 assert.deepEqual(JSON.parse(fs.readFileSync(path.join(directory,'analysis/registered-snapshot.json'))),originalStore.getSnapshot(saved.job.outcome.analysis_snapshot_id));
 for(const files of [[...receipt.files].reverse(),[...receipt.files,receipt.files[4]]]) {
  assert.throws(()=>packageApi.deriveOrdinaryAnalysisResultReceiptId({job:saved.job,files}),/RECEIPT_INVALID/);
 }
 const reopened=await packageApi.reopenOrdinaryAnalysisResultPackageWithArtifact({job:saved.job,directory,receipt,extractionProfile:profile,sourceAuditProfile:auditProfile});
 if(processing)assert.equal(reconstructionCount,1,'a separate reopen must independently reconstruct');
 measure('reopen_package');
 const store=require('../lib/storylines/phase1a-store').createFilePhase1AStore({directory:path.join(directory,'analysis'),readOnly:true});
 assert.equal(store.getRun(saved.job.outcome.analysis_run_id).unit_results,undefined);
 const scope={analysis_run_id:saved.job.outcome.analysis_run_id};
 const reader=require('../lib/server/storyline-read-scope').createSavedStorylineReadScopeReader({directory,reviewStore:{readByStorylineReleaseId:async()=>null}});
 const projection=await reader.read(scope),snapshot=reopened.verified_artifact.snapshot;
 const source_account=require('../lib/client/ordinary-chronological-account').projectOrdinaryChronologicalAccount(projection);
 const factsApi=require('../lib/server/saved-combined-fact-account');
 const reviewStore={readByStorylineReleaseId:async()=>null};
 let fact_account=await factsApi.readSavedCombinedFactAccount({directory,read_scope:scope,reviewStore});
 const holds=require('../lib/server/combined-source-audit-holds').prepareSavedSourceAuditHolds({snapshot,directory,source_account,fact_account,
  sourceAuditProfile:auditProfile});
 fact_account=await factsApi.readSavedCombinedFactAccount({directory,read_scope:scope,reviewStore,model_assessments:holds.model_assessments});
 const prepared=require('../lib/server/combined-event-preparation').prepareCombinedEvents({fact_account,source_account});
 assert.equal(prepared.event_account.events.length,1);assert(holds.model_assessments.length>0);
 const bundle=require('../lib/storylines/local-source-bundle').loadLocalSourceBundle({directory});
 const generation=require('../lib/server/combined-reading-generation');
 const request=generation.buildCombinedReadingGenerationRequest({source_account,fact_account,event_account:prepared.event_account,
  source_units:bundle.bundle.source_units,canonical_bytes:bundle.readCanonicalBytes(),event_ids:prepared.event_account.events.map(row=>row.event_id)});
 const reference=request.events[0].anchor,claim=text=>({text,references:[reference]});
 const output={schema:generation.OUTPUT_SCHEMA,request_id:request.request_id,proposed_claims:[{event_id:request.events[0].event_id,
  title:claim('Buyer proposal'),summary:[{...claim('$75 per share'),detail_section:'terms',card_role:'PROPOSAL_TERM',term_label:'CONSIDERATION'}],
  detail:{discussion:[],advice:[],decisions:[],terms:[],follow_up:[]},limitations:[]}]};
 const reading=require('../lib/server/combined-generated-reading-adapter').createCombinedGeneratedReading({source_account,fact_account,
  event_account:prepared.event_account,generations:[{request,output}]});
 const basis={source_account,fact_account,event_account:reading.event_account,source_index:reading.source_index,layout:reading.layout};
 const input=path.join(work,'reading');fs.mkdirSync(input,{mode:0o700});save(path.join(input,'basis.json'),basis);save(path.join(input,'reading.json'),reading);
 const descriptor=Object.fromEntries([['run','analysis/registered-full-run.json'],['snapshot','analysis/registered-snapshot.json'],
  ...(processing?[['model_runs','analysis/phase1a-analysis.json']]:[])]
  .map(([key,name])=>[key,{path:relative(path.join(directory,name)),sha256:receipt.files.find(row=>row.relative_path===name).sha256}]));
 const config={input_directory:relative(input),source_directory:relative(directory),output_directory:relative(path.join(work,'preview')),
  deal_name:'Synthetic private test',registration_key:'synthetic-private-test',reported_occurrence_analysis:descriptor};
 const prepare=require('../scripts/experiments/prepare-existing-deal-preview.cjs').prepare;
 await assert.rejects(prepare({...config,output_directory:relative(path.join(work,'missing-preview')),reported_occurrence_analysis:null}),/ANALYSIS_REQUIRED/);
 await assert.rejects(prepare({...config,reported_occurrence_analysis:{...descriptor,run:{...descriptor.run,sha256:'0'.repeat(64)}}}));
 if(processing){const {model_runs,...withoutModels}=descriptor;
  await assert.rejects(prepare({...config,output_directory:relative(path.join(work,'missing-models-preview')),reported_occurrence_analysis:withoutModels}));
  await assert.rejects(prepare({...config,output_directory:relative(path.join(work,'wrong-models-preview')),reported_occurrence_analysis:{...descriptor,model_runs:{...model_runs,sha256:'0'.repeat(64)}}}));}
 const reducedFile=path.join(work,'reduced-run.json');save(reducedFile,store.getRun(saved.job.outcome.analysis_run_id));
 await assert.rejects(prepare({...config,output_directory:relative(path.join(work,'reduced-preview')),
  reported_occurrence_analysis:{...descriptor,run:{path:relative(reducedFile),sha256:sha(fs.readFileSync(reducedFile))}}}));
 replayCount=0;replayMs=0;const result=await prepare(config);measure('prepare_preview');
 if(processing){const altered=JSON.parse(fs.readFileSync(path.join(directory,'analysis/phase1a-analysis.json')));
  altered.model_runs[altered.model_run_order[0]].purpose='candidate-source-audit';
  const changed=path.join(work,'changed-models.json');save(changed,altered);
  await assert.rejects(prepare({...config,output_directory:relative(path.join(work,'changed-models-preview')),
   reported_occurrence_analysis:{...descriptor,model_runs:{path:relative(changed),sha256:sha(fs.readFileSync(changed))}}}));}
 replayCount=0;replayMs=0;const compiled=await require('../lib/server/compiled-registered-reading').buildCompiledRegisteredReadingPackage({directory:root,
  registration:result.registration,...result.metadata});
 measure('compile');
 const calculation=compiled.value.event_details[0].proposal.calculations[0];
 assert.equal(calculation.reported_result.proof_scope,'RESULT_OCCURRENCE_ONLY');
 if(processing){assert.equal(compiled.value.event_details[0].proposal.calculations.length,1);
  assert(snapshot.candidates.some(row=>row.disposition_reason?.startsWith('REPORTED_OCCURRENCE_UNVERIFIED:')));}
 assert.equal(calculation.value.related_event_references[0].kind,sameResponse?'SOURCE_ANCHOR':'CANDIDATE');
 assert.deepEqual(calculation.value,snapshot.candidates.find(row=>row.concept_id==='process.consideration_calculation').value);
 assert(compiled.value.event_details[0].evidence_bank.some(row=>row.quotation===bidQuote));
 assert(compiled.value.event_details[0].evidence_bank.some(row=>row.quotation===premiumQuote));
 assert.equal(compiled.value.event_details[0].fact_acceptance,false);
 assert.equal(saved.provider.callCount,calls);assert.equal(result.provider_calls,0);
 assert.deepEqual(fact_account,basis.fact_account);assert(holds.model_assessments.every(row=>row.state==='UNRESOLVED'));
 assert(!JSON.stringify(compiled.value).includes('unit_results'));
 for(const row of receipt.files)assert.equal(sha(fs.readFileSync(path.join(directory,row.relative_path))),row.sha256);
 const publicResult=await packageApi.reopenOrdinaryAnalysisResultPackage({job:saved.job,directory,receipt,extractionProfile:profile,sourceAuditProfile:auditProfile});
 assert(!JSON.stringify(publicResult).includes('unit_results'));assert(!JSON.stringify(publicResult).includes('canonical_utf8_base64'));
 assert.throws(()=>packageApi.deriveOrdinaryAnalysisResultReceiptId({job:saved.job,files:receipt.files.slice(0,3)}),processing?/RECEIPT_INVALID/:/JOB_MISMATCH/);
 const fullRunFile=path.join(directory,'analysis/registered-full-run.json');fs.appendFileSync(fullRunFile,' ');
 await assert.rejects(packageApi.reopenOrdinaryAnalysisResultPackage({job:saved.job,directory,receipt,extractionProfile:profile,sourceAuditProfile:auditProfile}),/FILE_MISMATCH/);
});
