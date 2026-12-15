'use strict';

const fs=require('node:fs');
const path=require('node:path');
const {createHash}=require('node:crypto');
const {prepareCombinedBatch}=require('./metsera-combined-extraction.cjs');
const {windowManifest}=require('./prepare-metsera-extraction-diagnostic.cjs');
const {loadLocalSourceBundle}=require('../../lib/storylines/local-source-bundle');
const {createStructuralRangeProjector}=require('../../lib/storylines/background-section-source');
const {INSTRUCTION}=require('./lawyer-reading-output-contract.cjs');
const {saveExclusive}=require('./run-metsera-output-pilot.cjs');
const {readCombinedExtractionResult}=require('./verify-combined-extraction-result.cjs');
const ROOT=path.resolve(__dirname,'../..');
const SOURCE='.extract-runs/ordinary-service-development/execution-registry/intake/be73a737d144d20f8db57d071dd9e161a94ad98caea3070847787dd59acd8521/source';
const range=(a,b)=>Array.from({length:b-a+1},(_,i)=>a+i);
const DEFINITIONS=[
  [0,7,[]],[8,13,[1,6,7]],[14,21,[7,...range(9,13)]],
  [22,29,range(14,21)],[30,37,[...range(14,19),22,...range(25,29)]],
  [38,44,range(35,37)],[45,51,range(42,44)],[52,58,range(45,51)],
  [59,64,[36,...range(45,49),51,55,58]],
  [69,74,[58,...range(61,68)]],
  [75,82,[...range(45,49),58,61,62,...range(66,69),73,74]]
];
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');

function prepareFullBackground({root=ROOT}={}) {
  const base=prepareCombinedBatch({root});
  const loaded=loadLocalSourceBundle({directory:path.join(root,SOURCE)});
  const projection=createStructuralRangeProjector({document:loaded.document,
    canonicalBytes:loaded.readCanonicalBytes(),rawBytes:loaded.readRawBytes()})
    .projectExactRangeWithStructuralGroups({startByte:139265,endByte:196515});
  const windows=DEFINITIONS.map(([first,last,context])=>{
    const owned_indices=range(first,last),indices=[...new Set([...context,...owned_indices])].sort((a,b)=>a-b);
    return {id:`source-${first}-${last}`,indices,owned_indices,...windowManifest(projection,indices)};
  });
  const reused=base.windows.map(window=>{
    const filename=path.join(root,'.extract-runs/extraction-combined-20260913',window.id+'.result.json');
    const checked=readCombinedExtractionResult({directory:path.dirname(filename),windowId:window.id});
    return {...window,reuse:{relative_path:path.relative(root,filename),sha256:checked.sha256}};
  });
  const all=[...windows,...reused].sort((a,b)=>a.owned_indices[0]-b.owned_indices[0]);
  if(JSON.stringify(all.flatMap(row=>row.owned_indices))!==JSON.stringify(range(0,94))) {
    throw Error('FULL_BACKGROUND_OWNERSHIP_INVALID');
  }
  return {...base,schema:'metsera-full-background-inputs/1',windows:all,
    source_units:projection.sourceUnits.map((unit,index)=>({...unit,index})),
    planned_calls:{new_detailed_extraction:windows.length,reused_detailed_extraction:reused.length,
      independent_source_reading:1},
    comparison_basis:'One source-only whole-Background reading against consecutive related-passage extraction. Reused focused outputs remain unchanged; later repair is separately recorded.'};
}

function sourceReadingRequest(inputs) {
  if(inputs.schema!=='metsera-full-background-inputs/1'||inputs.source_units.length!==95) {
    throw Error('FULL_BACKGROUND_INPUT_INVALID');
  }
  const instructions=INSTRUCTION
    .replace('The source controls; the previous draft and audit observations may be wrong.',
      'The source is the only factual input. No earlier generated draft or extracted facts are supplied.')
    .replace(' Reuse previous IDs for unchanged actual events where possible.','')
    .replace(' In particular, show the cumulative 11-to-17 August Party 2 changes, including economics first changed on 15 August.','')
    .replace('For the final choice, give a compact explanation of the closing-delay/funding risks without copying every risk or adviser valuation into the summary.',
      'For the final choice, preserve the decisive reasons stated in the source without copying every detail into the summary.');
  return {purpose:'independent-whole-background-reading',instructions,
    source_bundle_sha256:inputs.source_bundle_sha256,source_units:inputs.source_units,
    fact_acceptance:false};
}

if(require.main===module) {
  const inputs=prepareFullBackground();
  if(process.argv[2]==='--save') {
    const directory=path.join(ROOT,'.extract-runs/extraction-full-background-20260913');
    fs.mkdirSync(directory,{recursive:true,mode:0o700});
    saveExclusive(path.join(directory,'inputs.json'),inputs);
    saveExclusive(path.join(directory,'source-reading.request.json'),sourceReadingRequest(inputs));
  } else if(process.argv.length>2)throw Error('FULL_BACKGROUND_ARGUMENT_INVALID');
  console.log(JSON.stringify({windows:inputs.windows.map(({id,owned_indices,reuse})=>({id,owned_indices,reused:!!reuse})),
    planned_calls:inputs.planned_calls,provider_calls:0}));
}
module.exports={prepareFullBackground,sourceReadingRequest};
