'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const {loadReviewedCorrectionContext}=require('./load-reviewed-correction-context.cjs');
const {buildCombinedReadingGenerationRequest}=require('../../lib/server/combined-reading-generation');
const {buildCombinedReferenceLimitations}=require('../../lib/server/combined-reference-limitations');
const {loadLocalSourceBundle}=require('../../lib/storylines/local-source-bundle');
const root=path.resolve(__dirname,'../..'),dir=path.join(root,'.extract-runs');
async function prepare({destination_name='qts-material-reading-preparation-20261019',extension_name='qts-material-event-extension-20261019',changed_only=false,
 expected_event_count=changed_only?1:2,selected_event_ids=null}={}){
 assert(Number.isSafeInteger(expected_event_count)&&expected_event_count>0);
 assert(/^[a-z0-9-]+$/.test(destination_name)&&/^[a-z0-9-]+$/.test(extension_name));
 const destination=path.join(dir,destination_name);assert(!fs.existsSync(destination));
 const inputDirectory=path.join(dir,extension_name);
 const files=['basis.json','extension.json','input-hashes.json'].map(n=>path.join(inputDirectory,n));
 const sha=f=>crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex'),hashes=Object.fromEntries(files.map(f=>[f,sha(f)]));
 const [basis,extension,originalHashes]=files.map(f=>JSON.parse(fs.readFileSync(f)));
 const loaded=await loadReviewedCorrectionContext(basis),context=loaded.basis.draft_correction_input;
 const config=JSON.parse(fs.readFileSync(path.join(basis.correction_selection_directory,'config.json')));
 const bundle=loadLocalSourceBundle({directory:config.product_directory}),canonical_bytes=bundle.readCanonicalBytes();
 const source_units=bundle.bundle.source_units.map((row,index)=>({...row,index}));
 const reference_limitations=buildCombinedReferenceLimitations({snapshot:basis.source_origin_snapshot,fact_account:basis.fact_account,
  source_units,canonical_bytes,draft_correction_input:context});
 const eligible=changed_only?extension.changed_event_ids:[...extension.new_event_ids,...extension.changed_event_ids];
 assert(selected_event_ids===null||(Array.isArray(selected_event_ids)&&selected_event_ids.every(id=>eligible.includes(id))));
 const event_ids=selected_event_ids===null?eligible:[...selected_event_ids];assert.equal(event_ids.length,expected_event_count);
 assert.equal(new Set(event_ids).size,event_ids.length);
 const unchanged_event_count=basis.event_account.events.length-event_ids.length;
 const request=buildCombinedReadingGenerationRequest({source_account:basis.source_account,fact_account:basis.fact_account,
  event_account:basis.event_account,source_units,canonical_bytes,event_ids,reference_limitations});
 const source_audit_handoff=JSON.parse(fs.readFileSync(path.join(basis.correction_selection_directory,'source-audit-holds.json')));
 const preparation={schema:'draft-correction-extended-targeted-reading/1',...basis,reference_limitations,source_audit_handoff,
  selected_replay_id:extension.extension_id,batches:{requests:[request],coverage:{prepared_event_count:event_ids.length,request_count:1}},
  targeted_event_ids:event_ids,unchanged_event_count,provider_calls:0,fact_acceptance:false};
 const verify=()=>{loaded.verify();for(const [file,hash]of Object.entries({...hashes,...originalHashes}))assert.equal(sha(file),hash);};verify();
 fs.mkdirSync(destination,{mode:0o700});const save=(name,value)=>fs.writeFileSync(path.join(destination,name),JSON.stringify(value,null,2)+'\n',{flag:'wx',mode:0o600});
 save('preparation.json',preparation);
 const receipt={schema:'qts-material-targeted-reading-preparation/1',preparation_sha256:sha(path.join(destination,'preparation.json')),
  input_hashes:{...hashes,...originalHashes,...loaded.input_hashes},request_id:request.request_id,
  request_bytes:Buffer.byteLength(JSON.stringify(request)),event_ids,unchanged_event_count,
  provider_calls:0,fact_acceptance:false,publication:false};save('receipt.json',receipt);verify();return receipt;
}
module.exports={prepare};
if(require.main===module)prepare().then(r=>console.log(JSON.stringify({request_id:r.request_id,bytes:r.request_bytes,event_ids:r.event_ids,provider_calls:0}))).catch(e=>{console.error(e.stack);process.exitCode=1;});
