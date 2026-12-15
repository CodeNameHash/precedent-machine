'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),{createHash}=require('node:crypto');
const {fixture,id,seal}=require('./helpers/combined-event-detail-fixture');
const {createBackgroundSourceFixture,defaultHtml}=require('./helpers/background-section-structure-fixture');
const {buildBackgroundSection}=require('../lib/storylines/background-section-source');
const {createLocalSourceBundle}=require('../lib/storylines/local-source-bundle');
const {contentId}=require('../lib/storylines/phase0-analysis');
const {createCombinedLawyerReadingDraft}=require('../lib/server/combined-lawyer-reading-draft');
const {createCombinedEventDetailPreparation}=require('../lib/server/combined-event-detail');
const {createRegisteredCombinedReadingRegistration,createRegisteredCombinedReadingResolver,REGISTRATION_SCHEMA}=require('../lib/server/registered-combined-reading-binding');
const api=require('../lib/storylines/phase2-reported-occurrence-profile');
const sha=x=>createHash('sha256').update(x).digest('hex');

async function preparation(t,{normal=false,reconciliation=false}={}){
 const clause='The offer represented approximately 19% premium to the closing price on May 6';
 const value={calculation_kind:'PREMIUM',subject:'Premium to closing price',inputs:[],formula:null,result_amount:'19',result_unit:'PERCENT',result_currency:null,result_basis:null,conversion_inputs:[],conversion_formula:null,result_origin:'SOURCE_REPORTED',related_event_references:[],reported_result_text:clause+'.',reported_result_clause:clause+'.',reported_comparison_text:'the closing price on May 6.'};
 const initial=fixture({reportedPremium:value});
 const texts=initial.fact_account.evidence_catalog.map(e=>e.quotation);
 const source=await createBackgroundSourceFixture({html:defaultHtml()
  .replace('On 3 September, Café Alpha made an initial approach.',texts.join('</p><p>'))
  .replace('<p>The board met and discussed several paths.</p>','')
  .replace('<p>The narrative continued after the page furniture.</p>','')});
 const section=buildBackgroundSection(source),units=section.source_units,bytes=source.canonicalBytes;
 assert.equal(units.length,texts.length);
 const bundle=createLocalSourceBundle({transactionId:source.transactionId,admissionSetId:source.admissionSetId,
  packageDocument:[...source.core.store.documents.values()][0],sourceUnits:units,orderedSection:section.ordered_section});
 const range={...section.ordered_section,text_sha256:sha(bytes.subarray(section.ordered_section.start_byte,section.ordered_section.end_byte))};
 const evidence=units.map((u,i)=>({evidence_span_id:id('evidence-span',i+1),document_id:u.document_id,source_unit_id:u.source_unit_id,start_byte:u.start_byte,end_byte:u.end_byte,quotation:u.text}));
 const selectedValue=initial.fact_account.records[4].record.value;
 const proof=api.verifyReportedOccurrenceSource({value:selectedValue,source_unit:units[4],canonical_bytes:bytes,
  expected_source:{document_id:units[4].document_id,source_unit_id:units[4].source_unit_id,canonical_sha256:sha(bytes),
   selected_background:{start_byte:range.start_byte,end_byte:range.end_byte,units:units.map(({source_unit_id,start_byte,end_byte,text_sha256})=>({source_unit_id,start_byte,end_byte,text_sha256}))}}});
 let snapshot=seal('analysis-snapshot',{extraction_profile:api.REPORTED_OCCURRENCE_PROCESS_PROFILE,source_units:units,
  candidates:[{candidate_id:id('candidate',5),concept_id:'process.consideration_calculation',extraction_profile_version:'2.10.0',value:selectedValue,evidence:evidence[4],source_unit_id:units[4].source_unit_id,reported_result_proof:proof}]},'analysis_snapshot_id');
 let analysisRun,normalBid,normalPremium;
 if(normal){
  const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
  const directory=fs.mkdtempSync(path.join(os.tmpdir(),'registered-occurrence-source-'));t.after(()=>fs.rmSync(directory,{recursive:true,force:true}));
  const local=require('../lib/storylines/local-source-bundle');local.saveLocalSourceBundle({directory,bundle});
  const {sourceCore}=local.loadLocalSourceBundle({directory});
  const {createPhase1AAnalysis,createMemoryPhase1AStore}=require('../lib/storylines/phase1a-analysis');
  const provider=require('../lib/storylines/phase1a-model-provider').createModelProvider({provider:'synthetic-offline',model:'registered-occurrence',complete:async request=>{
   if(request.purpose==='section-reconciliation')return {resolved_reference_ids:[],clarifications:[],links:[]};
   const candidates=[];
   if(request.sequence_index===1)candidates.push({concept_id:'bid.proposal',value:initial.fact_account.records[1].record.value,quotation:texts[1]});
   if(request.sequence_index===4){
    const bid=request.section_context.candidates.find(c=>c.concept_id==='bid.proposal');assert(bid);
    candidates.push({concept_id:'process.consideration_calculation',value:{...value,
     related_event_references:[{kind:'CANDIDATE',concept_id:'bid.proposal',candidate_id:bid.candidate_id,evidence_span_id:bid.evidence_span_id}]},quotation:texts[4]});
   }
   for(const candidate of candidates)candidate.field_evidence=Object.fromEntries(Object.keys(candidate.value).map(key=>[key,{origin:'CURRENT_EVIDENCE',evidence_span_ids:[]}]));
   if(request.sequence_index===4)candidates[0].field_evidence.related_event_references={origin:'PRIOR_CONTEXT',evidence_span_ids:[candidates[0].value.related_event_references[0].evidence_span_id]};
   return {candidates,unresolved_references:reconciliation&&request.sequence_index===0
    ?[{reference_text:texts[0],quotation:texts[0]}]:[],proposed_coverage:{state:'COMPLETE',concept_ids:candidates.map(c=>c.concept_id)}};
  }});
  const store=createMemoryPhase1AStore(),engine=createPhase1AAnalysis({sourceCore,store,provider,extractionProfile:api.REPORTED_OCCURRENCE_PROCESS_PROFILE});
  const start=await engine.startStorylineAnalysis({transaction_id:bundle.transaction_id,admission_set_id:bundle.admission_set_id,
   extraction_profile_id:api.REPORTED_OCCURRENCE_PROCESS_PROFILE.profile_id,idempotency_key:'synthetic-full-background',ordered_section:bundle.ordered_section,extraction_prompt_version:'1.4.0'});
  const result=await engine.resumeStorylineAnalysis(start.analysis_run_id);assert.equal(result.status,'ready',JSON.stringify(store.getRun(start.analysis_run_id).failure));
  analysisRun=store.getRun(start.analysis_run_id);snapshot=store.getSnapshot(result.analysis_snapshot_id);
  normalBid=snapshot.candidates.find(c=>c.concept_id==='bid.proposal');normalPremium=snapshot.candidates.find(c=>c.concept_id==='process.consideration_calculation');
  assert(normalBid&&normalPremium);
 }
 const run=analysisRun?.analysis_run_id||id('analysis-run',8),scope={analysis_run_id:run};
 let basis=fixture({reportedPremium:value,sourceEvidence:evidence,sourceBinding:{analysis_snapshot_id:snapshot.analysis_snapshot_id,
  read_scope:scope,document_id:range.document_id,canonical_sha256:sha(bytes),background_range:range}});
 const replace=(old,next)=>{basis=JSON.parse(JSON.stringify(basis).split(old).join(next));};
 units.forEach((u,i)=>replace(id('source-unit',i+1),u.source_unit_id));
 if(normal){
  basis.fact_account.records=basis.fact_account.records.filter(r=>r.record_ref.record_id!==id('candidate',4));
  basis.source_account.dated_occurrences=basis.source_account.dated_occurrences.filter(r=>r.occurrence_id!==id('occurrence',4));
  basis.event_account.events[1].members=basis.event_account.events[1].members.filter(r=>r.record_ref.record_id!==id('candidate',4));
  basis.fact_account.records.find(r=>r.record_ref.record_id===id('candidate',5)).record.value=structuredClone(normalPremium.value);
  for(const [index,candidate]of [[2,normalBid],[5,normalPremium]]){
   replace(id('candidate',index),candidate.candidate_id);replace(id('evidence-span',index),candidate.evidence.evidence_span_id);
  }
 }
 basis.source_account={...basis.source_account,transaction_id:source.transactionId,analysis_snapshot_id:snapshot.analysis_snapshot_id,read_scope:scope};
 replace(basis.fact_account.source_account_id,contentId('ordinary-chronological-account',basis.source_account));
 for(const [key,kind,field] of [['fact_account','combined-fact-account','account_id'],['source_index','combined-lawyer-reading-source-index','source_index_id']]){
  const old=basis[key][field],next=seal(kind,basis[key],field);replace(old,next[field]);
 }
 for(const event of basis.event_account.events)for(const claim of event.claims){
  const next=contentId('combined-event-claim',{fact_account_id:claim.fact_account_id,membership_id:claim.membership_id,text:claim.text,references:claim.references});replace(claim.claim_id,next);
 }
 replace(basis.event_account.event_account_id,seal('combined-event-account',basis.event_account,'event_account_id').event_account_id);
 basis.layout=seal('combined-lawyer-reading-layout',basis.layout,'layout_id');
 const reading=createCombinedLawyerReadingDraft(basis),saved={schema:'storylines-combined-lawyer-reading-preview/1.0.0',...reading,sourceUnits:units.map((u,index)=>({index,text:u.text}))};
 saved.preview_id=contentId('combined-lawyer-reading-preview',saved);
 const preview={sourceMode:'shared',issues:[],revision:saved.revision,previewId:saved.preview_id,sourceAccountId:saved.source_account_id,
  factAccountId:saved.fact_account_id,eventAccountId:saved.event_account_id,sourceIndexId:saved.source_index_id,layoutId:saved.layout_id,
  draft:saved.draft,viewSelections:saved.viewSelections,sourceUnits:saved.sourceUnits};
 const registration=createRegisteredCombinedReadingRegistration({schema:REGISTRATION_SCHEMA,selection_kind:'COMBINED_READING',registration_key:'synthetic-reported-gap',
  transaction_id:source.transactionId,analysis_run_id:run,analysis_snapshot_id:snapshot.analysis_snapshot_id,source_bundle_id:bundle.bundle_id,
  reading_revision:saved.revision,preview_id:saved.preview_id,source_account_id:saved.source_account_id,fact_account_id:saved.fact_account_id,event_account_id:saved.event_account_id,source_index_id:saved.source_index_id,layout_id:saved.layout_id});
 return {basis,preview,saved,bundle,registration,analysisRun,analysisSnapshot:snapshot,context:{version:'combined-reported-occurrence-source/1',analysis_snapshot:snapshot,source_units:units,canonical_bytes:bytes}};
}

test('minimal diagnostic snapshot cannot become registered full-run evidence',async t=>{
 const {basis,preview,bundle,registration,context}=await preparation(t);
 const before=structuredClone(basis),direct=createCombinedEventDetailPreparation(basis,{reported_occurrence_source:context});
 assert.equal(direct.getEventDetail(id('occurrence',2)).proposal.calculations.find(r=>r.calculation_kind==='PREMIUM').reported_result.proof_scope,'RESULT_OCCURRENCE_ONLY');
 assert.throws(()=>createCombinedEventDetailPreparation(basis).getEventDetail(id('occurrence',2)),/CONTEXT_REQUIRED/);
 const resolver=createRegisteredCombinedReadingResolver({registrations:[registration],loadPreview:async()=>preview,loadBasis:async()=>basis,loadSourceBundle:async()=>({bundle})});
 await assert.rejects(()=>resolver.resolveEventDetail({selection_kind:'COMBINED_READING',registration_key:registration.registration_key,
  transaction_id:registration.transaction_id,reading_revision:registration.reading_revision,event_id:id('occurrence',2)}),/ANALYSIS_REQUIRED/);
 assert.deepEqual(basis,before);
 const held=structuredClone(basis),fact=held.fact_account.records[4];
 const assessment=seal('combined-recorded-semantic-assessment',{fact_account_id:held.fact_account.account_id,
  source_account_id:held.fact_account.source_account_id,record_ref:fact.record_ref,field:'subject',state:'UNRESOLVED',
  observed_value:fact.record.value.subject,selected_value_id:contentId('combined-semantic-selected-value',fact.record.value)},'assessment_id');
 held.semantic_review=seal('combined-semantic-review',{schema:'storylines-combined-semantic-review/1.0.0',
  fact_account_id:held.fact_account.account_id,source_account_id:held.fact_account.source_account_id,
  assessments:[assessment],human_review_state:'NOT_REVIEWED',fact_acceptance:false,provider_calls:0},'review_id');
 const heldBefore=structuredClone(held);
 assert.throws(()=>createCombinedEventDetailPreparation(held,{reported_occurrence_source:context}).getEventDetail(id('occurrence',2)),/REPORTED_RESULT_HELD/);
 assert.deepEqual(held,heldBefore);
});

test('normal completed full Background supplies private occurrence context through registered detail',async t=>{
 const f=await preparation(t,{normal:true});
 const resolver=createRegisteredCombinedReadingResolver({registrations:[f.registration],loadPreview:async()=>f.preview,loadBasis:async()=>f.basis,
  loadSourceBundle:async()=>({bundle:f.bundle}),loadReportedOccurrenceAnalysis:async()=>({analysisRun:f.analysisRun,analysisSnapshot:f.analysisSnapshot})});
 const selection={selection_kind:'COMBINED_READING',registration_key:f.registration.registration_key,transaction_id:f.registration.transaction_id,
  reading_revision:f.registration.reading_revision,event_id:id('occurrence',2)};
 const result=await resolver.resolveEventDetail(selection);
 assert.equal(result.event_detail.proposal.calculations.length,1);
 assert.equal(result.event_detail.proposal.calculations[0].reported_result.proof_scope,'RESULT_OCCURRENCE_ONLY');
 assert.equal(result.event_detail.fact_acceptance,false);
 for(const returned of [null,{}, {analysisRun:f.analysisRun,analysisSnapshot:f.analysisSnapshot,registration:f.registration}]){
  const bad=createRegisteredCombinedReadingResolver({registrations:[f.registration],loadPreview:async()=>f.preview,loadBasis:async()=>f.basis,
   loadSourceBundle:async()=>({bundle:f.bundle}),loadReportedOccurrenceAnalysis:async()=>returned});
  await assert.rejects(()=>bad.resolveEventDetail(selection),/ANALYSIS_INVALID/);
 }
});

test('relationship rebinding accepts only the same verified private source context',async t=>{
 const f=await preparation(t,{normal:true}),contextApi=require('../lib/server/registered-reported-occurrence-context');
 const token=contextApi.createRegisteredReportedOccurrenceContext({registration:f.registration,basis:f.basis,sourceBundle:f.bundle,
  analysisRun:f.analysisRun,analysisSnapshot:f.analysisSnapshot});
 const event=f.basis.event_account.events[1];
 const body={schema:'combined-reading-relationship-review/1',parent_layout_id:f.basis.layout.layout_id,
  links:[{from_event_id:event.event_id,to_event_id:f.basis.event_account.events[0].event_id,relationship:'SAME_SUBJECT',
   claim_id:event.claims[2].claim_id,orders_events:false,state:'SUPPORTED',rationale:'Synthetic exact two-owner claim.'}],
  reviewer_kind:'AGENT_SOURCE_REVIEW',human_review:'NOT_REVIEWED',fact_acceptance:false};
 const review={...body,review_id:contentId('combined-reading-relationship-review',body)};
 const bind=require('../lib/server/combined-reading-relationships').bindReviewedReadingRelationships;
 assert.throws(()=>bind({basis:f.basis,review}),/CONTEXT_REQUIRED/);
 assert.throws(()=>bind({basis:f.basis,review,reportedOccurrenceContext:{version:token.version}}),/CONTEXT_CHANGED/);
 const before=structuredClone(f.basis),result=bind({basis:f.basis,review,reportedOccurrenceContext:token});
 assert.equal(result.changed_fact_records,0);assert.equal(result.fact_acceptance,false);assert.deepEqual(f.basis,before);
});

test('registered occurrence context refuses subsets, stale proof, changed start, source and stripped fields',async t=>{
 const f=await preparation(t,{normal:true}),api=require('../lib/server/registered-reported-occurrence-context');
 const args={registration:f.registration,basis:f.basis,sourceBundle:f.bundle,analysisRun:f.analysisRun,analysisSnapshot:f.analysisSnapshot};
 const token=api.createRegisteredReportedOccurrenceContext(args),source=api.reportedOccurrenceSourceForBasis(token,f.basis);
 assert(source.reported_result_background.start_byte>f.bundle.ordered_section.start_byte);
 assert(source.reported_result_background.end_byte<=f.bundle.ordered_section.end_byte);
 for(const mutate of [x=>x.analysisRun.completed_source_unit_ids.shift(),x=>x.analysisRun.completed_source_unit_ids.pop(),
  x=>delete x.analysisRun.unit_results,x=>x.analysisRun.unit_results={},
  x=>delete x.analysisRun.unit_results[Object.keys(x.analysisRun.unit_results)[0]],
  x=>Object.values(x.analysisRun.unit_results)[0].coverage_record.source_unit_id='foreign',
  x=>Object.values(x.analysisRun.unit_results).find(row=>row.candidates.length).candidates[0].value={changed:true},
  x=>Object.values(x.analysisRun.unit_results).find(row=>row.candidates.length).candidates[0].extraction_profile_version='2.9.0',
  x=>delete x.analysisRun.reconciliation_results,
  x=>x.analysisRun.reconciliation_results.foreign={resolved_reference_ids:[],clarification_revisions:[],links:{links:[],errors:[]}},
  x=>x.analysisRun.reconciliation_batches.push({reconciliation_batch_id:'foreign',items:[]}),
  x=>x.analysisRun.extraction_prompt_start_input.transaction_id='f'.repeat(64),
  x=>x.analysisRun.idempotency_key='changed',x=>x.analysisRun.section_manifest.units[0].start_byte++,
  x=>x.sourceBundle.package_document.canonical_utf8_base64=Buffer.from('changed').toString('base64'),
  x=>x.registration.transaction_id='f'.repeat(64),x=>x.analysisSnapshot.candidates.find(c=>c.reported_result_proof).reported_result_proof.scope='ACCEPTED',
  x=>delete x.basis.fact_account.records.find(r=>r.record.value.reported_result_clause).record.value.reported_result_clause]){
   const changed=structuredClone(args);mutate(changed);assert.throws(()=>api.createRegisteredReportedOccurrenceContext(changed));
 }
 for(const edge of ['first','last']){
  const changed=structuredClone(args);
  changed.analysisSnapshot.source_units=edge==='first'?changed.analysisSnapshot.source_units.slice(1):changed.analysisSnapshot.source_units.slice(0,-1);
  changed.analysisSnapshot=seal('analysis-snapshot',changed.analysisSnapshot,'analysis_snapshot_id');
  changed.registration.analysis_snapshot_id=changed.analysisSnapshot.analysis_snapshot_id;
  changed.analysisRun.analysis_snapshot_id=changed.analysisSnapshot.analysis_snapshot_id;
  changed.basis.fact_account.source_binding.analysis_snapshot_id=changed.analysisSnapshot.analysis_snapshot_id;
  assert.throws(()=>api.createRegisteredReportedOccurrenceContext(changed));
 }
 for(const mutate of [x=>x.analysisSnapshot.revisions[0].proposed_value={changed:true},
  x=>x.analysisSnapshot.occurrences[0].review_state='ACCEPTED']){
  const changed=structuredClone(args);mutate(changed);
  changed.analysisSnapshot=seal('analysis-snapshot',changed.analysisSnapshot,'analysis_snapshot_id');
  changed.registration.analysis_snapshot_id=changed.analysisSnapshot.analysis_snapshot_id;
  changed.analysisRun.analysis_snapshot_id=changed.analysisSnapshot.analysis_snapshot_id;
  changed.basis.fact_account.source_binding.analysis_snapshot_id=changed.analysisSnapshot.analysis_snapshot_id;
  assert.throws(()=>api.createRegisteredReportedOccurrenceContext(changed));
 }
 const foreign=structuredClone(f.basis);foreign.fact_account.account_id=id('combined-fact-account',99);
 assert.throws(()=>api.reportedOccurrenceSourceForBasis(token,foreign),/CONTEXT_CHANGED/);
 assert.throws(()=>api.reportedOccurrenceSourceForBasis({version:token.version},f.basis),/CONTEXT_CHANGED/);
 const proof=structuredClone(f.analysisSnapshot.candidates.find(c=>c.reported_result_proof).reported_result_proof);
 source.canonical_bytes.fill(0);source.analysis_snapshot.candidates.length=0;
 assert.deepEqual(api.reportedOccurrenceSourceForBasis(token,f.basis).analysis_snapshot.candidates.find(c=>c.reported_result_proof).reported_result_proof,proof);
});

test('saved reconciliation result must remain present and consistent with the completed snapshot',async t=>{
 const f=await preparation(t,{normal:true,reconciliation:true}),api=require('../lib/server/registered-reported-occurrence-context');
 const args={registration:f.registration,basis:f.basis,sourceBundle:f.bundle,analysisRun:f.analysisRun,analysisSnapshot:f.analysisSnapshot};
 assert(f.analysisRun.reconciliation_batches.length>0);api.createRegisteredReportedOccurrenceContext(args);
 for(const mutate of [x=>x.analysisRun.reconciliation_results={},
  x=>Object.values(x.analysisRun.reconciliation_results)[0].resolved_reference_ids.push('foreign')]){
  const changed=structuredClone(args);mutate(changed);assert.throws(()=>api.createRegisteredReportedOccurrenceContext(changed));
 }
});

test('actual compiler pins private complete-run inputs and retains default refusal without them',async t=>{
 const f=await preparation(t,{normal:true}),fs=require('node:fs'),path=require('node:path'),os=require('node:os');
 const root=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'compiled-occurrence-')));t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
 const sourceDirectory='.extract-runs/source',previewDirectory='.extract-runs/preview';
 require('../lib/storylines/local-source-bundle').saveLocalSourceBundle({directory:path.join(root,sourceDirectory),bundle:f.bundle});
 fs.mkdirSync(path.join(root,previewDirectory),{recursive:true});
 const save=(file,value)=>{const bytes=Buffer.from(JSON.stringify(value)+'\n');fs.writeFileSync(path.join(root,file),bytes);return {path:file,sha256:sha(bytes)};};
 save(previewDirectory+'/'+f.registration.reading_revision+'.json',f.saved);
 save(previewDirectory+'/'+f.registration.reading_revision+'.basis.json',f.basis);
 const reportedOccurrenceAnalysis={run:save(sourceDirectory+'/registered-run.json',f.analysisRun),snapshot:save(sourceDirectory+'/registered-snapshot.json',f.analysisSnapshot)};
 const compiler=require('../lib/server/compiled-registered-reading'),args={directory:root,registration:f.registration,sourceDirectory,previewDirectory,reportedOccurrenceAnalysis};
 await assert.rejects(()=>compiler.buildCompiledRegisteredReadingPackage({...args,reportedOccurrenceAnalysis:null}),/ANALYSIS_REQUIRED/);
 const built=await compiler.buildCompiledRegisteredReadingPackage(args);
 assert.equal(built.value.inputs.length,5);
 for(const descriptor of Object.values(reportedOccurrenceAnalysis))assert(built.value.inputs.some(row=>row.path===descriptor.path&&row.sha256===descriptor.sha256));
 assert.equal(Object.hasOwn(built.value,'reportedOccurrenceAnalysis'),false);
 assert.equal(built.value.event_details.find(d=>d.event.event_id===id('occurrence',2)).proposal.calculations[0].reported_result.proof_scope,'RESULT_OCCURRENCE_ONLY');
 await assert.rejects(()=>compiler.buildCompiledRegisteredReadingPackage({...args,reportedOccurrenceAnalysis:{...reportedOccurrenceAnalysis,snapshot:{...reportedOccurrenceAnalysis.snapshot,sha256:'0'.repeat(64)}}}),/INPUT_CHANGED/);
 const compiled={path:'.extract-runs/compiled.json',sha256:sha(built.bytes)};fs.writeFileSync(path.join(root,compiled.path),built.bytes);
 const selection={selection_kind:'COMBINED_READING',registration_key:f.registration.registration_key,transaction_id:f.registration.transaction_id,reading_revision:f.registration.reading_revision,event_id:id('occurrence',2)};
 assert((await compiler.loadCompiledRegisteredReadingResolver({directory:root,registration:f.registration,compiled}).resolveEventDetail(selection)).event_detail.proposal.calculations.length===1);
 fs.appendFileSync(path.join(root,reportedOccurrenceAnalysis.snapshot.path),' ');
 assert.throws(()=>compiler.loadCompiledRegisteredReadingResolver({directory:root,registration:f.registration,compiled}),/INPUT_CHANGED/);
});
