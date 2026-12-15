'use strict';

const fs=require('node:fs');
const path=require('node:path');
const {createHash}=require('node:crypto');
const {isDeepStrictEqual:equal}=require('node:util');
const {contentId}=require('../../lib/storylines/phase0-analysis');
const {createInphiConnectedViewWorklist}=require('./prepare-inphi-connected-view-worklist.cjs');
const {prepareInphiConnectedViewSourceReviews}=require('./prepare-inphi-connected-view-source-reviews.cjs');
const {reconstructSixCorrectionColdLoad}=require('./inphi-final-assembly-preflight.cjs');
const {SCHEMA:RESEAL_SCHEMA,verifyInphiRawLineageReceipt,verifyInphiLegacyRawReceipt}=require('./inphi-raw-worklist-reseal.cjs');
const resealApi=require('./inphi-raw-worklist-reseal.cjs');
const decisionApi=require('./save-inphi-connected-view-reviewed-decision.cjs');
const {loadLocalSourceBundle}=require('../../lib/storylines/local-source-bundle');
const {publishImmutableDirectory,readCommittedImmutableDirectory}=require('./immutable-committed-directory.cjs');

const SCHEMA='local-inphi-reviewed-connected-reading-input-manifest/1';
const PREPARATION_SCHEMA='local-inphi-reviewed-connected-reading-manifest-preparation/1';
const RAW_DIRECTORY='.extract-runs/inphi-raw-full-reading-20261027-v2';
const CORRECTION_MANIFEST_FILE='.extract-runs/inphi-final-reading-input-manifest-20261027-v1/manifest.json';
const DECISION_DIRECTORY='.extract-runs/inphi-connected-view-source-review-20261027-v1';
const OUTPUT_DIRECTORY='.extract-runs/inphi-reviewed-connected-reading-input-20261027-v1';
const REGISTRATION_KEY='inphi-reviewed-connected-20261027';
const HASH=/^[a-f0-9]{64}$/;
const sha=value=>createHash('sha256').update(value).digest('hex');
const fail=code=>{throw Error(`INPHI_REVIEWED_CONNECTED_MANIFEST_${code}`);};
const json=value=>Buffer.from(JSON.stringify(value));
const exact=(value,keys)=>value&&typeof value==='object'&&!Array.isArray(value)
  &&equal(Object.keys(value).sort(),[...keys].sort());

function parse(bytes,name,{raw=false}={}){
  if(!Buffer.isBuffer(bytes))fail(`${name.toUpperCase()}_BYTES_INVALID`);
  if(raw)return bytes;
  try{return JSON.parse(bytes);}catch{fail(`${name.toUpperCase()}_BYTES_INVALID`);}
}

function verifyRegistration(value,{basis,snapshot}){
  const keys=['schema','selection_kind','registration_key','transaction_id','analysis_run_id','analysis_snapshot_id','source_bundle_id'];
  if(!exact(value,keys)||value.schema!=='storylines-registered-combined-reading/1.0.0'||value.selection_kind!=='COMBINED_READING'
    ||typeof value.registration_key!=='string'||!/^[a-z0-9][a-z0-9._/-]{0,127}$/i.test(value.registration_key)
    ||value.transaction_id!==basis.source_account?.transaction_id||value.analysis_snapshot_id!==snapshot?.analysis_snapshot_id
    ||!/^analysis-run:[a-f0-9]{64}$/.test(value.analysis_run_id||'')
    ||!/^analysis-snapshot:[a-f0-9]{64}$/.test(value.analysis_snapshot_id||'')
    ||!/^local-source-bundle:[a-f0-9]{64}$/.test(value.source_bundle_id||''))fail('REGISTRATION_INPUT_INVALID');
  const sourceBinding=basis.fact_account?.source_binding;
  if(sourceBinding?.source_bundle_id&&sourceBinding.source_bundle_id!==value.source_bundle_id)fail('REGISTRATION_INPUT_INVALID');
  if(sourceBinding?.read_scope?.analysis_run_id&&sourceBinding.read_scope.analysis_run_id!==value.analysis_run_id)fail('REGISTRATION_INPUT_INVALID');
  if(snapshot.analysis_run_id&&snapshot.analysis_run_id!==value.analysis_run_id)fail('REGISTRATION_INPUT_INVALID');
  if(snapshot.source_bundle_id&&snapshot.source_bundle_id!==value.source_bundle_id)fail('REGISTRATION_INPUT_INVALID');
}

function verifySourceUnits({basis,snapshot,sourceUnits,canonicalBytes}){
  const binding=basis.fact_account?.source_binding,range=binding?.background_range;
  if(!Array.isArray(sourceUnits)||!Array.isArray(snapshot?.source_units)||!binding
    ||sha(canonicalBytes)!==binding.canonical_sha256
    ||!Number.isSafeInteger(range?.start_byte)||!Number.isSafeInteger(range?.end_byte)
    ||range.start_byte<0||range.end_byte>canonicalBytes.length||range.end_byte<=range.start_byte
    ||sha(canonicalBytes.subarray(range.start_byte,range.end_byte))!==range.text_sha256
    ||!equal(sourceUnits.map(unit=>unit?.source_unit_id),range.source_unit_ids))fail('SOURCE_INPUT_INVALID');
  const saved=new Map(snapshot.source_units.map(unit=>[unit?.source_unit_id,unit]));
  if(saved.size!==snapshot.source_units.length||sourceUnits.length!==range.source_unit_ids.length)fail('SOURCE_INPUT_INVALID');
  for(const [index,unit] of sourceUnits.entries()){
    const original=saved.get(unit?.source_unit_id);
    if(!original||unit.index!==index||unit.document_id!==binding.document_id
      ||unit.document_id!==original.document_id||unit.start_byte!==original.start_byte||unit.end_byte!==original.end_byte
      ||!Number.isSafeInteger(unit.start_byte)||!Number.isSafeInteger(unit.end_byte)||unit.start_byte<range.start_byte
      ||unit.end_byte>range.end_byte||unit.end_byte<=unit.start_byte||typeof unit.text!=='string'
      ||!Buffer.from(unit.text).equals(canonicalBytes.subarray(unit.start_byte,unit.end_byte)))fail('SOURCE_INPUT_INVALID');
  }
}

function verifyRaw({basisBytes,readingBytes,worklistBytes,basis,reading,worklist,receipt,inventoryBytes,
  expectedReceiptSchema,expectedOutputDirectory,repositoryRoot,correctionManifest,correctionManifestBytes}){
  if(!['inphi-raw-full-reading-assembly/1',RESEAL_SCHEMA].includes(expectedReceiptSchema)
    ||receipt?.schema!==expectedReceiptSchema)fail('RAW_RECEIPT_VERSION_INVALID');
  if(receipt?.schema===RESEAL_SCHEMA){
    try{verifyInphiRawLineageReceipt({receipt,basisBytes,readingBytes,worklistBytes,basis,reading,worklist,inventoryBytes,
      repositoryRoot,correctionManifest,correctionManifestBytes,expectedOutputDirectory});}
    catch{fail('RAW_RECEIPT_INVALID');}
    return;
  }
  try{verifyInphiLegacyRawReceipt({receipt,basisBytes,readingBytes,worklistBytes,basis,reading,worklist,inventoryBytes,
    correctionManifest,correctionManifestBytes,expectedOutputDirectory,repositoryRoot});}catch{fail('RAW_RECEIPT_INVALID');}
}

async function prepareInphiReviewedConnectedReadingManifest(input={}){
  const allowed=['repository_root','raw_receipt_schema','raw_output_directory','basis_bytes','reading_bytes','worklist_bytes','raw_assembly_receipt_bytes','inventory_bytes',
    'source_review_bytes','preparation_bytes','source_units_bytes','background_snapshot_bytes','canonical_bytes_bytes',
    'registration_input_bytes','correction_manifest_bytes','correction_context_binding_bytes'];
  if(!exact(input,allowed)||!path.isAbsolute(input.repository_root||''))fail('INPUT_INVALID');
  const basis=parse(input.basis_bytes,'basis'),reading=parse(input.reading_bytes,'reading'),worklist=parse(input.worklist_bytes,'worklist');
  const rawReceipt=parse(input.raw_assembly_receipt_bytes,'raw_assembly_receipt'),inventory=parse(input.inventory_bytes,'inventory');
  const sourceReview=parse(input.source_review_bytes,'source_review'),preparation=parse(input.preparation_bytes,'preparation');
  const sourceUnits=parse(input.source_units_bytes,'source_units'),backgroundSnapshot=parse(input.background_snapshot_bytes,'background_snapshot');
  const canonicalBytes=parse(input.canonical_bytes_bytes,'canonical_bytes',{raw:true});
  const registrationInput=parse(input.registration_input_bytes,'registration_input');
  const correctionManifest=parse(input.correction_manifest_bytes,'correction_manifest');
  const correctionBinding=parse(input.correction_context_binding_bytes,'correction_context_binding');
  verifyRaw({basisBytes:input.basis_bytes,readingBytes:input.reading_bytes,worklistBytes:input.worklist_bytes,
    basis,reading,worklist,receipt:rawReceipt,inventoryBytes:input.inventory_bytes,expectedReceiptSchema:input.raw_receipt_schema,
    expectedOutputDirectory:input.raw_output_directory,repositoryRoot:input.repository_root,correctionManifest,
    correctionManifestBytes:input.correction_manifest_bytes});
  if(!equal(correctionBinding,basis.draft_correction_context_binding)
    ||correctionBinding?.schema!=='inphi-raw-correction-context-binding/1'
    ||sha(input.correction_manifest_bytes)!==correctionBinding.manifest_sha256
    ||basis.generation_manifest_sha256!==correctionBinding.manifest_sha256)fail('CORRECTION_CONTEXT_INVALID');
  let cold;try{cold=await reconstructSixCorrectionColdLoad({root:input.repository_root,manifest:correctionManifest});}
  catch{fail('CORRECTION_CONTEXT_INVALID');}
  if(!cold||!equal(cold.selection_ids,correctionBinding.selection_ids)||cold.fact_account_id!==basis.fact_account.account_id
    ||cold.source_account_id!==basis.fact_account.source_account_id
    ||cold.snapshot?.analysis_snapshot_id!==correctionBinding.analysis_snapshot_id
    ||cold.provider_calls!==0||cold.writes!==0||!equal(cold.snapshot,backgroundSnapshot)
    ||!equal(cold.snapshot,basis.source_origin_snapshot))fail('CORRECTION_CONTEXT_INVALID');
  const hydratedBasis={...basis,draft_correction_input:cold.context};
  let recreated;try{recreated=createInphiConnectedViewWorklist({basis:hydratedBasis,reading,inventory});}
  catch{fail('WORKLIST_INVALID');}
  if(!equal(recreated,worklist))fail('WORKLIST_INVALID');
  let selections;try{selections=prepareInphiConnectedViewSourceReviews({basis:hydratedBasis,reading,worklist,inventory,
    source_review:sourceReview,source_units:sourceUnits,canonical_bytes:canonicalBytes});}
  catch{fail('SOURCE_REVIEW_INVALID');}
  const plan=preparation?.display_preference_plan,preferences=plan?.preferences;
  if(plan?.status!=='NOT_APPLIED_REQUIRES_EXACT_READING_AND_LAYOUT'||!Array.isArray(preferences)||preferences.length!==15
    ||preferences.some(row=>row?.timeline_visibility!=='DETAIL_ONLY'))fail('PREFERENCES_INVALID');
  verifySourceUnits({basis:hydratedBasis,snapshot:cold.snapshot,sourceUnits,canonicalBytes});
  verifyRegistration(registrationInput,{basis:hydratedBasis,snapshot:cold.snapshot});
  const exactBytes={basis:input.basis_bytes,reading:input.reading_bytes,worklist:input.worklist_bytes,
    raw_assembly_receipt:input.raw_assembly_receipt_bytes,inventory:input.inventory_bytes,source_review:input.source_review_bytes,
    selections:json(selections),preparation:input.preparation_bytes,preferences:json(preferences),source_units:input.source_units_bytes,
    background_snapshot:input.background_snapshot_bytes,canonical_bytes:input.canonical_bytes_bytes,
    registration_input:input.registration_input_bytes,correction_manifest:input.correction_manifest_bytes,
    correction_context_binding:input.correction_context_binding_bytes};
  const files={},pins={};
  for(const [name,bytes]of Object.entries(exactBytes)){
    files[`${name}.json`]=bytes;pins[name]=sha(bytes);
  }
  files['canonical_bytes.bin']=files['canonical_bytes.json'];delete files['canonical_bytes.json'];
  const manifestBody={schema:SCHEMA,raw_receipt_schema:input.raw_receipt_schema,
    raw_output_directory:input.raw_output_directory,pins},manifest={...manifestBody,
    manifest_id:contentId('inphi-reviewed-connected-reading-input-manifest',manifestBody)};
  const manifestBytes=json(manifest);files['input-manifest.json']=manifestBytes;
  const receiptBody={schema:PREPARATION_SCHEMA,input_manifest_id:manifest.manifest_id,input_manifest_sha256:sha(manifestBytes),
    worklist_id:worklist.worklist_id,selection_id:selections.selection_id,preference_count:15,provider_calls:0,writes:0,
    application_performed:false,registration_performed:false,defaults_changed:false,latest_changed:false};
  return {manifest,input_manifest_bytes:manifestBytes,files,receipt:{...receiptBody,
    preparation_id:contentId('inphi-reviewed-connected-reading-manifest-preparation',receiptBody)}};
}

function saveInphiReviewedConnectedReadingManifest({directory,prepared}={}){
  if(!path.isAbsolute(directory||'')||!prepared?.files||fs.existsSync(directory))fail('OUTPUT_INVALID');
  const parent=path.dirname(directory);
  if(!fs.existsSync(parent)||!fs.lstatSync(parent).isDirectory()||fs.lstatSync(parent).isSymbolicLink()
    ||fs.realpathSync(parent)!==parent)fail('OUTPUT_INVALID');
  const savedPins={};
  for(const [name,bytes]of Object.entries(prepared.files)){if(path.basename(name)!==name||!Buffer.isBuffer(bytes))fail('OUTPUT_INVALID');savedPins[name]=sha(bytes);}
  const preparationReceiptBytes=json(prepared.receipt),files={...prepared.files,'preparation-receipt.json':preparationReceiptBytes};
  savedPins['preparation-receipt.json']=sha(preparationReceiptBytes);
  const saveBody={schema:'local-inphi-reviewed-connected-reading-manifest-save/1',manifest_id:prepared.manifest.manifest_id,
    files:savedPins,write_count:Object.keys(savedPins).length+1,immutable:true,provider_calls:0};
  const saveReceipt={...saveBody,save_id:contentId('inphi-reviewed-connected-reading-manifest-save',saveBody)};
  publishImmutableDirectory({directory,files,receipt_name:'save-receipt.json',receipt_bytes:json(saveReceipt),fail});
  readCommittedImmutableDirectory({directory,names:Object.keys(files),receipt_name:'save-receipt.json',fail,verify:bytes=>{
    let saved;try{saved=JSON.parse(bytes['save-receipt.json']);}catch{fail('COMMITTED_OUTPUT_INVALID');}
    const {save_id,...body}=saved||{};
    if(save_id!==contentId('inphi-reviewed-connected-reading-manifest-save',body)||!equal(saved,saveReceipt)
      ||Object.entries(saved.files).some(([name,hash])=>sha(bytes[name])!==hash))fail('COMMITTED_OUTPUT_INVALID');return saved;}});
  return {directory,manifest_id:prepared.manifest.manifest_id,files:Object.keys(savedPins).sort(),save_receipt:saveReceipt};
}

function readRegular(file){
  if(!fs.existsSync(file)||fs.lstatSync(file).isSymbolicLink()||!fs.lstatSync(file).isFile()||fs.realpathSync(file)!==file)fail('PATH_INVALID');
  return fs.readFileSync(file);
}
function repositoryFile(root,value,{extract=false}={}){
  if(typeof value!=='string'||!value||path.isAbsolute(value)||value.includes('\\'))fail('PATH_INVALID');
  const target=path.resolve(root,value),boundary=extract?path.resolve(root,'.extract-runs'):root;
  if(target===boundary||!target.startsWith(boundary+path.sep))fail('PATH_INVALID');
  return target;
}
async function prepareAndSaveFixedInphiReviewedConnectedReadingManifest({root}={}){
  if(!path.isAbsolute(root||'')||Object.keys(arguments[0]||{}).some(key=>key!=='root'))fail('FIXED_INPUT_INVALID');
  root=fs.realpathSync(root);const committed=resealApi.readCommittedInphiRawDirectory({repositoryRoot:root,
    expectedOutputDirectory:RAW_DIRECTORY,expectedReceiptSchema:RESEAL_SCHEMA});
  const basisBytes=committed.bytes['basis.json'],readingBytes=committed.bytes['reading.json'],worklistBytes=committed.bytes['connected-view-worklist.json'],
    basis=JSON.parse(basisBytes),manifestFile=repositoryFile(root,CORRECTION_MANIFEST_FILE,{extract:true}),manifestBytes=readRegular(manifestFile),manifest=JSON.parse(manifestBytes),
    inventoryBytes=readRegular(repositoryFile(root,manifest.connected_view_inventory?.file)),preparationBytes=readRegular(repositoryFile(root,manifest.preparation?.file,{extract:true}));
  if(sha(inventoryBytes)!==manifest.connected_view_inventory?.sha256||sha(preparationBytes)!==manifest.preparation?.sha256)fail('PIN_INVALID');
  const decisionDirectory=path.resolve(root,DECISION_DIRECTORY);let decision;
  try{decision=decisionApi.readCommittedInphiConnectedViewReviewedDecision({directory:decisionDirectory});}catch{fail('DECISION_INPUT_INVALID');}
  const decisionReceipt=decision.receipt,sourceReviewBytes=decision.bytes['source-review.json'],savedSelectionsBytes=decision.bytes['selections.json'],
    {receipt_id,...decisionBody}=decisionReceipt;
  if(!exact(decisionReceipt,['schema','worklist_id','selection_id','files','immutable','provider_calls','application_performed',
    'registration_performed','receipt_id'])||!exact(decisionReceipt.files,['source-review.json','selections.json'])
    ||decisionReceipt.schema!==decisionApi.SCHEMA||receipt_id!==contentId('inphi-connected-view-reviewed-decision-save',decisionBody)
    ||decisionReceipt.immutable!==true||decisionReceipt.provider_calls!==0||decisionReceipt.application_performed!==false
    ||decisionReceipt.registration_performed!==false
    ||decisionReceipt.worklist_id!==JSON.parse(worklistBytes).worklist_id||decisionReceipt.files?.['source-review.json']!==sha(sourceReviewBytes)
    ||decisionReceipt.files?.['selections.json']!==sha(savedSelectionsBytes))fail('DECISION_INPUT_INVALID');
  let cold;try{cold=await reconstructSixCorrectionColdLoad({root,manifest});}catch{fail('CORRECTION_CONTEXT_INVALID');}
  const snapshot=cold?.snapshot,bundle=loadLocalSourceBundle({directory:path.resolve(root,manifest.correction.source_directory)}),
    canonicalBytes=bundle.readCanonicalBytes(),sourceUnits=snapshot.source_units.map((unit,index)=>({...unit,index,
      text:canonicalBytes.subarray(unit.start_byte,unit.end_byte).toString()})),sourceUnitsBytes=json(sourceUnits),
    registration={schema:'storylines-registered-combined-reading/1.0.0',selection_kind:'COMBINED_READING',registration_key:REGISTRATION_KEY,
      transaction_id:basis.source_account.transaction_id,analysis_run_id:snapshot.analysis_run_id,
      analysis_snapshot_id:snapshot.analysis_snapshot_id,source_bundle_id:basis.fact_account.source_binding.background_provenance?.source_bundle_id
        ||bundle.bundle?.bundle_id||snapshot.source_bundle_id};
  const prepared=await prepareInphiReviewedConnectedReadingManifest({repository_root:root,raw_receipt_schema:RESEAL_SCHEMA,
    raw_output_directory:RAW_DIRECTORY,basis_bytes:basisBytes,reading_bytes:readingBytes,worklist_bytes:worklistBytes,
    raw_assembly_receipt_bytes:committed.bytes['receipt.json'],inventory_bytes:inventoryBytes,source_review_bytes:sourceReviewBytes,
    preparation_bytes:preparationBytes,source_units_bytes:sourceUnitsBytes,background_snapshot_bytes:json(snapshot),
    canonical_bytes_bytes:canonicalBytes,registration_input_bytes:json(registration),correction_manifest_bytes:manifestBytes,
    correction_context_binding_bytes:json(basis.draft_correction_context_binding)});
  if(JSON.parse(prepared.files['selections.json']).selection_id!==decisionReceipt.selection_id
    ||!equal(JSON.parse(prepared.files['selections.json']),JSON.parse(savedSelectionsBytes)))fail('DECISION_RECREATION_INVALID');
  return saveInphiReviewedConnectedReadingManifest({directory:path.resolve(root,OUTPUT_DIRECTORY),prepared});
}

module.exports={SCHEMA,prepareInphiReviewedConnectedReadingManifest,saveInphiReviewedConnectedReadingManifest,
  prepareAndSaveFixedInphiReviewedConnectedReadingManifest};
if(require.main===module){if(process.argv.length!==2)fail('ARGUMENTS_INVALID');
  prepareAndSaveFixedInphiReviewedConnectedReadingManifest({root:path.resolve(__dirname,'../..')}).then(value=>process.stdout.write(JSON.stringify(value)+'\n'))
    .catch(error=>{process.stderr.write(error.stack+'\n');process.exitCode=1;});}
