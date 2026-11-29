'use strict';
const {createHash}=require('node:crypto');
const {isDeepStrictEqual:equal}=require('node:util');
const {contentId}=require('../storylines/phase0-analysis');
const {selectProposalChartRows}=require('../storylines/lawyer-proposal-chart');
const {createCombinedLawyerReadingDraft}=require('./combined-lawyer-reading-draft');
const {projectCombinedSemanticFacts}=require('./combined-semantic-review');
const clone=value=>structuredClone(value);
const hash=value=>createHash('sha256').update(value).digest('hex');
const fail=code=>{throw Error('COMBINED_PROPOSAL_CHART_REUSE_'+code);};
function boundJson(bytes,expected){
  if(!Buffer.isBuffer(bytes)||bytes.length>16000000||!/^[a-f0-9]{64}$/.test(expected||'')||hash(bytes)!==expected)fail('PRIOR_FILE_CHANGED');
  return JSON.parse(bytes.toString('utf8'));
}
function chartInput(basis,reading,selections){
  const spans=new Map(basis.fact_account.evidence_catalog.map(span=>[span.evidence_span_id,span]));
  const indices=new Map(basis.source_index.source_units.map(unit=>[unit.source_unit_id,unit.index]));
  const ids=new Set(selections.flatMap(row=>[row.proposal_record_id,row.calculation_record_id]));
  return {events:reading.draft.events,selections,selection_version:2,
    records:basis.fact_account.records.filter(row=>ids.has(row.record_ref.record_id)).map(row=>({...row,
      source_units:[...new Set(row.selected_evidence_span_ids.map(id=>indices.get(spans.get(id)?.source_unit_id)))].sort((a,b)=>a-b)})),
    event_bindings:basis.layout.events.filter(row=>row.kind==='PROPOSAL').map(row=>{
      const event=basis.event_account.events.find(event=>event.event_id===row.event_id);
      return {event_id:row.event_id,proposal_record_id:event.anchor.record_ref.record_id,
        record_ids:event.members.map(member=>member.record_ref.record_id)};
    })};
}
function reuseReviewedProposalChart({reading,basis,prior_basis_bytes,prior_artifact_bytes,
  expected_prior_basis_sha256,expected_prior_artifact_sha256}={}){
  const prior=boundJson(prior_basis_bytes,expected_prior_basis_sha256),artifact=boundJson(prior_artifact_bytes,expected_prior_artifact_sha256);
  if(artifact.schema!=='proposed-proposal-chart/2'||artifact.selection_version!==2||artifact.fact_acceptance!==false
    ||artifact.status!=='PROPOSED'||!Array.isArray(artifact.selections)||!artifact.selections.length||artifact.selections.length>100
    ||prior.source_chart_artifact?.sha256!==expected_prior_artifact_sha256)fail('PRIOR_SELECTION_INVALID');
  const previous=createCombinedLawyerReadingDraft(prior),current=createCombinedLawyerReadingDraft(basis);
  if(!reading||Object.keys(current).some(key=>!equal(current[key],reading[key])))fail('READING_CHANGED');
  if(Object.hasOwn(basis.layout.views,'proposal_chart'))fail('CHART_ALREADY_SELECTED');
  const sourceKeys=['document_id','canonical_sha256','background_range'];
  if(sourceKeys.some(key=>!equal(prior.fact_account.source_binding[key],basis.fact_account.source_binding[key]))
    ||!equal(prior.source_index.source_units,basis.source_index.source_units))fail('SOURCE_CHANGED');
  const selections=artifact.selections.map(row=>({event_id:row.expected?.event_id,proposal_record_id:row.expected?.proposal_record_id,
    calculation_record_id:row.expected?.calculation_record_id,metric:row.metric,amount_source:clone(row.amount_source),qualifier:row.qualifier}));
  if(!equal(selections,prior.layout.views.proposal_chart))fail('PRIOR_SELECTION_CHANGED');
  const expected=artifact.selections.map(row=>row.expected);
  if(!equal(selectProposalChartRows(chartInput(prior,previous,selections)),expected))fail('PRIOR_SELECTION_CHANGED');
  const safe=projectCombinedSemanticFacts({fact_account:basis.fact_account,source_account:basis.source_account,
    review:basis.semantic_review,expected_review_id:basis.semantic_review?.review_id});
  const safeRecords=new Map(safe.records.map(row=>[row.record_ref.record_id,row]));
  const recordMap=account=>new Map(account.records.map(row=>[row.record_ref.record_id,row]));
  const oldRecords=recordMap(prior.fact_account),newRecords=recordMap(basis.fact_account);
  const evidence=account=>new Map(account.evidence_catalog.map(row=>[row.evidence_span_id,row]));
  const oldEvidence=evidence(prior.fact_account),newEvidence=evidence(basis.fact_account),dependencies=[];
  for(const id of new Set(selections.flatMap(row=>[row.proposal_record_id,row.calculation_record_id]))){
    const before=oldRecords.get(id),after=newRecords.get(id),projected=safeRecords.get(id);
    if(!before||!after||!projected||projected.held_fields.length||!equal(projected.safe_value,after.record.value)
      ||after.checks.structural.state!=='PASS'||['CONFLICTING','UNRESOLVED'].includes(after.checks.model.state))fail('DEPENDENCY_HELD');
    if(!equal(before.record_ref,after.record_ref)||!equal(before.record.value,after.record.value)
      ||!equal(before.selected_evidence_span_ids,after.selected_evidence_span_ids))fail('DEPENDENCY_CHANGED');
    const spans=after.selected_evidence_span_ids.map(id=>newEvidence.get(id));
    if(spans.some((span,index)=>!span||!equal(span,oldEvidence.get(after.selected_evidence_span_ids[index]))))fail('EVIDENCE_CHANGED');
    dependencies.push({record_ref:clone(after.record_ref),value_sha256:hash(JSON.stringify(after.record.value)),
      safe_value_sha256:hash(JSON.stringify(projected.safe_value)),selected_evidence_span_ids:clone(after.selected_evidence_span_ids),
      evidence_sha256:hash(JSON.stringify(spans))});
  }
  const owners=[];
  for(const selection of selections){
    const oldEvent=prior.event_account.events.find(row=>row.event_id===selection.event_id),event=basis.event_account.events.find(row=>row.event_id===selection.event_id);
    const proposal=newRecords.get(selection.proposal_record_id),calculation=newRecords.get(selection.calculation_record_id);
    const value=proposal.record.value;
    if(proposal.record_ref.concept_id!=='bid.proposal'||typeof value.bidder!=='string'||!value.bidder.trim()
      ||typeof value.target!=='string'||!value.target.trim()||value.bidder===value.target)fail('BIDDER_ORIGIN_INVALID');
    if(!event||!oldEvent||event.presentation.membership.state==='HELD'
      ||!equal(event.anchor.record_ref,oldEvent.anchor.record_ref)||!equal(event.anchor.record_ref,proposal.record_ref)
      ||[oldEvent,event].some(owner=>[proposal,calculation].some(record=>!owner.members.some(member=>equal(member.record_ref,record.record_ref)))))fail('OWNERSHIP_CHANGED');
    if(selection.metric==='EQUIVALENT'&&(calculation.record.value.inputs||[]).some(input=>input.input_role==='COMPARISON_PRICE'
      ||input.payment_timing==='UPFRONT'||input.payment_timing==='CONTINGENT'))fail('HEADLINE_SCOPE_INVALID');
    owners.push({event_id:event.event_id,proposal_record_ref:clone(proposal.record_ref),calculation_record_ref:clone(calculation.record_ref),
      membership_sha256:hash(JSON.stringify(event.presentation.membership))});
  }
  const rows=selectProposalChartRows(chartInput(basis,current,selections));
  if(!equal(rows,expected))fail('CURRENT_SELECTION_CHANGED');
  const layout=clone(basis.layout);layout.views.proposal_chart=selections;layout.proposal_chart_selection_version=2;
  delete layout.layout_id;layout.layout_id=contentId('combined-lawyer-reading-layout',layout);
  const changed={...basis,layout},rendered=createCombinedLawyerReadingDraft(changed);
  if(!equal(rendered.draft,current.draft)||!equal(rendered.viewSelections.proposal_chart,rows))fail('PRESENTATION_CHANGED');
  const bidderEvents=current.draft.events.filter(card=>{const event=basis.event_account.events.find(row=>row.event_id===card.id);
    return card.card.kind==='proposal'&&event.anchor.record_ref.concept_id==='bid.proposal';});
  const body={schema:'combined-proposal-chart-reuse/1',prior_basis_sha256:expected_prior_basis_sha256,prior_artifact_sha256:expected_prior_artifact_sha256,
    parent_revision:reading.revision,revision:rendered.revision,fact_account_id:basis.fact_account.account_id,
    event_account_id:basis.event_account.event_account_id,source_account_id:basis.fact_account.source_account_id,
    source_binding:clone(basis.fact_account.source_binding),parent_layout_id:basis.layout.layout_id,layout_id:layout.layout_id,
    dependencies,owners,selections_sha256:hash(JSON.stringify(selections)),rows_sha256:hash(JSON.stringify(rows)),
    coverage:{selected_rows:rows.length,charted_bidder_events:new Set(rows.map(row=>row.event_id)).size,
      upfront_rows:rows.filter(row=>row.metric==='INITIAL').length,
      uncharted_bidder_event_ids:bidderEvents.filter(event=>!rows.some(row=>row.event_id===event.id)).map(event=>event.id),
      unavailable_upfront_event_ids:bidderEvents.filter(event=>!rows.some(row=>row.event_id===event.id&&row.metric==='INITIAL')).map(event=>event.id)},
    source_semantics:'REUSED_PRIOR_SOURCE_CHECKED_SELECTIONS',automatic_metric_classification:'NOT_PERFORMED',
    changed_fact_records:0,changed_event_claims:0,changed_event_memberships:0,provider_calls:0,human_review:'NOT_REVIEWED',fact_acceptance:false};
  const receipt={...body,receipt_id:contentId('combined-proposal-chart-reuse',body)};
  const nextBasis={...changed,proposal_chart_reuse_receipts:[...(basis.proposal_chart_reuse_receipts||[]),receipt]};
  const nextReading={...reading,...rendered,event_account:basis.event_account,source_index:basis.source_index,layout};
  if(reading.presentation_hints){nextReading.presentation_hints={...clone(reading.presentation_hints),draft_revision:rendered.revision};
    nextBasis.presentation_hints=clone(nextReading.presentation_hints);}
  return {reading:nextReading,basis:nextBasis,receipt};
}
module.exports={reuseReviewedProposalChart};
