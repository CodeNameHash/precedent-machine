'use strict';

const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {createHash}=require('node:crypto');
const root=path.resolve(__dirname,'../..');
const {openOrdinarySourceStructuralDocument}=require('../../lib/storylines/ordinary-source-structural-profile');
const {buildBackgroundSection}=require('../../lib/storylines/background-section-source');
const {createLocalSourceBundle,saveLocalSourceBundle}=require('../../lib/storylines/local-source-bundle');
const {createSavedStorylineReadScopeReader}=require('../../lib/server/storyline-read-scope');
const {prepareGroundedNarrativeInput}=require('../../lib/storylines/grounded-narrative-input');
const releaseId='storyline-release:2a7148abfa7df30bddf0b3ce77e4084859fb386b03755749307667f5398900aa';
const output=path.join(root,'.extract-runs/metsera-original-reviewed-narrative-recovery-20261018');
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');

async function main(){
  assert.equal(fs.existsSync(output),false,'Recovery output must be a new directory');
  const parentPath=path.join(root,'.extract-runs/phase1c-preview-parent-v9.json');
  const bytesPath=path.join(root,'.extract-runs/metsera-phase1c-process/local-source-bundle.json');
  const originalBytes=fs.readFileSync(parentPath),retainedBytes=fs.readFileSync(bytesPath);
  const entry=JSON.parse(originalBytes),snapshot=entry.state.analysis_snapshot,document=snapshot.documents[0];
  assert.equal(snapshot.documents.length,1);assert.equal(snapshot.source_units.length,2);
  assert.equal(snapshot.admission_set_id,'0381a64245cc2487453a15df5dbb3be10f18347dec80217481cf2b694bf4896f');
  const packageDocument=JSON.parse(retainedBytes).package_document;
  const rawBytes=Buffer.from(packageDocument.exact_response_bytes_base64,'base64');
  const canonicalBytes=Buffer.from(packageDocument.canonical_utf8_base64,'base64');
  assert.equal(sha(rawBytes),document.raw_sha256);assert.equal(sha(canonicalBytes),document.canonical_sha256);
  packageDocument.document_id=document.document_id;
  packageDocument.response_metadata.retrieved_at=document.retrieved_at;
  packageDocument.response_metadata.headers=document.retrieval_headers;
  packageDocument.canonical_to_raw_source_map_base64=document.source_map.compressed_base64;
  packageDocument.source_map_compressed_sha256=document.source_map.compressed_sha256;
  const opened=openOrdinarySourceStructuralDocument(packageDocument);
  assert.deepEqual(opened.document,document);
  const section=buildBackgroundSection({document:opened.document,rawBytes,canonicalBytes});
  for(const unit of snapshot.source_units){
    const regenerated=section.source_units.find(row=>row.source_unit_id===unit.source_unit_id);
    assert(regenerated);assert.deepEqual(Object.fromEntries(Object.keys(unit).map(key=>[key,regenerated[key]])),unit);
  }
  const bundle=createLocalSourceBundle({transactionId:snapshot.transaction_id,admissionSetId:snapshot.admission_set_id,
    packageDocument,sourceUnits:section.source_units,orderedSection:section.ordered_section,sourceGaps:[]});
  saveLocalSourceBundle({directory:output,bundle});
  const reader=createSavedStorylineReadScopeReader({directory:output,
    reviewStore:{readByStorylineReleaseId:async id=>id===releaseId?structuredClone(entry):null}});
  const projection=await reader.read({storyline_release_id:releaseId});
  assert.equal(projection.facts.length,3);assert.equal(projection.proposals.length,0);
  const input=await prepareGroundedNarrativeInput({reader,storyline_release_id:releaseId});
  assert.equal(input.facts.length,3);
  assert(input.evidence.every(row=>snapshot.admission_scope.governed_source_unit_ids.includes(row.source_unit_id)));
  assert.equal(sha(fs.readFileSync(parentPath)),sha(originalBytes));
  assert.equal(sha(fs.readFileSync(bytesPath)),sha(retainedBytes));
  const receipt={source_bundle_id:bundle.bundle_id,admission_set_id:bundle.admission_set_id,
    storyline_release_id:releaseId,narrative_input_id:input.narrative_input_id,
    accepted_fact_count:input.facts.length,evidence_count:input.evidence.length,
    governed_passage_count:snapshot.admission_scope.governed_source_unit_ids.length,
    rebuilt_source_passage_count:section.source_units.length,
    original_document_exact:true,original_governed_passages_exact:true,acceptance_changed:false,
    source_parent_sha256:sha(originalBytes),retained_byte_package_sha256:sha(retainedBytes),provider_calls:0};
  fs.writeFileSync(path.join(output,'narrative-input.json'),JSON.stringify(input)+'\n',{flag:'wx',mode:0o600});
  fs.writeFileSync(path.join(output,'recovery-verification.json'),JSON.stringify(receipt)+'\n',{flag:'wx',mode:0o600});
  process.stdout.write(JSON.stringify(receipt,null,2)+'\n');
}
main().catch(error=>{process.stderr.write(error.stack+'\n');process.exitCode=1;});
