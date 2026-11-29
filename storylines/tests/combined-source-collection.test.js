'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {fixture}=require('./helpers/bms-joined-source-fixture');
const {joinVerifiedSourceAccounts,readSourceSnapshots,verifyReadingSources,componentFactAccounts}=require('../lib/server/combined-source-collection');
const {buildCombinedReferenceLimitations}=require('../lib/server/combined-reference-limitations');
const {prepareCombinedEvents}=require('../lib/server/combined-event-preparation');
const {createCombinedSearchIndex}=require('../lib/server/combined-search');
const {buildCombinedReadingGenerationRequest}=require('../lib/server/combined-reading-generation');
const {createCombinedGeneratedReading}=require('../lib/server/combined-generated-reading-adapter');
const {contentId}=require('../lib/storylines/phase0-analysis');

test('joins exact base and supplement coordinates without altering either source account',async t=>{
  const components=await fixture(t),before=structuredClone(components.map(row=>row.fact_account));
  const joined=joinVerifiedSourceAccounts(components);
  assert.equal(joined.source_units.length,115);assert.equal(joined.fact_account.records.length,2);
  assert.deepEqual(componentFactAccounts(joined.fact_account),before);
  assert.deepEqual(components.map(row=>row.fact_account),before);
  const checked=readSourceSnapshots({binding:joined.fact_account.source_binding,...joined});
  assert.equal(checked.sources[1].background_range.scope_role,'SUPPLEMENT_UPDATE');
  for(const source of components)for(const evidence of source.fact_account.evidence_catalog)checked.verifyEvidence(evidence);
  assert.equal(joined.fact_account.source_collection_provenance.repeated_fact_identity,'NOT_MERGED_REQUIRES_GROUPING');
  assert.equal(joined.source_account.coverage.source_scope.latest_disclosure_complete,false);
  const contexts=require('../scripts/experiments/prepare-bms-joined-grouping.cjs').supplementComparisonContexts;
  assert.deepEqual(contexts(joined.source_units,108).map(row=>row.source_units),[[6,109],[11,111],[106,113]]);
  const repeated=[...joined.source_units.slice(0,108),{...joined.source_units[6],index:108},...joined.source_units.slice(108)];
  assert.equal(contexts(repeated,109).some(row=>row.source_units.includes(109)),false,'Ambiguous source match cannot choose the first paragraph');
  const candidates=new Map(components.flatMap(component=>component.snapshot.candidates).map(row=>[row.candidate_id,row]));
  const plan=require('../lib/server/combined-event-grouping-plan').prepareCombinedGroupingPlan({...joined,
    record_origins:joined.fact_account.records.map(row=>({record_ref:row.record_ref,
      source_unit_id:candidates.get(row.record_ref.record_id).source_unit_id})),
    structural_groups:components.flatMap(component=>component.snapshot.section_manifest.structural_groups),
    source_outline:{events:contexts(joined.source_units,108)}});
  const supplementPacket=plan.packets.find(row=>row.input.owned_record_ids.includes(components[1].fact_account.records[0].record_ref.record_id));
  assert(supplementPacket.input.context_only_record_ids.includes(components[0].fact_account.records[0].record_ref.record_id));
  const grouping=require('../lib/server/combined-event-grouping-generation').buildCombinedGroupingRequest({
    fact_account:joined.fact_account,source_account:joined.source_account,
    source_units:joined.source_units.map(({index,source_unit_id,text})=>({index,source_unit_id,text})),
    cases:[{case_id:'base-and-supplement',record_ids:joined.fact_account.records.map(row=>row.record_ref.record_id),
      source_indices:[6,109]}]});
  assert.equal(grouping.records.length,2);
  assert.deepEqual(grouping.source_units.map(row=>row.index),[6,109]);
});

test('refuses missing or swapped sources and foreign-document evidence coordinates',async t=>{
  const components=await fixture(t),joined=joinVerifiedSourceAccounts(components),binding=joined.fact_account.source_binding;
  assert.throws(()=>joinVerifiedSourceAccounts([...components].reverse()),/BINDING_INVALID/);
  assert.throws(()=>readSourceSnapshots({binding,snapshot:joined.snapshot[0],canonical_bytes:joined.canonical_bytes}),/ALL_SNAPSHOTS_REQUIRED/);
  const missing=new Map(joined.canonical_bytes);missing.delete(components[1].fact_account.source_binding.document_id);
  assert.throws(()=>readSourceSnapshots({binding,snapshot:joined.snapshot,canonical_bytes:missing}),/ALL_DOCUMENT_BYTES_REQUIRED/);
  const swapped=new Map([...joined.canonical_bytes].map(([id],index)=>[id,components[1-index].canonical_bytes]));
  assert.throws(()=>verifyReadingSources({binding,source_units:joined.source_units,canonical_bytes:swapped}),/SOURCE_BYTES_CHANGED/);
  const checked=readSourceSnapshots({binding,...joined}),evidence=structuredClone(components[1].fact_account.evidence_catalog[0]);
  evidence.document_id=components[0].fact_account.source_binding.document_id;
  assert.throws(()=>checked.verifyEvidence(evidence),/EVIDENCE_INVALID/);
  assert.throws(()=>readSourceSnapshots({binding,snapshot:[...joined.snapshot].reverse(),canonical_bytes:joined.canonical_bytes}),/SNAPSHOT_CHANGED/);
  const foreign=structuredClone(components[1]);foreign.canonical_bytes=components[1].canonical_bytes;
  foreign.source_account.transaction_id='another-transaction';
  foreign.fact_account.source_account_id=contentId('ordinary-chronological-account',foreign.source_account);
  const {account_id,...foreignBody}=foreign.fact_account;
  foreign.fact_account.account_id=contentId('combined-fact-account',foreignBody);
  assert.throws(()=>joinVerifiedSourceAccounts([components[0],foreign]),/ACCOUNT_CHANGED/);
});

test('two-source facts reach generation and literal search using original document bytes',async t=>{
  const components=await fixture(t),joined=joinVerifiedSourceAccounts(components);
  const reference_limitations=buildCombinedReferenceLimitations(joined);
  assert.equal(prepareCombinedEvents(joined).event_account.events.length,2);
  const selected=row=>({record_ref:row.record_ref,evidence_span_ids:row.selected_evidence_span_ids});
  const event_account=require('../lib/server/combined-event-account').createCombinedEventAccount({...joined,
    event_draft:{fact_account_id:joined.fact_account.account_id,events:[{anchor:selected(joined.fact_account.records[0]),
      members:[],context:[selected(joined.fact_account.records[1])],claims:[]}]}});
  const generation=buildCombinedReadingGenerationRequest({...joined,event_account,reference_limitations,
    event_ids:event_account.events.map(event=>event.event_id)});
  assert(generation);
  const output={schema:generation.output_contract.schema,request_id:generation.request_id,
    proposed_claims:event_account.events.map(event=>({event_id:event.event_id,
      title:{text:'BMS proposes $125 per share in cash',references:[event.anchor]},
      summary:[{text:'$125 per share in cash',references:[event.anchor],detail_section:'terms',card_role:'PROPOSAL_TERM',term_label:'CONSIDERATION'}],
      detail:{discussion:[],advice:[],decisions:[],terms:[],follow_up:[]},limitations:[]}))};
  const reading=createCombinedGeneratedReading({...joined,event_account,reference_limitations,source_origin_snapshot:joined.snapshot,
    generations:[{request:generation,output}]});
  assert.equal(reading.source_index.source_units.length,115);
  assert.equal(reading.draft.events.length,1,'Source-reviewed repetition is context, not a second bid');
  const index=createCombinedSearchIndex({...joined,event_account,reference_limitations,
    background_source:{snapshot:joined.snapshot,canonical_bytes:joined.canonical_bytes}});
  assert.equal(index.background_passages.length,115);
  assert(index.background_passages.some(row=>row.document_id===joined.snapshot[1].documents[0].document_id
    &&row.text.includes('Neither the March 23, 2022 Proposal')));
  const search=require('../scripts/experiments/prepare-existing-deal-search.cjs').prepareExistingDealSearch({
    basis:{...joined,event_account,reference_limitations},snapshot:joined.snapshot,canonical_bytes:joined.canonical_bytes});
  assert.equal(search.preparation.basis.source_collection.length,2);
  assert.equal(search.index.background_passages.length,115);
  assert.throws(()=>buildCombinedReadingGenerationRequest({...joined,event_account,reference_limitations,
    canonical_bytes:joined.canonical_bytes.values().next().value,event_ids:event_account.events.map(event=>event.event_id)}),/ALL_DOCUMENT_BYTES_REQUIRED/);
  await verifyRegisteredCompilation(t,{components,joined,reading,reference_limitations});
});

async function verifyRegisteredCompilation(t,{components,joined,reading,reference_limitations}){
  const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'joined-compiled-test-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const sourceDirectories=['.extract-runs/base','.extract-runs/supplement'],previewDirectory='.extract-runs/preview';
  for(const [index,directory]of sourceDirectories.entries()){
    fs.mkdirSync(path.join(root,directory),{recursive:true});
    fs.copyFileSync(path.join(components[index].directory,'local-source-bundle.json'),path.join(root,directory,'local-source-bundle.json'));
  }
  const basis={fact_account:joined.fact_account,source_account:joined.source_account,event_account:reading.event_account,
    source_index:reading.source_index,layout:reading.layout,source_origin_snapshot:joined.snapshot,reference_limitations};
  const ids=Object.fromEntries(['source_account_id','fact_account_id','event_account_id','source_index_id','layout_id'].map(key=>[key,reading[key]]));
  const body={schema:'storylines-combined-lawyer-reading-preview/1.0.0',...ids,revision:reading.revision,
    source_origin_id:reading.source_origin_id,draft:reading.draft,viewSelections:reading.viewSelections,
    sourceUnits:joined.source_units.map(({index,text})=>({index,text}))};
  const preview={...body,preview_id:contentId('combined-lawyer-reading-preview',body)};
  require('../lib/server/save-shared-reading-preview').saveSharedReadingPreview({directory:root,preview,basis,versionDirectory:previewDirectory});
  const registration=require('../lib/server/registered-combined-reading-binding').createRegisteredCombinedReadingRegistration({
    schema:'storylines-registered-combined-reading/1.0.0',selection_kind:'COMBINED_READING',registration_key:'joined-mirati',
    transaction_id:joined.source_account.transaction_id,analysis_run_id:joined.source_account.read_scope.analysis_run_id,
    analysis_snapshot_id:joined.source_account.analysis_snapshot_id,source_bundle_id:components[0].bundle.bundle_id,
    reading_revision:reading.revision,preview_id:preview.preview_id,...ids});
  const compiler=require('../lib/server/compiled-registered-reading');
  const args={directory:root,registration,sourceDirectory:sourceDirectories[0],sourceDirectories,previewDirectory};
  await assert.rejects(()=>compiler.buildCompiledRegisteredReadingPackage({...args,sourceDirectories:null}),/ALL_BUNDLES_REQUIRED/);
  await assert.rejects(()=>compiler.buildCompiledRegisteredReadingPackage({...args,sourceDirectories:[sourceDirectories[0],sourceDirectories[0]]}),/SOURCE_COLLECTION_INVALID/);
  const built=await compiler.buildCompiledRegisteredReadingPackage(args);
  assert.equal(built.value.event_details.length,1);assert.equal(built.value.source_paragraphs.length,115);
  assert(built.value.inputs.some(row=>row.path===sourceDirectories[1]+'/local-source-bundle.json'));
  assert(built.value.sources.some(row=>row.index===109&&row.text.includes('Neither the March 23, 2022 Proposal')));
  const hash=bytes=>require('node:crypto').createHash('sha256').update(bytes).digest('hex');
  const save=(name,value)=>{
    const relative='.extract-runs/'+name+'.json',bytes=Buffer.isBuffer(value)?value:Buffer.from(JSON.stringify(value)+'\n');
    fs.writeFileSync(path.join(root,relative),bytes,{flag:'wx'});return {path:relative,sha256:hash(bytes)};
  };
  const inputs={repositoryRoot:root,key:'mirati-test',label:'Mirati / BMS',sourceDirectory:sourceDirectories[0],
    compiled:save('compiled',built.bytes),registration:save('registration',registration),reading:save('reading',reading),
    basis:save('basis',basis),sourceUnits:save('source-units',joined.source_units),
    sources:components.map((component,index)=>({sourceDirectory:sourceDirectories[index],snapshot:save('snapshot-'+index,component.snapshot)}))};
  inputs.review=save('source-review',{schema:'post-ready-reading-source-review/1',reviewer_kind:'AGENT_SOURCE_REVIEW',
    human_review:'NOT_REVIEWED',fact_acceptance:false,reading_sha256:inputs.reading.sha256,basis_sha256:inputs.basis.sha256,
    source_units_sha256:inputs.sourceUnits.sha256,event_ids:reading.draft.events.map(row=>row.id),findings:[],
    rationale:'Synthetic fixture repeats one source-bound $125 bid across the base and supplement.'});
  const install=require('../scripts/install-completed-reading.cjs').installCompletedReading;
  await assert.rejects(()=>install({...inputs,sources:undefined}),/PACKAGE_ALL_SOURCES_REQUIRED/);
  const descriptor=await install(inputs);
  const checked=await require('../lib/server/completed-reading-packages').verifyCompletedReadingPackage({repositoryRoot:root,descriptor});
  assert.equal(checked.prepared.index.background_passages.length,115);
  assert.equal(checked.prepared.preparation.basis.source_collection.length,2);
}
