'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {verify}=require('../scripts/experiments/run-inphi-narrow-audit-development.cjs');
test('narrow Inphi preparation freezes eight unchanged facts and source bytes without resuming the failed audit',()=>{
  const request=verify(),dir=path.resolve(__dirname,'../.extract-runs/inphi-narrow-audit-development-20261018');
  const prepared=JSON.parse(fs.readFileSync(path.join(dir,'prepared.json'))),prior=prepared.original_failure.original_request;
  for(const row of request.candidates)assert.deepEqual(row,prior.candidates.find(c=>c.candidate_id===row.candidate_id));
  for(const source of request.source_units)assert.deepEqual(source,prior.source_units.find(s=>s.source_unit_id===source.source_unit_id));
  assert.equal(prepared.preparation.rendered_prompt_bytes,46186);
  assert.equal(prepared.preparation.alternative_plan_targets,342);
  assert.equal(request.source_audit_profile.limits.max_candidates_per_batch,8);
  assert.equal(prior.source_audit_profile.limits.max_candidates_per_batch,32);
  assert.notEqual(request.request_digest,prior.request_digest);
  assert.equal(prepared.expected.full_run_resume,false);
});
