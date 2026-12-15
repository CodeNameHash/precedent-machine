'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const {createHash}=require('node:crypto');
const {prepare,prepareFromInput,constants}=require('../scripts/experiments/reuse-metsera-reviewed-grouping-v4.cjs');

const localRoot=path.resolve(__dirname,'..');
const mainRoot='/Users/bengoodchild/Documents/Claude/deal-storylines';
const root=fs.existsSync(path.join(localRoot,'.extract-runs/event-grouping-metsera-20260913/request.json'))?localRoot:mainRoot;
const {loadMetseraGroupingInputs}=require(path.join(root,'scripts/experiments/plan-metsera-event-grouping.cjs'));
const hash=value=>createHash('sha256').update(value).digest('hex');
const clone=value=>structuredClone(value);
const byId=(input,id)=>input.fact_account.records.find(row=>row.record_ref.record_id===id);
const prepareInput=input=>prepareFromInput({root,implementation_root:root,input});
let input,result;

test.before(async()=>{
  input=await loadMetseraGroupingInputs({selection_file:constants.SELECTION_FILE});
  result=prepareInput(clone(input));
});

test('reuses 21 exact records and source-reviews only the corrected collective context',()=>{
  assert.equal(result.preparation_id,'metsera-reviewed-grouping-v4-reuse:54ebdd25cbe0327e423cfafc14607d20b8235a2821c3c1c994ee2cf46c775d7b');
  assert.equal(result.event_account.event_account_id,'combined-event-account:576a40a397a60aabca3f048f9fde7d606e52fd5f026092d4ac38aba6d3abb542');
  assert.equal(result.reused_record_count,21);
  assert.equal(result.corrected_context_record_count,1);
  assert.equal(result.provider_calls,0);
  assert.equal(result.event_account.events.length,11);
  assert.equal(result.event_account.events.reduce((count,event)=>count+event.members.length,0),21);
  assert.equal(result.event_account.events.reduce((count,event)=>count+event.context.length,0),11);
  assert.equal(result.membership_links.length,6);
  assert.equal(result.assessments.length,6);
  assert.equal(result.collective_source_review.reviewer_kind,'AGENT_SOURCE_REVIEW');
  assert.equal(result.collective_source_review.provider_run_id,null);
  assert.equal(result.collective_source_review.original_model_output_reused,false);
  assert.equal(result.collective_source_review.context_record_ref.selected_revision_id,constants.COLLECTIVE_REVISION);
  assert.deepEqual(result.collective_source_review.selected_evidence.map(row=>row.evidence_span_id),[constants.COLLECTIVE_EVIDENCE]);
  assert.equal(result.collective_source_review.selected_evidence[0].quotation,constants.COLLECTIVE_QUOTATION);
  assert.deepEqual(result.collective_source_review.edges.map(row=>row.event_anchor_record_ref.record_id).sort(),
    [constants.PARTY2,constants.PFIZER].sort());
});

test('preserves all original calls and reviews as historical identities',()=>{
  const history=result.historical_provenance;
  assert.equal(history.presentation,'NOT_FRESH_MODEL_OUTPUT_NOT_PENDING_CORRECTION');
  assert.equal(history.state,'HISTORICAL_SUPERSEDED_BY_SELECTED_V4_CORRECTION');
  assert.equal(history.historical_provider_calls,3);
  assert.equal(history.june_september_12.request_id,'combined-event-grouping-request:355395bed281d28dc9f3bc3086adcc3dd7df160e280050d7a5f3adb1750ac27e');
  assert.equal(history.context_v2.request_id,'combined-event-context-request:d3e9c00dca886413faf50cfeb7efff979f67687274fff5aead8c1c2485f93ec3');
  assert.equal(history.august_11.request_id,'combined-event-grouping-request:9b468bc19cc3c1281ae9ca5fd1d94fc65309558c1d374525cbfcceecc2bc8f13');
  assert.equal(history.collective_history.decision.disposition,'CONTEXT');
  assert.ok(history.collective_history.decision.evidence.some(row=>row.evidence_span_id===constants.OLD_COLLECTIVE_EVIDENCE));
  assert.equal(history.collective_history.reference_limitation.evidence.evidence_span_id,constants.COLLECTIVE_EVIDENCE);
  assert.equal(history.collective_history.source_audit.state,'SUPPORTED_PROPOSAL_NOT_SELECTED');
});

test('reports 13 practical next packets and no unreviewed record that requires a reused owner',()=>{
  const intersection=result.planner_intersection;
  assert.equal(intersection.plan_id,'combined-event-grouping-plan:436073e40d8c0eaf73f1766d318d2bd2330961975be0802ca20202490fdab87c');
  assert.equal(intersection.original_packet_count,14);
  assert.equal(intersection.practical_next_packet_count,13);
  assert.deepEqual(intersection.fully_reviewed_packet_indices,[2]);
  assert.deepEqual(intersection.partially_reviewed_packet_indices,[1,8]);
  assert.deepEqual(intersection.unaffected_packet_indices,[0,3,4,5,6,7,9,10,11,12,13]);
  assert.deepEqual(intersection.records_requiring_reused_meeting_or_proposal_owner,[]);
  assert.deepEqual(intersection.packets.filter(row=>row.reviewed_owned_record_ids.length).map(row=>[
    row.packet_index,row.reviewed_owned_record_ids.length,row.remaining_owned_record_ids.length]),[[1,6,25],[2,12,0],[8,4,19]]);
});

test('keeps the six reviewed base edges, three unaffected August edges and two corrected collective edges',()=>{
  const pairs=result.event_draft.events.flatMap(event=>event.context.map(context=>
    `${event.anchor.record_ref.record_id}|${context.record_ref.record_id}`));
  assert.equal(new Set(pairs).size,11);
  assert.deepEqual(pairs.filter(pair=>pair.endsWith(`|${constants.COLLECTIVE}`)).sort(),[
    `${constants.PARTY2}|${constants.COLLECTIVE}`,`${constants.PFIZER}|${constants.COLLECTIVE}`].sort());
  assert.equal(pairs.filter(pair=>!pair.endsWith(`|${constants.COLLECTIVE}`)).length,9);
});

test('fails closed when an unchanged value changes',()=>{
  const changed=clone(input),row=byId(changed,result.event_account.events[0].members[0].record_ref.record_id);
  row.record.value={...row.record.value,unexpected:true};
  assert.throws(()=>prepareInput(changed),/UNCHANGED_RECORD_DELTA/);
});

test('fails closed when an unchanged reference changes',()=>{
  const changed=clone(input),row=byId(changed,result.event_account.events[0].members[0].record_ref.record_id);
  row.record_ref.selected_revision_id='revision:'+ '0'.repeat(64);
  assert.throws(()=>prepareInput(changed),/UNCHANGED_RECORD_DELTA/);
});

test('fails closed when unchanged selected evidence changes',()=>{
  const changed=clone(input),row=byId(changed,result.event_account.events[0].members[0].record_ref.record_id);
  const evidence=changed.fact_account.evidence_catalog.find(item=>item.evidence_span_id===row.selected_evidence_span_ids[0]);
  evidence.quotation+=' changed';
  assert.throws(()=>prepareInput(changed),/UNCHANGED_EVIDENCE_DELTA/);
});

test('fails closed when an unchanged selected evidence list changes',()=>{
  const changed=clone(input),row=byId(changed,result.event_account.events[0].members[0].record_ref.record_id);
  row.selected_evidence_span_ids.push('evidence-span:'+ '0'.repeat(64));
  assert.throws(()=>prepareInput(changed),/UNCHANGED_RECORD_DELTA/);
});

test('fails closed on every corrected collective binding',()=>{
  const cases=[
    changed=>{byId(changed,constants.COLLECTIVE).record_ref.selected_revision_id='revision:'+ '0'.repeat(64);},
    changed=>{byId(changed,constants.COLLECTIVE).selected_evidence_span_ids.push(constants.OLD_COLLECTIVE_EVIDENCE);},
    changed=>{changed.fact_account.evidence_catalog.find(row=>row.evidence_span_id===constants.COLLECTIVE_EVIDENCE).quotation+=' changed';},
    changed=>{byId(changed,constants.COLLECTIVE).record.value.member_bid_references.pop();},
    changed=>{changed.source_units[18].text=changed.source_units[18].text.replace(constants.COLLECTIVE_QUOTATION,'changed');}
  ];
  for(const mutate of cases){const changed=clone(input);mutate(changed);assert.throws(()=>prepareInput(changed),/COLLECTIVE_(CORRECTION|TARGETS)_INVALID/);}
});

test('fails closed when a recorded historical validation changes',()=>{
  const temporary=fs.mkdtempSync(path.join(os.tmpdir(),'metsera-reviewed-grouping-v4-'));
  try {
    for(const directory of ['event-grouping-metsera-20260913','event-grouping-aug11-metsera-20260913']) {
      fs.cpSync(path.join(root,'.extract-runs',directory),path.join(temporary,'.extract-runs',directory),{recursive:true});
    }
    const file=path.join(temporary,'.extract-runs/event-grouping-metsera-20260913/validation.json');
    const validation=JSON.parse(fs.readFileSync(file));validation.changed=true;fs.writeFileSync(file,JSON.stringify(validation));
    assert.throws(()=>prepareFromInput({root:temporary,implementation_root:root,input:clone(input)}),/HISTORICAL_VALIDATION_CHANGED/);
  } finally {fs.rmSync(temporary,{recursive:true,force:true});}
});

test('preparation leaves recorded artifacts and the v4 selection byte-exact',async()=>{
  const files=[
    '.extract-runs/event-grouping-metsera-20260913/request.json',
    '.extract-runs/event-grouping-metsera-20260913/reviewed-preparation.json',
    '.extract-runs/event-grouping-metsera-20260913/context-v2/reviewed-preparation.json',
    '.extract-runs/event-grouping-aug11-metsera-20260913/reviewed-preparation.json',
    '.extract-runs/combined-product-metsera-20260913/automated-source-correction-selection-v4.json'
  ];
  const before=files.map(file=>hash(fs.readFileSync(path.join(root,file))));
  const prepared=await prepare({root,implementation_root:root,input:clone(input)});
  assert.equal(prepared.provider_calls,0);
  assert.deepEqual(files.map(file=>hash(fs.readFileSync(path.join(root,file)))),before);
});
