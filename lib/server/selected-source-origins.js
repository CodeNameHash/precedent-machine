'use strict';
const {isDeepStrictEqual:equal}=require('node:util');
const {contentId}=require('../storylines/phase0-analysis');

function selectedSourceOrigins({snapshot,fact_account:facts,draft_correction_input=null}) {
  const fail=()=>{throw Error('SELECTED_SOURCE_ORIGIN_BINDING_INVALID');};
  if(facts?.source_binding?.source_collection){
    if(draft_correction_input!==null||!Array.isArray(snapshot))fail();
    const {componentFactAccounts,selectedSourceIds}=require('./combined-source-collection');
    const components=componentFactAccounts(facts);if(snapshot.length!==components.length)fail();
    const byUnit=new Map(selectedSourceIds(facts.source_binding).map((id,index)=>[id,index]));
    const children=components.map((component,index)=>selectedSourceOrigins({snapshot:snapshot[index],fact_account:component}));
    const body={schema:'selected-source-origins/1',analysis_snapshot_id:facts.source_binding.analysis_snapshot_id,
      analysis_snapshot_ids:snapshot.map(row=>row.analysis_snapshot_id),fact_account_id:facts.account_id,
      rows:children.flatMap(child=>child.rows.map(row=>({...row,source_index:byUnit.get(row.source_unit_id)}))),
      unresolved:children.flatMap(child=>child.unresolved),purpose:'DISPLAY_ORDER_ONLY',fact_acceptance:false};
    return {...body,origin_id:contentId('selected-source-origins',body)};
  }
  const {analysis_snapshot_id:snapshotId,...snapshotBody}=snapshot||{};
  const {account_id:accountId,...factBody}=facts||{};
  if(contentId('analysis-snapshot',snapshotBody)!==snapshotId
    ||contentId('combined-fact-account',factBody)!==accountId
    ||facts.source_binding.analysis_snapshot_id!==snapshotId)fail();
  let corrected=new Map();
  if(draft_correction_input!==null){
    const applied=require('./draft-correction-selection').verifiedDraftCorrectionApplication(facts,draft_correction_input);
    if(applied.selections.some(selection=>selection.base_analysis_snapshot_id!==snapshotId))fail();
    corrected=new Map(applied.fact_account.records.filter(row=>row.draft_correction_lineage)
      .map(row=>[row.record_ref.record_id,row.draft_correction_lineage.verified_primary_source]));
  }
  const candidates=new Map(snapshot.candidates.map(row=>[row.candidate_id,row]));
  const revisions=new Map(snapshot.revisions.map(row=>[row.revision_id,row]));
  const evidenceById=new Map(facts.evidence_catalog.map(row=>[row.evidence_span_id,row]));
  const unitIndices=new Map(facts.source_binding.background_range.source_unit_ids.map((id,index)=>[id,index]));
  if(candidates.size!==snapshot.candidates.length||revisions.size!==snapshot.revisions.length
    ||evidenceById.size!==facts.evidence_catalog.length)fail();
  const rows=[],unresolved=[];
  for(const selected of facts.records){
    const ref=selected.record_ref;
    if(corrected.has(ref.record_id)){
      const proof=corrected.get(ref.record_id),evidence=evidenceById.get(proof.evidence_span_id);
      if(!evidence||!selected.selected_evidence_span_ids.includes(proof.evidence_span_id)
        ||['document_id','source_unit_id','start_byte','end_byte','quotation'].some(key=>evidence[key]!==proof[key]))fail();
      const index=unitIndices.get(proof.source_unit_id);if(index===undefined)fail();
      rows.push({record_ref:structuredClone(ref),evidence_span_id:proof.evidence_span_id,
        source_unit_id:proof.source_unit_id,source_index:index,start_byte:proof.start_byte});continue;
    }
    const candidate=candidates.get(ref.record_id);
    const revision=revisions.get(ref.selected_revision_id);
    if(ref.record_kind!=='DRAFT_PROPOSAL'||!candidate||!revision
      ||!equal(candidate.value,selected.record.value)
      ||revision.producer_model_run_id!==candidate.producer_model_run_id){
      unresolved.push({record_ref:structuredClone(ref),reason:'ORIGINAL_VALUE_NOT_SELECTED'});continue;
    }
    if(revision.candidate_id!==candidate.candidate_id||revision.occurrence_id!==ref.occurrence_id
      ||candidate.concept_id!==ref.concept_id||!equal(revision.proposed_value,selected.record.value))fail();
    const primary=candidate.evidence;
    const evidence=evidenceById.get(primary?.evidence_span_id);
    if(!evidence||!selected.selected_evidence_span_ids.includes(evidence.evidence_span_id)
      ||evidence.document_id!==candidate.document_id||evidence.source_unit_id!==candidate.source_unit_id
      ||evidence.start_byte!==primary.start_byte||evidence.end_byte!==primary.end_byte
      ||evidence.quotation!==primary.quotation)fail();
    const index=unitIndices.get(candidate.source_unit_id);
    if(index===undefined)fail();
    rows.push({record_ref:structuredClone(ref),evidence_span_id:evidence.evidence_span_id,
      source_unit_id:candidate.source_unit_id,source_index:index,start_byte:evidence.start_byte});
  }
  const body={schema:'selected-source-origins/1',analysis_snapshot_id:snapshotId,fact_account_id:accountId,
    rows,unresolved,purpose:'DISPLAY_ORDER_ONLY',fact_acceptance:false};
  return {...body,origin_id:contentId('selected-source-origins',body)};
}
module.exports={selectedSourceOrigins};
