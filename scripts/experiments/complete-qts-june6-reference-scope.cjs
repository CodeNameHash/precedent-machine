'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),crypto=require('node:crypto');
async function main(){
 const root=path.resolve(__dirname,'../..'),pins={},read=file=>{const bytes=fs.readFileSync(file);pins[file]=crypto.createHash('sha256').update(bytes).digest('hex');return JSON.parse(bytes);};
 const prior=path.join(root,'.extract-runs/qts-june6-quotation-reading-20261019'),basis=read(path.join(prior,'basis.json')),reading=read(path.join(prior,'reading.json'));
 const checked=await require('./load-reviewed-correction-context.cjs').loadReviewedCorrectionContext(basis);
 const source=path.join(root,'.extract-runs/qts-selected-audit-source-package-20261019'),store=require('../../lib/storylines/phase1a-store').createFilePhase1AStore({directory:path.join(source,'analysis'),readOnly:true});
 const snapshot=store.getSnapshot(basis.fact_account.source_binding.analysis_snapshot_id),canonical_bytes=require('../../lib/storylines/local-source-bundle').loadLocalSourceBundle({directory:source}).readCanonicalBytes();
 const ids=basis.fact_account.source_binding.background_range.source_unit_ids,source_units=ids.map((id,index)=>{const unit=snapshot.source_units.find(u=>u.source_unit_id===id);assert(unit);return {...unit,index,text:canonical_bytes.subarray(unit.start_byte,unit.end_byte).toString('utf8')};});
 const limitations=require('../../lib/server/combined-reference-limitations').buildCombinedReferenceLimitations({snapshot,fact_account:basis.fact_account,source_units,canonical_bytes,draft_correction_input:checked.basis.draft_correction_input});
 for(const key of ['items','unbound_items','resolved_items'])assert.deepEqual(limitations[key],basis.reference_limitations[key]);
 const next={...basis,reference_limitations:limitations};assert.equal(require('../../lib/server/combined-lawyer-reading-draft').createCombinedLawyerReadingDraft({...next,draft_correction_input:checked.basis.draft_correction_input}).revision,reading.revision);
 checked.verify();for(const [file,hash]of Object.entries(pins))assert.equal(crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex'),hash);
 const destination=path.join(root,'.extract-runs/qts-june6-quotation-reading-20261019-v2');assert(!fs.existsSync(destination));fs.mkdirSync(destination,{mode:0o700});
 for(const [name,value]of Object.entries({basis:next,reading,receipt:{schema:'qts-june6-reference-scope-completion/1',predecessor:prior,reference_limitations_id:limitations.reference_limitations_id,prior_findings_unchanged:true,input_hashes:pins,provider_calls:0,human_acceptance:false}}))fs.writeFileSync(path.join(destination,name+'.json'),JSON.stringify(value)+'\n',{flag:'wx',mode:0o600});
 console.log(JSON.stringify({destination,reference_limitations_id:limitations.reference_limitations_id,provider_calls:0}));
}
main().catch(e=>{console.error(e.stack);process.exitCode=1;});
