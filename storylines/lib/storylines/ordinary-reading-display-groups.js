'use strict';

const {contentId}=require('./phase0-analysis');
const {MEETING_REFERENCE_POLICY,VERIFIED_MEETING_REFERENCE_POLICY,resolveMeetingOwnerReferences,hasDedicatedMeetingOwner}=require('./meeting-reference-policy');
const {createSelectedReferenceResolver}=require('./selected-reference-resolver');
const reviewedPolicy=policy=>[MEETING_REFERENCE_POLICY,VERIFIED_MEETING_REFERENCE_POLICY].includes(policy);

const DISPLAY_GROUP_LIST_SCHEMA='storylines-ordinary-reading-display-group-list/1.0.0';
const DISPLAY_GROUPS_SCHEMA='storylines-ordinary-reading-display-groups/1.0.0';
const MEETING_ANCHORS_SCHEMA='storylines-reading-meeting-anchors/1.1.0';
const REVIEWED_MEETING_ANCHORS_SCHEMA='storylines-reading-meeting-anchors/1.2.0';
const DRAFT_CORRECTION_MEETING_ANCHORS_SCHEMA='storylines-reading-meeting-anchors/1.3.0';
const PUBLIC_ID=/^[a-z][a-z0-9-]*:[a-f0-9]{64}$/;
const OCCURRENCE_ID=/^occurrence:[a-f0-9]{64}$/;
const EVIDENCE_ID=/^evidence-span:[a-f0-9]{64}$/;
const BASES=new Set(['BOARD_MEETING_CARD','STANDALONE_BOARD_DECISION']);
const ANCHOR_BASES=new Set(['EXPLICIT_SOURCE_MEETING_REFERENCE',
  'EXPLICIT_UNRESOLVED_MEETING_REFERENCE','EXPLICIT_MEETING_RELATIVE_TIME','SOURCE_REVIEWED_SAME_MEETING']);

function fail() { throw new Error('ORDINARY_READING_DISPLAY_GROUPS_INVALID'); }
function clone(value) { return JSON.parse(JSON.stringify(value)); }
function exactKeys(value,keys) {
  return value&&typeof value==='object'&&!Array.isArray(value)
    &&Object.keys(value).sort().join('\0')===[...keys].sort().join('\0');
}
function stable(value) {
  if(Array.isArray(value))return value.map(stable);
  if(value&&typeof value==='object')return Object.fromEntries(Object.keys(value).sort()
    .map(key=>[key,stable(value[key])]));
  return value;
}
function equal(left,right) { return JSON.stringify(stable(left))===JSON.stringify(stable(right)); }
function references(value,found=[]) {
  if(!value||typeof value!=='object')return found;
  if(['CANDIDATE','SOURCE_ANCHOR'].includes(value.kind)){found.push(value);return found;}
  Object.values(value).forEach(child=>references(child,found));
  return found;
}
function occursOutsideMeeting(value) {
  return /\b(?:before|after|following)\s+(?:(?:the|that|this)\s+)?(?:(?:(?:January|February|March|April|May|June|July|August|September|October|November|December)\s+(?:[1-9]|[12]\d|3[01]),\s+\d{4}|\d{4}-\d{2}-\d{2})\s+)?(?:board\s+)?meeting\b/i
    .test(value?.relative_time||'');
}

function accountOccurrences(account) {
  if(!account||account.schema!=='storylines-ordinary-chronological-account/1.0.0'
    ||!['ANALYSIS_RUN','STORYLINE_RELEASE'].includes(account.scope_kind)
    ||!account.read_scope||typeof account.read_scope!=='object'||Array.isArray(account.read_scope)
    ||!/^analysis-snapshot:[a-f0-9]{64}$/.test(account.analysis_snapshot_id||'')
    ||!Array.isArray(account.dated_occurrences)||!Array.isArray(account.uncertain_occurrences))fail();
  if(account.scope_kind==='ANALYSIS_RUN'
    ?!exactKeys(account.read_scope,['analysis_run_id'])
      ||!/^analysis-run:[a-f0-9]{64}$/.test(account.read_scope.analysis_run_id||'')
    :!exactKeys(account.read_scope,['storyline_release_id'])
      ||!/^storyline-release:[a-f0-9]{64}$/.test(account.read_scope.storyline_release_id||''))fail();
  const occurrences=[...account.dated_occurrences,...account.uncertain_occurrences];
  if(account.occurrence_count!==occurrences.length
    ||new Set(occurrences.map(row=>row?.occurrence_id)).size!==occurrences.length)fail();
  const recordIds=[];
  for(const occurrence of occurrences) {
    if(!OCCURRENCE_ID.test(occurrence?.occurrence_id||'')||!Array.isArray(occurrence.records)
      ||occurrence.records.length===0)fail();
    for(const record of occurrence.records) {
      if(record?.occurrence_id!==occurrence.occurrence_id||!PUBLIC_ID.test(record.record_id||'')
        ||typeof record.concept_id!=='string'||!record.concept_id
        ||!Array.isArray(record.evidence_span_ids)
        ||record.evidence_span_ids.some(id=>!EVIDENCE_ID.test(id||'')))fail();
      recordIds.push(record.record_id);
    }
  }
  if(account.record_count!==recordIds.length||new Set(recordIds).size!==recordIds.length)fail();
  return occurrences;
}

function approvedAnchorPairs(value,account,records,allowed,correctedIds) {
  if(value===null)return new Map();
  if(!exactKeys(value,['schema','ordinary_chronological_account_id','analysis_snapshot_id',
    'anchors','source_links'])||![MEETING_ANCHORS_SCHEMA,REVIEWED_MEETING_ANCHORS_SCHEMA,DRAFT_CORRECTION_MEETING_ANCHORS_SCHEMA].includes(value.schema)
    ||value.ordinary_chronological_account_id!==contentId('ordinary-chronological-account',account)
    ||value.analysis_snapshot_id!==account.analysis_snapshot_id
    ||!Array.isArray(value.anchors)||!Array.isArray(value.source_links))fail();
  const pairs=new Map();
  const keys=['child_occurrence_id','meeting_occurrence_id','child_candidate_id',
    'meeting_candidate_id','document_id','source_unit_id','child_evidence_span_id',
    'meeting_evidence_span_id','basis','unresolved_reference_id'];
  const children=new Set();
  if(value.schema===DRAFT_CORRECTION_MEETING_ANCHORS_SCHEMA&&correctedIds===null)fail();
  for(const row of value.anchors) {
    const explicitPolicy=Object.hasOwn(row,'meeting_reference_policy');
    if(explicitPolicy&&(![REVIEWED_MEETING_ANCHORS_SCHEMA,DRAFT_CORRECTION_MEETING_ANCHORS_SCHEMA].includes(value.schema)
      ||!reviewedPolicy(row.meeting_reference_policy)))fail();
    const correctionChild=/^draft-correction-record:[a-f0-9]{64}$/.test(row.child_candidate_id||'');
    if(correctionChild&&(value.schema!==DRAFT_CORRECTION_MEETING_ANCHORS_SCHEMA
      ||row.meeting_reference_policy!==VERIFIED_MEETING_REFERENCE_POLICY
      ||!correctedIds?.has(row.child_candidate_id)))fail();
    if(!exactKeys(row,explicitPolicy?[...keys,'meeting_reference_policy']:keys)||!OCCURRENCE_ID.test(row.child_occurrence_id||'')
      ||!OCCURRENCE_ID.test(row.meeting_occurrence_id||'')
      ||(!correctionChild&&!/^candidate:[a-f0-9]{64}$/.test(row.child_candidate_id||''))
      ||!/^candidate:[a-f0-9]{64}$/.test(row.meeting_candidate_id||'')
      ||!/^[a-f0-9]{64}$/.test(row.document_id||'')
      ||!/^source-unit:[a-f0-9]{64}$/.test(row.source_unit_id||'')
      ||!EVIDENCE_ID.test(row.child_evidence_span_id||'')
      ||!EVIDENCE_ID.test(row.meeting_evidence_span_id||'')||!ANCHOR_BASES.has(row.basis)
      ||(row.basis==='EXPLICIT_UNRESOLVED_MEETING_REFERENCE'
        ?!/^unresolved-reference:[a-f0-9]{64}$/.test(row.unresolved_reference_id||'')
        :row.unresolved_reference_id!==null)||children.has(row.child_occurrence_id))fail();
    const child=records.get(row.child_candidate_id),meeting=records.get(row.meeting_candidate_id);
    const sameMeeting=row.basis==='SOURCE_REVIEWED_SAME_MEETING';
    if(sameMeeting&&(row.meeting_reference_policy!==VERIFIED_MEETING_REFERENCE_POLICY
      ||child?.concept_id!=='meeting.occurrence'))fail();
    if(!child||!meeting||child.occurrence_id!==row.child_occurrence_id
      ||meeting.occurrence_id!==row.meeting_occurrence_id
      ||child.occurrence_id===meeting.occurrence_id||child.concept_id==='meeting.occurrence'&&!sameMeeting
      ||meeting.concept_id!=='meeting.occurrence'
      ||!child.evidence_span_ids.includes(row.child_evidence_span_id)
      ||!meeting.evidence_span_ids.includes(row.meeting_evidence_span_id))fail();
    children.add(row.child_occurrence_id);
    if(allowed.has(child.record_id)&&allowed.has(meeting.record_id))
      pairs.set(`${row.meeting_occurrence_id}\0${row.child_occurrence_id}`,row);
  }
  return pairs;
}

function projectOrdinaryReadingDisplayGroups(account,backgroundRecordIds,proposed,
  approvedMeetingAnchors=null,selectedMembership=null,{draft_correction_input=null}={}) {
  const occurrences=accountOccurrences(account);
  const fullRecords=new Map(occurrences.flatMap(occurrence=>occurrence.records
    .map(record=>[record.record_id,record])));
  if(!Array.isArray(backgroundRecordIds)
    ||new Set(backgroundRecordIds).size!==backgroundRecordIds.length
    ||backgroundRecordIds.some(id=>!PUBLIC_ID.test(id||'')||!fullRecords.has(id)))fail();
  const allowed=new Set(backgroundRecordIds);
  let selectedRecords=null;
  let resolveSelected=null;
  let selectedEvidence=null;
  let correctedIds=null;
  const selectedGroups=new Map();
  if(selectedMembership!==null) {
    const suppliedFacts=Object.hasOwn(selectedMembership,'fact_account');
    const suppliedPending=Object.hasOwn(selectedMembership,'pending_record_ids');
    if(suppliedPending&&!suppliedFacts)fail();
    if(!exactKeys(selectedMembership,suppliedFacts?['records','groups','fact_account',
      ...(suppliedPending?['pending_record_ids']:[])]:['records','groups'])
      ||!Array.isArray(selectedMembership.records)||!Array.isArray(selectedMembership.groups))fail();
    if(suppliedFacts){
      const facts=selectedMembership.fact_account;
      const pendingIds=selectedMembership.pending_record_ids||[];
      if(!Array.isArray(pendingIds)||new Set(pendingIds).size!==pendingIds.length
        ||pendingIds.some(id=>allowed.has(id)||!facts?.records?.some(row=>row.record_ref.record_id===id)))fail();
      const pending=new Set(pendingIds);
      if(facts?.source_account_id!==contentId('ordinary-chronological-account',account)
        ||!Array.isArray(facts.records)
        ||facts.records.some(row=>!allowed.has(row.record_ref.record_id)&&!pending.has(row.record_ref.record_id)
          &&!(row.record_ref.concept_id==='process.material_event'
            &&row.record.value?.occurrence_scope==='MEETING_DETAIL'
            &&['CONFLICTING','UNRESOLVED'].includes(row.checks?.model?.state)))
        ||!equal(facts.records.filter(row=>allowed.has(row.record_ref.record_id))
          .map(row=>({...row.record,evidence_span_ids:row.selected_evidence_span_ids})),selectedMembership.records))fail();
      resolveSelected=createSelectedReferenceResolver(facts,{draft_correction_input});
      if(draft_correction_input!==null)correctedIds=new Set(facts.records.filter(row=>row.draft_correction_lineage).map(row=>row.record_ref.record_id));
      selectedEvidence=new Map(facts.evidence_catalog.map(row=>[row.evidence_span_id,row]));
    }
    selectedRecords=new Map();
    for(const record of selectedMembership.records) {
      const original=fullRecords.get(record?.record_id);
      if(!original||!allowed.has(record.record_id)||selectedRecords.has(record.record_id)
        ||!['occurrence_id','concept_id','record_kind','selected_revision_id','value']
          .every(key=>equal(original[key],record[key]))
        ||!Array.isArray(record.evidence_span_ids)||!record.evidence_span_ids.length
        ||new Set(record.evidence_span_ids).size!==record.evidence_span_ids.length
        ||record.evidence_span_ids.some(id=>!original.evidence_span_ids.includes(id)))fail();
      selectedRecords.set(record.record_id,record);
      fullRecords.set(record.record_id,record);
    }
    if(selectedRecords.size!==allowed.size)fail();
    for(const group of selectedMembership.groups) {
      if(!exactKeys(group,['anchor_occurrence_id','anchor_record_id','member_record_ids'])
        ||!OCCURRENCE_ID.test(group.anchor_occurrence_id||'')
        ||selectedGroups.has(group.anchor_occurrence_id)
        ||!selectedRecords.has(group.anchor_record_id)||!Array.isArray(group.member_record_ids)
        ||new Set(group.member_record_ids).size!==group.member_record_ids.length
        ||group.member_record_ids.includes(group.anchor_record_id)
        ||group.member_record_ids.some(id=>!selectedRecords.has(id)))fail();
      selectedGroups.set(group.anchor_occurrence_id,group);
    }
  }
  const eligible=occurrences.map(occurrence=>({...occurrence,
    records:occurrence.records.filter(record=>allowed.has(record.record_id))
      .map(record=>selectedRecords?.get(record.record_id)||record)}))
    .filter(occurrence=>occurrence.records.length>0);
  const byOccurrence=new Map(eligible.map(row=>[row.occurrence_id,row]));
  const byRecord=new Map(eligible.flatMap(occurrence=>occurrence.records
    .map(record=>[record.record_id,{occurrence,record}])));
  const byEvidence=new Map();
  for(const occurrence of eligible)for(const record of occurrence.records)
    for(const id of record.evidence_span_ids) {
      const key=`${record.concept_id}\0${id}`;
      byEvidence.set(key,[...(byEvidence.get(key)||[]),occurrence]);
    }
  if(draft_correction_input!==null&&correctedIds===null)fail();
  const anchorPairs=approvedAnchorPairs(approvedMeetingAnchors,account,fullRecords,allowed,correctedIds);
  if(!exactKeys(proposed,['schema','ordinary_chronological_account_id','analysis_snapshot_id',
    'read_scope','display_groups'])||proposed.schema!==DISPLAY_GROUP_LIST_SCHEMA
    ||proposed.ordinary_chronological_account_id!==contentId('ordinary-chronological-account',account)
    ||proposed.analysis_snapshot_id!==account.analysis_snapshot_id
    ||!equal(proposed.read_scope,account.read_scope)||!Array.isArray(proposed.display_groups))fail();
  if(selectedRecords&&selectedGroups.size!==proposed.display_groups.length)fail();

  function typedMeetingTargets(occurrence,approved) {
    const targets=[];
    for(const record of occurrence.records) {
      const value=record.value;
      const meetingChild=!occursOutsideMeeting(value)&&(record.concept_id==='meeting.attendance'
        ||Object.hasOwn(value||{},'meeting_reference')
        ||['governance.decision','process.material_event','adviser.advice'].includes(record.concept_id));
      if(!meetingChild)continue;
      if(hasDedicatedMeetingOwner(selectedMembership?.fact_account,record)){
        const ref=value.meeting_reference;
        if(!ref||typeof resolveSelected!=='function')fail();
        const resolved=resolveSelected(ref,'meeting.occurrence');
        if(resolved.state!=='RESOLVED'||!byRecord.has(resolved.record_ref.record_id))fail();
        targets.push(byRecord.get(resolved.record_ref.record_id).occurrence);
        continue;
      }
      if(reviewedPolicy(approved?.meeting_reference_policy)
        &&approved.child_candidate_id===record.record_id) {
        if(approved.meeting_reference_policy===VERIFIED_MEETING_REFERENCE_POLICY){
          const childEvidence=selectedEvidence?.get(approved.child_evidence_span_id);
          if(!childEvidence||childEvidence.document_id!==approved.document_id||childEvidence.source_unit_id!==approved.source_unit_id
            ||value.meeting_reference!=null&&value.meeting_reference.evidence_span_id!==approved.meeting_evidence_span_id)fail();
        }
        const resolved=resolveMeetingOwnerReferences(value,approved.meeting_reference_policy,
          [...byRecord.values()].map(row=>row.record),resolveSelected);
        if(resolved.conflict||resolved.target_record_ids.some(id=>id!==approved.meeting_candidate_id))fail();
        targets.push(...resolved.target_record_ids.map(id=>byRecord.get(id).occurrence));
        continue;
      }
      for(const ref of references(value).filter(row=>row.concept_id==='meeting.occurrence')) {
        if(ref.kind==='CANDIDATE') {
          const match=byRecord.get(ref.candidate_id);
          if(match?.record.concept_id==='meeting.occurrence'
            &&match.record.evidence_span_ids.includes(ref.evidence_span_id))targets.push(match.occurrence);
        } else {
          const matches=[...new Set(byEvidence.get(`meeting.occurrence\0${ref.evidence_span_id}`)||[])];
          if(selectedRecords)targets.push(...matches);
          else if(matches.length===1)targets.push(matches[0]);
        }
      }
    }
    return [...new Set(targets.map(row=>row.occurrence_id))];
  }

  const assigned=new Set(),anchors=new Set();
  for(const group of proposed.display_groups) {
    if(!exactKeys(group,['anchor_occurrence_id','member_occurrence_ids',
      'supporting_evidence_span_ids','basis'])
      ||!OCCURRENCE_ID.test(group.anchor_occurrence_id||'')
      ||!Array.isArray(group.member_occurrence_ids)
      ||group.member_occurrence_ids.some(id=>!OCCURRENCE_ID.test(id||''))
      ||new Set(group.member_occurrence_ids).size!==group.member_occurrence_ids.length
      ||group.member_occurrence_ids.includes(group.anchor_occurrence_id)
      ||!Array.isArray(group.supporting_evidence_span_ids)
      ||group.supporting_evidence_span_ids.length===0
      ||group.supporting_evidence_span_ids.some(id=>!EVIDENCE_ID.test(id||''))
      ||new Set(group.supporting_evidence_span_ids).size!==group.supporting_evidence_span_ids.length
      ||!BASES.has(group.basis)||anchors.has(group.anchor_occurrence_id))fail();
    const occurrenceIds=[group.anchor_occurrence_id,...group.member_occurrence_ids];
    if(occurrenceIds.some(id=>!byOccurrence.has(id)||assigned.has(id)))fail();
    const anchor=byOccurrence.get(group.anchor_occurrence_id);
    if(anchor.records.some(record=>record.concept_id==='process.material_event'
      &&record.value?.occurrence_scope==='MEETING_DETAIL'))fail();
    const selectedGroup=selectedGroups.get(group.anchor_occurrence_id);
    const selectedIds=selectedGroup&&new Set([selectedGroup.anchor_record_id,...selectedGroup.member_record_ids]);
    if(selectedRecords&&(!selectedGroup
      ||selectedRecords.get(selectedGroup.anchor_record_id).occurrence_id!==anchor.occurrence_id
      ||!equal([...new Set([...selectedIds].map(id=>selectedRecords.get(id).occurrence_id))].sort(),
        [...occurrenceIds].sort())
      ||(group.basis==='BOARD_MEETING_CARD'
        &&selectedRecords.get(selectedGroup.anchor_record_id).concept_id!=='meeting.occurrence')))fail();
    if(group.basis==='BOARD_MEETING_CARD'
      &&!anchor.records.some(record=>record.concept_id==='meeting.occurrence'))fail();
    if(group.basis==='STANDALONE_BOARD_DECISION'
      &&(group.member_occurrence_ids.length!==0
        ||anchor.records.some(record=>record.concept_id==='meeting.occurrence')
        ||!anchor.records.some(record=>record.concept_id==='governance.decision')))fail();
    const evidence=new Set(group.supporting_evidence_span_ids);
    const rows=occurrenceIds.map(id=>{
      const occurrence=byOccurrence.get(id);
      return selectedIds?{...occurrence,records:occurrence.records.filter(record=>selectedIds.has(record.record_id))}:occurrence;
    });
    if(group.supporting_evidence_span_ids.some(id=>!rows.some(row=>row.records
      .some(record=>record.evidence_span_ids.includes(id))))
      ||rows.some(row=>!row.records.some(record=>record.evidence_span_ids.some(id=>evidence.has(id)))))fail();
    const memberRows=selectedGroup?rows.flatMap(occurrence=>occurrence.records
      .filter(record=>record.record_id!==selectedGroup.anchor_record_id)
      .map(record=>({...occurrence,records:[record]}))):group.member_occurrence_ids.map(id=>byOccurrence.get(id));
    for(const member of memberRows) {
      const approved=anchorPairs.get(`${group.anchor_occurrence_id}\0${member.occurrence_id}`);
      const sameMeeting=approved?.basis==='SOURCE_REVIEWED_SAME_MEETING';
      if(sameMeeting){
        const childEvidence=selectedEvidence?.get(approved.child_evidence_span_id);
        const meetingEvidence=selectedEvidence?.get(approved.meeting_evidence_span_id);
        if(!selectedGroup||!resolveSelected||!childEvidence||!meetingEvidence
          ||childEvidence.document_id!==approved.document_id||childEvidence.source_unit_id!==approved.source_unit_id
          ||meetingEvidence.document_id!==approved.document_id
          ||anchor.timing?.state!=='EXACT_DATE'||member.timing?.state!=='EXACT_DATE'
          ||anchor.timing.sort_key!==member.timing.sort_key)fail();
      }
      if(member.records.some(record=>record.concept_id==='meeting.occurrence'&&!sameMeeting
        ||occursOutsideMeeting(record.value)))fail();
      if(anchor.timing?.state==='EXACT_DATE'&&member.timing?.state==='EXACT_DATE'
        &&anchor.timing.sort_key!==member.timing.sort_key)fail();
      if(reviewedPolicy(approved?.meeting_reference_policy)
        &&(member.records.length!==1||!evidence.has(approved.child_evidence_span_id)||!evidence.has(approved.meeting_evidence_span_id)
          ||!member.records.some(record=>record.record_id===approved.child_candidate_id)
          ||!anchor.records.some(record=>record.record_id===approved.meeting_candidate_id)
          ||selectedGroup&&approved.meeting_candidate_id!==selectedGroup.anchor_record_id))fail();
      const typed=typedMeetingTargets(member,approved);
      if(reviewedPolicy(approved?.meeting_reference_policy)
        &&(typed.length>1||typed.length===1&&typed[0]!==group.anchor_occurrence_id))fail();
      if(selectedGroup&&(typed.length>1||(typed.length===1&&typed[0]!==group.anchor_occurrence_id)))fail();
      if(!(typed.length===1&&typed[0]===group.anchor_occurrence_id)
        &&!(approved&&evidence.has(approved.child_evidence_span_id)
          &&evidence.has(approved.meeting_evidence_span_id)
          &&(!selectedGroup||(approved.child_candidate_id===member.records[0].record_id
            &&approved.meeting_candidate_id===selectedGroup.anchor_record_id))))fail();
    }
    anchors.add(group.anchor_occurrence_id);
    occurrenceIds.forEach(id=>assigned.add(id));
  }
  if(eligible.some(row=>!assigned.has(row.occurrence_id)&&row.records.some(record=>
    record.concept_id==='process.material_event'&&record.value?.occurrence_scope==='MEETING_DETAIL')))fail();
  return {schema:DISPLAY_GROUPS_SCHEMA,
    ordinary_chronological_account_id:proposed.ordinary_chronological_account_id,
    analysis_snapshot_id:account.analysis_snapshot_id,read_scope:clone(account.read_scope),
    display_groups:clone(proposed.display_groups),
    unmatched_occurrence_ids:eligible.map(row=>row.occurrence_id).filter(id=>!assigned.has(id))};
}

module.exports={projectOrdinaryReadingDisplayGroups,DISPLAY_GROUP_LIST_SCHEMA,DISPLAY_GROUPS_SCHEMA,
  MEETING_ANCHORS_SCHEMA,REVIEWED_MEETING_ANCHORS_SCHEMA,DRAFT_CORRECTION_MEETING_ANCHORS_SCHEMA};
