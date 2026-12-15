'use strict';
const assert=require('node:assert/strict');
const {isDeepStrictEqual:equal}=require('node:util');
const {contentId}=require('../storylines/phase0-analysis');
const {verifiedDraftCorrectionApplication}=require('./draft-correction-selection');
const {createCombinedEventAccount}=require('./combined-event-account');
const {DRAFT_CORRECTION_MEETING_ANCHORS_SCHEMA}=require('../storylines/ordinary-reading-display-groups');
const clone=structuredClone;
function seal(value,key,kind){const {[key]:id,...body}=value;assert.equal(id,contentId(kind,body),'ISOLATED_CORRECTION_IDENTITY');}
function assertPreservedPriorSelections(previous,applied){
  assert.equal(applied.original_fact_account_id,previous.original_fact_account_id,'ISOLATED_CORRECTION_BASE_CHANGED');
  for(const selection of previous.selections)assert.deepEqual(applied.selections.find(s=>s.selection_id===selection.selection_id),selection,'ISOLATED_CORRECTION_PREVIOUS_SELECTION_CHANGED');
}
function assertIsolatedCorrectionScope({preparation,replacements,selections}){
  const changed=new Map();
  for(const replacement of replacements){
    const lineage=replacement.draft_correction_lineage,old=lineage.original_record_ref;
    assert(!lineage.addition&&!lineage.meeting_owner,'ISOLATED_CORRECTION_EXISTING_ANCHOR_REQUIRED');
    assert.equal(old.concept_id,replacement.record_ref.concept_id,'ISOLATED_CORRECTION_CONCEPT_CHANGED');
    assert.equal(old.occurrence_id,replacement.record_ref.occurrence_id,'ISOLATED_CORRECTION_OCCURRENCE_CHANGED');
    assert(!changed.has(old.record_id),'ISOLATED_CORRECTION_DUPLICATE');
    const selection=selections.find(s=>s.selection_id===lineage.selection_id);
    const contactConditions=selection?.correction.version==='source-reviewed-contact-conditions-correction/1';
    assert(contactConditions||selection?.correction.version==='ordered-candidate-source-repair/1.0.0','ISOLATED_CORRECTION_MODEL_FIELD_REQUIRED');
    const selected=selection.records.find(r=>equal(r.original_record_ref,old));assert(selected);
    if(contactConditions){
      assert.equal(old.concept_id,'contact.event');
      assert.equal(selection.correction.candidate_id,old.record_id);
      assert.equal(selection.correction.prior_revision_id,old.selected_revision_id);
      assert.deepEqual(selection.correction.original_value,lineage.original_value);
      assert.deepEqual(selection.correction.proposed_value,replacement.record.value);
      assert.deepEqual(replacement.record.value.conditions,[...lineage.original_value.conditions,selection.correction.source_review.added_condition]);
    }
    const operations=contactConditions?[{operation:{field:'conditions',expected_value:lineage.original_value.conditions,replacement_value:replacement.record.value.conditions}}]:selection.correction.operations.filter(r=>r.operation.candidate_id===old.record_id
      &&r.operation.status==='CHECKED_CHANGE');
    assert(operations.length>0);const fields=new Set(operations.map(r=>r.operation.field));
    assert.equal(fields.size,operations.length);
    assert.deepEqual(Object.keys(replacement.record.value).sort(),Object.keys(lineage.original_value).sort());
    for(const field of Object.keys(lineage.original_value)){
      const definition=selected.target_profile.concepts[old.concept_id].value_schema[field];
      if(fields.has(field)){
        assert(['string','string_array','enum','decimal_string','positive_integer','nonnegative_integer'].includes(definition?.type),
          'ISOLATED_CORRECTION_REFERENCE_FIELD');
        const operation=operations.find(r=>r.operation.field===field).operation;
        assert.deepEqual(operation.expected_value,lineage.original_value[field]);
        assert.deepEqual(operation.replacement_value,replacement.record.value[field]);
      }else assert.deepEqual(replacement.record.value[field],lineage.original_value[field],'ISOLATED_CORRECTION_UNDECLARED_FIELD');
    }
    const matches=preparation.event_draft.events.filter(e=>e.anchor.record_ref.record_id===old.record_id);
    assert.equal(matches.length,1,'ISOLATED_CORRECTION_ANCHOR_REQUIRED');const event=matches[0];
    assert.deepEqual(event.anchor.record_ref,old);
    assert(event.members.length===0&&event.context.length===0&&event.claims.length===0,'ISOLATED_CORRECTION_NOT_ISOLATED');
    for(const e of preparation.event_draft.events){
      assert(![...e.members,...e.context].some(r=>r.record_ref.record_id===old.record_id),'ISOLATED_CORRECTION_REFERENCED_ELSEWHERE');
    }
    assert(!preparation.membership_links.some(l=>['anchor','member'].some(k=>l[k].record_ref.record_id===old.record_id)),
      'ISOLATED_CORRECTION_LINK_ENDPOINT');
    assert(!(preparation.meeting_anchors?.anchors||[]).some(r=>r.child_candidate_id===old.record_id||r.meeting_candidate_id===old.record_id),
      'ISOLATED_CORRECTION_MEETING_ENDPOINT');
    changed.set(old.record_id,replacement);
  }
  assert(changed.size>0);return changed;
}
function rebindIsolatedAnchorCorrections({original_fact_account:before,original_source_account,
  original_preparation:prior,expected_preparation_id,fact_account:after,draft_correction_input,
  original_draft_correction_input=null}){
  seal(prior,'preparation_id','combined-reviewed-grouping-packet-preparation');
  assert.equal(prior.preparation_id,expected_preparation_id,'ISOLATED_CORRECTION_PREDECESSOR_CHANGED');
  seal(before,'account_id','combined-fact-account');
  const original=createCombinedEventAccount({fact_account:before,source_account:original_source_account,
    event_draft:prior.event_draft,meeting_anchors:prior.meeting_anchors,membership_links:prior.membership_links,
    assessments:prior.assessments,selected_bid_reference_policy:prior.event_account.selected_bid_reference_policy,
    ...(original_draft_correction_input?{draft_correction_input:original_draft_correction_input}:{})});
  assert.deepEqual(original,prior.event_account,'ISOLATED_CORRECTION_PREPARATION_CHANGED');
  const applied=verifiedDraftCorrectionApplication(after,draft_correction_input);
  if(original_draft_correction_input){
    const previous=verifiedDraftCorrectionApplication(before,original_draft_correction_input);
    assertPreservedPriorSelections(previous,applied);
  }else assert.equal(applied.original_fact_account_id,before.account_id,'ISOLATED_CORRECTION_BASE_CHANGED');
  assert.equal(before.records.length,after.records.length);assert.deepEqual(before.held_records,after.held_records);
  for(const key of Object.keys(before.source_binding))if(!original_draft_correction_input||key!=='draft_correction_selection')assert.deepEqual(before.source_binding[key],after.source_binding[key]);
  const priorIds=new Set(before.records.map(r=>r.record_ref.record_id));
  const replacements=after.records.filter(r=>r.draft_correction_lineage&&(!original_draft_correction_input||!priorIds.has(r.record_ref.record_id)));
  const changes=assertIsolatedCorrectionScope({preparation:prior,replacements,selections:applied.selections});
  for(const old of before.records){
    const replacement=changes.get(old.record_ref.record_id);
    if(replacement){
      const l=replacement.draft_correction_lineage;
      assert.deepEqual(l.original_record_ref,old.record_ref);assert.deepEqual(l.original_value,old.record.value);
      assert.deepEqual(l.original_selected_evidence_span_ids,old.selected_evidence_span_ids);
      assert.deepEqual(l.original_checks,old.checks);
      assert.deepEqual(replacement.checks,{structural:{state:'PASS',issues:[]},model:{state:'NOT_CHECKED',assessment_id:null},
        human:{state:'NOT_REVIEWED',review_reference:null}});
    }else{
      const current=clone(after.records.find(r=>r.record_ref.record_id===old.record_ref.record_id));assert(current);
      current.history_reference.source_account_id=old.history_reference.source_account_id;
      assert.deepEqual(current,old,'ISOLATED_CORRECTION_UNMODIFIED_FACT_CHANGED');
    }
  }
  for(const e of before.evidence_catalog)assert.deepEqual(after.evidence_catalog.find(r=>r.evidence_span_id===e.evidence_span_id),e,
    'ISOLATED_CORRECTION_OLD_EVIDENCE_CHANGED');
  const draft=clone(prior.event_draft);draft.fact_account_id=after.account_id;
  for(const event of draft.events){const replacement=changes.get(event.anchor.record_ref.record_id);
    if(replacement)event.anchor={record_ref:clone(replacement.record_ref),evidence_span_ids:clone(replacement.selected_evidence_span_ids)};}
  const anchors=clone(prior.meeting_anchors);
  if(anchors){anchors.schema=DRAFT_CORRECTION_MEETING_ANCHORS_SCHEMA;anchors.ordinary_chronological_account_id=after.source_account_id;}
  const links=prior.membership_links.map(l=>({...clone(l),fact_account_id:after.account_id}));
  const map=new Map(prior.membership_links.map((l,i)=>[contentId('combined-event-membership-link',l),contentId('combined-event-membership-link',links[i])]));
  const preliminary=createCombinedEventAccount({fact_account:after,source_account:applied.source_account,event_draft:draft,
    meeting_anchors:anchors,membership_links:links,assessments:prior.assessments.filter(a=>map.has(a.target_id))
      .map(a=>({...a,target_id:map.get(a.target_id)})),selected_bid_reference_policy:original.selected_bid_reference_policy,draft_correction_input});
  const changed_event_ids=[...changes.values()].map(r=>r.record_ref.occurrence_id);
  for(const event of original.events){
    const current=preliminary.events.find(e=>e.event_id===event.event_id);assert(current);
    if(!changed_event_ids.includes(event.event_id)){
      for(const key of ['anchor','members','context','claims'])assert.deepEqual(current[key],event[key],'ISOLATED_CORRECTION_OTHER_EVENT_CHANGED');
      map.set(event.membership_id,current.membership_id);
    }else assert(!prior.assessments.some(a=>a.target_id===event.membership_id),'ISOLATED_CORRECTION_CHANGED_ASSESSMENT');
  }
  assert.equal(new Set(prior.assessments.map(a=>a.target_id)).size,prior.assessments.length);
  const assessment_rebinds=prior.assessments.map(a=>{assert(map.has(a.target_id),'ISOLATED_CORRECTION_UNMAPPED_ASSESSMENT');
    return {...clone(a),original_target_id:a.target_id,target_id:map.get(a.target_id)};});
  const assessments=assessment_rebinds.map(({original_target_id,...a})=>a);
  const event_account=createCombinedEventAccount({fact_account:after,source_account:applied.source_account,event_draft:draft,
    meeting_anchors:anchors,membership_links:links,assessments,selected_bid_reference_policy:original.selected_bid_reference_policy,draft_correction_input});
  assert.equal(event_account.events.length,original.events.length);
  for(const event of original.events)if(!changed_event_ids.includes(event.event_id)){
    const current=event_account.events.find(e=>e.event_id===event.event_id);
    assert.deepEqual(current.membership_checks,event.membership_checks,'ISOLATED_CORRECTION_UNMODIFIED_CHECK_CHANGED');
    assert.deepEqual(current.presentation,event.presentation,'ISOLATED_CORRECTION_UNMODIFIED_HOLD_CHANGED');
  }
  const receipt={schema:'isolated-anchor-correction-rebind/1',original_preparation_id:prior.preparation_id,
    original_event_account_id:original.event_account_id,event_account_id:event_account.event_account_id,
    changed_event_ids,selection_ids:applied.selections.map(s=>s.selection_id),assessment_rebinds,
    original_outputs_changed:false,provider_calls:0,fact_acceptance:false,human_acceptance:false,publication:false};
  return {event_account,event_draft:draft,meeting_anchors:anchors,membership_links:links,assessments,changed_event_ids,
    receipt:{...receipt,rebind_id:contentId('isolated-anchor-correction-rebind',receipt)}};
}
module.exports={rebindIsolatedAnchorCorrections,assertIsolatedCorrectionScope,assertPreservedPriorSelections};
