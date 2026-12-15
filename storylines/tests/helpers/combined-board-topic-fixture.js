'use strict';
const {createHash}=require('node:crypto');
const {contentId}=require('../../lib/storylines/phase0-analysis');
const {fixture,seal,clone,id}=require('./combined-event-detail-fixture');
const sha=value=>createHash('sha256').update(value).digest('hex');
function topicFixture(){
  const basis=fixture({documents:true}),rows=basis.fact_account.records;
  for(const index of [0,1]){
    rows[index].record_ref.concept_id='meeting.occurrence';
    rows[index].record={...rows[index].record_ref,value:{meeting_label:'Board meeting',meeting_date:index?'2025-09-10':'2025-09-08'}};
  }
  function updateRefs(value){
    if(!value||typeof value!=='object')return;
    if(value.record_ref){const row=rows.find(row=>row.record_ref.record_id===value.record_ref.record_id);if(row)value.record_ref=clone(row.record_ref);}
    for(const child of Object.values(value))if(typeof child==='object')updateRefs(child);
  }
  updateRefs(basis.event_account);
  basis.source_account.dated_occurrences.forEach((event,index)=>event.records=[clone(rows[index].record)]);
  basis.fact_account.source_account_id=contentId('ordinary-chronological-account',basis.source_account);
  const texts=basis.fact_account.evidence_catalog.map(row=>row.quotation.padEnd(20,' ')),canonical_bytes=Buffer.from(texts.join(''));
  const source_units=texts.map((text,index)=>({index,source_unit_id:id('source-unit',index+1),document_id:id('document',1),
    start_byte:index*20,end_byte:(index+1)*20,text,text_sha256:sha(text)}));
  basis.fact_account.source_binding={document_id:id('document',1),canonical_sha256:sha(canonical_bytes),
    background_range:{source_unit_ids:source_units.map(row=>row.source_unit_id),start_byte:0,end_byte:canonical_bytes.length,text_sha256:sha(canonical_bytes)}};
  basis.fact_account.evidence_catalog.forEach(row=>row.end_byte=row.start_byte+Buffer.byteLength(row.quotation));
  basis.fact_account=seal('combined-fact-account',basis.fact_account,'account_id');
  const changed=new Map();
  for(const event of basis.event_account.events){
    for(const claim of event.claims){const old=claim.claim_id;claim.fact_account_id=basis.fact_account.account_id;
      claim.claim_id=contentId('combined-event-claim',{fact_account_id:claim.fact_account_id,membership_id:claim.membership_id,text:claim.text,references:claim.references});changed.set(old,claim.claim_id);}
    event.presentation.displayable_claim_ids=event.presentation.displayable_claim_ids.map(id=>changed.get(id));
  }
  basis.event_account.fact_account_id=basis.fact_account.account_id;basis.event_account=seal('combined-event-account',basis.event_account,'event_account_id');
  basis.source_index.fact_account_id=basis.fact_account.account_id;basis.source_index=seal('combined-lawyer-reading-source-index',basis.source_index,'source_index_id');
  Object.assign(basis.layout,{fact_account_id:basis.fact_account.account_id,event_account_id:basis.event_account.event_account_id,source_index_id:basis.source_index.source_index_id});
  basis.layout.events.forEach((event,index)=>{
    event.title_claim_id=changed.get(event.title_claim_id);event.claims.forEach(row=>row.claim_id=changed.get(row.claim_id));
    event.relationships.forEach(row=>row.claim_id=changed.get(row.claim_id));
    if(index<2){event.kind='BOARD';event.identity_record_ids=[];
      event.claims.forEach((row,index)=>Object.assign(row,{card_role:index?'NONE':'BOARD_POINT',term_label:null}));}
  });
  basis.layout=seal('combined-lawyer-reading-layout',basis.layout,'layout_id');
  return {basis,source_units,canonical_bytes};
}
module.exports={topicFixture};
