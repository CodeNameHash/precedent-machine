'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {prepareRetainedAuditFormatCorrection}=require('../lib/storylines/retained-audit-format-correction');
const root=path.resolve(__dirname,'..'),auditFile=path.join(root,'.extract-runs/inphi-full-source-review-20261019/analysis/candidate-source-audit.json');
const snapshotFile=path.join(root,'.extract-runs/inphi-selected-audit-source-package-20261019/analysis/phase1a-analysis.json');
const missing=!fs.existsSync(auditFile)||!fs.existsSync(snapshotFile);
function fixture(prefix){
 const saved=JSON.parse(fs.readFileSync(auditFile)),snapshot=Object.values(JSON.parse(fs.readFileSync(snapshotFile)).snapshots)[0];
 const candidate=snapshot.candidates.find(c=>c.candidate_id.startsWith('candidate:'+prefix));
 const model_run=Object.values(saved.model_runs).find(m=>m.request.candidates.some(c=>c.candidate_id===candidate.candidate_id));
 return{snapshot,prior_audit:Object.values(saved.audits)[0],model_run,candidate_id:candidate.candidate_id,
  revision_id:snapshot.revisions.find(r=>r.candidate_id===candidate.candidate_id).revision_id};
}
test('Inphi attendance format correction preserves the exact meeting and unknown role',{skip:missing},()=>{
 const input=fixture('ae1704'),before=structuredClone(input),result=prepareRetainedAuditFormatCorrection(input);
 assert.deepEqual(input,before);assert.equal(result.proposed_value.attendee_role,null);
 assert.equal(result.proposed_value.attendee_name,'representatives of Hogan Lovells');
 assert.equal(result.proposed_value.meeting_reference.evidence_span_id,'evidence-span:e38daa595b1a03b843ce254ddf69664afacbe5a40ec1a401152e2ac8a0bcddd3');
 assert.equal(result.provider_calls,0);assert.equal(result.application,false);
});
test('Inphi format correction cannot approve a proposal or erase unsupported currency',{skip:missing},()=>{
 assert.throws(()=>prepareRetainedAuditFormatCorrection(fixture('da115b')),/BID_REQUIRES_COMPOSITION_REVIEW/);
 assert.throws(()=>prepareRetainedAuditFormatCorrection(fixture('ca1f16')));
});
