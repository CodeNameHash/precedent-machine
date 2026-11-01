'use strict';
const React=require('react');
const styles=require('./LawyerProposalHistory.module.css');
const h=React.createElement;
const {orderedConsiderationTerm}=require('../../lib/storylines/proposal-consideration-order');
const {proposalSummary}=require('./LawyerEventBody');
const {ConsiderationWord}=require('./ConsiderationWord');
const {termText,communicatedCounterproposal,communicatedDraftPosition}=require('../../lib/storylines/negotiation-display');
const {proposalTermReview,isConsideration,isPriceContext}=require('../../lib/storylines/proposal-term-review');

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
    const parties=require('../../lib/storylines/lawyer-reading-views').individualParties(party);
    for(const individual of parties.length?parties:[party]){
      if(!groups.has(individual))groups.set(individual,{party:individual,events:[]});
      groups.get(individual).events.push(event);
    }
  }
  return [...groups.values()];
}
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
function considerationText(term) {
  return [term?.prefix,term?.emphasis,term?.text].filter(Boolean).join(' ').replace(/\s+/g,' ').trim();
}
function moneyToken(text) {
  const match=text?.match(/(?:approximately\s+|at least\s+|up to\s+)?(?:[$£€]\s*)?\d[\d,.]*(?:\s*(?:bn|billion|m|million))?/i);
  return match?.[0]?.replace(/\s+/g,' ').trim()||null;
}
function considerationBreakdown(term) {
  const text=considerationText(term);
  if(!text)return {upfront:null,cvr:null,total:null,cvrDetail:null,full:text};
  const cvrStart=text.search(/\b(?:non[- ]trad(?:e)?able\s+)?(?:CVR|contingent value right|right to (?:receive|up to)|contingent cash)\b/i);
  const before=cvrStart>=0?text.slice(0,cvrStart).replace(/\s*(?:plus|and|\+)\s*$/i,'').trim():text;
  const after=cvrStart>=0?text.slice(cvrStart).trim():'';
  const upfrontMatch=before.match(/(?:Per share:\s*)?(.+?)(?=\s+(?:plus|and|\+)\s*$|$)/i);
  let upfront=upfrontMatch?.[1]?.replace(/^Up to approximately\s+[$£€]?[\d,.]+\s*\/share:\s*/i,'')
    .replace(/^Up to\s+[$£€]?[\d,.]+\s+per\s+[^:]+:\s*/i,'').trim()||null;
  if(upfront&&!/[\d]/.test(upfront))upfront=null;
  const cvrAmount=after.match(/(?:for\s+|right to receive\s+)?((?:up to\s+)?(?:[$£€]\s*)?\d[\d,.]*(?:\s*(?:bn|billion|m|million))?(?:\s+(?:cash|stock))?)/i)?.[1]
    ||after.match(/((?:up to\s+)?(?:[$£€]\s*)?\d[\d,.]*\s+contingent cash)/i)?.[1]||null;
  const cvr=cvrAmount?.replace(/\s+/g,' ').trim()||null;
  const statedTotal=text.match(/^(Up to approximately\s+[$£€]?\d[\d,.]*\s*\/share)/i)?.[1]
    ||text.match(/\b(?:reported as|representing)\s+((?:[$£€]\s*)?\d[\d,.]*(?:\s+(?:cash|stock))?\s*(?:\/\s*(?:[\w’'-]+\s+)*share|per\s+(?:[\w’'-]+\s+)*share))/i)?.[1]
    ||(!cvrAmount?text.match(/((?:(?:up to|approximately)\s+)?(?:[$£€]\s*)?\d[\d,.]*(?:\s+(?:cash|stock))?\s*(?:\/\s*(?:[\w’'-]+\s+)*share|per\s+(?:[\w’'-]+\s+)*share))/i)?.[1]:null)
    ||(!cvrAmount?text.match(/((?:(?:up to|approximately)\s+)?(?:[$£€]\s*)?\d[\d,.]*\s*(?:bn|billion|m|million)\b)/i)?.[1]:null)||null;
  let total=statedTotal?.replace(/\s+/g,' ').trim()||null;
  if(!total&&upfront&&cvr&&(/\/(?:common\s+)?share|per\s+(?:[\w’'-]+\s+)*share/i.test(upfront)||/^Per share:/i.test(text))){
    const first=moneyToken(upfront),second=moneyToken(cvr);
    const currency=value=>value?.match(/[$£€]/)?.[0]||null;
    const amount=value=>Number(value?.replace(/[^\d.]/g,''));
    if(first&&second&&currency(first)&&currency(first)===currency(second)
      &&Number.isFinite(amount(first))&&Number.isFinite(amount(second))
      &&!/\b(?:bn|billion|m|million)\b/i.test(first+second))
      total=`Up to ${currency(first)}${(amount(first)+amount(second)).toFixed(2).replace(/\.00$/,'')} per share`;
  }
  let cvrDetail=after;
  if(cvrDetail&&cvr)cvrDetail=cvrDetail.replace(cvr,'')
    .replace(/^(?:non[- ]trad(?:e)?able\s+)?(?:CVR|contingent value right|right)(?:,?\s*a conditional payment right,?)?\s*(?:for\s*)?/i,'')
    .replace(/^[\s,;:.-]+|[\s,;:.-]+$/g,'').trim();
  if(cvrDetail&&!/milestone|deadline|condition|timely|payment form|clearance|approval/i.test(cvrDetail))cvrDetail=null;
  return {upfront,cvr,total,cvrDetail,full:text};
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
      h('div',null,h('strong',null,'Interest / price context'),priceContext.length
        ?priceContext.map((term,index)=>h(SourceText,{key:index,term}))
        :h('span',{className:styles.emptyCell},'No separate interest or price context stated.')),
      h('div',null,h('strong',null,'Non-price terms'),nonPrice.length
        ?nonPrice.map((term,index)=>h('div',{key:index,className:styles.inlineTerm},h('small',null,expandedTermLabel(term)),h(SourceText,{term})))
        :h('span',{className:styles.emptyCell},'No non-price term stated in this proposal.')),
      onOpen&&h('button',{type:'button',onClick:event=>{event.stopPropagation();onOpen(row.event);}},'Open detail and sources'))));
}
function PriceTerms({rows,selectedEventId,onSelect,onOpen}) {
  return h('section',{'aria-labelledby':'proposal-price-title','data-proposal-section':'price'},
    h('header',{className:styles.sectionHeader},h('h2',{id:'proposal-price-title'},'Price terms'),h('span',null,`${rows.length} proposals / revisions`)),
    h('div',{className:styles.tableWrap,tabIndex:0,'aria-label':'Price terms table'},h('table',{className:`${styles.table} ${styles.priceTable}`},
      h('colgroup',null,[125,70,145,190,190,180].map((width,index)=>h('col',{key:index,style:{width}}))),
      h('thead',null,h('tr',null,h('th',null,'Date'),h('th',null,'From'),h('th',null,'Party'),
        h('th',null,'Upfront consideration'),h('th',null,'CVR consideration'),h('th',null,'Total consideration'))),
      h('tbody',null,rows.flatMap((row,index)=>{
        const {event,entry,terms,party}=row,card=event.card;
        const originalPrimary=terms.find(isConsideration),primary=orderedConsiderationTerm(originalPrimary,entry?.values),summary=proposalSummary(primary);
        const priorTerm=rows[index-1]?.terms.find(isConsideration),delta=primary&&priorTerm?changeLabel(primary,priorTerm):null;
        const breakdown=considerationBreakdown(primary);
        const displayedUpfront=breakdown.cvr?breakdown.upfront:(summary.form||breakdown.upfront);
        const displayedTotal=breakdown.total;
        const part=text=>text&&entry?.consideration_badge&&text.split(entry.consideration_badge.word).length===2
          ?h(ConsiderationWord,{original:originalPrimary,rendered:{...originalPrimary,prefix:'',emphasis:'',text},badge:entry.consideration_badge,eventId:event.id,revision:entry.reading_revision}):text;
        const main=h('tr',rowAction(row,selectedEventId,onSelect,'lawyer-event-'+event.id),
          h('th',{scope:'row'},h('time',null,event.date.label)),h('td',{className:styles.fromLabel},'From'),
          h('td',{className:styles.party},party),
          h('td',{className:styles.considerationPart},h('strong',null,part(displayedUpfront)||h('span',{className:styles.emptyCell},'Not separately stated')),
            !breakdown.cvr&&breakdown.upfront&&displayedUpfront!==breakdown.upfront&&h('small',null,part(breakdown.upfront))),
          h('td',{className:styles.considerationPart},h('strong',null,part(breakdown.cvr)||h('span',{className:styles.emptyCell},'Not stated')),
            breakdown.cvrDetail&&h('small',{className:styles.componentDetail},part(breakdown.cvrDetail))),
          h('td',{className:styles.considerationPart},h('strong',null,part(displayedTotal)||h('span',{className:styles.emptyCell},'Not separately stated')),
            (delta||primary?.previous)&&h('small',{className:styles.previous},delta||primary.previous),
            !displayedTotal&&h('small',{className:styles.componentDetail},part(breakdown.full)),
            (entry?.note||card.note)&&h('small',{className:styles.componentDetail},part(entry?.note||card.note))));
        return selectedEventId===event.id?[main,h(InlineDetail,{key:`detail:${event.id}`,row,colSpan:6,onOpen})]:[main];
      })))),!rows.length&&h('p',{className:styles.emptyCell},'No price terms are stated in the matching events.'));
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
  return h('section',{'aria-labelledby':'proposal-non-price-title','data-proposal-section':'non-price'},
    h('header',{className:styles.sectionHeader},h('h2',{id:'proposal-non-price-title'},'Non-price terms')),
    h('p',{className:styles.readingNote},'Read down each column to follow a term. “Not stated” does not mean it was agreed or unchanged.'),
    h(FeeComparison,{rows:review.feeRows,columns:review.feeColumns,priceEventIds:new Set(review.priceRows.map(row=>row.event.id)),selectedEventId,onOpen}),
    review.topics.map((topic,index)=>h(TopicHistory,{key:topic.label,topic,selectedEventId,onOpen,open:index===0})),
    !review.feeRows.length&&!review.topics.length&&h('p',{className:styles.emptyCell},'No non-price terms are stated in the matching events.'));
}
function LawyerProposalHistory({events=[],contextEvents=events,selectedEventId=null,onOpen,loading=false,error=null,entries=new Map(),initialMode='both'}){
  const [mode,setMode]=React.useState(['price','non-price','both'].includes(initialMode)?initialMode:'both');
  const [expandedEventId,setExpandedEventId]=React.useState(selectedEventId);
  React.useEffect(()=>{if(selectedEventId)setExpandedEventId(selectedEventId);},[selectedEventId]);
  const review=React.useMemo(()=>proposalTermReview(events,entries,contextEvents),[events,entries,contextEvents]);
  return h('section',{className:styles.history,'aria-label':'Chronological proposal history','data-mode':mode},
    h('div',{className:styles.reviewToolbar},h('div',{className:styles.mode,role:'group','aria-label':'Terms to show'},
      [['price','Price terms'],['non-price','Non-price terms'],['both','Both']].map(([value,label])=>
        h('button',{type:'button',key:value,'aria-pressed':mode===value,'aria-controls':'proposal-review-tables',onClick:()=>setMode(value)},label))),
      h('span',null,'Select any row for detail and sources')),
    h('div',{id:'proposal-review-tables',className:styles.reviewSections},
      mode!=='non-price'&&h(PriceTerms,{rows:review.priceRows,selectedEventId:expandedEventId,
        onSelect:id=>setExpandedEventId(current=>current===id?null:id),onOpen}),
      mode!=='price'&&h(NonPriceTerms,{review,selectedEventId,onOpen})),
    loading&&h('p',{role:'status'},'Loading proposal terms…'),error&&h('p',{role:'alert'},error),
    !review.proposalRows.length&&!loading&&!error&&h('p',{role:'status'},'No matching proposals or indications.'));
}
module.exports={LawyerProposalHistory,proposalHistoryGroups,proposalHistoryPresentation,orderedConsiderationTerm,considerationBreakdown};
