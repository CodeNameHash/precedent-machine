'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {createHash}=require('node:crypto');
const {prepareDraftCorrectionSource}=require('./prepare-draft-correction-source.cjs');
const {createDraftCorrectionContext}=require('../../lib/server/draft-correction-selection');
const {createStructuralRangeProjector}=require('../../lib/storylines/background-section-source');
const {prepareCombinedGroupingPlan}=require('../../lib/server/combined-event-grouping-plan');
const {buildCombinedReferenceLimitations}=require('../../lib/server/combined-reference-limitations');
const {buildCombinedGroupingPacketRequest}=require('../../lib/server/combined-event-grouping-packet');
const {encodeCombinedModelReferences}=require('../../lib/server/combined-model-reference-codec');
const {saveExclusive}=require('./run-metsera-output-pilot.cjs');
const read=file=>JSON.parse(fs.readFileSync(file)),sha=bytes=>createHash('sha256').update(bytes).digest('hex');
async function prepare({selection_directory,output_directory}){
  const dir=path.resolve(selection_directory),destination=path.resolve(output_directory),root=path.resolve(__dirname,'../..');
  assert(destination.startsWith(path.join(root,'.extract-runs')+path.sep)&&!fs.existsSync(destination));
  const selection_hashes=Object.fromEntries(['config.json','selections.json','receipt.json','input-hashes.json','application.json','source-audit-holds.json']
    .map(name=>{const file=path.join(dir,name);return [file,sha(fs.readFileSync(file))];}));
  const config=read(path.join(dir,'config.json')),selections=read(path.join(dir,'selections.json')),receipt=read(path.join(dir,'receipt.json'));
  const hashes=read(path.join(dir,'input-hashes.json'));
  const verify=()=>{for(const [file,hash]of Object.entries({...hashes,...selection_hashes}))assert.equal(sha(fs.readFileSync(file)),hash);};verify();
  const result=await prepareDraftCorrectionSource({product_directory:config.product_directory,selections,
    source_review_ids:receipt.source_review_ids,selected_audit:config.selected_audit});
  assert.deepEqual(result.application,read(path.join(dir,'application.json')));assert.deepEqual(result.receipt,receipt);
  const {bundle,base_input,application}=result,snapshot=base_input.snapshot;
  const correction_input={base_input,selections,source_review_ids:receipt.source_review_ids};
  const context=createDraftCorrectionContext(correction_input);
  const range=bundle.bundle.ordered_section;
  const projected=createStructuralRangeProjector({document:bundle.document,canonicalBytes:bundle.readCanonicalBytes(),rawBytes:bundle.readRawBytes()})
    .projectExactRangeWithStructuralGroups({startByte:range.start_byte,endByte:range.end_byte});
  assert.deepEqual(projected.sourceUnits.map(row=>row.source_unit_id),snapshot.source_units.map(row=>row.source_unit_id));
  const source_units=snapshot.source_units.map(({source_unit_id,text},index)=>({index,source_unit_id,text}));
  const originals=new Map(snapshot.candidates.map(row=>[row.candidate_id,row]));
  const basis={fact_account:application.fact_account,source_account:application.source_account,source_units,snapshot,
    structural_groups:projected.structuralGroups,source_outline:null,
    record_origins:application.fact_account.records.map(row=>({record_ref:row.record_ref,
      source_unit_id:originals.get(row.draft_correction_lineage?.original_record_ref.record_id||row.record_ref.record_id).source_unit_id}))};
  const plan=prepareCombinedGroupingPlan({...basis,unresolved_references:snapshot.unresolved_references,draft_correction_input:context});
  const limitations=buildCombinedReferenceLimitations({...basis,canonical_bytes:base_input.canonical_bytes,draft_correction_input:context});
  const packets=plan.packets.filter(row=>row.state==='PREPARED_NOT_AUTHORISED'&&row.input.owned_record_ids.length).map((row)=>{
    const packet_input={fact_account:basis.fact_account,source_account:basis.source_account,source_units,
      cases:[{case_id:row.packet_id,record_ids:row.input.owned_record_ids,source_indices:row.owned_source_indices}],
      context_record_ids:row.input.context_only_record_ids,reference_limitations:limitations,
      activity_scope:'OCCURRENCES_AND_ONGOING_ACTIVITY'};
    const request=buildCombinedGroupingPacketRequest({...packet_input,draft_correction_input:context}),encoding=encodeCombinedModelReferences(request);
    return {planner_packet_id:row.packet_id,packet_input,request,encoding,encoded_bytes:Buffer.byteLength(JSON.stringify(encoding.model_request))};
  });
  verify();fs.mkdirSync(destination,{mode:0o700});
  for(const [name,value]of Object.entries({basis,plan,'reference-limitations':limitations,packets,
    provenance:{selection_directory:dir,selection_receipt_id:receipt.receipt_id,input_hashes:hashes,selection_hashes,provider_calls:0,
      state:'PREPARED_NOT_EXECUTED',fact_acceptance:false,publication:false}}))saveExclusive(path.join(destination,name+'.json'),value);
  verify();
  return {coverage:plan.coverage,prepared_requests:packets.length,encoded_bytes:packets.map(row=>row.encoded_bytes),provider_calls:0};
}
module.exports={prepare};
if(require.main===module)prepare({selection_directory:process.argv[2],output_directory:process.argv[3]})
  .then(value=>console.log(JSON.stringify(value))).catch(error=>{console.error(error.stack);process.exitCode=1;});
