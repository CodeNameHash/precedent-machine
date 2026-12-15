'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {createHash}=require('node:crypto');
const {createReviewedDocumentHistory,applyReviewedDocumentHistory}=require('../../lib/server/combined-reading-classifications');
const {createCombinedLawyerReadingDraft}=require('../../lib/server/combined-lawyer-reading-draft');
const {saveExclusive}=require('./run-metsera-output-pilot.cjs');
async function prepare({basis_file,selection_file,source_directory,destination}){
  const root=fs.realpathSync(path.resolve(__dirname,'../../.extract-runs'))+path.sep;
  for(const file of [basis_file,selection_file,source_directory])assert(fs.realpathSync(file).startsWith(root));
  assert(path.resolve(destination).startsWith(root));assert(!fs.existsSync(destination));
  assert((fs.realpathSync(path.dirname(path.resolve(destination)))+path.sep).startsWith(root));
  const files=[basis_file,selection_file,path.join(source_directory,'local-source-bundle.json')],bytes=files.map(f=>fs.readFileSync(f));
  const original=JSON.parse(bytes[0]),selection=JSON.parse(bytes[1]);
  assert.equal(selection.human_review,'NOT_REVIEWED');assert.equal(selection.fact_acceptance,false);
  const checked=await require('./load-reviewed-correction-context.cjs').loadReviewedCorrectionContext(original),basis=checked.basis;
  const identity=basis.fact_account.records.find(r=>r.record_ref.record_id===selection.title_record_id);assert(identity);
  const history={title_record_ref:identity.record_ref,title_claim_id:selection.title_claim_id,
    claim_reviews:selection.claims.map(item=>{
      const claims=basis.event_account.events.flatMap(e=>e.claims).filter(c=>c.claim_id===item.claim_id);assert.equal(claims.length,1);
      const refs=structuredClone(claims[0].references);
      if(!refs.some(r=>r.record_ref.record_id===identity.record_ref.record_id))refs.push({record_ref:identity.record_ref,evidence_span_ids:identity.selected_evidence_span_ids});
      return {claim_id:item.claim_id,references:refs,state:'SUPPORTED_PROPOSED',rationale:item.rationale};
    })};
  const bundle=require('../../lib/storylines/local-source-bundle').loadLocalSourceBundle({directory:source_directory});
  const {review}=createReviewedDocumentHistory({basis,histories:[history],source_units:bundle.bundle.source_units,canonical_bytes:bundle.readCanonicalBytes()});
  const result=applyReviewedDocumentHistory({basis,reading:createCombinedLawyerReadingDraft(basis),review});
  assert.deepEqual(result.basis.fact_account,original.fact_account);assert.deepEqual(result.basis.event_account,original.event_account);
  checked.verify();files.forEach((f,i)=>assert(fs.readFileSync(f).equals(bytes[i])));
  const saved={...result.basis};delete saved.draft_correction_input;
  fs.mkdirSync(destination,{mode:0o700});
  for(const [name,value]of Object.entries({basis:saved,reading:result.reading,review,receipt:{...result.receipt,provider_calls:0,publication:false,
    input_hashes:Object.fromEntries(files.map((f,i)=>[f,createHash('sha256').update(bytes[i]).digest('hex')])),correction_input_hashes:checked.input_hashes}}))
    saveExclusive(path.join(destination,name+'.json'),value);
  return result;
}
module.exports={prepare};
if(require.main===module)prepare(JSON.parse(fs.readFileSync(process.argv[2]))).then(r=>console.log(JSON.stringify({revision:r.reading.revision,application_id:r.receipt.application_id})))
  .catch(error=>{console.error(error.stack);process.exitCode=1;});
