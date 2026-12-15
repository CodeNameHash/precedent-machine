'use strict';

const fs=require('node:fs');
const path=require('node:path');
const crypto=require('node:crypto');
const {isDeepStrictEqual}=require('node:util');
const {contentId}=require('../../lib/storylines/phase0-analysis');
const preflightApi=require('./inphi-final-assembly-preflight.cjs');
const {createCombinedGeneratedReading}=require('../../lib/server/combined-generated-reading-adapter');
const {SCHEMA:WORKLIST_SCHEMA,createInphiConnectedViewWorklist}=require('./prepare-inphi-connected-view-worklist.cjs');

const MANIFEST_SCHEMA=preflightApi.MANIFEST_SCHEMA;
const HASH=/^[a-f0-9]{64}$/;
const EXPECTED=Object.freeze({facts:337,events:106,owned:325,unassigned:12,held:4,batches:12});
const sha=bytes=>crypto.createHash('sha256').update(bytes).digest('hex');
const fail=code=>{throw Error(`INPHI_RAW_FULL_READING_${code}`);};
const plain=value=>value&&typeof value==='object'&&!Array.isArray(value)&&Object.getPrototypeOf(value)===Object.prototype;

function localPath(root,value,{directory=false,missing=false}={}){
  if(typeof value!=='string'||!value||value.includes('\\'))fail('PATH_INVALID');
  const base=path.resolve(root),target=path.resolve(base,value),local=path.resolve(base,'.extract-runs');
  if(target!==local&&!target.startsWith(local+path.sep))fail('PATH_OUTSIDE_EXTRACT_RUNS');
  if(!missing){
    if(!fs.existsSync(target))fail('PATH_MISSING');
    const stat=fs.lstatSync(target);
    if(stat.isSymbolicLink()||(directory?!stat.isDirectory():!stat.isFile())||fs.realpathSync(target)!==target)fail('PATH_NOT_REGULAR');
  } else {
    const parent=path.dirname(target);
    if(fs.existsSync(target)||!fs.existsSync(parent)||!fs.lstatSync(parent).isDirectory()
      ||fs.lstatSync(parent).isSymbolicLink()||fs.realpathSync(parent)!==parent)fail('OUTPUT_PATH_INVALID');
  }
  return target;
}
function repositoryFile(root,value){
  if(typeof value!=='string'||!value||value.includes('\\'))fail('PATH_INVALID');
  const base=path.resolve(root),file=path.resolve(base,value);
  if(file!==base&&!file.startsWith(base+path.sep))fail('PATH_OUTSIDE_ROOT');
  if(!fs.existsSync(file))fail('PATH_MISSING');
  const stat=fs.lstatSync(file);
  if(!stat.isFile()||stat.isSymbolicLink()||fs.realpathSync(file)!==file)fail('PATH_NOT_REGULAR');
  return file;
}
function readPinned(root,pin){
  if(!plain(pin)||typeof pin.file!=='string'||!HASH.test(pin.sha256||''))fail('PIN_INVALID');
  const file=repositoryFile(root,pin.file),bytes=fs.readFileSync(file);
  if(sha(bytes)!==pin.sha256)fail('PIN_CHANGED');
  return {file,bytes,value:JSON.parse(bytes)};
}
function readManifest(root,manifestFile){
  const file=localPath(root,manifestFile),bytes=fs.readFileSync(file),manifest=JSON.parse(bytes);
  if(manifest.schema!==MANIFEST_SCHEMA||!plain(manifest.connected_view_inventory))fail('MANIFEST_INVALID');
  preflightApi.validateManifest(manifest,{requireCorrection:true});
  return {file,bytes,sha256:sha(bytes),manifest};
}
function manifestInputTrees(root,manifestPin){
  const trees=new Set([path.dirname(manifestPin.file)]),addDirectory=value=>trees.add(localPath(root,value,{directory:true}));
  const extractionRoot=path.resolve(root,'.extract-runs');
  const addPin=pin=>{if(plain(pin)&&typeof pin.file==='string'){
    const file=repositoryFile(root,pin.file);if(file.startsWith(extractionRoot+path.sep))trees.add(path.dirname(file));
  }};
  addPin(manifestPin.manifest.preparation);addPin(manifestPin.manifest.receipt);addPin(manifestPin.manifest.connected_view_inventory);
  addPin(manifestPin.manifest.meeting_kind_review);
  for(const row of manifestPin.manifest.batches)addDirectory(row.directory);
  const correction=manifestPin.manifest.correction;
  addPin(correction.receipt);for(const row of correction.preparations||[])addPin(row);for(const row of correction.selections||[])addPin(row);
  addDirectory(correction.source_directory);
  return [...trees].sort((a,b)=>a.length-b.length).filter((directory,index,rows)=>
    !rows.slice(0,index).some(parent=>directory===parent||directory.startsWith(parent+path.sep)));
}
function manifestPinnedFiles(root,manifest){
  const pins=[manifest.preparation,manifest.receipt,manifest.connected_view_inventory,manifest.meeting_kind_review,manifest.correction?.receipt,
    ...(manifest.correction?.preparations||[]),...(manifest.correction?.selections||[])];
  for(const row of manifest.batches||[])for(const [name,hash]of Object.entries(row.files||{}))pins.push({file:path.join(row.directory,name),sha256:hash});
  return Object.fromEntries(pins.map(pin=>{const file=repositoryFile(root,pin.file),bytes=fs.readFileSync(file);
    if(!HASH.test(pin.sha256||'')||sha(bytes)!==pin.sha256)fail('PIN_CHANGED');return[path.relative(root,file),pin.sha256];}));
}
function captureInputInventories(root,manifestPin){
  return {manifest_sha256:sha(fs.readFileSync(manifestPin.file)),files:manifestPinnedFiles(root,manifestPin.manifest),
    trees:Object.fromEntries(manifestInputTrees(root,manifestPin)
    .map(directory=>[path.relative(root,directory),preflightApi.inventory(directory)]))};
}
function refuseOverlappingOutput(outputDirectory,inputTrees){
  if(inputTrees.some(directory=>outputDirectory===directory||outputDirectory.startsWith(directory+path.sep)
    ||directory.startsWith(outputDirectory+path.sep)))fail('OUTPUT_OVERLAPS_MANIFEST_INPUT');
}
function generationPairs(root,manifest,preparation){
  if(!Array.isArray(preparation?.batches?.requests)||preparation.batches.requests.length!==EXPECTED.batches)fail('PREPARATION_REQUESTS_INVALID');
  return manifest.batches.map((descriptor,index)=>{
    const pin={file:path.join(descriptor.directory,'generation.result.json'),sha256:descriptor.files?.['generation.result.json']};
    const result=readPinned(root,pin).value,request=preparation.batches.requests[index];
    if(descriptor.index!==String(index).padStart(3,'0')||result?.output?.request_id!==request.request_id)fail('GENERATION_RESULT_BINDING_INVALID');
    return {request,output:result.output};
  });
}
function verifyPreparation(preparation,generations){
  const facts=preparation?.fact_account?.records,events=preparation?.event_account?.events;
  const coverage=preparation?.coverage,grouping=preparation?.grouping_preparation;
  if(!Array.isArray(facts)||facts.length!==EXPECTED.facts||!Array.isArray(events)||events.length!==EXPECTED.events
    ||coverage?.available_records!==EXPECTED.facts||coverage.owned_records!==EXPECTED.owned
    ||coverage.reviewed_unassigned_records!==EXPECTED.unassigned||coverage.structural_held_records!==EXPECTED.held
    ||coverage.grouping_containers!==EXPECTED.events||!Array.isArray(grouping?.unassigned_record_ids)
    ||!Array.isArray(preparation.fact_account.held_records)||preparation.fact_account.held_records.length!==EXPECTED.held
    ||!Array.isArray(preparation.event_account.held_fact_refs)||preparation.event_account.held_fact_refs.length!==EXPECTED.held
    ||grouping.unassigned_record_ids.length!==EXPECTED.unassigned)fail('PRESERVATION_COUNTS_CHANGED');
  const factIds=new Set(facts.map(row=>row.record_ref?.record_id));
  const ownedIds=new Set(events.flatMap(event=>event.members||[]).map(row=>row.record_ref?.record_id));
  const unassigned=new Set(grouping.unassigned_record_ids);
  if(factIds.size!==EXPECTED.facts||ownedIds.size!==EXPECTED.owned||unassigned.size!==EXPECTED.unassigned
    ||[...ownedIds].some(id=>!factIds.has(id)||unassigned.has(id))||[...unassigned].some(id=>!factIds.has(id)))fail('RECORD_COVERAGE_CHANGED');
  const requested=generations.flatMap(row=>row.request.event_ids),eventIds=events.map(row=>row.event_id);
  if(requested.length!==EXPECTED.events||new Set(requested).size!==EXPECTED.events
    ||!isDeepStrictEqual([...requested].sort(),[...eventIds].sort()))fail('EVENT_COVERAGE_CHANGED');
}
function verifyRawResult({preparation,reading,basis}){
  const eventIds=preparation.event_account.events.map(row=>row.event_id),resultIds=reading?.event_account?.events?.map(row=>row.event_id);
  if(!Array.isArray(resultIds)||resultIds.length!==EXPECTED.events||!isDeepStrictEqual([...resultIds].sort(),[...eventIds].sort())
    ||basis.fact_account!==preparation.fact_account||basis.source_account!==preparation.source_account
    ||basis.event_account!==reading.event_account||basis.layout!==reading.layout||basis.source_index!==reading.source_index
    ||!isDeepStrictEqual(reading.event_account.held_fact_refs,preparation.event_account.held_fact_refs))fail('ASSEMBLY_RESULT_CHANGED');
  const views=basis.layout?.views;
  if(!views||['process','documents','advisers'].some(view=>!Array.isArray(views[view])||views[view].length))fail('CONNECTED_VIEWS_NOT_RAW');
  const layouts=basis.layout?.events;
  if(!Array.isArray(layouts)||layouts.length!==resultIds.length||new Set(resultIds).size!==resultIds.length
    ||new Set(layouts.map(row=>row?.event_id)).size!==layouts.length
    ||!isDeepStrictEqual([...layouts.map(row=>row.event_id)].sort(),[...resultIds].sort()))fail('LAYOUT_COVERAGE_CHANGED');
  const layoutByEvent=new Map(layouts.map(row=>[row.event_id,row]));
  for(const event of reading.event_account.events){
    const layout=layoutByEvent.get(event.event_id),claims=Array.isArray(event.claims)?event.claims:null;
    const layoutClaims=Array.isArray(layout?.claims)?layout.claims:null,displayable=event.presentation?.displayable_claim_ids;
    if(!claims||!layoutClaims||!Array.isArray(displayable))fail('LAYOUT_COVERAGE_CHANGED');
    const claimIds=claims.map(row=>row.claim_id),layoutIds=layoutClaims.map(row=>row.claim_id);
    const placed=new Set([layout.title_claim_id,...layoutIds].filter(Boolean)),displayableSet=new Set(displayable);
    if(new Set(claimIds).size!==claimIds.length||new Set(layoutIds).size!==layoutIds.length
      ||displayableSet.size!==displayable.length||[...placed].some(id=>!claimIds.includes(id))
      ||[...displayableSet].some(id=>!claimIds.includes(id))||placed.size!==displayableSet.size
      ||[...placed].some(id=>!displayableSet.has(id)))fail('LAYOUT_COVERAGE_CHANGED');
  }
}
function verifyWorklist(worklist,{basis,reading,inventory,input_event_account_id}){
  const groups=[worklist?.process,worklist?.documents,worklist?.advisers];
  const validGroups=groups.every(group=>group&&Array.isArray(group.candidates)&&Array.isArray(group.unsupported));
  const unsupportedCount=validGroups?groups.reduce((sum,group)=>sum+group.unsupported.length,0):-1;
  const reviewRows=validGroups?groups.flatMap(group=>[...group.candidates,...group.unsupported]):[];
  const layouts=new Map((basis.layout?.events||[]).map(row=>[row.event_id,row])),actualClaimIds=new Set();
  for(const event of basis.event_account?.events||[]){
    if(event.presentation?.membership?.state==='HELD')continue;
    const layout=layouts.get(event.event_id);
    for(const claimId of [layout?.title_claim_id,...(layout?.claims||[]).map(row=>row.claim_id)].filter(Boolean))actualClaimIds.add(claimId);
  }
  const {worklist_id,...body}=worklist||{};
  if(worklist?.schema!==WORKLIST_SCHEMA||worklist.fact_account_id!==basis.fact_account.account_id
    ||worklist.event_account_id!==basis.event_account.event_account_id||worklist.reading_revision!==reading.revision
    ||worklist.inventory_fact_account_id!==inventory?.input?.fact_account_id
    ||worklist.inventory_event_account_id!==inventory?.input?.event_account_id
    ||inventory?.input?.fact_account_id!==basis.fact_account.account_id
    ||inventory?.input?.event_account_id!==input_event_account_id
    ||worklist_id!==contentId('inphi-connected-view-worklist',body)
    ||worklist.review_required!==true||worklist.application_performed!==false||worklist.assembly_performed!==false
    ||worklist.registration_performed!==false||worklist.provider_calls!==0||worklist.fact_acceptance!==false||!validGroups
    ||worklist.actual_generated_claim_count!==actualClaimIds.size
    ||worklist.unsupported_count!==unsupportedCount
    ||reviewRows.some(row=>row?.state!=='REVIEW_REQUIRED'))fail('CONNECTED_VIEW_WORKLIST_UNSUPPORTED');
}
function stageImmutable(directory,files,{writeFile=fs.writeFileSync}={}){
  const stage=fs.mkdtempSync(path.join(path.dirname(directory),`.${path.basename(directory)}.tmp-`));
  fs.chmodSync(stage,0o700);
  const pins={};
  try{
    for(const [name,value]of Object.entries(files)){
      const bytes=Buffer.from(JSON.stringify(value)),file=path.join(stage,name);
      writeFile(file,bytes,{flag:'wx',mode:0o600});pins[name]=sha(bytes);
    }
    for(const [name,hash]of Object.entries(pins))if(sha(fs.readFileSync(path.join(stage,name)))!==hash)fail('OUTPUT_WRITE_CHANGED');
    return {stage,pins};
  }catch(error){
    fs.rmSync(stage,{recursive:true,force:true});throw error;
  }
}

async function loadRawInphiCorrectionContext(input={}){
  if(!plain(input)||Object.keys(input).some(key=>!['root','basis'].includes(key)))fail('TEST_DEPENDENCIES_FORBIDDEN');
  let {root=path.resolve(__dirname,'../..'),basis}=input;
  root=fs.realpathSync(path.resolve(root));
  const binding=basis?.draft_correction_context_binding;
  if(!plain(binding)||binding.schema!=='inphi-raw-correction-context-binding/1'
    ||typeof binding.manifest_file!=='string'||!HASH.test(binding.manifest_sha256||'')
    ||!Array.isArray(binding.selection_ids)||binding.selection_ids.length!==6)fail('CORRECTION_CONTEXT_BINDING_INVALID');
  const manifestPin=readManifest(root,binding.manifest_file);
  if(manifestPin.sha256!==binding.manifest_sha256)fail('CORRECTION_CONTEXT_MANIFEST_CHANGED');
  const correction=await preflightApi.reconstructSixCorrectionColdLoad({root,manifest:manifestPin.manifest});
  if(!isDeepStrictEqual(correction.selection_ids,binding.selection_ids)
    ||correction.fact_account_id!==basis.fact_account?.account_id
    ||correction.source_account_id!==basis.fact_account?.source_account_id
    ||correction.snapshot?.analysis_snapshot_id!==binding.analysis_snapshot_id)fail('CORRECTION_CONTEXT_RELOAD_CHANGED');
  return {basis:{...basis,draft_correction_input:correction.context},context:correction.context,snapshot:correction.snapshot,
    manifest_sha256:manifestPin.sha256,selection_ids:[...correction.selection_ids],provider_calls:0,writes:0};
}

async function assembleRawInphiReading(input={}){
  if(!plain(input)||Object.keys(input).some(key=>!['root','manifest_file','output_directory'].includes(key)))fail('TEST_DEPENDENCIES_FORBIDDEN');
  let {root=path.resolve(__dirname,'../..'),manifest_file,output_directory}=input;
  if(!manifest_file||!output_directory)fail('EXPLICIT_PATHS_REQUIRED');
  root=fs.realpathSync(path.resolve(root));
  const manifestPin=readManifest(root,manifest_file),outputDirectory=localPath(root,output_directory,{directory:true,missing:true});
  const inputTrees=manifestInputTrees(root,manifestPin);refuseOverlappingOutput(outputDirectory,inputTrees);
  const inputBefore=captureInputInventories(root,manifestPin);
  const checked=await preflightApi.preflightFinalInphiAssembly({root,manifest:manifestPin.manifest});
  if(!checked?.ready||checked.generations?.completed?.length!==EXPECTED.batches
    ||checked.generations.missing_batches?.length||checked.correction?.selection_ids?.length!==6
    ||!checked.meeting_kind_review?.review
    ||checked.provider_calls!==0||checked.writes!==0)fail('PREFLIGHT_NOT_READY');
  const preparation=checked.generations.preparation,generations=generationPairs(root,manifestPin.manifest,preparation);
  if(!isDeepStrictEqual(checked.correction.application?.fact_account,preparation.fact_account)
    ||!isDeepStrictEqual(checked.correction.application?.source_account,preparation.source_account)
    ||!isDeepStrictEqual(checked.correction.selection_ids,preparation.future_assembly?.selected_correction_ids)
    ||checked.correction.snapshot?.analysis_snapshot_id!==preparation.future_assembly?.source_origin_snapshot_id)
    fail('CORRECTION_CONTEXT_BINDING_CHANGED');
  verifyPreparation(preparation,generations);
  const reading=createCombinedGeneratedReading({source_account:preparation.source_account,fact_account:preparation.fact_account,
    event_account:preparation.event_account,generations,meeting_anchors:preparation.future_assembly?.meeting_anchors
      ||preparation.grouping_preparation.meeting_anchors,reference_limitations:preparation.reference_limitations,
    source_origin_snapshot:checked.correction.snapshot,draft_correction_input:checked.correction.context,
    meeting_kind_review:checked.meeting_kind_review.review});
  const basis={source_account:preparation.source_account,fact_account:preparation.fact_account,event_account:reading.event_account,
    source_index:reading.source_index,layout:reading.layout,reference_limitations:preparation.reference_limitations,
    source_origin_snapshot:checked.correction.snapshot,draft_correction_input:checked.correction.context,
    meeting_kind_review:checked.meeting_kind_review.review,
    reviewed_unassigned_record_ids:[...preparation.grouping_preparation.unassigned_record_ids],
    generation_manifest_sha256:manifestPin.sha256};
  verifyRawResult({preparation,reading,basis});
  const inventory=readPinned(root,manifestPin.manifest.connected_view_inventory).value;
  const worklist=createInphiConnectedViewWorklist({assembled:{basis,reading},inventory});verifyWorklist(worklist,
    {basis,reading,inventory,input_event_account_id:preparation.event_account.event_account_id});
  if(sha(fs.readFileSync(manifestPin.file))!==manifestPin.sha256
    ||!isDeepStrictEqual(readPinned(root,manifestPin.manifest.connected_view_inventory).value,inventory)
    ||!isDeepStrictEqual(generationPairs(root,manifestPin.manifest,preparation),generations))fail('PIN_CHANGED_DURING_ASSEMBLY');
  if(!isDeepStrictEqual(captureInputInventories(root,manifestPin),inputBefore))fail('MANIFEST_INPUTS_CHANGED_DURING_ASSEMBLY');
  const savedBasis={...basis,draft_correction_context_binding:{schema:'inphi-raw-correction-context-binding/1',
    manifest_file:path.relative(root,manifestPin.file),manifest_sha256:manifestPin.sha256,
    selection_ids:[...checked.correction.selection_ids],analysis_snapshot_id:checked.correction.snapshot.analysis_snapshot_id}};
  delete savedBasis.draft_correction_input;
  let staged=null,files;
  try{
    staged=stageImmutable(outputDirectory,{'reading.json':reading,'basis.json':savedBasis,'connected-view-worklist.json':worklist});
    if(!isDeepStrictEqual(captureInputInventories(root,manifestPin),inputBefore))fail('MANIFEST_INPUTS_CHANGED_DURING_OUTPUT');
    if(fs.existsSync(outputDirectory))fail('OUTPUT_PATH_INVALID');
    fs.renameSync(staged.stage,outputDirectory);files=staged.pins;staged=null;
  }finally{
    if(staged?.stage&&fs.existsSync(staged.stage))fs.rmSync(staged.stage,{recursive:true,force:true});
  }
  return {schema:'inphi-raw-full-reading-assembly/1',output_directory:path.relative(root,outputDirectory),files,
    reading_revision:reading.revision,fact_account_id:preparation.fact_account.account_id,
    event_account_id:reading.event_account.event_account_id,counts:{...EXPECTED},worklist_id:worklist.worklist_id,
    provider_calls:0,fact_acceptance:false,connected_views_applied:false,display_preferences_applied:false,
    search_prepared:false,registration_performed:false};
}

module.exports={EXPECTED,assembleRawInphiReading,loadRawInphiCorrectionContext,verifyPreparation,verifyRawResult,verifyWorklist,
  generationPairs,manifestInputTrees,captureInputInventories,repositoryFile};
if(require.main===module){
  const [manifest_file,output_directory,...rest]=process.argv.slice(2);
  if(rest.length)throw Error('Use MANIFEST_FILE NEW_OUTPUT_DIRECTORY');
  assembleRawInphiReading({manifest_file,output_directory}).then(value=>process.stdout.write(`${JSON.stringify(value)}\n`))
    .catch(error=>{process.stderr.write(`${error.stack}\n`);process.exitCode=1;});
}
