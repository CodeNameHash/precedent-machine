'use strict';
const assert=require('node:assert/strict');
const {contentId}=require('../storylines/phase0-analysis');
function ownedProposalHistory({preview,details,selection,history=null}){
 assert.equal(selection.schema,'owned-proposal-history-selection/1');assert.equal(selection.reading_revision,preview.revision);
 assert(Array.isArray(selection.entries)&&new Set(selection.entries.map(e=>e.event_id)).size===selection.entries.length);
 if(history)assert.equal(history.reading_revision,preview.revision);
 const entries=[...(history?.entries||[])];
 for(const selected of selection.entries){
  assert(!entries.some(e=>e.event_id===selected.event_id));
  const event=preview.draft.events.find(e=>e.id===selected.event_id),detail=details.find(d=>d.event.event_id===selected.event_id);
  assert(event&&event.card.kind!=='proposal'&&detail);assert.equal(detail.binding.reading_revision,preview.revision);
  const {detail_id,...body}=detail;assert.equal(detail_id,selected.detail_id);assert.equal(detail_id,contentId('combined-event-detail',body));
  const rows=(detail.fallback?.owned_records||[]).filter(r=>r.concept_id==='bid.proposal');
  assert.equal(rows.length,1,'OWNED_PROPOSAL_AMBIGUOUS');const row=rows[0],v=row.value;
  assert.equal(row.status,'STATED');assert.equal((row.held_fields||[]).length,0);
  assert(typeof v.bidder==='string'&&v.bidder.trim()&&typeof v.consideration==='string'&&v.consideration.trim());
  assert(row.references?.length&&row.references.every(r=>r.owner_event_id===event.id&&r.record_ref.record_id===selected.record_id
    &&r.record_ref.concept_id==='bid.proposal'&&r.evidence_span_ids?.length&&r.evidence_span_ids.every(id=>detail.evidence_bank.some(e=>e.evidence_span_id===id))));
  const term=(label,text)=>({label,prefix:null,emphasis:null,text,record_ids:[selected.record_id],source_units:[...new Set(row.references.flatMap(r=>r.source_indices))]});
  const terms=[term('Consideration',v.consideration)];
  if(v.source_binding_characterisation!==null&&v.source_binding_characterisation!==undefined){
   assert(typeof v.source_binding_characterisation==='string'&&v.source_binding_characterisation.trim());terms.push(term('Binding status',v.source_binding_characterisation));
  }
  if(v.conditions!==null&&v.conditions!==undefined){
   assert(Array.isArray(v.conditions)&&v.conditions.every(c=>typeof c==='string'&&c.trim()));
   terms.push(...v.conditions.map(c=>term('Condition',c)));
  }
  entries.push({event_id:event.id,reading_revision:preview.revision,party:v.bidder,party_label:'FROM',values:[],
   terms,note:null,is_bidder_proposal:true,bidder_origin_checked:true,
   eligibility:'EXACT_OWNED_TYPED_PROPOSAL',defined_name:null});
 }
 return{...(history||{}),reading_revision:preview.revision,entries};
}
module.exports={ownedProposalHistory};
