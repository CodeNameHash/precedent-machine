'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {createLocalSourceBundle,saveLocalSourceBundle,loadLocalSourceBundle}=require('../../lib/storylines/local-source-bundle');
const {buildOrderedStructuralRangeCollection}=require('../../lib/storylines/ordered-structural-range-source');
const {resolveOrdinarySourceStructuralProfileVersion}=require('../../lib/storylines/ordinary-source-structural-profile');
const {prepareExistingDeal}=require('./prepare-existing-deal-extraction.cjs');

function prepareSupplement({admission,baseDirectory,baseline}){
  const base=loadLocalSourceBundle({directory:baseDirectory});
  assert.equal(admission.transactionId,base.bundle.transaction_id,'SUPPLEMENT_TRANSACTION_MISMATCH');
  const packageDocument=admission.packageDocument;
  assert.equal(packageDocument.sec_identity.source_role,'PROXY_SUPPLEMENT','SUPPLEMENT_ROLE_REQUIRED');
  const selectionProfile=resolveOrdinarySourceStructuralProfileVersion(packageDocument,'1.0.0');
  assert.equal(selectionProfile.profile_id,'mirati-background-supplement-ranges','BMS_SUPPLEMENT_PROFILE_REQUIRED');
  const collection=buildOrderedStructuralRangeCollection({document:admission.document,
    canonicalBytes:Buffer.from(packageDocument.canonical_utf8_base64,'base64'),
    rawBytes:Buffer.from(packageDocument.exact_response_bytes_base64,'base64'),selectionProfile,
    collectionVersion:'storylines-ordered-structural-range-collection/2.0.0'});
  assert(collection.ordered_section.ranges.every(row=>row.scope_role==='SUPPLEMENT_UPDATE'));
  const bundle=createLocalSourceBundle({transactionId:admission.transactionId,admissionSetId:admission.admissionSetId,
    packageDocument,sourceUnits:collection.source_units,orderedSection:collection.ordered_section,sourceGaps:[]});
  return {bundle,baseline,base_binding:{source_bundle_id:base.bundle.bundle_id,document_id:base.document.document_id,
    transaction_id:base.bundle.transaction_id,admission_set_id:base.bundle.admission_set_id,
    source_units:base.bundle.source_units.map(({source_unit_id,start_byte,end_byte,text_sha256})=>({source_unit_id,start_byte,end_byte,text_sha256}))}};
}

function saveSupplement(prepared,directory){
  const root=path.resolve('.extract-runs'),destination=path.resolve(directory);
  assert(destination.startsWith(root+path.sep)&&!fs.existsSync(destination),'NEW_SUPPLEMENT_DIRECTORY_REQUIRED');
  for(let parent=path.dirname(destination);parent!==root;parent=path.dirname(parent))
    assert(!fs.existsSync(parent)||!fs.lstatSync(parent).isSymbolicLink(),'SUPPLEMENT_SYMLINK_REFUSED');
  saveLocalSourceBundle({directory:destination,bundle:prepared.bundle});
  const sourceLayout={source_bundle_id:prepared.bundle.bundle_id,keep_together:[],window_group_size:8};
  const {input,requests}=prepareExistingDeal({sourceDirectory:destination,sourceLayout,baseline:prepared.baseline});
  const receipt={schema:'bms-supplement-preparation/1',source_bundle_id:prepared.bundle.bundle_id,
    primary_document_id:prepared.bundle.package_document.document_id,scope:'SUPPLEMENT_UPDATE',
    prior_base:prepared.base_binding,source_unit_count:input.source_units.length,
    windows:input.windows.map((row,index)=>({id:row.id,request_bytes:Buffer.byteLength(JSON.stringify(requests[index]))})),
    provider_calls:0,base_reextracted:false,source_bytes_changed:false,fact_acceptance:false};
  for(const [file,value]of Object.entries({'source-layout.json':sourceLayout,'preparation.json':receipt}))
    fs.writeFileSync(path.join(destination,file),JSON.stringify(value,null,2)+'\n',{flag:'wx',mode:0o600});
  return receipt;
}
module.exports={prepareSupplement,saveSupplement};
if(require.main===module){
  const read=file=>JSON.parse(fs.readFileSync(file));
  const config=read(process.argv[2]);
  console.log(JSON.stringify(saveSupplement(prepareSupplement({admission:read(config.admission_file),
    baseDirectory:path.resolve(config.base_directory),baseline:read(config.baseline_file)}),config.output_directory)));
}
