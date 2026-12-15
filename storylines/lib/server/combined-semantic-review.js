'use strict';

const {createHash}=require('node:crypto');
const {isDeepStrictEqual}=require('node:util');
const {contentId}=require('../storylines/phase0-analysis');
const {getProcessProfileDefinition}=require('../storylines/process-profile-runtime');
const {resolveCombinedFact}=require('./combined-fact-account');
const {verifyAutomatedSourceCorrectionModelRuns}=require('../storylines/automated-source-correction');

const SCHEMA='storylines-combined-semantic-review/1.0.0';
const sha=value=>createHash('sha256').update(value).digest('hex');
const clone=value=>structuredClone(value);
const localKey=ref=>`${ref.window_id}\0${ref.candidate_ref}`;
const fail=code=>{throw Error(`COMBINED_SEMANTIC_REVIEW_${code}`);};
const exact=(value,keys)=>value&&typeof value==='object'&&!Array.isArray(value)
  &&isDeepStrictEqual(Object.keys(value).sort(),[...keys].sort());

function assertAccounts(facts,source) {
  const {account_id,...body}=facts||{};
  if(!account_id||contentId('combined-fact-account',body)!==account_id)fail('FACT_ACCOUNT_INVALID');
  if(contentId('ordinary-chronological-account',source)!==facts.source_account_id)fail('SOURCE_ACCOUNT_MISMATCH');
}

function importCombinedSemanticReview({fact_account:facts,source_account:source,snapshot,
  canonical_bytes:bytes,artifact_bytes:artifactBytes,expected_artifact_sha256:expected,
  recorded_results:results}) {
  assertAccounts(facts,source);
  if(!Buffer.isBuffer(artifactBytes)||!/^[a-f0-9]{64}$/.test(expected||'')
    ||sha(artifactBytes)!==expected)fail('ARTIFACT_CHANGED');
  let artifact;
  try {artifact=JSON.parse(artifactBytes);}catch {fail('ARTIFACT_INVALID');}
  if(artifact.schema!=='proposed-source-semantic-holds/1'||artifact.fact_acceptance!==false
    ||artifact.human!==false||artifact.human_review_state!=='NOT_REVIEWED'
    ||artifact.authorship?.method!=='AGENT_AUTHORED'||artifact.authorship.model!==null
    ||artifact.authorship.model_run_id!==null||!Array.isArray(artifact.holds)
    ||!artifact.holds.length||!Array.isArray(artifact.record_bindings)
    ||!Array.isArray(artifact.result_files)||!Array.isArray(results))fail('ARTIFACT_INVALID');
  const {analysis_snapshot_id,...snapshotBody}=snapshot||{};
  if(analysis_snapshot_id!==facts.source_binding.analysis_snapshot_id
    ||contentId('analysis-snapshot',snapshotBody)!==analysis_snapshot_id)fail('SNAPSHOT_MISMATCH');
  if(!Buffer.isBuffer(bytes)||sha(bytes)!==facts.source_binding.canonical_sha256)fail('SOURCE_BYTES_MISMATCH');
  const allowed=new Set(facts.source_binding.background_range.source_unit_ids);
  const units=snapshot.source_units.filter(unit=>allowed.has(unit.source_unit_id))
    .sort((a,b)=>a.start_byte-b.start_byte);
  const range=facts.source_binding.background_range;
  if(units.length!==allowed.size||sha(bytes.subarray(range.start_byte,range.end_byte))!==range.text_sha256)fail('BACKGROUND_MISMATCH');
  function checkedEvidence(evidence) {
    if(!Array.isArray(evidence)||!evidence.length)fail('EVIDENCE_INVALID');
    return evidence.map(item=>{
      const unit=units[item.source_index];
      if(!Number.isSafeInteger(item.source_index)||!unit||unit.source_unit_id!==item.source_unit_id
        ||typeof item.quotation!=='string'||!item.quotation
        ||unit.start_byte<range.start_byte||unit.end_byte>range.end_byte
        ||!bytes.subarray(unit.start_byte,unit.end_byte).toString('utf8').includes(item.quotation))fail('EVIDENCE_INVALID');
      return clone(item);
    });
  }
  const files=new Map(),rawByLocal=new Map();
  for(const result of results) {
    const file=artifact.result_files.filter(row=>row.window_id===result.window_id);
    if(!exact(result,['window_id','bytes'])||!Buffer.isBuffer(result.bytes)
      ||files.has(result.window_id)||file.length!==1||sha(result.bytes)!==file[0].sha256)fail('RECORDED_RESULT_CHANGED');
    files.set(result.window_id,clone(file[0]));
    let parsed;
    try {parsed=JSON.parse(result.bytes);}catch {fail('RECORDED_RESULT_INVALID');}
    const groups=(parsed.expanded||parsed.output)?.group_outputs;
    if(!Array.isArray(groups))fail('RECORDED_RESULT_INVALID');
    for(const group of groups) {
      if(!Array.isArray(group.output?.candidates))fail('RECORDED_RESULT_INVALID');
      for(const raw of group.output.candidates) {
        const key=localKey({window_id:result.window_id,candidate_ref:raw.candidate_ref});
        if(rawByLocal.has(key))fail('RECORDED_REFERENCE_DUPLICATE');
        rawByLocal.set(key,{raw,structural_group_id:group.structural_group_id});
      }
    }
  }
  const profile=getProcessProfileDefinition(snapshot.extraction_profile),ids=new Set(),fields=new Set();
  const assessments=artifact.holds.map(hold=>{
    if(!hold.id||ids.has(hold.id)||!['CONFLICTING','UNRESOLVED'].includes(hold.state)
      ||typeof hold.issue!=='string'||!hold.issue.trim())fail('HOLD_INVALID');
    ids.add(hold.id);
    const key=localKey(hold.record||{}),saved=rawByLocal.get(key);
    const bindings=artifact.record_bindings.filter(row=>localKey(row)===key);
    if(!saved||bindings.length!==1)fail('RECORDED_BINDING_INVALID');
    const {raw,structural_group_id:groupId}=saved,binding=bindings[0];
    if(binding.original_candidate_sha256!==sha(JSON.stringify(raw))
      ||binding.structural_group_id!==groupId||binding.concept_id!==raw.concept_id
      ||binding.source_unit_id!==raw.source_unit_id)fail('RECORDED_BINDING_INVALID');
    const schema=profile.concepts[raw.concept_id]?.value_schema;
    if(!schema)fail('CONCEPT_INVALID');
    const valueFields=Object.entries(schema).filter(([,definition])=>
      !['reference','reference_array'].includes(definition.type)).map(([name])=>name);
    const candidates=snapshot.candidates.filter(candidate=>candidate.source_unit_id===raw.source_unit_id
      &&candidate.route_provenance?.structural_group_id===groupId&&candidate.concept_id===raw.concept_id
      &&candidate.evidence.quotation===raw.quotation
      &&valueFields.every(field=>isDeepStrictEqual(candidate.value[field],raw.value[field])));
    if(candidates.length!==1)fail('CANDIDATE_BINDING_AMBIGUOUS');
    const rows=facts.records.filter(row=>row.record_ref.record_kind==='DRAFT_PROPOSAL'
      &&row.record_ref.record_id===candidates[0].candidate_id);
    if(rows.length!==1)fail('SELECTED_RECORD_MISSING');
    const fact=resolveCombinedFact(facts,{account_id:facts.account_id,record_ref:rows[0].record_ref});
    if(hold.field!=='concept_id'&&!Object.hasOwn(schema,hold.field))fail('FIELD_INVALID');
    const observed=hold.field==='concept_id'?fact.record_ref.concept_id:fact.record.value[hold.field];
    if(!isDeepStrictEqual(observed,hold.observed_value))fail('SELECTED_VALUE_CHANGED');
    if(binding.selected_repair_dependencies?.length
      ||!valueFields.every(field=>isDeepStrictEqual(fact.record.value[field],raw.value[field])))fail('SELECTED_RECORD_CHANGED');
    const fieldKey=`${fact.record_ref.record_id}\0${hold.field}`;
    if(fields.has(fieldKey))fail('FIELD_DUPLICATE');
    fields.add(fieldKey);
    const evidence=checkedEvidence(hold.evidence);
    if(!evidence.some(item=>item.source_unit_id===raw.source_unit_id))fail('PRIMARY_EVIDENCE_MISSING');
    const body={source_account_id:facts.source_account_id,fact_account_id:facts.account_id,
      record_ref:clone(fact.record_ref),field:hold.field,state:hold.state,observed_value:clone(observed),
      selected_value_id:contentId('combined-semantic-selected-value',fact.record.value),
      evidence,issue:hold.issue,scope:hold.scope,recorded_hold_id:hold.id,
      recorded_local_ref:clone(hold.record),artifact_sha256:expected,
      recorded_result_sha256:files.get(hold.record.window_id).sha256};
    return {...body,assessment_id:contentId('combined-recorded-semantic-assessment',body)};
  });
  const body={schema:SCHEMA,fact_account_id:facts.account_id,source_account_id:facts.source_account_id,
    artifact_sha256:expected,assessments,authorship:clone(artifact.authorship),
    human_review_state:'NOT_REVIEWED',fact_acceptance:false,provider_calls:0};
  return {...body,review_id:contentId('combined-semantic-review',body)};
}

function assertReview(facts,source,review) {
  assertAccounts(facts,source);
  const {review_id,...body}=review||{};
  if(body.schema!==SCHEMA||review_id!==contentId('combined-semantic-review',body)
    ||body.fact_account_id!==facts.account_id||body.source_account_id!==facts.source_account_id
    ||body.human_review_state!=='NOT_REVIEWED'||body.fact_acceptance!==false||body.provider_calls!==0)fail('REVIEW_VERSION_MISMATCH');
  for(const assessment of body.assessments) {
    const {assessment_id,...assessed}=assessment;
    const fact=resolveCombinedFact(facts,{account_id:facts.account_id,record_ref:assessment.record_ref});
    if(assessment_id!==contentId('combined-recorded-semantic-assessment',assessed)
      ||assessment.fact_account_id!==facts.account_id||assessment.source_account_id!==facts.source_account_id
      ||!['CONFLICTING','UNRESOLVED'].includes(assessment.state)
      ||(assessment.field!=='concept_id'&&!Object.hasOwn(fact.record.value,assessment.field))
      ||!isDeepStrictEqual(assessment.observed_value,assessment.field==='concept_id'?fact.record_ref.concept_id:fact.record.value[assessment.field])
      ||assessment.selected_value_id!==contentId('combined-semantic-selected-value',fact.record.value))fail('ASSESSMENT_CHANGED');
  }
}

function importCombinedRecordedCorrectionHolds({fact_account:facts,source_account:source,snapshot,
  canonical_bytes:bytes,recorded_model_runs:modelRuns,selected_correction_holds:selections,prior_review:prior=null}) {
  assertAccounts(facts,source);
  if(snapshot?.analysis_snapshot_id!==facts.source_binding.analysis_snapshot_id
    ||source.analysis_snapshot_id!==snapshot.analysis_snapshot_id)fail('SNAPSHOT_MISMATCH');
  verifyAutomatedSourceCorrectionModelRuns(snapshot,modelRuns);
  const range=facts.source_binding.background_range;
  if(!Buffer.isBuffer(bytes)||sha(bytes)!==facts.source_binding.canonical_sha256
    ||sha(bytes.subarray(range.start_byte,range.end_byte))!==range.text_sha256)fail('SOURCE_BYTES_MISMATCH');
  if(!Array.isArray(selections)||!selections.length)fail('CORRECTION_HOLD_SELECTION_INVALID');
  if(prior)assertReview(facts,source,prior);
  const assessments=clone(prior?.assessments||[]),fields=new Set(assessments.map(row=>`${row.record_ref.record_id}\0${row.field}`));
  for(const selection of selections) {
    if(!exact(selection,['record_ref','automated_source_correction_id']))fail('CORRECTION_HOLD_SELECTION_INVALID');
    const fact=resolveCombinedFact(facts,{account_id:facts.account_id,record_ref:selection.record_ref});
    const reference=fact.record_ref,revision=snapshot.revisions.find(row=>row.revision_id===reference.selected_revision_id),
      candidate=snapshot.candidates.find(row=>row.candidate_id===reference.record_id),
      correction=snapshot.automated_source_corrections.find(row=>row.automated_source_correction_id===selection.automated_source_correction_id);
    if(reference.record_kind!=='DRAFT_PROPOSAL'||!revision||!candidate||!correction
      ||revision.candidate_id!==reference.record_id||revision.occurrence_id!==reference.occurrence_id
      ||candidate.concept_id!==reference.concept_id||!isDeepStrictEqual(revision.proposed_value,fact.record.value)
      ||!revision.automated_source_correction_id||correction.status!=='UNRESOLVED'
      ||correction.candidate_id!==reference.record_id||correction.prior_revision_id!==revision.prior_revision_id
      ||correction.producer_model_run_id!==revision.producer_model_run_id
      ||!Object.hasOwn(fact.record.value,correction.field)
      ||!isDeepStrictEqual(fact.record.value[correction.field],correction.expected_value))fail('CORRECTION_HOLD_BINDING_INVALID');
    const key=`${reference.record_id}\0${correction.field}`;
    if(fields.has(key))fail('FIELD_DUPLICATE');fields.add(key);
    const evidence=correction.evidence.map(item=>{
      const index=range.source_unit_ids.indexOf(item.source_unit_id),unit=snapshot.source_units.find(row=>row.source_unit_id===item.source_unit_id);
      if(index<0||!unit||unit.document_id!==facts.source_binding.document_id||unit.start_byte<range.start_byte||unit.end_byte>range.end_byte
        ||!Buffer.from(unit.text).equals(bytes.subarray(unit.start_byte,unit.end_byte))
        ||item.document_id!==facts.source_binding.document_id||item.start_byte<unit.start_byte||item.end_byte>unit.end_byte
        ||!Buffer.from(item.quotation).equals(bytes.subarray(item.start_byte,item.end_byte))
        ||!fact.selected_evidence_span_ids.includes(item.evidence_span_id))fail('EVIDENCE_INVALID');
      return {source_index:index,source_unit_id:item.source_unit_id,quotation:item.quotation};
    });
    const run=modelRuns.find(row=>row.model_run_id===correction.producer_model_run_id);
    const body={source_account_id:facts.source_account_id,fact_account_id:facts.account_id,record_ref:clone(reference),
      field:correction.field,state:'UNRESOLVED',observed_value:clone(correction.expected_value),
      selected_value_id:contentId('combined-semantic-selected-value',fact.record.value),evidence,issue:correction.reason,scope:'FIELD_ONLY',
      recorded_correction_provenance:{analysis_snapshot_id:snapshot.analysis_snapshot_id,
        automated_source_correction_id:correction.automated_source_correction_id,producer_model_run_id:run.model_run_id,
        model_request_digest:run.request_digest,model_response_digest:run.response_digest,
        prior_revision_id:revision.prior_revision_id,selected_revision_id:revision.revision_id,
        correction:clone(correction),recorded_response_parameters:clone(run.response.parameters)}};
    assessments.push({...body,assessment_id:contentId('combined-recorded-semantic-assessment',body)});
  }
  const {review_id:priorId,...previous}=prior||{};
  const body={...clone(previous),schema:SCHEMA,fact_account_id:facts.account_id,source_account_id:facts.source_account_id,assessments,
    recorded_correction_imports:[...(previous.recorded_correction_imports||[]),{
      prior_review_id:priorId||null,analysis_snapshot_id:snapshot.analysis_snapshot_id,selected_correction_holds:clone(selections),
      method:'VERIFIED_RECORDED_UNRESOLVED_OPERATIONS',source_semantics:'RECORDED_UNRESOLVED_NOT_AFFIRMATIVE_SUPPORT'}],
    human_review_state:'NOT_REVIEWED',fact_acceptance:false,provider_calls:0};
  const review={...body,review_id:contentId('combined-semantic-review',body)};
  assertReview(facts,source,review);return review;
}

function semanticFields(fact,review) {
  const reference=fact.record_ref;
  const holds=review.assessments.filter(row=>isDeepStrictEqual(row.record_ref,reference));
  const value=clone(fact.record.value);
  for(const hold of holds)if(hold.field!=='concept_id')value[hold.field]=null;
  const eligible=fact.checks.structural.state==='PASS'
    &&!['CONFLICTING','UNRESOLVED'].includes(fact.checks.model.state)
    &&!holds.some(row=>row.field==='concept_id');
  return {review_id:review.review_id,record_ref:clone(reference),coded_search_eligible:eligible,
    safe_value:value,held_fields:holds.map(row=>({field:row.field,state:row.state,assessment_id:row.assessment_id})),
    inspection_reference:clone(fact.history_reference)};
}

function resolveCombinedSemanticFields({fact_account:facts,source_account:source,review,record_ref:reference}) {
  assertReview(facts,source,review);
  return semanticFields(resolveCombinedFact(facts,{account_id:facts.account_id,record_ref:reference}),review);
}

function projectCombinedSemanticFacts({fact_account:facts,source_account:source,review,expected_review_id:expected}) {
  if(expected!==review?.review_id)fail('SEARCH_VERSION_MISMATCH');
  assertReview(facts,source,review);
  const rows=facts.records.map(fact=>semanticFields(fact,review));
  return {review_id:review.review_id,fact_account_id:facts.account_id,source_account_id:facts.source_account_id,
    search_version:contentId('combined-semantic-search-version',{review_id:review.review_id,fact_account_id:facts.account_id}),
    records:rows.filter(row=>row.coded_search_eligible),
    excluded_records:rows.filter(row=>!row.coded_search_eligible)};
}

module.exports={SCHEMA,importCombinedSemanticReview,importCombinedRecordedCorrectionHolds,resolveCombinedSemanticFields,projectCombinedSemanticFacts};
