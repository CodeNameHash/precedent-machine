'use strict';

const fs=require('node:fs');
const path=require('node:path');
const assert=require('node:assert/strict');
const {createHash}=require('node:crypto');
const {loadLocalSourceBundle}=require('../../lib/storylines/local-source-bundle');
const {createStructuralRangeProjector}=require('../../lib/storylines/background-section-source');
const {getProcessProfileDefinition}=require('../../lib/storylines/process-profile-runtime');
const {STRUCTURAL_GROUP_EXTRACTION_OUTPUT_CONTRACT_DIGEST}=require('../../lib/storylines/process-structural-group-extraction');
const {windowManifest}=require('./prepare-metsera-extraction-diagnostic.cjs');

const ROOT=path.resolve(__dirname,'../..');
const SOURCE='.extract-runs/ordinary-service-development/execution-registry/intake/be73a737d144d20f8db57d071dd9e161a94ad98caea3070847787dd59acd8521/source';
const PILOT='.extract-runs/output-method-pilot-20260913/inputs.json';
const FROZEN='.extract-runs/extraction-diagnostic-20260913-explicit-evidence/inputs.json';
const OUTPUT='.extract-runs/extraction-broader-batch-20260913';
const SOURCE_BUNDLE_SHA256='4a859bcfc8b0a3c84b5360d0cb62662e5debe3c7af3aadb5d56c486785eb9686';
const PROFILE_SHA256='4d243ebd1bc4c70bc03f0df572c924cb3729c4859e2f1ed25abe2248b4852407';
const INSTRUCTIONS_SHA256='7c0293a11f53e20123889f77965d8e6601e464f690c567ef30214ab3b4cb19c0';
const WINDOWS=[
  {id:'source-indices-2-5',indices:[2,3,4,5],range:[140709,142428],group_indices:[2,3,4,5],
    structural_group_ids:[
      'structural-group:8ad961b1cac6e0e0eb1600499122e6b0303788db12748a05a38b9f6e39a1ed25',
      'structural-group:069a09d3a07690ecf24c8b75b3615356a69aa77d9932110e839aabb2494ac749',
      'structural-group:f9e600c2f3b9484c9bb502e11194cffa073cd3e1e0762123591a892907ab53bf',
      'structural-group:153e698eb4836e16ee7fae7985fff1279cb54fdba9fa4bcca7c3033087397abe']},
  {id:'source-indices-65-68',indices:[65,66,67,68],range:[173686,176602],group_indices:[61,62,63,64],
    structural_group_ids:[
      'structural-group:39a418c11f6ad9221a0c1a83f0bf5dae2fe6ae595d65b6734ff5a0225e7dbdbf',
      'structural-group:c492076c55adc3ff51174c1ce29e158c37c92c2ee0c805aa787b9cf6e8b756d2',
      'structural-group:426164f6984d2b1753ef7b7bba4b6f8c4bd57d4798fd0f54fc3ee71e4a5f6414',
      'structural-group:b081fbe60c9eda0677b335934abd9cec45130b5f52749a2a7cda043d47b08381']},
  {id:'source-indices-83-94',indices:[83,84,85,86,87,88,89,90,91,92,93,94],range:[186330,196514],
    group_indices:[79,80,81,82,83,84,85,86,87,88,89,90],structural_group_ids:[
      'structural-group:8678f25c11c1e888b65fdff262c10ac041a3c91a1cbc0229607718fb650d41b5',
      'structural-group:8ed925c53cd0505d0d0a16edf0a44d2bdbd64e748eb5164eb58e2ed433bc7602',
      'structural-group:2147b0eccedfd92095d152cd56c09a8d5b12d29c9e2509db6fe99b4854e4b934',
      'structural-group:c5408812a4499e7913ee310db82250c4aa265da5f1de6ebec746adab23b73b34',
      'structural-group:d3b4c70f9353f643c3127352f409c3681d2618dd5a07593776c738683f75614b',
      'structural-group:e0916a85e2e991a94b9e5f386f1a169a40e99bde9490b168e27ff53e18e44ba3',
      'structural-group:9e5f744965b7a043512a8e0520506f323fbda138793d83e26e71e8fd37f77498',
      'structural-group:ba4c263a4d92977e74e6a9960030e63bb260a3c7e8bf2b2270e586228f3556a6',
      'structural-group:527d74861856681e8c7f112cb95f16e40f8e4601d4e726cf85662cb6cd14f219',
      'structural-group:ed2e99c2e1c10c279685de47ea897489f86025dacdff5bafd929639aae9d1ef5',
      'structural-group:33bd5c5bc98c6aeafa500e3efe2e99bc575234cb7549b860272fbf6f62194ed6',
      'structural-group:6f14eb98ace4d76534a9e7d18ceaef2a916d156cbc0a498312ce4a8a71f48e05']}
];

const hash=value=>createHash('sha256').update(typeof value==='string'?value:JSON.stringify(value)).digest('hex');
const read=filename=>JSON.parse(fs.readFileSync(filename,'utf8'));

function prepareBroaderBatch({root=ROOT}={}) {
  const pilot=read(path.join(root,PILOT));
  const frozen=read(path.join(root,FROZEN));
  assert.equal(hash(pilot.source_units),SOURCE_BUNDLE_SHA256,'BROADER_BATCH_SOURCE_BUNDLE_CHANGED');
  assert.equal(frozen.source_bundle_sha256,SOURCE_BUNDLE_SHA256,'BROADER_BATCH_FROZEN_SOURCE_CHANGED');
  assert.equal(frozen.extraction_profile.version,'2.1.0','BROADER_BATCH_PROFILE_VERSION_CHANGED');
  assert.equal(hash(frozen.extraction_profile),PROFILE_SHA256,'BROADER_BATCH_PROFILE_CHANGED');
  getProcessProfileDefinition(frozen.extraction_profile);
  assert.equal(frozen.output_contract_digest,STRUCTURAL_GROUP_EXTRACTION_OUTPUT_CONTRACT_DIGEST,
    'BROADER_BATCH_OUTPUT_CONTRACT_CHANGED');
  assert.equal(hash(frozen.output_contract),STRUCTURAL_GROUP_EXTRACTION_OUTPUT_CONTRACT_DIGEST,
    'BROADER_BATCH_OUTPUT_CONTRACT_CONTENT_CHANGED');
  assert.equal(hash(frozen.instructions),INSTRUCTIONS_SHA256,'BROADER_BATCH_INSTRUCTIONS_CHANGED');
  assert.equal(frozen.serialization_revision,'explicit-evidence-v2','BROADER_BATCH_SERIALIZATION_CHANGED');

  const loaded=loadLocalSourceBundle({directory:path.join(root,SOURCE)});
  const projection=createStructuralRangeProjector({document:loaded.document,
    canonicalBytes:loaded.readCanonicalBytes(),rawBytes:loaded.readRawBytes()})
    .projectExactRangeWithStructuralGroups({startByte:139265,endByte:196515});
  assert.equal(projection.sourceUnits.length,95,'BROADER_BATCH_SOURCE_COUNT_CHANGED');
  projection.sourceUnits.forEach((unit,index)=>{
    const saved=pilot.source_units[index];
    assert(saved,'BROADER_BATCH_SAVED_SOURCE_MISSING');
    assert.equal(unit.source_unit_id,saved.original_source_unit_id,'BROADER_BATCH_SOURCE_ID_CHANGED');
    for(const key of ['text','text_sha256','start_byte','end_byte'])
      assert.equal(unit[key],saved[key],`BROADER_BATCH_SOURCE_${key.toUpperCase()}_CHANGED`);
  });

  const windows=WINDOWS.map(expected=>{
    const selected=windowManifest(projection,expected.indices);
    const groups=selected.section_manifest.structural_groups;
    assert.deepEqual([selected.source_units[0].start_byte,selected.source_units.at(-1).end_byte],expected.range,
      'BROADER_BATCH_WINDOW_RANGE_CHANGED');
    assert.deepEqual(groups.map(group=>projection.structuralGroups.findIndex(row=>
      row.structural_group_id===group.structural_group_id)),expected.group_indices,'BROADER_BATCH_GROUP_ORDER_CHANGED');
    assert.deepEqual(groups.map(group=>group.structural_group_id),expected.structural_group_ids,
      'BROADER_BATCH_GROUP_ID_CHANGED');
    return {id:expected.id,indices:[...expected.indices],...selected};
  });

  return {schema:'metsera-broader-batch-inputs/1',execution_authority:'NOT_GRANTED',accuracy_claim:'NONE',
    runtime_ready:false,source_bundle_sha256:SOURCE_BUNDLE_SHA256,
    extraction_profile:frozen.extraction_profile,output_contract:frozen.output_contract,
    output_contract_digest:frozen.output_contract_digest,instructions:frozen.instructions,windows,
    planned_calls:{batch_extraction:3,total_ceiling:3},serialization_revision:frozen.serialization_revision};
}

function savePreparedInputs(inputs,{root=ROOT}={}) {
  const directory=path.join(root,OUTPUT);
  fs.mkdirSync(directory,{recursive:true,mode:0o700});
  const target=path.join(directory,'inputs.json');
  const fd=fs.openSync(target,'wx',0o600);
  try {
    fs.writeFileSync(fd,`${JSON.stringify(inputs,null,2)}\n`);
    fs.fsyncSync(fd);
  } finally { fs.closeSync(fd); }
  return target;
}

if(require.main===module) {
  const args=process.argv.slice(2);
  assert(args.length===0||(args.length===1&&args[0]==='--save'),'BROADER_BATCH_ARGUMENT_INVALID');
  const inputs=prepareBroaderBatch();
  const saved=args[0]==='--save'?savePreparedInputs(inputs):null;
  console.log(JSON.stringify({schema:inputs.schema,windows:inputs.windows.map(window=>({id:window.id,
    source_units:window.source_units.length,structural_groups:window.section_manifest.structural_groups.length})),
  planned_calls:inputs.planned_calls,provider_calls:0,saved}));
}

module.exports={prepareBroaderBatch,savePreparedInputs,WINDOWS,SOURCE_BUNDLE_SHA256,PROFILE_SHA256,
  INSTRUCTIONS_SHA256};
