'use strict';
const {isDeepStrictEqual:equal}=require('node:util');
function sameEventEvidenceCovered(original,retained){
  return retained.every(item=>item.event.event_id===original.event.event_id)
    &&original.claim.references.every(ref=>retained.some(item=>item.claim.references.some(target=>
      equal(target.record_ref,ref.record_ref)&&ref.evidence_span_ids.every(id=>target.evidence_span_ids.includes(id)))));
}
module.exports={sameEventEvidenceCovered};
