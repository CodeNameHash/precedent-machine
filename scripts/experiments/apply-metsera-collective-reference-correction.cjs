'use strict';

const fs=require('node:fs');
const path=require('node:path');
const {createHash}=require('node:crypto');
const {isDeepStrictEqual}=require('node:util');
const {contentId}=require('../../lib/storylines/phase0-analysis');
const {createFilePhase1AStore}=require('../../lib/storylines/phase1a-store');
const {loadLocalSourceBundle}=require('../../lib/storylines/local-source-bundle');
const {classifyOrdinaryBackgroundRecordScope}=require('../../lib/storylines/ordinary-background-record-scope');
const {projectOrdinaryChronologicalAccount}=require('../../lib/client/ordinary-chronological-account');
const {createSavedStorylineReadScopeReader}=require('../../lib/server/storyline-read-scope');
const {createCombinedFactAccount}=require('../../lib/server/combined-fact-account');
const {createCombinedEventAccount}=require('../../lib/server/combined-event-account');
const {createCombinedLawyerReadingDraft}=require('../../lib/server/combined-lawyer-reading-draft');
const {inspectSharedPreview,inspectSharedPreviewSelection,SHARED_PREVIEW_LATEST_RELATIVE_PATH}=require('../../lib/server/lawyer-reading-preview');
const {saveSharedReadingPreview}=require('../../lib/server/save-shared-reading-preview');
const {loadPreparedCollectiveReferenceCorrection,prepareCorrectionDisplayBindings}
  =require('../../lib/server/combined-correction-display-rebind');
const {buildPreparation,savePreparation}=require('./prepare-metsera-combined-search.cjs');
const {prepareMetseraEventAccount}=require('./prepare-metsera-event-account.cjs');
const {saveExclusive}=require('./run-metsera-output-pilot.cjs');

const ROOT=path.resolve(__dirname,'../..');
const PRODUCT_RELATIVE='.extract-runs/combined-product-metsera-20260913';
const EXTRACTION_RELATIVE='.extract-runs/extraction-full-background-20260913';
const CORRECTION_RELATIVE='.extract-runs/collective-reference-correction-metsera-20260913';
const CURRENT_SELECTION='automated-source-correction-selection-v3.json';
const SUCCESSOR_SELECTION='automated-source-correction-selection-v4.json';
const PRIOR_REVISION='e739f051eaedecf9c67d282de5444f5fcefc2bcad79bde8ad52e10ea05341e12';
const RUN='analysis-run:4d4781f8d39f1911b2693ae114291208d1bfaf0c206cc098c55364e217a645a2';
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
const clone=value=>structuredClone(value);
const fail=code=>{throw Error(`COLLECTIVE_CORRECTION_APPLICATION_${code}`);};
const readJson=file=>JSON.parse(fs.readFileSync(file,'utf8'));
const exactFile=(root,file)=>({file:path.relative(root,file),sha256:hash(fs.readFileSync(file))});
const selectionLineage=rows=>rows.map(row=>Object.fromEntries(['base_analysis_snapshot_id','candidate_id','prior_revision_id',
  'selected_revision_id','automated_source_correction_id','human_review_state'].map(key=>[key,row[key]])));

function assertPriorReading(preview,basis,selection,sourceUnits) {
  if(inspectSharedPreview(preview).length||inspectSharedPreviewSelection(selection).length
    ||preview.revision!==PRIOR_REVISION||selection.revision!==PRIOR_REVISION
    ||selection.preview_id!==preview.preview_id)fail('PRIOR_PREVIEW_INVALID');
  const reconstructed=createCombinedLawyerReadingDraft(basis);
  if(Object.entries(reconstructed).some(([key,value])=>!isDeepStrictEqual(value,preview[key]))
    ||!isDeepStrictEqual(preview.sourceUnits,sourceUnits.map(({index,text})=>({index,text}))))fail('PRIOR_BASIS_CHANGED');
}

function selectionFor(selection,facts,{claim=false}={}) {
  const fact=facts.records.find(row=>row.record_ref.record_id===selection.record_ref.record_id);
  if(!fact)fail('SELECTED_FACT_MISSING');
  const evidence=selection.evidence_span_ids.filter(id=>fact.selected_evidence_span_ids.includes(id));
  if(!evidence.length||claim&&evidence.length!==selection.evidence_span_ids.length)fail('CLAIM_OR_CONTEXT_EVIDENCE_CHANGED');
  return {record_ref:clone(fact.record_ref),evidence_span_ids:evidence};
}

async function createSuccessorAccount(root,parent,correction) {
  const product=path.join(root,PRODUCT_RELATIVE),snapshot=correction.proposed_snapshot;
  const audit=correction.reference_change_audit;
  const revision=snapshot.revisions.find(row=>row.revision_id===audit.proposed_revision_id);
  if(!revision)fail('CORRECTION_REVISION_MISSING');
  const reader=createSavedStorylineReadScopeReader({directory:product,
    reviewStore:{readByStorylineReleaseId:async()=>null}});
  const scope=clone(await reader.read({analysis_run_id:RUN}));
  if(scope.analysis_snapshot_id!==correction.preparation.starting_snapshot_id)fail('PARENT_SCOPE_CHANGED');
  scope.analysis_snapshot_id=snapshot.analysis_snapshot_id;
  const proposal=scope.proposals.find(row=>row.candidate_id===revision.candidate_id);
  if(!proposal||proposal.revisions.some(row=>row.revision_id===revision.revision_id))fail('SUCCESSOR_SCOPE_INVALID');
  proposal.revisions.push(clone(revision));
  const selections=correction.proposed_selections;
  const source_account=projectOrdinaryChronologicalAccount(scope,{automated_source_correction_selections:selections});
  const source=loadLocalSourceBundle({directory:product});
  const fact_account=createCombinedFactAccount({snapshot,read_scope:scope,
    background_scope:classifyOrdinaryBackgroundRecordScope({analysis_snapshot:snapshot}),
    canonical_bytes:source.readCanonicalBytes(),
    evidence_catalog:await reader.readAllEvidence({analysis_run_id:RUN},{before_bytes:0,after_bytes:0}),
    automated_source_correction_selections:selections});
  const select=row=>selectionFor(row,fact_account);
  const event_draft={fact_account_id:fact_account.account_id,events:parent.event_draft.events.map(event=>({
    anchor:select(event.anchor),members:event.members.map(select),context:event.context.map(select),claims:[]}))};
  const membership_links=parent.membership_links.map(link=>({fact_account_id:fact_account.account_id,
    anchor:select(link.anchor),member:select(link.member),relation:link.relation}));
  const oldLinks=new Map(parent.event_account.events.flatMap(event=>event.membership_links||[])
    .map(link=>[`${link.anchor.record_ref.record_id}\0${link.member.record_ref.record_id}`,link.link_id]));
  const newLinks=new Map(membership_links.map(link=>[oldLinks.get(`${link.anchor.record_ref.record_id}\0${link.member.record_ref.record_id}`),
    contentId('combined-event-membership-link',link)]));
  const assessments=parent.assessments.map(row=>({...clone(row),target_id:newLinks.get(row.target_id)}));
  if(assessments.some(row=>!row.target_id))fail('MEMBERSHIP_ASSESSMENT_CHANGED');
  const meeting_anchors={...clone(parent.meeting_anchors),ordinary_chronological_account_id:fact_account.source_account_id,
    analysis_snapshot_id:snapshot.analysis_snapshot_id};
  const event_account=createCombinedEventAccount({source_account,fact_account,event_draft,meeting_anchors,
    membership_links,assessments});
  return {...parent,source_account,fact_account,event_account,event_draft,meeting_anchors,membership_links,assessments};
}

function prepareDisplayArtifacts(root,correction,parent,successor,priorBasis) {
  const directory=path.join(root,EXTRACTION_RELATIVE);
  const paths={chart:path.join(directory,'proposed-proposal-chart-v3.json'),
    event_relationships:path.join(directory,'reading-event-links-v2.json'),
    timeline_groups:path.join(directory,'reading-timeline-groups-v4.json')};
  const original=Object.fromEntries(Object.entries(paths).map(([key,file])=>[key,readJson(file)]));
  const binding=prepareCorrectionDisplayBindings({correction,
    parent:{source_account:parent.source_account,fact_account:parent.fact_account,event_account:parent.event_account,
      display_event_account:priorBasis.event_account},
    successor:{source_account:successor.source_account,fact_account:successor.fact_account,event_account:successor.event_account},
    local_refs:parent.local_refs,...original});
  const receiptBody={schema:'metsera-collective-correction-display-rebind/1',correction:clone(binding.correction),
    parent:{source_account_id:parent.fact_account.source_account_id,fact_account_id:parent.fact_account.account_id,
      event_account_id:parent.event_account.event_account_id},successor:clone(binding.successor_bindings),
    verified_references:clone(binding.verified_references),source_artifacts:Object.values(paths).map(file=>exactFile(root,file)),
    provider_calls:0,fact_acceptance:false,human_review:false};
  const receipt={...receiptBody,receipt_id:contentId('metsera-collective-correction-display-rebind',receiptBody)};
  const suffix=receipt.receipt_id.split(':')[1],receiptName=`collective-correction-display-rebind-${suffix}.json`;
  const receiptDependency={file:path.join(EXTRACTION_RELATIVE,receiptName),sha256:hash(JSON.stringify(receipt))};
  const chart=clone(original.chart);Object.assign(chart,binding.successor_bindings.chart);
  chart.source_artifacts=[...chart.source_artifacts,exactFile(root,paths.chart),receiptDependency];
  const links=clone(original.event_relationships);
  links.current_account_binding=clone(binding.successor_bindings.event_relationships.current_account_binding);
  links.reference_bindings=clone(binding.successor_bindings.event_relationships.reference_bindings);
  links.source_artifacts=[...links.source_artifacts,exactFile(root,paths.event_relationships),receiptDependency];
  const groups=clone(original.timeline_groups);groups.fact_account_id=binding.successor_bindings.timeline_groups.fact_account_id;
  groups.source_artifacts=[...groups.source_artifacts,exactFile(root,paths.timeline_groups),receiptDependency];
  const names={receipt:receiptName,chart:`proposed-proposal-chart-collective-${suffix}.json`,
    event_relationships:`reading-event-links-collective-${suffix}.json`,timeline_groups:`reading-timeline-groups-collective-${suffix}.json`};
  return {binding,names,files:{[names.receipt]:receipt,[names.chart]:chart,[names.event_relationships]:links,
    [names.timeline_groups]:groups}};
}

function rebuildReading(successor,priorBasis) {
  const facts=successor.fact_account,select=row=>selectionFor(row,facts);
  const oldEvents=new Map(priorBasis.event_account.events.map(event=>[event.event_id,event]));
  const event_draft={fact_account_id:facts.account_id,events:priorBasis.event_account.events.map(prior=>({
    anchor:select(prior.anchor),members:prior.members.slice(1).map(select),context:prior.context.map(select),
    claims:prior.claims.map(claim=>({text:claim.text,references:claim.references.map(row=>selectionFor(row,facts,{claim:true}))}))}))};
  const event_account=createCombinedEventAccount({...successor,event_draft});
  const claimIds=new Map();
  for(const event of event_account.events) {
    const prior=oldEvents.get(event.event_id);
    if(prior.claims.length!==event.claims.length)fail('CLAIM_COUNT_CHANGED');
    prior.claims.forEach((claim,index)=>{
      if(claim.text!==event.claims[index].text)fail('CLAIM_TEXT_CHANGED');
      claimIds.set(claim.claim_id,event.claims[index].claim_id);
    });
  }
  const unitIndex=new Map(successor.source_units.map(row=>[row.source_unit_id,row.index]));
  const sourceBody={schema:'storylines-combined-lawyer-reading-source-index/1.0.0',fact_account_id:facts.account_id,
    source_units:successor.source_units.map(({index,source_unit_id})=>({index,source_unit_id})),
    evidence:facts.evidence_catalog.map(row=>({evidence_span_id:row.evidence_span_id,source_unit_id:row.source_unit_id,
      index:unitIndex.get(row.source_unit_id)}))};
  const source_index={...sourceBody,source_index_id:contentId('combined-lawyer-reading-source-index',sourceBody)};
  const replace=value=>{
    if(typeof value==='string')return claimIds.get(value)||value;
    if(Array.isArray(value))return value.map(replace);
    if(value&&typeof value==='object')return Object.fromEntries(Object.entries(value).map(([key,row])=>[key,replace(row)]));
    return value;
  };
  const layoutBody=replace(clone(priorBasis.layout));delete layoutBody.layout_id;
  layoutBody.fact_account_id=facts.account_id;layoutBody.event_account_id=event_account.event_account_id;
  layoutBody.source_index_id=source_index.source_index_id;
  for(const group of layoutBody.views.timeline_groups||[])group.group_id=contentId('combined-timeline-group',
    {fact_account_id:facts.account_id,event_ids:group.event_ids});
  const layout={...layoutBody,layout_id:contentId('combined-lawyer-reading-layout',layoutBody)};
  const reading=createCombinedLawyerReadingDraft({source_account:successor.source_account,fact_account:facts,
    event_account,source_index,layout});
  const previewBody={schema:'storylines-combined-lawyer-reading-preview/1.0.0',...reading,
    sourceUnits:successor.source_units.map(({index,text})=>({index,text}))};
  const preview={...previewBody,preview_id:contentId('combined-lawyer-reading-preview',previewBody)};
  const issues=inspectSharedPreview(preview);if(issues.length)fail('PREVIEW_INVALID');
  return {reading,preview,event_account,source_index,layout};
}

function buildSearch(root,successor,reading) {
  const product=path.join(root,PRODUCT_RELATIVE),artifactFile=path.join(root,EXTRACTION_RELATIVE,'source-semantic-holds.json');
  const artifact_bytes=fs.readFileSync(artifactFile),artifact=JSON.parse(artifact_bytes);
  const needed=new Set(artifact.holds.map(row=>row.record.window_id));
  const recorded_results=artifact.result_files.filter(row=>needed.has(row.window_id)).map(row=>{
    const filename=path.resolve(root,row.file);
    if(!filename.startsWith(path.join(root,'.extract-runs')+path.sep))fail('SEARCH_RESULT_PATH_INVALID');
    return {window_id:row.window_id,bytes:fs.readFileSync(filename)};
  });
  const canonical_bytes=loadLocalSourceBundle({directory:product}).readCanonicalBytes();
  const prepared=buildPreparation({...successor,event_account:reading.event_account,snapshot:successor.snapshot,
    canonical_bytes,artifact_bytes,expected_artifact_sha256:hash(artifact_bytes),recorded_results});
  const basis=prepared.preparation.basis;
  if(basis.source_account_id!==reading.preview.source_account_id||basis.fact_account_id!==reading.preview.fact_account_id
    ||basis.event_account_id!==reading.preview.event_account_id
    ||basis.analysis_snapshot_id!==successor.snapshot.analysis_snapshot_id)fail('SEARCH_READING_VERSION_MISMATCH');
  return prepared;
}

async function prepareCollectiveCorrectionApplication({root=ROOT,current_selection_file=CURRENT_SELECTION,
  successor_selection_file=SUCCESSOR_SELECTION}={}) {
  if(!path.isAbsolute(root))fail('ROOT_INVALID');
  if(!/^automated-source-correction-selection-v[1-9][0-9]*\.json$/.test(current_selection_file)
    ||!/^automated-source-correction-selection-v[1-9][0-9]*\.json$/.test(successor_selection_file)
    ||current_selection_file===successor_selection_file)fail('SELECTION_VERSION_INVALID');
  const product=path.join(root,PRODUCT_RELATIVE),correctionDirectory=path.join(root,CORRECTION_RELATIVE);
  const correction=loadPreparedCollectiveReferenceCorrection(correctionDirectory);
  const currentStore=createFilePhase1AStore({directory:path.join(product,'analysis'),readOnly:true});
  const currentRun=currentStore.getRun(RUN);
  if(currentRun.analysis_snapshot_id!==correction.preparation.starting_snapshot_id)fail('CURRENT_SNAPSHOT_CHANGED');
  const currentSelectionPath=path.join(product,current_selection_file),currentSelection=readJson(currentSelectionPath);
  const priorSelections=correction.proposed_selections.filter(row=>
    row.automated_source_correction_id!==correction.preparation.correction_id);
  if(currentSelection.snapshot_id!==correction.preparation.starting_snapshot_id
    ||!isDeepStrictEqual(selectionLineage(currentSelection.selections),selectionLineage(priorSelections))) {
    fail('CURRENT_SELECTION_CHANGED');
  }
  const parent=await prepareMetseraEventAccount({selection_file:current_selection_file});
  if(parent.fact_account.source_binding.analysis_snapshot_id!==currentRun.analysis_snapshot_id)fail('CURRENT_ACCOUNT_CHANGED');
  const latestFile=path.join(root,SHARED_PREVIEW_LATEST_RELATIVE_PATH),latestBytes=fs.readFileSync(latestFile);
  const latest=JSON.parse(latestBytes);
  if(latest.revision!==PRIOR_REVISION)fail('SELECTED_PREVIEW_CHANGED');
  const priorPreviewFile=path.join(product,'lawyer-reading-previews',PRIOR_REVISION+'.json');
  const priorBasisFile=path.join(product,'lawyer-reading-previews',PRIOR_REVISION+'.basis.json');
  const priorPreviewBytes=fs.readFileSync(priorPreviewFile),priorBasisBytes=fs.readFileSync(priorBasisFile);
  const priorBasis=JSON.parse(priorBasisBytes);
  assertPriorReading(JSON.parse(priorPreviewBytes),priorBasis,latest,parent.source_units);
  const successor=await createSuccessorAccount(root,parent,correction);
  successor.snapshot=correction.proposed_snapshot;
  const display=prepareDisplayArtifacts(root,correction,parent,successor,priorBasis);
  const reading=rebuildReading(successor,priorBasis);
  const search=buildSearch(root,successor,{...reading,preview:reading.preview});
  const basis={source_account:successor.source_account,fact_account:successor.fact_account,event_account:reading.event_account,
    source_index:reading.source_index,layout:reading.layout,correction_application:{schema:'metsera-collective-correction-application/1',
      correction_id:correction.preparation.correction_id,starting_snapshot_id:correction.preparation.starting_snapshot_id,
      successor_snapshot_id:successor.snapshot.analysis_snapshot_id,display_receipt_id:display.files[display.names.receipt].receipt_id,
      prior_preview:{revision:PRIOR_REVISION,preview_sha256:hash(priorPreviewBytes),basis_sha256:hash(priorBasisBytes)},
      comment_storage:'NOT_TOUCHED',provider_calls:0,fact_acceptance:false,human_review:false},
    registration:'IMMUTABLE_ALTERNATE_ONLY_NO_SELECTION',
    source_semantics:'PRIOR_READING_NOT_RECHECKED_CORRECTION_HAS_NO_DIRECT_CLAIM',
    human_review_state:'NOT_REVIEWED',fact_acceptance:false};
  return {root,current_selection_file,successor_selection_file,current_selection_sha256:hash(fs.readFileSync(currentSelectionPath)),
    correction,parent,successor,display,reading,search,basis,latest:{bytes:latestBytes,sha256:hash(latestBytes)},
    summary:{saved:false,current_run_changed:false,selected_preview_changed:false,comments_changed:false,provider_calls:0,
      starting_snapshot_id:correction.preparation.starting_snapshot_id,snapshot_id:successor.snapshot.analysis_snapshot_id,
      model_run_id:correction.recorded_model_run.model_run_id,selection_count:correction.proposed_selections.length,
      current_selection_file,successor_selection_file,
      preview_revision:reading.preview.revision,preview_id:reading.preview.preview_id,
      search_preparation_id:search.preparation.preparation_id,search_index_id:search.index.index_id,
      display_receipt_id:display.files[display.names.receipt].receipt_id,
      loader_versions:{event_preparation:{selection_file:successor_selection_file},
        grouping:{selection_file:successor_selection_file},search:{preparation_id:search.preparation.preparation_id}}}};
}

function exactSave(filename,value) {
  const bytes=typeof value==='string'?value:JSON.stringify(value);
  if(fs.existsSync(filename)) {
    if(fs.lstatSync(filename).isSymbolicLink()||!fs.lstatSync(filename).isFile()
      ||fs.readFileSync(filename,'utf8')!==bytes)fail('SAVED_FILE_CONFLICT');
    return false;
  }
  saveExclusive(filename,bytes);return true;
}

function saveCollectiveCorrectionApplication(prepared,{storeFactory=createFilePhase1AStore,
  savePreview=saveSharedReadingPreview,saveSearch=savePreparation,saveExact=exactSave}={}) {
  const root=prepared.root,product=path.join(root,PRODUCT_RELATIVE),extraction=path.join(root,EXTRACTION_RELATIVE);
  const latestFile=path.join(root,SHARED_PREVIEW_LATEST_RELATIVE_PATH);
  if(hash(fs.readFileSync(latestFile))!==prepared.latest.sha256)fail('SELECTED_PREVIEW_CHANGED');
  const store=storeFactory({directory:path.join(product,'analysis')}),run=store.getRun(RUN);
  if(run.analysis_snapshot_id!==prepared.correction.preparation.starting_snapshot_id)fail('CURRENT_SNAPSHOT_CHANGED');
  store.putModelRun(prepared.correction.recorded_model_run);store.putSnapshot(prepared.successor.snapshot);
  const currentSelectionFile=path.join(product,prepared.current_selection_file);
  if(hash(fs.readFileSync(currentSelectionFile))!==prepared.current_selection_sha256)fail('CURRENT_SELECTION_CHANGED');
  const selectionFile=path.join(product,prepared.successor_selection_file);
  saveExact(selectionFile,{base_snapshot_id:prepared.correction.proposed_selections[0].base_analysis_snapshot_id,
    snapshot_id:prepared.successor.snapshot.analysis_snapshot_id,repaired_records:prepared.correction.proposed_selections.length,
    recorded_calls:1,provider_calls:0,fact_acceptance:false,human_review:false,
    selections:prepared.correction.proposed_selections,
    checked_results:[{role:'collective-reference-correction',correction_id:prepared.correction.preparation.correction_id,
      model_run_id:prepared.correction.recorded_model_run.model_run_id}]});
  for(const [name,value] of Object.entries(prepared.display.files))saveExact(path.join(extraction,name),value);
  savePreview({directory:root,preview:prepared.reading.preview,basis:prepared.basis});
  saveSearch(prepared.search,path.join(product,'combined-search-versions'));
  if(hash(fs.readFileSync(latestFile))!==prepared.latest.sha256)fail('SELECTED_PREVIEW_CHANGED');
  return {...prepared.summary,saved:true,selection_file:path.relative(root,selectionFile)};
}

async function run({save=false,root=ROOT,dependencies,...versions}={}) {
  const prepared=await prepareCollectiveCorrectionApplication({root,...versions});
  return save?saveCollectiveCorrectionApplication(prepared,dependencies):prepared.summary;
}

function argumentsFrom(values) {
  if(!Array.isArray(values)||values.length>1||values.some(value=>value!=='--save'))fail('ARGUMENT_INVALID');
  return {save:values.includes('--save')};
}

if(require.main===module) {
  run(argumentsFrom(process.argv.slice(2))).then(value=>console.log(JSON.stringify(value,null,2)))
    .catch(error=>{console.error(error.stack);process.exitCode=1;});
}

module.exports={argumentsFrom,prepareCollectiveCorrectionApplication,saveCollectiveCorrectionApplication,selectionFor,assertPriorReading,run};
