'use strict';

const React = require('react');
const styles = require('./LawyerAdvisersView.module.css');
const h = React.createElement;
const {attendeeLabel}=require('./LawyerEventBody');

function indexRecords(events) {
  const records=new Map();
  for(const event of events)for(const [section,rows] of Object.entries(event.detail||{})) {
    if(!Array.isArray(rows))continue;
    for(const row of rows)records.set(row.id,{event,row,section});
  }
  return records;
}

function selectedAttendance(events,names,items) {
  if(Array.isArray(items))return items.flatMap(item=>{
    const event=events.find(row=>row.id===item.event_id);
    const person=event?.card?.kind==='board'&&event.card.attendees.find(row=>row.name===item.name&&row.role===item.role
      &&JSON.stringify(row.source_units)===JSON.stringify(item.source_units));
    return person?[{event,person}]:[];
  });
  if(!Array.isArray(names)||!names.length)return [];
  const allowed=new Set(names);
  return events.flatMap(event=>event.card?.kind==='board'&&Array.isArray(event.card.attendees)
    ?event.card.attendees.filter(person=>typeof person.name==='string'&&allowed.has(person.name))
      .map(person=>({event,person}))
    :[]);
}

function Actions({eventId,recordId,sourceUnits,onOpen,onSource,kind='record'}) {
  return h('div',{className:styles.actions},
    h('button',{type:'button','data-action':kind==='attendance'?'open-attendance':'open-record',
      onClick:()=>recordId?onOpen?.(eventId,recordId):onOpen?.(eventId)},'Open detail'),
    h('button',{type:'button','data-action':kind==='attendance'?'source-attendance':'source-record',
      onClick:()=>onSource?.(eventId,sourceUnits)},'Source'));
}

function adviserGroups(selections,targetName='Company') {
  const clients=new Map();
  for(const selection of selections) {
    const client=selection.client==='the Company'?targetName:selection.client||null;
    if(!clients.has(client))clients.set(client,new Map());
    const advisers=clients.get(client);
    const key=JSON.stringify([selection.kind==='ATTENDANCE_ONLY'?'ATTENDANCE_ONLY':'ENGAGEMENT',selection.adviser]);
    if(!advisers.has(key))advisers.set(key,[]);
    advisers.get(key).push(selection);
  }
  return [...clients].sort(([left],[right])=>left===null?1:right===null?-1:0)
    .map(([client,advisers])=>({client,advisers:[...advisers].map(([key,roles])=>({key,name:roles[0].adviser,roles}))}));
}

function roleLabel(role) {
  if(/^Financial adviser(?:\b|$)/i.test(role))return 'Financial adviser';
  if(/^Underwriter in .*initial public offering$/i.test(role))return 'IPO underwriter';
  if(/^Legal counsel to /i.test(role))return 'Legal counsel';
  return role;
}

function Record({entry,relationship,onOpen,onSource}) {
  const {event,row,section}=entry;
  return h('article',{className:styles.record},
    h('header',null,h('div',null,h('small',null,section.replaceAll('_',' ').toUpperCase()),
      h('h4',null,row.topic)),relationship&&h('span',null,'RELATIONSHIP RECORD')),
    h('dl',{className:styles.recordRows},
      h('div',null,h('dt',null,'Event or discussion date'),h('dd',null,h('time',null,event.date.label))),
      h('div',null,h('dt',null,'Recorded detail'),h('dd',null,row.text))),
    h(Actions,{eventId:event.id,recordId:row.id,sourceUnits:row.source_units,onOpen,onSource}));
}

function Attendance({entry,onOpen,onSource}) {
  const {event,person}=entry;
  return h('article',{className:styles.attendanceRow},
    h('div',null,h('strong',null,person.name),h('small',null,person.role)),
    h('p',null,h('small',null,'Meeting date'),h('time',null,event.date.label)),
    h(Actions,{eventId:event.id,sourceUnits:person.source_units,onOpen,onSource,kind:'attendance'}));
}

function AdviserCard({adviser,client,events,records,onOpen,onSource}) {
  const chosen=[...new Set(adviser.roles.flatMap(selection=>selection.record_ids||[]))].map(id=>records.get(id)).filter(Boolean);
  const relationshipIds=new Set(adviser.roles.flatMap(selection=>selection.relationship_record_ids||[]));
  const attendance=[...new Map(adviser.roles.flatMap(selection=>selectedAttendance(events,selection.attendance_names,selection.attendance_items))
    .map(entry=>[JSON.stringify([entry.event.id,entry.person]),entry])).values()];
  const timings=[...new Set(adviser.roles.map(selection=>selection.timing))];
  const roles=[...new Set(adviser.roles.map(selection=>selection.role))];
  const identities=adviser.roles.filter(selection=>selection.kind==='TYPED_IDENTITY').map(selection=>selection.identity_item)
    .filter(item=>item&&events.some(event=>event.id===item.event_id));
  if(adviser.roles.every(selection=>selection.kind==='ATTENDANCE_ONLY'))return h('article',{
    className:styles.card,'data-adviser-card':adviser.name,'data-client':'','data-relationship':'attendance-only'},
    h('header',{className:styles.cardHeader},h('h3',null,adviser.name),
      h('div',{className:styles.roles},roles.map(role=>h('span',{key:role},role)))),
    h('details',{className:styles.adviserDetails,'data-adviser-details':true},h('summary',null,'Details'),
      h('p',null,'Attendance disclosed. No engagement or client relationship is assigned.'),
      h('details',{className:styles.attendance,'data-attendance':true},
        h('summary',null,'Meetings attended',h('span',{className:styles.count},attendance.length)),
        attendance.map((entry,index)=>h(Attendance,{key:`${entry.event.id}-${index}`,entry,onOpen,onSource})))));
  return h('article',{className:styles.card,'data-adviser-card':adviser.name,'data-client':client||'',
    'data-relationship':client?'represented':'disclosed'},
    h('header',{className:styles.cardHeader},
      h('h3',null,attendeeLabel({name:adviser.name}).name),
      h('div',{className:styles.roles},[...new Set(roles.map(roleLabel))].map(role=>h('span',{key:role},role)))),
    h('details',{className:styles.adviserDetails,'data-adviser-details':true},h('summary',null,'Details'),
    h('dl',{className:styles.meta},
      h('div',null,h('dt',null,'Role timing'),h('dd',null,timings.map(timing=>h('p',{key:timing},timing))))),
    h('details',{className:styles.roleDetails},h('summary',null,'Role and engagement details'),
      roles.map(role=>h('p',{key:role},role)),identities.map(item=>h(Actions,{key:item.record_id,eventId:item.event_id,
        sourceUnits:item.source_units,onOpen,onSource}))),
    attendance.length>0&&h('details',{className:styles.attendance,'data-attendance':true},
      h('summary',null,'Meetings attended',h('span',{className:styles.count},attendance.length)),attendance.map((entry,index)=>h(Attendance,{
        key:`${entry.event.id}-${entry.person.name}-${index}`,entry,onOpen,onSource
      }))),
    (chosen.length>0||!identities.length)&&h('details',{className:styles.details},h('summary',null,
      'Work and opinions',h('span',{className:styles.count},chosen.length)),
      h('div',{className:styles.records},chosen.map(entry=>h(Record,{key:entry.row.id,entry,
        relationship:relationshipIds.has(entry.row.id),onOpen,onSource}))))));
}

function LawyerAdvisersView({draft,selections,targetName,onOpen,onSource}) {
  const events=Array.isArray(draft?.events)?draft.events:[];
  if(!Array.isArray(selections)||!selections.length)return h('section',{
    className:styles.empty,role:'status'
  },'Adviser selections are unavailable for this draft.');
  const records=indexRecords(events);
  return h('div',{className:styles.root},adviserGroups(selections,targetName).map(({client,advisers},index)=>h('section',{
    className:styles.clientGroup,key:client||'undisclosed','data-client-group':client||'undisclosed',
    'aria-labelledby':`adviser-client-${index}`},
    h('header',{className:styles.clientHeader},h('div',null,
      h('small',null,client?'PARTY':'DISCLOSED ADVISER ROLES'),
      h('h2',{id:`adviser-client-${index}`},client||'Client not stated')),
      h('span',null,`${advisers.length} adviser${advisers.length===1?'':'s'}`)),
    h('div',{className:styles.cardGrid},advisers.map(adviser=>h(AdviserCard,{
      key:adviser.key,adviser,client,events,records,onOpen,onSource
    }))))));
}

module.exports={LawyerAdvisersView,adviserGroups};
