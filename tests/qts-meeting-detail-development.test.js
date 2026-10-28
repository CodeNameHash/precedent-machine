const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const directory=path.resolve('.extract-runs/qts-meeting-detail-development-20261019');
const baseline=path.resolve('.extract-runs/qts-checked-response-development-20261019');
const replayDirectory=path.resolve('.extract-runs/qts-meeting-detail-development-replay-20261019');
const read=(dir,name)=>JSON.parse(fs.readFileSync(path.join(dir,name)));
const sha=bytes=>crypto.createHash('sha256').update(bytes).digest('hex');

test('saved 2.7 diagnostic keeps exact two-source scope and all original 2.6 evidence',{skip:!fs.existsSync(path.join(directory,'frozen.json'))},()=>{
  const frozen=read(directory,'frozen.json');assert.equal(frozen.maximum_calls,2);
  assert.equal(frozen.request_retries,0);assert.equal(frozen.stream_retries,0);
  assert.equal(frozen.acceptance,false);assert.equal(frozen.publication,false);
  for(const [name,hash]of Object.entries(frozen.baseline_files))assert.equal(sha(fs.readFileSync(path.join(baseline,name))),hash);
  for(const [name,hash]of Object.entries(frozen.files))assert.equal(sha(fs.readFileSync(path.join(directory,name))),hash);
  assert.deepEqual(read(directory,'sources.json'),read(baseline,'sources.json'));
  const first=read(directory,'stage-0-request.json');assert.equal(first.extraction_profile.version,'2.7.0');
  assert.deepEqual(first.source_unit,read(baseline,'stage-0-request.json').source_unit);
  assert.equal(first.section_context.candidates.length,0);
  assert(!JSON.stringify(first).includes('expected.json'));
});

test('corrected public replay retains raw prior references and resolves four details to the exact meeting without new calls',{skip:!fs.existsSync(path.join(replayDirectory,'receipt.json'))},()=>{
  const receipt=read(replayDirectory,'receipt.json'),snapshot=read(replayDirectory,'snapshot.json');
  assert.equal(receipt.live_provider_calls,0);assert.equal(receipt.saved_responses_replayed,2);
  assert.equal(receipt.completed_source_unit_ids.length,2);assert.equal(receipt.acceptance,false);
  assert.equal(sha(fs.readFileSync(path.join(replayDirectory,'snapshot.json'))),receipt.snapshot_sha256);
  for(const [name,hash]of Object.entries(receipt.original_files))assert.equal(sha(fs.readFileSync(path.join(directory,name))),hash);
  const meeting=snapshot.candidates.find(c=>c.concept_id==='meeting.occurrence');
  const details=snapshot.candidates.filter(c=>c.value.occurrence_scope==='MEETING_DETAIL');
  assert.equal(details.length,4);
  for(const detail of details){
    assert.equal(detail.value.meeting_reference.evidence_span_id,meeting.evidence.evidence_span_id);
    assert.equal(detail.value.meeting_reference.source_unit_id,meeting.source_unit_id);
    assert.equal(detail.value.proposal_response_category,null);
    assert.equal(detail.value.proposal_response_stated_reason,null);
  }
  const topics=details.map(c=>c.value.description).join(' ');
  assert.match(topics,/prospects as an independent public company/);assert.match(topics,/customer relationships/);
  const decision=snapshot.candidates.find(c=>c.concept_id==='governance.decision');
  const bid=snapshot.candidates.find(c=>c.concept_id==='bid.proposal');
  assert.equal(decision.value.proposal_response_category,'CONDITIONAL_REFUSAL');
  assert.equal(decision.value.proposal_response_stated_reason,null);
  assert(decision.value.related_event_references.some(ref=>ref.kind==='CANDIDATE'&&ref.candidate_id===bid.candidate_id));
  assert.match(decision.value.conditions.join(' '),/regular quarterly dividends through closing/);
  assert.match(decision.value.conditions.join(' '),/non-exclusive/);
  assert.match(decision.value.conditions.join(' '),/Other deal terms/);
  assert.match(fs.readFileSync(path.join(directory,'stage-1-response.json'),'utf8'),/PRIOR_CONTEXT/);
  assert(fs.existsSync(path.join(directory,'offline-validation-failure.json')));
});

test('second 2.7 request uses only fresh context and exact unchanged May13 source',{skip:!fs.existsSync(path.join(directory,'stage-1-request.json'))},()=>{
  const request=read(directory,'stage-1-request.json'),old=read(baseline,'stage-1-request.json');
  assert.deepEqual(request.source_unit,old.source_unit);
  assert.equal(request.section_context.candidates.length,6);
  const oldIds=new Set(old.section_context.candidates.map(c=>c.candidate_id));
  assert(request.section_context.candidates.every(c=>!oldIds.has(c.candidate_id)));
  const bid=request.section_context.candidates.find(c=>c.concept_id==='bid.proposal');
  assert.equal(bid.value.consideration,'$75.75 per share and payment of one additional quarterly dividend by the Company of $0.50 per share');
  assert.equal(bid.value.source_binding_characterisation,null);
  assert(!JSON.stringify(request).includes('expected.json'));
});

test('actual partial read retains four details; labelled downstream fixture groups and searches unchanged records',{skip:!fs.existsSync(path.join(replayDirectory,'receipt.json'))},async()=>{
  const {createPhase1AAnalysis,createMemoryPhase1AStore}=require('../lib/storylines/phase1a-analysis');
  const {loadLocalSourceBundle}=require('../lib/storylines/local-source-bundle');
  const {createStorylineReadScopeReader}=require('../lib/storylines/read-scope');
  const {projectOrdinaryChronologicalAccount}=require('../lib/client/ordinary-chronological-account');
  const {contentId}=require('../lib/storylines/phase0-analysis');
  const {projectOrdinaryReadingDisplayGroups,DISPLAY_GROUP_LIST_SCHEMA}=require('../lib/storylines/ordinary-reading-display-groups');
  const {searchOrdinaryAnalysis}=require('../lib/storylines/ordinary-analysis-search');
  const loaded=loadLocalSourceBundle({directory:path.resolve('.extract-runs/qts-extraction-completion-20261019')});
  const store=createMemoryPhase1AStore();let savedResponses=0;
  const provider={provider:'codex-cli',model:'gpt-6-astra',parameters:{},complete:async request=>{
    assert.equal(request.purpose,'source-unit-extraction','NO_RECONCILIATION_RESPONSE_AVAILABLE');
    assert.deepEqual(request,read(directory,`stage-${request.sequence_index}-request.json`));
    savedResponses++;return read(directory,`stage-${request.sequence_index}-response.json`);
  }};
  const engine=createPhase1AAnalysis({sourceCore:loaded.sourceCore,store,provider,extractionProfile:read(directory,'profile.json')});
  const started=await engine.startStorylineAnalysis(read(directory,'input.json'));
  await engine.resumeStorylineAnalysis(started.analysis_run_id);
  assert.equal(savedResponses,2);
  const reader=createStorylineReadScopeReader({analysisStore:store,reviewStore:{readByStorylineReleaseId:async()=>null},
    loadCanonicalSource:async()=>{throw Error('UNEXPECTED_SOURCE_LOAD');}});
  const actual=await reader.read({analysis_run_id:started.analysis_run_id});
  assert.notEqual(actual.status,'ready');
  assert.throws(()=>projectOrdinaryChronologicalAccount(actual),/INPUT_INVALID/);
  const originals=actual.proposals.filter(p=>p.value.occurrence_scope==='MEETING_DETAIL');
  assert.equal(originals.length,4);
  // This fixture tests representation only. The actual partial scope stays unchanged.
  const displayFixture={...structuredClone(actual),status:'ready'};
  const account=projectOrdinaryChronologicalAccount(displayFixture);
  const rows=[...account.dated_occurrences,...account.uncertain_occurrences];
  const meeting=rows.find(row=>row.records.some(r=>r.concept_id==='meeting.occurrence'));
  const children=rows.filter(row=>row.records.some(r=>r.value.occurrence_scope==='MEETING_DETAIL'));
  assert.equal(children.length,4);
  for(const original of originals){
    const record=children.flatMap(row=>row.records).find(r=>r.record_id===original.candidate_id);
    assert.deepEqual(record.value,original.value);
    assert.deepEqual(record.evidence_span_ids,original.evidence_span_ids);
  }
  const allowed=[meeting,...children].flatMap(row=>row.records.map(r=>r.record_id));
  const proposed={schema:DISPLAY_GROUP_LIST_SCHEMA,
    ordinary_chronological_account_id:contentId('ordinary-chronological-account',account),
    analysis_snapshot_id:account.analysis_snapshot_id,read_scope:account.read_scope,
    display_groups:[{anchor_occurrence_id:meeting.occurrence_id,
      member_occurrence_ids:children.map(row=>row.occurrence_id),
      supporting_evidence_span_ids:[...new Set([meeting,...children].flatMap(row=>row.records.flatMap(r=>r.evidence_span_ids)))],
      basis:'BOARD_MEETING_CARD'}]};
  const grouped=projectOrdinaryReadingDisplayGroups(account,allowed,proposed);
  assert.equal(grouped.display_groups.length,1);assert.deepEqual(grouped.unmatched_occurrence_ids,[]);
  const missing=structuredClone(proposed);missing.display_groups[0].member_occurrence_ids.pop();
  assert.throws(()=>projectOrdinaryReadingDisplayGroups(account,allowed,missing));
  const scopes=[{scope_key:'qts-two-source-display-fixture',label:'Two-source display fixture, not a completed account',lane:'DRAFT',
    ordinary_analysis_job_id:contentId('ordinary-analysis-job',{fixture:account.analysis_snapshot_id}),storyline_release_id:null,
    account,background_record_ids:allowed}];
  for(const original of originals){
    const result=searchOrdinaryAnalysis({scopes,query:{schema:'storylines-ordinary-analysis-search-query/1.2.0',
      scope_keys:[scopes[0].scope_key],bidder:null,event:null,date_from:null,date_to:null,cursor:null,limit:20,
      text:original.value.subject,topic:null,response_category:null}});
    assert(result.lanes.draft.some(row=>JSON.stringify(row).includes(original.candidate_id)));
    assert(result.lanes.draft.every(row=>row.eligible_for_precedent===false));
  }
  assert.notEqual(actual.status,'ready');
  assert.match(read(directory,'stage-1-source-review.json').qualification,/not as proof that independent business prospects/);
});
