'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),path=require('node:path'),fs=require('node:fs');
const {createOrdinaryAnalysisResultFixture}=require('./helpers/ordinary-analysis-result-fixture');
const api=require('../lib/server/ordinary-analysis-result-package');
const extractionProfile=require('../lib/storylines/phase2-reported-occurrence-profile').REPORTED_OCCURRENCE_PROCESS_PROFILE;
const sourceAuditProfile=require('../lib/server/ordinary-analysis-profile-resolver').DEVELOPMENT_SIXTEEN_SOURCE_AUDIT_PROFILE;
const processing={version:'reported-occurrence-candidate-disposition/1',mode:'DEVELOPMENT'};
const first='The offer represented a 22% premium to the closing price',second='a 20.5% premium to the trailing VWAP';
const text=`${first} and ${second} and included a dividend.`;
test('job1.7 package retains original proof records and numeric hold despite supported semantic audit',async t=>{
 const saved=await createOrdinaryAnalysisResultFixture(t,{extractionProfile,sourceAuditProfile,extractionPromptVersion:'1.4.0',
  assessmentPartition:'DEVELOPMENT',roleSourceSelection:true,roleSourceSelectionVersion:'ordinary-role-source-selection/2',candidateProofProcessing:processing,
  sourceText:text,extractionCandidateFactory:request=>request.source_unit.text===text?[false,true].map(invalid=>{
   const value={calculation_kind:'PREMIUM',subject:'Reported premium',inputs:[],formula:null,result_amount:invalid?'20.5':'22',
    result_unit:'PERCENT',result_currency:null,result_basis:null,conversion_inputs:[],conversion_formula:null,result_origin:'SOURCE_REPORTED',
    related_event_references:[],reported_result_text:text,reported_result_clause:invalid?second:first,
    reported_comparison_text:invalid?'the trailing VWAP':'the closing price'};
   return {concept_id:'process.consideration_calculation',value,quotation:text,
    field_evidence:Object.fromEntries(Object.keys(value).map(key=>[key,{origin:'CURRENT_EVIDENCE',evidence_span_ids:[]}]))};
  }):[],sourceAuditFindingFactory:f=>({...f,concept_fit:{...f.concept_fit,state:'SUPPORTED'}})});
 assert.equal(saved.job.schema,'storylines-ordinary-analysis-job/1.7.0');
 const outputDirectory=path.join(saved.root,'proof-package');
 const receipt=await api.prepareOrdinaryAnalysisResultPackage({job:saved.job,sourceDirectory:saved.sourceDirectory,outputDirectory,extractionProfile,sourceAuditProfile});
 assert.equal(receipt.schema,'storylines-ordinary-analysis-result-package/1.3.0');assert.equal(receipt.files.length,5);
 const opened=await api.reopenOrdinaryAnalysisResultPackageWithArtifact({job:saved.job,directory:outputDirectory,receipt,extractionProfile,sourceAuditProfile});
 const candidates=opened.verified_artifact.snapshot.candidates;
 // Candidates are ordered by content-derived id, so select them by value.
 const supported=candidates.find(row=>row.value.result_amount==='22'),held=candidates.find(row=>row.value.result_amount==='20.5');
 assert.equal(candidates.length,2);assert.equal(supported.disposition,'resolved');assert.equal(held.disposition,'review_queue');
 assert(!held.reported_result_proof);
 assert(!JSON.stringify(opened.verified_artifact.projection).includes('raw_proposal'));
 const file=JSON.parse(fs.readFileSync(path.join(outputDirectory,'analysis/phase1a-analysis.json')));
 assert(JSON.stringify(file).includes('recorded-candidate-proof-processing/1'));
 const oldBinding=structuredClone(saved.job.request.binding);delete oldBinding.candidate_proof_processing;
 const old=require('../lib/storylines/ordinary-analysis-job').createOrdinaryAnalysisJob({request:saved.job.request.public,catalogue:{resolve:()=>oldBinding}});
 const oldReady={...structuredClone(old),status:'READY',version:saved.job.version,outcome:saved.job.outcome};
 await assert.rejects(api.prepareOrdinaryAnalysisResultPackage({job:oldReady,sourceDirectory:saved.sourceDirectory,
  outputDirectory:path.join(saved.root,'old-package'),extractionProfile,sourceAuditProfile}),/DIAGNOSTIC_PROCESSING_UNSUPPORTED/);
 const originalRecord=file.model_run_order[0];delete file.model_runs[originalRecord];file.model_run_order.shift();
 const bytes=Buffer.from(JSON.stringify(file)),modelPath=path.join(outputDirectory,'analysis/phase1a-analysis.json');fs.writeFileSync(modelPath,bytes);
 const files=receipt.files.map(row=>row.relative_path==='analysis/phase1a-analysis.json'?{...row,byte_length:bytes.length,
  sha256:require('node:crypto').createHash('sha256').update(bytes).digest('hex')}:row);
 const altered={...receipt,files,receipt_id:api.deriveOrdinaryAnalysisResultReceiptId({job:saved.job,files})};
 await assert.rejects(api.reopenOrdinaryAnalysisResultPackage({job:saved.job,directory:outputDirectory,receipt:altered,
  extractionProfile,sourceAuditProfile}),/ORIGINAL_MODEL_REQUIRED|MODEL_INVENTORY_CHANGED/);
});
