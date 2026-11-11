'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {createHash}=require('node:crypto');
const {assertPlannedPacket,assertFilesUnchanged,requireComplete}=require('../scripts/experiments/prepare-existing-deal-reading.cjs');
test('new source-owned reading mode binds full current execution bytes without claiming historical equivalence',()=>{
  const {executionBytes}=require('../lib/server/retained-context-execution-bytes');
  const file=path.resolve(__dirname,'../scripts/experiments/prepare-existing-deal-reading.cjs'),bytes=fs.readFileSync(file);
  const config={owned_proposal_card_policy:'CURRENT_CONTACT_OWNED_PROPOSAL_V1'};
  assert.equal(executionBytes(file,config,bytes),bytes);
  const changed=Buffer.from(bytes.toString().replace('Grouping chain cycle','Changed guard'));
  assert.notEqual(createHash('sha256').update(executionBytes(file,config,changed)).digest('hex'),
    createHash('sha256').update(executionBytes(file,config,bytes)).digest('hex'));
  assert.throws(()=>executionBytes(file,{owned_proposal_card_policy:'UNKNOWN'},bytes),/Context hook code changed/);
});
test('separately frozen retry may reuse only exact explicitly selected original packet directories',()=>{
  const {createPacketReader}=require('../scripts/experiments/prepare-existing-deal-reading.cjs');
  const temporary=fs.mkdtempSync(path.resolve('.extract-runs/reading-packet-roots-test-'));
  const base=path.join(temporary,'retry','packets'),original=path.join(temporary,'original','packets');
  const packet=path.join(original,'combined-event-grouping-request:'+'1'.repeat(64)),sibling=path.join(original,'combined-event-grouping-request:'+'2'.repeat(64));
  const file=path.join(packet,'reviewed-preparation.json');
  try{
    for(const dir of [base,packet,sibling])fs.mkdirSync(dir,{recursive:true});
    fs.writeFileSync(file,'{"pinned":1}');
    const reader=createPacketReader(base,[packet]),bound=reader.read(file);reader.assertUsed();
    assert.deepEqual(bound.value,{pinned:1});assert.doesNotThrow(()=>assertFilesUnchanged([bound]));
    assert.throws(()=>reader.read(path.join(sibling,'reviewed-preparation.json')),/outside selected/);
    assert.throws(()=>reader.read(path.join(packet,'nested','value.json')),/outside selected/);
    assert.throws(()=>createPacketReader(base,[]).read(file),/outside selected/);
    assert.throws(()=>createPacketReader(base,[packet]).assertUsed(),/Unused/);
    assert.throws(()=>createPacketReader(base,[packet,packet]),/Duplicate/);
    assert.throws(()=>createPacketReader(base,[original]),/Exact packet/);
    assert.throws(()=>createPacketReader(base,[path.resolve('/tmp/packets/combined-event-grouping-request:'+'3'.repeat(64))]),/outside allowed/);
    fs.writeFileSync(file,'{"pinned":2}');assert.throws(()=>assertFilesUnchanged([bound]),/Reading input changed/);
    const symbolic=path.join(original,'combined-event-grouping-request:'+'4'.repeat(64));fs.symlinkSync(packet,symbolic);
    assert.throws(()=>createPacketReader(base,[symbolic]),/Symbolic/);
  }finally{fs.rmSync(temporary,{recursive:true,force:true});}
});
const karunaRetry='.extract-runs/bms-karuna-grouping-retry-sol-20261110/packets/combined-event-grouping-request:1a453a84cb37f338c0b72d18aa417de0042a57b7673b4ca9298881cf573e22b6/reviewed-preparation.json';
test('Karuna retry replays the unchanged successful original packets and rejects missing directory permission',{
  skip:!fs.existsSync(karunaRetry)},async()=>{
  const {audit}=require('../scripts/experiments/prepare-existing-deal-reading.cjs');
  const config=JSON.parse(fs.readFileSync('.extract-runs/bms-karuna-grouping-retry-config-20261110.json'));
  const selected={...config,additional_grouping_packet_directories:[
    '.extract-runs/bms-karuna-grouping-sol-20261110/packets/combined-event-grouping-request:e5a182021edc59be6bad38b41b705ad486c7c688970f9c916c03c78f79e4a882',
    '.extract-runs/bms-karuna-grouping-sol-20261110/packets/combined-event-grouping-request:ccf44a8643cfcc7fb91eb4e5e9a00509ed6c4c2c5a57041ebd8944ee77083e54']};
  await assert.rejects(audit({config,preparation_file:karunaRetry}),/outside selected packet/);
  const result=await audit({config:selected,preparation_file:karunaRetry});
  assert.deepEqual(result.steps.map(step=>step.frozen.packet_index),[0,1,2]);
  assert.equal(result.preparation.event_account.events.length,88);
  assert.equal(result.steps[2].preparation.preparation_id,'combined-reviewed-grouping-packet-preparation:5e5774ebfcf6ca724b8a8293cab0bf0546002e962a8c82c3df0b02761e9738c2');
});
test('only completely empty source-work packets can be omitted from chronological coverage',()=>{
  const empty={owned_record_count:0,context_record_count:0,input:{owned_record_ids:[],context_only_record_ids:[],records:[],evidence:[],unresolved_references:[],unbound_reference_issues:[],source_units:[{text:'Background heading'}]}};
  const nonempty={owned_record_count:1,input:{owned_record_ids:['record']}};
  const packets=[empty,nonempty,structuredClone(empty),structuredClone(nonempty)];
  const coverage={disposition_coverage:'COMPLETE',counts:{PENDING:0},packet_steps:[{packet_index:1},{packet_index:3}]};
  assert.doesNotThrow(()=>requireComplete(coverage,packets));
  for(const steps of [[1],[3,1],[1,1],[0,1,3]])assert.throws(()=>requireComplete({...coverage,packet_steps:steps.map(packet_index=>({packet_index}))},packets));
  for(const key of ['context_only_record_ids','records','evidence','unresolved_references','unbound_reference_issues']){
    const changed=structuredClone(packets);changed[0].input[key].push('work');assert.throws(()=>requireComplete(coverage,changed));
  }
  for(const key of ['owned_record_count','context_record_count']){const changed=structuredClone(packets);changed[0][key]=1;assert.throws(()=>requireComplete(coverage,changed));}
  assert.throws(()=>requireComplete({...coverage,counts:{PENDING:1}},packets));
});
test('exact approved oversize source component preserves both historical plan variants',{
  skip:!fs.existsSync('.extract-runs/jnj-momenta-grouping-sol-20261101/plan.json')
},()=>{
  const {verifiedPlanVariants}=require('../scripts/experiments/prepare-existing-deal-reading.cjs');
  const {approveOversizeSourceComponents}=require('../lib/server/combined-event-grouping-plan');
  const saved=JSON.parse(fs.readFileSync('.extract-runs/jnj-momenta-grouping-sol-20261101/plan.json'));
  const approval=[[51,52,53,54,55,56,57,58,59]],current=approveOversizeSourceComponents(saved,approval);
  assert.deepEqual(verifiedPlanVariants(saved,current,approval),[saved,current]);
  assert.deepEqual(verifiedPlanVariants(saved,saved,null),[saved]);
  assert.throws(()=>verifiedPlanVariants(saved,current,null));
  const changed=structuredClone(current);changed.packets[0].owned_source_indices.push(99);
  assert.throws(()=>verifiedPlanVariants(saved,changed,approval));
  assert.throws(()=>verifiedPlanVariants(saved,current,[[50,51,52,53,54,55,56,57,58]]));
});
test('saved audited Inphi selection replays without falling back to an unrelated recorded import',
 {skip:!fs.existsSync('.extract-runs/inphi-grouping-config-20261019-v2.json')},async()=>{
  const config=JSON.parse(fs.readFileSync('.extract-runs/inphi-grouping-config-20261019-v2.json'));
  const preparation_file='.extract-runs/inphi-audited-grouping-preparation-20261019-v2/packets/combined-event-grouping-request:f0bf9040a1b63fc9e3df99af0fbe39cc135b184c68c1b029fa4ae098d6514d5d/reviewed-preparation.json';
  const {audit}=require('../scripts/experiments/prepare-existing-deal-reading.cjs');
  const result=await audit({config,preparation_file});
  assert.equal(result.steps.length,1);assert.equal(result.preparation.event_account.events.length,11);
  assert.equal(result.loaded.basis.snapshot.analysis_snapshot_id,config.saved_read_scope.analysis_snapshot_id);
  assert(result.loaded.basis.source_audit_holds);
  assert.throws(()=>requireComplete(result.coverage,result.loaded.plan.packets.length));
  await assert.rejects(audit({config:{...config,selected_audit:{...config.selected_audit,receipt_sha256:'0'.repeat(64)}},preparation_file}));
 });

function fixture() {
  const packet={packet_id:'packet',owned_source_indices:[2,3],
    input:{owned_record_ids:['owned'],context_only_record_ids:['context']}};
  const selected_case={case_id:'packet',record_ids:['owned'],source_indices:[2,3]};
  const reference_limitations={items:[],unbound_items:[]};
  return {packet,plan_id:'plan',reference_limitations,
    meta:{packet_index:1,plan_id:'plan',planner_packet_id:'packet',
      original_planner_owned_record_ids:['owned'],selected_case,
      requested_context_record_ids:['context'],filtered_reviewed_record_ids:[],reviewed_reuse_provenance:null},
    verified:{frozen:{packet_index:1},request:{owned_record_ids:['owned']},
      packet_input:{cases:[structuredClone(selected_case)],context_record_ids:['context'],
        activity_scope:'OCCURRENCES_AND_ONGOING_ACTIVITY',reference_limitations:structuredClone(reference_limitations),
        semantic_review:null}}};
}

test('planned packet retains exact ownership, source window and context',()=>{
  assert.doesNotThrow(()=>assertPlannedPacket(fixture()));
});

test('changed plan, case, context, scope or review inputs fail',()=>{
  const changes=[
    x=>x.meta.packet_index++,
    x=>x.meta.plan_id='other',
    x=>x.meta.planner_packet_id='other',
    x=>x.meta.original_planner_owned_record_ids.push('extra'),
    x=>x.verified.request.owned_record_ids.push('extra'),
    x=>x.meta.selected_case.source_indices.push(4),
    x=>x.verified.packet_input.cases[0].source_indices.push(4),
    x=>x.meta.requested_context_record_ids.push('extra'),
    x=>x.verified.packet_input.context_record_ids.push('extra'),
    x=>x.meta.filtered_reviewed_record_ids.push('owned'),
    x=>x.meta.reviewed_reuse_provenance={},
    x=>x.verified.packet_input.activity_scope='OCCURRENCES_ONLY',
    x=>x.verified.packet_input.reference_limitations.items.push({id:'new'}),
    x=>x.verified.packet_input.semantic_review={field_holds:[]},
  ];
  for(const change of changes) {
    const input=fixture();change(input);
    assert.throws(()=>assertPlannedPacket(input));
  }
});

test('complete preparation requires every chronological packet and no pending records',()=>{
  const coverage={disposition_coverage:'COMPLETE',counts:{PENDING:0},packet_steps:[{packet_index:0},{packet_index:1}]};
  assert.doesNotThrow(()=>requireComplete(coverage,2));
  for(const value of [
    {...coverage,disposition_coverage:'PARTIAL'},
    {...coverage,counts:{PENDING:1}},
    {...coverage,packet_steps:[{packet_index:1},{packet_index:0}]},
    {...coverage,packet_steps:[{packet_index:0},{packet_index:0}]},
    {...coverage,packet_steps:[{packet_index:0}]},
  ])assert.throws(()=>requireComplete(value,2));
});

test('input recheck refuses changed file bytes and symbolic links',()=>{
  const directory=fs.mkdtempSync(path.resolve('.extract-runs/reading-recheck-test-'));
  const file=path.join(directory,'input.json'),link=path.join(directory,'link.json');
  try {
    fs.writeFileSync(file,'{"value":1}');
    const binding={file,sha256:createHash('sha256').update(fs.readFileSync(file)).digest('hex')};
    assert.doesNotThrow(()=>assertFilesUnchanged([binding]));
    fs.writeFileSync(file,'{"value":2}');
    assert.throws(()=>assertFilesUnchanged([binding]),/Reading input changed/);
    fs.symlinkSync(file,link);
    assert.throws(()=>assertFilesUnchanged([{...binding,file:link}]),/symbolic link/);
  } finally {
    if(fs.existsSync(link))fs.unlinkSync(link);
    fs.unlinkSync(file);fs.rmdirSync(directory);
  }
});
