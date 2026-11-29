'use strict';
const {contentId}=require('./phase0-analysis');
const exact=(value,keys)=>value&&typeof value==='object'&&!Array.isArray(value)
  &&Object.keys(value).sort().join('|')===[...keys].sort().join('|');
const fail=reason=>{throw Error(`SELECTED_REFERENCE_INDEX_${reason}`);};
const unresolved=reason=>({state:'UNRESOLVED',reason});

function createSelectedReferenceResolver(account,{draft_correction_input=null}={}){
  const {account_id,...body}=account||{};
  if(!account_id||account_id!==contentId('combined-fact-account',body))fail('ACCOUNT_INVALID');
  if(!Array.isArray(body.records)||!Array.isArray(body.held_records)||!Array.isArray(body.evidence_catalog))fail('INPUT_INVALID');
  const evidence=new Map(),records=new Map(),byEvidence=new Map(),held=new Set();
  for(const row of body.evidence_catalog){
    if(!/^evidence-span:[a-f0-9]{64}$/.test(row?.evidence_span_id||'')
      ||!/^[a-f0-9]{64}$/.test(row.document_id||'')||!/^source-unit:[a-f0-9]{64}$/.test(row.source_unit_id||'')
      ||evidence.has(row.evidence_span_id))fail('EVIDENCE_INVALID');
    evidence.set(row.evidence_span_id,{evidence_span_id:row.evidence_span_id,document_id:row.document_id,source_unit_id:row.source_unit_id});
  }
  for(const row of body.held_records){
    const id=row?.record_ref?.record_id;
    if(typeof id!=='string'||!id||held.has(id))fail('HELD_RECORD_INVALID');
    held.add(id);
  }
  for(const row of body.records){
    const ref=row?.record_ref,ids=row?.selected_evidence_span_ids;
    if(!ref||typeof ref.record_id!=='string'||!ref.record_id||typeof ref.concept_id!=='string'
      ||!ref.concept_id||records.has(ref.record_id)||held.has(ref.record_id)
      ||row.record?.record_id!==ref.record_id||row.record.concept_id!==ref.concept_id
      ||row.record.selected_revision_id!==ref.selected_revision_id
      ||!Array.isArray(ids)||!ids.length||new Set(ids).size!==ids.length||ids.some(id=>!evidence.has(id)))fail('RECORD_INVALID');
    const state=row.checks?.structural?.state==='PASS'
      &&['SUPPORTED','NOT_CHECKED'].includes(row.checks?.model?.state)?'SELECTED':'HELD';
    const selected={record_ref:structuredClone(ref),evidence_ids:new Set(ids),state};
    records.set(ref.record_id,selected);
    for(const id of ids){const key=`${ref.concept_id}\0${id}`;const matches=byEvidence.get(key)||[];
      matches.push(selected);byEvidence.set(key,matches);}
  }
  const aliases=new Map();
  if(draft_correction_input!==null){
    const verified=require('../server/draft-correction-selection').verifiedDraftCorrectionAliases(account,draft_correction_input);
    for(const row of verified){
      if(records.has(row.original_record_id)||aliases.has(row.original_record_id))fail('ALIAS_CONFLICT');
      const selected=records.get(row.selected_record_id);
      if(!selected||selected.record_ref.concept_id!==row.concept_id)fail('ALIAS_TARGET_INVALID');
      aliases.set(row.original_record_id,{selected,evidence_ids:new Set(row.evidence_span_ids)});
    }
  }
  return function resolve(reference,expectedConcept){
    const sourceKeys=['kind','concept_id','evidence_span_id'];
    const candidate=reference?.kind==='CANDIDATE'&&exact(reference,[...sourceKeys,'candidate_id']);
    const short=reference?.kind==='SOURCE_ANCHOR'&&exact(reference,sourceKeys);
    const located=reference?.kind==='SOURCE_ANCHOR'&&exact(reference,[...sourceKeys,'document_id','source_unit_id']);
    if(!candidate&&!short&&!located)return unresolved('REFERENCE_SHAPE_INVALID');
    if(typeof expectedConcept!=='string'||!expectedConcept||reference.concept_id!==expectedConcept)return unresolved('CONCEPT_MISMATCH');
    const span=evidence.get(reference.evidence_span_id);
    if(!span)return unresolved('EVIDENCE_NOT_SELECTED');
    if(located&&(reference.document_id!==span.document_id||reference.source_unit_id!==span.source_unit_id))return unresolved('SOURCE_BINDING_MISMATCH');
    if(candidate&&held.has(reference.candidate_id))return unresolved('TARGET_HELD');
    const alias=candidate?aliases.get(reference.candidate_id):null;
    if(alias&&!alias.evidence_ids.has(reference.evidence_span_id))return unresolved('ALIAS_EVIDENCE_MISMATCH');
    const matches=candidate?[records.get(reference.candidate_id)||alias?.selected].filter(Boolean):byEvidence.get(`${expectedConcept}\0${reference.evidence_span_id}`)||[];
    if(!matches.length)return unresolved('TARGET_NOT_SELECTED');
    if(matches.length!==1)return unresolved('AMBIGUOUS_TARGET');
    const target=matches[0];
    if(target.state==='HELD')return unresolved('TARGET_HELD');
    if(target.record_ref.concept_id!==expectedConcept||!target.evidence_ids.has(reference.evidence_span_id))return unresolved('TARGET_EVIDENCE_MISMATCH');
    return {state:'RESOLVED',record_ref:structuredClone(target.record_ref),evidence:{...span}};
  };
}
module.exports={createSelectedReferenceResolver};
