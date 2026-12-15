'use strict';

const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {assertCandidateProposalProvenance}=require('../lib/storylines/phase1a-candidate-exclusion');

const cases=[
  {name:'KCS',root:'kcs-cp-2021-source-evaluation-aDsnJ7',
    request:'ba/ba7ee907cec9ed0681a4e61d106f8619bbfc3e8bd465890e947708fe2a304fb9',
    response:'fa282e879dcf71d1f966e92eec523671b3c6395899a36bb2e9f8cc9c139f7ed6'},
  {name:'QTS',root:'qts-blackstone-2021-evaluation-first-pass-source-v1/prepared-two-run-v1/prior-source',
    request:'1e/1ea36a453ac8d184e2ad738888317d55a6822104cdbef76ad6804456dfa4862b',
    response:'22944401e1d1942ee007950cf9a5c33b28422ad1102aac47625e4942527d665e'}
];

for(const item of cases){
  const root=path.join(__dirname,'../.extract-runs',item.root);
  const requestPath=path.join(root,'analysis/phase1a-objects',item.request+'.json');
  const responsePath=path.join(root,'cli-responses',item.response+'.json');
  test(`${item.name}: unchanged saved response still refuses widened context-only evidence`,{
    skip:!fs.existsSync(requestPath)||!fs.existsSync(responsePath)?'Retained local request and response are unavailable':false
  },()=>{
    const request=JSON.parse(fs.readFileSync(requestPath,'utf8'));
    const journal=JSON.parse(fs.readFileSync(responsePath,'utf8'));
    const output=JSON.parse(journal.response.final_response);
    const before=JSON.stringify({request,output});
    const contextOnly=new Set(request.section_context.unresolved_references
      .filter(row=>row.evidence_role==='CONTEXT_ONLY'
        &&row.evidence_normalization==='AMBIGUOUS_QUOTATION_WIDENED_TO_SOURCE_UNIT')
      .map(row=>row.evidence_span_id));
    const affected=output.candidates.filter(row=>Object.values(row.field_evidence)
      .some(field=>field.origin==='PRIOR_CONTEXT'&&field.evidence_span_ids.some(id=>contextOnly.has(id))));
    assert(affected.length>0,'The retained response must exercise the original context-only failure');
    for(const proposal of affected)assert.throws(()=>assertCandidateProposalProvenance({proposal,
      context_packet:request.section_context}),/CONTEXT_FIELD_SUPPORT_INVALID/);
    assert.equal(JSON.stringify({request,output}),before);
  });
}
