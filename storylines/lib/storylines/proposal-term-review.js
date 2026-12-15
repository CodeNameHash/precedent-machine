'use strict';

const {eventTerms,structuredTerms,termText}=require('./negotiation-display');
const {inphiProposalContext}=require('./inphi-proposal-context');
const {separateProposalConditions}=require('./proposal-price-display');
const isConsideration=term=>/^(?:(?:initial|upfront|contingent) )?consideration$/i.test(term.label);
const isPriceContext=term=>/exchange ratio|average (?:closing )?share price|dollar amount of stock/i.test(termText(term));
const normal=text=>String(text||'').replace(/[’']/g,"'").replace(/\s+/g,' ').trim().toLowerCase();
const feeLabel=/^(Fiduciary fee|Regulatory fee|Shareholder rejection fee) · (.+)$/;

function proposingParty(event,entry) {
  return (event.card.party||entry?.party||event.card.parties?.join(' / ')
    ||event.card.attendees?.find(attendee=>attendee.role==='Board')?.name
    ||event.card.title.match(/^(.+?) (?:delivers|sends|states|proposes|requests|enter|execute|negotiate|discuss(?:es)?|speaks|calls|meets|authorises|directs|reviews)\b/i)?.[1]
    ||'Not stated').replace(/^representatives of /i,'');
}

function termTopic(term,event,proposal) {
  const text=termText(term),label=term.label||'';
  if(isConsideration(term)||isPriceContext(term)||feeLabel.test(label)||label==='Fee trigger')return null;
  if(/^Conditions?$/i.test(label))return 'Conditions';
  if(/standstill|employee non-solicitation/i.test(text))return 'NDA protections';
  if(/negotiation timetable|negotiations finalised|negotiations finalized/i.test(text))return 'Timetable';
  if(/(?:open|unresolved|outstanding) (?:issues|items|terms)|(?:regulatory (?:approval )?efforts|outside (?:termination )?date|debt financing efforts|non-executive employee compensation|compensation matters for non-executive)/i.test(text))return 'Open issues';
  if(/^Exclusivity$/i.test(label)||/exclusiv/i.test(text)&&/no exclusivity|sought|requested|proposed \d|could accept|enter exclusivity if|\bagreed\b|authoris|unless|until/i.test(text))return 'Exclusivity';
  if(/exclusivity agreement/i.test(event.card.title)&&/agreed not to solicit|through |until /i.test(text))return 'Exclusivity';
  if(/join(?:ing)? the .+?Board|Board seat|Board representation|Board membership|appoint an .+?director|chief executive officer.*Board/i.test(text))return 'Governance';
  if(/superior offer/i.test(text)&&/allow|preserv|consider/i.test(text))return 'Superior offers';
  if(/subject to .*diligence|subject to diligence/i.test(text))return 'Conditions';
  if(/fiduciary|termination fee|removed .+?fees|fee payable.*shareholders/i.test(text)) {
    return structuredTerms([term]).some(row=>feeLabel.test(row.label))?null:'Other fee terms';
  }
  if(proposal)return label==='Other term'||label==='Term'?'Other terms':label;
  return null;
}

function positionStatus(event,topic,terms) {
  const title=event.card.title,text=terms.map(termText).join(' ');
  if(event.card.kind==='nda'||/\b(?:enter|execute|sign)\b.*agreement/i.test(title))return 'Signed';
  if(topic==='Open issues')return 'Open';
  if(event.card.kind==='board')return /could accept|authoris|authoriz/i.test(text)?'Authorised':/directed|must allow|required|was to ensure|determined/i.test(text)?'Board direction':'Discussed';
  if(/states conditions/i.test(title))return 'Condition';
  if(/discuss|negotiat/i.test(title)&&!/draft/i.test(title))return 'Discussed';
  if(/draft/i.test(title))return 'Draft';
  return topic==='Exclusivity'&&!/\bproposed\b/i.test(text)?'Requested':'Proposed';
}

function uniqueTerms(terms) {
  const seen=new Set();
  return terms.filter(term=>{const key=normal(termText(term));if(!key||seen.has(key))return false;seen.add(key);return true;});
}

function nonPriceEventTerms(event,entry) {
  const inphi=inphiProposalContext(event);
  if(inphi!==null)return inphi;
  const eventRows=eventTerms(event,entry);
  const terms=[...eventRows,...eventRows.filter(isConsideration).flatMap(term=>separateProposalConditions(term).conditions),...(event.card.determinations||[])
    .filter(term=>term.record_ids?.length&&term.source_units?.length).map(term=>({...term,label:'Board direction'}))];
  return uniqueTerms(terms).filter(term=>normal(termText(term))!==normal(event.card.title));
}

function proposalTermReview(events=[],entries=new Map(),contextEvents=events) {
  const proposalRows=events.filter(event=>event.card.kind==='proposal'||entries.has(event.id)).map(event=>{
    const entry=entries.get(event.id),terms=eventTerms(event,entry);
    return {event,entry,terms,party:proposingParty(event,entry)};
  });
  const priceRows=proposalRows.filter(row=>row.terms.some(isConsideration));
  const feeRows=proposalRows.map(row=>({...row,structured:structuredTerms(row.terms)}))
    .filter(row=>row.structured.some(term=>feeLabel.test(term.label)));
  const labels=[...new Set(feeRows.flatMap(row=>row.structured.map(term=>term.label)))];
  const parties=[...new Set([...labels.filter(label=>label.startsWith('Fiduciary fee · ')),...labels]
    .map(label=>label.match(feeLabel)?.[2]).filter(party=>party&&party!=='each party'))];
  const definitions=[...parties.map(party=>({kind:'Fiduciary fee',party,label:`${party} fiduciary fee`})),
    ...['Regulatory fee','Shareholder rejection fee'].flatMap(kind=>parties.filter(party=>labels.includes(`${kind} · ${party}`))
      .map(party=>({kind,party,label:`${party} ${kind.toLowerCase()}`})))];
  if(!parties.length&&labels.includes('Fiduciary fee · each party'))definitions.push({kind:'Fiduciary fee',party:'each party',label:'Fiduciary fee · each party'});
  const lastPositions=new Map();
  const fees=feeRows.map(row=>({...row,cells:definitions.map((column,index)=>{
    const terms=uniqueTerms(row.structured.filter(term=>term.label===`${column.kind} · ${column.party}`
      ||column.kind==='Fiduciary fee'&&term.label==='Fiduciary fee · each party'));
    const text=terms.map(termText).join('; '),prior=lastPositions.get(index);
    if(text)lastPositions.set(index,{text,date:row.event.date.label,eventId:row.event.id});
    return {text,terms,prior:text&&prior&&normal(text)!==normal(prior.text)?prior:null,
      repeated:Boolean(text&&prior&&normal(text)===normal(prior.text))};
  }),notes:uniqueTerms(row.structured.filter(term=>term.label==='Fee trigger'))}));
  const topics=new Map(),proposalIds=new Set(proposalRows.map(row=>row.event.id));
  for(const event of contextEvents) {
    const entry=entries.get(event.id),proposal=proposalIds.has(event.id);
    const terms=nonPriceEventTerms(event,entry);
    const grouped=new Map();
    for(const term of terms) {
      if(!proposal&&(!term.record_ids?.length||!term.source_units?.length))continue;
      const topic=termTopic(term,event,proposal);
      if(!topic)continue;
      if(!grouped.has(topic))grouped.set(topic,[]);
      grouped.get(topic).push(term);
    }
    for(const [topic,items] of grouped) {
      if(!topics.has(topic))topics.set(topic,[]);
      topics.get(topic).push({event,party:proposingParty(event,entry),terms:items,status:positionStatus(event,topic,items)});
    }
  }
  const order=['Exclusivity','Governance','NDA protections','Superior offers','Timetable','Conditions','Open issues','Other terms'];
  return {proposalRows,priceRows,feeColumns:definitions,feeRows:fees,
    topics:[...topics].map(([label,rows])=>({label,rows:rows.map((row,index)=>{
      const prior=rows[index-1]||null;
      return {...row,prior,sameWording:Boolean(prior&&normal(row.terms.map(termText).join(' '))===normal(prior.terms.map(termText).join(' ')))};
    })})).sort((a,b)=>{
      const first=order.indexOf(a.label),second=order.indexOf(b.label);
      return (first<0?order.length:first)-(second<0?order.length:second);
    })};
}

module.exports={proposalTermReview,proposingParty,isConsideration,isPriceContext,termTopic};
