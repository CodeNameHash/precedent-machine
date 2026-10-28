'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {createHash}=require('node:crypto');
const {saveExclusive}=require('./run-metsera-output-pilot.cjs');
const names={qts:'qts-profile210-role-source-audit-20261019-prompt14',tiffany:'tiffany-ordinary-role-source-audit-20261019-prompt14'};
function record(key){
  assert(Object.hasOwn(names,key));
  const directory=path.resolve(__dirname,'../../.extract-runs',names[key]);
  const read=name=>JSON.parse(fs.readFileSync(path.join(directory,name)));
  const hash=name=>createHash('sha256').update(fs.readFileSync(path.join(directory,name))).digest('hex');
  const frozen=read('execution-frozen.json'),request=read('request.json'),response=read('response.json'),snapshot=read('snapshot.json');
  const audit=require(path.join(frozen.runtime,'lib/storylines/phase1c-candidate-source-audit'));
  const runner=require(path.join(frozen.runtime,'lib/storylines/phase1c-candidate-source-audit-runner'));
  const batches=audit.planCandidateSourceAuditBatches({analysis_snapshot:snapshot,profile:request.source_audit_profile,
    target_candidate_ids:snapshot.candidates.map(row=>row.candidate_id),
    rendered_prompt_byte_count:batch=>runner.candidateSourceAuditRenderedPromptByteCount({analysis_snapshot:snapshot,profile:request.source_audit_profile,batch})});
  assert.equal(batches.length,1);const batch=batches[0];
  for(const [name,value]of Object.entries(batch))assert.deepEqual(request[name],value);
  const checked=audit.validateCandidateSourceAuditOutput({batch,output:response.output});assert.deepEqual(checked,read('checked.json'));
  const comparison=require(path.join(frozen.runtime,'lib/storylines/extraction-audit-field-origin-comparison'))
    .compareExtractionAuditFieldOrigins({batch,output:response.output});
  saveExclusive(path.join(directory,'field-origin-comparison.json'),comparison);
  const rows=checked.findings.map(f=>({candidate_id:f.candidate_id,
    concept_id:snapshot.candidates.find(c=>c.candidate_id===f.candidate_id)?.concept_id,
    evidence_state:f.evidence_state,concept_fit:f.concept_fit?.state,
    validation_errors:f.validation_errors,concept_fit_validation_errors:f.concept_fit_validation_errors,
    support_origins:[...new Set(f.field_support.map(row=>row.origin))]}));
  const references=snapshot.candidates.filter(c=>c.concept_id==='process.consideration_calculation')
    .map(c=>({candidate_id:c.candidate_id,related_event_references:c.value.related_event_references}));
  const bidders=snapshot.candidates.filter(c=>c.concept_id==='bid.proposal')
    .map(c=>({candidate_id:c.candidate_id,bidder:c.value.bidder,extraction_field_evidence:c.field_evidence.bidder,
      audit_support:checked.findings.find(f=>f.candidate_id===c.candidate_id)?.field_support.filter(s=>s.json_pointer==='/bidder')}));
  const result={schema:'independent-prompt14-audit-review-input/1',
    input_hashes:Object.fromEntries(['request.json','response.json','checked.json','snapshot.json','prepared.json'].map(n=>[n,hash(n)])),
    findings:rows,calculation_references:references,bidder_support:bidders,comparison,
    source_review_required:true,selected_records:0,acceptance:false,publication:false};
  saveExclusive(path.join(directory,'review-input.json'),result);return result;
}
module.exports={record};
if(require.main===module)console.log(JSON.stringify(record(process.argv[2])));
