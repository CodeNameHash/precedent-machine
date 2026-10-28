'use strict';
const fs=require('node:fs');
const path=require('node:path');
const {createHash}=require('node:crypto');
const {isDeepStrictEqual:equal}=require('node:util');
const {contentId}=require('../../lib/storylines/phase0-analysis');
const raw=require('./assemble-inphi-raw-full-reading.cjs');
const reseal=require('./inphi-raw-worklist-reseal.cjs');
const reviewApi=require('./prepare-inphi-connected-view-source-reviews.cjs');
const {loadLocalSourceBundle}=require('../../lib/storylines/local-source-bundle');
const {publishImmutableDirectory,readCommittedImmutableDirectory}=require('./immutable-committed-directory.cjs');
const SCHEMA='local-inphi-connected-view-reviewed-decision-save/1';
const RAW_DIRECTORY='.extract-runs/inphi-raw-full-reading-20261027-v2';
const MANIFEST_FILE='.extract-runs/inphi-final-reading-input-manifest-20261027-v1/manifest.json';
const OUTPUT_DIRECTORY='.extract-runs/inphi-connected-view-source-review-20261027-v1';
const sha=value=>createHash('sha256').update(value).digest('hex'),json=value=>Buffer.from(JSON.stringify(value));
const fail=code=>{throw Error(`INPHI_CONNECTED_VIEW_REVIEWED_DECISION_${code}`);};
const assessment=rationale=>({state:'SUPPORTED_PROPOSED',method:'AGENT_SOURCE_COMPARISON',rationale,
  human_review:'NOT_REVIEWED',provider_call:null});
const unresolved=(worklist,view,candidate,rationale,evidence)=>({item_id:reviewApi.itemId(worklist.worklist_id,view,candidate),
  state:'UNRESOLVED',rationale,reviewed_evidence_span_ids:[...evidence]});
function repositoryFile(root,value,{extract=false}={}){
  if(typeof value!=='string'||!value||path.isAbsolute(value)||value.includes('\\'))fail('PATH_INVALID');
  const target=path.resolve(root,value),boundary=extract?path.resolve(root,'.extract-runs'):root;
  if(target===boundary||!target.startsWith(boundary+path.sep)||!fs.existsSync(target)||fs.lstatSync(target).isSymbolicLink()
    ||!fs.lstatSync(target).isFile()||fs.realpathSync(target)!==target)fail('PATH_INVALID');
  return target;
}

function prepareInphiConnectedViewReviewedDecision({basis,reading,worklist,inventory,source_units,canonical_bytes}={}){
  const processSeen=new Set(),process=worklist.process.candidates.map(candidate=>{const key=candidate.event_id+'|'+candidate.party;
    if(processSeen.has(key))return unresolved(worklist,'process',candidate,
      'This is a redundant activity for the same event and party. The first exact activity is retained.',
      [...candidate.identity.evidence_span_ids,...candidate.activity.evidence_span_ids]);
    processSeen.add(key);return {item_id:reviewApi.itemId(worklist.worklist_id,'process',candidate),state:'SUPPORTED',
      link:{event_id:candidate.event_id,membership_id:candidate.membership_id,party:candidate.party,capacity:'PRINCIPAL',
        identity:candidate.identity,activity:candidate.activity,source_assessment:assessment(
          'The cited source identifies Marvell in the exact activity record and the bid-proposal identity identifies Marvell as bidder.')}};});
  const events=new Map(basis.event_account.events.map(event=>[event.event_id,event]));
  const documents=worklist.documents.candidates.map(candidate=>{const event=events.get(candidate.owner_event_id),
    supported=new Set(candidate.identity_claim_ids),claim_reviews=[],unresolved_claims=[];
    for(const claim_id of candidate.owner_claim_ids){const claim=event.claims.find(row=>row.claim_id===claim_id);
      if(!supported.has(claim_id)){unresolved_claims.push({claim_id,rationale:
        'This event claim does not reference the selected document identity and is not added to this document history.',
        reviewed_evidence_span_ids:candidate.evidence_span_ids});continue;}
      const references=new Map(claim.references.map(ref=>[ref.record_ref.record_id,ref]));
      if(!references.has(candidate.title_record_ref.record_id))references.set(candidate.title_record_ref.record_id,
        {record_ref:candidate.title_record_ref,evidence_span_ids:candidate.evidence_span_ids});
      claim_reviews.push({claim_id,references:[...references.values()],state:'SUPPORTED_PROPOSED',
        rationale:'The cited source passage directly supports this document statement and selected document identity.'});}
    return {item_id:reviewApi.itemId(worklist.worklist_id,'documents',candidate),state:'SUPPORTED',history:{
      title_record_ref:candidate.title_record_ref,title_claim_id:candidate.possible_title_claim_ids[0]||null,claim_reviews},unresolved_claims};});
  const facts=new Map(basis.fact_account.records.map(row=>[row.record_ref.record_id,row])),adviserSeen=new Set();
  const advisers=worklist.advisers.candidates.map(candidate=>{const key=candidate.adviser_record_ref.record_id+'|'+candidate.claim_id;
    if(adviserSeen.has(key))return unresolved(worklist,'advisers',candidate,
      'This repeats the same adviser identity and generated claim. The first exact work link is retained.',
      [...candidate.identity_evidence_span_ids,...candidate.work_evidence_span_ids]);
    adviserSeen.add(key);const identity=facts.get(candidate.adviser_record_ref.record_id),references=new Map(candidate.claim.references
      .map(ref=>[ref.record_ref.record_id,ref]));if(!references.has(identity.record_ref.record_id))references.set(identity.record_ref.record_id,
      {record_ref:identity.record_ref,evidence_span_ids:identity.selected_evidence_span_ids});
    return {item_id:reviewApi.itemId(worklist.worklist_id,'advisers',candidate),state:'SUPPORTED',link:{
      adviser_record_ref:candidate.adviser_record_ref,alias_record_refs:candidate.alias_record_refs,owner_event_id:candidate.owner_event_id,
      claim_id:candidate.claim_id,claim:candidate.claim,references:[...references.values()],source_assessment:assessment(
        'The cited engagement passage identifies the adviser and client. The cited work passage supports the generated statement.')}};});
  const source_review={schema:reviewApi.SCHEMA,worklist_id:worklist.worklist_id,fact_account_id:worklist.fact_account_id,
    event_account_id:worklist.event_account_id,reading_revision:worklist.reading_revision,reviewer_kind:'AGENT_SOURCE_REVIEW',
    human_review:'NOT_REVIEWED',provider_calls:0,fact_acceptance:false,decisions:{process,documents,advisers}};
  const selections=reviewApi.prepareInphiConnectedViewSourceReviews({basis,reading,worklist,inventory,source_review,source_units,canonical_bytes});
  return {source_review,selections,verification:{basis,reading,worklist,inventory,source_units,canonical_bytes}};
}
function saveInphiConnectedViewReviewedDecision({directory,prepared}={}){
  if(!path.isAbsolute(directory||'')||fs.existsSync(directory)||!prepared?.source_review||!prepared?.selections
    ||!prepared?.verification)fail('OUTPUT_INVALID');
  let recreated;try{recreated=reviewApi.prepareInphiConnectedViewSourceReviews({...prepared.verification,
    source_review:prepared.source_review});}catch{fail('OUTPUT_INVALID');}
  if(!equal(recreated,prepared.selections))fail('OUTPUT_INVALID');
  const {selection_id,...selectionBody}=prepared.selections;
  if(prepared.source_review.schema!==reviewApi.SCHEMA||prepared.source_review.provider_calls!==0
    ||prepared.source_review.fact_acceptance!==false||prepared.source_review.worklist_id!==prepared.selections.worklist_id
    ||prepared.selections.schema!==reviewApi.OUTPUT_SCHEMA||selection_id!==contentId('inphi-connected-view-reviewed-selections',selectionBody)
    ||prepared.selections.provider_calls!==0||prepared.selections.application_performed!==false
    ||prepared.selections.registration_performed!==false||prepared.selections.fact_acceptance!==false)fail('OUTPUT_INVALID');
  const parent=path.dirname(directory);if(!fs.existsSync(parent)||!fs.lstatSync(parent).isDirectory()||fs.lstatSync(parent).isSymbolicLink()
    ||fs.realpathSync(parent)!==parent)fail('OUTPUT_INVALID');
  const sourceBytes=json(prepared.source_review),selectionBytes=json(prepared.selections),files={'source-review.json':sha(sourceBytes),
    'selections.json':sha(selectionBytes)},body={schema:SCHEMA,worklist_id:prepared.source_review.worklist_id,
    selection_id:prepared.selections.selection_id,files,immutable:true,provider_calls:0,application_performed:false,
    registration_performed:false},receipt={...body,receipt_id:contentId('inphi-connected-view-reviewed-decision-save',body)};
  publishImmutableDirectory({directory,files:{'source-review.json':sourceBytes,'selections.json':selectionBytes},
    receipt_name:'receipt.json',receipt_bytes:json(receipt),fail});
  return readCommittedInphiConnectedViewReviewedDecision({directory}).receipt;
}
function readCommittedInphiConnectedViewReviewedDecision({directory}={}){
  return readCommittedImmutableDirectory({directory,names:['source-review.json','selections.json'],receipt_name:'receipt.json',fail,
    verify:bytes=>{let receipt,source_review,selections;try{receipt=JSON.parse(bytes['receipt.json']);source_review=JSON.parse(bytes['source-review.json']);
      selections=JSON.parse(bytes['selections.json']);}catch{fail('COMMITTED_OUTPUT_INVALID');}
      const {receipt_id,...body}=receipt||{};
      if(receipt?.schema!==SCHEMA||receipt_id!==contentId('inphi-connected-view-reviewed-decision-save',body)
        ||receipt.files?.['source-review.json']!==sha(bytes['source-review.json'])||receipt.files?.['selections.json']!==sha(bytes['selections.json'])
        ||receipt.worklist_id!==source_review.worklist_id||receipt.selection_id!==selections.selection_id)fail('COMMITTED_OUTPUT_INVALID');
      return{receipt,source_review,selections,bytes};}});
}
async function prepareAndSaveInphiConnectedViewReviewedDecision({root}={}){
  if(!path.isAbsolute(root||'')||Object.keys(arguments[0]||{}).some(key=>key!=='root'))fail('INPUT_INVALID');
  root=fs.realpathSync(path.resolve(root));const committed=reseal.readCommittedInphiRawDirectory({repositoryRoot:root,
    expectedOutputDirectory:RAW_DIRECTORY,expectedReceiptSchema:reseal.SCHEMA}),basis=JSON.parse(committed.bytes['basis.json']),
    reading=JSON.parse(committed.bytes['reading.json']),worklist=JSON.parse(committed.bytes['connected-view-worklist.json']);
  const manifestBytes=fs.readFileSync(repositoryFile(root,MANIFEST_FILE,{extract:true})),manifest=JSON.parse(manifestBytes),inventoryBytes=fs.readFileSync(repositoryFile(root,
    manifest.connected_view_inventory?.file)),inventory=JSON.parse(inventoryBytes),loaded=await raw.loadRawInphiCorrectionContext({root,basis});
  if(!equal(loaded?.snapshot,basis.source_origin_snapshot)||loaded?.provider_calls!==0||loaded?.writes!==0)
    fail('CORRECTION_CONTEXT_INVALID');
  reseal.verifyInphiRawLineageReceipt({receipt:committed.receipt,basisBytes:committed.bytes['basis.json'],readingBytes:committed.bytes['reading.json'],
    worklistBytes:committed.bytes['connected-view-worklist.json'],basis,reading,worklist,inventoryBytes,repositoryRoot:root,
    correctionManifest:manifest,correctionManifestBytes:manifestBytes,expectedOutputDirectory:RAW_DIRECTORY});
  const bundle=loadLocalSourceBundle({directory:path.resolve(root,manifest.correction.source_directory)}),source_units=loaded.snapshot.source_units
    .map((unit,index)=>({...unit,index})),prepared=prepareInphiConnectedViewReviewedDecision({basis:loaded.basis,reading,worklist,inventory,
      source_units,canonical_bytes:bundle.readCanonicalBytes()});
  return saveInphiConnectedViewReviewedDecision({directory:path.resolve(root,OUTPUT_DIRECTORY),prepared});
}
module.exports={SCHEMA,prepareInphiConnectedViewReviewedDecision,saveInphiConnectedViewReviewedDecision,
  readCommittedInphiConnectedViewReviewedDecision,prepareAndSaveInphiConnectedViewReviewedDecision};
if(require.main===module){if(process.argv.length!==2)fail('ARGUMENTS_INVALID');
  prepareAndSaveInphiConnectedViewReviewedDecision({root:path.resolve(__dirname,'../..')})
    .then(value=>process.stdout.write(JSON.stringify(value)+'\n')).catch(error=>{process.stderr.write(error.stack+'\n');process.exitCode=1;});}
