'use strict';
const React=require('react');
const styles=require('./LawyerProposalHistory.module.css');
const h=React.createElement;
const {orderedConsiderationTerm}=require('../../lib/storylines/proposal-consideration-order');
const {proposalSummary}=require('./LawyerEventBody');
const {ConsiderationWord}=require('./ConsiderationWord');
const consideration=term=>/^(?:(?:initial|upfront|contingent) )?consideration$/i.test(term.label);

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
function compactTerm(term){return [term.prefix,term.emphasis,term.text].filter(Boolean).join(' ').replace(/\s+/g,' ').trim();}
function numericTotal(term){
  const total=proposalSummary(term).total;
  return total&&/per share/i.test(total)?Number(total.replace(/[^\d.]/g,'')):null;
}
function changeLabel(current,prior){
  const now=numericTotal(current),before=numericTotal(prior);
  if(!Number.isFinite(now)||!Number.isFinite(before))return null;
  const delta=now-before;
  return `${delta>=0?'+':'−'}$${Math.abs(delta).toFixed(2)} vs row above`;
}
function LawyerProposalHistory({events=[],selectedEventId=null,onOpen,loading=false,error=null,entries=new Map()}){
  const rows=events.filter(event=>event.card.kind==='proposal'||entries.has(event.id));
  const cell=(content,note)=>h('td',null,content||h('span',{className:styles.emptyCell},'Not stated'),
    note&&h('small',{className:styles.previous},note));
  return h('section',{className:styles.history,'aria-label':'Chronological proposal history'},
    h('header',{className:styles.historyHeader},h('div',null,h('small',null,'BID AND TERMS COMPARISON'),
      h('h2',{className:styles.heading},'Proposal history'),
      h('p',null,'Every proposal and draft position, in order. Small notes show changes from the row above.'))),
    h('div',{className:styles.tableWrap},h('table',{className:styles.table},
      h('thead',null,h('tr',null,h('th',{rowSpan:2},'Date'),h('th',{rowSpan:2},'Proposing party'),
        h('th',{colSpan:3},'Consideration'),h('th',{rowSpan:2},'Key terms'),h('th',{rowSpan:2},'Exclusivity')),
        h('tr',null,h('th',null,'Total'),h('th',null,'Form'),h('th',null,'Other items'))),
      h('tbody',null,rows.map((event,eventIndex)=>{
        const card=event.card,entry=entries.get(event.id),savedTerms=(card.terms?.length?card.terms:entry?.terms)||[];
        const values=savedTerms.filter(consideration).map(term=>orderedConsiderationTerm(term,entry?.values));
        const primary=values[0],summary=proposalSummary(primary),terms=savedTerms.filter(term=>!consideration(term));
        const originalPrimary=savedTerms.find(consideration);
        const exclusivity=terms.filter(term=>/exclusiv/i.test(`${term.label} ${term.text}`));
        const keyTerms=terms.filter(term=>!exclusivity.includes(term));
        const priorTerm=(rows[eventIndex-1]?.card?.terms||[]).find(consideration);
        const delta=primary&&priorTerm?changeLabel(primary,priorTerm):null;
        const party=card.party||entry?.party||'Not stated';
        const list=items=>items.length?h('ul',null,items.map((term,index)=>h('li',{key:index,'data-record-ids':term.record_ids?.join(' '),
          'data-source-units':term.source_units?.join(',')},term.label&&h('strong',null,term.label+': '),compactTerm(term),
          term.previous&&h('small',{className:styles.previous},term.previous)))):null;
        const part=text=>text&&entry?.consideration_badge&&text.split(entry.consideration_badge.word).length===2
          ?h(ConsiderationWord,{original:originalPrimary,rendered:{...originalPrimary,prefix:'',emphasis:'',text},badge:entry.consideration_badge,eventId:event.id,revision:entry.reading_revision}):text;
        return h('tr',{key:event.id,id:'lawyer-event-'+event.id,className:styles.item,role:'button',tabIndex:0,
          'aria-label':`${event.date.label}: proposal from ${party}. Open detail`,
          'aria-expanded':selectedEventId===event.id,'aria-controls':'lawyer-reading-panel',
          'data-event-kind':card.kind,'data-selected':selectedEventId===event.id||undefined,
          onClick:()=>onOpen?.(event),onKeyDown:key=>{if(key.key==='Enter'||key.key===' '){key.preventDefault();onOpen?.(event);}}},
          h('th',{scope:'row'},h('time',null,event.date.label)),h('td',{className:styles.party},party),
          cell(part(summary.total),delta||primary?.previous),cell(part(summary.form)),cell(part(summary.other)||entry?.note||card.note),cell(list(keyTerms)),cell(list(exclusivity)));
      })))),
    loading&&h('p',{role:'status'},'Searching complete saved detail…'),error&&h('p',{role:'alert'},error),
    !rows.length&&!loading&&!error&&h('p',{role:'status'},'No matching proposals or indications.'));
}
module.exports={LawyerProposalHistory,proposalHistoryGroups,proposalHistoryPresentation,orderedConsiderationTerm};
