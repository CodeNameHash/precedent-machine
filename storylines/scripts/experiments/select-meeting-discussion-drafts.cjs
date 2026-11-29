'use strict';
const fs=require('node:fs'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const {contentId}=require('../../lib/storylines/phase0-analysis');
const {prepareDraftCorrectionSelection,verifyDraftCorrectionSelection}=require('../../lib/server/draft-correction-selection');
function prepare(file,destination){
  assert(!fs.existsSync(destination));const bytes=fs.readFileSync(file),input=JSON.parse(bytes);
  const selections=input.drafts.map(({deal,source_file,...correction})=>{
    const source=fs.readFileSync(source_file);assert.equal(crypto.createHash('sha256').update(source).digest('hex'),input.input_hashes[source_file]);
    const snapshot=JSON.parse(source).snapshots[correction.base_analysis_snapshot_id];assert(snapshot);
    const review={version:'ordered-source-repair-review/1',state:'SOURCE_REVIEWED_NOT_ACCEPTED',correction_id:correction.correction_id,request_digest:null,response_digest:null,
      reviewed_operations:[{candidate_id:correction.candidate_id,field:'meeting_discussion',status:'SOURCE_SUPPORTED',evidence_span_ids:correction.evidence.map(e=>e.evidence_span_id),explanation:deal==='tiffany'?'Independent source review confirms the full quotation: Board consultation with counsel in the first discussion, management and counsel in the second. The actor list must not imply that management participated in every topic. No separate decision or sole-adviser advice is asserted.':'Independent source review confirms the exact whole sentences and meeting owner. Likely, conditional and post-announcement wording remain. Any repeated other-parties conclusion must not become a duplicate reading bullet.'}],reviewer_kind:'INDEPENDENT_AGENT_SOURCE_REVIEW',human_acceptance:false,publication:false};
    const id=contentId('draft-correction-source-review',review);
    const selection=prepareDraftCorrectionSelection({snapshot,correction,source_review:review,expected_review_id:id});
    verifyDraftCorrectionSelection({snapshot,selection,expected_review_id:id});
    return {deal,source_file,selection};
  });
  const output={schema:'meeting-discussion-draft-selections/1',input_file:file,input_sha256:crypto.createHash('sha256').update(bytes).digest('hex'),input_hashes:input.input_hashes,selections,application:false,human_acceptance:false,provider_calls:0};
  for(const [source,hash]of Object.entries(input.input_hashes))assert.equal(crypto.createHash('sha256').update(fs.readFileSync(source)).digest('hex'),hash);
  fs.writeFileSync(destination,JSON.stringify(output,null,2)+'\n',{flag:'wx',mode:0o600});assert.deepEqual(JSON.parse(fs.readFileSync(destination)),output);
  return {file:destination,selections:selections.length,sha256:crypto.createHash('sha256').update(fs.readFileSync(destination)).digest('hex')};
}
module.exports={prepare};
if(require.main===module)console.log(JSON.stringify(prepare(process.argv[2],process.argv[3])));
