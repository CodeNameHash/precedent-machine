'use strict';
const React=require('react');
function GeneratedReadingNotice({status}) {
  if(status?.kind!=='GENERATED_SAMPLE')return null;
  const omitted=status.total_event_count-status.generated_event_count;
  return React.createElement('aside',{role:'status','aria-label':'Generated sample coverage',style:{
    padding:'12px 20px',borderBottom:'1px solid #b7c7d9',background:'#f0f5fa',color:'#22354a',font:'13px/1.5 Inter, Arial, sans-serif'}},
  React.createElement('strong',null,`Generated sample: ${status.generated_event_count} of ${status.total_event_count} events.`),' ',
  `${omitted} events are not shown${status.held_event_count?`, including ${status.held_event_count} held result${status.held_event_count===1?'':'s'}`:''}. Not human-reviewed. `,
  React.createElement('a',{href:'/storylines/admin/prototype/lawyer-timeline?source=shared'},'Open selected preview'));
}
module.exports={GeneratedReadingNotice};
