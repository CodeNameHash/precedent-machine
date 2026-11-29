'use strict';

const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const {createHash}=require('node:crypto');
const {isDeepStrictEqual}=require('node:util');
const {SETTINGS,buildArgs,saveExclusive}=require('./run-metsera-output-pilot.cjs');
const {loadMetseraGroupingInputs}=require('./plan-metsera-event-grouping.cjs');
const {prepareFromInput:prepareReviewedReuse}=require('./reuse-metsera-reviewed-grouping-v4.cjs');
const {prepareCombinedGroupingPlan}=require('../../lib/server/combined-event-grouping-plan');
const {buildCombinedReferenceLimitations}=require('../../lib/server/combined-reference-limitations');
const {buildCombinedGroupingPacketRequest,validateCombinedGroupingPacket,convertRecordedGroupingPacket}
  =require('../../lib/server/combined-event-grouping-packet');
const {encodeCombinedModelReferences,decodeCombinedModelReferences}=require('../../lib/server/combined-model-reference-codec');
const {createCodexCliTransport,parseCodexJsonLines}=require('../../lib/storylines/codex-cli-model-provider');

const ROOT=path.resolve(__dirname,'../..');
const SELECTION_FILE='automated-source-correction-selection-v4.json';
const BASE_DIRECTORY=path.join(ROOT,'.extract-runs/metsera-grouping-packets-20260913');
const REVIEWED_REUSE_FILE='.extract-runs/metsera-grouping-packets-20260913/reused-v4-preparation.json';
const SEMANTIC_REVIEW_FILE='.extract-runs/combined-product-metsera-20260913/combined-search-versions/6f16063765a956bd6bb7a13100ee5a84390d18add1a0adb0fd89f0829c7dda62/semantic-review.json';
const LIMITS=Object.freeze({...SETTINGS,timeout_ms:600000,max_input_bytes:500000,max_output_bytes:524288,
  request_retries:0,stream_retries:0});
function providerSettings(profile=null) {
  if(profile===null)return LIMITS;
  if(profile!=='SOL_HIGH')throw Error('METSERA_GROUPING_PACKET_PROVIDER_PROFILE_INVALID');
  return {...LIMITS,model:'gpt-5.6-sol',reasoning:'high'};
}
const DEPENDENCIES=[__filename,require.resolve('./run-metsera-output-pilot.cjs'),
  require.resolve('./plan-metsera-event-grouping.cjs'),require.resolve('./reuse-metsera-reviewed-grouping-v4.cjs'),
  require.resolve('../../lib/server/combined-event-grouping-plan'),
  require.resolve('../../lib/server/combined-event-grouping-packet'),require.resolve('../../lib/server/combined-event-grouping-generation'),
  require.resolve('../../lib/storylines/meeting-reference-policy'),require.resolve('../../lib/storylines/ordinary-reading-display-groups'),
  require.resolve('../../lib/server/combined-event-preparation'),require.resolve('../../lib/server/combined-event-account'),
  require.resolve('../../lib/server/combined-reference-limitations'),require.resolve('../../lib/server/combined-semantic-review'),
  require.resolve('../../lib/server/combined-model-reference-codec'),
  require.resolve('../../lib/storylines/codex-cli-model-provider')];
const ENV_KEYS=['HOME','CODEX_HOME','PATH','TMPDIR','TMP','TEMP','LANG','LC_ALL','LC_CTYPE','USER','LOGNAME','SHELL','TERM',
  'SSL_CERT_FILE','SSL_CERT_DIR','XDG_CONFIG_HOME','XDG_DATA_HOME','XDG_STATE_HOME','XDG_CACHE_HOME'];
const hash=value=>createHash('sha256').update(value).digest('hex');
const clone=value=>structuredClone(value);
const bytes=value=>Buffer.from(JSON.stringify(value));
const exact=(value,keys)=>value&&typeof value==='object'&&!Array.isArray(value)
  &&isDeepStrictEqual(Object.keys(value).sort(),[...keys].sort());
const fail=code=>{throw Error('METSERA_GROUPING_PACKET_'+code);};
const read=(directory,name)=>fs.readFileSync(path.join(directory,name));
const readJson=(directory,name)=>JSON.parse(read(directory,name));
const inside=(parent,child)=>child.startsWith(parent+path.sep);
const dependencyHashes=(successor=false)=>Object.fromEntries([...DEPENDENCIES,...(successor?
  [require.resolve('../../lib/storylines/automated-source-correction')]:[])].map(file=>[path.relative(ROOT,file),hash(fs.readFileSync(file))]));

function priorFrom(root,filename) {
  if(filename===null)return {preparation:null,provenance:null};
  if(typeof filename!=='string'||!filename.trim())fail('PRIOR_FILE_INVALID');
  const extractionRoot=path.join(root,'.extract-runs'),file=path.resolve(root,filename);
  if(!inside(extractionRoot,file))fail('PRIOR_FILE_OUTSIDE_EXTRACT_RUNS');
  const stat=fs.lstatSync(file);
  if(!stat.isFile()||stat.isSymbolicLink()||stat.size>64*1024*1024)fail('PRIOR_FILE_UNSAFE');
  const realRoot=fs.realpathSync(extractionRoot),realFile=fs.realpathSync(file);
  if(!inside(realRoot,realFile))fail('PRIOR_FILE_OUTSIDE_EXTRACT_RUNS');
  const content=fs.readFileSync(file),preparation=JSON.parse(content);
  return {preparation,provenance:{file:path.relative(root,file),sha256:hash(content)}};
}

function reuseFrom(root,filename,input,reuseBuilder) {
  if(filename===null)return {preparation:null,provenance:null,reviewed_record_ids:[]};
  if(filename!==REVIEWED_REUSE_FILE)fail('REVIEWED_REUSE_FILE_INVALID');
  const file=path.resolve(root,filename),extractionRoot=path.join(root,'.extract-runs');
  if(!inside(extractionRoot,file)||!fs.existsSync(file))fail('REVIEWED_REUSE_FILE_INVALID');
  const stat=fs.lstatSync(file);
  if(!stat.isFile()||stat.isSymbolicLink()||stat.size>128*1024*1024)fail('REVIEWED_REUSE_FILE_UNSAFE');
  if(!inside(fs.realpathSync(extractionRoot),fs.realpathSync(file)))fail('REVIEWED_REUSE_FILE_INVALID');
  const content=fs.readFileSync(file),preparation=JSON.parse(content);
  const rebuilt=reuseBuilder({root,implementation_root:root,input:clone(input)});
  if(!isDeepStrictEqual(preparation,rebuilt))fail('REVIEWED_REUSE_CHANGED');
  const rows=preparation.planner_intersection?.packets;
  if(!Array.isArray(rows)||rows.length!==preparation.planner_intersection.original_packet_count)fail('REVIEWED_REUSE_SCOPE_INVALID');
  const reviewed_record_ids=[...new Set(rows.flatMap(row=>row.reviewed_owned_record_ids||[]))];
  if(reviewed_record_ids.length!==preparation.reused_record_count+preparation.corrected_context_record_count)fail('REVIEWED_REUSE_SCOPE_INVALID');
  return {preparation,reviewed_record_ids,provenance:{file:filename,sha256:hash(content),
    preparation_id:preparation.preparation_id,event_account_id:preparation.event_account.event_account_id}};
}

function semanticReviewFrom(root,filename,expected=null) {
  if(filename===null)return {review:null,bytes:null,provenance:null};
  if(expected!==null&&(!exact(expected,['sha256','review_id'])||!/^[a-f0-9]{64}$/.test(expected.sha256)
    ||!/^combined-semantic-review:[a-f0-9]{64}$/.test(expected.review_id)))fail('SEMANTIC_REVIEW_BINDING_INVALID');
  if(filename!==SEMANTIC_REVIEW_FILE&&expected===null)fail('SEMANTIC_REVIEW_FILE_INVALID');
  const file=path.resolve(root,filename),extractionRoot=path.join(root,'.extract-runs');
  if(!inside(extractionRoot,file)||!fs.existsSync(file))fail('SEMANTIC_REVIEW_FILE_INVALID');
  const stat=fs.lstatSync(file);
  if(!stat.isFile()||stat.isSymbolicLink()||stat.size>16*1024*1024)fail('SEMANTIC_REVIEW_FILE_UNSAFE');
  if(!inside(fs.realpathSync(extractionRoot),fs.realpathSync(file)))fail('SEMANTIC_REVIEW_FILE_INVALID');
  const content=fs.readFileSync(file);let review;
  try {review=JSON.parse(content);}catch {fail('SEMANTIC_REVIEW_FILE_INVALID');}
  if(expected&&(hash(content)!==expected.sha256||review.review_id!==expected.review_id))fail('SEMANTIC_REVIEW_BINDING_INVALID');
  if(!/^combined-semantic-review:[a-f0-9]{64}$/.test(review?.review_id||''))fail('SEMANTIC_REVIEW_FILE_INVALID');
  return {review,bytes:content,provenance:{file:filename,sha256:hash(content),review_id:review.review_id,
    fact_account_id:review.fact_account_id,source_account_id:review.source_account_id}};
}

function checkedInputFile(root,reference) {
  if(!exact(reference,['file','sha256'])||typeof reference.file!=='string'||!reference.file
    ||!/^[a-f0-9]{64}$/.test(reference.sha256))fail('SELECTION_PROOF_INVALID');
  const file=path.resolve(root,reference.file),scope=path.join(root,'.extract-runs');
  if(!inside(scope,file))fail('SELECTION_PROOF_PATH_INVALID');
  const stat=fs.lstatSync(file);
  if(!stat.isFile()||stat.isSymbolicLink()||stat.size>64*1024*1024
    ||!inside(fs.realpathSync(scope),fs.realpathSync(file)))fail('SELECTION_PROOF_PATH_INVALID');
  const content=fs.readFileSync(file);
  if(hash(content)!==reference.sha256)fail('SELECTION_PROOF_CHANGED');
  return {content,value:JSON.parse(content)};
}

function verifySuccessorSelection(proofs,input) {
  const {contentId}=require('../../lib/storylines/phase0-analysis');
  const {assertAutomatedSourceCorrectionSnapshot,selectAutomatedDraftRevisions}=require('../../lib/storylines/automated-source-correction');
  const parent=proofs.parent_snapshot.value,snapshot=proofs.snapshot.value,version=proofs.parent_selection.value,selections=proofs.selections.value;
  for(const value of [parent,snapshot]) {
    const {analysis_snapshot_id,...body}=value||{};
    if(contentId('analysis-snapshot',body)!==analysis_snapshot_id)fail('SELECTION_SNAPSHOT_INVALID');
    assertAutomatedSourceCorrectionSnapshot(value);
  }
  if(version.snapshot_id!==parent.analysis_snapshot_id||snapshot.analysis_snapshot_id===parent.analysis_snapshot_id
    ||!Array.isArray(version.selections)||!Array.isArray(selections)
    ||input.fact_account.source_binding.analysis_snapshot_id!==snapshot.analysis_snapshot_id
    ||input.source_account.analysis_snapshot_id!==snapshot.analysis_snapshot_id
    ||input.snapshot&&!isDeepStrictEqual(input.snapshot,snapshot))fail('SELECTION_SNAPSHOT_INVALID');
  for(const field of ['candidates','documents','source_units','unresolved_references'])
    if(!isDeepStrictEqual(parent[field],snapshot[field]))fail('SELECTION_ORIGINALS_CHANGED');
  for(const field of ['revisions','model_runs','automated_source_corrections'])
    if(!Array.isArray(snapshot[field])||!isDeepStrictEqual(parent[field]||[],snapshot[field].slice(0,(parent[field]||[]).length)))fail('SELECTION_HISTORY_CHANGED');
  function selected(state,choices) {
    return selectAutomatedDraftRevisions({analysis_snapshot_id:state.analysis_snapshot_id,selections:choices,
      proposals:state.candidates.map(candidate=>({candidate_id:candidate.candidate_id,value:candidate.value,
        revisions:state.revisions.filter(revision=>revision.candidate_id===candidate.candidate_id),
        evidence_span_ids:[candidate.evidence.evidence_span_id,...(candidate.supporting_evidence_span_ids||[])]}))});
  }
  const before=selected(parent,version.selections),after=selected(snapshot,selections),byId=new Map(after.map(row=>[row.candidate_id,row]));
  for(const record of input.fact_account.records) {
    const selection=byId.get(record.record_ref.record_id);
    if(!selection||selection.selected_revision_id!==record.record_ref.selected_revision_id
      ||!isDeepStrictEqual(selection.selected_value,record.record.value))fail('SELECTED_FACT_CHANGED');
  }
  const changed=before.filter(row=>!isDeepStrictEqual(row.selected_value,byId.get(row.candidate_id)?.selected_value)
    ||row.selected_revision_id!==byId.get(row.candidate_id)?.selected_revision_id).map(row=>row.candidate_id);
  if(!changed.length)fail('SUCCESSOR_SELECTION_UNCHANGED');
  return {parent_snapshot_id:parent.analysis_snapshot_id,successor_snapshot_id:snapshot.analysis_snapshot_id,changed_record_ids:changed};
}

function successorSelectionFrom(root,references,input) {
  if(references===null)return null;
  if(!exact(references,['parent_selection','parent_snapshot','snapshot','selections']))fail('SELECTION_PROOF_INVALID');
  const proofs=Object.fromEntries(Object.entries(references).map(([key,value])=>[key,checkedInputFile(root,value)]));
  return {provenance:{...clone(references),...verifySuccessorSelection(proofs,input)},proofs};
}

function verifyOriginalReadScope(snapshot,input) {
  const {contentId}=require('../../lib/storylines/phase0-analysis');
  const {selectAutomatedDraftRevisions,assertAutomatedSourceCorrectionSnapshot}=require('../../lib/storylines/automated-source-correction');
  const {analysis_snapshot_id,...body}=snapshot||{};
  if(contentId('analysis-snapshot',body)!==analysis_snapshot_id
    ||input.fact_account.source_binding.analysis_snapshot_id!==analysis_snapshot_id
    ||input.source_account.analysis_snapshot_id!==analysis_snapshot_id
    ||!isDeepStrictEqual(input.fact_account.source_binding.read_scope,{analysis_run_id:snapshot.analysis_run_id})
    ||input.snapshot&&!isDeepStrictEqual(input.snapshot,snapshot))fail('ORIGINAL_SCOPE_INVALID');
  assertAutomatedSourceCorrectionSnapshot(snapshot);
  const selected=selectAutomatedDraftRevisions({analysis_snapshot_id,selections:[],
    proposals:snapshot.candidates.map(candidate=>({candidate_id:candidate.candidate_id,value:candidate.value,
      revisions:snapshot.revisions.filter(revision=>revision.candidate_id===candidate.candidate_id),
      evidence_span_ids:[candidate.evidence.evidence_span_id,...(candidate.supporting_evidence_span_ids||[])]}))});
  const byId=new Map(selected.map(row=>[row.candidate_id,row]));
  const sourceRecords=[...input.source_account.dated_occurrences,...input.source_account.uncertain_occurrences]
    .flatMap(row=>row.records);
  const expectedIds=sourceRecords.map(row=>row.record_id);
  const actualRows=[...input.fact_account.records,...input.fact_account.held_records];
  const actualIds=actualRows.map(row=>row.record_ref.record_id);
  if(new Set(expectedIds).size!==expectedIds.length||new Set(actualIds).size!==actualIds.length
    ||!isDeepStrictEqual([...actualIds].sort(),[...expectedIds].sort()))fail('ORIGINAL_SCOPE_POPULATION_CHANGED');
  const sourceById=new Map(sourceRecords.map(row=>[row.record_id,row]));
  for(const row of actualRows) {
    const source=sourceById.get(row.record_ref.record_id),selection=byId.get(row.record_ref.record_id);
    if(!selection||row.record_ref.record_kind!=='DRAFT_PROPOSAL'
      ||['occurrence_id','concept_id','record_kind','record_id','selected_revision_id']
        .some(key=>row.record_ref[key]!==source[key])
      ||selection.selected_revision_id!==row.record_ref.selected_revision_id)fail('ORIGINAL_SCOPE_SELECTION_CHANGED');
  }
  for(const row of input.fact_account.records) {
    const selection=byId.get(row.record_ref.record_id);
    if(row.record_ref.record_kind!=='DRAFT_PROPOSAL'||!selection
      ||selection.selected_revision_id!==row.record_ref.selected_revision_id
      ||!isDeepStrictEqual(selection.selected_value,row.record.value))fail('ORIGINAL_SCOPE_SELECTION_CHANGED');
  }
  return {analysis_snapshot_id,analysis_run_id:snapshot.analysis_run_id};
}

async function prepare({packet_index,prior_grouping_file=null,reviewed_reuse_file=null,semantic_review_file=null,
  activity_scope=null,meeting_reference_policy=null,semantic_review_expected=null,successor_selection=null,original_read_scope=null,
  root=ROOT,loadInputs=loadMetseraGroupingInputs,
  planBuilder=prepareCombinedGroupingPlan,limitationsBuilder=buildCombinedReferenceLimitations,
  packetBuilder=buildCombinedGroupingPacketRequest,reuseBuilder=prepareReviewedReuse}={}) {
  if(!Number.isSafeInteger(packet_index)||packet_index<0||typeof root!=='string'||!path.isAbsolute(root))fail('INPUT_INVALID');
  if(activity_scope!==null&&activity_scope!=='OCCURRENCES_AND_ONGOING_ACTIVITY')fail('ACTIVITY_SCOPE_INVALID');
  if(meeting_reference_policy!==null&&![require('../../lib/storylines/meeting-reference-policy').MEETING_REFERENCE_POLICY,
    require('../../lib/storylines/meeting-reference-policy').VERIFIED_MEETING_REFERENCE_POLICY].includes(meeting_reference_policy))fail('MEETING_POLICY_INVALID');
  const input=await loadInputs({selection_file:SELECTION_FILE});
  if(input.provenance?.selection_file&&!input.provenance.selection_file.endsWith(SELECTION_FILE))fail('SELECTION_VERSION_CHANGED');
  const successor=successorSelectionFrom(root,successor_selection,input);
  if(successor&&original_read_scope)fail('SELECTION_PROOF_INVALID');
  const original=original_read_scope?checkedInputFile(root,original_read_scope):null;
  const originalProvenance=original?{...clone(original_read_scope),...verifyOriginalReadScope(original.value,input)}:null;
  const plan=planBuilder({...input,structural_groups:input.snapshot.section_manifest.structural_groups||input.structural_groups,
    unresolved_references:input.snapshot.unresolved_references});
  const selected=plan.packets?.[packet_index];
  if(!selected||selected.state!=='PREPARED_NOT_AUTHORISED'||!Array.isArray(selected.input?.owned_record_ids)
    ||!selected.input.owned_record_ids.length||!Array.isArray(selected.input.context_only_record_ids)
    ||!Array.isArray(selected.owned_source_indices)||!selected.owned_source_indices.length)fail('PACKET_NOT_PREPARED');
  const prior=priorFrom(root,prior_grouping_file),reuse=reuseFrom(root,reviewed_reuse_file,input,reuseBuilder);
  const reviewed=new Set(reuse.reviewed_record_ids),filteredReviewed=selected.input.owned_record_ids.filter(id=>reviewed.has(id));
  const remaining=selected.input.owned_record_ids.filter(id=>!reviewed.has(id));
  const selectedCase={case_id:selected.packet_id,record_ids:clone(remaining),source_indices:clone(selected.owned_source_indices)};
  const preparation={schema:'metsera-grouping-packet-preparation/1',packet_index,plan_id:plan.plan_id,
    planner_packet_id:selected.packet_id,selection_file:originalProvenance?.file||successor?.provenance.selections.file||SELECTION_FILE,selection_provenance:clone(input.provenance),
    original_planner_owned_record_ids:clone(selected.input.owned_record_ids),selected_case:clone(selectedCase),
    filtered_reviewed_record_ids:clone(filteredReviewed),reviewed_reuse_provenance:reuse.provenance,
    requested_context_record_ids:[...new Set([...selected.input.context_only_record_ids,...filteredReviewed])],
    prior_grouping_provenance:prior.provenance,provider_calls:0,human_review:'NOT_REVIEWED',fact_acceptance:false,
    ...(successor?{successor_selection_provenance:successor.provenance}:{}),
    ...(original?{original_read_scope_provenance:originalProvenance}:{})};
  if(!remaining.length)return {state:'ALREADY_REVIEWED_NO_CALL',packet_index,planner_packet_id:selected.packet_id,
    preparation,reuse:reuse.preparation,provider_calls:0,human_review:'NOT_REVIEWED',fact_acceptance:false};
  if(semantic_review_expected!==null&&semantic_review_file===null)fail('SEMANTIC_REVIEW_BINDING_INVALID');
  const semantic=semanticReviewFrom(root,semantic_review_file,semantic_review_expected),reference_limitations=limitationsBuilder(input);
  const packet_input={fact_account:clone(input.fact_account),source_account:clone(input.source_account),
    source_units:clone(input.source_units),cases:[selectedCase],context_record_ids:clone(preparation.requested_context_record_ids),
    reference_limitations:clone(reference_limitations),
    prior_grouping_preparation:clone(prior.preparation),...(semantic.review?{semantic_review:clone(semantic.review)}:{}),
    ...(activity_scope!==null?{activity_scope}:{}),...(meeting_reference_policy!==null?{meeting_reference_policy}:{})};
  if(semantic.provenance)preparation.semantic_review_provenance=semantic.provenance;
  const request=packetBuilder(packet_input),encoding=encodeCombinedModelReferences(request);
  if(!isDeepStrictEqual(request.owned_record_ids,remaining))fail('OWNED_SCOPE_CHANGED');
  return {state:'PREPARED_NO_CALL',request,encoding,packet_input,prior:prior.preparation,reuse:reuse.preparation,preparation,
    ...(semantic.bytes?{semantic_review_bytes:semantic.bytes}:{}),...(successor?{successor_selection:successor}:{}),
    ...(original?{original_read_scope:{proof:original,provenance:originalProvenance}}:{})};
}

function saveFiles(directory,files) {
  for(const [name,value] of Object.entries(files))saveExclusive(path.join(directory,name),value);
}

async function freeze({packet_index,prior_grouping_file=null,reviewed_reuse_file=null,semantic_review_file=null,expectations=[],root=ROOT,
  base_directory=path.join(root,path.relative(ROOT,BASE_DIRECTORY)),provider_profile=null,now=()=>new Date().toISOString(),...dependencies}={}) {
  const settings=providerSettings(provider_profile);
  if(!Array.isArray(expectations)||expectations.some(row=>typeof row!=='string'||!row.trim()||row.length>4000))fail('EXPECTATIONS_INVALID');
  const extractionRoot=path.join(root,'.extract-runs'),base=path.resolve(base_directory);
  if(!inside(extractionRoot,base))fail('FREEZE_DIRECTORY_OUTSIDE_EXTRACT_RUNS');
  const prepared=await prepare({packet_index,prior_grouping_file,reviewed_reuse_file,semantic_review_file,root,...dependencies});
  if(prepared.state==='ALREADY_REVIEWED_NO_CALL')return prepared;
  const requestId=prepared.request.request_id,directory=path.join(base,requestId);
  if(!/^combined-event-grouping-request:[a-f0-9]{64}$/.test(requestId)||fs.existsSync(directory))fail('ALREADY_FROZEN');
  const modelBytes=bytes(prepared.encoding.model_request);
  if(modelBytes.length>LIMITS.max_input_bytes)fail('INPUT_LIMIT');
  fs.mkdirSync(base,{recursive:true,mode:0o700});fs.mkdirSync(directory,{mode:0o700});
  const evaluation={schema:'metsera-grouping-packet-evaluation/1',sent_to_model:false,request_id:requestId,
    packet_index,expectations:clone(expectations),human_review:'NOT_REVIEWED',fact_acceptance:false};
  const files={'fact-account.json':prepared.packet_input.fact_account,'source-account.json':prepared.packet_input.source_account,
    'source-units.json':prepared.packet_input.source_units,'packet-input.json':{cases:prepared.packet_input.cases,
      context_record_ids:prepared.packet_input.context_record_ids,
      ...(prepared.packet_input.activity_scope?{activity_scope:prepared.packet_input.activity_scope}:{}),
      ...(prepared.packet_input.meeting_reference_policy?{meeting_reference_policy:prepared.packet_input.meeting_reference_policy}:{})},'reference-limitations.json':prepared.packet_input.reference_limitations,
    'prior-grouping.json':prepared.prior,'reviewed-reuse.json':prepared.reuse,'preparation.json':prepared.preparation,'request.json':prepared.request,
    'model-request.json':prepared.encoding.model_request,'reference-binding.json':prepared.encoding.reference_binding,
    'evaluation.json':evaluation,...(prepared.semantic_review_bytes?{'semantic-review.json':prepared.semantic_review_bytes.toString('utf8')}:{}),
    ...(prepared.original_read_scope?{'original-snapshot.json':prepared.original_read_scope.proof.content.toString('utf8')}:{}),
    ...(prepared.successor_selection?Object.fromEntries(Object.entries(prepared.successor_selection.proofs).map(([key,value])=>[
      'selection-'+key+'.json',value.content.toString('utf8')])):{})};
  saveFiles(directory,files);
  const fileHashes=Object.fromEntries(Object.keys(files).map(name=>[name,hash(read(directory,name))]));
  const frozen={schema:'metsera-grouping-packet-freeze/1',request_id:requestId,packet_index,authorised_calls:1,
    authority:'One local source-grouping packet call is reserved after freeze. Retries and automatic assembly are prohibited.',
    selection_file:prepared.original_read_scope?.provenance.file||prepared.successor_selection?.provenance.selections.file||SELECTION_FILE,
    ...(prepared.original_read_scope?{original_read_scope_provenance:prepared.original_read_scope.provenance}:{}),
    ...(prepared.successor_selection?{successor_selection_provenance:prepared.successor_selection.provenance}:{}),
    file_hashes:fileHashes,dependency_hashes:dependencyHashes(!!(prepared.successor_selection||prepared.original_read_scope)),settings,
    ...(provider_profile?{provider_profile}:{}),
    created_at:now(),output_assembly:'SEPARATE_SOURCE_REVIEW_REQUIRED',human_review:'NOT_REVIEWED',fact_acceptance:false};
  saveExclusive(path.join(directory,'frozen.json'),frozen);
  return {state:'FROZEN_NO_CALL',directory,request_id:requestId,packet_index,owned_records:prepared.request.owned_record_ids.length,
    context_records:prepared.request.context_record_ids.length,source_indices:prepared.request.source_units.map(row=>row.index),
    model_input_bytes:modelBytes.length,provider_calls:0};
}

function reproduce(directory,{packetBuilder=buildCombinedGroupingPacketRequest}={}) {
  const request=readJson(directory,'request.json'),packet=readJson(directory,'packet-input.json');
  const semanticFile=path.join(directory,'semantic-review.json'),semanticReview=fs.existsSync(semanticFile)?readJson(directory,'semantic-review.json'):null;
  const packetInput={fact_account:readJson(directory,'fact-account.json'),source_account:readJson(directory,'source-account.json'),
    source_units:readJson(directory,'source-units.json'),cases:packet.cases,context_record_ids:packet.context_record_ids,
    reference_limitations:readJson(directory,'reference-limitations.json'),prior_grouping_preparation:readJson(directory,'prior-grouping.json'),
    ...(semanticReview?{semantic_review:semanticReview}:{}),
    ...(Object.hasOwn(packet,'activity_scope')?{activity_scope:packet.activity_scope}:{}),
    ...(Object.hasOwn(packet,'meeting_reference_policy')?{meeting_reference_policy:packet.meeting_reference_policy}:{})};
  const rebuilt=packetBuilder(packetInput),encoding=encodeCombinedModelReferences(rebuilt);
  if(!isDeepStrictEqual(rebuilt,request)||!isDeepStrictEqual(encoding.model_request,readJson(directory,'model-request.json'))
    ||!isDeepStrictEqual(encoding.reference_binding,readJson(directory,'reference-binding.json')))fail('REQUEST_NOT_REPRODUCIBLE');
  return {request,packet_input:packetInput,encoding};
}

function verifyFreeze(directory,{require_current_code=true}={}) {
  const frozen=readJson(directory,'frozen.json');
  if(!exact(frozen,['schema','request_id','packet_index','authorised_calls','authority','selection_file','file_hashes',
    'dependency_hashes','settings','created_at','output_assembly','human_review','fact_acceptance',
    ...(Object.hasOwn(frozen,'provider_profile')?['provider_profile']:[]),
    ...(Object.hasOwn(frozen,'successor_selection_provenance')?['successor_selection_provenance']:[]),
    ...(Object.hasOwn(frozen,'original_read_scope_provenance')?['original_read_scope_provenance']:[])])
    ||frozen.schema!=='metsera-grouping-packet-freeze/1'||frozen.authorised_calls!==1
    ||frozen.selection_file!==(frozen.original_read_scope_provenance?.file||frozen.successor_selection_provenance?.selections.file||SELECTION_FILE)||frozen.output_assembly!=='SEPARATE_SOURCE_REVIEW_REQUIRED'
    ||frozen.human_review!=='NOT_REVIEWED'||frozen.fact_acceptance!==false
    ||path.basename(directory)!==frozen.request_id||!isDeepStrictEqual(frozen.settings,providerSettings(frozen.provider_profile??null)))fail('FROZEN_CODE_CHANGED');
  if(require_current_code&&!isDeepStrictEqual(frozen.dependency_hashes,dependencyHashes(!!(frozen.successor_selection_provenance||frozen.original_read_scope_provenance))))fail('FROZEN_CODE_CHANGED');
  let modelRequestBytes=null;
  for(const [name,digest] of Object.entries(frozen.file_hashes)) {
    const content=read(directory,name);
    if(hash(content)!==digest)fail('FROZEN_INPUT_CHANGED');
    if(name==='model-request.json')modelRequestBytes=content;
  }
  if(!modelRequestBytes)fail('FROZEN_INPUT_CHANGED');
  const reproduced=reproduce(directory);
  if(frozen.original_read_scope_provenance) {
    if(frozen.successor_selection_provenance)fail('SELECTION_PROOF_INVALID');
    const p=frozen.original_read_scope_provenance,content=read(directory,'original-snapshot.json');
    if(!exact(p,['file','sha256','analysis_snapshot_id','analysis_run_id'])||hash(content)!==p.sha256)fail('ORIGINAL_SCOPE_INVALID');
    const checked=verifyOriginalReadScope(JSON.parse(content),reproduced.packet_input);
    if(!isDeepStrictEqual({...checked,file:p.file,sha256:p.sha256},p)
      ||!isDeepStrictEqual(readJson(directory,'preparation.json').original_read_scope_provenance,p))fail('ORIGINAL_SCOPE_INVALID');
  }
  if(frozen.successor_selection_provenance) {
    const provenance=frozen.successor_selection_provenance,keys=['parent_selection','parent_snapshot','snapshot','selections'];
    if(!exact(provenance,[...keys,'parent_snapshot_id','successor_snapshot_id','changed_record_ids']))fail('SELECTION_PROOF_INVALID');
    const proofs=Object.fromEntries(keys.map(key=>{
      const content=read(directory,'selection-'+key+'.json');
      if(hash(content)!==provenance[key]?.sha256)fail('SELECTION_PROOF_CHANGED');
      return [key,{content,value:JSON.parse(content)}];
    }));
    const checked=verifySuccessorSelection(proofs,reproduced.packet_input);
    if(!isDeepStrictEqual({...Object.fromEntries(keys.map(key=>[key,provenance[key]])),...checked},provenance)
      ||!isDeepStrictEqual(readJson(directory,'preparation.json').successor_selection_provenance,provenance))fail('SELECTION_PROOF_CHANGED');
  }
  if(!isDeepStrictEqual(JSON.parse(modelRequestBytes),reproduced.encoding.model_request))fail('FROZEN_INPUT_CHANGED');
  return {frozen,...reproduced,modelRequestBytes};
}

async function run({directory,transport=createCodexCliTransport(),converter=convertRecordedGroupingPacket,
  command=path.join(ROOT,'.extract-runs/codex-cli/node_modules/.bin/codex'),
  now=()=>new Date().toISOString()}={}) {
  if(typeof directory!=='string'||!path.isAbsolute(directory))fail('DIRECTORY_INVALID');
  const verified=verifyFreeze(directory),{frozen,request,encoding}=verified;
  if(fs.existsSync(path.join(directory,'reservation.json')))fail('CALL_ALREADY_RESERVED');
  const work=fs.mkdtempSync(path.join(os.tmpdir(),'metsera-grouping-packet-'));fs.chmodSync(work,0o700);
  const finalFile=path.join(work,'final-response.json'),args=buildArgs(work,finalFile,frozen.settings);
  const env=Object.fromEntries(ENV_KEYS.filter(key=>process.env[key]).map(key=>[key,process.env[key]]));env.NO_COLOR='1';
  const invocation={command,binary_real_path:fs.realpathSync(command),args,settings:frozen.settings};
  const started=Date.now();
  saveExclusive(path.join(directory,'reservation.json'),{schema:'metsera-grouping-packet-reservation/1',request_id:request.request_id,
    request_sha256:frozen.file_hashes['request.json'],model_request_sha256:frozen.file_hashes['model-request.json'],
    frozen_sha256:hash(read(directory,'frozen.json')),started_at:now(),authorised_calls:1,request_retries:0,stream_retries:0,
    human_review:'NOT_REVIEWED',fact_acceptance:false});
  let transportResult=null,phase='INVOCATION';
  try {
    saveExclusive(path.join(directory,'invocation.json'),invocation);phase='TRANSPORT';
    transportResult=await transport({command,args,cwd:work,env,stdin:verified.modelRequestBytes.toString('utf8'),
      timeoutMs:LIMITS.timeout_ms,maxStdoutBytes:LIMITS.max_output_bytes,maxStderrBytes:LIMITS.max_stderr_bytes});
    saveExclusive(path.join(directory,'transport.json'),{...transportResult,elapsed_ms:Date.now()-started});
    const final=fs.existsSync(finalFile)?fs.readFileSync(finalFile,'utf8'):null;
    if(final!==null)saveExclusive(path.join(directory,'final.txt'),final);
    if(transportResult.exitCode!==0)fail('CALL_FAILED');
    if(transportResult.stdout.split(/\r?\n/).filter(Boolean).some(line=>JSON.parse(line).type==='error'))fail('RECONNECT_REFUSED');
    phase='PARSE';
    const parsed=parseCodexJsonLines(transportResult.stdout,{nativeFinalState:final===null?'MISSING':'PRESENT',
      nativeFinalResponse:final,nativeFinalRequired:true});
    saveExclusive(path.join(directory,'parsed.json'),parsed);
    phase='VALIDATE';
    const output=decodeCombinedModelReferences(parsed.output,{request,...encoding});
    saveExclusive(path.join(directory,'decoded-output.json'),output);
    let validation,state='FORMAT_VALID_SOURCE_REVIEW_REQUIRED',conversion=null;
    try {validation=validateCombinedGroupingPacket(output,request);saveExclusive(path.join(directory,'validation.json'),validation);}
    catch(originalError) {
      saveExclusive(path.join(directory,'original-validation-failure.json'),{schema:'metsera-grouping-packet-original-validation-failure/1',
        request_id:request.request_id,error_name:originalError.name,error_message:originalError.message,
        decoded_output_sha256:hash(read(directory,'decoded-output.json')),human_review:'NOT_REVIEWED',fact_acceptance:false});
      conversion=converter(parsed.output,{request,...encoding});validation=conversion.validation;
      saveExclusive(path.join(directory,'converted-output.json'),conversion.output);
      saveExclusive(path.join(directory,'conversion-receipt.json'),conversion.receipt);
      saveExclusive(path.join(directory,'converted-validation.json'),conversion.validation);
      state='FORMAT_VALID_AFTER_CONVERSION_SOURCE_REVIEW_REQUIRED';
    }
    const checkedOutput=conversion?.output||output;
    const result={schema:'metsera-grouping-packet-result/1',state,request_id:request.request_id,
      validation_id:validation.validation_id,decisions:output.decisions.length,context_edges:output.context_edges.length,
      reference_resolutions:checkedOutput.reference_resolutions.length,...(conversion?{conversion_id:conversion.receipt.conversion_id}:{}),
      usage:parsed.usage,elapsed_ms:Date.now()-started,provider_calls:1,
      output_assembly:'NOT_RUN',human_review:'NOT_REVIEWED',fact_acceptance:false};
    saveExclusive(path.join(directory,'result.json'),result);return result;
  } catch(error) {
    const partial=error.transportResult||transportResult;
    if(partial&&!fs.existsSync(path.join(directory,'transport.json'))&&!fs.existsSync(path.join(directory,'failed-transport.json'))) {
      saveExclusive(path.join(directory,'failed-transport.json'),partial);
    }
    if(fs.existsSync(finalFile)&&!fs.existsSync(path.join(directory,'final.txt')))saveExclusive(path.join(directory,'final.txt'),fs.readFileSync(finalFile,'utf8'));
    saveExclusive(path.join(directory,'failure.json'),{schema:'metsera-grouping-packet-failure/1',request_id:request.request_id,
      phase,error_name:error.name,error_message:error.message,transport_received:partial!==null,elapsed_ms:Date.now()-started,
      provider_calls:1,human_review:'NOT_REVIEWED',fact_acceptance:false});
    throw error;
  } finally {fs.rmSync(work,{recursive:true,force:true});}
}

function convertRecorded({directory,converter=convertRecordedGroupingPacket}={}) {
  if(typeof directory!=='string'||!path.isAbsolute(directory))fail('DIRECTORY_INVALID');
  const verified=verifyFreeze(directory,{require_current_code:false}),{frozen,request,encoding}=verified;
  for(const name of ['reservation.json','transport.json','final.txt','parsed.json','decoded-output.json','failure.json']) {
    if(!fs.existsSync(path.join(directory,name)))fail('RECORDED_CONVERSION_INPUT_MISSING');
  }
  for(const name of ['result.json','converted-output.json','conversion-receipt.json','converted-validation.json']) {
    if(fs.existsSync(path.join(directory,name)))fail('RECORDED_CONVERSION_ALREADY_COMPLETED');
  }
  const reservation=readJson(directory,'reservation.json'),transport=readJson(directory,'transport.json'),
    final=read(directory,'final.txt').toString('utf8'),parsed=readJson(directory,'parsed.json'),decoded=readJson(directory,'decoded-output.json'),
    failure=readJson(directory,'failure.json');
  if(reservation.request_id!==request.request_id||reservation.request_sha256!==frozen.file_hashes['request.json']
    ||reservation.model_request_sha256!==frozen.file_hashes['model-request.json']
    ||reservation.frozen_sha256!==hash(read(directory,'frozen.json'))||reservation.authorised_calls!==1
    ||reservation.request_retries!==0||reservation.stream_retries!==0||transport.exitCode!==0
    ||failure.request_id!==request.request_id||failure.phase!=='VALIDATE'||failure.provider_calls!==1)fail('RECORDED_CONVERSION_BINDING_INVALID');
  const reparsed=parseCodexJsonLines(transport.stdout,{nativeFinalState:'PRESENT',nativeFinalResponse:final,nativeFinalRequired:true});
  if(!isDeepStrictEqual(reparsed,parsed))fail('RECORDED_CONVERSION_PARSE_CHANGED');
  const redecoded=decodeCombinedModelReferences(parsed.output,{request,...encoding});
  if(!isDeepStrictEqual(redecoded,decoded))fail('RECORDED_CONVERSION_DECODE_CHANGED');
  let originalError=null;try{validateCombinedGroupingPacket(decoded,request);}catch(error){originalError=error;}
  if(!originalError)fail('RECORDED_CONVERSION_NOT_REQUIRED');
  const originalFailure={schema:'metsera-grouping-packet-original-validation-failure/1',request_id:request.request_id,
    error_name:originalError.name,error_message:originalError.message,decoded_output_sha256:hash(read(directory,'decoded-output.json')),
    human_review:'NOT_REVIEWED',fact_acceptance:false};
  const originalFile=path.join(directory,'original-validation-failure.json');
  if(fs.existsSync(originalFile)) {
    if(!isDeepStrictEqual(readJson(directory,'original-validation-failure.json'),originalFailure))fail('RECORDED_CONVERSION_FAILURE_CHANGED');
  } else if(failure.error_name!==originalError.name||failure.error_message!==originalError.message)fail('RECORDED_CONVERSION_FAILURE_CHANGED');
  else saveExclusive(originalFile,originalFailure);
  const conversion=converter(parsed.output,{request,...encoding});
  saveExclusive(path.join(directory,'converted-output.json'),conversion.output);
  saveExclusive(path.join(directory,'conversion-receipt.json'),conversion.receipt);
  saveExclusive(path.join(directory,'converted-validation.json'),conversion.validation);
  const result={schema:'metsera-grouping-packet-result/1',state:'FORMAT_VALID_AFTER_CONVERSION_SOURCE_REVIEW_REQUIRED',
    request_id:request.request_id,validation_id:conversion.validation.validation_id,decisions:conversion.output.decisions.length,
    context_edges:conversion.output.context_edges.length,reference_resolutions:conversion.output.reference_resolutions.length,
    conversion_id:conversion.receipt.conversion_id,usage:parsed.usage,elapsed_ms:failure.elapsed_ms,provider_calls:1,
    additional_provider_calls:0,original_failure_sha256:hash(read(directory,'failure.json')),output_assembly:'NOT_RUN',
    human_review:'NOT_REVIEWED',fact_acceptance:false};
  saveExclusive(path.join(directory,'result.json'),result);return result;
}

function argumentsFrom(values) {
  if(!Array.isArray(values)||!['freeze','run','convert-recorded'].includes(values[0]))fail('ARGUMENT_INVALID');
  if(values[0]==='freeze') {
    if(!/^(0|[1-9][0-9]*)$/.test(values[1]||'')||values.length>5)return fail('ARGUMENT_INVALID');
    const packetIndex=Number(values[1]);if(!Number.isSafeInteger(packetIndex))fail('ARGUMENT_INVALID');
    const option=values.indexOf('--reviewed-reuse');
    if(option>=0&&(option<2||option!==values.length-2||values[option+1]!==REVIEWED_REUSE_FILE))fail('ARGUMENT_INVALID');
    const positional=option<0?values.slice(2):values.slice(2,option);
    if(positional.length>1||positional[0]?.startsWith('--'))fail('ARGUMENT_INVALID');
    return {command:'freeze',packet_index:packetIndex,prior_grouping_file:positional[0]||null,
      reviewed_reuse_file:option<0?null:values[option+1]};
  }
  if(values.length!==2||!/^combined-event-grouping-request:[a-f0-9]{64}$/.test(values[1]||''))fail('ARGUMENT_INVALID');
  return {command:values[0],request_id:values[1]};
}

module.exports={prepare,freeze,reproduce,verifyFreeze,verifyOriginalReadScope,run,convertRecorded,argumentsFrom,BASE_DIRECTORY,SELECTION_FILE,
  REVIEWED_REUSE_FILE,SEMANTIC_REVIEW_FILE,LIMITS};
if(require.main===module) {
  const args=argumentsFrom(process.argv.slice(2));
  const directory=args.request_id&&path.join(BASE_DIRECTORY,args.request_id);
  const operation=args.command==='freeze'?freeze(args):args.command==='run'?run({directory}):convertRecorded({directory});
  Promise.resolve(operation).then(result=>console.log(JSON.stringify(result,null,2)))
    .catch(error=>{console.error(error.stack);process.exitCode=1;});
}
