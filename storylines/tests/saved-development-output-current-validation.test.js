'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {createHash}=require('node:crypto');
const {modelRequestDigest}=require('../lib/storylines/phase1a-model-provider');
const {validateCandidateSourceAuditOutput}=require('../lib/storylines/phase1c-candidate-source-audit');
const {validateProcessValueForProfile}=require('../lib/storylines/process-profile-runtime');
const {validateCurrencySourceSupport}=require('../lib/storylines/process-currency-source-support');
const {assertCandidateProposalProvenance}=require('../lib/storylines/phase1a-candidate-exclusion');
const {verifyQuotation}=require('../lib/storylines/phase1a-analysis');
const root=path.resolve(__dirname,'..');
const bytes=file=>fs.readFileSync(path.join(root,file));
const read=file=>JSON.parse(bytes(file));
const sha=value=>createHash('sha256').update(value).digest('hex');
const inphi='.extract-runs/inphi-narrow-audit-development-20261018-v3';
const currency='.extract-runs/metsera-currency-development-20261018';
const results='.extract-runs/metsera-currency-development-execution-20261018';
const has=file=>fs.existsSync(path.join(root,file));
function packetFiles(directory,pin,field){
  assert.equal(sha(bytes(directory+'/frozen.json')),pin);
  const frozen=read(directory+'/frozen.json');
  for(const [file,digest]of Object.entries(frozen[field]))assert.equal(sha(bytes(directory+'/'+file)),digest,file);
  return frozen;
}
test('saved Inphi input integrity under current validators is not historical-code replay or execution permission',
  {skip:!has(inphi+'/frozen.json')},()=>{
    const frozen=packetFiles(inphi,'fa33946bbd54b7a9ef47075fb737a8feaa1a7f073ceff331308ac2534c582bc8','packet_files');
    for(const [file,digest]of Object.entries(frozen.files).filter(([file])=>file.startsWith('.extract-runs/')))
      assert.equal(sha(bytes(file)),digest,file);
    const request=read(inphi+'/request.json'),expected=read(inphi+'/expected.json'),execution=read(inphi+'/execution.json');
    assert.equal(request.request_digest,modelRequestDigest(request));
    assert.deepEqual(request.target_candidate_ids,expected.target_candidate_ids);
    assert.deepEqual(request.source_units.map(row=>row.source_unit_id),expected.source_unit_ids);
    assert.equal(request.candidates.length,8);assert.equal(expected.case_checks.length,7);
    assert.equal(execution.maximum_calls,1);assert.equal(execution.retries,0);
    assert(frozen.files['lib/storylines/phase1a-analysis.js']);
    assert(frozen.files['lib/storylines/process-profile-runtime.js']);
  });
test('current validation of the unchanged Inphi response preserves recurring-contact refusal and both meeting identities',
  {skip:!has(inphi+'/execution/response.json')},()=>{
    const responseBytes=bytes(inphi+'/execution/response.json');
    assert.equal(sha(responseBytes),'d1979e9547f94dca38494fe862729ced010153af5626c70beaf1e84547f80e09');
    const response=JSON.parse(responseBytes),prepared=read(inphi+'/prepared.json');
    const review=read(inphi+'/execution/source-review.json'),result=read(inphi+'/execution/result.json');
    assert.equal(sha(responseBytes),review.response_sha256);
    const validated=validateCandidateSourceAuditOutput({batch:prepared.batch,output:response.output});
    assert.equal(validated.findings.length,8);assert.deepEqual(validated.missing_candidate_ids,[]);
    for(const finding of validated.findings){assert.deepEqual(finding.validation_errors,[]);assert.deepEqual(finding.concept_fit_validation_errors,[]);}
    const rows=response.output.findings;
    assert.equal(rows[0].concept_fit.state,'UNSUPPORTED');assert.match(rows[0].concept_fit.reason,/recurring/);
    assert(rows.slice(1).every(row=>row.concept_fit.state==='SUPPORTED'));
    for(const [index,pointer]of [[3,'/relative_time'],[4,'/meeting_date']]){
      const field=rows[index].field_support.find(row=>row.json_pointer===pointer);
      assert.equal(field.origin,'SAME_UNIT_CONTEXT');
      assert(field.citations.some(c=>c.quotation.includes('In September 2017')&&c.quotation.includes('Shortly thereafter')));
    }
    for(const index of [2,5])assert(rows[index].field_support.find(row=>row.json_pointer==='/meeting_reference').citations.some(c=>c.quotation.includes('Gary Ignatin')));
    assert(rows[7].field_support.find(row=>row.json_pointer==='/meeting_reference').citations.some(c=>c.quotation.includes('Mr. Murphy')));
    assert.deepEqual(response.output.audit_proposals,[]);assert.equal(result.acceptance,false);assert.equal(review.full_run_resume,false);
    assert.equal(result.calls,1);assert.equal(result.retries,0);assert.deepEqual(bytes(inphi+'/execution/response.json'),responseBytes);
  });
test('current validation of saved Metsera currency outputs preserves literal dollars and rejects unsupported ISO substitutions',
  {skip:!has(currency+'/frozen.json')||!has(results+'/party2/response.json')},()=>{
    packetFiles(currency,'b2949a7b2f8a4840184330a12f2a79aaf029e87be19c12de673e8ca643afbec7','files');
    const pins={pfizer:'54ea35b8724f3bda88d9274b74435c412266bd580c2d0a73e61038020c7f8ac4',
      party2:'1041edb69c74bd11921a34421044f79e2e49df3d06deb438ff6d40f0fac4facc'};
    const review=read(results+'/source-review.json');assert.equal(review.qualification,false);
    for(const [id,pin]of Object.entries(pins)){
      const responseBytes=bytes(results+'/'+id+'/response.json');assert.equal(sha(responseBytes),pin);
      const request=read(currency+'/'+id+'.request.json'),response=JSON.parse(responseBytes),result=read(results+'/'+id+'/result.json');
      assert.equal(request.request_digest,modelRequestDigest(request));
      assert.equal(response.output.candidates.length,id==='pfizer'?4:5);
      for(const candidate of response.output.candidates){
        validateProcessValueForProfile(request.extraction_profile,candidate.concept_id,candidate.value);
        assert.equal(verifyQuotation(request.source_unit,candidate.quotation).verification_state,'EXACT_UNIQUE_MATCH');
        const check=proposal=>validateCurrencySourceSupport({proposal,unit:request.source_unit,verifyQuotation,
          allowedEvidence:assertCandidateProposalProvenance({proposal,context_packet:request.section_context})});
        check(candidate);
        if(candidate.concept_id==='process.consideration_calculation'){
          assert.equal(candidate.value.result_currency,'$');
          assert(candidate.value.inputs.every(input=>input.currency==='$'));
          const changed=structuredClone(candidate);changed.value.result_currency='USD';
          assert.throws(()=>check(changed),/CURRENCY_SOURCE_SUPPORT_UNPROVED/);
        }
      }
      assert.equal(result.provider_calls,1);assert.equal(result.fact_acceptance,false);assert.equal(result.publication,false);
      assert.equal(review.cases[id].source_review,'PASS');assert.deepEqual(bytes(results+'/'+id+'/response.json'),responseBytes);
    }
    const failed=read('.extract-runs/metsera-proposal-development-execution-20261018/source-review.json');
    assert.equal(failed.cases.pfizer.material_source_checks,'FAIL');assert.equal(failed.cases.party2.material_source_checks,'FAIL');
  });
