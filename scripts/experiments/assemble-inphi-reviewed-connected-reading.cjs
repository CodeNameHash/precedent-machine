'use strict';

const fs=require('node:fs');
const path=require('node:path');
const {createHash}=require('node:crypto');
const {isDeepStrictEqual:equal}=require('node:util');
const {contentId}=require('../../lib/storylines/phase0-analysis');
const preflight=require('./inphi-final-assembly-preflight.cjs');
const {createInphiConnectedViewWorklist}=require('./prepare-inphi-connected-view-worklist.cjs');
const {itemId,prepareInphiConnectedViewSourceReviews}=require('./prepare-inphi-connected-view-source-reviews.cjs');
const {applyProcessParticipants}=require('../../lib/server/combined-process-participants');
const {applyReviewedDocumentHistory}=require('../../lib/server/combined-reading-classifications');
const {applyReviewedAdviserWork}=require('../../lib/server/combined-adviser-work');
const {deriveCombinedReadingViews}=require('../../lib/server/combined-reading-views');
const {createCombinedLawyerReadingDraft}=require('../../lib/server/combined-lawyer-reading-draft');
const {applyCombinedReadingDisplayPreferences}=require('../../lib/server/combined-reading-display-preferences');
const {createCombinedSearchIndex}=require('../../lib/server/combined-search');
const {saveSharedReadingPreview}=require('../../lib/server/save-shared-reading-preview');
const {createRegisteredCombinedReadingRegistration}=require('../../lib/server/registered-combined-reading-binding');
const {inspectSharedPreview}=require('../../lib/server/lawyer-reading-preview');
const {cardWords,SECTIONS}=require('../../lib/storylines/lawyer-reading-draft');
const accountSummary=require('../../lib/server/combined-reading-account-summary');
const {createMeasuredConcisionPlan,createSealedHiddenConcisionKeep}=require('../../lib/server/combined-summary-concision-plan');
const {parseCodexJsonLines}=require('../../lib/storylines/codex-cli-model-provider');
const {validateSourceEventSkeleton}=require('./source-event-skeleton.cjs');
const {packCombinedAccountSummaryRequest}=require('./run-combined-account-summary.cjs');
const {SCHEMA:RESEAL_SCHEMA,verifyInphiRawLineageReceipt,verifyInphiLegacyRawReceipt}=require('./inphi-raw-worklist-reseal.cjs');
const {publishImmutableDirectory,readCommittedImmutableDirectory}=require('./immutable-committed-directory.cjs');

const SELECTION_SCHEMA='local-inphi-connected-view-reviewed-selections/1';
const SCHEMA='local-inphi-reviewed-connected-reading/1';
const MANIFEST_SCHEMA='local-inphi-reviewed-connected-reading-input-manifest/1';
const SEARCH_SCHEMA='local-inphi-combined-search-preparation/1';
const SEARCH_BINDING_SCHEMA='local-inphi-combined-search-binding/1';
const INPUT_DIRECTORY='.extract-runs/inphi-reviewed-connected-reading-input-20261027-v1';
const OUTPUT_DIRECTORY='.extract-runs/inphi-reviewed-connected-reading-final-20261027-v1';
const CONCISION_DIRECTORY='.extract-runs/inphi-final-account-concision-preparation-20261027-v1';
const OUTLINE_DIRECTORY='.extract-runs/inphi-source-outline-20261019';
const OUTLINE_PACKAGE_SHA256=Object.freeze({
  'inputs.json':'894cca19f49abe4a3b4db6b6d9659cdba620b58e144f6c3ec45c586cd153431e',
  'frozen.json':'9f199b822326612f50b23cb058186155325544fcd0a572f37f9bee39288843b6',
  'source-outline.request.json':'a15ecbe058754e798b710282a5779d7c57a09db781c4486ece9a5daba937bffe',
  'source-outline.reservation.json':'72e0dcf7914dc4073fb61fb5cf9724ca62fd27a257904c0efded8d3106ecb3a0',
  'source-outline.transport.json':'b192bf2533eeff9ccd75970fc33e1ca6a479567d6d92b061f50e7a41b042b169',
  'source-outline.final.txt':'5ea492297c5a88bbdd2e649a58a50e84dffa40b8d52e8e9cce196de2415d4d2b',
  'source-outline.parsed.json':'8e28379f2a529fa8fa295dc2a0e2edb7e415a76050b6e4b3369c487f49e458ca',
  'source-outline.result.json':'89c805496c92d7d8704eef603e37fc9a8d9e7d34b11e3f00e72c35aa74580073'
});
const INPUT_SAVE_SCHEMA='local-inphi-reviewed-connected-reading-manifest-save/1';
const INPUT_PREPARATION_SCHEMA='local-inphi-reviewed-connected-reading-manifest-preparation/1';
const SAVE_SCHEMA='local-inphi-reviewed-connected-reading-final-save/1';
const PIN_NAMES=['basis','reading','worklist','raw_assembly_receipt','inventory','source_review','selections','preparation','preferences',
  'source_units','background_snapshot','canonical_bytes','registration_input','correction_manifest','correction_context_binding'];
const INPUT_FILES=[...PIN_NAMES.map(name=>name==='canonical_bytes'?'canonical_bytes.bin':`${name}.json`),'input-manifest.json',
  'preparation-receipt.json'];
const OUTPUT_FILES=['assembly-receipt.json','basis.json','preview.json','reading.json','registration.json','search-binding.json','search.json'];
const HASH=/^[a-f0-9]{64}$/;
const clone=structuredClone;
const sha=value=>createHash('sha256').update(value).digest('hex');
const fail=code=>{throw Error(`INPHI_REVIEWED_CONNECTED_READING_${code}`);};
const realApis={deriveCombinedReadingViews,applyProcessParticipants,applyReviewedDocumentHistory,applyReviewedAdviserWork,
  applyCombinedReadingDisplayPreferences,createCombinedSearchIndex,saveSharedReadingPreview,
  createRegisteredCombinedReadingRegistration,reconstructSixCorrectionColdLoad:preflight.reconstructSixCorrectionColdLoad};

function parsePinned(manifest,name,bytes,{json=true}={}){
  if(!Buffer.isBuffer(bytes)||!HASH.test(manifest?.pins?.[name]||'')||sha(bytes)!==manifest.pins[name])fail('INPUT_PIN_INVALID');
  if(!json)return bytes;
  try{return JSON.parse(bytes);}catch{fail('INPUT_PIN_INVALID');}
}

function pinnedInputs(input){
  const {input_manifest,input_manifest_bytes}=input||{};
  let parsedManifest;try{parsedManifest=JSON.parse(input_manifest_bytes);}catch{fail('INPUT_MANIFEST_INVALID');}
  const names=['basis','reading','worklist','raw_assembly_receipt','inventory','source_review','selections','preparation','preferences',
    'source_units','background_snapshot','canonical_bytes','registration_input','correction_manifest','correction_context_binding'];
  if(!Buffer.isBuffer(input_manifest_bytes)||!equal(parsedManifest,input_manifest)||input_manifest?.schema!==MANIFEST_SCHEMA
    ||!['inphi-raw-full-reading-assembly/1',RESEAL_SCHEMA].includes(input_manifest.raw_receipt_schema)
    ||typeof input_manifest.raw_output_directory!=='string'||!input_manifest.raw_output_directory.startsWith('.extract-runs/')
    ||!input_manifest.pins||!equal(Object.keys(input_manifest.pins).sort(),names.sort())
    ||Object.values(input_manifest.pins).some(value=>!HASH.test(value)))fail('INPUT_MANIFEST_INVALID');
  const manifestBody={schema:input_manifest.schema,raw_receipt_schema:input_manifest.raw_receipt_schema,
    raw_output_directory:input_manifest.raw_output_directory,pins:input_manifest.pins};
  if(input_manifest.manifest_id!==contentId('inphi-reviewed-connected-reading-input-manifest',manifestBody))fail('INPUT_MANIFEST_INVALID');
  const values=Object.fromEntries(names.map(name=>[name,parsePinned(input_manifest,name,input[`${name}_bytes`],{json:name!=='canonical_bytes'})]));
  return {...values,manifest:input_manifest,manifest_sha256:sha(input_manifest_bytes)};
}

function verifyRaw({basis,reading,worklist,raw_assembly_receipt:receipt,manifest,basisBytes,readingBytes,worklistBytes,inventoryBytes,
  repositoryRoot,correctionManifest,correctionManifestBytes}){
  if(receipt?.schema!==manifest.raw_receipt_schema)fail('RAW_INPUT_VERSION_INVALID');
  if(receipt?.schema===RESEAL_SCHEMA){
    try{verifyInphiRawLineageReceipt({receipt,basisBytes,readingBytes,worklistBytes,basis,reading,worklist,inventoryBytes,
      repositoryRoot,correctionManifest,correctionManifestBytes,expectedOutputDirectory:manifest.raw_output_directory});}
    catch{fail('RAW_INPUT_INVALID');}
    return;
  }
  try{verifyInphiLegacyRawReceipt({receipt,basisBytes,readingBytes,worklistBytes,basis,reading,worklist,inventoryBytes,
    correctionManifest,correctionManifestBytes,expectedOutputDirectory:manifest.raw_output_directory,
    repositoryRoot});}catch{fail('RAW_INPUT_INVALID');}
}

function verifySelections({basis,reading,selections}){
  const {selection_id,...body}=selections||{};
  if(body.schema!==SELECTION_SCHEMA
    ||selection_id!==contentId('inphi-connected-view-reviewed-selections',body)
    ||body.fact_account_id!==basis.fact_account.account_id
    ||body.event_account_id!==basis.event_account.event_account_id
    ||body.reading_revision!==reading.revision
    ||body.reviewer_kind!=='AGENT_SOURCE_REVIEW'||body.human_review!=='NOT_REVIEWED'
    ||body.application_performed!==false||body.registration_performed!==false
    ||body.provider_calls!==0||body.fact_acceptance!==false)fail('SELECTIONS_INVALID');
  for(const kind of ['unresolved','preserved_unsupported']){
    if(!body[kind]||['process','documents','advisers'].some(view=>!Array.isArray(body[kind][view])))fail('SELECTIONS_INVALID');
  }
  if(body.process_review!==null&&typeof body.process_review!=='object')fail('SELECTIONS_INVALID');
  if(body.document_review!==null&&typeof body.document_review?.review!=='object')fail('SELECTIONS_INVALID');
  if(body.adviser_review!==null&&typeof body.adviser_review!=='object')fail('SELECTIONS_INVALID');
  return body;
}

function supportedRows(view,reviewed){
  if(view==='process')return reviewed.process_review?.links||[];
  if(view==='documents')return reviewed.document_review?.review?.histories||[];
  return reviewed.adviser_review?.links||[];
}
function matchesSupported(view,candidate,link){
  if(view==='process')return link.event_id===candidate.event_id
    &&link.membership_id===candidate.membership_id&&link.party===candidate.party&&equal(link.identity,candidate.identity)
    &&equal(link.activity,candidate.activity);
  if(view==='documents')return equal(link.title_record_ref,candidate.title_record_ref);
  return equal(link.adviser_record_ref,candidate.adviser_record_ref)
    &&equal(link.alias_record_refs,candidate.alias_record_refs)&&link.owner_event_id===candidate.owner_event_id
    &&link.claim_id===candidate.claim_id&&equal(link.claim,candidate.claim);
}

function verifySelectionPartition({worklist,reviewed}){
  for(const view of ['process','documents','advisers']){
    if(!equal(reviewed.preserved_unsupported[view],worklist[view].unsupported))fail('SELECTION_PARTITION_INVALID');
    const groups=new Map();
    for(const candidate of worklist[view].candidates){const id=itemId(worklist.worklist_id,view,candidate),group=groups.get(id);
      if(group&&!equal(group.candidate,candidate))fail('SELECTION_PARTITION_INVALID');
      if(group)group.occurrences+=1;else groups.set(id,{candidate,occurrences:1,whole:0,partialRows:[]});}
    for(const row of reviewed.unresolved[view]){
      const group=groups.get(row?.item_id);if(!group||!equal(row.candidate,group.candidate))fail('SELECTION_PARTITION_INVALID');
      if(view==='documents'&&Object.hasOwn(row,'claim_id'))group.partialRows.push(row);
      else{if(view!=='documents'&&Object.hasOwn(row,'claim_id'))fail('SELECTION_PARTITION_INVALID');group.whole+=1;}
    }
    const slots=[];
    for(const [id,group]of groups){const required=group.occurrences-group.whole;
      if(required<0||(group.partialRows.length>0&&required<1))fail('SELECTION_PARTITION_INVALID');
      for(let index=0;index<required;index++)slots.push({id,candidate:group.candidate});}
    const supported=supportedRows(view,reviewed);if(supported.length!==slots.length)fail('SELECTION_PARTITION_INVALID');
    const assigned=new Array(slots.length).fill(-1);
    function assign(rowIndex,seen){for(let slot=0;slot<slots.length;slot++)if(!seen.has(slot)
      &&matchesSupported(view,slots[slot].candidate,supported[rowIndex])){seen.add(slot);
        if(assigned[slot]===-1||assign(assigned[slot],seen)){assigned[slot]=rowIndex;return true;}}return false;}
    for(let row=0;row<supported.length;row++)if(!assign(row,new Set()))fail('SELECTION_PARTITION_INVALID');
    if(view==='documents')for(const [id,group]of groups){const histories=slots.map((slot,index)=>slot.id===id?supported[assigned[index]]:null).filter(Boolean),
      owner=group.candidate.owner_claim_ids,reviewedClaims=histories.flatMap(history=>history?.claim_reviews?.map(row=>row?.claim_id)||[]),
      partialClaims=group.partialRows.map(row=>row.claim_id),partition=[...reviewedClaims,...partialClaims];
      if(histories.length&&(histories.some(history=>!Array.isArray(history?.claim_reviews))||!Array.isArray(owner)
        ||new Set(owner).size!==owner.length||new Set(partition).size!==partition.length
        ||partition.length!==owner.length||partition.some(claimId=>!owner.includes(claimId))))fail('SELECTION_PARTITION_INVALID');}
  }
}

async function verifyCorrection({repository_root,basis,background_snapshot,correction_manifest,correction_manifest_sha256,correction_context_binding,apis}){
  if(!path.isAbsolute(repository_root||'')||!equal(correction_context_binding,basis.draft_correction_context_binding)
    ||correction_context_binding?.schema!=='inphi-raw-correction-context-binding/1'
    ||correction_manifest_sha256!==correction_context_binding.manifest_sha256
    ||basis.generation_manifest_sha256!==correction_context_binding.manifest_sha256)fail('CORRECTION_CONTEXT_INVALID');
  let loaded;try{loaded=await apis.reconstructSixCorrectionColdLoad({root:repository_root,manifest:correction_manifest});}
  catch{fail('CORRECTION_CONTEXT_INVALID');}
  if(!loaded||!equal(loaded.selection_ids,correction_context_binding.selection_ids)
    ||loaded.fact_account_id!==basis.fact_account.account_id||loaded.source_account_id!==basis.fact_account.source_account_id
    ||loaded.snapshot?.analysis_snapshot_id!==correction_context_binding.analysis_snapshot_id
    ||loaded.provider_calls!==0||loaded.writes!==0||!equal(loaded.snapshot,background_snapshot))fail('CORRECTION_CONTEXT_INVALID');
  return {...basis,draft_correction_input:loaded.context};
}

function verifySourceUnits({basis,snapshot,sourceUnits,canonicalBytes}){
  const binding=basis.fact_account?.source_binding,range=binding?.background_range;
  if(!Array.isArray(sourceUnits)||!Array.isArray(snapshot?.source_units)||!binding
    ||sha(canonicalBytes)!==binding.canonical_sha256
    ||!Number.isSafeInteger(range?.start_byte)||!Number.isSafeInteger(range?.end_byte)
    ||range.start_byte<0||range.end_byte>canonicalBytes.length||range.end_byte<=range.start_byte
    ||sha(canonicalBytes.subarray(range.start_byte,range.end_byte))!==range.text_sha256
    ||!equal(sourceUnits.map(unit=>unit?.source_unit_id),range.source_unit_ids))fail('SOURCE_UNITS_INVALID');
  const saved=new Map(snapshot.source_units.map(unit=>[unit?.source_unit_id,unit]));
  if(saved.size!==snapshot.source_units.length||sourceUnits.length!==range.source_unit_ids.length)fail('SOURCE_UNITS_INVALID');
  for(const [index,unit] of sourceUnits.entries()){
    const original=saved.get(unit?.source_unit_id);
    if(!original||unit.index!==index||unit.document_id!==binding.document_id
      ||unit.document_id!==original.document_id||unit.start_byte!==original.start_byte||unit.end_byte!==original.end_byte
      ||!Number.isSafeInteger(unit.start_byte)||!Number.isSafeInteger(unit.end_byte)||unit.start_byte<range.start_byte
      ||unit.end_byte>range.end_byte||unit.end_byte<=unit.start_byte||typeof unit.text!=='string'
      ||!Buffer.from(unit.text).equals(canonicalBytes.subarray(unit.start_byte,unit.end_byte)))fail('SOURCE_UNITS_INVALID');
  }
}

function cloneBasisWithCorrectionInput(basis){
  if(!basis||!Object.hasOwn(basis,'draft_correction_input'))fail('CORRECTION_CONTEXT_INVALID');
  const {draft_correction_input,...serialisable}=basis;
  return {...clone(serialisable),draft_correction_input};
}

function callApplication(name,fn,input,correctionInput){
  if(input?.basis?.draft_correction_input!==correctionInput)fail(`${name}_APPLICATION_INVALID`);
  const result=fn(input);
  if(!result?.basis||!result?.reading||result.basis.draft_correction_input!==correctionInput
    ||(result.provider_calls!==undefined&&result.provider_calls!==0))fail(`${name}_APPLICATION_INVALID`);
  return result;
}

function deriveBaselineViews({basis,reading,apis,correctionInput}){
  if(basis.draft_correction_input!==correctionInput)fail('VIEW_DERIVATION_INVALID');
  let derived;try{derived=apis.deriveCombinedReadingViews({basis});}catch{fail('VIEW_DERIVATION_INVALID');}
  const {layout,reading:derivedReading,parent_revision,derivation_id,...body}=derived||{},views=layout?.views;
  if(body.schema!=='combined-reading-view-derivation/1'||parent_revision!==reading.revision
    ||body.parent_layout_id!==basis.layout.layout_id||body.layout_id!==layout?.layout_id
    ||body.fact_account_id!==basis.fact_account.account_id||body.event_account_id!==basis.event_account.event_account_id
    ||derivation_id!==contentId('combined-reading-view-derivation',body)
    ||body.changed_fact_records!==0||body.changed_event_claims!==0||body.fact_acceptance!==false
    ||!views||['process','documents','advisers'].some(view=>!Array.isArray(views[view])||views[view].length===0))
    fail('VIEW_DERIVATION_INVALID');
  const nextBasis={...basis,layout};
  if(nextBasis.draft_correction_input!==correctionInput)fail('VIEW_DERIVATION_INVALID');
  let recreated;try{recreated=createCombinedLawyerReadingDraft(nextBasis);}catch{fail('VIEW_DERIVATION_INVALID');}
  if(!equal(recreated,derivedReading)||derivedReading.source_account_id!==basis.fact_account.source_account_id
    ||derivedReading.fact_account_id!==basis.fact_account.account_id
    ||derivedReading.event_account_id!==basis.event_account.event_account_id
    ||derivedReading.layout_id!==layout.layout_id)fail('VIEW_DERIVATION_INVALID');
  return {basis:nextBasis,reading:derivedReading,derivation_id};
}

function previewOf(reading,sourceUnits,expectedSourceOriginId){
  if(!Array.isArray(sourceUnits)||sourceUnits.some(row=>!Number.isSafeInteger(row?.index)||typeof row.text!=='string'))fail('SOURCE_UNITS_INVALID');
  if(reading.source_origin_id!==expectedSourceOriginId)fail('PREVIEW_BINDING_INVALID');
  const ids=Object.fromEntries(['source_account_id','fact_account_id','event_account_id','source_index_id','layout_id']
    .map(key=>[key,reading[key]]));
  const body={schema:'storylines-combined-lawyer-reading-preview/1.0.0',...ids,revision:reading.revision,
    ...(reading.source_origin_id?{source_origin_id:reading.source_origin_id}:{}),
    draft:clone(reading.draft),viewSelections:clone(reading.viewSelections),
    sourceUnits:sourceUnits.map(({index,text})=>({index,text}))};
  const preview={...body,preview_id:contentId('combined-lawyer-reading-preview',body)};
  const issues=inspectSharedPreview(preview);
  if(issues.length)throw Error(`INPHI_REVIEWED_CONNECTED_READING_PREVIEW_BINDING_INVALID:${JSON.stringify(issues)}`);
  return preview;
}

async function prepareAppliedReading(input,apis){
  if(!input||Object.keys(input).some(key=>!['input_manifest','input_manifest_bytes','basis_bytes','reading_bytes','worklist_bytes','raw_assembly_receipt_bytes',
    'inventory_bytes','source_review_bytes','selections_bytes','preparation_bytes','preferences_bytes','source_units_bytes','background_snapshot_bytes',
    'canonical_bytes_bytes','registration_input_bytes','correction_manifest_bytes','correction_context_binding_bytes','preview_directory','repository_root'].includes(key)))fail('INPUT_INVALID');
  const {preview_directory,repository_root}=input;
  const pinned=pinnedInputs(input),{basis:rawBasis,reading,worklist,raw_assembly_receipt,inventory,source_review,selections,preparation,preferences,
    source_units,background_snapshot,canonical_bytes,registration_input,correction_manifest,correction_context_binding}=pinned;
  const basis=await verifyCorrection({repository_root,basis:rawBasis,background_snapshot,correction_manifest,
    correction_manifest_sha256:pinned.manifest.pins.correction_manifest,correction_context_binding,apis});
  verifySourceUnits({basis,snapshot:background_snapshot,sourceUnits:source_units,canonicalBytes:canonical_bytes});
  verifyRaw({basis,reading,worklist,raw_assembly_receipt,manifest:pinned.manifest,basisBytes:input.basis_bytes,
    readingBytes:input.reading_bytes,worklistBytes:input.worklist_bytes,inventoryBytes:input.inventory_bytes,
    repositoryRoot:repository_root,correctionManifest:correction_manifest,correctionManifestBytes:input.correction_manifest_bytes});
  let recreated;try{recreated=createInphiConnectedViewWorklist({basis,reading,inventory});}catch{fail('WORKLIST_RECREATION_INVALID');}
  if(!equal(recreated,worklist))fail('WORKLIST_RECREATION_INVALID');
  let recreatedSelections;try{recreatedSelections=prepareInphiConnectedViewSourceReviews({basis,reading,worklist,inventory,source_review,source_units,canonical_bytes});}
  catch{fail('SELECTIONS_RECREATION_INVALID');}
  if(!equal(recreatedSelections,selections))fail('SELECTIONS_RECREATION_INVALID');
  const reviewed=verifySelections({basis,reading,selections});
  verifySelectionPartition({worklist,reviewed});
  if(raw_assembly_receipt.worklist_id!==reviewed.worklist_id||worklist.worklist_id!==reviewed.worklist_id)fail('SELECTIONS_INVALID');
  if(preparation?.display_preference_plan?.status!=='NOT_APPLIED_REQUIRES_EXACT_READING_AND_LAYOUT'
    ||!equal(preparation.display_preference_plan.preferences,preferences)||!Array.isArray(preferences)||preferences.length!==15)
    fail('PREFERENCES_NOT_EXACTLY_15');
  if(!path.isAbsolute(preview_directory||''))fail('PREVIEW_DIRECTORY_INVALID');

  const correctionInput=basis.draft_correction_input;
  const clonedBasis=cloneBasisWithCorrectionInput(basis),derived=deriveBaselineViews({basis:clonedBasis,reading,apis,correctionInput});
  let current={basis:derived.basis,reading:derived.reading};
  const applicationOrder=['DERIVE_VIEWS'];
  if(reviewed.process_review){current=callApplication('PROCESS',apis.applyProcessParticipants,
    {...current,review:clone(reviewed.process_review)},correctionInput);applicationOrder.push('PROCESS');}
  if(reviewed.document_review){current=callApplication('DOCUMENTS',apis.applyReviewedDocumentHistory,
    {...current,review:clone(reviewed.document_review.review)},correctionInput);applicationOrder.push('DOCUMENTS');}
  if(reviewed.adviser_review){current=callApplication('ADVISERS',apis.applyReviewedAdviserWork,
    {...current,review:clone(reviewed.adviser_review)},correctionInput);applicationOrder.push('ADVISERS');}
  current=callApplication('PREFERENCES',apis.applyCombinedReadingDisplayPreferences,
    {...current,preferences:clone(preferences)},correctionInput);
  applicationOrder.push('PREFERENCES');
  if(!equal(current.receipt?.preferences,preferences))fail('PREFERENCES_APPLICATION_INVALID');
  return {current,correctionInput,derived,applicationOrder,pinned,rawBasis,reading,reviewed,source_units,background_snapshot,
    canonical_bytes,registration_input,preferences,selections,preview_directory};
}

async function assemble(input,apis){
  const prepared=await prepareAppliedReading(input,apis),{current,correctionInput,derived,applicationOrder,pinned,rawBasis,reading,reviewed,
    source_units,background_snapshot,canonical_bytes,registration_input,preferences,selections}=prepared;
  const {preview_directory}=prepared;
  const background_source={snapshot:background_snapshot,canonical_bytes};

  if(current.basis.draft_correction_input!==correctionInput)fail('SEARCH_REBUILD_INVALID');
  const index=apis.createCombinedSearchIndex({...current.basis,background_source});
  const {index_id,...indexBody}=index||{};
  if(indexBody.schema!=='storylines-combined-search-index/1.0.0'||index_id!==contentId('combined-search-index',indexBody)
    ||index.fact_account_id!==current.reading.fact_account_id||index.source_account_id!==current.reading.source_account_id
    ||index.event_account_id!==current.reading.event_account_id)fail('SEARCH_REBUILD_INVALID');
  const preview=previewOf(current.reading,source_units,derived.reading.source_origin_id);
  const registration=apis.createRegisteredCombinedReadingRegistration(
    {...clone(registration_input),reading_revision:current.reading.revision,preview_id:preview.preview_id,
      source_account_id:current.reading.source_account_id,fact_account_id:current.reading.fact_account_id,
      event_account_id:current.reading.event_account_id,source_index_id:current.reading.source_index_id,
      layout_id:current.reading.layout_id});
  const registrationBody={...registration};delete registrationBody.registration_id;
  if(registration?.schema!=='storylines-registered-combined-reading/1.0.0'||registration.selection_kind!=='COMBINED_READING'
    ||registration.registration_id!==contentId('registered-combined-reading',registrationBody)
    ||registration.reading_revision!==current.reading.revision||registration.preview_id!==preview.preview_id
    ||registration.source_account_id!==current.reading.source_account_id||registration.fact_account_id!==current.reading.fact_account_id
    ||registration.event_account_id!==current.reading.event_account_id||registration.source_index_id!==current.reading.source_index_id
    ||registration.layout_id!==current.reading.layout_id)fail('REGISTRATION_BINDING_INVALID');
  const searchBody={schema:SEARCH_SCHEMA,reading_revision:current.reading.revision,
    registration_id:registration.registration_id,index_id:index.index_id,provider_calls:0};
  const search={...searchBody,preparation_id:contentId('inphi-combined-search-preparation',searchBody),index};
  const searchBindingBody={schema:SEARCH_BINDING_SCHEMA,registration_id:registration.registration_id,
    reading_revision:current.reading.revision,preparation_id:search.preparation_id,index_id:index.index_id,
    canonical_sha256:sha(canonical_bytes),source_account_id:current.reading.source_account_id,
    fact_account_id:current.reading.fact_account_id,event_account_id:current.reading.event_account_id};
  const searchBinding={...searchBindingBody,binding_id:contentId('inphi-combined-search-binding',searchBindingBody)};
  if(search.schema!==SEARCH_SCHEMA||search.registration_id!==registration.registration_id||search.reading_revision!==registration.reading_revision
    ||search.index_id!==index.index_id||search.preparation_id!==contentId('inphi-combined-search-preparation',searchBody)
    ||searchBinding.binding_id!==contentId('inphi-combined-search-binding',searchBindingBody))fail('SEARCH_BINDING_INVALID');
  const {draft_correction_input:privateCorrectionInput,...serialisableBasis}=current.basis;
  if(privateCorrectionInput!==correctionInput)fail('PRIVATE_CONTEXT_PERSISTENCE_INVALID');
  const persistedBasis=clone(serialisableBasis);
  if(Object.hasOwn(persistedBasis,'draft_correction_input')
    ||!equal(persistedBasis.draft_correction_context_binding,rawBasis.draft_correction_context_binding))fail('PRIVATE_CONTEXT_PERSISTENCE_INVALID');
  const saved=apis.saveSharedReadingPreview({directory:preview_directory,preview,basis:persistedBasis,
    basis_serialisation:'COMPACT_JSON'});
  if(saved?.revision!==preview.revision||saved?.preview_id!==preview.preview_id)fail('PREVIEW_SAVE_INVALID');

  const excluded={unresolved:clone(reviewed.unresolved),preserved_unsupported:clone(reviewed.preserved_unsupported)};
  const counts=Object.fromEntries(['process','documents','advisers'].map(view=>[view,{
    unresolved:excluded.unresolved[view].length,unsupported:excluded.preserved_unsupported[view].length}]));
  const receiptBody={schema:SCHEMA,parent_revision:reading.revision,reading_revision:current.reading.revision,
    selection_id:selections.selection_id,preference_count:15,search_index_id:index.index_id,
    registration_id:registration.registration_id,preview_id:preview.preview_id,view_derivation_id:derived.derivation_id,excluded,excluded_counts:counts,
    application_order:applicationOrder,search_rebuilt:true,input_manifest_id:pinned.manifest.manifest_id,
    input_manifest_sha256:pinned.manifest_sha256,
    immutable_preview_saved:true,latest_changed:false,defaults_changed:false,provider_calls:0,fact_acceptance:false};
  return {basis:persistedBasis,reading:current.reading,preview,index,search,registration,
    search_binding:searchBinding,receipt:{...receiptBody,receipt_id:contentId('inphi-reviewed-connected-reading',receiptBody)}};
}

function assembleInphiReviewedConnectedReading(input){return assemble(input,realApis);}

function exact(value,keys){return value&&typeof value==='object'&&!Array.isArray(value)
  &&equal(Object.keys(value).sort(),[...keys].sort());}
function parseJson(bytes,code){try{return JSON.parse(bytes);}catch{fail(code);}}
function readCommittedFinalInput(root){
  const directory=path.join(root,INPUT_DIRECTORY);
  return readCommittedImmutableDirectory({directory,names:INPUT_FILES,receipt_name:'save-receipt.json',fail,verify:bytes=>{
    const save=parseJson(bytes['save-receipt.json'],'COMMITTED_INPUT_INVALID'),preparation=parseJson(bytes['preparation-receipt.json'],'COMMITTED_INPUT_INVALID'),
      manifest=parseJson(bytes['input-manifest.json'],'COMMITTED_INPUT_INVALID'),{save_id,...saveBody}=save||{},
      {preparation_id,...preparationBody}=preparation||{};
    if(!exact(save,['schema','manifest_id','files','write_count','immutable','provider_calls','save_id'])
      ||save.schema!==INPUT_SAVE_SCHEMA||save_id!==contentId('inphi-reviewed-connected-reading-manifest-save',saveBody)
      ||!exact(save.files,INPUT_FILES)||save.write_count!==INPUT_FILES.length+1||save.immutable!==true||save.provider_calls!==0
      ||Object.entries(save.files).some(([name,hash])=>!HASH.test(hash)||sha(bytes[name])!==hash)
      ||!exact(preparation,['schema','input_manifest_id','input_manifest_sha256','worklist_id','selection_id','preference_count',
        'provider_calls','writes','application_performed','registration_performed','defaults_changed','latest_changed','preparation_id'])
      ||preparation.schema!==INPUT_PREPARATION_SCHEMA
      ||preparation_id!==contentId('inphi-reviewed-connected-reading-manifest-preparation',preparationBody)
      ||preparation.input_manifest_id!==manifest.manifest_id||preparation.input_manifest_sha256!==sha(bytes['input-manifest.json'])
      ||preparation.preference_count!==15||preparation.provider_calls!==0||preparation.writes!==0
      ||preparation.application_performed!==false||preparation.registration_performed!==false
      ||preparation.defaults_changed!==false||preparation.latest_changed!==false||save.manifest_id!==manifest.manifest_id)fail('COMMITTED_INPUT_INVALID');
    return{bytes,manifest,save,preparation};}});
}
function finalInput(root,committed){
  const input={repository_root:root,preview_directory:root,input_manifest:committed.manifest,
    input_manifest_bytes:committed.bytes['input-manifest.json']};
  for(const name of PIN_NAMES)input[`${name}_bytes`]=committed.bytes[name==='canonical_bytes'?'canonical_bytes.bin':`${name}.json`];
  return input;
}
function outputBytes(result){return{
  'assembly-receipt.json':Buffer.from(JSON.stringify(result.receipt)),'basis.json':Buffer.from(JSON.stringify(result.basis)),
  'preview.json':Buffer.from(JSON.stringify(result.preview)),'reading.json':Buffer.from(JSON.stringify(result.reading)),
  'registration.json':Buffer.from(JSON.stringify(result.registration)),'search-binding.json':Buffer.from(JSON.stringify(result.search_binding)),
  'search.json':Buffer.from(JSON.stringify(result.search))};}
function finalSaveReceipt(result,files,inputManifestId){
  const body={schema:SAVE_SCHEMA,input_manifest_id:inputManifestId,assembly_receipt_id:result.receipt.receipt_id,
    reading_revision:result.reading.revision,preview_id:result.preview.preview_id,registration_id:result.registration.registration_id,
    search_index_id:result.search.index_id,search_binding_id:result.search_binding.binding_id,
    files:Object.fromEntries(Object.entries(files).map(([name,bytes])=>[name,sha(bytes)])),immutable:true,
    latest_changed:false,defaults_changed:false,provider_calls:0,registration_performed:false};
  return{...body,save_id:contentId('inphi-reviewed-connected-reading-final-save',body)};
}
function verifyFinalOutputBytes(bytes,expectedFiles=null,expectedReceipt=null){
  const receipt=parseJson(bytes['save-receipt.json'],'COMMITTED_OUTPUT_INVALID'),{save_id,...body}=receipt||{};
  if(!exact(receipt,['schema','input_manifest_id','assembly_receipt_id','reading_revision','preview_id','registration_id',
    'search_index_id','search_binding_id','files','immutable','latest_changed','defaults_changed','provider_calls',
    'registration_performed','save_id'])||receipt.schema!==SAVE_SCHEMA
    ||save_id!==contentId('inphi-reviewed-connected-reading-final-save',body)||!exact(receipt.files,OUTPUT_FILES)
    ||Object.entries(receipt.files).some(([name,hash])=>!HASH.test(hash)||sha(bytes[name])!==hash)
    ||receipt.immutable!==true||receipt.latest_changed!==false||receipt.defaults_changed!==false
    ||receipt.provider_calls!==0||receipt.registration_performed!==false
    ||(expectedReceipt&&!equal(receipt,expectedReceipt))
    ||(expectedFiles&&OUTPUT_FILES.some(name=>!bytes[name].equals(expectedFiles[name]))))fail('COMMITTED_OUTPUT_INVALID');
  return receipt;
}
function readCommittedFinalOutput(directory,expectedFiles=null,expectedReceipt=null){
  return readCommittedImmutableDirectory({directory,names:OUTPUT_FILES,receipt_name:'save-receipt.json',fail,
    verify:bytes=>({bytes,receipt:verifyFinalOutputBytes(bytes,expectedFiles,expectedReceipt)})});
}
async function assembleAndSaveFixedInphiReviewedConnectedReading(){
  if(arguments.length)fail('ARGUMENTS_INVALID');
  const root=fs.realpathSync(path.resolve(__dirname,'../..')),committed=readCommittedFinalInput(root),
    result=await assembleInphiReviewedConnectedReading(finalInput(root,committed)),files=outputBytes(result),
    receipt=finalSaveReceipt(result,files,committed.manifest.manifest_id),directory=path.join(root,OUTPUT_DIRECTORY);
  if(fs.existsSync(directory)){readCommittedFinalOutput(directory,files,receipt);return{directory,save_receipt:receipt,reused:true};}
  publishImmutableDirectory({directory,files,receipt_name:'save-receipt.json',receipt_bytes:Buffer.from(JSON.stringify(receipt)),fail});
  readCommittedFinalOutput(directory,files,receipt);
  return{directory,save_receipt:receipt,reused:false};
}
async function reconstructFixedInphiReviewedConnectedReadingForConcision(){
  if(arguments.length)fail('ARGUMENTS_INVALID');
  const root=fs.realpathSync(path.resolve(__dirname,'../..')),committed=readCommittedFinalInput(root),
    staged=await prepareAppliedReading(finalInput(root,committed),realApis);
  return{basis:staged.current.basis,reading:staged.current.reading,source_units:staged.source_units,
    canonical_bytes:staged.canonical_bytes,correction_input:staged.correctionInput,
    input_manifest_id:committed.manifest.manifest_id,provider_calls:0,writes:0};
}
function readRegular(root,file){
  const absolute=path.join(root,file),stat=fs.lstatSync(absolute);
  if(!stat.isFile()||stat.isSymbolicLink()||fs.realpathSync(absolute)!==absolute)fail('CONCISION_INPUT_INVALID');
  return fs.readFileSync(absolute);
}
function loadFixedSourceOutline(root,sourceUnits){
  const prefix=path.join(OUTLINE_DIRECTORY,'source-outline'),names=['inputs.json','frozen.json',
    'source-outline.request.json','source-outline.reservation.json','source-outline.transport.json','source-outline.final.txt',
    'source-outline.parsed.json','source-outline.result.json'],bytes=Object.fromEntries(names.map(name=>[name,readRegular(root,path.join(OUTLINE_DIRECTORY,name))]));
  const json=name=>parseJson(bytes[name],'CONCISION_OUTLINE_INVALID'),inputs=json('inputs.json'),frozen=json('frozen.json'),request=json('source-outline.request.json'),
    reservation=json('source-outline.reservation.json'),transport=json('source-outline.transport.json'),parsed=json('source-outline.parsed.json'),result=json('source-outline.result.json'),
    native=bytes['source-outline.final.txt'].toString('utf8'),expected=sourceUnits.map(({index,text})=>({index,text}));
  if(names.some(name=>sha(bytes[name])!==OUTLINE_PACKAGE_SHA256[name])
    ||frozen?.schema!=='saved-pilot-source-outline/1'||frozen.maximum_calls!==1||frozen.retries!==0||frozen.acceptance!==false||frozen.publication!==false
    ||frozen.request_sha256!==sha(bytes['source-outline.request.json'])||frozen.input_sha256!==sha(bytes['inputs.json'])
    ||reservation.request_sha256!==frozen.request_sha256||reservation.source_inputs_sha256!==frozen.input_sha256
    ||reservation.fact_acceptance!==false||transport.exitCode!==0||!equal(request.source_units,expected)
    ||!equal(inputs.source_units.map(({index,source_unit_id,text})=>({index,source_unit_id,text})),
      sourceUnits.map(({index,source_unit_id,text})=>({index,source_unit_id,text}))))fail('CONCISION_OUTLINE_INVALID');
  if(!Array.isArray(frozen.files)||!frozen.files.length||frozen.files.some(entry=>{try{
    if(!entry||typeof entry.file!=='string'||!HASH.test(entry.sha256))return true;
    const stat=fs.lstatSync(entry.file);return !stat.isFile()||stat.isSymbolicLink()||fs.realpathSync(entry.file)!==entry.file||sha(fs.readFileSync(entry.file))!==entry.sha256;
  }catch{return true;}}))fail('CONCISION_OUTLINE_INVALID');
  let replay;try{replay=parseCodexJsonLines(transport.stdout,{nativeFinalState:'PRESENT',nativeFinalRequired:true,nativeFinalResponse:native});}
  catch{fail('CONCISION_OUTLINE_INVALID');}
  if(!equal(replay,parsed)||!equal(result.output,parsed.output)||!equal(result.usage,parsed.usage))fail('CONCISION_OUTLINE_INVALID');
  try{validateSourceEventSkeleton(parsed.output,sourceUnits.length);}catch{fail('CONCISION_OUTLINE_INVALID');}
  return {source_outline:{output:parsed.output,request_sha256:sha(bytes['source-outline.request.json']),native_final_sha256:sha(bytes['source-outline.final.txt']),
    parsed_sha256:sha(bytes['source-outline.parsed.json']),result_sha256:sha(bytes['source-outline.result.json'])},
    hashes:Object.fromEntries(names.map(name=>[path.join(OUTLINE_DIRECTORY,name),sha(bytes[name])]))};
}
function concisionFiles(result){return Object.fromEntries(Object.entries({
  'request.json':result.request,'model-input.json':result.model_input,'model-request.json':result.encoded.model_request,
  'model-reference-binding.json':result.encoded.reference_binding,'generation.prompt.txt':result.prompt,'basis.json':result.basis,
  'reading.json':result.reading,'current-detail-witness.json':result.current_detail_witness,'concision-plan.json':result.plan,
  'sealed-hidden-keep.json':result.sealed_hidden_keep
}).map(([name,value])=>[name,Buffer.from(typeof value==='string'?value:JSON.stringify(value))]));}
async function prepareAndSaveFixedInphiAccountConcision(){
  if(arguments.length)fail('ARGUMENTS_INVALID');
  const root=fs.realpathSync(path.resolve(__dirname,'../..')),committed=readCommittedFinalInput(root),
    staged=await prepareAppliedReading(finalInput(root,committed),realApis),{current,source_units,canonical_bytes}=staged,
    outline=loadFixedSourceOutline(root,source_units),basisWithBytes={...current.basis,canonical_bytes},
    {draft_correction_input,...savedBasis}=current.basis;
  if(draft_correction_input!==staged.correctionInput)fail('CONCISION_CONTEXT_INVALID');
  const core={...basisWithBytes};delete core.canonical_bytes;
  const currentDetailWitness={reading_revision:current.reading.revision,basis_sha256:sha(Buffer.from(JSON.stringify(core))),
    events:current.basis.layout.events.map(event=>({event_id:event.event_id,
      claims:clone(current.basis.event_account.events.find(row=>row.event_id===event.event_id).claims),placements:clone(event.claims)}))};
  const common={reading:current.reading,basis:basisWithBytes,source_units,source_outline:outline.source_outline,output_mode:'EDIT_ONLY',current_detail_witness:currentDetailWitness},
    clarity=accountSummary.buildCombinedReadingAccountSummaryRequest({...common,instruction_version:'ACCOUNT_CLARITY_V1'}),
    readingHiddenIds=current.reading.draft.events.filter(event=>event.timeline_visibility==='DETAIL_ONLY').map(event=>event.id),
    readingHiddenSet=new Set(readingHiddenIds),hiddenIds=clarity.events.map(event=>event.event_id).filter(id=>readingHiddenSet.has(id)),
    eventIds=clarity.events.map(event=>event.event_id).filter(id=>!readingHiddenSet.has(id)),
    plan=createMeasuredConcisionPlan({request:clarity,partitions:[eventIds],excluded_keep_event_ids:hiddenIds}),
    request=accountSummary.buildCombinedReadingAccountSummaryRequest({...common,instruction_version:'ACCOUNT_CONCISION_V1',concision_plan:plan}),
    scope=accountSummary.createCombinedReadingAccountSummaryScope(request,eventIds),sealedHiddenKeep=createSealedHiddenConcisionKeep({request,reading:current.reading,event_ids:hiddenIds}),
    packed=packCombinedAccountSummaryRequest(request,scope),
    hidden=current.reading.draft.events.filter(event=>event.timeline_visibility==='DETAIL_ONLY'),visible=current.reading.draft.events.filter(event=>event.timeline_visibility!=='DETAIL_ONLY'),
    metrics={events:current.reading.draft.events.length,visible_events:visible.length,hidden_events:hidden.length,
      visible_card_words:visible.reduce((sum,event)=>sum+cardWords(event.card),0),hidden_card_words:hidden.reduce((sum,event)=>sum+cardWords(event.card),0),
      total_card_words:current.reading.draft.events.reduce((sum,event)=>sum+cardWords(event.card),0),detail_words:current.reading.draft.events.reduce((sum,event)=>
        sum+SECTIONS.flatMap(section=>event.detail[section]).reduce((total,row)=>total+cardWords(row.text),0),0),target_card_words:2400};
  if(readingHiddenSet.size!==readingHiddenIds.length||hiddenIds.length!==readingHiddenSet.size
    ||!equal(metrics,{events:106,visible_events:91,hidden_events:15,visible_card_words:3373,hidden_card_words:465,total_card_words:3838,detail_words:6240,target_card_words:2400})
    ||plan.current_card_words!==3373||plan.target_card_words!==2400||plan.required_reduction!==973||plan.scopes.length!==1
    ||!equal(plan.scopes[0].event_ids,eventIds)||!equal(plan.excluded_keep_event_ids,hiddenIds))fail('CONCISION_MEASUREMENT_INVALID');
  if(!packed.within_byte_limit||!packed.within_native_character_limit)return {state:'WHOLE_ACCOUNT_PACKET_EXCEEDS_LIMIT',sizes:packed.sizes,
    scoped_alternative:{kind:'MEASURED_COMPLETE_PARTITION_REQUIRED',event_count:106,maximum_total_calls:null,provider_calls:0},provider_calls:0};
  const result={...packed,basis:savedBasis,reading:current.reading,current_detail_witness:currentDetailWitness,plan,sealed_hidden_keep:sealedHiddenKeep},files=concisionFiles(result),
    frozenBody={schema:'inphi-final-account-concision-preparation/1',state:'PREPARED_NOT_AUTHORISED',request_id:request.request_id,plan_id:plan.plan_id,
      input_manifest_id:committed.manifest.manifest_id,files:Object.fromEntries(Object.entries(files).map(([name,value])=>[name,sha(value)])),
      outline_hashes:outline.hashes,sizes:packed.sizes,measurements:metrics,required_visible_card_reduction:973,maximum_calls:1,retries:0,
      provider_calls:0,writes:Object.keys(files).length+1,fact_acceptance:false,human_review:'NOT_REVIEWED',publication:false,immutable:true},
    frozen={...frozenBody,preparation_id:contentId('inphi-final-account-concision-preparation',frozenBody)},directory=path.join(root,CONCISION_DIRECTORY),frozenBytes=Buffer.from(JSON.stringify(frozen));
  if(fs.existsSync(directory)){readCommittedImmutableDirectory({directory,names:Object.keys(files),receipt_name:'frozen.json',fail,verify:bytes=>{
    if(!equal(parseJson(bytes['frozen.json'],'CONCISION_OUTPUT_INVALID'),frozen)||Object.keys(files).some(name=>!bytes[name].equals(files[name])))fail('CONCISION_OUTPUT_INVALID');}});
    return{directory,preparation_id:frozen.preparation_id,reused:true,sizes:packed.sizes,provider_calls:0};}
  publishImmutableDirectory({directory,files,receipt_name:'frozen.json',receipt_bytes:frozenBytes,fail});
  return{directory,preparation_id:frozen.preparation_id,reused:false,sizes:packed.sizes,provider_calls:0};
}
module.exports={SCHEMA,assembleInphiReviewedConnectedReading,assembleAndSaveFixedInphiReviewedConnectedReading,
  reconstructFixedInphiReviewedConnectedReadingForConcision,prepareAndSaveFixedInphiAccountConcision};
if(require.main===module){if(process.argv.length!==2)fail('ARGUMENTS_INVALID');
  assembleAndSaveFixedInphiReviewedConnectedReading().then(value=>process.stdout.write(JSON.stringify(value)+'\n'))
    .catch(error=>{process.stderr.write(error.stack+'\n');process.exitCode=1;});}
