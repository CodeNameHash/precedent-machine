'use strict';

const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const root=path.resolve(__dirname,'..');
const base=path.join(root,'.extract-runs/metsera-grouping-packets-20260913');
const launcherFile=path.join(base,'freeze-packet1-ongoing-reconsideration.cjs');
const available=fs.existsSync(launcherFile);
const savedOptions={skip:available?false:'Private recorded reconsideration launcher is not present.'};
const read=(directory,name)=>JSON.parse(fs.readFileSync(path.join(directory,name),'utf8'));
let original;
function originalInput() {
  if(!original) {
    const launcher=require(launcherFile),directory=path.join(base,launcher.ORIGINAL);
    const verified=require('../scripts/experiments/run-metsera-grouping-packet.cjs').verifyFreeze(directory,{require_current_code:false});
    const output=require('../scripts/experiments/prepare-reviewed-grouping-reading.cjs').recordedOutput(directory,verified);
    const {validateCombinedGroupingPacket,assembleReviewedCombinedGroupingPacket}=require('../lib/server/combined-event-grouping-packet');
    const validation=validateCombinedGroupingPacket(output,verified.request);
    const review=read(directory,'source-review-v2.json'),preparation=read(directory,'reviewed-preparation-v2.json');
    assert.deepEqual(assembleReviewedCombinedGroupingPacket({packet_input:verified.packet_input,request:verified.request,validation,source_review:review}),preparation);
    original={launcher,directory,verified,output,validation,review,preparation};
  }
  return original;
}

test('reconsideration requires an explicit completed packet27 path and rejects earlier completed packets',savedOptions,()=>{
  const launcher=require(launcherFile);
  for(const value of [undefined,null,'',' '])assert.throws(()=>launcher.createOptions(value),/EXPLICIT_PREDECESSOR_REQUIRED/);
  assert.throws(()=>launcher.createOptions(__filename),/PREDECESSOR_PATH_INVALID/);
  assert.throws(()=>launcher.createOptions(path.join(base,launcher.ORIGINAL,'reviewed-preparation-v2.json')),/COMPLETED_PACKET_27_REQUIRED/);
});

test('all nine repair IDs are exact originally unresolved and unassigned decisions, not previously supported events',savedOptions,()=>{
  const {launcher,output,validation,review,preparation}=originalInput();
  assert.equal(launcher.RECORD_IDS.length,9);assert.equal(new Set(launcher.RECORD_IDS).size,9);
  assert.equal(new Set(launcher.CONTEXT_IDS).size,4);
  assert.equal(launcher.RECORD_IDS.some(id=>launcher.CONTEXT_IDS.includes(id)),false);
  for(const id of launcher.RECORD_IDS) {
    const decision=output.decisions.find(row=>row.record_id===id),binding=validation.decision_bindings.find(row=>row.record_id===id);
    assert.equal(decision.disposition,'UNRESOLVED');assert.equal(decision.owner_record_id,null);
    assert.equal(review.decisions.find(row=>row.decision_id===binding.decision_id).state,'UNRESOLVED');
    assert(preparation.unassigned_record_ids.includes(id));
    assert.equal(preparation.event_account.events.some(event=>event.members.some(row=>row.record_ref.record_id===id)),false);
  }
});

test('repair scope stays on source7 and11 while its four supporting anchors retain original ownership',savedOptions,()=>{
  const {launcher,verified,preparation}=originalInput();
  assert.equal(launcher.ACTIVITY_SCOPE,'OCCURRENCES_AND_ONGOING_ACTIVITY');
  const sourceIndices=new Map(verified.request.source_units.map(unit=>[unit.source_unit_id,unit.index]));
  for(const id of launcher.RECORD_IDS) {
    const record=verified.request.records.find(row=>row.record_ref.record_id===id);assert(record);
    assert(record.source_unit_ids.every(unit=>[7,11].includes(sourceIndices.get(unit))));
  }
  for(const id of launcher.CONTEXT_IDS)assert(preparation.event_account.events.some(event=>event.anchor.record_ref.record_id===id));
});

function completed27() {
  if(!available)return null;
  for(const name of fs.readdirSync(base)) {
    const directory=path.join(base,name),file=path.join(directory,'frozen.json');
    if(!fs.existsSync(file)||read(directory,'frozen.json').packet_index!==27)continue;
    const preparation=path.join(directory,'reviewed-preparation.json');
    if(fs.existsSync(preparation))return preparation;
  }
  return null;
}
const priorFile=completed27();
test('actual completed packet27 creates only the nine-record proposal with unchanged selected facts and bound scope',{
  skip:priorFile?false:'Completed packet27 is not yet present; no substitute predecessor is fabricated.'
},()=>{
  const launcher=require(launcherFile),{options,binding}=launcher.createOptions(priorFile);
  const runner=require('../scripts/experiments/run-metsera-grouping-packet.cjs');
  const prior=read(path.dirname(priorFile),path.basename(priorFile));
  const verified=runner.verifyFreeze(path.dirname(priorFile),{require_current_code:false});
  const input=structuredClone(verified.packet_input),before=structuredClone(input);
  const plan=options.planBuilder(input);
  assert.deepEqual(input,before);assert.deepEqual(plan.packets[0].input.owned_record_ids,launcher.RECORD_IDS);
  const selected={...input,cases:[{case_id:binding.binding_id,record_ids:launcher.RECORD_IDS,source_indices:[7,11]}],
    context_record_ids:launcher.CONTEXT_IDS,prior_grouping_preparation:prior,activity_scope:launcher.ACTIVITY_SCOPE,
    semantic_review:JSON.parse(fs.readFileSync(path.join(root,runner.SEMANTIC_REVIEW_FILE),'utf8'))};
  const selectedBefore=structuredClone(selected),request=options.packetBuilder(selected);
  assert.deepEqual(selected,selectedBefore);assert.deepEqual(request.owned_record_ids,launcher.RECORD_IDS);
  assert.equal(request.activity_scope,launcher.ACTIVITY_SCOPE);assert.equal(binding.selected_fact_changes,false);
  assert.equal(binding.prior_preparation_id,prior.preparation_id);assert.equal(binding.fact_acceptance,false);
  const changed=structuredClone(selected);changed.fact_account.records.find(row=>launcher.RECORD_IDS.includes(row.record_ref.record_id)).record.value.unapproved=true;
  assert.throws(()=>options.packetBuilder(changed));
  const wrongScope=structuredClone(selected);wrongScope.activity_scope=null;assert.throws(()=>options.packetBuilder(wrongScope));
  const wrongPrior=structuredClone(selected);wrongPrior.prior_grouping_preparation.event_account.events.pop();
  assert.throws(()=>options.packetBuilder(wrongPrior));
});
