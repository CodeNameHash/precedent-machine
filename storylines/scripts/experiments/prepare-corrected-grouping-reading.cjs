'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const {assemble}=require('./assemble-draft-correction-grouping.cjs');
const {prepareFromInput}=require('./prepare-reviewed-grouping-reading.cjs');
const {loadLocalSourceBundle}=require('../../lib/storylines/local-source-bundle');
const root=path.resolve(__dirname,'../..');
const read=file=>JSON.parse(fs.readFileSync(file));
const hash=file=>crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const local=file=>{const full=path.resolve(root,file);assert(full.startsWith(path.join(root,'.extract-runs')+path.sep));return full;};
async function prepare({packet_directory,grouping_directory,selection_directory,destination}){
 const packet=local(packet_directory),grouping=local(grouping_directory),selection=local(selection_directory),output=local(destination);
 assert(!fs.existsSync(output));
 const frozen=read(path.join(packet,'frozen.json'));
 const pins={...frozen.original_files};
 for(const directory of [packet,grouping,selection])for(const entry of fs.readdirSync(directory,{withFileTypes:true})){
  assert(!entry.isSymbolicLink());if(entry.isFile()){const file=path.join(directory,entry.name);pins[file]=hash(file);}
 }
 const verify=()=>{for(const [file,digest]of Object.entries(pins))assert.equal(hash(file),digest,file);};verify();
 const x=await assemble(packet,{save:false}),basis=read(path.join(grouping,'basis.json'));
 const bundle=loadLocalSourceBundle({directory:x.input.selection_config.product_directory});
 const groups=basis.structural_groups.map(group=>({id:group.structural_group_id,source_indices:group.members.map(member=>{
  const index=basis.source_units.findIndex(unit=>unit.source_unit_id===member.source_unit_id);assert(index>=0);return index;
 })}));
 const result=prepareFromInput({packet_input:{...x.input.packet_input,draft_correction_input:x.context},
  request:read(path.join(packet,'request.json')),output:read(path.join(packet,'decoded-output.json')),
  source_review:x.source_review,reviewed_preparation:x.preparation,canonical_bytes:bundle.readCanonicalBytes(),
  source_units:bundle.bundle.source_units,source_context_groups:groups});
 assert.equal(result.batches.blocked.length,0);
 const preparation={schema:'corrected-grouping-reading-preparation/1',...result,
  source_audit_handoff:read(path.join(selection,'source-audit-holds.json')),
  fact_account:x.input.packet_input.fact_account,source_account:x.input.packet_input.source_account,
  event_account:x.preparation.event_account,source_origin_snapshot:basis.snapshot,
  correction_selection_directory:path.relative(root,selection),reference_limitations:x.input.packet_input.reference_limitations||null,
  semantic_review:x.input.packet_input.semantic_review||null,meeting_anchors:x.preparation.meeting_anchors,
  source_context_groups:groups};
 const held=new Set(x.input.packet_input.fact_account.records.filter(row=>['UNRESOLVED','CONFLICTING'].includes(row.checks.model.state)).map(row=>row.record_ref.record_id));
 for(const event of preparation.event_account.events)for(const member of [...event.members,...event.context])assert(!held.has(member.record_ref.record_id));
 verify();fs.mkdirSync(output,{mode:0o700});
 const save=(name,value)=>fs.writeFileSync(path.join(output,name),JSON.stringify(value,null,2),{flag:'wx',mode:0o600});
 save('preparation.json',preparation);save('input-hashes.json',pins);
 const receipt={schema:'corrected-grouping-reading-preparation-receipt/1',preparation_sha256:hash(path.join(output,'preparation.json')),
  input_hashes_sha256:hash(path.join(output,'input-hashes.json')),grouping_preparation_id:x.preparation_id,
  coverage:preparation.coverage,retained_negative_hold_count:held.size,provider_calls:0,fact_acceptance:false,human_review_state:'NOT_REVIEWED'};
 save('receipt.json',receipt);verify();return receipt;
}
module.exports={prepare};
if(require.main===module)prepare(read(local(process.argv[2]))).then(value=>console.log(JSON.stringify(value))).catch(error=>{console.error(error.stack);process.exitCode=1;});
