'use strict';

const {SECTIONS}=require('./lawyer-reading-draft');
const VIEW_NAMES={timeline:'Timeline',proposals:'Proposals',process:'Process',board:'Board meetings',documents:'Documents',advisers:'Advisers',background:'Background'};

function cardText(event) {
  const c=event.card;
  const values=[event.date.label,c.title];
  if(c.kind==='nda')values.push(c.standstill,...c.parties);
  if(c.kind==='event')values.push(...c.points.map(row=>row.text));
  if(c.kind==='proposal')values.push(c.party,c.partyLabel,c.note,
    ...c.terms.flatMap(row=>[row.label,row.prefix,row.emphasis,row.text,row.previous]));
  if(c.kind==='board')values.push(c.subject,c.assessment,
    ...c.attendees.flatMap(row=>[row.role,row.name]),
    ...c.determinations.flatMap(row=>[row.lead,row.text,row.condition?.text,row.condition?.operator]));
  return values.filter(value=>typeof value==='string').join(' ');
}

function detailMatches(event,query) {
  const needle=query.trim().toLocaleLowerCase();
  if(!needle)return [];
  return SECTIONS.flatMap(section=>event.detail[section].filter(row=>
    [row.topic,row.text].join(' ').toLocaleLowerCase().includes(needle)
  ).map(row=>({...row,eventId:event.id,section})));
}

function selectEvents(events,{view='timeline',kind='all',query=''}={}) {
  const required=view==='board'?'board':view==='proposals'?'proposal':kind;
  const needle=query.trim().toLocaleLowerCase();
  return events.filter(event=>(required==='all'||event.card.kind===required)
    &&(!needle||cardText(event).toLocaleLowerCase().includes(needle)||detailMatches(event,needle).length>0));
}

function filterBoardAttendance(events,query='') {
  const needle=query.trim().toLocaleLowerCase();
  return needle?events.filter(event=>event.card.kind==='board'
    &&event.card.attendees.some(attendee=>[attendee.name,attendee.role]
      .some(value=>typeof value==='string'&&value.toLocaleLowerCase().includes(needle)))):events;
}

function filterBoardMeetings(events,presentation) {
  return events.filter(event=>event.card.kind==='board'
    &&presentation?.events?.[event.id]?.board_is_meeting!==false);
}

function individualParties(value) {
  if(typeof value!=='string'||!value.trim())return [];
  const party=value.trim().replace(/\s+/g,' '),parts=party.split(/\s+and\s+/i).map(row=>row.trim()).filter(Boolean);
  if(parts.length<2)return [party];
  const unique=[...new Map(parts.map(row=>[row.toLocaleLowerCase(),row])).values()];
  if(unique.length===1)return unique;
  const companySuffix=/(?:LLP|LP|LLC|L\.L\.C\.|Ltd\.?|Limited|Inc\.?|Incorporated|Corp\.?|Corporation|plc|Company)$/i;
  if(companySuffix.test(party)&&!unique.every(row=>companySuffix.test(row)))return [party];
  const identity=/(?:^Party\s+\d+$|^[A-Z][\p{L}\d.'’&, -]{0,70}$)/u;
  return unique.every(row=>identity.test(row))?unique:[party];
}

function partyEventOptions(events,selections=[]) {
  const ids=new Set(events.map(event=>event.id)), parties=new Map();
  const add=(party,eventId)=>{
    if(typeof party!=='string'||!party.trim()||!ids.has(eventId))return;
    for(const individual of individualParties(party)){
      if(!parties.has(individual))parties.set(individual,new Set());
      parties.get(individual).add(eventId);
    }
  };
  for(const row of selections)for(const id of row.event_ids||[])add(row.party,id);
  for(const event of events){
    if(event.card.kind==='nda')for(const party of event.card.parties)add(party,event.id);
    if(event.card.kind==='proposal')add(event.card.party,event.id);
  }
  return [...parties].sort(([a],[b])=>a.localeCompare(b,undefined,{numeric:true}))
    .map(([party,eventIds])=>({party,event_ids:[...eventIds]}));
}

module.exports={VIEW_NAMES,cardText,detailMatches,selectEvents,filterBoardAttendance,filterBoardMeetings,partyEventOptions,individualParties};
