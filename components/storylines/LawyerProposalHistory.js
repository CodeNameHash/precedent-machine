'use strict';
const React=require('react');
const styles=require('./LawyerProposalHistory.module.css');
const h=React.createElement;
const consideration=term=>/^(?:(?:initial|upfront|contingent) )?consideration$/i.test(term.label);
const space=(left,right)=>!left||!right||/\s$/.test(left)||/^[\s,.;:!?)]/.test(right)?'':' ';

const {orderedConsiderationTerm,proposalDefinedName}=require('../../lib/storylines/proposal-consideration-order');

function proposalHistoryPresentation(events,presentation,revision){
  if(!revision||presentation?.reading_revision!==revision||!Array.isArray(presentation.entries))return new Map();
  const ids=new Set(events.map(event=>event.id)),rows=new Map();
  for(const row of presentation.entries){
    if(!ids.has(row.event_id)||rows.has(row.event_id)||!Array.isArray(row.values)||!Array.isArray(row.terms))return new Map();
    rows.set(row.event_id,row);
  }
  return rows;
}
function proposalHistoryGroups(events,entries=new Map()){
  const groups=new Map();
  for(const event of events){
    if(event.card.kind!=='proposal'&&!entries.has(event.id))continue;
    const party=event.card.party||entries.get(event.id)?.party||null;
    if(!groups.has(party))groups.set(party,{party,events:[]});
    groups.get(party).events.push(event);
  }
  return [...groups.values()];
}
function Term({term,original=term,badge,eventId,revision}){
  return h('div',{className:styles.term,'data-record-ids':term.record_ids?.join(' '),'data-source-units':term.source_units?.join(',')},
    h('dt',null,term.label),h('dd',null,term.prefix,space(term.prefix,term.emphasis),
      term.emphasis&&h('strong',null,term.emphasis),space(term.emphasis||term.prefix,term.text),
      badge?h(require('./ConsiderationWord').ConsiderationWord,{original,rendered:term,badge,eventId,revision}):term.text,
      term.previous&&h('small',{className:styles.previous},term.previous)));
}
function LawyerProposalHistory({events=[],selectedEventId=null,onOpen,loading=false,error=null,entries=new Map()}){
  const groups=proposalHistoryGroups(events,entries);
  return h('section',{className:styles.history,'aria-label':'Proposal history by party'},
    h('h2',{className:styles.heading},'Proposal history'),
    groups.map((group,index)=>h('section',{key:group.party||'unknown',className:styles.group,'aria-labelledby':'proposal-party-'+index},
      h('header',{className:styles.groupHeading},h('h3',{id:'proposal-party-'+index},group.party||'Party not stated'),
        h('span',null,`${group.events.length} ${group.events.length===1?'item':'items'}`)),
      group.events.map(event=>{
        const card=event.card,entry=entries.get(event.id),savedTerms=card.terms||entry?.terms||[];
        const definedName=proposalDefinedName(card,entry,event.id);
        const values=savedTerms.filter(consideration).map(term=>orderedConsiderationTerm(term,entry?.values)),terms=savedTerms.filter(term=>!consideration(term));
        const party=card.party||entry?.party,partyLabel=card.partyLabel||entry?.party_label;
        return h('article',{key:event.id,id:'lawyer-event-'+event.id,className:styles.item,
          role:'button',tabIndex:0,'aria-label':`${event.date.label}: ${card.title}${party?', '+party:''}. Open detail`,
          'aria-expanded':selectedEventId===event.id,'aria-controls':'lawyer-reading-panel',
          'data-event-kind':card.kind,'data-selected':selectedEventId===event.id||undefined,
          onClick:()=>onOpen?.(event),onKeyDown:key=>{if(key.key==='Enter'||key.key===' '){key.preventDefault();onOpen?.(event);}}},
          h('div',{className:styles.date},h('time',null,event.date.label)),
          h('div',{className:styles.body},h('header',{className:styles.itemHeading},
            h('div',null,partyLabel&&partyLabel!=='FROM'&&h('small',null,partyLabel),h('h4',null,card.title)),h('span',{'aria-hidden':true},'›')),
            values.length>0&&h('dl',{className:styles.consideration},values.map((term,i)=>h(Term,{key:i,term,
              original:savedTerms.filter(consideration)[i],badge:entry?.consideration_badge,eventId:event.id,
              revision:entry?.reading_revision}))),
            definedName&&h('small',{className:styles.note,'data-record-ids':definedName.record_ids.join(' '),
              'data-source-units':definedName.source_units.join(',')},`(${definedName.quoted_text})`),
            terms.length>0&&h('dl',{className:styles.conditions},terms.map((term,i)=>h(Term,{key:i,term}))),
            card.kind!=='proposal'&&!entry?.terms.length&&card.points?.map((point,i)=>h('p',{key:i,className:styles.note},point.text)),
            card.kind!=='proposal'&&!entry?.note&&entry?.values.some(value=>value.amount_basis===null)
              &&h('p',{className:styles.note},'Amount basis not stated. See detail for qualifications.'),
            entry?.note&&h('p',{className:styles.note},entry.note),
            card.note&&h('p',{className:styles.note},card.note)));
      }))),
    loading&&h('p',{role:'status'},'Searching complete saved detail…'),
    error&&h('p',{role:'alert'},error),
    !groups.length&&!loading&&!error&&h('p',{role:'status'},'No matching proposals or indications.'));
}
module.exports={LawyerProposalHistory,proposalHistoryGroups,proposalHistoryPresentation,orderedConsiderationTerm};
