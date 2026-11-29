'use strict';
const {isDeepStrictEqual:equal}=require('node:util');
const {contentId}=require('../storylines/phase0-analysis');
const {prepareCombinedEvents}=require('./combined-event-preparation');
const {encodeCombinedModelReferences}=require('./combined-model-reference-codec');
const {createSelectedReferenceResolver}=require('../storylines/selected-reference-resolver');
const clone=value=>structuredClone(value);
const size=value=>Buffer.byteLength(JSON.stringify(value));
const fail=code=>{throw Error('COMBINED_GROUPING_PLAN_'+code);};
const DEFAULT_LIMITS={max_owned_source_units:8,max_owned_records:32,max_model_request_bytes:120000};
function prepareCombinedGroupingPlan({fact_account:facts,source_account:source,source_units:units,record_origins:origins,
  structural_groups:structures,unresolved_references:unresolved=[],source_outline:outline=null,limits=DEFAULT_LIMITS,draft_correction_input=null}) {
  if(draft_correction_input!==null)draft_correction_input=require('./draft-correction-selection').createDraftCorrectionContext(draft_correction_input);
  const typed=prepareCombinedEvents({fact_account:facts,source_account:source,draft_correction_input});
  const resolve=draft_correction_input===null?null:createSelectedReferenceResolver(facts,{draft_correction_input});
  if(!Array.isArray(units)||!units.length||!Array.isArray(origins)||!Array.isArray(structures)||!Array.isArray(unresolved)
    ||!equal(Object.keys(limits).sort(),Object.keys(DEFAULT_LIMITS).sort())||Object.values(limits).some(n=>!Number.isSafeInteger(n)||n<1))fail('INPUT_INVALID');
  const byUnit=new Map(),byIndex=new Map();
  for(const unit of units) {
    if(!Number.isSafeInteger(unit.index)||unit.index<0||typeof unit.source_unit_id!=='string'||typeof unit.text!=='string'
      ||byUnit.has(unit.source_unit_id)||byIndex.has(unit.index))fail('SOURCE_INVALID');
    byUnit.set(unit.source_unit_id,unit);byIndex.set(unit.index,unit);
  }
  if(facts.source_binding.background_range&&!equal([...byUnit.keys()],require('./combined-source-collection').selectedSourceIds(facts.source_binding)))fail('SOURCE_SCOPE_CHANGED');
  const records=new Map(facts.records.map(r=>[r.record_ref.record_id,r])),evidence=new Map(facts.evidence_catalog.map(e=>[e.evidence_span_id,e]));
  const originMap=new Map(),recordUnits=new Map();
  for(const origin of origins) {
    const row=records.get(origin.record_ref?.record_id);
    if(!row||!equal(row.record_ref,origin.record_ref)||originMap.has(row.record_ref.record_id)||!byUnit.has(origin.source_unit_id))fail('ORIGIN_INVALID');
    originMap.set(row.record_ref.record_id,origin.source_unit_id);
  }
  if(originMap.size!==records.size)fail('ORIGIN_COVERAGE_INVALID');
  for(const row of records.values()) {
    const sourceIds=new Set();
    for(const id of row.selected_evidence_span_ids) {
      const e=evidence.get(id),unit=byUnit.get(e?.source_unit_id);
      if(!unit||typeof e.quotation!=='string'||!unit.text.includes(e.quotation))fail('EVIDENCE_INVALID');sourceIds.add(unit.source_unit_id);
    }
    if(!sourceIds.has(originMap.get(row.record_ref.record_id)))fail('ORIGIN_NOT_IN_SELECTED_SOURCE');recordUnits.set(row.record_ref.record_id,sourceIds);
  }
  const outlineRows=outline?.events||[];
  if(!Array.isArray(outlineRows)||outlineRows.some(e=>typeof e.id!=='string'||!Array.isArray(e.source_units)||!e.source_units.length
    ||e.source_units.some(i=>!byIndex.has(i))))fail('OUTLINE_INVALID');
  const parent=new Map(units.map(u=>[u.source_unit_id,u.source_unit_id]));
  function root(id){while(parent.get(id)!==id)id=parent.get(id);return id;}
  function join(a,b){const ra=root(a),rb=root(b);if(ra!==rb)parent.set(rb,ra);}
  const structureByUnit=new Map(),structureById=new Map();
  for(const group of structures) {
    const ids=group.members.map(m=>m.source_unit_id);
    if(!ids.length||ids.some(id=>!byUnit.has(id))||structureById.has(group.structural_group_id))fail('STRUCTURE_INVALID');
    structureById.set(group.structural_group_id,ids);
    for(const id of ids){if(structureByUnit.has(id))fail('STRUCTURE_DUPLICATE');structureByUnit.set(id,ids);join(ids[0],id);}
  }
  if(structureByUnit.size!==units.length)fail('STRUCTURE_COVERAGE_INVALID');
  for(const proof of typed.typed_membership_proofs)join(originMap.get(proof.anchor.record_ref.record_id),originMap.get(proof.member.record_ref.record_id));
  const structuralComponentCount=new Set(units.map(u=>root(u.source_unit_id))).size;
  // A review packet may contain several events. Keeping adjacent source spans together asserts no ownership.
  for(const event of outlineRows) {
    const indices=[...new Set(event.source_units)].sort((a,b)=>a-b);
    if(indices.length>1&&indices.every((n,i)=>i===0||n===indices[i-1]+1))for(const i of indices)join(byIndex.get(indices[0]).source_unit_id,byIndex.get(i).source_unit_id);
  }
  const nodes=new Map();for(const unit of units){const key=root(unit.source_unit_id);if(!nodes.has(key))nodes.set(key,[]);nodes.get(key).push(unit.source_unit_id);}
  const components=[...nodes.values()].map(ids=>({source_unit_ids:ids.sort((a,b)=>byUnit.get(a).index-byUnit.get(b).index),
    record_ids:[...records.keys()].filter(id=>ids.includes(originMap.get(id)))})).sort((a,b)=>byUnit.get(a.source_unit_ids[0]).index-byUnit.get(b.source_unit_ids[0]).index);
  const issuesByRecord=new Map(),unboundIssues=[];
  for(const issue of unresolved) {
    if(issue.state!=='UNRESOLVED')continue;
    const record=records.get(issue.related_candidate_id),unit=byUnit.get(issue.source_unit_id);
    if(!unit||typeof issue.reference_text!=='string'||!issue.reference_text.trim()
      ||!issue.evidence||!unit.text.includes(issue.evidence.quotation))fail('UNRESOLVED_SOURCE_INVALID');
    const row={unresolved_reference_id:issue.unresolved_reference_id,reference_text:issue.reference_text,
      source_unit_id:issue.source_unit_id,evidence_span_id:issue.evidence_span_id,quotation:issue.evidence.quotation,
      related_record_ref:record?clone(record.record_ref):null,
      current_selected_evidence:!!record&&record.selected_evidence_span_ids.includes(issue.evidence_span_id),
      state:'RECORDED_UNRESOLVED_REQUIRES_SOURCE_CHECK',reference_list_complete:false};
    if(!record){unboundIssues.push(row);continue;}
    const id=record.record_ref.record_id;if(!issuesByRecord.has(id))issuesByRecord.set(id,[]);issuesByRecord.get(id).push(row);
  }
  const typedOwners=new Map(typed.typed_membership_proofs.map(p=>[p.member.record_ref.record_id,p.anchor.record_ref.record_id]));
  const relatedByRecord=new Map();
  function references(value,found=[]) {
    if(!value||typeof value!=='object')return found;
    if(['CANDIDATE','SOURCE_ANCHOR'].includes(value.kind)){found.push(value);return found;}
    Object.values(value).forEach(child=>references(child,found));return found;
  }
  for(const row of records.values()) {
    const targets=new Set();
    for(const ref of references(row.record.value)) {
      if(resolve){const selected=resolve(ref,ref.concept_id);if(selected.state==='RESOLVED')targets.add(selected.record_ref.record_id);continue;}
      for(const target of records.values())if(target.record_ref.concept_id===ref.concept_id
      &&target.selected_evidence_span_ids.includes(ref.evidence_span_id)&&(ref.kind==='SOURCE_ANCHOR'||target.record_ref.record_id===ref.candidate_id))targets.add(target.record_ref.record_id);
    }
    for(const issue of issuesByRecord.get(row.record_ref.record_id)||[]) {
      for(const target of records.values())for(const field of ['proposal_label','label']) {
        const label=target.record.value[field];
        if(typeof label==='string'&&label.length>=12&&issue.reference_text.includes(label))targets.add(target.record_ref.record_id);
      }
    }
    relatedByRecord.set(row.record_ref.record_id,targets);
  }
  function packet(parts) {
    const ownedUnits=new Set(parts.flatMap(p=>p.source_unit_ids)),owned=new Set(parts.flatMap(p=>p.record_ids)),context=new Set(),sources=new Set(ownedUnits);
    for(const id of owned)for(const target of relatedByRecord.get(id)||[])if(!owned.has(target))context.add(target);
    for(const id of [...owned,...context])for(const unit of recordUnits.get(id))sources.add(unit);
    for(const row of outlineRows)if(row.source_units.some(i=>ownedUnits.has(byIndex.get(i).source_unit_id)))row.source_units.forEach(i=>sources.add(byIndex.get(i).source_unit_id));
    for(const id of [...owned,...context])for(const issue of issuesByRecord.get(id)||[]) {
      sources.add(issue.source_unit_id);
      for(const match of issue.reference_text.matchAll(/structural-group:[a-f0-9]{64}/g))for(const unit of structureById.get(match[0])||[])sources.add(unit);
    }
    for(const id of [...sources])for(const member of structureByUnit.get(id))sources.add(member);
    for(const id of records.keys())if(!owned.has(id)&&sources.has(originMap.get(id)))context.add(id);
    for(const id of context)for(const unit of recordUnits.get(id))sources.add(unit);
    for(const id of [...sources])for(const member of structureByUnit.get(id))sources.add(member);
    const selected=[...owned,...context].map(id=>records.get(id));
    const evidenceIds=new Set(selected.flatMap(r=>r.selected_evidence_span_ids));
    const input={schema:'combined-grouping-planned-source-packet/1',fact_account_id:facts.account_id,source_account_id:facts.source_account_id,
      scope:'SOURCE_GROUPING_AND_REFERENCE_RESOLUTION_PREPARATION_ONLY',
      owned_record_ids:[...owned],context_only_record_ids:[...context],
      records:selected.map(row=>({record_ref:clone(row.record_ref),value:clone(row.record.value),selected_evidence_span_ids:clone(row.selected_evidence_span_ids),
        role:owned.has(row.record_ref.record_id)?'OWNED_FOR_REVIEW':'CONTEXT_ONLY_NO_OWNERSHIP_OUTPUT',
        typed_owner_record_id:typedOwners.get(row.record_ref.record_id)||null,
        reference_completeness:issuesByRecord.has(row.record_ref.record_id)?'RECORDED_UNRESOLVED_NOT_COMPLETE':'NOT_ASSERTED'})),
      source_units:[...sources].map(id=>clone(byUnit.get(id))).sort((a,b)=>a.index-b.index),evidence:[...evidenceIds].map(id=>clone(evidence.get(id))),
      unresolved_references:selected.flatMap(row=>clone(issuesByRecord.get(row.record_ref.record_id)||[])),
      unbound_reference_issues:unboundIssues.filter(issue=>sources.has(issue.source_unit_id)).map(issue=>({...clone(issue),
        role:ownedUnits.has(issue.source_unit_id)?'OWNED_SOURCE_ISSUE_FOR_REVIEW':'CONTEXT_ONLY_SOURCE_ISSUE'})),
      rules:['Context candidates are not proved relations or owners. Resolve them from full source.',
        'Several independent events may occur inside one review packet. Its boundary does not establish grouping.',
        'Do not treat a selected partial reference list as complete when a recorded unresolved reference remains.',
        'Do not change typed ownership without an explicit unresolved conflict. Separate records can share a source passage.',
        'This is a prepared data packet, not an authorised model invocation or accepted grouping.'],fact_acceptance:false};
    const modelBytes=size(encodeCombinedModelReferences(input).model_request);
    return {input,owned_source_indices:[...ownedUnits].map(id=>byUnit.get(id).index).sort((a,b)=>a-b),
      component_count:parts.length,owned_record_count:owned.size,context_record_count:context.size,source_count:sources.size,
      source_bytes:input.source_units.reduce((n,u)=>n+Buffer.byteLength(u.text),0),input_bytes:size(input),model_input_bytes:modelBytes};
  }
  const packets=[];let pending=[];
  const exceeds=p=>p.owned_source_indices.length>limits.max_owned_source_units||p.owned_record_count>limits.max_owned_records||p.model_input_bytes>limits.max_model_request_bytes;
  for(const component of components) {
    if(pending.length&&exceeds(packet([...pending,component]))){packets.push(packet(pending));pending=[];}pending.push(component);
  }
  if(pending.length)packets.push(packet(pending));
  for(const p of packets){p.state=exceeds(p)?'BLOCKED_UNSPLITTABLE_SOURCE_COMPONENT':'PREPARED_NOT_AUTHORISED';p.packet_id=contentId('combined-grouping-planned-packet',p);}
  const ownedIds=packets.flatMap(p=>p.input.owned_record_ids),ownedIndices=packets.flatMap(p=>p.owned_source_indices);
  if(ownedIds.length!==records.size||new Set(ownedIds).size!==records.size||ownedIndices.length!==units.length||new Set(ownedIndices).size!==units.length)fail('COVERAGE_INVALID');
  const dispositions=new Map(typed.record_dispositions.map(r=>[r.record_ref.record_id,r]));
  const diagnostics={outline_kind:'ORIGINAL_SOURCE_LED_DIAGNOSTIC_ONLY',outline_event_count:outlineRows.length,
    outline_events:outlineRows.map(e=>({outline_id:e.id,source_indices:clone(e.source_units),
      possible_record_ids:[...records.keys()].filter(id=>e.source_units.includes(byUnit.get(originMap.get(id)).index)),
      packet_ids:packets.filter(p=>p.owned_source_indices.some(i=>e.source_units.includes(i))).map(p=>p.packet_id),relationship_state:'SOURCE_OVERLAP_ONLY_NOT_IDENTITY'})),
    independent_source_components:components.map(c=>({source_indices:c.source_unit_ids.map(id=>byUnit.get(id).index),record_ids:c.record_ids,
      basis:'SOURCE_FRAGMENT_TYPED_LINK_OR_CONTIGUOUS_SOURCE_OUTLINE_SCOPE_NOT_EVENT_MEMBERSHIP',
      unresolved_record_ids:c.record_ids.filter(id=>dispositions.get(id)?.state==='UNASSIGNED'),
      recorded_reference_issue_ids:c.record_ids.flatMap(id=>(issuesByRecord.get(id)||[]).map(i=>i.unresolved_reference_id))})),
    unbound_recorded_reference_issues:unboundIssues};
  const body={schema:'combined-event-grouping-plan/1',fact_account_id:facts.account_id,source_account_id:facts.source_account_id,
    typed_preparation_id:typed.preparation_id,limits:clone(limits),coverage:{...typed.coverage,source_unit_count:units.length,
      structural_component_count:structuralComponentCount,source_component_count:components.length,packet_count:packets.length,blocked_packet_count:packets.filter(p=>p.state.startsWith('BLOCKED')).length,
      recorded_unresolved_reference_count:[...issuesByRecord.values()].reduce((n,a)=>n+a.length,0),records_with_unresolved_references:issuesByRecord.size,
      unbound_unresolved_reference_count:unboundIssues.length,max_model_input_bytes:Math.max(...packets.map(p=>p.model_input_bytes))},
    packets,diagnostics,provider_calls:0,human_review:'NOT_REVIEWED',fact_acceptance:false};
  return {...body,plan_id:contentId('combined-event-grouping-plan',body)};
}
function approveOversizeSourceComponents(plan,approved) {
  if(!Array.isArray(approved)||approved.some(indices=>!Array.isArray(indices)||!indices.length
    ||indices.some((n,i)=>!Number.isSafeInteger(n)||n<0||(i>0&&n<=indices[i-1]))))fail('OVERSIZE_APPROVAL_INVALID');
  const result=clone(plan),replacements=new Map();
  for(const indices of approved) {
    const matches=result.packets.filter(packet=>equal(packet.owned_source_indices,indices));
    if(matches.length!==1)fail('OVERSIZE_APPROVAL_NOT_EXACT');
    const packet=matches[0];
    if(packet.state!=='BLOCKED_UNSPLITTABLE_SOURCE_COMPONENT'
      ||packet.owned_source_indices.length!==DEFAULT_LIMITS.max_owned_source_units+1
      ||packet.owned_record_count>DEFAULT_LIMITS.max_owned_records
      ||packet.model_input_bytes>DEFAULT_LIMITS.max_model_request_bytes)fail('OVERSIZE_APPROVAL_UNSAFE');
    const old=packet.packet_id;
    packet.state='PREPARED_NOT_AUTHORISED';
    delete packet.packet_id;
    packet.packet_id=contentId('combined-grouping-planned-packet',packet);
    replacements.set(old,packet.packet_id);
  }
  for(const event of result.diagnostics.outline_events)event.packet_ids=event.packet_ids.map(id=>replacements.get(id)||id);
  result.coverage.blocked_packet_count=result.packets.filter(packet=>packet.state.startsWith('BLOCKED')).length;
  delete result.plan_id;
  result.plan_id=contentId('combined-event-grouping-plan',result);
  return result;
}
module.exports={prepareCombinedGroupingPlan,approveOversizeSourceComponents,DEFAULT_LIMITS};
