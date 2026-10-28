'use strict';

const {createHash}=require('node:crypto');
const {isDeepStrictEqual}=require('node:util');
const {contentId}=require('../storylines/phase0-analysis');
const {createCombinedLawyerReadingDraft}=require('./combined-lawyer-reading-draft');
const hash=value=>createHash('sha256').update(typeof value==='string'||Buffer.isBuffer(value)?value:JSON.stringify(value)).digest('hex');

function verifyReferenceCorrectionHistory({basis,parentBytes,trustedParent,revision}){
  if(basis.reference_correction_application&&basis.detail_text_correction){
    const reading=createCombinedLawyerReadingDraft(basis);
    if(reading.revision!==revision)throw Error('REGISTERED_REFERENCE_CORRECTION_HISTORY_INVALID');
    const parent=require('./combined-reading-detail-correction').restoreReadingDetailCorrectionParent({
      basis,reading,reference_history:{parentBytes,trustedParent}});
    return verifyReferenceCorrectionHistory({basis:parent.basis,parentBytes,trustedParent,revision:parent.reading.revision});
  }
  const receipt=basis.reference_correction_application;
  if(!receipt&&!trustedParent)return;
  const invalid=()=>{throw Error('REGISTERED_REFERENCE_CORRECTION_HISTORY_INVALID');};
  if(!receipt||!trustedParent||receipt.schema!=='combined-prior-bid-reading-rebind/1'
    ||receipt.parent_basis_file!==trustedParent.file||receipt.parent_basis_sha256!==trustedParent.sha256
    ||receipt.parent_revision!==trustedParent.revision||hash(parentBytes)!==trustedParent.sha256
    ||receipt.successor_revision!==revision||receipt.receipt_id!==trustedParent.receipt_id
    ||receipt.human_review!=='NOT_REVIEWED'||receipt.fact_acceptance!==false||receipt.provider_calls!==0)invalid();
  const {receipt_id,...body}=receipt;
  const {reference_correction_application,...successor}=basis;
  if(contentId('combined-prior-bid-reading-rebind',body)!==receipt_id
    ||hash(successor)!==receipt.successor_basis_sha256)invalid();
  const parent=JSON.parse(parentBytes.toString());
  if(createCombinedLawyerReadingDraft(parent).revision!==trustedParent.revision
    ||createCombinedLawyerReadingDraft(successor).revision!==revision
    ||!isDeepStrictEqual(parent.original_generations,successor.original_generations)
    ||receipt.parent_history_state!=='RETAINED_UNCHANGED_NOT_RELABELED_AS_NEW_GENERATION'
    ||receipt.changed_claim_text!==0||receipt.changed_event_ownership!==0||receipt.removed_selected_evidence!==0)invalid();
}
function referenceCorrectionDetailWitness(input){
  const {canonical_bytes,...savedBasis}=input.basis;
  verifyReferenceCorrectionHistory({...input,basis:savedBasis});
  const {basis,parentBytes}=input,parent=JSON.parse(parentBytes.toString());
  const invalid=()=>{throw Error('REFERENCE_CORRECTION_DETAIL_REPLAY_INVALID');};
  const application=parent.account_summary_applications?.at(-1),record=parent.account_summary_records?.at(-1);
  if(!application||!record)invalid();
  require('./combined-reading-account-summary').validateAppliedCombinedReadingAccountSummary({basis:parent,application,...record});
  const pairs=basis.reference_correction_application.identifier_rebindings;
  if(!Array.isArray(pairs)||new Set(pairs.map(x=>x.previous)).size!==pairs.length
    ||new Set(pairs.map(x=>x.current)).size!==pairs.length)invalid();
  const ids=new Map(pairs.map(x=>[x.previous,x.current]));
  const map=value=>typeof value==='string'?(ids.get(value)||value):Array.isArray(value)?value.map(map)
    :value&&typeof value==='object'?Object.fromEntries(Object.entries(value).map(([k,v])=>[k,map(v)])):value;
  const result=new Map();
  for(const event of record.request.events){
    const original=parent.event_account.events.find(x=>x.event_id===event.event_id);
    const current=basis.event_account.events.find(x=>x.event_id===event.event_id);
    if(!original||!current||result.has(event.event_id))invalid();
    const details=[];
    for(const id of event.original_detail_claim_ids){
      const claim=original.claims.find(x=>x.claim_id===id),mappedId=ids.get(id);
      const mapped=current.claims.find(x=>x.claim_id===mappedId);
      const placement=parent.layout.events.find(x=>x.event_id===event.event_id)?.claims.find(x=>x.claim_id===id);
      const nextPlacement=basis.layout.events.find(x=>x.event_id===event.event_id)?.claims.find(x=>x.claim_id===mappedId);
      if(!claim||!mappedId||!mapped||!placement||!isDeepStrictEqual(map(claim),mapped)
        ||!isDeepStrictEqual(map(placement),nextPlacement))invalid();
      for(const reference of mapped.references){
        const fact=basis.fact_account.records.find(x=>isDeepStrictEqual(x.record_ref,reference.record_ref));
        if(!fact||!reference.evidence_span_ids.every(id=>fact.selected_evidence_span_ids.includes(id)))invalid();
      }
      details.push(mappedId);
    }
    result.set(event.event_id,details);
  }
  if(result.size!==basis.event_account.events.length)invalid();
  return result;
}
module.exports={verifyReferenceCorrectionHistory,referenceCorrectionDetailWitness};
