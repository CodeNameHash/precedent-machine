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
function LawyerProposalHistory({events=[],selectedEventId=null,onOpen,loading=false,error=null,entries=new Map(),mode='all',onModeChange}){
  const groups=proposalHistoryGroups(events,entries);
  return h('section',{className:styles.history,'data-mode':mode,'aria-label':'Proposal history by party'},
    h('header',{className:styles.historyHeader},h('div',null,h('small',null,'BID COMPARISON'),
      h('h2',{className:styles.heading},'Proposal history'),
      h('p',null,'Each row is a proposal in chronological order. Changes are measured against the prior proposal from the same bidder.')),
      h('div',{className:styles.mode,role:'group','aria-label':'Proposal detail'},
        [['all','Price and terms'],['price','Price only']].map(([value,label])=>h('button',{key:value,type:'button',
          'aria-pressed':mode===value,onClick:()=>onModeChange?.(value)},label)))),
    groups.map((group,index)=>h('section',{key:group.party||'unknown',className:styles.group,'aria-labelledby':'proposal-party-'+index},
      h('header',{className:styles.groupHeading},h('h3',{id:'proposal-party-'+index},group.party||'Party not stated'),
        h('span',null,`${group.events.length} ${group.events.length===1?'bid':'bids'}`)),
      h('div',{className:styles.columnHead,'aria-hidden':true},h('span',null,'Date'),h('span',null,'Proposal'),
        h('span',null,'Consideration'),mode==='all'&&h('span',null,'Key terms'),h('span',null,'Change')),
      group.events.map((event,eventIndex)=>{
        const card=event.card,entry=entries.get(event.id),savedTerms=card.terms||entry?.terms||[];
        const definedName=proposalDefinedName(card,entry,event.id);
        const values=savedTerms.filter(consideration).map(term=>orderedConsiderationTerm(term,entry?.values)),terms=savedTerms.filter(term=>!consideration(term));
        const party=card.party||entry?.party,partyLabel=card.partyLabel||entry?.party_label;
        const firstNonBinding=eventIndex===0&&/^non-binding proposal$/i.test(card.title||'');
        const displayTitle=firstNonBinding?`First · ${card.title}`:card.title;
        const changes=[...values,...terms].map(term=>term.previous).filter(Boolean);
        return h('article',{key:event.id,id:'lawyer-event-'+event.id,className:styles.item,
          role:'button',tabIndex:0,'aria-label':`${event.date.label}: ${displayTitle}${party?', '+party:''}. Open detail`,
          'aria-expanded':selectedEventId===event.id,'aria-controls':'lawyer-reading-panel',
          'data-event-kind':card.kind,'data-selected':selectedEventId===event.id||undefined,
          onClick:()=>onOpen?.(event),onKeyDown:key=>{if(key.key==='Enter'||key.key===' '){key.preventDefault();onOpen?.(event);}}},
          h('div',{className:styles.date},h('time',null,event.date.label)),
          h('div',{className:styles.body},h('header',{className:styles.itemHeading},
            h('div',null,partyLabel&&partyLabel!=='FROM'&&h('small',null,partyLabel),h('h4',null,displayTitle)),h('span',{'aria-hidden':true},'›')),
            values.length>0&&h('dl',{className:styles.consideration},values.map((term,i)=>h(Term,{key:i,term,
              original:savedTerms.filter(consideration)[i],badge:entry?.consideration_badge,eventId:event.id,
              revision:entry?.reading_revision}))),
            definedName&&h('small',{className:styles.note,'data-record-ids':definedName.record_ids.join(' '),
              'data-source-units':definedName.source_units.join(',')},`(${definedName.quoted_text})`),
            mode==='all'&&terms.length>0&&h('dl',{className:styles.conditions},terms.map((term,i)=>h(Term,{key:i,term}))),
            h('div',{className:styles.change},changes.length?changes.map((change,i)=>h('span',{key:i},change)):
              h('span',null,eventIndex===0?'Opening position':'No comparable change stated')),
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
