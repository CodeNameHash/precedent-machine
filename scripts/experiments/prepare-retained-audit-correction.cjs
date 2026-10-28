'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const {prepareRetainedAuditFormatCorrection}=require('../../lib/storylines/retained-audit-format-correction');
const {saveExclusive}=require('./run-metsera-output-pilot.cjs');
function prepare(config){
 const root=path.resolve(__dirname,'../..'),pins={};
 const read=file=>{const full=path.resolve(file),bytes=fs.readFileSync(full);pins[full]=crypto.createHash('sha256').update(bytes).digest('hex');return JSON.parse(bytes);};
 const store=read(config.audit_file),snapshots=read(config.snapshot_file);
 const snapshot=snapshots.snapshots? snapshots.snapshots[config.snapshot_id]:snapshots;
 assert.equal(snapshot.analysis_snapshot_id,config.snapshot_id);
 const prior_audit=store.audits[config.audit_id];assert(prior_audit);
 const matches=Object.values(store.model_runs).filter(m=>m.status==='COMPLETED'&&m.request.candidates.some(c=>c.candidate_id===config.candidate_id));
 assert.equal(matches.length,1);
 const correction=prepareRetainedAuditFormatCorrection({snapshot,prior_audit,model_run:matches[0],candidate_id:config.candidate_id,revision_id:config.revision_id});
 const dest=path.resolve(config.output_directory);assert(dest.startsWith(path.join(root,'.extract-runs')+path.sep));assert(!fs.existsSync(dest));
 const verify=()=>{for(const [file,hash]of Object.entries(pins))assert.equal(crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex'),hash);};
 verify();fs.mkdirSync(dest,{mode:0o700});
 for(const [name,value]of Object.entries({config,correction,'input-hashes':pins}))saveExclusive(path.join(dest,name+'.json'),value);
 verify();return{correction_id:correction.correction_id,provider_calls:0,state:'SOURCE_REVIEW_REQUIRED'};
}
module.exports={prepare};
if(require.main===module)console.log(JSON.stringify(prepare(JSON.parse(fs.readFileSync(process.argv[2])))));
