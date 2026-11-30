'use strict';
function supplementaryBoardTopics(events,presentation,revision){
  const rows=[];
  for(const event of events){
    if(event.card.kind!=='board')continue;
    const supplied=presentation?.events?.[event.id]?.supplementary_board_topics;
    if(!Array.isArray(supplied))continue;
    const seen=new Set();
    for(const row of supplied){
      if(row?.event_id!==event.id||row.reading_revision!==revision||seen.has(row.topic_id)
        ||!['preliminary_analysis','forecasts'].includes(row.topic_id)||typeof row.label!=='string'
        ||!row.label.trim()||!Array.isArray(row.source_units)||!row.source_units.length
        ||row.source_units.some(index=>!Number.isSafeInteger(index)||index<0))return [];
      seen.add(row.topic_id);rows.push(row);
    }
  }
  return rows;
}
module.exports={supplementaryBoardTopics};
