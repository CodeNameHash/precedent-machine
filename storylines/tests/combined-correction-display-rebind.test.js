'use strict';

const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {contentId}=require('../lib/storylines/phase0-analysis');
const {createSavedStorylineReadScopeReader}=require('../lib/server/storyline-read-scope');
const {loadLocalSourceBundle}=require('../lib/storylines/local-source-bundle');
const {classifyOrdinaryBackgroundRecordScope}=require('../lib/storylines/ordinary-background-record-scope');
const {createCombinedFactAccount}=require('../lib/server/combined-fact-account');
const {projectOrdinaryChronologicalAccount}=require('../lib/client/ordinary-chronological-account');
const {createCombinedEventAccount}=require('../lib/server/combined-event-account');
const {loadPreparedCollectiveReferenceCorrection,prepareCorrectionDisplayBindings}
  =require('../lib/server/combined-correction-display-rebind');
const {prepareMetseraEventAccount}=require('../scripts/experiments/prepare-metsera-event-account.cjs');

const root=path.resolve(__dirname,'..');
const correctionDirectory=path.join(root,'.extract-runs/collective-reference-correction-metsera-20260913');
const extractionDirectory=path.join(root,'.extract-runs/extraction-full-background-20260913');
const productDirectory=path.join(root,'.extract-runs/combined-product-metsera-20260913');
const analysisRunId='analysis-run:4d4781f8d39f1911b2693ae114291208d1bfaf0c206cc098c55364e217a645a2';
const basisFile=path.join(root,'.extract-runs/combined-product-metsera-20260913/lawyer-reading-previews',
  'e739f051eaedecf9c67d282de5444f5fcefc2bcad79bde8ad52e10ea05341e12.basis.json');
const available=[correctionDirectory,extractionDirectory,basisFile].every(value=>fs.existsSync(value));
const read=file=>JSON.parse(fs.readFileSync(file,'utf8'));
let preparedPromise;
let fixtureBasePromise;

function selectedReference(selection,facts) {
  const fact=facts.records.find(row=>row.record_ref.record_id===selection.record_ref.record_id);
  if(!fact)throw Error('TEST_SELECTED_FACT_MISSING');
  const kept=selection.evidence_span_ids.filter(id=>fact.selected_evidence_span_ids.includes(id));
  return {record_ref:structuredClone(fact.record_ref),
    evidence_span_ids:kept.length?kept:[...fact.selected_evidence_span_ids]};
}

async function successorAccounts(prepared,correction) {
  const audit=correction.reference_change_audit;
  const revision=correction.proposed_snapshot.revisions.find(row=>row.revision_id===audit.proposed_revision_id);
  const reader=createSavedStorylineReadScopeReader({directory:productDirectory,
    reviewStore:{readByStorylineReleaseId:async()=>null}});
  const scope=structuredClone(await reader.read({analysis_run_id:analysisRunId}));
  scope.analysis_snapshot_id=correction.proposed_snapshot.analysis_snapshot_id;
  const proposal=scope.proposals.find(row=>row.candidate_id===revision.candidate_id);
  proposal.revisions.push(structuredClone(revision));
  const selections=correction.proposed_selections;
  const sourceAccount=projectOrdinaryChronologicalAccount(scope,
    {automated_source_correction_selections:selections});
  const source=loadLocalSourceBundle({directory:productDirectory});
  const factAccount=createCombinedFactAccount({snapshot:correction.proposed_snapshot,read_scope:scope,
    background_scope:classifyOrdinaryBackgroundRecordScope({analysis_snapshot:correction.proposed_snapshot}),
    canonical_bytes:source.readCanonicalBytes(),
    evidence_catalog:await reader.readAllEvidence({analysis_run_id:analysisRunId},{before_bytes:0,after_bytes:0}),
    automated_source_correction_selections:selections});
  const map=selection=>selectedReference(selection,factAccount);
  const eventDraft={fact_account_id:factAccount.account_id,events:prepared.event_draft.events.map(event=>({
    anchor:map(event.anchor),members:event.members.map(map),context:event.context.map(map),claims:[]}))};
  const membershipLinks=prepared.membership_links.map(link=>({fact_account_id:factAccount.account_id,
    anchor:map(link.anchor),member:map(link.member),relation:link.relation}));
  const oldLinks=new Map(prepared.event_account.events.flatMap(event=>event.membership_links||[])
    .map(link=>[`${link.anchor.record_ref.record_id}\0${link.member.record_ref.record_id}`,link.link_id]));
  const newLinks=new Map(membershipLinks.map(link=>[oldLinks.get(`${link.anchor.record_ref.record_id}\0${link.member.record_ref.record_id}`),
    contentId('combined-event-membership-link',link)]));
  const assessments=prepared.assessments.map(row=>({...row,target_id:newLinks.get(row.target_id)}));
  const meetingAnchors={...structuredClone(prepared.meeting_anchors),
    ordinary_chronological_account_id:factAccount.source_account_id,
    analysis_snapshot_id:correction.proposed_snapshot.analysis_snapshot_id};
  const eventAccount=createCombinedEventAccount({source_account:sourceAccount,fact_account:factAccount,event_draft:eventDraft,
    meeting_anchors:meetingAnchors,membership_links:membershipLinks,assessments});
  return {source_account:sourceAccount,fact_account:factAccount,event_account:eventAccount};
}

async function fixture() {
  fixtureBasePromise||=(async()=>{
    const correction=loadPreparedCollectiveReferenceCorrection(correctionDirectory);
    preparedPromise||=prepareMetseraEventAccount();
    const basis=read(basisFile),prepared=structuredClone(await preparedPromise);
    const parent={source_account:prepared.source_account,fact_account:prepared.fact_account,event_account:prepared.event_account,
      display_event_account:basis.event_account};
    const successor=await successorAccounts(prepared,correction);
    return {correction,parent,
      successor,local_refs:prepared.local_refs,chart:read(path.join(extractionDirectory,'proposed-proposal-chart-v3.json')),
      event_relationships:read(path.join(extractionDirectory,'reading-event-links-v2.json')),
      timeline_groups:read(path.join(extractionDirectory,'reading-timeline-groups-v4.json'))};
  })();
  return structuredClone(await fixtureBasePromise);
}

function resealAccounts(value) {
  delete value.successor.fact_account.account_id;
  value.successor.fact_account.account_id=contentId('combined-fact-account',value.successor.fact_account);
  value.successor.event_account.fact_account_id=value.successor.fact_account.account_id;
  delete value.successor.event_account.event_account_id;
  value.successor.event_account.event_account_id=contentId('combined-event-account',value.successor.event_account);
}

function correctedTargetId(value) {
  return value.correction.proposed_snapshot.revisions.find(row=>row.revision_id
    ===value.correction.reference_change_audit.proposed_revision_id).candidate_id;
}

test('actual prepared collective correction yields successor-only display bindings without selecting or writing it',
  {skip:available?false:'Private recorded correction is not present.'},async()=>{
    const value=await fixture();const result=prepareCorrectionDisplayBindings(value);
    assert.equal(result.correction.field,'member_bid_references');
    assert.equal(result.correction.parent_revision_id,value.correction.reference_change_audit.prior_revision_id);
    assert.equal(result.correction.successor_revision_id,value.correction.reference_change_audit.proposed_revision_id);
    assert.equal(result.correction.context_event_ids.length,4);
    assert.equal(result.correction.direct_claim_count,0);
    const revision=value.correction.proposed_snapshot.revisions.find(row=>row.revision_id
      ===value.correction.reference_change_audit.proposed_revision_id);
    assert.deepEqual(value.successor.fact_account.records.find(row=>row.record_ref.record_id===revision.candidate_id)
      .selected_evidence_span_ids,[...revision.evidence_span_ids].sort());
    assert.equal(result.verified_references.chart,38);
    assert.equal(result.verified_references.event_relationships,162);
    assert.equal(result.verified_references.timeline_groups,16);
    assert.deepEqual(result.successor_bindings.chart,{source_account_id:value.successor.fact_account.source_account_id,
      fact_account_id:value.successor.fact_account.account_id,event_account_id:value.successor.event_account.event_account_id});
    assert.equal(result.successor_bindings.event_relationships.reference_bindings.length,
      value.event_relationships.reference_bindings.length);
    assert.equal(result.successor_bindings.timeline_groups.fact_account_id,value.successor.fact_account.account_id);
    assert.equal(value.correction.preparation.state,'PREPARED_NOT_SELECTED');
  });

test('loader refuses changed saved correction bytes and symlinked package files',{skip:available?false:'Private recorded correction is not present.'},()=>{
  const directory=fs.mkdtempSync(path.join(require('node:os').tmpdir(),'collective-correction-'));
  try {
    for(const name of fs.readdirSync(correctionDirectory))fs.copyFileSync(path.join(correctionDirectory,name),path.join(directory,name));
    fs.appendFileSync(path.join(directory,'reference-change-audit.json'),' ');
    assert.throws(()=>loadPreparedCollectiveReferenceCorrection(directory),/CORRECTION_FILE_CHANGED/);
    fs.copyFileSync(path.join(correctionDirectory,'reference-change-audit.json'),path.join(directory,'reference-change-audit.json'));
    fs.renameSync(path.join(directory,'recorded-model-run.json'),path.join(directory,'run-target.json'));
    fs.symlinkSync(path.join(directory,'run-target.json'),path.join(directory,'recorded-model-run.json'));
    assert.throws(()=>loadPreparedCollectiveReferenceCorrection(directory),/CORRECTION_FILE_INVALID/);
  } finally {fs.rmSync(directory,{recursive:true,force:true});}
});

test('parent, successor and one-field correction identities cannot be rebound',{skip:available?false:'Private recorded correction is not present.'},async()=>{
  const mutations=[
    value=>{value.parent.fact_account.source_binding.analysis_snapshot_id='analysis-snapshot:'+'f'.repeat(64);},
    value=>{value.correction.reference_change_audit.changed_fields=['label','member_bid_references'];},
    value=>{value.correction.reference_change_audit.prior_revision_id='revision:'+'f'.repeat(64);},
    value=>{value.successor.fact_account.records.find(row=>row.record_ref.record_id===value.correction.proposed_snapshot.revisions
      .find(revision=>revision.revision_id===value.correction.reference_change_audit.proposed_revision_id).candidate_id).record.value.label='Other label';resealAccounts(value);}
  ];
  for(const mutate of mutations){const value=await fixture();mutate(value);assert.throws(()=>prepareCorrectionDisplayBindings(value));}
});

test('selected display values, ownership and source bindings must remain exact',{skip:available?false:'Private recorded correction is not present.'},async()=>{
  const changedValue=await fixture();
  const recordId=changedValue.chart.selections[0].expected.proposal_record_id;
  changedValue.successor.fact_account.records.find(row=>row.record_ref.record_id===recordId).record.value.bidder='Changed';
  resealAccounts(changedValue);
  assert.throws(()=>prepareCorrectionDisplayBindings(changedValue),/UNCHANGED_RECORD_CHANGED/);

  const changedOwner=await fixture();const ownerId=changedOwner.timeline_groups.groups[0].member_refs[0];
  const localKey=`${ownerId.window_id}\0${ownerId.candidate_ref}`;
  const candidateId=changedOwner.local_refs.find(row=>row.key===localKey).candidate_id;
  const selected=changedOwner.successor.event_account.events.flatMap(event=>[event.anchor,...event.members,...event.context])
    .find(row=>row.record_ref.record_id===candidateId);
  const destination=changedOwner.successor.event_account.events.find(event=>![event.anchor,...event.members,...event.context]
    .some(row=>row.record_ref.record_id===candidateId));
  destination.context.push(structuredClone(selected));
  delete changedOwner.successor.event_account.event_account_id;
  changedOwner.successor.event_account.event_account_id=contentId('combined-event-account',changedOwner.successor.event_account);
  assert.throws(()=>prepareCorrectionDisplayBindings(changedOwner),/DISPLAY_SELECTED_OWNERSHIP_CHANGED/);

  const rebound=await fixture();rebound.event_relationships.reference_bindings[0].record_ref.selected_revision_id='revision:'+'f'.repeat(64);
  assert.throws(()=>prepareCorrectionDisplayBindings(rebound),/EVENT_RELATIONSHIP_BINDING_INVALID/);
});

test('a successor context cannot use a nonexistent selected revision after resealing',
  {skip:available?false:'Private recorded correction is not present.'},async()=>{
    const stale=await fixture(),target=correctedTargetId(stale);
    const context=stale.successor.event_account.events.flatMap(event=>event.context)
      .find(row=>row.record_ref.record_id===target);
    assert(context);context.record_ref.selected_revision_id='revision:'+'f'.repeat(64);
    delete stale.successor.event_account.event_account_id;
    stale.successor.event_account.event_account_id=contentId('combined-event-account',stale.successor.event_account);
    assert.throws(()=>prepareCorrectionDisplayBindings(stale),/ACCOUNT_REFERENCE_INVALID/);
  });

test('the corrected target cannot discard its selected evidence after resealing',
  {skip:available?false:'Private recorded correction is not present.'},async()=>{
    const empty=await fixture(),record=empty.successor.fact_account.records
      .find(row=>row.record_ref.record_id===correctedTargetId(empty));
    assert(record);record.selected_evidence_span_ids=[];
    resealAccounts(empty);
    assert.throws(()=>prepareCorrectionDisplayBindings(empty),/ACCOUNT_REFERENCE_INVALID/);
  });

test('recorded correction model output cannot be invented after preparation',
  {skip:available?false:'Private recorded correction is not present.'},async()=>{
    const value=await fixture();
    value.correction.recorded_model_run.response.output={invented:true};
    assert.throws(()=>prepareCorrectionDisplayBindings(value),/CORRECTION_MODEL_RUN_INVALID/);
  });

test('a reference correction cannot fabricate human acceptance or other target metadata',
  {skip:available?false:'Private recorded correction is not present.'},async()=>{
    const value=await fixture(),target=value.successor.fact_account.records.find(row=>row.record_ref.record_id===correctedTargetId(value));
    target.checks.human={state:'ACCEPTED',review_reference:'invented-review'};
    target.record.review_state='ACCEPTED';resealAccounts(value);
    assert.throws(()=>prepareCorrectionDisplayBindings(value),/CORRECTED_RECORD_METADATA_CHANGED/);
  });

test('successor event context must retain nonempty selected evidence',
  {skip:available?false:'Private recorded correction is not present.'},async()=>{
    const value=await fixture(),target=correctedTargetId(value);
    value.successor.event_account.events.flatMap(event=>event.context).find(row=>row.record_ref.record_id===target).evidence_span_ids=[];
    delete value.successor.event_account.event_account_id;
    value.successor.event_account.event_account_id=contentId('combined-event-account',value.successor.event_account);
    assert.throws(()=>prepareCorrectionDisplayBindings(value),/ACCOUNT_REFERENCE_INVALID/);
  });

test('a dependent display that selects the corrected collective label requires its own rebuild',{skip:available?false:'Private recorded correction is not present.'},async()=>{
  const value=await fixture(),target=value.correction.proposed_snapshot.revisions
    .find(row=>row.revision_id===value.correction.reference_change_audit.proposed_revision_id).candidate_id;
  const local=value.local_refs.find(row=>row.candidate_id===target),[window_id,candidate_ref]=local.key.split('\0');
  value.timeline_groups.groups[0].additional_support_refs.push({window_id,candidate_ref});
  assert.throws(()=>prepareCorrectionDisplayBindings(value),/DISPLAY_SELECTS_CORRECTED_RECORD/);
});
