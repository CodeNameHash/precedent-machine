'use strict';
const React=require('react');
const styles=require('../../../../../storylines/components/storylines/LawyerProposalHistory.module.css');
const h=React.createElement;
const {orderedConsiderationTerm}=require('../../../../../storylines/lib/storylines/proposal-consideration-order');
const {proposalSummary}=require('./LawyerEventBody');
const {ConsiderationWord}=require('../../../../../storylines/components/storylines/ConsiderationWord');
const {termText,communicatedCounterproposal,communicatedDraftPosition}=require('../../../../../lib/research/native-storylines/lib/storylines/negotiation-display');
const {proposalTermReview,isConsideration,isPriceContext}=require('../../../../../lib/research/native-storylines/lib/storylines/proposal-term-review');
const {considerationBreakdown}=require('../../../../../storylines/lib/storylines/consideration-breakdown');
const {proposalConditions,proposalTotalChange,proposalConsiderationBreakdown}=require('../../../../../lib/research/native-storylines/lib/storylines/proposal-price-display');
const {proposalDealValues}=require('../../../../../storylines/lib/storylines/proposal-deal-value');
const {presentationPartyName}=require('../../../../../storylines/lib/storylines/presentation-party-name');
const {priceUnitLabel}=require('../../../../../storylines/lib/storylines/price-unit-label');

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
    const parties=require('../../../../../storylines/lib/storylines/lawyer-reading-views').individualParties(party);
    for(const individual of parties.length?parties:[party]){
      if(!groups.has(individual))groups.set(individual,{party:individual,events:[]});
      groups.get(individual).events.push(event);
    }
  }
  return [...groups.values()];
}
function rowAction(row,selectedEventId,onSelect,id) {
  const {event,party}=row;
  return {key:event.id,id,className:styles.item,role:'button',tabIndex:0,
    'aria-label':`${event.date.label}: ${party}. Show terms below`,
    'aria-expanded':selectedEventId===event.id,'aria-controls':selectedEventId===event.id?'proposal-inline-'+event.id:undefined,
    'data-event-kind':event.card.kind,'data-event-id':event.id,'data-selected':selectedEventId===event.id||undefined,
    onClick:()=>onSelect?.(event.id),onKeyDown:key=>{if(key.key==='Enter'||key.key===' '){key.preventDefault();onSelect?.(event.id);}}};
}
function SourceText({term}) {
  return h('p',{'data-record-ids':term.record_ids?.join(' '),'data-source-units':term.source_units?.join(',')},termText(term));
}
function expandedTermLabel(term) {
  const label=term.label||'Term',text=termText(term);
  if(/^conditions?$/i.test(label))return /\bCVR\b|contingent value right/i.test(text)?'CVR condition':'Proposal condition';
  if(/^other term$/i.test(label)&&/\bCVR\b|contingent value right/i.test(text))return 'CVR commitment / other term';
  return label;
}
function InlineDetail({row,colSpan,onOpen}) {
  const nonPrice=row.terms.filter(term=>!isConsideration(term)&&!isPriceContext(term));
  const priceContext=row.terms.filter(term=>!isConsideration(term)&&isPriceContext(term));
  return h('tr',{className:styles.inlineDetailRow,'data-inline-detail':row.event.id},h('td',{colSpan},
    h('div',{className:styles.inlineDetail,id:'proposal-inline-'+row.event.id},
      h('div',null,h('strong',null,'Consideration wording'),row.terms.filter(isConsideration).map((term,index)=>h(SourceText,{key:index,term})),
        priceContext.length>0&&h('div',{className:styles.inlineTerm},h('small',null,'Interest / price context'),priceContext.map((term,index)=>h(SourceText,{key:index,term})))),
      h('div',null,h('strong',null,'Non-price terms'),nonPrice.length
        ?nonPrice.map((term,index)=>h('div',{key:index,className:styles.inlineTerm},h('small',null,expandedTermLabel(term)),h(SourceText,{term})))
        :h('span',{className:styles.emptyCell},'No additional non-price terms shown here.')),
      onOpen&&h('button',{type:'button',onClick:event=>{event.stopPropagation();onOpen(row.event);}},'Open detail and sources'))));
}
function DealValue({terms,values}) {
  const figures=proposalDealValues({terms,values});
  if(!figures.length)return null;
  return h('small',{className:styles.dealValue,'data-deal-value':true},
    h('strong',null,'Deal value'),
    figures.map((figure,index)=>h(React.Fragment,{key:`${figure.basis}:${figure.amount}:${index}`},index>0&&'; ',
      h('span',{className:styles.dealValueFigure,'data-record-ids':figure.record_ids?.join(' '),'data-source-units':figure.source_units?.join(',')},figure.display))));
}
function PriceTerms({rows,selectedEventId,onSelect,onOpen,showCvr}) {
  const columnWidths=showCvr?[11,13,22,17,17,20]:[13,16,28,20,23];
  return h('section',{'aria-label':'Price terms','data-proposal-section':'price'},
    showCvr&&h('p',{className:styles.scrollHint},'Scroll across for upfront payments, CVRs and conditions.'),
    h('div',{className:styles.tableWrap,tabIndex:0,'aria-label':'Price terms table'},h('table',{className:`${styles.table} ${styles.priceTable} ${showCvr?'':styles.priceTableWithoutCvr}`},
      h('colgroup',null,columnWidths.map((width,index)=>h('col',{key:index,style:{width:`${width}%`}}))),
      h('thead',null,h('tr',null,h('th',null,'Date'),h('th',null,'From'),
        h('th',{className:styles.totalHeading},'Total consideration'),h('th',null,'Upfront / form'),showCvr&&h('th',null,'CVR / contingent payment'),h('th',null,'Conditions'))),
      h('tbody',null,rows.flatMap((row,index)=>{
        const {event,entry,terms,party}=row,card=event.card;
        const price=proposalConsiderationBreakdown(terms,entry?.values),originalPrimary=terms.find(isConsideration),
          primary=price.term,summary=proposalSummary(primary),breakdown=price.breakdown;
        const priorRow=rows.slice(0,index).findLast(prior=>prior.party===party),priorPrice=priorRow&&proposalConsiderationBreakdown(priorRow.terms,priorRow.entry?.values);
        const delta=primary&&priorPrice?.term&&!price.ambiguous&&!priorPrice.ambiguous?proposalTotalChange(primary,priorPrice.term,party):null;
        const displayedUpfront=priceUnitLabel(breakdown.cvr?breakdown.upfront:(summary.form||breakdown.upfront));
        const displayedTotal=priceUnitLabel(breakdown.total||(!breakdown.cvr&&!price.ambiguous?summary.total:null));
        const conditions=proposalConditions(terms);
        const part=text=>text&&!price.multiple&&entry?.consideration_badge&&text.split(entry.consideration_badge.word).length===2
          ?h(ConsiderationWord,{original:originalPrimary,rendered:{...originalPrimary,prefix:'',emphasis:'',text},badge:entry.consideration_badge,eventId:event.id,revision:entry.reading_revision}):text;
        const headline=displayedTotal?.match(/^(.*?)(\s+per\s+(?:[\w’'-]+\s+)*?share|\/\s*(?:[\w’'-]+\s+)*?share)$/i);
        const main=h('tr',rowAction(row,selectedEventId,onSelect,'lawyer-event-'+event.id),
          h('th',{scope:'row'},h('time',null,event.date.label)),
          h('td',{className:styles.party},party),
          h('td',{className:`${styles.considerationPart} ${styles.totalConsideration}`},
            h('strong',null,headline?h(React.Fragment,null,part(headline[1]),h('small',{className:styles.priceBasis},headline[2])):
              part(displayedTotal)||h('span',{className:styles.emptyCell},'Not separately stated')),
            breakdown.cvr&&h('small',{className:styles.contingentLabel},breakdown.contingentLabel?
              displayedTotal?`${breakdown.calculatedMaximum?'Calculated maximum':'Maximum'}, includes contingent payment`:'Includes contingent payment':displayedTotal?'Maximum, includes contingent CVR':'Includes contingent CVR'),
            (delta||primary?.previous)&&h('small',{className:styles.previous},delta||primary.previous),
            !displayedTotal&&h('small',{className:styles.componentDetail},breakdown.cvr?'The stated components do not support a combined total.':part(breakdown.full)),
            summary.other&&!breakdown.cvr&&/exchange ratio|stock value|aggregate|clearance|signing|timing/i.test(summary.other)&&h('small',{className:styles.componentDetail},part(summary.other)),
            h(DealValue,{terms,values:entry?.values})),
          h('td',{className:styles.considerationPart},h('strong',null,part(displayedUpfront)||h('span',{className:styles.emptyCell},'Not separately stated')),
            (entry?.note||card.note)&&h('small',{className:styles.componentDetail},part(entry?.note||card.note))),
          showCvr&&h('td',{className:styles.considerationPart},h('strong',null,part(breakdown.cvr)||h('span',{className:styles.emptyCell},'Not stated')),
            breakdown.cvrDetail&&h('small',{className:styles.componentDetail},part(breakdown.cvrDetail))),
          h('td',{className:styles.conditions},conditions.length?conditions.map((term,index)=>h(SourceText,{key:index,term})):
            h('span',{className:styles.emptyCell},'Not stated')));
        return selectedEventId===event.id?[main,h(InlineDetail,{key:`detail:${event.id}`,row,colSpan:showCvr?6:5,onOpen})]:[main];
      })))),!rows.length&&h('p',{className:styles.emptyCell},'No price terms are stated in the matching events.'));
}

function dealHasCvr(proposalRows,entries=new Map()) {
  const rows=[...proposalRows],seen=new Set(rows.map(row=>row.event?.id));
  for(const [eventId,entry] of entries){
    if(seen.has(eventId))continue;
    rows.push({terms:entry.terms||[],entry});
  }
  let potentialPriceExtractionUnknown=false;
  for(const row of rows){
    const price=proposalConsiderationBreakdown(row.terms,row.entry?.values);
    if(price.breakdown?.cvr)return true;
    if(!row.terms.some(isConsideration)&&row.terms.some(term=>/\b(?:price|per\s+share|cash|stock|exchange ratio|aggregate consideration|upfront|contingent|CVR)\b/i.test(termText(term))
      &&!/\b(?:termination|fiduciary|regulatory|shareholder rejection) fee\b/i.test(termText(term)))) {
      potentialPriceExtractionUnknown=true;
    }
  }
  return potentialPriceExtractionUnknown;
}
function FeeComparison({rows,columns,priceEventIds,selectedEventId,onOpen}) {
  if(!rows.length)return null;
  const triggers=rows.filter(row=>row.notes.length);
  return h('section',{className:styles.feeSection,'aria-labelledby':'proposal-fees-title'},
    h('div',{className:styles.topicHeader},h('h3',{id:'proposal-fees-title'},'Termination fees'),h('span',null,`${rows.length} draft exchanges`)),
    h('div',{className:styles.tableWrap,tabIndex:0,'aria-label':'Termination fee comparison table'},
      h('table',{className:`${styles.table} ${styles.feeTable}`},
        h('thead',null,h('tr',null,['Date / draft from',...columns.map(column=>column.label)].map(label=>h('th',{key:label},label)))),
        h('tbody',null,rows.map(row=>h('tr',rowAction(row,selectedEventId,()=>onOpen?.(row.event),(priceEventIds.has(row.event.id)?'proposal-fee-':'lawyer-event-')+row.event.id),
          h('th',{scope:'row'},h('time',null,row.event.date.label),h('strong',{className:styles.sender},row.party)),
          row.cells.map((cell,index)=>h('td',{key:index,'data-term-label':columns[index].label},
            cell.text?h(React.Fragment,null,cell.terms.map((term,index)=>h(SourceText,{key:index,term})),
              cell.prior&&h('small',{className:styles.previous},h('span',null,`Previously · ${cell.prior.date}`),cell.prior.text),
              cell.repeated&&h('small',{className:styles.samePosition},'Same stated position'))
              :h('span',{className:styles.emptyCell},'Not stated in this draft')))))))),
    triggers.length>0&&h('details',{className:styles.feeTriggers},h('summary',null,'Fee triggers'),
      triggers.map(row=>h('div',{key:row.event.id},h('strong',null,row.event.date.label),
        row.notes.map((term,index)=>h(SourceText,{key:index,term}))))));
}
function TopicHistory({topic,selectedEventId,onOpen,open}) {
  const rows=topic.rows.map(row=>{
    const comparison=row.prior&&h('details',{className:styles.priorPosition,
      onClick:event=>event.stopPropagation(),onKeyDown:event=>event.stopPropagation()},
      h('summary',null,row.sameWording?'Same wording as previous position':'Compare previous position',
        h('span',null,`${row.prior.event.date.label} · ${row.prior.party}`)),
      h('div',null,h('small',null,`Previous status: ${row.prior.status}`),
        row.prior.terms.map((term,index)=>h(SourceText,{key:index,term})),
        h('button',{type:'button',onClick:()=>onOpen?.(row.prior.event)},'Open previous detail')));
    return h('tr',rowAction(row,selectedEventId,()=>onOpen?.(row.event),`proposal-term-${topic.label}-${row.event.id}`),
      h('th',{scope:'row'},h('time',null,row.event.date.label),h('strong',{className:styles.sender},row.party)),
      h('td',{className:styles.positionStatus},row.status),
      h('td',null,row.terms.map((term,index)=>h(SourceText,{key:index,term})),comparison));
  });
  return h('details',{className:styles.topicHistory,open,'data-term-history':topic.label},
    h('summary',null,h('span',null,topic.label),h('small',null,`${topic.rows.length} stated ${topic.rows.length===1?'position':'positions'}`)),
    h('div',{className:styles.tableWrap,tabIndex:0,'aria-label':`${topic.label} history table`},
      h('table',{className:`${styles.table} ${styles.topicTable}`},
        h('thead',null,h('tr',null,['Date / party','Status','Stated position'].map(label=>h('th',{key:label},label)))),
        h('tbody',null,rows))));
}
function NonPriceTerms({review,selectedEventId,onOpen}) {
  return h('section',{'aria-label':'Non-price terms','data-proposal-section':'non-price'},
    h('p',{className:styles.readingNote},'Read down each column to follow a term. “Not stated” does not mean it was agreed or unchanged.'),
    h(FeeComparison,{rows:review.feeRows,columns:review.feeColumns,priceEventIds:new Set(review.priceRows.map(row=>row.event.id)),selectedEventId,onOpen}),
    review.topics.map((topic,index)=>h(TopicHistory,{key:topic.label,topic,selectedEventId,onOpen,open:index===0})),
    !review.feeRows.length&&!review.topics.length&&h('p',{className:styles.emptyCell},'No non-price terms are stated in the matching events.'));
}
function LawyerProposalHistory({events=[],contextEvents=events,dealEvents=null,selectedEventId=null,onOpen,loading=false,error=null,entries=new Map(),initialMode='price',dealName='',priceChart=null}){
  const [mode,setMode]=React.useState(initialMode==='non-price'?'non-price':'price');
  const [expandedEventId,setExpandedEventId]=React.useState(selectedEventId);
  React.useEffect(()=>{if(selectedEventId)setExpandedEventId(selectedEventId);},[selectedEventId]);
  const review=React.useMemo(()=>{
    const result=proposalTermReview(events,entries,contextEvents);
    const presented=row=>({...row,party:presentationPartyName(row.party,dealName),
      ...(row.prior?{prior:{...row.prior,party:presentationPartyName(row.prior.party,dealName)}}:{})});
    return {...result,priceRows:result.priceRows.map(presented),feeRows:result.feeRows.map(presented),
      topics:result.topics.map(topic=>({...topic,rows:topic.rows.map(presented)}))};
  },[events,entries,contextEvents,dealName]);
  const dealScopeEvents=Array.isArray(dealEvents)?dealEvents:contextEvents;
  const dealReview=React.useMemo(()=>proposalTermReview(dealScopeEvents,entries,dealScopeEvents),[dealScopeEvents,entries]);
  const showCvr=dealHasCvr(dealReview.proposalRows.length?dealReview.proposalRows:review.proposalRows,entries);
  return h('section',{className:styles.history,'aria-label':'Chronological proposal history','data-mode':mode},
    h('div',{className:styles.reviewToolbar},h('div',{className:styles.mode,role:'tablist','aria-label':'Proposal terms'},
      [['price','Price terms'],['non-price','Non-price terms']].map(([value,label])=>
        h('button',{type:'button',key:value,role:'tab',id:`proposal-tab-${value}`,'aria-selected':mode===value,'aria-controls':'proposal-review-tables',onClick:()=>setMode(value)},label))),
      h('span',null,'Select any row for detail and sources')),
    h('div',{id:'proposal-review-tables',className:styles.reviewSections,role:'tabpanel','aria-labelledby':`proposal-tab-${mode}`},
      mode!=='non-price'&&h(PriceTerms,{rows:review.priceRows,showCvr,selectedEventId:expandedEventId,
        onSelect:id=>setExpandedEventId(current=>current===id?null:id),onOpen}),
      mode!=='price'&&h(NonPriceTerms,{review,selectedEventId,onOpen}),
      mode==='price'&&priceChart&&h('details',{className:styles.priceChart},h('summary',null,'Price chart'),React.cloneElement(priceChart,{
        onOpen:id=>{setExpandedEventId(id);requestAnimationFrame(()=>document.getElementById('lawyer-event-'+id)?.scrollIntoView({block:'center',behavior:'smooth'}));}}))),
    loading&&h('p',{role:'status'},'Loading proposal terms…'),error&&h('p',{role:'alert'},error),
    !review.proposalRows.length&&!loading&&!error&&h('p',{role:'status'},'No matching proposals or indications.'));
}
module.exports={LawyerProposalHistory,proposalHistoryGroups,proposalHistoryPresentation,orderedConsiderationTerm,considerationBreakdown};
