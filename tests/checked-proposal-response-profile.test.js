const test = require('node:test');
const assert = require('node:assert/strict');
const { contentId } = require('../lib/storylines/phase0-analysis');
const fixture = require('./fixtures/qts-proposal-response-reference.json');
const { CHECKED_PROPOSAL_RESPONSE_PROFILE: profile, createProposalReferenceEligibility } = require('../lib/storylines/phase2-checked-proposal-response-profile');
const { AGGREGATE_PROCESS_PROFILE: oldProfile } = require('../lib/storylines/phase2-aggregate-process-profile');
const { resolveProcessValuesForProfile } = require('../lib/storylines/process-profile-runtime');
function seal(c) {
  const fields = ['concept_id','value','document_id','source_unit_id','evidence','producer_model_run_id','extraction_profile_id','extraction_profile_version','field_evidence'];
  c.candidate_id = contentId('candidate', Object.fromEntries(fields.map(k => [k,c[k]])));
}
function setup() {
  const bid = structuredClone(fixture.prior_bid); bid.extraction_profile_version = '2.6.0'; seal(bid);
  bid.reference_eligibility = createProposalReferenceEligibility(bid);
  const proposal = structuredClone(fixture.native);
  proposal.value.proposal_response_category = 'CONDITIONAL_REFUSAL';
  proposal.value.related_event_references = [{ kind:'PRIOR_CONTEXT',candidate_id:bid.candidate_id,concept_id:'bid.proposal',evidence_span_id:bid.evidence.evidence_span_id }];
  return { profile, proposals:[proposal], unit:fixture.source, contextPacket:{candidates:[bid]} };
}
test('new 2.6 converts exact eligible prior bid before category validation, old 2.5 still refuses', () => {
  const args=setup(); const result=resolveProcessValuesForProfile(args);
  assert.equal(result.values[0].proposal_response_category,'CONDITIONAL_REFUSAL');
  assert.equal(result.values[0].related_event_references[0].kind,'CANDIDATE');
  assert.deepEqual(result.generated_unresolved_references,[]);
  assert.throws(()=>resolveProcessValuesForProfile({...args,profile:oldProfile}),/PROPOSAL_RESPONSE_PROCESS_VALUE_INVALID/);
  assert.equal(oldProfile.version,'2.5.0');
  assert.match(oldProfile.concepts['governance.decision'].semantics,/prior-context or unresolved mention is insufficient/);
});
test('new category input refuses absent, foreign, held, ambiguous and changed eligibility', () => {
  for(const change of [
    a=>{delete a.contextPacket.candidates[0].reference_eligibility;},
    a=>{a.contextPacket.candidates=[];},
    a=>{a.contextPacket.candidates.push(structuredClone(a.contextPacket.candidates[0]));},
    a=>{a.contextPacket.candidates[0].evidence.document_id='foreign';},
    a=>{const b=a.contextPacket.candidates[0];b.disposition='review_queue';b.reference_eligibility=createProposalReferenceEligibility(b);},
    a=>{a.contextPacket.candidates[0].reference_eligibility.disposition='resolved';a.contextPacket.candidates[0].reference_eligibility.eligibility_id='changed';},
    a=>{a.contextPacket.candidates[0].evidence.verification_state='HELD';}
    ,a=>{a.contextPacket.candidates[0].value.bidder='Foreign bidder';}
    ,a=>{a.proposals[0].value.related_event_references[0].extra='not checked';}
  ]){const args=setup();change(args);assert.throws(()=>resolveProcessValuesForProfile(args));}
});

test('eligibility refuses foreign profile and evidence ownership even with a recomputed candidate ID', () => {
  for(const change of [b=>{b.extraction_profile_id='foreign';},b=>{b.extraction_profile_version='2.5.0';},
    b=>{b.evidence.document_id='foreign';},b=>{b.evidence.source_unit_id='foreign';}]) {
    const b=setup().contextPacket.candidates[0];change(b);seal(b);
    assert.throws(()=>createProposalReferenceEligibility(b));
  }
});

test('2.6 same-unit proposal source anchors require one exact matching proposal', () => {
  const args=setup(), bid=args.contextPacket.candidates[0];
  const quote=bid.evidence.quotation;
  const proposal={concept_id:'bid.proposal',value:bid.value,quotation:quote};
  args.proposals[0].value.related_event_references=[{kind:'SOURCE_ANCHOR',concept_id:'bid.proposal',quotation:quote}];
  args.proposals.push(proposal);
  args.verifyQuotation=()=>({...bid.evidence,document_id:args.unit.document_id,source_unit_id:args.unit.source_unit_id});
  assert.equal(resolveProcessValuesForProfile(args).values[0].related_event_references[0].kind,'SOURCE_ANCHOR');
  const absent={...args,proposals:[args.proposals[0]]};
  assert.throws(()=>resolveProcessValuesForProfile(absent));
  assert.throws(()=>resolveProcessValuesForProfile({...args,proposals:[...args.proposals,structuredClone(proposal)]}));
  assert.throws(()=>resolveProcessValuesForProfile({...args,verifyQuotation:()=>({verification_state:'NOT_FOUND'})}));
  const foreign=structuredClone(args.proposals[0]);
  foreign.value.related_event_references=[{kind:'SOURCE_ANCHOR',concept_id:'bid.proposal',document_id:'foreign',
    source_unit_id:bid.source_unit_id,evidence_span_id:bid.evidence.evidence_span_id}];
  assert.throws(()=>resolveProcessValuesForProfile({...args,proposals:[foreign,proposal]}));
});

test('2.6 context issues eligibility from exact originals; omitted option preserves old packet bytes', () => {
  const { reconstructSectionContext } = require('../lib/storylines/phase1a-section-context');
  const args=setup(), bid=args.contextPacket.candidates[0];
  delete bid.reference_eligibility;
  const input={manifest:{section_manifest_id:'manifest:test',units:[{source_unit_id:bid.source_unit_id,sequence_index:0}]},
    unitResults:{[bid.source_unit_id]:{candidates:[bid]}},nextSequenceIndex:1,
    limits:{max_context_items:10,max_context_bytes:128*1024}};
  const old=reconstructSectionContext(input);
  assert.equal(old.packet.candidates[0].reference_eligibility,undefined);
  assert.equal(JSON.stringify(old),JSON.stringify(reconstructSectionContext({...input,referenceEligibilityVersion:undefined})));
  const next=reconstructSectionContext({...input,referenceEligibilityVersion:'1.0.0'});
  assert.equal(next.packet.candidates[0].reference_eligibility.status,'ELIGIBLE');
  assert.equal(resolveProcessValuesForProfile({...args,contextPacket:next.packet}).values[0].proposal_response_category,'CONDITIONAL_REFUSAL');
  bid.disposition='review_queue';
  const held=reconstructSectionContext({...input,referenceEligibilityVersion:'1.0.0'});
  assert.equal(held.packet.candidates[0].reference_eligibility.status,'INELIGIBLE');
  assert.throws(()=>resolveProcessValuesForProfile({...args,contextPacket:held.packet}));
  bid.value.bidder='Changed';
  assert.throws(()=>reconstructSectionContext({...input,referenceEligibilityVersion:'1.0.0'}),/CANDIDATE_CHANGED/);
});

test('2.6 source audit selects exact new profile and refuses weaker review', () => {
  const audit=require('../lib/storylines/phase1c-candidate-source-audit');
  assert.equal(audit.assertCandidateSourceAuditSnapshotProfile({extraction_profile:profile},
    audit.PHASE2_CONCEPT_FIT_SOURCE_AUDIT_PROFILE),'PHASE2_CONCEPT_FIT');
  assert.throws(()=>audit.assertCandidateSourceAuditSnapshotProfile({extraction_profile:profile},
    audit.PHASE2_CANDIDATE_SOURCE_AUDIT_PROFILE),/SELECTION_REQUIRED/);
});

test('2.6 provider uses exact response and aggregate guidance, with stale profile refusal before transport', async () => {
  const crypto=require('node:crypto');
  const audit=require('../lib/storylines/phase1c-candidate-source-audit');
  const {createCodexCliModelProvider}=require('../lib/storylines/codex-cli-model-provider');
  const stable=v=>Array.isArray(v)?v.map(stable):v&&typeof v==='object'
    ?Object.fromEntries(Object.keys(v).sort().map(k=>[k,stable(v[k])])):v;
  const binding={profile_id:profile.profile_id,version:profile.version,
    process_contract_version:profile.process_contract_version,occurrence_identity_version:profile.occurrence_identity_version,
    concepts_digest:crypto.createHash('sha256').update(JSON.stringify(stable(profile.concepts))).digest('hex')};
  audit.assertPhase2BatchBinding(binding);
  const request={purpose:'candidate-source-audit',contract_version:audit.PHASE2_CONCEPT_FIT_SOURCE_AUDIT_PROFILE.contract_version,
    source_audit_profile:audit.PHASE2_CONCEPT_FIT_SOURCE_AUDIT_PROFILE,audit_batch_id:'candidate-source-audit-batch:checked',
    target_process_profile_binding:binding,target_candidate_ids:['candidate:checked'],
    candidates:[{candidate_id:'candidate:checked',concept_id:'governance.decision',value:{},
      extraction_profile_id:profile.profile_id,extraction_profile_version:profile.version}],
    reference_candidate_ids:[],reference_candidates:[],source_units:[]};
  let calls=0,prompt;
  const provider=createCodexCliModelProvider({transport:async input=>{calls++;prompt=input.stdin;throw new Error('OFFLINE_CAPTURE');}});
  await assert.rejects(provider.complete(request),/OFFLINE_CAPTURE/);
  assert.match(prompt,/ELIGIBLE reference_eligibility/);
  const stale=structuredClone(request);stale.candidates[0].extraction_profile_version='2.5.0';
  await assert.rejects(provider.complete(stale),/PROCESS_PROFILE_BINDING_INVALID/);
  assert.equal(calls,1);
});

test('public 2.6 engine creates new bid eligibility and resolves the following response without live calls', async () => {
  const {createOrderedSectionFixture,createOrderedSectionSourceCore}=require('./helpers/phase1c-ordered-section-fixture');
  const {createPhase1AAnalysis,createMemoryPhase1AStore}=require('../lib/storylines/phase1a-analysis');
  const {createModelProvider}=require('../lib/storylines/phase1a-model-provider');
  const f=createOrderedSectionFixture(), store=createMemoryPhase1AStore();
  let observed=false, rawResponse;
  const provider=createModelProvider({provider:'synthetic-offline',model:'checked-response',complete:async request=>{
    if(request.purpose==='section-reconciliation') return {resolved_reference_ids:[],clarifications:[],links:[]};
    let candidates=[];
    if(request.sequence_index===0) {
      const value={bidder:'Party 1',target:'Target',proposal_date:'2025-01-23',consideration:'$20 per share',
        proposal_label:null,source_binding_characterisation:null};
      candidates=[{concept_id:'bid.proposal',value,quotation:request.source_unit.text,
        field_evidence:Object.fromEntries(Object.keys(value).map(k=>[k,{origin:'CURRENT_EVIDENCE',evidence_span_ids:[]}]))}];
    } else if(request.sequence_index===1) {
      const bid=request.section_context.candidates.find(c=>c.concept_id==='bid.proposal');
      assert.equal(bid.reference_eligibility.status,'ELIGIBLE');observed=true;
      const value={decision_date:null,relative_time:null,decision_body:'Board',decision_action:'Continue only at a higher price',
        subject:'Party 1 proposal',conditions:['Higher price required'],
        related_event_references:[{kind:'PRIOR_CONTEXT',concept_id:'bid.proposal',candidate_id:bid.candidate_id,evidence_span_id:bid.evidence_span_id}],
        proposal_response_category:'CONDITIONAL_REFUSAL',proposal_response_stated_reason:null};
      candidates=[{concept_id:'governance.decision',value,quotation:request.source_unit.text,
        field_evidence:Object.fromEntries(Object.keys(value).map(k=>[k,k==='related_event_references'
          ?{origin:'PRIOR_CONTEXT',evidence_span_ids:[bid.evidence_span_id]}
          :{origin:'CURRENT_EVIDENCE',evidence_span_ids:[]}]))}];
    }
    const output={candidates,unresolved_references:[],proposed_coverage:{state:'COMPLETE',concept_ids:candidates.map(c=>c.concept_id)}};
    if(request.sequence_index===1) rawResponse=JSON.stringify(output);
    return output;
  }});
  const engine=createPhase1AAnalysis({sourceCore:createOrderedSectionSourceCore(f),store,provider,extractionProfile:profile});
  const start=await engine.startStorylineAnalysis({transaction_id:f.transactionId,admission_set_id:f.admissionSetId,
    extraction_profile_id:profile.profile_id,idempotency_key:'checked-response-engine',ordered_section:f.orderedSection});
  const result=await engine.resumeStorylineAnalysis(start.analysis_run_id);
  assert.equal(result.status,'ready',JSON.stringify(store.getSnapshot(result.analysis_snapshot_id).trust_envelope));assert.equal(observed,true);
  const decision=store.getSnapshot(result.analysis_snapshot_id).candidates.find(c=>c.concept_id==='governance.decision');
  assert.equal(decision.value.proposal_response_category,'CONDITIONAL_REFUSAL');
  assert.equal(decision.value.related_event_references[0].kind,'CANDIDATE');
  const saved=store.getSnapshot(result.analysis_snapshot_id);
  const records=store.listModelRuns(start.analysis_run_id);
  const raw=records.find(m=>m.response?.output?.candidates?.some(c=>c.concept_id==='governance.decision'));
  assert.equal(JSON.stringify(raw.response.output),rawResponse);
  assert.equal(raw.response.output.candidates[0].value.related_event_references[0].kind,'PRIOR_CONTEXT');
  const noCalls=createModelProvider({provider:'synthetic-offline',model:'checked-response',complete:async()=>{throw new Error('NO_REPEAT');}});
  const reopened=createPhase1AAnalysis({sourceCore:createOrderedSectionSourceCore(f),store,provider:noCalls,extractionProfile:profile});
  const replay=await reopened.resumeStorylineAnalysis(start.analysis_run_id);
  assert.equal(replay.analysis_snapshot_id,result.analysis_snapshot_id);
  assert.equal(noCalls.callCount,0);
  assert.equal(JSON.stringify(store.getSnapshot(replay.analysis_snapshot_id).model_runs),JSON.stringify(saved.model_runs));
  assert.deepEqual(store.listModelRuns(start.analysis_run_id),records);
});
