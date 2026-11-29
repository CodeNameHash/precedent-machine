'use strict';

const fs=require('node:fs');
const path=require('node:path');
const {createHash}=require('node:crypto');
const {isDeepStrictEqual}=require('node:util');
const {contentId}=require('../storylines/phase0-analysis');
const {verifyRecordedReferenceCorrectionModelRun}=require('../storylines/recorded-reference-correction');
const {resolveCombinedFact}=require('./combined-fact-account');
const {resolveCombinedEvent}=require('./combined-event-account');

const FILES=['proposed-snapshot.json','recorded-model-run.json','proposed-selections.json','reference-change-audit.json'];
const MAX_FILE_BYTES=20000000;
const clone=value=>structuredClone(value);
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const fail=code=>{throw Error(`CORRECTION_DISPLAY_REBIND_${code}`);};
const localKey=ref=>`${ref?.window_id}\0${ref?.candidate_ref}`;

function readRegularFile(directory,name) {
  const filename=path.join(directory,name),stat=fs.lstatSync(filename);
  if(!stat.isFile()||stat.isSymbolicLink()||stat.size>MAX_FILE_BYTES)fail('CORRECTION_FILE_INVALID');
  return fs.readFileSync(filename);
}

function loadPreparedCollectiveReferenceCorrection(directory) {
  if(!path.isAbsolute(directory))fail('CORRECTION_DIRECTORY_INVALID');
  const preparationBytes=readRegularFile(directory,'preparation.json');
  const preparation=JSON.parse(preparationBytes);
  if(preparation.schema!=='metsera-collective-reference-correction-preparation/1'
    ||preparation.state!=='PREPARED_NOT_SELECTED'||preparation.selected!==false
    ||preparation.fact_acceptance!==false||preparation.human_review!==false||preparation.provider_calls!==0
    ||!Array.isArray(preparation.files)||preparation.files.length!==FILES.length
    ||!isDeepStrictEqual(preparation.files.map(row=>row.name).sort(),[...FILES].sort()))fail('CORRECTION_PREPARATION_INVALID');
  const values={preparation};
  for(const name of FILES) {
    const declared=preparation.files.find(row=>row.name===name),bytes=readRegularFile(directory,name);
    if(!declared||declared.sha256!==sha(bytes))fail('CORRECTION_FILE_CHANGED');
    values[name.replaceAll('-','_').replace('.json','')]=JSON.parse(bytes);
  }
  return values;
}

function assertContentId(kind,value,key) {
  const {[key]:id,...body}=value||{};
  if(typeof id!=='string'||id!==contentId(kind,body))fail('ACCOUNT_IDENTITY_INVALID');
}

function assertSourceAccount(value,expectedId) {
  if(!value||contentId('ordinary-chronological-account',value)!==expectedId)fail('SOURCE_ACCOUNT_IDENTITY_INVALID');
}

function sourceRecords(account) {
  const rows=[...(account?.dated_occurrences||[]),...(account?.uncertain_occurrences||[])].flatMap(row=>row.records||[]);
  const map=new Map();for(const row of rows){if(map.has(row.record_id))fail('SOURCE_RECORD_DUPLICATE');map.set(row.record_id,row);}return map;
}

function factRecords(account) {
  const map=new Map();for(const row of account?.records||[]){const id=row.record_ref?.record_id;if(!id||map.has(id))fail('FACT_RECORD_DUPLICATE');map.set(id,row);}return map;
}

function placements(account) {
  const map=new Map(),eventIds=new Set();
  const add=(selection,eventId,role)=>{const id=selection?.record_ref?.record_id;if(!id)fail('EVENT_REFERENCE_INVALID');
    if(!map.has(id))map.set(id,[]);map.get(id).push(`${eventId}\0${role}`);};
  for(const event of account?.events||[]) {
    if(eventIds.has(event.event_id))fail('EVENT_DUPLICATE');eventIds.add(event.event_id);
    add(event.anchor,event.event_id,'ANCHOR');
    for(const member of event.members||[])if(member.record_ref.record_id!==event.anchor.record_ref.record_id)add(member,event.event_id,'MEMBER');
    for(const context of event.context||[])add(context,event.event_id,'CONTEXT');
  }
  for(const rows of map.values())rows.sort();
  return {map,event_ids:[...eventIds].sort()};
}

function without(value,keys) {return Object.fromEntries(Object.entries(value).filter(([key])=>!keys.includes(key)));}

function correctionScope(correction,parent,successor) {
  const {preparation,proposed_snapshot:snapshot,proposed_selections:selections,
    recorded_model_run:modelRun,reference_change_audit:audit}=correction||{};
  if(!snapshot||!audit||!Array.isArray(selections))fail('CORRECTION_PACKAGE_INVALID');
  assertContentId('analysis-snapshot',snapshot,'analysis_snapshot_id');
  if(preparation.starting_snapshot_id!==parent.fact_account.source_binding.analysis_snapshot_id
    ||preparation.proposed_snapshot_id!==snapshot.analysis_snapshot_id
    ||successor.fact_account.source_binding.analysis_snapshot_id!==snapshot.analysis_snapshot_id
    ||preparation.correction_id!==snapshot.automated_source_corrections
      .find(row=>row.automated_source_correction_id===preparation.correction_id)?.automated_source_correction_id
    ||preparation.proposed_revision_id!==audit.proposed_revision_id)fail('CORRECTION_SNAPSHOT_BINDING_INVALID');
  if(audit.field!=='member_bid_references'||!isDeepStrictEqual(audit.changed_fields,['member_bid_references'])
    ||audit.fact_acceptance!==false||audit.human_review!=='NOT_REVIEWED'||audit.original_record_retained!==true
    ||audit.original_unresolved_issue_retained!==true)fail('CORRECTION_FIELD_SCOPE_INVALID');
  const prior=snapshot.revisions.find(row=>row.revision_id===audit.prior_revision_id);
  const next=snapshot.revisions.find(row=>row.revision_id===audit.proposed_revision_id);
  if(!prior||!next||next.prior_revision_id!==prior.revision_id||next.candidate_id!==prior.candidate_id
    ||next.occurrence_id!==prior.occurrence_id||next.automated_source_correction_id!==preparation.correction_id
    ||!isDeepStrictEqual(prior.proposed_value.member_bid_references,audit.expected_value)
    ||!isDeepStrictEqual(next.proposed_value.member_bid_references,audit.replacement_value)
    ||!isDeepStrictEqual(without(prior.proposed_value,[audit.field]),without(next.proposed_value,[audit.field]))) {
    fail('CORRECTION_REVISION_LINEAGE_INVALID');
  }
  const saved=snapshot.automated_source_corrections.find(row=>row.automated_source_correction_id===preparation.correction_id);
  if(!saved||saved.parent_analysis_snapshot_id!==preparation.starting_snapshot_id||saved.candidate_id!==next.candidate_id
    ||saved.prior_revision_id!==prior.revision_id||saved.field!==audit.field||saved.status!=='CHECKED_CHANGE'
    ||saved.fact_acceptance!==false||saved.human_review_state!=='NOT_REVIEWED'
    ||!isDeepStrictEqual(saved.expected_value,audit.expected_value)||!isDeepStrictEqual(saved.replacement_value,audit.replacement_value)) {
    fail('CORRECTION_RECORD_INVALID');
  }
  try {verifyRecordedReferenceCorrectionModelRun(snapshot,saved,modelRun);}
  catch {fail('CORRECTION_MODEL_RUN_INVALID');}
  const selection=selections.find(row=>row.automated_source_correction_id===preparation.correction_id);
  if(!selection||selection.current_analysis_snapshot_id!==snapshot.analysis_snapshot_id
    ||selection.candidate_id!==next.candidate_id||selection.prior_revision_id!==prior.revision_id
    ||selection.selected_revision_id!==next.revision_id||selection.human_review_state!=='NOT_REVIEWED')fail('CORRECTION_SELECTION_INVALID');
  return {field:audit.field,target_record_id:next.candidate_id,parent_revision:prior,successor_revision:next};
}

function assertAccounts(parent,successor) {
  for(const value of [parent,successor]) {
    assertSourceAccount(value.source_account,value.fact_account.source_account_id);
    assertContentId('combined-fact-account',value.fact_account,'account_id');
    assertContentId('combined-event-account',value.event_account,'event_account_id');
    if(value.event_account.fact_account_id!==value.fact_account.account_id)fail('EVENT_FACT_BINDING_INVALID');
    try {
      for(const row of value.fact_account.records)resolveCombinedFact(value.fact_account,
        {account_id:value.fact_account.account_id,record_ref:row.record_ref});
      for(const event of value.event_account.events)resolveCombinedEvent({event_account:value.event_account,
        fact_account:value.fact_account,event_id:event.event_id,expected_event_account_id:value.event_account.event_account_id});
      const facts=factRecords(value.fact_account);
      for(const event of value.event_account.events)for(const selection of [event.anchor,...event.members,...event.context]) {
        const fact=facts.get(selection.record_ref?.record_id),evidence=selection.evidence_span_ids;
        if(!fact||!isDeepStrictEqual(selection.record_ref,fact.record_ref)||!Array.isArray(evidence)||!evidence.length
          ||new Set(evidence).size!==evidence.length||evidence.some(id=>!fact.selected_evidence_span_ids.includes(id))) {
          fail('EVENT_EVIDENCE_INVALID');
        }
      }
    } catch {fail('ACCOUNT_REFERENCE_INVALID');}
  }
  if(parent.display_event_account)assertContentId('combined-event-account',parent.display_event_account,'event_account_id');
  const left=parent.fact_account.source_binding,right=successor.fact_account.source_binding;
  if(left.document_id!==right.document_id||left.canonical_sha256!==right.canonical_sha256
    ||!isDeepStrictEqual(left.background_range,right.background_range)
    ||!isDeepStrictEqual(left.read_scope,right.read_scope))fail('SOURCE_BINDING_CHANGED');
}

function assertSelectedRecords(parent,successor,scope) {
  const before=factRecords(parent.fact_account),after=factRecords(successor.fact_account);
  if(before.size!==after.size)fail('FACT_RECORD_COUNT_CHANGED');
  for(const [id,left] of before) {
    const right=after.get(id);if(!right)fail('FACT_RECORD_MISSING');
    if(id===scope.target_record_id) {
      if(left.record_ref.selected_revision_id!==scope.parent_revision.revision_id
        ||right.record_ref.selected_revision_id!==scope.successor_revision.revision_id
        ||!isDeepStrictEqual(left.record.value,scope.parent_revision.proposed_value)
        ||!isDeepStrictEqual(right.record.value,scope.successor_revision.proposed_value)
        ||!isDeepStrictEqual(right.selected_evidence_span_ids,[...(scope.successor_revision.evidence_span_ids||[])].sort())
        ||!isDeepStrictEqual(right.record.evidence_span_ids,right.selected_evidence_span_ids)
        ||right.selected_evidence_span_ids.some(id=>!successor.fact_account.evidence_catalog
          .some(row=>row.evidence_span_id===id))
        ||!isDeepStrictEqual(without(left.record_ref,['selected_revision_id']),without(right.record_ref,['selected_revision_id']))) {
        fail('CORRECTED_RECORD_INVALID');
      }
      const expected=clone(left),revision=scope.successor_revision.revision_id;
      expected.record_ref.selected_revision_id=revision;
      expected.record.value[scope.field]=clone(scope.successor_revision.proposed_value[scope.field]);
      expected.record.selected_revision_id=revision;
      expected.record.evidence_span_ids=clone(right.selected_evidence_span_ids);
      expected.selected_evidence_span_ids=clone(right.selected_evidence_span_ids);
      expected.history_reference.source_account_id=successor.fact_account.source_account_id;
      expected.history_reference.record_ref.selected_revision_id=revision;
      if(!isDeepStrictEqual(right,expected))fail('CORRECTED_RECORD_METADATA_CHANGED');
      continue;
    }
    const normalised=clone(right);normalised.history_reference.source_account_id=left.history_reference.source_account_id;
    if(!isDeepStrictEqual(left,normalised))fail('UNCHANGED_RECORD_CHANGED');
  }
  const sourceBefore=sourceRecords(parent.source_account),sourceAfter=sourceRecords(successor.source_account);
  if(sourceBefore.size!==sourceAfter.size)fail('SOURCE_RECORD_COUNT_CHANGED');
  for(const [id,left] of sourceBefore) {
    const right=sourceAfter.get(id);if(!right)fail('SOURCE_RECORD_MISSING');
    if(id===scope.target_record_id) {
      if(left.selected_revision_id!==scope.parent_revision.revision_id||right.selected_revision_id!==scope.successor_revision.revision_id
        ||!isDeepStrictEqual(left.value,scope.parent_revision.proposed_value)||!isDeepStrictEqual(right.value,scope.successor_revision.proposed_value)) {
        fail('CORRECTED_SOURCE_RECORD_INVALID');
      }
      const expected=clone(left);
      expected.value[scope.field]=clone(scope.successor_revision.proposed_value[scope.field]);
      expected.selected_revision_id=scope.successor_revision.revision_id;
      expected.evidence_span_ids=clone(after.get(id).selected_evidence_span_ids);
      if(!isDeepStrictEqual(right,expected))fail('CORRECTED_SOURCE_RECORD_METADATA_CHANGED');
    } else if(!isDeepStrictEqual(left,right))fail('UNCHANGED_SOURCE_RECORD_CHANGED');
  }
  const normalisedSource=clone(successor.source_account);
  normalisedSource.analysis_snapshot_id=parent.source_account.analysis_snapshot_id;
  const normalisedTarget=sourceRecords(normalisedSource).get(scope.target_record_id);
  Object.assign(normalisedTarget,clone(sourceBefore.get(scope.target_record_id)));
  if(!isDeepStrictEqual(parent.source_account,normalisedSource))fail('SOURCE_ACCOUNT_SCOPE_CHANGED');
  const normalisedFacts=clone(successor.fact_account);
  normalisedFacts.account_id=parent.fact_account.account_id;
  normalisedFacts.source_account_id=parent.fact_account.source_account_id;
  normalisedFacts.source_binding.analysis_snapshot_id=parent.fact_account.source_binding.analysis_snapshot_id;
  for(const row of normalisedFacts.records)row.history_reference.source_account_id=parent.fact_account.source_account_id;
  const targetIndex=normalisedFacts.records.findIndex(row=>row.record_ref.record_id===scope.target_record_id);
  normalisedFacts.records[targetIndex]=clone(before.get(scope.target_record_id));
  if(!isDeepStrictEqual(parent.fact_account,normalisedFacts))fail('FACT_ACCOUNT_SCOPE_CHANGED');
  return {before,after};
}

function assertOwnership(parent,successor,targetId) {
  const before=placements(parent.event_account),after=placements(successor.event_account);
  if(!isDeepStrictEqual(before.event_ids,after.event_ids))fail('EVENT_SET_CHANGED');
  const ids=new Set([...before.map.keys(),...after.map.keys()]);
  for(const id of ids)if(!isDeepStrictEqual(before.map.get(id)||[],after.map.get(id)||[]))fail('DISPLAY_SELECTED_OWNERSHIP_CHANGED');
  const claims=account=>(account.events||[]).flatMap(event=>event.claims||[])
    .filter(claim=>claim.references?.some(row=>row.record_ref?.record_id===targetId));
  const direct=claims(parent.display_event_account||parent.event_account).length+claims(successor.event_account).length;
  if(direct)fail('CORRECTED_RECORD_HAS_DISPLAY_CLAIM');
  const context=(after.map.get(targetId)||[]).filter(row=>row.endsWith('\0CONTEXT')).map(row=>row.split('\0')[0]);
  if(!context.length||(after.map.get(targetId)||[]).some(row=>!row.endsWith('\0CONTEXT')))fail('CORRECTED_RECORD_OWNERSHIP_INVALID');
  return {before:before.map,after:after.map,context,direct};
}

function assertMemberReferences(scope,records,ownership) {
  const expected=scope.parent_revision.proposed_value.member_bid_references;
  const replacement=scope.successor_revision.proposed_value.member_bid_references;
  if(replacement.length!==expected.length+1||!isDeepStrictEqual(replacement.slice(0,expected.length),expected)) {
    fail('CORRECTION_MEMBER_CHANGE_INVALID');
  }
  for(const reference of replacement) {
    if(!reference||reference.kind!=='CANDIDATE'||reference.concept_id!=='bid.proposal'
      ||typeof reference.candidate_id!=='string'||typeof reference.evidence_span_id!=='string')fail('CORRECTION_MEMBER_REFERENCE_INVALID');
    const before=records.before.get(reference.candidate_id),after=records.after.get(reference.candidate_id);
    if(!before||!after||before.record_ref.concept_id!=='bid.proposal'
      ||!before.selected_evidence_span_ids.includes(reference.evidence_span_id)
      ||!after.selected_evidence_span_ids.includes(reference.evidence_span_id)
      ||!isDeepStrictEqual(before.record.value,after.record.value)
      ||!isDeepStrictEqual(ownership.before.get(reference.candidate_id)||[],ownership.after.get(reference.candidate_id)||[])
      ||!(ownership.after.get(reference.candidate_id)||[]).some(row=>row.endsWith('\0ANCHOR'))) {
      fail('CORRECTION_MEMBER_PROPOSAL_CHANGED');
    }
  }
  return replacement.slice(expected.length).map(row=>row.candidate_id);
}

function displayReferences({chart,event_relationships:links,timeline_groups:groups}) {
  if(chart?.schema!=='proposed-proposal-chart/2'||chart.fact_acceptance!==false
    ||links?.schema!=='proposed-lawyer-reading-event-links/1'||links.fact_acceptance!==false
    ||groups?.schema!=='proposed-lawyer-reading-timeline-groups/1'||groups.fact_acceptance!==false)fail('DISPLAY_ARTIFACT_INVALID');
  return {chart:chart.selections.flatMap(row=>[row.event,row.calculation]),
    event_relationships:links.links.flatMap(row=>[row.from,row.to,...row.claim.refs]),
    timeline_groups:groups.groups.flatMap(row=>[...row.member_refs,...row.additional_support_refs])};
}

function prepareCorrectionDisplayBindings(input) {
  const {correction,parent,successor,local_refs:locals,chart,event_relationships:links,timeline_groups:groups}=input||{};
  assertAccounts(parent,successor);
  const scope=correctionScope(correction,parent,successor),records=assertSelectedRecords(parent,successor,scope);
  const ownership=assertOwnership(parent,successor,scope.target_record_id);
  const addedMemberRecordIds=assertMemberReferences(scope,records,ownership);
  if(chart.source_account_id!==parent.fact_account.source_account_id||chart.fact_account_id!==parent.fact_account.account_id
    ||chart.event_account_id!==parent.event_account.event_account_id||groups.fact_account_id!==parent.fact_account.account_id
    ||links.current_account_binding?.fact_account_id!==parent.fact_account.account_id
    ||links.current_account_binding?.source_account_id!==parent.fact_account.source_account_id)fail('DISPLAY_PARENT_BINDING_INVALID');
  const local=new Map();for(const row of locals||[]){if(typeof row.key!=='string'||!row.candidate_id||local.has(row.key))fail('LOCAL_REFERENCE_INVALID');local.set(row.key,row.candidate_id);}
  const refs=displayReferences({chart,event_relationships:links,timeline_groups:groups}),verified={};
  function verify(reference) {
    const id=local.get(localKey(reference)),before=records.before.get(id),after=records.after.get(id);
    if(!id||!before||!after)fail('DISPLAY_REFERENCE_UNRESOLVED');
    if(id===scope.target_record_id)fail('DISPLAY_SELECTS_CORRECTED_RECORD');
    if(!isDeepStrictEqual(before.record.value,after.record.value)||!isDeepStrictEqual(before.selected_evidence_span_ids,after.selected_evidence_span_ids)) {
      fail('DISPLAY_SELECTED_VALUE_CHANGED');
    }
    if(!isDeepStrictEqual(ownership.before.get(id)||[],ownership.after.get(id)||[]))fail('DISPLAY_SELECTED_OWNERSHIP_CHANGED');
    return after;
  }
  for(const [name,rows] of Object.entries(refs)){rows.forEach(verify);verified[name]=rows.length;}
  const reboundBindings=links.reference_bindings.map(row=>{
    const selected=verify(row.local_ref);
    if(!isDeepStrictEqual(row.record_ref,records.before.get(selected.record_ref.record_id)?.record_ref))fail('EVENT_RELATIONSHIP_BINDING_INVALID');
    return {...clone(row),record_ref:clone(selected.record_ref)};
  });
  return {schema:'combined-correction-display-bindings/1',correction:{field:scope.field,
    target_record_id:scope.target_record_id,parent_revision_id:scope.parent_revision.revision_id,
    successor_revision_id:scope.successor_revision.revision_id,added_member_record_ids:addedMemberRecordIds,
    context_event_ids:ownership.context,direct_claim_count:ownership.direct},
    verified_references:verified,successor_bindings:{
      chart:{source_account_id:successor.fact_account.source_account_id,fact_account_id:successor.fact_account.account_id,
        event_account_id:successor.event_account.event_account_id},
      event_relationships:{current_account_binding:{source_account_id:successor.fact_account.source_account_id,
        fact_account_id:successor.fact_account.account_id},reference_bindings:reboundBindings},
      timeline_groups:{fact_account_id:successor.fact_account.account_id}},fact_acceptance:false,human_review:false};
}

module.exports={loadPreparedCollectiveReferenceCorrection,prepareCorrectionDisplayBindings};
