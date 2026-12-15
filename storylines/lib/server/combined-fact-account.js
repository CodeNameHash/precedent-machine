'use strict';

const {createHash}=require('node:crypto');
const {isDeepStrictEqual}=require('node:util');
const {contentId}=require('../storylines/phase0-analysis');
const {projectOrdinaryChronologicalAccount}=require('../client/ordinary-chronological-account');
const {selectOrdinaryChronologicalAccountPage}=require('./ordinary-chronological-account-pages');
const {classifyOrdinaryBackgroundRecordScope,classifyOrdinarySupplementRecordScope}=require('../storylines/ordinary-background-record-scope');
const {classifyVerifiedOrderedBackground}=require('./ordered-background-record-scope');
const {readSnapshotEvidence}=require('../storylines/read-scope');
const {createCombinedReviewedFactSelection}=require('./combined-reviewed-fact-selection');
const {selectAutomatedDraftRevisions,assertAutomatedSourceCorrectionSnapshot}
  =require('../storylines/automated-source-correction');

const REF_KEYS=['occurrence_id','concept_id','record_kind','record_id','selected_revision_id'];
const MODEL_STATES=['SUPPORTED','CONFLICTING','UNRESOLVED','NOT_CHECKED'];
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const clone=value=>structuredClone(value);
const ref=record=>Object.fromEntries(REF_KEYS.map(key=>[key,record[key]]));
function fail(code){throw Error(`COMBINED_FACT_ACCOUNT_${code}`);}

function selectedSupport(record,scope,snapshot,reviewed,draftSelections) {
  if(record.record_kind==='DRAFT_PROPOSAL') {
    const candidate=snapshot.candidates.find(row=>row.candidate_id===record.record_id);
    const revision=snapshot.revisions.find(row=>row.revision_id===record.selected_revision_id);
    if(!candidate||!revision||revision.candidate_id!==candidate.candidate_id
      ||revision.occurrence_id!==record.occurrence_id||candidate.concept_id!==record.concept_id
      ||!isDeepStrictEqual(revision.proposed_value,record.value))fail('SELECTED_REVISION_MISMATCH');
    const selected=draftSelections?.find(row=>row.candidate_id===candidate.candidate_id);
    if(!selected||selected.selected_revision_id!==revision.revision_id
      ||!isDeepStrictEqual(selected.selected_value,record.value))fail('SELECTED_REVISION_MISMATCH');
    if(selected.automated_source_correction_id) {
      return {ids:clone(selected.selected_evidence_span_ids),lineage:null};
    }
    if(!isDeepStrictEqual(candidate.value,record.value))fail('SELECTED_REVISION_MISMATCH');
    return {ids:[...new Set([candidate.evidence.evidence_span_id,
      ...(candidate.supporting_evidence_span_ids||[]),revision.evidence_span_id,
      ...(revision.evidence_span_ids||[])])],lineage:null};
  }
  const selected=reviewed?.records.find(row=>isDeepStrictEqual(row.record_ref,ref(record)));
  if(!selected
    ||!isDeepStrictEqual(selected.value,record.value))fail('SELECTED_REVISION_MISMATCH');
  return {ids:clone(selected.selected_evidence_span_ids),lineage:clone(selected.lineage)};
}

function createScopedCombinedFactAccount({read_scope:scope,snapshot,background_scope:background,
  canonical_bytes:bytes,evidence_catalog:catalog,model_assessments:assessments=[],review_entry:reviewEntry=null,
  automated_source_correction_selections:selections=[],ordered_background_directory:orderedDirectory=null,
  candidate_proof_context:proofContext}, scopeRole='BACKGROUND') {
  const verifiedBackground=orderedDirectory===null?null:classifyVerifiedOrderedBackground({
    snapshot,directory:orderedDirectory,canonical_bytes:bytes});
  if(background==null&&verifiedBackground)background=verifiedBackground;
  if(!Buffer.isBuffer(bytes)||!Array.isArray(catalog)||!Array.isArray(assessments)
    ||!snapshot||!background)fail('INPUT_INVALID');
  let proofHolds=[];
  if(snapshot.candidate_proof_processing!==undefined) {
    if(!proofContext||!isDeepStrictEqual(proofContext.snapshot,snapshot)
      ||!Buffer.isBuffer(proofContext.canonicalBytes)||!proofContext.canonicalBytes.equals(bytes))fail('PROOF_CONTEXT_REQUIRED');
    proofHolds=require('../storylines/candidate-proof-processing-verification')
      .verifyCandidateProofProcessing(proofContext).holds;
  } else if(proofContext!==undefined)fail('UNEXPECTED_PROOF_CONTEXT');
  let reviewed=null;
  if(scope?.scope_kind!=='ANALYSIS_RUN') {
    if(scope?.scope_kind!=='STORYLINE_RELEASE'||!reviewEntry)fail('VERIFIED_REVIEW_ADAPTER_REQUIRED');
    reviewed=createCombinedReviewedFactSelection({release_entry:reviewEntry,read_scope:scope.read_scope,
      analysis_snapshot_id:scope.analysis_snapshot_id,facts:scope.facts,
      lawyer_authored_facts:scope.lawyer_authored_facts||[]});
    if(!isDeepStrictEqual(reviewEntry.state.analysis_snapshot,snapshot))fail('SNAPSHOT_MISMATCH');
  }
  const classifyScope=scopeRole==='SUPPLEMENT_UPDATE'?classifyOrdinarySupplementRecordScope:classifyOrdinaryBackgroundRecordScope;
  if(scopeRole==='SUPPLEMENT_UPDATE'&&orderedDirectory!==null)fail('BACKGROUND_BINDING_INVALID');
  if(!isDeepStrictEqual(background,verifiedBackground||classifyScope({analysis_snapshot:snapshot}))) {
    fail('BACKGROUND_BINDING_INVALID');
  }
  const {analysis_snapshot_id:snapshotId,...snapshotBody}=snapshot;
  if(contentId('analysis-snapshot',snapshotBody)!==snapshotId
    ||scope.analysis_snapshot_id!==snapshotId||background.analysis_snapshot_id!==snapshotId
    ||background.transaction_id!==scope.transaction_id||background.analysis_run_id!==snapshot.analysis_run_id
    ||(scope.scope_kind==='ANALYSIS_RUN'&&scope.read_scope?.analysis_run_id!==snapshot.analysis_run_id)) {
    fail('SNAPSHOT_MISMATCH');
  }
  assertAutomatedSourceCorrectionSnapshot(snapshot);
  const account=projectOrdinaryChronologicalAccount(scope,{automated_source_correction_selections:selections});
  const draftSelections=scope.scope_kind==='ANALYSIS_RUN'?selectAutomatedDraftRevisions({
    analysis_snapshot_id:snapshotId,proposals:scope.proposals,selections}):null;
  const sourceAccountId=selectOrdinaryChronologicalAccountPage(account).ordinary_chronological_account_id;
  const range=background.background_range;
  const documents=snapshot.documents.filter(row=>row.document_id===background.document_id);
  if(documents.length!==1||documents[0].canonical_sha256!==sha(bytes)
    ||documents[0].canonical_byte_derivation?.canonical_byte_length!==bytes.length) {
    fail('SOURCE_DOCUMENT_MISMATCH');
  }
  if(!range||!Number.isSafeInteger(range.start_byte)||!Number.isSafeInteger(range.end_byte)
    ||range.start_byte<0||range.end_byte<=range.start_byte||range.end_byte>bytes.length
    ||sha(bytes.subarray(range.start_byte,range.end_byte))!==range.text_sha256
    ||!Array.isArray(range.source_unit_ids))fail('BACKGROUND_BINDING_INVALID');
  const allowedUnits=new Set(range.source_unit_ids),evidence=new Map();
  const sourceUnits=new Map(snapshot.source_units.map(unit=>[unit.source_unit_id,unit]));
  const savedEvidence=new Map();
  for(const row of reviewed?.evidence_records||[]) {
      const prior=savedEvidence.get(row.evidence_span_id);
      if(prior&&!isDeepStrictEqual(prior,row))fail('SAVED_EVIDENCE_CONFLICT');
      savedEvidence.set(row.evidence_span_id,row);
  }
  for(const row of catalog) {
    if(!row||typeof row.evidence_span_id!=='string'||evidence.has(row.evidence_span_id)
      ||!isDeepStrictEqual(row.read_scope,scope.read_scope))fail('EVIDENCE_CATALOG_INVALID');
    evidence.set(row.evidence_span_id,row);
  }
  const records=[...account.dated_occurrences,...account.uncertain_occurrences].flatMap(row=>row.records);
  const byRecord=new Map(records.map(record=>[record.record_id,record])),modelByRecord=new Map();
  for(const assessment of assessments) {
    const record=byRecord.get(assessment.record_ref?.record_id);
    if(!record||assessment.source_account_id!==sourceAccountId
      ||!isDeepStrictEqual(assessment.record_ref,ref(record))
      ||modelByRecord.has(record.record_id)||!MODEL_STATES.includes(assessment.state)
      ||typeof assessment.assessment_id!=='string'||!assessment.assessment_id)fail('ASSESSMENT_BINDING_INVALID');
    modelByRecord.set(record.record_id,assessment);
  }
  const included=[],held=[];
  for(const record of records) {
    const selected=selectedSupport(record,scope,snapshot,reviewed,draftSelections),issues=[];
    const candidateId=record.record_kind==='DRAFT_PROPOSAL'?record.record_id
      :snapshot.revisions.find(row=>row.revision_id===record.selected_revision_id)?.candidate_id;
    for(const hold of proofHolds)if(hold.candidate_id===candidateId)issues.push(hold.code);
    if(!selected.ids.length)issues.push('EVIDENCE_MISSING');
    for(const id of selected.ids) {
      const row=evidence.get(id);
      if(!row){issues.push('EVIDENCE_MISSING');continue;}
      let original=savedEvidence.get(id);
      if(!original) {
        try {original=readSnapshotEvidence(snapshot,id);}
        catch {issues.push('EVIDENCE_IDENTITY_INVALID');continue;}
      }
      if(!original||['document_id','source_unit_id','start_byte','end_byte','quotation']
        .some(key=>original[key]!==row[key])) {
        issues.push('EVIDENCE_IDENTITY_INVALID');continue;
      }
      const unit=sourceUnits.get(row.source_unit_id);
      if(row.document_id!==background.document_id||!allowedUnits.has(row.source_unit_id)
        ||!unit||unit.document_id!==row.document_id
        ||!Number.isSafeInteger(row.start_byte)||!Number.isSafeInteger(row.end_byte)
        ||row.start_byte<range.start_byte||row.end_byte>range.end_byte||row.end_byte<=row.start_byte
        ||row.start_byte<unit.start_byte||row.end_byte>unit.end_byte) {
        issues.push('EVIDENCE_OUTSIDE_BACKGROUND');continue;
      }
      if(typeof row.quotation!=='string'
        ||!Buffer.from(row.quotation,'utf8').equals(bytes.subarray(row.start_byte,row.end_byte))) {
        issues.push('EVIDENCE_BYTES_INVALID');
      }
    }
    const model=modelByRecord.get(record.record_id);
    const checks={structural:{state:issues.length?'FAIL':'PASS',issues:[...new Set(issues)]},
      model:{state:model?.state||'NOT_CHECKED',assessment_id:model?.assessment_id||null},
      human:{state:record.record_kind==='DRAFT_PROPOSAL'?'NOT_REVIEWED':'ACCEPTED',
        review_reference:record.record_kind==='DRAFT_PROPOSAL'?null:record.selected_revision_id}};
    const common={record_ref:ref(record),checks};
    if(issues.length)held.push(common);
    else included.push({...common,record:{...clone(record),evidence_span_ids:selected.ids,later_revisions:[]},
      history_reference:{source_account_id:sourceAccountId,record_ref:ref(record),
        has_later_revisions:record.later_revisions.length>0},selected_evidence_span_ids:selected.ids,
      authored_lineage:selected.lineage});
  }
  const selectedIds=new Set(included.flatMap(row=>row.selected_evidence_span_ids));
  const meetingPolicy=isDeepStrictEqual(snapshot.extraction_profile,
    require('../storylines/phase2-dedicated-meeting-owner-profile').DEDICATED_MEETING_OWNER_PROCESS_PROFILE)
    ?require('../storylines/meeting-reference-policy').dedicatedMeetingPolicyFromSnapshot(snapshot):null;
  const body={schema:'storylines-combined-fact-account/1.0.0',source_account_id:sourceAccountId,
    ...(meetingPolicy?{meeting_owner_policy_proof:meetingPolicy}:{}),
    source_binding:{analysis_snapshot_id:snapshotId,read_scope:clone(scope.read_scope),
      ...(meetingPolicy?{meeting_reference_policy:{version:meetingPolicy.version,proof_id:meetingPolicy.proof_id}}:{}),
      document_id:background.document_id,canonical_sha256:sha(bytes),background_range:clone(range),
      ...(verifiedBackground?{background_provenance:clone(verifiedBackground.provenance)}:{})},
    records:included,held_records:held,evidence_catalog:[...selectedIds].sort().map(id=>{
      const row=evidence.get(id);
      return {schema:row.schema,read_scope:clone(row.read_scope),evidence_span_id:id,
        document_id:row.document_id,source_unit_id:row.source_unit_id,start_byte:row.start_byte,
        end_byte:row.end_byte,quotation:row.quotation};
    }),coverage:{input_record_count:records.length,included_record_count:included.length,
      held_record_count:held.length,source_examination:'NOT_ESTABLISHED'}};
  return {...body,account_id:contentId('combined-fact-account',body)};
}

function resolveCombinedFact(account,{account_id,record_ref:reference}) {
  const {account_id:actual,...body}=account;
  if(actual!==account_id||contentId('combined-fact-account',body)!==actual)fail('ACCOUNT_VERSION_MISMATCH');
  const row=account.records.find(item=>isDeepStrictEqual(item.record_ref,reference));
  if(!row)fail('RECORD_REFERENCE_INVALID');
  return clone(row);
}

const createCombinedFactAccount=input=>createScopedCombinedFactAccount(input);
const createSupplementFactAccount=input=>createScopedCombinedFactAccount(input,'SUPPLEMENT_UPDATE');
module.exports={createCombinedFactAccount,createSupplementFactAccount,resolveCombinedFact};
