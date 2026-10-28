'use strict';

const fs=require('node:fs');
const path=require('node:path');
const {createHash}=require('node:crypto');
const {contentId}=require('../../lib/storylines/phase0-analysis');
const {importCombinedSemanticReview}=require('../../lib/server/combined-semantic-review');
const {createCombinedSearchIndex,searchCombinedAccount}=require('../../lib/server/combined-search');

const ROOT=path.resolve(__dirname,'../..');
const PRODUCT=path.join(ROOT,'.extract-runs/combined-product-metsera-20260913');
const SCHEMA='metsera-combined-search-preparation/1';
const GENERIC_SCHEMA='combined-search-preparation/1';
const preparationKind=schema=>schema===GENERIC_SCHEMA?'combined-search-preparation':'metsera-combined-search-preparation';
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
const fail=code=>{throw Error(`METSERA_COMBINED_SEARCH_${code}`);};
const encode=value=>JSON.stringify(value);

function buildPreparation(input) {
  const semantic_review=importCombinedSemanticReview(input);
  const index=createCombinedSearchIndex({...input,semantic_review,
    background_source:{snapshot:input.snapshot,canonical_bytes:input.canonical_bytes}});
  const body={schema:SCHEMA,basis:{source_account_id:index.source_account_id,
    fact_account_id:index.fact_account_id,event_account_id:index.event_account_id,
    analysis_snapshot_id:input.fact_account.source_binding.analysis_snapshot_id,
    canonical_sha256:hash(input.canonical_bytes),hold_artifact_sha256:hash(input.artifact_bytes)},
    semantic_review_id:semantic_review.review_id,index_id:index.index_id,
    files:{'semantic-review.json':hash(encode(semantic_review)),'search-index.json':hash(encode(index))},
    raw_background_search:{state:'AVAILABLE',passage_count:index.background_passages.length,selected_fact_evidence_available:true,
      limitation:'Separate literal Background passage matches do not establish coded facts, party roles, dates, event ownership or claim support. Typed filters do not apply to uncoded passages.'},
    provider_calls:0,human_review_state:'NOT_REVIEWED',fact_acceptance:false};
  return {preparation:{...body,preparation_id:contentId('metsera-combined-search-preparation',body)},semantic_review,index};
}

function filesFor(prepared) {
  const {preparation,semantic_review,index}=prepared||{};
  const {preparation_id,...body}=preparation||{};
  if(![SCHEMA,GENERIC_SCHEMA].includes(body.schema)||preparation_id!==contentId(preparationKind(body.schema),body)
    ||preparation.semantic_review_id!==(semantic_review?.review_id??null)||preparation.index_id!==index?.index_id
    ||preparation.files?.['semantic-review.json']!==hash(encode(semantic_review))
    ||preparation.files?.['search-index.json']!==hash(encode(index)))fail('PREPARATION_INVALID');
  for(const key of ['source_account_id','fact_account_id'])if(preparation.basis[key]!==index[key]
    ||semantic_review&&preparation.basis[key]!==semantic_review[key])fail('BASIS_INVALID');
  if(preparation.basis.event_account_id!==index.event_account_id||index.semantic_review_id!==(semantic_review?.review_id??null))fail('BASIS_INVALID');
  if(!semantic_review&&(body.schema!==GENERIC_SCHEMA||index.source_semantics!=='NOT_CHECKED'
    ||preparation.reference_limitations_id!==index.reference_limitations_id))fail('BASIS_INVALID');
  searchCombinedAccount({index,expected_index_id:preparation.index_id,
    query:{text:null,concept_id:null,party:null,date_from:null,date_to:null,limit:1,cursor:null}});
  return {'semantic-review.json':encode(semantic_review),'search-index.json':encode(index),'preparation.json':encode(preparation)};
}

function savePreparation(prepared,directory) {
  if(typeof directory!=='string'||!path.isAbsolute(directory))fail('DIRECTORY_INVALID');
  const files=filesFor(prepared),version=prepared.preparation.preparation_id.split(':')[1];
  if(!/^[a-f0-9]{64}$/.test(version))fail('VERSION_INVALID');
  fs.mkdirSync(directory,{recursive:true,mode:0o700});
  const destination=path.join(directory,version);
  if(fs.existsSync(destination)) {
    if(fs.lstatSync(destination).isSymbolicLink()||!fs.lstatSync(destination).isDirectory())fail('SAVED_VERSION_INVALID');
    for(const [name,bytes] of Object.entries(files)) {
      const file=path.join(destination,name);
      if(!fs.existsSync(file)||!fs.lstatSync(file).isFile()||fs.lstatSync(file).isSymbolicLink()
        ||fs.readFileSync(file,'utf8')!==bytes)fail('SAVED_VERSION_CONFLICT');
    }
    return {directory:destination,created:false,preparation_id:prepared.preparation.preparation_id};
  }
  fs.mkdirSync(destination,{mode:0o700});
  for(const [name,bytes] of Object.entries(files)) {
    const fd=fs.openSync(path.join(destination,name),'wx',0o600);
    try{fs.writeFileSync(fd,bytes);fs.fsyncSync(fd);}finally{fs.closeSync(fd);}
  }
  for(const folder of [destination,directory]) {
    const fd=fs.openSync(folder,'r');try{fs.fsyncSync(fd);}finally{fs.closeSync(fd);}
  }
  return {directory:destination,created:true,preparation_id:prepared.preparation.preparation_id};
}

function loadSavedPreparation({directory,preparation_id}) {
  if(typeof directory!=='string'||!path.isAbsolute(directory)
    ||!/^(?:metsera-)?combined-search-preparation:[a-f0-9]{64}$/.test(preparation_id||''))fail('VERSION_INVALID');
  const destination=path.join(directory,preparation_id.split(':')[1]);
  if(!fs.existsSync(destination)||fs.lstatSync(destination).isSymbolicLink()||!fs.lstatSync(destination).isDirectory())fail('SAVED_VERSION_INVALID');
  const read=name=>{
    const file=path.join(destination,name);
    if(!fs.existsSync(file)||fs.lstatSync(file).isSymbolicLink()||!fs.lstatSync(file).isFile())fail('SAVED_VERSION_INVALID');
    return JSON.parse(fs.readFileSync(file,'utf8'));
  };
  const prepared={preparation:read('preparation.json'),semantic_review:read('semantic-review.json'),index:read('search-index.json')};
  if(prepared.preparation.preparation_id!==preparation_id)fail('SAVED_VERSION_INVALID');
  const files=filesFor(prepared);
  for(const [name,bytes] of Object.entries(files))if(fs.readFileSync(path.join(destination,name),'utf8')!==bytes)fail('SAVED_VERSION_CONFLICT');
  return prepared;
}

function queryReport(index) {
  const cases=[['board-insufficient',{text:'insufficient',concept_id:'governance.decision'}],
    ['board-conditional',{text:'unless',concept_id:'governance.decision'}],
    ['party2-exclusivity',{text:'exclusivity',party:'Party 2'}],
    ['false-deal-jump',{concept_id:'process.deal_jump'}],
    ['bofa-fee',{text:'10000000',party:'BofA Securities'}]];
  return cases.map(([name,changes])=>{
    const query={text:null,concept_id:null,party:null,date_from:null,date_to:null,limit:50,cursor:null,...changes};
    const result=searchCombinedAccount({index,expected_index_id:index.index_id,query});
    return {name,query,coverage:result.coverage,next_cursor:result.next_cursor,
      hits:result.results.map(row=>({kind:row.kind,event_id:row.owner_event?.event_id||null,
        matched_record_refs:row.matched_record_refs,withheld_group_refs:row.withheld_group_refs,
        source_unit_ids:[...new Set([...(row.owner_event?.members||[]),...(row.unowned_records||[])]
          .filter(record=>row.matched_record_refs.some(ref=>ref.record_id===record.record_ref.record_id))
          .flatMap(record=>record.source.map(source=>source.source_unit_id)))]}))};
  });
}

async function prepareMetseraCombinedSearch({save=false}={}) {
  const {prepareMetseraReadingPreview}=require('./prepare-metsera-reading-preview.cjs');
  const {createFilePhase1AStore}=require('../../lib/storylines/phase1a-store');
  const {loadLocalSourceBundle}=require('../../lib/storylines/local-source-bundle');
  const current=await prepareMetseraReadingPreview();
  const snapshot=createFilePhase1AStore({directory:path.join(PRODUCT,'analysis'),readOnly:true})
    .getSnapshot(current.fact_account.source_binding.analysis_snapshot_id);
  const artifact_bytes=fs.readFileSync(path.join(ROOT,'.extract-runs/extraction-full-background-20260913/source-semantic-holds.json'));
  const artifact=JSON.parse(artifact_bytes),needed=new Set(artifact.holds.map(row=>row.record.window_id));
  const recorded_results=artifact.result_files.filter(row=>needed.has(row.window_id)).map(row=>{
    const filename=path.resolve(ROOT,row.file);
    if(!filename.startsWith(path.join(ROOT,'.extract-runs')+path.sep))fail('RESULT_PATH_INVALID');
    return {window_id:row.window_id,bytes:fs.readFileSync(filename)};
  });
  const prepared=buildPreparation({...current,snapshot,canonical_bytes:loadLocalSourceBundle({directory:PRODUCT}).readCanonicalBytes(),
    artifact_bytes,expected_artifact_sha256:hash(artifact_bytes),recorded_results});
  return {...prepared,queries:queryReport(prepared.index),
    saved:save?savePreparation(prepared,path.join(PRODUCT,'combined-search-versions')):null};
}

if(require.main===module) {
  const args=process.argv.slice(2);
  if(args.some(arg=>arg!=='--save')||args.length>1)fail('ARGUMENT_INVALID');
  prepareMetseraCombinedSearch({save:args.includes('--save')}).then(result=>console.log(JSON.stringify({
    preparation:result.preparation,saved:result.saved,queries:result.queries},null,2)))
    .catch(error=>{console.error(error.stack);process.exitCode=1;});
}
module.exports={buildPreparation,filesFor,savePreparation,loadSavedPreparation,queryReport,prepareMetseraCombinedSearch};
