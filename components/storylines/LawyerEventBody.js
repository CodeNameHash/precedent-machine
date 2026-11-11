'use strict';

const React = require('react');
const h = React.createElement;
const {orderedConsiderationTerm,proposalDefinedName}=require('../../lib/storylines/proposal-consideration-order');
const {structuredTerms}=require('../../lib/storylines/negotiation-display');
const {informativePoints}=require('../../lib/storylines/event-card-copy');
const {presentationPartyName}=require('../../lib/storylines/presentation-party-name');
const {considerationBreakdown}=require('../../lib/storylines/consideration-breakdown');
const {proposalTotalChange,separateProposalConditions}=require('../../lib/storylines/proposal-price-display');
const {proposalDealValues}=require('../../lib/storylines/proposal-deal-value');
const {priceUnitLabel}=require('../../lib/storylines/price-unit-label');
const {ndaSummaryDisplay}=require('../../lib/storylines/nda-summary-display');

function fragmentSpace(left,right) {
  return !left||!right||/\s$/.test(left)||/^[\s,.;:!?)]/.test(right)?'':' ';
}

function EventIcon({kind}) {
  return h('svg', {viewBox:'0 0 24 24',fill:'none',stroke:'currentColor',strokeWidth:1.5,'aria-hidden':true},
    kind==='board' ? [h('path',{key:'table',d:'M6 13h12v7H6zM3 11h18'}),
      h('circle',{key:'left',cx:7,cy:5,r:2}),h('circle',{key:'right',cx:17,cy:5,r:2}),
      h('path',{key:'people',d:'M3 11V9h8v2m2 0V9h8v2'})]
      : h('path',{d:kind==='proposal'?'M5 3h14v18H5zM8 7h8M8 17h8M8 11h3m2 3h3':'M6 2h9l4 4v16H6zM14 2v5h5M9 11h7M9 14h7M9 18h4'}));
}
function attendeeLabel(person) {
  const clean=value=>(value||'').replace(/^(?:members|representatives) (?:of|from) (?:the )?/i,'').trim();
  let name=clean(person.name),role=clean(person.role);
  name=name.replace(/^Paul, Weiss, Rifkind, Wharton & Garrison LLP$/i,'Paul, Weiss');
  const normal=value=>value.replace(/^the /i,'').toLowerCase();
  if(normal(name)===normal(role)||/role not stated/i.test(role))role='';
  if(role&&normal(name).replace(/['’]s management team$/,' management')===normal(role))role='';
  if(/^(?:the )?board$/i.test(name)&&/board|directors/i.test(role)){name=role;role='';}
  if(/^board$/i.test(role)&&/board$/i.test(name))role='';
  return {name,role};
}
function Identity({kind,title,attendees,styles:s,onAttendee}) {
  return h('div',{className:s.identityB,'data-kind':kind},
    h('div',{className:s.identityHeading},kind!=='event'&&h(EventIcon,{kind}),h('strong',null,title)),
    attendees?.length>0&&h('div',{className:s.attendanceStrip},h('span',null,'ATTENDEES'),
      attendees.map((person,index)=>{
        const label=attendeeLabel(person);
        const content=h(React.Fragment,null,label.role&&h('small',null,label.role),label.name&&h('b',null,label.name));
        return onAttendee&&label.name?h('button',{type:'button',className:s.attendeeBadge,key:index,
          onClick:event=>{event.stopPropagation();onAttendee(label.name);},
          onKeyDown:event=>event.stopPropagation(),'aria-label':`Open advisers for ${label.name}`},content)
          :h('span',{className:s.attendeeBadge,key:index},content);
      })));
}
function Statement({item,styles:s}) {
  const premium=item.text.match(/approximately (\d+(?:\.\d+)?%) premium/i)?.[1];
  const stock=item.text.match(/fixed exchange ratio, covering approximately (\d+(?:\.\d+)?%) of consideration/i)?.[1];
  if(premium&&stock&&/could increase or decrease total deal value as Marvell.s share price changed/i.test(item.text))return h('div',termIdentity(item),
    h('dl',{className:s.conclusionFacts},h('div',null,h('dt',null,'Premium'),h('dd',null,'≈'+premium)),
      h('div',null,h('dt',null,'Stock component'),h('dd',null,'≈'+stock+' · value moves with Marvell shares'))),
    h('details',{className:s.fullConclusion,onClick:event=>event.stopPropagation()},h('summary',null,'Full conclusion'),h('p',null,item.text)));
  return h('div',null,item.lead&&h('small',{className:s.boardDirection},item.lead),
    item.condition?h('div',{className:s.boardCondition},h('strong',null,item.text),
      h('span',null,item.condition.operator),h('strong',null,item.condition.text))
      :h('strong',null,item.text));
}
function TermText({term,styles:s,badge,original=term,eventId,revision}) {
  return h(React.Fragment,null,term.prefix,fragmentSpace(term.prefix,term.emphasis),
    term.emphasis&&h('b',null,term.emphasis),fragmentSpace(term.emphasis||term.prefix,term.text),
    badge?h(require('./ConsiderationWord').ConsiderationWord,{original,rendered:term,badge,eventId,revision}):term.text,
    term.previous&&h('small',{className:s.previousValue},term.previous));
}
function termIdentity(term) {
  return {'data-record-ids':term.record_ids?.join(' '),'data-source-units':term.source_units?.join(',')};
}
function ProposalTerms({terms,styles:s,badge,eventId,revision,originalTerms=[]}) {
  terms=structuredTerms(terms);
  const consideration=term=>/^(?:(?:initial|upfront|contingent) )?consideration$/i.test(term.label);
  const condition=term=>/^conditions?$/i.test(term.label);
  const ordered=[...terms.filter(consideration),...terms.filter(term=>!consideration(term))];
  const conditions=ordered.filter(condition);
  const firstCondition=ordered.findIndex(condition);
  return h('dl',null,ordered.map((term,index)=>{
    if(condition(term)&&conditions.length>1){
      if(index!==firstCondition)return null;
      return h('div',{className:s.termRow,key:index},h('dt',null,'Conditions'),
        h('dd',null,h('ul',{className:s.proposalConditions},conditions.map((item,conditionIndex)=>
          h('li',{key:conditionIndex,...termIdentity(item)},h(TermText,{term:item,styles:s}))))));
    }
    return h('div',{className:s.termRow,key:index},h('dt',null,term.label.replace(/^Initial consideration$/i,'Upfront consideration')),
      h('dd',termIdentity(term),h(TermText,{term,styles:s,badge,eventId,revision,
        original:originalTerms.find(row=>row.record_ids?.join()===term.record_ids?.join())||term})));
  }));
}
const considerationTerm=term=>/^(?:(?:initial|upfront|contingent) )?consideration$/i.test(term.label);
function proposalSummary(term) {
  const text=[term?.prefix,term?.emphasis,term?.text].filter(Boolean).join(' ').replace(/\s+/g,' ').trim();
  if(/[$£€][\d,.]+\s*(?:million|billion|bn|m)\b/i.test(text)&&/milestone|royalt/i.test(text)
    &&!/\b(?:reported as|representing)\s+[$£€][\d,.]+\s+per\b/i.test(text))return {total:null,form:null,other:null,text};
  const combined=text.match(/((?:(?:up to|approximately)\s+)?\$[\d,.]+)\s+(?:in\s+)?cash\s+(?:plus|and|\+)\s+([\d.]+)\s+((?:[A-Z][\w.-]*\s+)?shares?)(\s+per\s+(?:[\w.-]+\s+)?share)?/i);
  if(combined)return {total:`${combined[1]} cash + ${combined[2]} ${combined[3]}`,form:combined[4]?.trim().replace(/^per/i,'Per')||'Cash + stock',
    other:text.replace(combined[0],'').replace(/^(?:The proposal contemplated acquiring|Proposed acquisition of) all outstanding \w+ shares for\s*/i,'').replace(/^[\s,;:.]+|[\s,;:.]+$/g,''),text};
  const exchange=text.match(/\b([\d.]+)\s+([A-Z][\w.-]*\s+shares?)\s+per\s+([A-Z][\w.-]*\s+share)/i);
  if(exchange&&!/\$[\d,.]+/.test(text))return {total:`${exchange[1]} ${exchange[2]}`,form:`Per ${exchange[3]}`,other:/removed references to a specific dollar amount/i.test(text)?'Stock dollar reference removed.':text.replace(exchange[0],'').replace(/^Revisions confirmed stock consideration of\s*/i,'').replace(/^[\s,;:.]+|[\s,;:.]+$/g,''),text};
  const parsed=considerationBreakdown(term);
  if(parsed.holderPrices)return {total:null,form:null,other:null,text};
  const bounded=!parsed.cvr&&/^(?:at or above|at or below|no less than|no more than|below|above|less than|more than|under|over|not exceeding|at least|at most|minimum|maximum|up to)\b/i.test(parsed.total||'')?parsed.total:null;
  const ranges=!parsed.cvr?[...text.matchAll(/[$£€]\s*\d[\d,.]*\s*(?:[-–—]|to)\s*[$£€]?\s*\d[\d,.]*(?:\s+(?:in\s+)?(?:cash|stock))?\s*(?:per\s+|\/\s*)(?:[\w’'-]+\s+)*?share\b/gi)]:[];
  if(ranges.length>1)return {total:text,form:null,other:null,text};
  const range=ranges[0]?.[0];
  const total=range||bounded||(!parsed.cvr&&parsed.total)||text.match(/(?:up to\s+|approximately\s+|approx\.\s+)?\$[\d,.]+(?:\s*(?:million|billion|bn|m)\b)?(?:\s*(?:\/|per\s+(?:[\w-]+\s+){0,2})share)?/i)?.[0]||null;
  const cash=text.match(/\$[\d,.]+\s+cash/i)?.[0],ratio=text.match(/fixed\s+([\d.]+)\s+exchange ratio/i)?.[1];
  if(cash&&ratio&&/^\$[\d,.]+ per \w+ share: \$[\d,.]+ cash plus stock valued at \$[\d,.]+ using a fixed [\d.]+ exchange ratio\.?$/i.test(text))return {total,form:`${cash} + ${ratio} shares`,other:`Fixed exchange ratio; ${text.match(/stock valued at (\$[\d,.]+)/i)?.[1]||''} stock value at proposal`.replace(/;  /,'; '),text};
  const form=text.match(/(?:\d+(?:\.\d+)?%\s+(?:in\s+)?(?:cash|stock)(?:\s+(?:and|\/)\s+\d+(?:\.\d+)?%\s+(?:in\s+)?(?:cash|stock))?|all-stock|in\s+(?:cash|stock))/i)?.[0]||null;
  const other=text.replace(total||'','').replace(form||'','').replace(/\b(?:consisting of|comprised of)\b\s*(?=[,;]|$)/gi,'')
    .replace(/Proposed acquisition of all outstanding [\w]+ Shares for\s*/i,'').replace(/for all outstanding [\w]+ Shares,?\s*payable\s*/i,'').replace(/,?\s*payable\s*[.,;]?/i,'')
    .replace(/^[\s,;:()\-]+|[\s,;:()\-]+$/g,'').replace(/^;\s*|\s*;$/g,'').trim();
  return {total,form,other,text};
}
function comparableProposalDelta(card,priorCard) {
  return proposalTotalChange((card.terms||[]).find(considerationTerm),(priorCard?.terms||[]).find(considerationTerm),'offer')?.replace('offer proposal','offer')||null;
}
function DealValueRow({terms,values,styles:s}) {
  const figures=proposalDealValues({terms,values});
  if(!figures.length)return null;
  return h('div',{className:s.termRow,'data-deal-value':true},h('dt',null,'Deal value'),h('dd',null,
    figures.map((figure,index)=>h(React.Fragment,{key:`${figure.basis}:${figure.amount}:${index}`},index>0&&'; ',
      h('span',{...termIdentity(figure)},figure.display)))));
}
function embeddedCondition(term){
  const condition=separateProposalConditions(term).conditions[0];
  if(condition)return condition.text;
  const value=[term?.prefix,term?.emphasis,term?.text].filter(Boolean).join(' ').replace(/\s+/g,' ').trim();
  const match=value.match(/\b(?:not\s+)?required\s+.+?(?:\.|$)/i);
  return match?.[0]?.trim()||null;
}
function ConsiderationPart({text,original,badge,eventId,revision}) {
  if(!text)return null;
  return badge&&text.split(badge.word).length===2?h(require('./ConsiderationWord').ConsiderationWord,
    {original,rendered:{...original,prefix:'',emphasis:'',text},badge,eventId,revision}):text;
}
function ConsiderationSummary({term,original=term,styles:s,badge,eventId,revision,delta}) {
  const summary=proposalSummary(term);
  const breakdown=considerationBreakdown(term);
  if(breakdown.total&&/^(?:below|above|less than|more than|under|over|not exceeding)\b/i.test(breakdown.total))summary.total=breakdown.total;
  const condition=embeddedCondition(term);
  if(breakdown.cvr&&!breakdown.upfront)return h('div',{className:s.proposalHero,...termIdentity(term)},
    h('strong',null,h(ConsiderationPart,{text:breakdown.full,original,badge,eventId,revision})));
  if(breakdown.cvr)return h('div',{className:s.proposalHero,...termIdentity(term)},
    h('div',null,
      h('dl',{className:s.considerationBreakdown},
        h('div',null,h('dt',null,breakdown.calculatedMaximum?'Calculated maximum':'Total'),h('dd',null,priceUnitLabel(breakdown.total)||'Not separately stated')),
        h('div',null,h('dt',null,'Upfront'),h('dd',null,priceUnitLabel(breakdown.upfront)||'Not separately stated')),
        h('div',null,h('dt',null,breakdown.contingentLabel||'CVR'),h('dd',null,breakdown.cvr)),
        breakdown.cvrDetail&&h('div',null,h('dt',null,'Milestones'),h('dd',null,breakdown.cvrDetail))),
      delta&&h('em',null,delta)));
  return h('div',{className:s.proposalHero,...termIdentity(term)},
    h('div',null,
      h('strong',null,h(ConsiderationPart,{text:summary.total?priceUnitLabel(summary.total):summary.text,original,badge,eventId,revision})),
      summary.form&&h('span',{className:s.considerationForm},' ',h(ConsiderationPart,{text:priceUnitLabel(summary.form),original,badge,eventId,revision})),
      summary.other&&!condition&&h('small',null,' ',h(ConsiderationPart,{text:summary.other,original,badge,eventId,revision}))),
    delta&&h('em',null,delta));
}
function LawyerEventBody({card,presentation,proposalEntry,eventId,styles:s,onAttendee,boardExpanded=false,priorCard=null,dealName=''}) {
  if(card.kind==='event'&&proposalEntry?.terms?.length)card={...card,kind:'proposal',partyLabel:'FROM',party:proposalEntry.party,terms:proposalEntry.terms,note:proposalEntry.note};
  const definedName=card.kind==='proposal'?proposalDefinedName(card,proposalEntry,eventId):null;
  if(card.kind==='nda'){const summary=ndaSummaryDisplay(card.standstill);return h('div',{className:`${s.unifiedB} ${s.horizontalCard} ${s.timelineCardBody}`},
    h(Identity,{kind:'nda',title:/\bamend/i.test(card.title)?'NDA amended':'NDA signed',styles:s}),
    h('div',{className:s.ndaBodyB},h('div',null,h('small',null,'PARTIES'),
      h('h3',null,card.parties.map(party=>presentationPartyName(party,dealName)).join(' ↔ '))),
    h('div',{className:s.quietStandstill},h('small',null,summary.label.toUpperCase()),h('span',null,summary.text))));}
  if(card.kind==='proposal') return h('div',{className:`${s.unifiedB} ${s.horizontalCard} ${s.timelineCardBody}`},
    h(Identity,{kind:'proposal',title:/preliminary non-binding proposal/i.test(card.title)?'First non-binding proposal':card.title,styles:s}),
    h('div',{className:`${s.offerC} ${s.proposalRowsB}`},
      h('div',{className:s.offerSummary,'data-proposal-summary':true},
        h('div',{className:s.termRow},h('dt',null,'From'),h('dd',{className:s.party,title:card.party},presentationPartyName(card.party?.replace(/^representatives of /i,''),dealName))),
        h(DealValueRow,{terms:card.terms,values:proposalEntry?.values,styles:s}),
        ...card.terms.filter(considerationTerm).map((term,index)=>{
          const breakdown=considerationBreakdown(term);
          const delta=index===0?comparableProposalDelta(card,priorCard):null;
          return h('div',{className:s.termRow,key:index},h('dt',null,breakdown.cvr||breakdown.holderPrices?'Consideration':'Total consideration'),h('dd',null,
            h(ConsiderationSummary,{term:orderedConsiderationTerm(term,proposalEntry?.values),original:term,styles:s,
              badge:proposalEntry?.consideration_badge,eventId,revision:proposalEntry?.reading_revision,delta})));
        }),
      definedName&&h('small',{className:s.revisionFootnote,'data-record-ids':definedName.record_ids.join(' '),
        'data-source-units':definedName.source_units.join(',')},`(${definedName.quoted_text})`)),
      (card.terms.some(term=>!considerationTerm(term))||card.terms.some(term=>embeddedCondition(term)))&&h(ProposalTerms,{terms:[
        ...card.terms.filter(term=>!considerationTerm(term)),
        ...(!card.terms.some(term=>/^conditions?$/i.test(term.label))?card.terms.filter(considerationTerm).map(term=>{
          const condition=embeddedCondition(term);return condition?{label:'Conditions',text:condition,record_ids:term.record_ids,source_units:term.source_units}:null;
        }).filter(Boolean):[])
      ],styles:s}),
      card.note&&h('p',{className:s.revisionFootnote},card.note)));
  if(card.kind==='board') {
    const subjects=card.subject?[{text:card.subject}]:presentation?.board_subjects||[];
    return h('div',{className:`${s.unifiedB} ${s.horizontalCard} ${s.timelineCardBody}`},
      h(Identity,{kind:'board',title:card.title,attendees:card.attendees,styles:s,onAttendee}),
      (subjects.length>0||card.determinations.length>0||card.assessment)&&h('details',{className:s.boardMore,open:boardExpanded||undefined},
        h('summary',{className:s.boardMoreCue,onClick:event=>event.stopPropagation()},'See more detail'),
        h('div',{className:s.unifiedBody},subjects.length>0&&h('div',{className:s.boardRowB},
          h('span',null,'Discussion points'),h('ul',{className:s.discussionList},subjects.map((row,index)=>
            h('li',{key:index,'data-source-units':row.source_units?.join(',')},h('strong',null,row.text))))),
        card.determinations.length>0&&h('div',{className:s.boardRowB},h('span',null,card.summary_label||'Decision and direction'),
          card.determinations.length>1
            ?h('ul',{className:s.determinationList},card.determinations.map((item,index)=>h('li',{key:index},h(Statement,{item,styles:s}))))
            :h(Statement,{item:card.determinations[0],styles:s})),
        card.assessment&&h('div',{className:`${s.boardRowB} ${s.boardAssessment}`},
          h('span',null,'Assessment'),h('p',null,card.assessment)))));
  }
  if(card.kind==='event') {
    const points=informativePoints(card);
    return h('div',{className:`${s.otherB} ${s.horizontalCard} ${s.timelineCardBody}`,'data-title-only':!points.length||undefined},
      h(Identity,{kind:'event',title:card.title,styles:s}),
      points.length>0&&h('div',{className:s.ordinaryEventPoints},points.map((point,index)=>h('p',{key:index},point.text))));
  }
  throw new Error('LAWYER_EVENT_KIND_UNSUPPORTED');
}
module.exports = {LawyerEventBody,ConsiderationSummary,DealValueRow,attendeeLabel,informativePoints,proposalSummary,comparableProposalDelta};
