'use strict';

function meetingDisplayRows(rows,groups,allEvents){
  if(!Array.isArray(groups)||!groups.length)return rows;
  const byId=new Map(allEvents.map(event=>[event.id,event]));
  const valid=groups.filter(group=>group.kind==='MEETING_IDENTITY'&&group.event_ids?.length===2
    &&group.event_ids[0]===group.primary_event_id&&group.event_ids.every(id=>byId.get(id)?.card.kind==='board'));
  const byMember=new Map(valid.flatMap(group=>group.event_ids.map(id=>[id,group]))),shown=new Set();
  return rows.flatMap(row=>{
    const group=row.type==='event'?byMember.get(row.event.id):null;
    if(!group)return [row];
    if(shown.has(group.group_id))return [];
    shown.add(group.group_id);
    return [{type:'group',group,members:group.event_ids.map(id=>byId.get(id))}];
  });
}

function meetingDisplayCard(group,members){
  const primary=members.find(event=>event.id===group.primary_event_id);
  if(!primary)return null;
  const attendees=new Map();
  for(const event of members)for(const attendee of event.card.attendees||[]){
    const key=JSON.stringify([attendee.name,attendee.role]);
    if(!attendees.has(key))attendees.set(key,attendee);
  }
  return {...primary.card,attendees:[...attendees.values()]};
}
module.exports={meetingDisplayRows,meetingDisplayCard};
