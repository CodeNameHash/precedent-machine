'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {createHash}=require('node:crypto');
const {createCombinedAdviserIdentityLinks}=require('../../lib/server/combined-adviser-identity');
const {loadLocalSourceBundle}=require('../../lib/storylines/local-source-bundle');
const {saveExclusive}=require('./run-metsera-output-pilot.cjs');
function prepare({basis_file,source_directory,review_file,destination}){
  const root=path.resolve(__dirname,'../../.extract-runs')+path.sep;
  for(const file of [basis_file,source_directory,review_file,destination])assert(path.resolve(file).startsWith(root));
  assert(!fs.existsSync(destination));
  const files=[basis_file,review_file,path.join(source_directory,'local-source-bundle.json')];
  const bytes=files.map(file=>fs.readFileSync(file)),basis=JSON.parse(bytes[0]),review=JSON.parse(bytes[1]);
  assert.equal(review.fact_account_id,basis.fact_account.account_id);
  assert.equal(review.fact_acceptance,false);assert.equal(review.human_review,'NOT_REVIEWED');
  const selected=id=>{const row=basis.fact_account.records.find(row=>row.record_ref.record_id===id);assert(row);return row;};
  const links=review.links.map(item=>{
    const adviser=selected(item.adviser_record_id),attendance=selected(item.attendance_record_id);
    const rows=[adviser,attendance,...item.alias_record_ids.map(selected)];
    assert.equal(item.proofs.length,rows.length);
    const references=rows.map((row,index)=>{
      const proof=item.proofs[index];assert.equal(proof.record_id,row.record_ref.record_id);
      assert(row.selected_evidence_span_ids.includes(proof.evidence_span_id));
      const evidence=basis.fact_account.evidence_catalog.find(span=>span.evidence_span_id===proof.evidence_span_id);
      assert(evidence);assert.equal(evidence.quotation,proof.quotation);
      return {record_ref:row.record_ref,evidence_span_ids:[proof.evidence_span_id]};
    });
    return {adviser_record_ref:adviser.record_ref,attendance_record_ref:attendance.record_ref,
      alias_record_refs:rows.slice(2).map(row=>row.record_ref),references,
      source_assessment:{state:'SUPPORTED_PROPOSED',method:'AGENT_SOURCE_COMPARISON',rationale:item.rationale,
        human_review:'NOT_REVIEWED',provider_call:null}};
  });
  const bundle=loadLocalSourceBundle({directory:source_directory});
  const result=createCombinedAdviserIdentityLinks({basis,links,source_units:bundle.bundle.source_units,canonical_bytes:bundle.readCanonicalBytes()});
  files.forEach((file,index)=>assert(fs.readFileSync(file).equals(bytes[index])));
  fs.mkdirSync(destination,{mode:0o700});saveExclusive(path.join(destination,'identity-links.json'),result);
  saveExclusive(path.join(destination,'receipt.json'),{provider_calls:0,publication:false,fact_acceptance:false,
    identity_links_id:result.identity_links_id,link_count:links.length,
    input_hashes:Object.fromEntries(files.map((file,index)=>[file,createHash('sha256').update(bytes[index]).digest('hex')]))});
  return result;
}
module.exports={prepare};
if(require.main===module){try{const r=prepare(JSON.parse(fs.readFileSync(process.argv[2])));console.log(JSON.stringify({identity_links_id:r.identity_links_id,links:r.links.length}));}
catch(error){console.error(error.stack);process.exitCode=1;}}
