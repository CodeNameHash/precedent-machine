'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const {localPath}=require('./run-separated-deal-reading.cjs');
const {saveExclusive}=require('./run-metsera-output-pilot.cjs');
const {contentId}=require('../../lib/storylines/phase0-analysis');
function prepare(configFile){
  const hashes={},sha=x=>crypto.createHash('sha256').update(x).digest('hex');
  const read=file=>{file=localPath(file);const bytes=fs.readFileSync(file);hashes[file]=sha(bytes);return JSON.parse(bytes);};
  const config=read(configFile),snapshot=read(config.snapshot_file),directory=localPath(config.execution_directory);
  const request=read(path.join(directory,'request.json')),response=read(path.join(directory,'response.json'));
  const prior=read(path.join(directory,'review.json'));
  const correction=require('../../lib/server/proposed-revision-correction').prepareProposedRevisionCorrection({snapshot,request,output:response.output});
  assert.deepEqual(correction.review,prior);
  assert.equal(config.reviews.length,correction.operations.length);
  const source_review={version:'ordered-source-repair-review/1',state:'SOURCE_REVIEWED_NOT_ACCEPTED',
    correction_id:correction.correction_id,request_digest:correction.request_digest,response_digest:correction.response_digest,
    reviewed_operations:correction.operations.map(o=>{
      const rows=config.reviews.filter(r=>r.candidate_id===o.candidate_id);assert.equal(rows.length,1);
      assert(typeof rows[0].explanation==='string'&&rows[0].explanation.trim());
      return {candidate_id:o.candidate_id,field:o.field,status:'SOURCE_SUPPORTED',
        evidence_span_ids:o.evidence.map(e=>e.evidence_span_id),explanation:rows[0].explanation};
    }),reviewer_kind:'INDEPENDENT_AGENT_SOURCE_REVIEW',human_acceptance:false,publication:false};
  const source_review_id=contentId('draft-correction-source-review',source_review);
  const selection=require('../../lib/server/draft-correction-selection').prepareDraftCorrectionSelection({snapshot,correction,source_review,expected_review_id:source_review_id});
  for(const [file,hash]of Object.entries(hashes))assert.equal(sha(fs.readFileSync(file)),hash);
  const destination=localPath(config.output_directory,{newDirectory:true});assert(!fs.existsSync(destination));
  fs.mkdirSync(destination,{mode:0o700});
  for(const [name,value]of Object.entries({correction,'source-review':source_review,selection,'input-hashes':hashes}))saveExclusive(path.join(destination,name+'.json'),value);
  return {selection_id:selection.selection_id,source_review_id,records:selection.records.length,provider_calls:0};
}
module.exports={prepare};
if(require.main===module)try{console.log(JSON.stringify(prepare(process.argv[2])));}catch(error){console.error(error.stack);process.exitCode=1;}
