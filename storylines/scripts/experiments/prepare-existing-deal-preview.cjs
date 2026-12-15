'use strict';
const fs=require('node:fs'),path=require('node:path');
const assert=require('node:assert/strict');
const {createHash}=require('node:crypto');
const {createCombinedLawyerReadingDraft}=require('../../lib/server/combined-lawyer-reading-draft');
const {contentId}=require('../../lib/storylines/phase0-analysis');
const {deriveCombinedReadingViews}=require('../../lib/server/combined-reading-views');
const {applyCombinedReadingDisplayPreferences}=require('../../lib/server/combined-reading-display-preferences');
const {validateAppliedCombinedReadingAccountSummary}=require('../../lib/server/combined-reading-account-summary');
const {createRegisteredCombinedReadingRegistration}=require('../../lib/server/registered-combined-reading-binding');
const {createRegisteredCombinedReadingRuntime,selectionOf}=require('../../lib/server/registered-combined-reading-runtime');
const {saveSharedReadingPreview}=require('../../lib/server/save-shared-reading-preview');
const {saveExclusive}=require('./run-metsera-output-pilot.cjs');
const {cardWords}=require('../../lib/storylines/lawyer-reading-draft');
const root=path.resolve(__dirname,'../..');
const local=p=>{const f=path.resolve(root,p);if(!f.startsWith(path.join(root,'.extract-runs')+path.sep))throw Error('EXISTING_PREVIEW_PATH_INVALID');return f;};
async function prepare({input_directory,source_directory,source_directories=null,output_directory,preferences_file,document_histories_file,adviser_work_file,proposal_chart_file,deal_name,registration_key,retain_reviewed_views=false,reported_occurrence_analysis=null}){
  if(!deal_name?.trim()||!registration_key?.trim())throw Error('EXISTING_PREVIEW_IDENTITY_REQUIRED');
  const input=local(input_directory),source=local(source_directory),output=local(output_directory);
  if(fs.existsSync(output))throw Error('EXISTING_PREVIEW_OUTPUT_EXISTS');
  const inputHashes={};
  const read=file=>{const bytes=fs.readFileSync(file);inputHashes[file]=createHash('sha256').update(bytes).digest('hex');return JSON.parse(bytes);};
  let occurrenceAnalysis;
  if(reported_occurrence_analysis!==null){
    const models=Object.hasOwn(reported_occurrence_analysis,'model_runs');
    assert.deepEqual(Object.keys(reported_occurrence_analysis).sort(),models?['model_runs','run','snapshot']:['run','snapshot']);
    occurrenceAnalysis={};
    for(const [key,target]of [['run','analysisRun'],['snapshot','analysisSnapshot'],...(models?[['model_runs','analysisModelStore']]:[])]){
      const descriptor=reported_occurrence_analysis[key];
      assert.deepEqual(Object.keys(descriptor).sort(),['path','sha256']);
      assert(/^[a-f0-9]{64}$/.test(descriptor.sha256));
      assert(typeof descriptor.path==='string'&&descriptor.path.startsWith('.extract-runs/')&&!descriptor.path.includes('\\')
        &&descriptor.path.split('/').every(part=>part&&part!=='.'&&part!=='..'));
      const file=local(descriptor.path);assert.equal(fs.realpathSync(file),file);
      occurrenceAnalysis[target]=read(file);assert.equal(inputHashes[file],descriptor.sha256);
    }
  }
  const original=read(path.join(input,'basis.json')),prior=read(path.join(input,'reading.json'));
  const checked=await require('./load-reviewed-correction-context.cjs').loadReviewedCorrectionContext(original),basis=checked.basis;
  if(basis.fact_account.source_binding.source_collection){
    assert(Array.isArray(source_directories)&&source_directories.length===2
      &&local(source_directories[0])===source,'ALL_SOURCE_DIRECTORIES_REQUIRED');
    assert(!document_histories_file&&!adviser_work_file&&!reported_occurrence_analysis,
      'Joined sources require component-bound optional review inputs');
    require('../../lib/server/combined-source-collection').verifySourceBundles({binding:basis.fact_account.source_binding,
      transaction_id:basis.source_account.transaction_id,bundles:source_directories.map(directory=>read(path.join(local(directory),'local-source-bundle.json')))});
  }else assert(source_directories===null,'UNEXPECTED_SOURCE_DIRECTORIES');
  const units=fs.existsSync(path.join(input,'source-units.json'))?read(path.join(input,'source-units.json'))
    :read(path.join(source,'local-source-bundle.json')).source_units.map(({text},index)=>({index,text}));
  const fresh=createCombinedLawyerReadingDraft(basis);
  assert.equal(fresh.revision,prior.revision);assert.deepEqual(fresh.draft,prior.draft);
  assert.deepEqual(fresh.viewSelections,prior.viewSelections);
  const derived=retain_reviewed_views?null:deriveCombinedReadingViews({basis});
  let selected=derived?{basis:{...basis,layout:derived.layout,view_derivation:derived},reading:{...prior,...derived.reading,layout:derived.layout}}
    :{basis,reading:{...prior,...fresh}};
  if(document_histories_file){
    const {createReviewedDocumentHistory,applyReviewedDocumentHistory}=require('../../lib/server/combined-reading-classifications');
    const histories=read(local(document_histories_file));
    const bundle=read(path.join(source,'local-source-bundle.json'));
    const canonical_bytes=Buffer.from(bundle.package_document.canonical_utf8_base64,'base64');
    const {review}=createReviewedDocumentHistory({basis:selected.basis,histories,source_units:units,canonical_bytes});
    selected=applyReviewedDocumentHistory({...selected,review});
  }
  if(adviser_work_file){
    const {createReviewedAdviserWork,applyReviewedAdviserWork}=require('../../lib/server/combined-adviser-work');
    const links=read(local(adviser_work_file));
    const bundle=read(path.join(source,'local-source-bundle.json'));
    const canonical_bytes=Buffer.from(bundle.package_document.canonical_utf8_base64,'base64');
    const review=createReviewedAdviserWork({basis:selected.basis,links,source_units:units,canonical_bytes});
    selected=applyReviewedAdviserWork({...selected,review});
  }
  if(proposal_chart_file){
    const {createCombinedLawyerReadingDraft}=require('../../lib/server/combined-lawyer-reading-draft');
    const chart=read(local(proposal_chart_file));
    if(chart.fact_account_id!==selected.basis.fact_account.account_id||chart.event_account_id!==selected.basis.event_account.event_account_id
      ||chart.selection_version!==3||chart.fact_acceptance!==false)throw Error('EXISTING_PREVIEW_CHART_BINDING_INVALID');
    const layout=structuredClone(selected.basis.layout);
    layout.proposal_chart_selection_version=3;layout.views.proposal_chart=chart.selections;
    delete layout.layout_id;layout.layout_id=contentId('combined-lawyer-reading-layout',layout);
    selected.basis={...selected.basis,layout};
    selected.reading={...selected.reading,...createCombinedLawyerReadingDraft(selected.basis),layout};
  }
  if(preferences_file)selected=applyCombinedReadingDisplayPreferences({...selected,preferences:read(local(preferences_file))});
  const {reading,basis:next}=selected;
  const words=reading.draft.events.reduce((n,e)=>n+cardWords(e.card),0);
  if(words>2400)throw Error('EXISTING_PREVIEW_WORD_BUDGET');
  for(const record of next.account_summary_records||[]){
    const application=next.account_summary_applications.find(a=>a.request_id===record.request.request_id);
    validateAppliedCombinedReadingAccountSummary({basis:next,application,request:record.request,output:record.output});
  }
  const bundle=read(path.join(source,'local-source-bundle.json'));
  const ids=Object.fromEntries(['source_account_id','fact_account_id','event_account_id','source_index_id','layout_id'].map(k=>[k,reading[k]]));
  const body={schema:'storylines-combined-lawyer-reading-preview/1.0.0',...ids,revision:reading.revision,draft:reading.draft,
    ...(reading.source_origin_id?{source_origin_id:reading.source_origin_id}:{}),
    viewSelections:reading.viewSelections,sourceUnits:units.map(({index,text})=>({index,text}))};
  const preview={...body,preview_id:contentId('combined-lawyer-reading-preview',body)};
  const registration=createRegisteredCombinedReadingRegistration({schema:'storylines-registered-combined-reading/1.0.0',selection_kind:'COMBINED_READING',
    registration_key,transaction_id:bundle.transaction_id,analysis_run_id:next.source_account.read_scope.analysis_run_id,
    analysis_snapshot_id:next.source_account.analysis_snapshot_id,source_bundle_id:bundle.bundle_id,reading_revision:reading.revision,
    preview_id:preview.preview_id,...ids});
  const metadata={sourceDirectory:path.relative(root,source),previewDirectory:path.relative(root,output),dealName:deal_name,searchAvailable:false,
    ...(source_directories?{sourceDirectories:source_directories.map(directory=>path.relative(root,local(directory)))}:{}),
    ...(occurrenceAnalysis?{reportedOccurrenceAnalysis:structuredClone(reported_occurrence_analysis)}:{})};
  checked.verify();
  for(const [file,hash]of Object.entries(inputHashes))assert.equal(createHash('sha256').update(fs.readFileSync(file)).digest('hex'),hash);
  const savedBasis={...next};delete savedBasis.draft_correction_input;
  saveSharedReadingPreview({directory:root,preview,basis:savedBasis,versionDirectory:metadata.previewDirectory,basis_serialisation:'COMPACT_JSON'});
  const runtime=createRegisteredCombinedReadingRuntime({directory:root,registrations:[registration],artifacts:{[registration.registration_id]:metadata},loadBasis:async()=>next,
    ...(occurrenceAnalysis?{loadReportedOccurrenceAnalysis:()=>occurrenceAnalysis}:{})});
  const selection=selectionOf(registration),page=await runtime.readPage(selection);
  for(const view of ['documents','advisers','process'])await runtime.demand(selection,{mode:'view',revision:reading.revision,preview_id:preview.preview_id,view});
  await runtime.demand(selection,{mode:'sources',revision:reading.revision,preview_id:preview.preview_id,index:['0',String(units.length-1)]});
  for(const [name,value]of Object.entries({'registration.json':registration,'artifact-location.json':metadata,'reading.json':reading,
    'basis.json':savedBasis,'source-units.json':units,'view-derivation.json':derived,
    'input-hashes.json':{...inputHashes,...checked.input_hashes}}))saveExclusive(path.join(output,name),value);
  checked.verify();
  return {registration,metadata,card_words:words,events:page.preview.draft.events.length,
    view_counts:Object.fromEntries(['documents','advisers','process'].map(k=>[k,reading.viewSelections[k].length])),
    provider_calls:0,online:false};
}
if(require.main===module){const [config]=process.argv.slice(2);prepare(JSON.parse(fs.readFileSync(local(config))))
  .then(r=>console.log(JSON.stringify(r))).catch(e=>{console.error(e);process.exitCode=1;});}
module.exports={prepare};
