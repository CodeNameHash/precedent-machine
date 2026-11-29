'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {createHash}=require('node:crypto');
const {contentId}=require('../../lib/storylines/phase0-analysis');
const {rebaseReviewedCalculationAssociations,applyReviewedCalculationAssociations}=require('../../lib/server/combined-calculation-associations');
const {createCombinedEventDetailPreparation}=require('../../lib/server/combined-event-detail');
const {createCombinedSearchIndex}=require('../../lib/server/combined-search');
const root=path.resolve(__dirname,'../..');
const current='.extract-runs/metsera-board-clarity-final-20261018';
const original='.extract-runs/combined-product-metsera-20260913/lawyer-reading-previews/5da709e4e4675dd48b80faea828eeb3836526c16cd25a71463a52d53dd101b29';
const destination='.extract-runs/metsera-board-premiums-20261018';
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const read=file=>JSON.parse(fs.readFileSync(path.join(root,file)));
const omit=(value,keys)=>Object.fromEntries(Object.entries(value).filter(([key])=>!keys.includes(key)));
function prepare(){
  const files=[original+'.basis.json',current+'/basis.json',current+'/reading.json',
    '.extract-runs/metsera-calculation-associations-20261018/review.json'];
  const hashes=files.map(file=>({file,sha256:sha(fs.readFileSync(path.join(root,file)))}));
  const [parent_basis,basis,reading,review]=files.map(read);
  const sourceDirectory='.extract-runs/combined-product-metsera-20260913';
  const canonical_bytes=require('../../lib/storylines/local-source-bundle').loadLocalSourceBundle({directory:path.join(root,sourceDirectory)}).readCanonicalBytes();
  const source_units=read('.extract-runs/extraction-full-background-20260913/inputs.json').source_units;
  const rebased=rebaseReviewedCalculationAssociations({parent_basis,basis,review,
    parent_revision:'5da709e4e4675dd48b80faea828eeb3836526c16cd25a71463a52d53dd101b29',
    reading_revision:'559898e11d1edd93dd4f004841e0ac1d8744e700d649e76e6f0effaf1024e1b0',source_units,canonical_bytes});
  const applied=applyReviewedCalculationAssociations({basis,reading,review:rebased.review});
  assert.deepEqual(applied.reading.draft,reading.draft);
  assert.deepEqual(omit(applied.reading.viewSelections,['draft_revision']),omit(reading.viewSelections,['draft_revision']));
  for(const key of Object.keys(basis).filter(key=>key!=='layout'))assert.deepEqual(applied.basis[key],basis[key]);
  const before=createCombinedEventDetailPreparation(basis),after=createCombinedEventDetailPreparation(applied.basis);
  const target=review.links[0].proposal_event_id,changes=[];
  assert.equal(review.links.length,2);assert(review.links.every(link=>link.proposal_event_id===target));
  for(const event of reading.draft.events){
    const prior=before.getEventDetail(event.id),next=after.getEventDetail(event.id);
    assert.deepEqual(omit(next.binding,['reading_revision','layout_id']),omit(prior.binding,['reading_revision','layout_id']));
    const oldDetail=omit(prior,['binding','detail_id']),newDetail=omit(next,['binding','detail_id']);
    if(event.id!==target)assert.deepEqual(newDetail,oldDetail);
    else{
      assert.deepEqual(omit(newDetail,['proposal','evidence_bank']),omit(oldDetail,['proposal','evidence_bank']));
      assert.deepEqual(omit(next.proposal,['calculations']),omit(prior.proposal,['calculations']));
      assert.deepEqual(next.proposal.calculations.filter(row=>!row.display_association),prior.proposal.calculations);
      const added=next.proposal.calculations.filter(row=>row.display_association);
      assert.deepEqual(added.map(row=>row.result.amount),['53','205']);
      for(const row of added){assert.equal(row.result.origin,'SOURCE_REPORTED');assert.equal(row.formula,null);
        assert.equal(row.basis_status,'COMPARISON_AMOUNT_NOT_STATED');assert.equal(row.new_calculation_performed,false);}
      changes.push({event_id:event.id,calculations:added});
    }
  }
  const snapshot=read('.extract-runs/combined-summer-diligence-repair-20260914/grouping/combined-event-grouping-request:d0133de2fb6a5d270e62363dc03f7b32d473ce8835bfa58fc7fc31f645b49a05/selection-snapshot.json');
  const index=createCombinedSearchIndex({...basis,background_source:{snapshot,canonical_bytes}});
  assert.deepEqual(createCombinedSearchIndex({...applied.basis,background_source:{snapshot,canonical_bytes}}),index);
  const priorPreview=read(current+'/previews/'+reading.revision+'.json');
  const previewBody={...omit(priorPreview,['preview_id']),...Object.fromEntries(
    ['source_account_id','fact_account_id','event_account_id','source_index_id','layout_id','revision','draft','viewSelections']
      .map(key=>[key,applied.reading[key]]))};
  const preview={...previewBody,preview_id:contentId('combined-lawyer-reading-preview',previewBody)};
  const registration=require('../../lib/server/registered-combined-reading-binding').createRegisteredCombinedReadingRegistration({
    ...omit(read(current+'/registration.json'),['registration_id']),registration_key:'metsera-board-premiums-20261018',
    reading_revision:applied.reading.revision,layout_id:applied.reading.layout_id,preview_id:preview.preview_id});
  const verification={parent_revision:reading.revision,reading_revision:applied.reading.revision,parent_files:hashes,
    event_count:reading.draft.events.length,source_count:preview.sourceUnits.length,changes,
    all_cards_unchanged:true,all_previous_detail_preserved:true,search_index_id:index.index_id,
    search_content_unchanged:true,source_limitations_unchanged:true,comments_changed:false,
    provider_calls:0,human_review:'NOT_REVIEWED',fact_acceptance:false,selected:false};
  for(const item of hashes)assert.equal(sha(fs.readFileSync(path.join(root,item.file))),item.sha256);
  return {...applied,review:rebased.review,rebase_receipt:rebased.receipt,preview,registration,verification,
    runtime_package:{registration,artifacts:{[registration.registration_id]:{
      sourceDirectory,previewDirectory:destination+'/previews',dealName:'Metsera / Pfizer',searchAvailable:false}}}};
}
function save(){
  const prepared=prepare();
  const write=(name,value)=>{const file=path.join(root,destination,name),bytes=JSON.stringify(value)+'\n';
    fs.mkdirSync(path.dirname(file),{recursive:true});
    try{fs.writeFileSync(file,bytes,{flag:'wx',mode:0o600});}
    catch(error){if(error.code!=='EEXIST'||fs.readFileSync(file,'utf8')!==bytes)throw error;}};
  for(const [name,key]of Object.entries({'basis.json':'basis','reading.json':'reading','review.json':'review',
    'application-receipt.json':'receipt','rebase-receipt.json':'rebase_receipt','registration.json':'registration',
    'runtime-package.json':'runtime_package','verification.json':'verification'}))write(name,prepared[key]);
  write('previews/'+prepared.reading.revision+'.json',prepared.preview);
  write('previews/'+prepared.reading.revision+'.basis.json',prepared.basis);
  return prepared;
}
module.exports={prepare,save};
if(require.main===module){const value=process.argv.includes('--save')?save():prepare();
  console.log(JSON.stringify({revision:value.reading.revision,verification:value.verification}));}
