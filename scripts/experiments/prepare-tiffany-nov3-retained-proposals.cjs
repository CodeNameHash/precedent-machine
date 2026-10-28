'use strict';
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),assert=require('node:assert/strict');
const root=path.resolve(__dirname,'../..'),at=n=>path.join(root,'.extract-runs',n),pins={},hash=f=>crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex'),read=f=>{pins[f]=hash(f);return JSON.parse(fs.readFileSync(f));};
const basis=read(at('tiffany-centerview-deferred-extension-20261019/basis.json')),snapshot=basis.source_origin_snapshot,store=read(at('tiffany-candidate-source-review-20261019/analysis/candidate-source-audit.json')),audit=Object.values(store.audits)[0];
const corrections=['088f4fbb','133c7565','4cffd170'].map(prefix=>{
 const matches=basis.fact_account.records.filter(r=>r.record_ref.record_id.startsWith('candidate:'+prefix));assert.equal(matches.length,1);const row=matches[0];
 const models=Object.values(store.model_runs).filter(m=>m.status==='COMPLETED'&&m.request.candidates.some(c=>c.candidate_id===row.record_ref.record_id));assert.equal(models.length,1);
 return require('../../lib/server/retained-audit-proposal-correction').prepareRetainedAuditProposalCorrection({snapshot,prior_audit:audit,model_run:models[0],candidate_id:row.record_ref.record_id,revision_id:row.record_ref.selected_revision_id});
});
const receipt={schema:'source-backed-reader-gap-preparation/1',analysis_snapshot_id:snapshot.analysis_snapshot_id,candidate_source_audit_id:audit.candidate_source_audit_id,
 current_registration_key:'tiffany-negotiation-background-20261019',current_reading_revision:'85f9bf3b3ed64c20f443332753617159163bd99e70d754eb573cc1208dada073',
 target_event_id:'occurrence:0b38cfffbb4560a642716ab024698141c62b4f4dd660160aed2abcd70c2451fd',source_indices:[35,36,37,38],
 source_interpretation:['The Board rejected the $120 proposal and instructed Farah to convey that position. It authorised further discussions to seek a higher price. This does not state that the communication had occurred.',
 'Centerview and Goldman Sachs jointly reported no credible inbound indications since publicity and their view that a private-equity buyer likely would not pay more. This is their qualified assessment, not impossibility.',
 'The passage continues across two page-furniture units. Attendance was for portions of the meeting. There is no new meeting in the continuation.'],
 status:'HELD_EXISTING_CONTENT_NOT_MISSING_EXTRACTION',corrections:corrections.map(c=>({correction_id:c.correction_id,candidate_id:c.candidate_id,original_value:c.original_value,proposed_value:c.proposed_value,evidence:c.evidence})),
 provider_calls:0,application:false,human_acceptance:false,publication:false,input_hashes:pins};
for(const[f,h]of Object.entries(pins))assert.equal(hash(f),h);
const destination=at('tiffany-nov3-retained-proposals-20261019');assert(!fs.existsSync(destination));fs.mkdirSync(destination,{mode:0o700});
for(const[name,value]of Object.entries({receipt,...Object.fromEntries(corrections.map((c,i)=>['correction-'+i,c]))}))fs.writeFileSync(path.join(destination,name+'.json'),JSON.stringify(value,null,2)+'\n',{flag:'wx',mode:0o600});
for(const[f,h]of Object.entries(pins))assert.equal(hash(f),h);console.log(JSON.stringify({directory:destination,corrections:3,provider_calls:0}));
