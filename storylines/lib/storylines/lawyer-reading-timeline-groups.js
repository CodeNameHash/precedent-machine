'use strict';

const CONTEXT_ONLY_GROUPS=new Set([
  'combined-timeline-group:206d132ea38079deed2fbb586ef5e5d10fa867441b050f89b045e521ceeb8250',
  'combined-timeline-group:c8b26f24c29ebe0b62433841c45e54cfc9312a4678698fa44d496804603796e0'
]);

function timelineCandidates(events) {
  return events.filter(event=>event.timeline_visibility!=='DETAIL_ONLY');
}

function timelineRows(events,groups,{kind='all',query=''}={}) {
  if(kind!=='all'||query.trim()||!Array.isArray(groups)||!groups.length) {
    return events.map(event=>({type:'event',event}));
  }
  const byId=new Map(events.map(event=>[event.id,event]));
  const completeGroups=groups.filter(group=>group.event_ids.every(id=>byId.has(id)));
  const byMember=new Map(completeGroups.flatMap(group=>group.event_ids.map(id=>[id,group])));
  return events.flatMap(event=>{
    const group=byMember.get(event.id);
    if(!group)return [{type:'event',event}];
    if(CONTEXT_ONLY_GROUPS.has(group.group_id))return [];
    if(group.event_ids[0]!==event.id)return [];
    return [{type:'group',group,members:group.event_ids.map(id=>byId.get(id))}];
  });
}

module.exports={timelineCandidates,timelineRows};
