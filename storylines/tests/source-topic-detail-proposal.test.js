const test=require('node:test'),assert=require('node:assert/strict');
const {control}=require('../scripts/experiments/prepare-source-topic-coverage-development.cjs');
const {prepareSourceTopicCoverageReview,recordSourceTopicCoverageReview}=require('../lib/storylines/source-topic-coverage-review');
const {proposeSourceTopicDetails}=require('../lib/storylines/source-topic-detail-proposal');
const {contentId}=require('../lib/storylines/phase0-analysis');
function fixture(){
  const input=control(false);input.candidates.forEach(c=>{c.review_state='PROPOSED';});
  const parent=input.candidates[0],unit=input.source_units[0],request=prepareSourceTopicCoverageReview(input);
  const response={provider:'offline-test',model:'offline-test',parameters:{version:1},usage:{input_tokens:0,output_tokens:0,cost_usd:0},
    output:{request_digest:request.request_digest,units:[{source_unit_id:unit.source_unit_id,reviewed_source_sha256:unit.text_sha256,topics:[{
      quotation:'The directors discussed the September debt maturity and the need to retain the listing.',topic:'Debt maturity and listing discussion',disposition:'MISSING_DETAIL',represented_by:[],
      attach_to_candidate_id:parent.candidate_id,explanation:'The existing meeting does not state these discussion topics. This is not a decision or a reason for the later financing request.'}]}]}};
  const source_snapshot=structuredClone({candidates:input.candidates,source_units:input.source_units});
  return {input,request,source_snapshot,source_snapshot_digest:contentId('source-topic-detail-parent-snapshot',source_snapshot),
    review:recordSourceTopicCoverageReview({input,request,response,reviewed_at:'2026-10-19T12:00:00.000Z'})};
}
test('exact checked missing detail becomes one immutable proposal beneath the same event, not a timeline event',()=>{
  const args=fixture(),before=structuredClone(args),[p]=proposeSourceTopicDetails(args);
  assert.equal(p.parent_candidate_id,args.input.candidates[0].candidate_id);
  assert.equal(p.statement_quotation,args.review.response.output.units[0].topics[0].quotation);
  assert.equal(p.source_context.text,args.input.source_units[0].text);
  assert.equal(p.placement,'PROPOSED_CANDIDATE_DETAIL_PENDING_EVENT_BINDING');assert.equal(p.grouped_event_id,null);assert.equal(p.timeline_event_creation,false);
  assert.equal(p.participant_ownership,'SOURCE_TEXT_PRESERVED_NOT_INFERRED_FROM_PARENT');
  assert.equal(p.causal_role,'NOT_ASSERTED');assert.equal(p.application,false);assert.equal(p.semantic_status,'PROPOSED_REQUIRES_SOURCE_REVIEW');
  assert(!Object.hasOwn(p,'decision_action'));assert(!Object.hasOwn(p,'actors'));
  assert(Object.isFrozen(p.source_context));assert.deepEqual(args,before);
  assert.deepEqual(proposeSourceTopicDetails(args),[p]);
});
test('changed review, source, attachment and held parents cannot produce a detail proposal',()=>{
  for(const change of [a=>a.review.response.output.units[0].topics[0].quotation='Invented',
    a=>a.input.source_units[0].text+=' Changed',a=>a.review.response.output.units[0].topics[0].attach_to_candidate_id='foreign',
    a=>a.input.candidates[0].disposition='review_queue',a=>a.input.candidates[0].review_state='ACCEPTED',
    a=>a.source_snapshot.candidates[0].review_state='ACCEPTED',a=>a.review.review_id='foreign']){
    const args=structuredClone(fixture());change(args);assert.throws(()=>proposeSourceTopicDetails(args));
  }
  const args=structuredClone(fixture());args.input.candidates[0].disposition='review_queue';
  args.request=prepareSourceTopicCoverageReview(args.input);
  args.review.response.output.request_digest=args.request.request_digest;
  args.review=recordSourceTopicCoverageReview({input:args.input,request:args.request,response:args.review.response,reviewed_at:args.review.reviewed_at});
  assert.throws(()=>proposeSourceTopicDetails(args),/DETAIL_PARENT_METADATA_CHANGED/);
  args.source_snapshot.candidates=structuredClone(args.input.candidates);
  args.source_snapshot_digest=contentId('source-topic-detail-parent-snapshot',args.source_snapshot);
  assert.throws(()=>proposeSourceTopicDetails(args),/DETAIL_PARENT_NOT_RESOLVED/);
});
test('nonmaterial or missing-item observations do not manufacture attached facts',()=>{
  for(const disposition of ['NOT_MATERIAL','MISSING_ITEM','UNCERTAIN']){
    const args=structuredClone(fixture());const topic=args.review.response.output.units[0].topics[0];topic.disposition=disposition;topic.attach_to_candidate_id=null;
    args.review=recordSourceTopicCoverageReview({input:args.input,request:args.request,response:args.review.response,reviewed_at:args.review.reviewed_at});
    assert.deepEqual(proposeSourceTopicDetails(args),[]);
  }
});

test('a fragment keeps its full attribution context instead of borrowing actors or causation from its parent',()=>{
  const args=structuredClone(fixture());const topic=args.review.response.output.units[0].topics[0];
  topic.quotation='the need to retain the listing';
  args.review=recordSourceTopicCoverageReview({input:args.input,request:args.request,response:args.review.response,reviewed_at:args.review.reviewed_at});
  const [p]=proposeSourceTopicDetails(args);
  assert.equal(p.statement_quotation,'the need to retain the listing');
  assert.match(p.source_context.text,/The directors discussed the September debt maturity and the need to retain the listing/);
  assert.equal(p.causal_role,'NOT_ASSERTED');assert.equal(p.diagnostic_rationale.not_fact_text,true);
  assert(!Object.hasOwn(p,'actors'));assert(!Object.hasOwn(p,'reason'));
});

test('explicit observation selection is exact and cannot select foreign, duplicate or sparse IDs',()=>{
  const args=fixture(),[proposal]=proposeSourceTopicDetails(args);
  assert.deepEqual(proposeSourceTopicDetails({...args,observation_ids:[proposal.observation_id]}),[proposal]);
  for(const observation_ids of [[],['foreign'],[proposal.observation_id,proposal.observation_id],new Array(1)])
    assert.throws(()=>proposeSourceTopicDetails({...args,observation_ids}));
});

test('actual QTS replay proposes the two meeting details and refuses held advice without changing saved files',t=>{
  const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),root=path.resolve(__dirname,'..');
  const dir=path.join(root,'.extract-runs/source-topic-coverage-development-v2-20261019');
  if(!fs.existsSync(path.join(dir,'case-2-checked.json')))return t.skip('Private diagnostic unavailable');
  const sha=b=>crypto.createHash('sha256').update(b).digest('hex'),read=f=>JSON.parse(fs.readFileSync(f));
  const preparedBytes=fs.readFileSync(path.join(dir,'prepared.json'));
  assert.equal(sha(preparedBytes),'6223a23be648f1f1da8f0564b37166249f65ba141b745b0046c3ab755ae2cef0');
  const snapshotPath='.extract-runs/qts-checked-response-development-20261019/saved-output-validation.json';
  const bytes=fs.readFileSync(path.join(root,snapshotPath));assert.equal(sha(bytes),JSON.parse(preparedBytes).files[snapshotPath]);
  const source_snapshot=JSON.parse(bytes).snapshot;
  const args={input:read(path.join(dir,'case-2-input.json')),request:read(path.join(dir,'case-2-request.json')),
    review:read(path.join(dir,'case-2-checked.json')),source_snapshot,source_snapshot_digest:contentId('source-topic-detail-parent-snapshot',source_snapshot)};
  assert.throws(()=>proposeSourceTopicDetails(args),/DETAIL_PARENT_NOT_RESOLVED/);
  const row=args.review.response.output.units[1];
  const selected=row.topics.filter(o=>o.disposition==='MISSING_DETAIL'&&(o.quotation.includes('prospects as an independent public company')||o.quotation.includes('importance of moving quickly')));
  assert.equal(selected.length,2);
  const observation_ids=selected.map(observation=>contentId('source-topic-observation',{source_unit_id:row.source_unit_id,observation}));
  const proposals=proposeSourceTopicDetails({...args,observation_ids});assert.equal(proposals.length,2);
  assert(proposals.every(p=>p.parent_candidate_id==='candidate:9b3d2456f095f405660dcde0788c51269691b49eee2e2435ab017f045c715ee2'&&p.grouped_event_id===null&&!p.application));
  assert.deepEqual(fs.readFileSync(path.join(root,snapshotPath)),bytes);
});
