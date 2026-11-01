'use strict';
const React=require('react');
const styles=require('./LawyerProposalHistory.module.css');
const h=React.createElement;
const {orderedConsiderationTerm}=require('../../lib/storylines/proposal-consideration-order');
const {proposalSummary}=require('./LawyerEventBody');
const {ConsiderationWord}=require('./ConsiderationWord');
const {structuredTerms,eventTerms,communicatedCounterproposal,communicatedDraftPosition}=require('../../lib/storylines/negotiation-display');
const consideration=term=>/^(?:(?:initial|upfront|contingent) )?consideration$/i.test(term.label);

function proposalHistoryPresentation(events,presentation,revision){
  if(!revision||presentation&&(presentation.reading_revision!==revision||!Array.isArray(presentation.entries)))return new Map();
  const ids=new Set(events.map(event=>event.id)),rows=new Map();
  for(const row of presentation?.entries||[]){
    if(!ids.has(row.event_id)||rows.has(row.event_id)||!Array.isArray(row.values)||!Array.isArray(row.terms))return new Map();
    rows.set(row.event_id,row);
  }
  for(const event of events)if(!rows.has(event.id)){
    const counterproposal=communicatedCounterproposal(event,revision)||communicatedDraftPosition(event,revision);
    if(counterproposal)rows.set(event.id,counterproposal);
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
  return total&&/per (?:[\w’'-]+ )*share/i.test(total)?Number(total.replace(/[^\d.]/g,'')):null;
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
    h('div',{className:styles.tableWrap},h('table',{className:styles.table},
      h('colgroup',null,[90,110,165,180,240,145].map((width,index)=>h('col',{key:index,style:{width}}))),
      h('thead',null,h('tr',null,h('th',{rowSpan:2},'Date'),h('th',{rowSpan:2},'Proposing party'),
        h('th',{colSpan:2},'Consideration'),h('th',{rowSpan:2},'Other terms'),h('th',{rowSpan:2},'Exclusivity')),
        h('tr',null,h('th',null,'Total / fixed amount'),h('th',null,'Form / exchange ratio'))),
      h('tbody',null,rows.map((event,eventIndex)=>{
        const card=event.card,entry=entries.get(event.id),savedTerms=card.kind==='event'?eventTerms(event,entry):(card.terms?.length?card.terms:entry?.terms)||[];
        const values=savedTerms.filter(consideration).map(term=>orderedConsiderationTerm(term,entry?.values));
        const primary=values[0],summary=proposalSummary(primary),terms=savedTerms.filter(term=>!consideration(term));
        const originalPrimary=savedTerms.find(consideration);
        const exclusivity=terms.filter(term=>/exclusiv/i.test(`${term.label} ${term.text}`));
        const keyTerms=structuredTerms(terms.filter(term=>!exclusivity.includes(term)));
        const prior=rows[eventIndex-1];
        const priorTerm=prior&&eventTerms(prior,entries.get(prior.id)).find(consideration);
        const delta=primary&&priorTerm?changeLabel(primary,priorTerm):null;
        const party=(card.party||entry?.party||'Not stated').replace(/^representatives of /i,'');
        const list=(items,labels=true)=>items.length?h('dl',{className:styles.termComparison},items.map((term,index)=>h('div',{key:index,'data-record-ids':term.record_ids?.join(' '),
          'data-source-units':term.source_units?.join(',')},labels&&term.label&&h('dt',null,term.label),h('dd',null,compactTerm(term),
          term.previous&&h('small',{className:styles.previous},term.previous))))):null;
        const part=text=>text&&entry?.consideration_badge&&text.split(entry.consideration_badge.word).length===2
          ?h(ConsiderationWord,{original:originalPrimary,rendered:{...originalPrimary,prefix:'',emphasis:'',text},badge:entry.consideration_badge,eventId:event.id,revision:entry.reading_revision}):text;
        return h('tr',{key:event.id,id:'lawyer-event-'+event.id,className:styles.item,role:'button',tabIndex:0,
          'aria-label':`${event.date.label}: proposal from ${party}. Open detail`,
          'aria-expanded':selectedEventId===event.id,'aria-controls':'lawyer-reading-panel',
          'data-event-kind':card.kind,'data-selected':selectedEventId===event.id||undefined,
          onClick:()=>onOpen?.(event),onKeyDown:key=>{if(key.key==='Enter'||key.key===' '){key.preventDefault();onOpen?.(event);}}},
          h('th',{scope:'row'},h('time',null,event.date.label)),h('td',{className:styles.party},party),
          h('td',{colSpan:2,className:styles.considerationCell},h('div',{className:styles.considerationGrid},
            h('div',null,part(summary.total)||h('span',{className:styles.emptyCell},'Not stated'),(delta||primary?.previous)&&h('small',{className:styles.previous},delta||primary.previous)),
            h('div',null,part(summary.form)||h('span',{className:styles.emptyCell},'Not stated')),
            (summary.other||entry?.note||card.note)&&h('p',{className:styles.considerationNote},part(summary.other)||entry?.note||card.note))),
          cell(list(keyTerms)),cell(list(exclusivity,false)));
      })))),
    loading&&h('p',{role:'status'},'Searching complete saved detail…'),error&&h('p',{role:'alert'},error),
    !rows.length&&!loading&&!error&&h('p',{role:'status'},'No matching proposals or indications.'));
}
module.exports={LawyerProposalHistory,proposalHistoryGroups,proposalHistoryPresentation,orderedConsiderationTerm};
