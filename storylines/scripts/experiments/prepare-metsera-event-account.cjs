'use strict';
const fs=require('node:fs');
const path=require('node:path');
const {createHash}=require('node:crypto');
const {isDeepStrictEqual}=require('node:util');
const {contentId}=require('../../lib/storylines/phase0-analysis');
const {createFilePhase1AStore}=require('../../lib/storylines/phase1a-store');
const {getProcessProfileDefinition}=require('../../lib/storylines/process-profile-runtime');
const {createSavedStorylineReadScopeReader}=require('../../lib/server/storyline-read-scope');
const {loadLocalSourceBundle}=require('../../lib/storylines/local-source-bundle');
const {classifyOrdinaryBackgroundRecordScope}=require('../../lib/storylines/ordinary-background-record-scope');
const {createCombinedFactAccount}=require('../../lib/server/combined-fact-account');
const {projectOrdinaryChronologicalAccount}=require('../../lib/client/ordinary-chronological-account');
const {createCombinedEventAccount}=require('../../lib/server/combined-event-account');
const {buildCombinedReferenceLimitations}=require('../../lib/server/combined-reference-limitations');
const {MEETING_ANCHORS_SCHEMA}=require('../../lib/storylines/ordinary-reading-display-groups');
const {readFullBackgroundDetailedResults}=require('./read-full-background-results.cjs');
const ROOT=path.resolve(__dirname,'../..');
const DIRECTORY=path.join(ROOT,'.extract-runs/extraction-full-background-20260913');
const PRODUCT=path.join(ROOT,'.extract-runs/combined-product-metsera-20260913');
const RUN='analysis-run:4d4781f8d39f1911b2693ae114291208d1bfaf0c206cc098c55364e217a645a2';
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
const localKey=ref=>`${ref.window_id}\0${ref.candidate_ref}`;

function bindRecordedCandidateRefs({snapshot,inputs,recorded}) {
  const concepts=getProcessProfileDefinition(snapshot.extraction_profile).concepts;
  const mapped=new Map(),candidateIds=new Set();
  for(const call of recorded.calls) {
    const window=inputs.windows.find(row=>row.id===call.role);
    const result=call.expanded||JSON.parse(fs.readFileSync(path.resolve(ROOT,window.reuse.relative_path))).output;
    const owned=new Set(window.owned_indices.map(index=>inputs.source_units[index].source_unit_id));
    for(const group of result.group_outputs)for(const raw of group.output.candidates) {
      if(!owned.has(raw.source_unit_id))continue;
      const fields=Object.entries(concepts[raw.concept_id].value_schema)
        .filter(([,definition])=>!['reference','reference_array'].includes(definition.type)).map(([name])=>name);
      const matches=snapshot.candidates.filter(row=>row.source_unit_id===raw.source_unit_id
        &&row.route_provenance?.structural_group_id===group.structural_group_id
        &&row.concept_id===raw.concept_id&&row.evidence.quotation===raw.quotation
        &&fields.every(field=>isDeepStrictEqual(row.value[field],raw.value[field])));
      const key=localKey({window_id:call.role,candidate_ref:raw.candidate_ref});
      if(matches.length!==1||mapped.has(key)||candidateIds.has(matches[0].candidate_id)) {
        throw Error('EVENT_PREPARATION_LOCAL_REFERENCE_AMBIGUOUS: '+key);
      }
      mapped.set(key,matches[0]);candidateIds.add(matches[0].candidate_id);
    }
  }
  if(candidateIds.size!==snapshot.candidates.length)throw Error('EVENT_PREPARATION_LOCAL_REFERENCE_INCOMPLETE');
  return mapped;
}

function readMembership(filename,inputs) {
  const bytes=fs.readFileSync(path.join(DIRECTORY,filename)),data=JSON.parse(bytes);
  if(data.schema!=='source-checked-proposed-event-membership/1'||data.fact_acceptance!==false
    ||!Array.isArray(data.events))throw Error('EVENT_PREPARATION_MEMBERSHIP_INVALID');
  const sources=data.source_artifacts||data.windows?.map(row=>({file:row.result_path,sha256:row.result_sha256}))||[];
  for(const source of sources) {
    const location=source.file.startsWith('.extract-runs/')?path.resolve(ROOT,source.file):path.join(DIRECTORY,source.file);
    if(!location.startsWith(ROOT+path.sep)||hash(fs.readFileSync(location))!==source.sha256)throw Error('EVENT_PREPARATION_ARTIFACT_CHANGED');
  }
  for(const event of data.events) {
    if(!Array.isArray(event.source_indices)||event.source_indices.some(i=>!Number.isInteger(i)||!inputs.source_units[i])) {
      throw Error('EVENT_PREPARATION_SOURCE_INDEX_INVALID');
    }
    for(const evidence of event.grouping_evidence||[]) {
      const index=evidence.source_index??evidence.unit;
      if(!event.source_indices.includes(index)||typeof evidence.quotation!=='string'
        ||!inputs.source_units[index].text.includes(evidence.quotation))throw Error('EVENT_PREPARATION_GROUPING_QUOTE_INVALID');
    }
  }
  return {data,sha256:hash(bytes),filename};
}

async function prepareMetseraEventAccount({files=['event-membership-0-29.json','event-membership-30-64.json','event-membership-65-94.json'],
  include_reference_limitations=false,selection_file='automated-source-correction-selection-v3.json'}={}) {
  if(!/^automated-source-correction-selection-v[1-9][0-9]*\.json$/.test(selection_file)) {
    throw Error('EVENT_PREPARATION_SELECTION_VERSION_INVALID');
  }
  const inputBytes=fs.readFileSync(path.join(DIRECTORY,'inputs.json')),inputs=JSON.parse(inputBytes);
  const store=createFilePhase1AStore({directory:path.join(PRODUCT,'analysis'),readOnly:true});
  const selectionFile=path.join(PRODUCT,selection_file);
  if(!fs.existsSync(selectionFile))throw Error('EVENT_PREPARATION_SELECTION_VERSION_MISSING');
  const version=JSON.parse(fs.readFileSync(selectionFile)),selections=version.selections;
  const pinnedSnapshot={analysis_run_id:RUN,analysis_snapshot_id:version.snapshot_id};
  const reader=createSavedStorylineReadScopeReader({directory:PRODUCT,pinnedSnapshot,reviewStore:{readByStorylineReleaseId:async()=>null}});
  const read_scope={analysis_run_id:RUN},scope=await reader.read(read_scope);
  const snapshot=store.getSnapshot(scope.analysis_snapshot_id);
  const source_account=projectOrdinaryChronologicalAccount(scope,{automated_source_correction_selections:selections});
  const source=loadLocalSourceBundle({directory:PRODUCT});
  const fact_account=createCombinedFactAccount({snapshot,read_scope:scope,
    background_scope:classifyOrdinaryBackgroundRecordScope({analysis_snapshot:snapshot}),
    canonical_bytes:source.readCanonicalBytes(),evidence_catalog:await reader.readAllEvidence(read_scope,{before_bytes:0,after_bytes:0}),
    automated_source_correction_selections:selections});
  const localRefs=bindRecordedCandidateRefs({snapshot,inputs,recorded:readFullBackgroundDetailedResults({directory:DIRECTORY})});
  const byId=new Map(fact_account.records.map(row=>[row.record_ref.record_id,row]));
  const select=ref=>{
    const candidate=localRefs.get(localKey(ref)),fact=candidate&&byId.get(candidate.candidate_id);
    if(!fact)throw Error('EVENT_PREPARATION_SELECTED_RECORD_MISSING: '+localKey(ref));
    return {record_ref:fact.record_ref,evidence_span_ids:[...fact.selected_evidence_span_ids].sort()};
  };
  const memberships=files.map(filename=>readMembership(filename,inputs));
  const membership_links=[],assessments=[],anchors=[],events=[],failures=[];
  const anchorBase={schema:MEETING_ANCHORS_SCHEMA,ordinary_chronological_account_id:fact_account.source_account_id,
    analysis_snapshot_id:snapshot.analysis_snapshot_id,anchors,source_links:[]};
  const declared=[];
  for(const file of memberships)for(const proposed of file.data.events) {
    const anchor=select(proposed.anchor),members=proposed.owned_members.map(select),context=proposed.context_refs.map(select);
    const candidate=localRefs.get(localKey(proposed.anchor));
    const event={anchor,members,context,claims:[]},links=[],checks=[],meetingProofs=[];
    for(const member of members) {
      const memberCandidate=snapshot.candidates.find(row=>row.candidate_id===member.record_ref.record_id);
      if(anchor.record_ref.concept_id==='meeting.occurrence') {
        if(member.record_ref.occurrence_id===anchor.record_ref.occurrence_id)continue;
        meetingProofs.push({child_occurrence_id:member.record_ref.occurrence_id,meeting_occurrence_id:anchor.record_ref.occurrence_id,
          child_candidate_id:member.record_ref.record_id,meeting_candidate_id:anchor.record_ref.record_id,
          document_id:memberCandidate.document_id,source_unit_id:memberCandidate.source_unit_id,
          child_evidence_span_id:memberCandidate.evidence.evidence_span_id,meeting_evidence_span_id:candidate.evidence.evidence_span_id,
          basis:'EXPLICIT_SOURCE_MEETING_REFERENCE',unresolved_reference_id:null});
      } else {
        const value=byId.get(member.record_ref.record_id).record.value;
        if(member.record_ref.concept_id==='bid.change'&&value.revised_bid_reference
          ||member.record_ref.concept_id==='adviser.fee'&&value.engagement_reference)continue;
        const relation=['bid.proposal','negotiation.event'].includes(anchor.record_ref.concept_id)?'PROPOSAL_COMPONENT':
          ['process.signing','exclusivity.entered'].includes(anchor.record_ref.concept_id)?'AGREEMENT_TERM':'EVENT_COMPONENT';
        const link={fact_account_id:fact_account.account_id,anchor,member,relation};
        links.push(link);checks.push({target_id:contentId('combined-event-membership-link',link),state:'SUPPORTED',
          assessment_id:contentId('source-checked-membership-assessment',{artifact_sha256:file.sha256,anchor:proposed.anchor,member:member.record_ref})});
      }
    }
    try {
      createCombinedEventAccount({fact_account,source_account,event_draft:{fact_account_id:fact_account.account_id,events:[...events,event]},
        meeting_anchors:{...anchorBase,anchors:[...anchors,...meetingProofs]},membership_links:[...membership_links,...links],assessments:[...assessments,...checks]});
      events.push(event);anchors.push(...meetingProofs);membership_links.push(...links);assessments.push(...checks);
      declared.push({event_id:anchor.record_ref.occurrence_id,kind:proposed.kind,source_indices:proposed.source_indices,
        local_anchor:proposed.anchor,artifact_sha256:file.sha256,uncertainty:proposed.uncertainty||[]});
    } catch(error) {failures.push({anchor:proposed.anchor,kind:proposed.kind,error:error.message});}
  }
  const event_draft={fact_account_id:fact_account.account_id,events};
  const event_account=createCombinedEventAccount({fact_account,source_account,event_draft,meeting_anchors:anchorBase,membership_links,assessments});
  return {fact_account,source_account,event_account,event_draft,meeting_anchors:anchorBase,membership_links,assessments,
    ...(include_reference_limitations?{reference_limitations:buildCombinedReferenceLimitations({snapshot,fact_account,
      source_units:inputs.source_units,canonical_bytes:source.readCanonicalBytes()})}:{}),
    declared,failures,source_units:inputs.source_units,local_refs:[...localRefs].map(([key,candidate])=>({key,candidate_id:candidate.candidate_id}))};
}

if(require.main===module)prepareMetseraEventAccount().then(result=>console.log(JSON.stringify({
  events:result.event_account.events.length,unassigned:result.event_account.unassigned_fact_refs.length,failures:result.failures,
  fact_account_id:result.fact_account.account_id,event_account_id:result.event_account.event_account_id})))
  .catch(error=>{console.error(error.stack);process.exitCode=1;});
module.exports={bindRecordedCandidateRefs,readMembership,prepareMetseraEventAccount};
