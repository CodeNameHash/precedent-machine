'use strict';

function sourceBoundMergerDraft(event) {
  if(event?.card?.kind!=='proposal')return false;
  const discussion=(event.detail?.discussion||[]).some(row=>typeof row.id==='string'&&row.source_units?.length
    &&row.source_units.every(index=>event.source_units?.includes(index))
    &&/\bmerger agreement\b/i.test(row.text||'')&&/\bdraft\b/i.test(row.text||'')
    &&/\b(?:sent|send[st]?|delivered|deliver[st]?|circulated|circulate[st]?|submitted|submit[st]?|provided|provide[st]?)\b/i.test(row.text||''));
  if(discussion)return true;
  const eventId=event.id||event.event_id;
  return (event.preparedDetail?.proposal?.current?.event?.subjects||[]).some(subject=>{
    if(subject?.status!=='STATED'||typeof subject.value!=='string'
      ||!/\bmerger agreement\b/i.test(subject.value)||!/\bdraft\b/i.test(subject.value))return false;
    return (subject.references||[]).some(reference=>{
      const record=reference.record_ref||{};
      const sourceIndices=reference.source_indices||[];
      return record.record_kind==='DRAFT_PROPOSAL'
        &&(!eventId||record.occurrence_id===eventId)
        &&sourceIndices.length>0&&sourceIndices.every(index=>event.source_units?.includes(index))
        &&(!record.owner_event_id||!eventId||record.owner_event_id===eventId);
    });
  });
}

module.exports={sourceBoundMergerDraft};
