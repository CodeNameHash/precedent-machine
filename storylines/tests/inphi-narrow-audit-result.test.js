'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {createHash}=require('node:crypto');
const {validateCandidateSourceAuditOutput}=require('../lib/storylines/phase1c-candidate-source-audit');
const {verify}=require('../scripts/experiments/run-inphi-narrow-audit-development-v2.cjs');
test('saved narrowed audit flags recurring contact and preserves two meeting identities and timing support',()=>{
  const dir=path.resolve(__dirname,'../.extract-runs/inphi-narrow-audit-development-20261018-v3');
  const load=file=>JSON.parse(fs.readFileSync(path.join(dir,file)));
  verify(dir,'fa33946bbd54b7a9ef47075fb737a8feaa1a7f073ceff331308ac2534c582bc8');
  const p=load('prepared.json'),response=load('execution/response.json'),result=load('execution/result.json'),review=load('execution/source-review.json');
  assert.equal(createHash('sha256').update(fs.readFileSync(path.join(dir,'execution/response.json'))).digest('hex'),review.response_sha256);
  assert.equal(result.calls,1);assert.equal(result.retries,0);assert.equal(result.acceptance,false);
  const validated=validateCandidateSourceAuditOutput({batch:p.batch,output:response.output});
  assert.equal(validated.findings.length,8);assert.deepEqual(validated.missing_candidate_ids,[]);
  for(const row of validated.findings){assert.deepEqual(row.validation_errors,[]);assert.deepEqual(row.concept_fit_validation_errors,[]);}
  const rows=response.output.findings;
  assert.equal(rows[0].concept_fit.state,'UNSUPPORTED');assert(rows[0].concept_fit.reason.includes('recurring'));
  assert(rows.slice(1).every(row=>row.concept_fit.state==='SUPPORTED'));
  for(const[index,pointer]of [[3,'/relative_time'],[4,'/meeting_date']]){
    const field=rows[index].field_support.find(row=>row.json_pointer===pointer);
    assert.equal(field.origin,'SAME_UNIT_CONTEXT');assert(field.citations[0].quotation.includes('In September 2017'));
    assert(field.citations[0].quotation.includes('Shortly thereafter'));
  }
  for(const index of [2,5])assert(rows[index].field_support.find(row=>row.json_pointer==='/meeting_reference').citations[0].quotation.includes('Gary Ignatin'));
  assert(rows[7].field_support.find(row=>row.json_pointer==='/meeting_reference').citations[0].quotation.includes('Mr. Murphy'));
  assert.deepEqual(response.output.audit_proposals,[]);
  assert.equal(review.full_run_resume,false);
});
