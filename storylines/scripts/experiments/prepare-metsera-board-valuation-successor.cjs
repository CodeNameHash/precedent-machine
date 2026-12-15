'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {createHash}=require('node:crypto');
const {contentId}=require('../../lib/storylines/phase0-analysis');
const {createReviewedValuationAssociations}=require('../../lib/server/combined-valuation-association-proof');
const {applyReviewedCalculationAssociations}=require('../../lib/server/combined-calculation-associations');
const {createCombinedEventDetailPreparation}=require('../../lib/server/combined-event-detail');
const root=path.resolve(__dirname,'../..'),destination='.extract-runs/metsera-board-valuations-20261018';
const parent='.extract-runs/metsera-board-premiums-20261018';
const read=file=>JSON.parse(fs.readFileSync(path.join(root,file)));
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const omit=(value,keys)=>Object.fromEntries(Object.entries(value).filter(([key])=>!keys.includes(key)));
function prepare(){
  const packetPath='.extract-runs/metsera-sep21-valuation-evidence-20261018.json',packet=read(packetPath);
  assert.equal(packet.basis_path,parent+'/basis.json');assert.equal(packet.reading_revision,'54e55a3cf8f3c1e9cfd42dbb9e1fc07e3104ac89957399783f5539aa52aea653');
  const basisBytes=fs.readFileSync(path.join(root,packet.basis_path));assert.equal(sha(basisBytes),packet.basis_sha256);
  const basis=JSON.parse(basisBytes),reading=read(parent+'/reading.json');assert.equal(reading.revision,packet.reading_revision);
  const files=[packetPath,packet.basis_path,parent+'/reading.json'];
  const hashes=files.map(file=>({file,sha256:sha(fs.readFileSync(path.join(root,file)))}));
  const source_units=read(packet.source_inputs_path).source_units;
  const canonical_bytes=require('../../lib/storylines/local-source-bundle').loadLocalSourceBundle({directory:path.join(root,packet.canonical_bundle_directory)}).readCanonicalBytes();
  assert.equal(packet.links.length,4);
  const review=createReviewedValuationAssociations({basis,links:packet.links,source_units,canonical_bytes});
  const applied=applyReviewedCalculationAssociations({basis,reading,review});
  assert.deepEqual(applied.reading.draft,reading.draft);
  assert.deepEqual(omit(applied.reading.viewSelections,['draft_revision']),omit(reading.viewSelections,['draft_revision']));
  for(const key of Object.keys(basis).filter(key=>!['layout','calculation_association_reviews','calculation_association_applications'].includes(key)))assert.deepEqual(applied.basis[key],basis[key]);
  assert.deepEqual(applied.basis.calculation_association_reviews.slice(0,-1),basis.calculation_association_reviews);
  const before=createCombinedEventDetailPreparation(basis),after=createCombinedEventDetailPreparation(applied.basis);
  const targets=new Set(packet.links.map(link=>link.target_event_id)),changes=[];
  for(const event of reading.draft.events){
    const prior=before.getEventDetail(event.id),next=after.getEventDetail(event.id);
    assert.deepEqual(omit(next.binding,['reading_revision','layout_id']),omit(prior.binding,['reading_revision','layout_id']));
    if(!targets.has(event.id))assert.deepEqual(omit(next,['binding','detail_id']),omit(prior,['binding','detail_id']));
    else{
      assert.deepEqual(omit(next,['binding','detail_id','proposal','evidence_bank']),omit(prior,['binding','detail_id','proposal','evidence_bank']));
      assert.deepEqual(omit(next.proposal,['calculations']),omit(prior.proposal,['calculations']));
      const added=next.proposal.calculations.filter(row=>row.display_association?.review_id===review.review_id);
      assert.equal(added.length,2);
      assert.deepEqual(next.proposal.calculations.filter(row=>row.display_association?.review_id!==review.review_id),prior.proposal.calculations);
      for(const row of added){
        assert.equal(row.result.origin,'SOURCE_REPORTED');assert.equal(row.result.basis,'PER_SHARE');
        assert.equal(row.formula,null);assert.equal(row.new_calculation_performed,false);
        assert.equal(row.display_association.purpose,'REPORTED_VALUATION_PROPOSAL_DISPLAY_ONLY');
        assert(row.display_association.identity_proof);assert.match(row.value.subject,/net present value.*Forecasts/);
        for(const proof of [row.display_association.proof,row.display_association.identity_proof])for(const ref of proof.references)
          for(const id of ref.evidence_span_ids)assert(next.evidence_bank.some(span=>span.evidence_span_id===id));
      }
      changes.push({event_id:event.id,calculations:added});
    }
  }
  const priorPreview=read(parent+'/previews/'+reading.revision+'.json');
  const previewBody={...omit(priorPreview,['preview_id']),...Object.fromEntries(
    ['source_account_id','fact_account_id','event_account_id','source_index_id','layout_id','revision','draft','viewSelections'].map(key=>[key,applied.reading[key]]))};
  const preview={...previewBody,preview_id:contentId('combined-lawyer-reading-preview',previewBody)};
  const registration=require('../../lib/server/registered-combined-reading-binding').createRegisteredCombinedReadingRegistration({
    ...omit(read(parent+'/registration.json'),['registration_id']),registration_key:'metsera-board-valuations-20261018',
    reading_revision:applied.reading.revision,layout_id:applied.reading.layout_id,preview_id:preview.preview_id});
  const verification={parent_revision:reading.revision,reading_revision:applied.reading.revision,parent_files:hashes,
    event_count:reading.draft.events.length,source_count:preview.sourceUnits.length,changes,all_cards_unchanged:true,
    all_previous_detail_preserved:true,source_limitations_unchanged:true,comments_changed:false,provider_calls:0,
    human_review:'NOT_REVIEWED',fact_acceptance:false,selected:false};
  for(const item of hashes)assert.equal(sha(fs.readFileSync(path.join(root,item.file))),item.sha256);
  return {...applied,review,preview,registration,verification,runtime_package:{registration,artifacts:{[registration.registration_id]:{
    sourceDirectory:packet.canonical_bundle_directory,previewDirectory:destination+'/previews',dealName:'Metsera / Pfizer',searchAvailable:false}}}};
}
function save(){
  const result=prepare();
  const write=(name,value)=>{const file=path.join(root,destination,name),bytes=JSON.stringify(value)+'\n';fs.mkdirSync(path.dirname(file),{recursive:true});
    try{fs.writeFileSync(file,bytes,{flag:'wx',mode:0o600});}catch(error){if(error.code!=='EEXIST'||fs.readFileSync(file,'utf8')!==bytes)throw error;}};
  for(const [name,key]of Object.entries({'basis.json':'basis','reading.json':'reading','review.json':'review','application-receipt.json':'receipt',
    'registration.json':'registration','runtime-package.json':'runtime_package','verification.json':'verification'}))write(name,result[key]);
  write('previews/'+result.reading.revision+'.json',result.preview);write('previews/'+result.reading.revision+'.basis.json',result.basis);return result;
}
module.exports={prepare,save};
if(require.main===module){const result=process.argv.includes('--save')?save():prepare();console.log(JSON.stringify({revision:result.reading.revision,
  event_count:result.verification.event_count,source_count:result.verification.source_count,changed_events:result.verification.changes.map(row=>row.event_id)}));}
