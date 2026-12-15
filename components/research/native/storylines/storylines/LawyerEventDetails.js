'use strict';

const React=require('react');
const {compareProposalConsideration}=require('../../../../../storylines/lib/storylines/lawyer-proposal-comparison');
const {attendeeLabel,ConsiderationSummary,proposalSummary}=require('./LawyerEventBody');
const {communicatedCounterproposal}=require('../../../../../lib/research/native-storylines/lib/storylines/negotiation-display');
const {claimAttributions}=require('../../../../../storylines/lib/storylines/statement-attribution');
let h=React.createElement;
const GENERIC_TOPICS=new Set(['Discussion','Advice or opinion','Decision or direction','Term','Follow-up','After the event']);

const SECTION_TITLES={
  proposal:{discussion:'Proposal context',advice:'Advice and assessment',decisions:'Decisions and directions',follow_up:'Next steps'},
  board:{discussion:'Matters considered',advice:'Key reasons and advice',decisions:'Decisions and directions',terms:'Terms considered',follow_up:'Conditional next steps'},
  nda:{discussion:'Agreement context',terms:'Key provisions',advice:'Advice and assessment',decisions:'Decisions and directions',follow_up:'What followed'},
  event:{discussion:'Positions and discussion',advice:'Advice and assessment',decisions:'Decisions and directions',terms:'Terms and positions',follow_up:'Next steps'}
};
const SECTION_ORDER={proposal:['discussion','advice','decisions','follow_up'],board:['discussion','advice','decisions','terms','follow_up'],
  nda:['discussion','terms','advice','decisions','follow_up'],event:['discussion','advice','decisions','terms','follow_up']};

function withLabel(row,label=null) {return {...row,display_label:(label||(GENERIC_TOPICS.has(row.topic)?null:row.topic))?.replace(/^Initial consideration$/i,'Upfront consideration')||null};}
function section(key,title,rows,emphasis=false) {return {key,title,rows,emphasis};}
function sameIndices(left,right) {return JSON.stringify(left)===JSON.stringify(right);}

function relationshipPlan(event,preparedClaimIds) {
  const available=Object.values(event.detail).flat(),claimed=new Set();
  return event.related.map(link=>{
    const row=available.find(candidate=>!claimed.has(candidate.id)&&candidate.text===link.basis
      &&sameIndices(candidate.source_units,link.source_units));
    if(row)claimed.add(row.id);
    return {...link,record_id:row?.id||null,handled:Boolean(row&&preparedClaimIds.has(row.id))};
  });
}

function proposalSections(event,claimed) {
  const labels=new Map();
  for(const term of event.card.terms)for(const id of term.record_ids)if(!labels.has(id))labels.set(id,term.label);
  const terms=event.detail.terms.filter(row=>!claimed.has(row.id)).map(row=>withLabel(row,labels.get(row.id)));
  const used=new Set();
  const matching=(key,title,predicate)=>{
    const rows=terms.filter(row=>predicate(row.display_label));for(const row of rows)used.add(row.id);
    return section(key,title,rows);
  };
  const result=[
    matching('consideration','Consideration',label=>label==='Consideration'),
    matching('terms-and-conditions','Terms and conditions',label=>label!=='Consideration')
  ];
  for(const key of SECTION_ORDER.proposal)result.push(section(key,SECTION_TITLES.proposal[key],event.detail[key]
    .filter(row=>!claimed.has(row.id)).map(row=>withLabel(row)),key==='decisions'));
  return result.filter(group=>group.rows.length);
}

function buildEventDetailPlan(event,{preparedClaimIds=new Set()}={}) {
  const relationships=relationshipPlan(event,preparedClaimIds);
  const claimed=new Set([...preparedClaimIds,...relationships.map(link=>link.record_id).filter(Boolean)]);
  if(event.card.kind==='proposal')return {kind:'proposal',sections:proposalSections(event,claimed),relationships};
  const kind=event.card.kind,order=SECTION_ORDER[kind];
  if(!order)throw Error('LAWYER_EVENT_DETAIL_KIND_UNSUPPORTED');
  return {kind,relationships,sections:order.map(key=>section(key,SECTION_TITLES[kind][key],event.detail[key]
    .filter(row=>!claimed.has(row.id)).map(row=>withLabel(row)),key==='decisions')).filter(group=>group.rows.length)};
}

function relatedEventLabel(event,target,link) {
  return {CHANGES:'Changes',FOLLOWS:'Follows',SAME_SUBJECT:'Concerns the same subject as',RESPONDS_TO:'Responds to'}[link.relationship];
}

function DetailSection({group,styles:s,detailStyles:d={},inlineSource,adviceList,preparedDetail,dealName}) {
  return h('section',{key:group.key,'data-detail-section':group.key,className:group.emphasis?s.decisionsDetail:undefined},h('h3',null,group.title),
    ...group.rows.map(row=>h('div',{key:row.id,id:'lawyer-record-'+row.id,className:s.topicDetail},
      ...claimAttributions(preparedDetail,row.id,{dealLabel:dealName}).map(attribution=>h('p',{
        key:`${attribution.kind}:${attribution.actor}`,className:d.statementAttribution,'data-statement-attribution':attribution.kind},
        h('strong',null,attribution.label+': '),attribution.actor)),
      row.display_label&&h('h4',null,row.display_label),
      adviceList?.claim.claim_id===row.id&&adviceList.claim.text===row.text
        ?h(React.Fragment,null,h('h4',null,adviceList.heading),h('p',null,adviceList.introduction),
          h('ul',{'data-advice-list':true,style:{listStyleType:'disc',paddingInlineStart:'1.25rem'}},
            adviceList.items.map((text,index)=>h('li',{key:index},text))),
          h('details',null,h('summary',null,'Full description'),h('p',null,row.text)))
        :h('p',null,conditionalText(row.text,group.emphasis)),inlineSource(row.source_units,row.display_label||''))));
}
function ContingentSchedule({reviewed,styles:s,inlineSource}) {
  if(!reviewed)return null;
  const {schedule,claim}=reviewed;
  return h('section',{'data-detail-section':'contingent-schedule',id:'lawyer-record-'+claim.claim_id,className:s.topicDetail},
    h('h3',null,'Contingent payments per share'),
    h('ul',{style:{listStyleType:'disc',paddingInlineStart:'1.25rem'}},schedule.components.map((component,index)=>h('li',{key:index},
      `${component.currency}${component.amount} per share: ${component.label}`))),
    inlineSource(referenceSources(claim),'contingent payments'),
    h('details',{'data-schedule-description':true},h('summary',null,'Full description'),
      h('p',null,claim.text),h('p',null,schedule.formula)));
}
function conditionalText(text,enabled) {
  const lead=enabled&&text.match(/^(Unless|Only if)(?=\s)/i);
  return lead?[h('span',{'data-condition-lead':true,key:'condition'},lead[0]),text.slice(lead[0].length)]:text;
}

function proposalPartyLabel(proposal,card) {
  if(/\bdraft\b|merger agreement/i.test(card?.title||''))return 'Draft from';
  if(proposal?.origin?.is_bidder_proposal===true)return 'Bidder';
  if(proposal?.origin?.is_bidder_proposal===false)return 'Target counterproposal';
  return 'Proposing party';
}
function EventIdentity({event,proposal,styles:s,inlineSource}) {
  if(event.card.kind==='proposal')return h('section',{'data-detail-section':'proposal-origin'},h('h3',null,proposalPartyLabel(proposal,event.card)),
    h('p',null,event.card.party),inlineSource(event.card_sources.party,'proposal origin'));
  if(event.card.kind==='nda')return h('section',{'data-detail-section':'agreement-parties'},h('h3',null,'Parties'),
    h('p',null,event.card.parties.join(' / ')),inlineSource(event.card_sources.parties,'parties'));
  if(event.card.kind==='board'&&event.card.attendees.length)return h('section',{'data-detail-section':'attendees'},h('h3',null,'Attendees'),
    h('dl',{className:s.attendanceDetail},...event.card.attendees.map((person,index)=>{
      const label=attendeeLabel(person);
      return h('div',{key:index},h('dt',null,label.role||'Attendee'),
        h('dd',null,label.name||'Present',inlineSource(person.source_units,'attendee')));
    })));
  return null;
}

function RelatedEvents({event,events,links,styles:s,detailStyles:d,inlineSource,onJump}) {
  links=links.filter(link=>!link.handled);
  if(!links.length)return null;
  return h('section',{'data-detail-section':'related-events'},h('h3',null,'Related events'),...links.map((link,index)=>{
    const target=events.find(candidate=>candidate.id===link.event_id);
    return h('div',{key:index,id:link.record_id?'lawyer-record-'+link.record_id:undefined,className:s.topicDetail},
      target&&h('h4',null,h('button',{type:'button',className:s.related,onClick:()=>onJump(link.event_id)},
        [target.card.kind.toUpperCase(),target.date.label,target.card.title].join(' · '))),
      h('small',{className:d.action},relatedEventLabel(event,target,link)),h('p',null,link.basis),
      inlineSource(link.source_units,'this relationship'));
  }));
}

function referenceSources(value) {
  return [...new Set((value?.references||[]).flatMap(row=>row.source_indices||[]))].sort((a,b)=>a-b);
}
function statedField(value) {return value?.status==='STATED'&&typeof value.value==='string'&&value.value.trim()?value:null;}
function statedValue(value) {return value?.status==='STATED'?value:null;}
function displayValue(value) {
  if(Array.isArray(value))return value.join('; ');
  if(typeof value==='boolean')return value?'Yes':'No';
  return value===null||value===undefined?'':String(value);
}
function resultText(result) {
  if(result?.status!=='STATED'||result.amount===null||result.amount===undefined)return 'Not stated';
  const amount=result.unit==='PERCENT'?`${result.amount}%`:`${result.currency||''}${result.amount}`;
  const basis={PER_SHARE:' per share',AGGREGATE:' aggregate'}[result.basis]||'';
  return amount+basis;
}
function premiumBasis(value) {
  return {OTHER_COMPARISON_NOT_AN_OFFER_PRICE:'The compared value is not an offer price.',
    CONSIDERATION_COMPONENT_COMPARISON:'The comparison uses a consideration component.'}[value]||null;
}
function calculationLimit(value) {
  return {COMPARISON_AMOUNT_NOT_STATED:'A comparison amount is not stated.',
    INPUTS_STATED_NOT_RECALCULATED:'Saved inputs are stated. No new calculation was performed.'}[value]||null;
}

function adaptCombinedEventDetail(detail,eventId) {
  if(!detail||detail.schema!=='combined-event-detail/1'||detail.event?.event_id!==eventId)throw Error('COMBINED_EVENT_DETAIL_INVALID');
  const relationships=(detail.related_events||[]).map(row=>({event:row.event,event_id:row.event?.event_id,
    action_label:row.action_label,relationship:row.relationship,orders_events:row.orders_events,proof:row.proof}));
  const inboundRelationships=(detail.inbound_relationships||[]).map(row=>({...row,event_id:row.source_event_id}));
  const displayedClaims=[...(detail.nda?.standstill_claims||[]),
    ...(detail.documents?.histories||[]).flatMap(row=>[row.title_claim,...(row.claims||[])])].filter(Boolean);
  const relationshipClaimIds=new Set([...relationships,...inboundRelationships].map(row=>row.proof?.claim_id).concat(displayedClaims.map(row=>row.claim_id)).filter(Boolean));
  const common={board:detail.board,nda:detail.nda,negotiation:detail.negotiation,process:detail.process,
    documents:detail.documents,displayedClaims,relationships,inboundRelationships,relationshipClaimIds};
  if(!detail.proposal)return {...common,proposal:null};
  const proposal=detail.proposal;
  return {...common,
    proposal:{origin:proposal.origin,characterisation:proposal.characterisation,current:statedField(proposal.current?.consideration),
      prior_offers:(proposal.prior_offers||[]).map(row=>({event:row.event,consideration:statedField(row.consideration),
        terms_and_conditions:row.terms_and_conditions||[],proofs:row.proofs||[],basis:row.basis||[]})),
      terms_and_conditions:proposal.current?.terms_and_conditions||[],explicit_changes:proposal.explicit_changes||[],
      calculations:proposal.calculations||[],gaps:proposal.gaps||[],
      ...(proposal.reported_source_context?{reported_source_context:proposal.reported_source_context}: {})}};
}

function PreparedClaim({claim,styles:s,inlineSource}) {
  if(!claim)return null;
  return h('div',{id:'lawyer-record-'+claim.claim_id,className:s.topicDetail},h('p',null,claim.text),
    inlineSource(referenceSources(claim),'this statement'));
}
function PreparedField({label,field,styles:s,inlineSource}) {
  field=statedValue(field);if(!field)return null;
  const value=displayValue(field.value);if(!value)return null;
  return h('div',{className:s.topicDetail},h('h4',null,label),h('p',null,value),inlineSource(referenceSources(field),label.toLowerCase()));
}
function PreparedTerms({rows,styles:s,detailStyles:d,inlineSource}) {
  if(!rows?.length)return null;
  return h('section',{'data-detail-section':'prepared-terms',className:d.termsTable},h('h3',null,'Terms and conditions'),h('table',null,h('tbody',null,...rows.map((row,index)=>{
    const value=row.value||{};
    return h('tr',{key:row.references?.[0]?.record_ref?.record_id||index},
      h('th',{scope:'row'},value.subject||'Term'),h('td',null,value.disclosed_position&&h('p',null,value.disclosed_position),
      value.conditions?.length>0&&h('ul',null,value.conditions.map((item,itemIndex)=>h('li',{key:itemIndex},item))),
      !value.disclosed_position&&value.scheduled_end_at&&h('p',null,`Scheduled end: ${value.scheduled_end_at}`),
      inlineSource(referenceSources(row),'this term')));
  }))));
}
function PreparedCalculations({rows,styles:s,detailStyles:d,inlineSource,title}) {
  if(!rows?.length)return null;
  return h('section',{'data-detail-section':'prepared-calculations'},h('h3',null,
    title||(rows.every(row=>row.result?.origin==='SOURCE_REPORTED')?'Source-reported calculations':'Calculation detail')),
    ...rows.map((row,index)=>row.reported_result?.status==='SOURCE_REPORTED'
      ?h('div',{key:row.references?.[0]?.record_ref?.record_id||index,className:`${s.topicDetail} ${d.calculation||''}`},
        h('small',null,'Reported'),h('p',null,row.reported_result.text),inlineSource(referenceSources(row),'this reported result'),
        h('details',null,h('summary',null,'Source detail'),
          row.inputs?.length>0&&h('ul',null,row.inputs.map((input,i)=>h('li',{key:i},
            `${input.label}: ${input.amount===null||input.amount===undefined?'amount not stated':`${input.currency||''}${input.amount}`}`,
            h('small',null,[input.input_role,input.unit,input.basis,input.origin].filter(Boolean).map(calculationMetadata).join(' · '))))),
          calculationLimit(row.basis_status)&&h('p',null,calculationLimit(row.basis_status)),
          h('p',null,row.formula===null?'Formula not stated.':`Formula: ${displayValue(row.formula)}`),
          row.conversion_formula&&h('p',null,'Conversion formula: ',displayValue(row.conversion_formula)),
          row.conversion_inputs?.length>0&&h('p',null,'Conversion inputs: ',displayValue(row.conversion_inputs)),
          h('p',null,'No new calculation was performed.')))
      :h('div',{key:row.references?.[0]?.record_ref?.record_id||index,className:`${s.topicDetail} ${d.calculation||''}`},
      h('h4',null,row.subject),h('dl',{className:s.attendanceDetail},
        h('div',null,h('dt',null,row.reported_result?.status==='SOURCE_REPORTED'?'Source-reported result':'Result'),h('dd',null,row.reported_result?.status==='SOURCE_REPORTED'?row.reported_result.text:resultText(row.result))),
        row.result?.origin&&h('div',null,h('dt',null,'Result basis'),h('dd',null,calculationMetadata(row.result.origin))),
        row.calculation_kind==='PREMIUM'&&h('div',null,h('dt',null,'Comparison type'),h('dd',null,premiumBasis(row.premium_basis_kind)||'Premium basis stated in the source.'))),
      row.inputs?.length>0&&h('ul',null,row.inputs.map((input,inputIndex)=>h('li',{key:inputIndex},
        `${input.label}: ${input.amount===null||input.amount===undefined?'amount not stated':`${input.currency||''}${input.amount}`}`,
        h('small',null,[input.input_role,input.unit,input.basis,input.origin].filter(Boolean).map(calculationMetadata).join(' · '))))),
      row.formula&&h('p',null,'Formula: ',displayValue(row.formula)),
      row.conversion_formula&&h('p',null,'Conversion formula: ',displayValue(row.conversion_formula)),
      row.conversion_inputs?.length>0&&h('div',null,h('h5',null,'Conversion inputs'),h('ul',null,
        ...row.conversion_inputs.map((input,index)=>h('li',{key:index},typeof input==='object'
          ?Object.entries(input).map(([key,value])=>`${calculationMetadata(key)}: ${displayValue(value)}`).join('; '):displayValue(input))))),
      calculationLimit(row.basis_status)&&h('p',null,calculationLimit(row.basis_status)),
      row.calculation_kind==='PREMIUM'&&row.formula===null&&h('p',null,'Formula not stated.'),
      row.new_calculation_performed===false&&row.basis_status!=='INPUTS_STATED_NOT_RECALCULATED'
        &&h('p',null,'No new calculation was performed.'),inlineSource(referenceSources(row),'this calculation'))));
}
function calculationMetadata(value) {
  return String(value).toLowerCase().replaceAll('_',' ');
}
function PreparedProposal({proposal,styles:s,detailStyles:d,inlineSource,onJump}) {
  if(!proposal)return null;
  const bidder=proposal.origin?.is_bidder_proposal===true;
  const current=proposal.current;
  return h(React.Fragment,null,
    proposal.origin?.actor&&h('section',{'data-detail-section':'prepared-origin'},h('h3',null,proposalPartyLabel(proposal)),
      h('p',null,proposal.origin.actor),inlineSource(referenceSources(proposal.origin),'proposal origin')),
    current&&h('section',{'data-detail-section':'prepared-current',className:d.current},h('h3',null,bidder?'Current consideration':'Disclosed position'),
      h('p',null,current.value),inlineSource(referenceSources(current),bidder?'current consideration':'disclosed position')),
    PreparedField({label:'Proposal status',field:proposal.characterisation,styles:s,inlineSource}),
    PreparedTerms({rows:proposal.terms_and_conditions,styles:s,detailStyles:d,inlineSource}),
    proposal.prior_offers.length>0&&h('section',{'data-detail-section':'prepared-priors'},h('h3',null,'Explicitly linked prior proposals'),
      ...proposal.prior_offers.map((row,index)=>h('div',{key:row.event.event_id,className:`${s.topicDetail} ${d.prior||''}`},
        h('h4',null,[row.event.date?.label,row.event.display_title?.text||row.event.title].filter(Boolean).join(': ')),
        row.consideration&&h('p',null,row.consideration.value),row.consideration&&inlineSource(referenceSources(row.consideration),'prior consideration'),
        row.terms_and_conditions.length>0&&h('div',{'data-detail-section':'prior-terms'},...row.terms_and_conditions.map((term,termIndex)=>h('div',{key:termIndex},
          term.value?.subject&&h('h5',null,term.value.subject),term.value?.disclosed_position&&h('p',null,term.value.disclosed_position),
          term.value?.conditions?.length>0&&h('ul',null,...term.value.conditions.map((text,itemIndex)=>h('li',{key:itemIndex},text))),
          term.value?.scheduled_end_at&&h('p',null,`Scheduled end: ${term.value.scheduled_end_at}`),inlineSource(referenceSources(term),'prior term')))),
        ...row.proofs.filter(proof=>!proof.claim_id).map((proof,proofIndex)=>h('div',{key:proof.references?.[0]?.record_ref?.record_id||proofIndex},
          proof.value?.description&&h('p',null,proof.value.description),inlineSource(referenceSources(proof),'comparison evidence'))),
        h('button',{type:'button',className:s.related,onClick:()=>onJump(row.event.event_id)},'Open linked proposal')))),
    proposal.explicit_changes.length>0&&h('section',{'data-detail-section':'prepared-changes'},h('h3',null,'Source-stated changes'),
      ...proposal.explicit_changes.map((row,index)=>h('div',{key:row.references?.[0]?.record_ref?.record_id||index,className:`${s.topicDetail} ${d.change||''}`},
        h('p',null,row.value?.description),
        inlineSource(referenceSources(row),'source-stated change')))),
    PreparedCalculations({rows:proposal.calculations,styles:s,detailStyles:d,inlineSource}));
}
function PreparedTypedStates({prepared,styles:s,detailStyles:d,inlineSource}) {
  const exclusivity=prepared.process?.exclusivity||[];
  return h(React.Fragment,null,
    exclusivity.length>0&&h('section',{'data-detail-section':'prepared-exclusivity'},h('h3',null,'Exclusivity status'),
      ...exclusivity.map((row,index)=>h('div',{key:row.references?.[0]?.record_ref?.record_id||index,className:s.topicDetail},
        h('h4',null,displayValue(row.action_state?.value).replaceAll('_',' ').toLowerCase()),
        row.value.scheduled_end_at&&h('p',null,`Scheduled end: ${row.value.scheduled_end_at}`),
        row.value.proposed_scheduled_end_at&&h('p',null,`Proposed end: ${row.value.proposed_scheduled_end_at}`),
        row.value.actual_end_at&&h('p',null,`Actual end: ${row.value.actual_end_at}`),
        inlineSource(referenceSources(row),'exclusivity status')))),
    PreparedCalculations({rows:prepared.board?.calculations||[],styles:s,detailStyles:d,inlineSource}));
}
function PreparedDocuments({documents,nda,proposal=false,extraTerms=[],collapsedClaims=[],conditionSummary=null,requestIntervals=[],relationshipClaimIds,styles:s,detailStyles:d={},inlineSource,topicAffordance}) {
  if(!documents)return null;
  const rendered=new Set(relationshipClaimIds);
  const claimOnce=claim=>{
    if(!claim||rendered.has(claim.claim_id))return null;
    rendered.add(claim.claim_id);
    const interval=requestIntervals.find(row=>row.claim_ids.includes(claim.claim_id));
    return h(React.Fragment,null,PreparedClaim({claim,styles:s,inlineSource}),topicAffordance?.(claim.claim_id),interval&&h('small',{
      'data-request-calendar-days':interval.calendar_days,title:interval.qualification},
      `${interval.calendar_days} calendar days. Calculated from request date, not an agreed term.`));
  };
  if(proposal)return (documents.histories?.length>0||extraTerms.length>0)&&h('section',{
    'data-detail-section':'terms-and-conditions',className:d.termsTable},h('h3',null,'Terms and conditions'),
    h('table',null,h('tbody',null,
      ...documents.histories.map((row,index)=>h('tr',{key:index},h('th',{scope:'row'},
        row.title_claim&&!rendered.has(row.title_claim.claim_id)
          ?(rendered.add(row.title_claim.claim_id),h('div',{id:'lawyer-record-'+row.title_claim.claim_id},
            h('h4',null,row.title_claim.text),inlineSource(referenceSources(row.title_claim),'document')))
          :!row.title_claim&&row.title||'Term'),h('td',null,...row.claims.map(claimOnce)))),
      conditionSummary&&h('tr',{'data-reviewed-cvr-condition':true},h('th',{scope:'row'},'CVR conditions'),
        h('td',null,conditionSummary.condition_text,inlineSource(conditionSummary.condition_sources,'CVR conditions'))),
      ...extraTerms.filter(row=>!rendered.has(row.id)).map(row=>h('tr',{key:row.id},
        h('th',{scope:'row'},row.display_label||'Term'),h('td',null,
          claimOnce({claim_id:row.id,text:row.text,references:[{source_indices:row.source_units}]})))))),
    collapsedClaims.length>0&&h('details',{'data-proposal-full-description':true},h('summary',null,'Full description'),
      ...collapsedClaims.map(claim=>PreparedClaim({claim,styles:s,inlineSource}))));
  const standstill=nda?.standstill_claims?.map(claimOnce).filter(Boolean)||[];
  const histories=(documents.histories||[]).map((row,index)=>{
    const title=row.title_claim&&!rendered.has(row.title_claim.claim_id)
          ?(rendered.add(row.title_claim.claim_id),h('div',{id:'lawyer-record-'+row.title_claim.claim_id},
            h('h4',null,row.title_claim.text),inlineSource(referenceSources(row.title_claim),'document')))
          :!row.title_claim&&row.title&&h('h4',null,row.title);
    const claims=row.claims.map(claimOnce).filter(Boolean);
    return title||claims.length?h('div',{key:row.identity?.record_ref?.record_id||index,className:s.topicDetail},title,...claims):null;
  }).filter(Boolean);
  const extra=extraTerms.map(row=>claimOnce({claim_id:row.id,text:row.text,references:[{source_indices:row.source_units}]})).filter(Boolean);
  return h(React.Fragment,null,
    standstill.length>0&&h('section',{'data-detail-section':'prepared-standstill'},h('h3',null,'Standstill provisions'),...standstill),
    (histories.length>0||extra.length>0)&&h('section',{'data-detail-section':'prepared-document-history'},
      h('h3',null,nda?'Agreement provisions':'Document history'),...histories,...extra));
}
function PreparedRelationships({relationships,styles:s,detailStyles:d,inlineSource,onJump,title='Related events'}) {
  if(!relationships.length)return null;
  const groups=new Map();
  for(const row of relationships){const id=row.proof?.claim_id;if(!id)continue;if(!groups.has(id))groups.set(id,[]);groups.get(id).push(row);}
  return h('section',{'data-detail-section':title==='Referenced by'?'prepared-inbound':title==='Related events'?'prepared-related':'proposal-changes'},h('h3',null,title),...[...groups.values()].map(rows=>{
    const row=rows[0];
    return h('div',{key:row.proof.claim_id,id:'lawyer-record-'+row.proof.claim_id,
      className:`${s.topicDetail} ${d.relationship||''}`},
      ...rows.map((target,index)=>target.event_id&&h('div',{key:index},
        h('h4',null,h('button',{type:'button',className:s.related,onClick:()=>onJump(target.event_id)},
          [eventKindLabel(target.event?.kind),target.event?.date?.label,target.event?.display_title?.text||target.event?.title].filter(Boolean).join(' · '))),
        h('small',{className:d.action},title==='Referenced by'?`${target.action_label} this event`:target.action_label))),h('p',null,row.proof.text),
      inlineSource(referenceSources(row.proof),'this relationship'));}));
}

function eventKindLabel(kind) {
  return {BOARD:'Board meeting',PROPOSAL:'Proposal',NDA:'NDA',EVENT:'Event'}[kind]||kind;
}

function cardClaimIds(event,preparedDetail) {
  const summaryIds=new Set([...(event.card.terms||[]),...(event.card.points||[]),...(event.card.determinations||[])]
    .flatMap(row=>row.record_ids||[]));
  const rows=Object.values(event.detail).flat(),ids=new Set();
  const title=preparedDetail?.event?.display_title;
  const titleId=title?.owner_event_id===event.id&&title.placement?.claim_id===title.claim_id
    &&title.placement.detail_section==='discussion'&&title.placement.card_role==='NONE'
    &&title.status==='PROPOSED_SOURCE_BOUND_CLAIM'
    &&event.detail.discussion.some(row=>row.id===title.claim_id&&row.text===title.text
      &&sameIndices(row.source_units,referenceSources(title)))?title.claim_id:null;
  for(const row of rows)if(row.id===titleId||row.text===event.card.title||row.text===event.card.standstill
    ||(summaryIds.has(row.id)&&rows.some(other=>other.id!==row.id&&!summaryIds.has(other.id)&&other.text.includes(row.text))))ids.add(row.id);
  return ids;
}

function summaryConsiderationDelta(event,prior) {
  if(!event||!prior||event.card.kind!=='proposal'||prior.card.kind!=='proposal'||event.card.party!==prior.card.party)return null;
  const currentTerm=event.card.terms.find(term=>term.label==='Consideration'),priorTerm=prior.card.terms.find(term=>term.label==='Consideration');
  const amount=term=>proposalSummary(term).total?.match(/^\$([\d,.]+) per (?:\w+ )?share$/i)?.[1];
  const current=amount(currentTerm),previous=amount(priorTerm);
  if(!current||!previous)return null;
  const value=Number(current.replace(/,/g,''))-Number(previous.replace(/,/g,''));
  return Number.isFinite(value)?{value,source_units:[...new Set([...(currentTerm.source_units||[]),...(priorTerm.source_units||[])])]}:null;
}

function ProposalDelta({comparison,event,events,detailStyles:d,inlineSource,onJump}) {
  if(!comparison?.prior_event)return null;
  const prior=comparison.prior_event;
  const date=/^\d{4}-\d{2}-\d{2}$/.test(prior.date?.start||'')
    ?Number(prior.date.start.slice(5,7))+'/'+Number(prior.date.start.slice(8,10)):displayDate(prior.date?.label);
  const components=comparison.components||[];
  const deltas=[comparison.offered_price,comparison.nominal_maximum,...(!components.some(row=>row.kind==='CASH')?[comparison.upfront]:[])].filter(Boolean);
  const rows=[...deltas.map(delta=>({label:delta.metric==='OFFERED_PRICE'?'Offer price':delta.metric==='UPFRONT'?'Upfront':'Total',current:delta.current,delta})),
    ...components.map(row=>({...row,label:row.kind==='CASH'?'Cash':'CVR'}))];
  const savedDelta=!rows.length&&summaryConsiderationDelta(event,events?.find(row=>row.id===(prior.event_id||prior.id)));
  const money=value=>value.currency+Number(value.amount).toLocaleString('en-US',{maximumFractionDigits:4});
  const amount=value=>(value.qualifier.includes('APPROXIMATE')?'Approx. ':'')+
    (value.qualifier.includes('UP_TO')?'Up to ':'')+money(value);
  return h('div',{className:d.proposalDelta,'data-detail-section':'prior-bid-delta'},
    rows.length>0&&h('table',{className:d.comparisonTable,'aria-label':'Consideration and calculated change versus the prior disclosed proposal'},
      h('tbody',null,...rows.map(row=>h('tr',{key:row.label},
        h('th',{scope:'row'},row.label),h('td',null,h('strong',null,amount(row.current))),
        h('td',null,h('button',{type:'button',className:d.comparisonLink,
          title:'Calculated change per share versus the prior disclosed proposal from '+displayDate(prior.date?.label),onClick:()=>onJump(prior.event_id||prior.id)},
          row.delta?h(React.Fragment,null,h('span',{className:d.calculatedValue,'data-calculated-value':true},row.delta.approximate?'≈ ':'',row.delta.value===0?'Unchanged':
            (row.delta.value>0?'↑ ':'↓ ')+money({...row.delta,amount:Math.abs(row.delta.value)})),
            ' vs '+date+' proposal'):'No comparable amount in '+date+' proposal'),
          inlineSource([...new Set([...(row.delta?.source_indices||row.current.source_indices),
            ...referenceSources(comparison.prior_consideration)])].sort((a,b)=>a-b),'current and prior proposal')))))),
    savedDelta&&h('button',{type:'button',className:d.comparisonLink,onClick:()=>onJump(prior.event_id||prior.id)},
      h('strong',{'data-calculated-value':true},`${savedDelta.value>=0?'+':'−'}$${Math.abs(savedDelta.value).toFixed(2)} per share`),` vs ${date} proposal`,
      inlineSource(savedDelta.source_units,'current and prior consideration')),
    !rows.length&&!savedDelta&&h(React.Fragment,null,h('button',{type:'button',className:d.historyTitle,onClick:()=>onJump(prior.event_id||prior.id)},
      'Compare with '+date+' proposal'),h('small',null,comparison.prior_consideration?.value||'Open the prior bid to compare its terms.',
      ' A numeric change is not available from the comparable saved amounts.')));
}

function displayDate(label) {
  return /^\d{4}-\d{2}-\d{2}$/.test(label||'')
    ?new Intl.DateTimeFormat('en-GB',{day:'numeric',month:'short',year:'numeric',timeZone:'UTC'}).format(new Date(label+'T00:00:00Z')):label;
}

function ProposalComparison({event,events,proposal,claims,comparison,termsSection,expandedClaimIds=[],styles:s,detailStyles:d,inlineSource,onJump,considerationAffordance}) {
  if(!proposal)return null;
  const hasTable=Boolean(comparison?.prior_event&&(comparison.offered_price||comparison.nominal_maximum||comparison.upfront||comparison.components?.length));
  return h('section',{'data-detail-section':'proposal-comparison',className:`${s.offerC} ${s.proposalRowsB} ${d.proposalCard||''}`},
    h('header',{'data-detail-section':'proposal-origin'},
      h('span',null,proposalPartyLabel(proposal,event.card)),h('div',null,h('strong',{className:s.party},proposal.origin?.actor||event.card.party),
        inlineSource(proposal.origin?.actor?referenceSources(proposal.origin):event.card_sources.party,'proposal party'))),
    claims.length>0&&h('section',{className:d.considerationBlock,'data-detail-section':'proposal-consideration'},
      h('h3',null,'Consideration',considerationAffordance&&h('span',{style:{marginInlineStart:'0.5rem'}},considerationAffordance()),...(hasTable?claims.filter(row=>!expandedClaimIds.includes(row.id)):[]).map(row=>h('span',{
        key:row.id,id:'lawyer-record-'+row.id,'data-condensed-claim':true}))),
      ...(!hasTable?claims:[]).map(row=>h('div',{key:row.id,className:d.considerationStatement},
        h(ConsiderationSummary,{term:{label:'Consideration',text:row.text,record_ids:[row.id],source_units:row.source_units},styles:s}),
        h('details',null,h('summary',null,'Full consideration wording'),
          PreparedClaim({claim:{claim_id:row.id,text:row.text,references:[{source_indices:row.source_units}]},styles:s,inlineSource})))),
      ProposalDelta({comparison,event,events,detailStyles:d,inlineSource,onJump})),
    termsSection,
    h('dl',null,
      ...proposal.prior_offers.map(row=>h('div',{key:row.event.event_id,className:s.termRow},
        h('dt',null,'Prior proposal',h('small',{className:d.priorDate},row.event.date?.label)),
        h('dd',null,row.consideration&&h('details',{'data-detail-section':'prior-consideration'},h('summary',null,'Show earlier consideration'),
          h('p',null,row.consideration.value),inlineSource(referenceSources(row.consideration),'earlier consideration')),
        h('button',{type:'button',className:s.related,onClick:()=>onJump(row.event.event_id)},'Open prior proposal'))))));
}

function SupplementaryTypedDetail({prepared,styles:s,detailStyles:d,inlineSource,onJump}) {
  const hasContent=(prepared.process?.exclusivity||[]).length>0
    ||(prepared.board?.calculations||[]).length>0||(prepared.documents?.signings||[]).length>0;
  if(!hasContent)return null;
  return h('details',{'data-detail-section':'supplementary-typed'},h('summary',null,'Supporting record detail'),
    PreparedProposal({proposal:prepared.proposal?{...prepared.proposal,calculations:prepared.proposal.calculations.filter(row=>!isVisiblePremium(row))}:null,
      styles:s,detailStyles:d,inlineSource,onJump}),
    PreparedTypedStates({prepared,styles:s,detailStyles:d,inlineSource}),
    prepared.documents?.signings?.length>0&&h('section',{'data-detail-section':'prepared-signings'},h('h3',null,'Document signing'),
      ...prepared.documents.signings.map((row,index)=>h('div',{key:index},...Object.entries(row.fields).map(([name,field])=>
        PreparedField({label:{agreement_name:'Agreement',parties:'Parties',signing_date:'Signing date',relative_time:'Timing',conditions:'Conditions'}[name]||name,
          field,styles:s,inlineSource}))))));
}

function BidHistory({event,styles:s,detailStyles:d,inlineSource,onJump}) {
  const history=event.bidHistory;
  if(!history?.events?.length)return null;
  return h('section',{'data-detail-section':'bid-history'},h('h3',null,history.party+' bid history'),
    h('ol',{className:d.bidHistory},...history.events.map(row=>{
      const proposal=row.card.kind==='proposal',board=row.card.kind==='board';
      const points=proposal?row.card.terms:board?row.card.determinations:row.card.points;
      const title=proposal&&!row.card.title.toLowerCase().startsWith(row.card.party.toLowerCase())
        ?row.card.party+' · '+row.card.title:row.card.title;
      return h('li',{key:row.id,'data-history-event':row.id,'aria-current':row.id===event.id?'step':undefined},
        h('div',{className:d.historyDate},displayDate(row.date.label),row.id===event.id&&h('small',null,'Selected proposal')),
        h('div',{className:d.historyBody},h('button',{type:'button',className:d.historyTitle,onClick:()=>onJump(row.id)},
          board?'Board discussion':title,h('span',{'aria-hidden':true},' →')),
          ...points.filter((point,index)=>proposal?point.label==='Consideration':!board||index===0).map((point,index)=>h('p',{key:index},point.text)),
          board&&points.length>1&&h('details',null,h('summary',null,'Further discussion and directions'),
            h('ul',null,...points.slice(1).map((point,index)=>h('li',{key:index},point.text)))),
          proposal&&points.some(point=>point.label!=='Consideration')&&h('details',null,h('summary',null,'Terms and conditions'),
            h('dl',null,...points.filter(point=>point.label!=='Consideration').map((point,index)=>h('div',{key:index},
              h('dt',null,point.label),h('dd',null,point.text))))),
          inlineSource([...new Set([...(row.card_sources?.title||[]),...points.flatMap(point=>point.source_units||[])])],'this event')));
    })));
}

function isVisiblePremium(row) {
  return row.calculation_kind==='PREMIUM'&&row.result?.status==='STATED';
}

function ReportedValuations({rows,eventId,events,styles:s,inlineSource}) {
  const reported=rows.flatMap(row=>{
    const association=row.display_association,result=row.result;
    if(association?.purpose!=='REPORTED_VALUATION_PROPOSAL_DISPLAY_ONLY'||!association.valuation_proof_id
      ||association.proposal_event_id!==eventId||result?.status!=='STATED'||result.origin!=='SOURCE_REPORTED'
      ||result.unit!=='MONEY'||result.basis!=='PER_SHARE')return [];
    const owner=events.find(event=>event.id===association.calculation_owner_event_id&&event.card.kind==='board');
    return owner?[{row,owner}]:[];
  });
  if(!reported.length)return null;
  return h('section',{'data-detail-section':'reported-valuations'},h('h3',null,'Reported valuations'),
    ...reported.map(({row,owner},index)=>h('div',{key:row.display_association.valuation_proof_id||index,className:s.topicDetail},
      h('h4',null,row.subject),h('dl',{className:s.attendanceDetail},
        h('div',null,h('dt',null,'Value'),h('dd',null,resultText(row.result))),
        h('div',null,h('dt',null,'Reported at Board meeting'),h('dd',null,owner.date.label))),
      inlineSource([...new Set([...referenceSources(row),...referenceSources(row.display_association.identity_proof)])]
        .sort((a,b)=>a-b),'this reported valuation'))));
}

function renderLawyerEventDetails({event,events,preparedDetail=null,dealName='',styles:s,detailStyles:d={},inlineSource,onJump,topicAffordance,considerationAffordance,createElement=React.createElement}) {
  const previous=h;h=createElement;
  try {
    const prepared=preparedDetail?adaptCombinedEventDetail(preparedDetail,event.id):null;
    const communicated=communicatedCounterproposal(event,preparedDetail?.binding?.reading_revision);
    const communicatedIds=new Set(communicated?.terms.flatMap(term=>term.record_ids)||[]);
    const comparison=preparedDetail?.binding&&preparedDetail.proposal?.origin?.status==='STATED'
      ?compareProposalConsideration({current_event_id:event.id,summary_events:events,
        proposals:events.map(row=>row.id===event.id?preparedDetail:row.preparedDetail).filter(Boolean)}):null;
    const cardIds=prepared?cardClaimIds(event,preparedDetail):new Set();
    const currentIds=new Set((event.card.terms||[]).filter(row=>row.label==='Consideration').flatMap(row=>row.record_ids||[]));
    const currentClaims=prepared?.proposal?event.detail.terms.filter(row=>currentIds.has(row.id)):[];
    const displayedCurrentIds=new Set(currentClaims.map(row=>row.id));
    const {schedule,adviceList,termCollapse}=require('../../../../../storylines/lib/storylines/reviewed-detail-presentation').reviewedDetailPresentation({
      detail:preparedDetail,event,reviews:event.presentation?.detail_reviews});
    const plan=buildEventDetailPlan(event,{preparedClaimIds:new Set([...(prepared?.relationshipClaimIds||[]),...cardIds,...displayedCurrentIds,...communicatedIds,
      ...(schedule?[schedule.claim.claim_id]:[])])});
    const priorIds=new Set(prepared?.proposal?.prior_offers.map(row=>row.event.event_id)||[]);
    const changeProofs=new Set(prepared?.relationships.filter(row=>row.relationship==='CHANGES'&&priorIds.has(row.event_id)).map(row=>row.proof.claim_id)||[]);
    const proposalChanges=prepared?.relationships.filter(row=>changeProofs.has(row.proof.claim_id))||[];
    const condensedConsideration=Boolean(termCollapse&&comparison?.nominal_maximum);
    const collapsedClaims=termCollapse?[...termCollapse.collapsed_claims.filter(claim=>
      condensedConsideration||claim.claim_id!==termCollapse.maximum_claim_id),
      ...(condensedConsideration?[termCollapse.consideration_claim]:[])]:[];
    const collapsedIds=new Set(collapsedClaims.map(claim=>claim.claim_id));
    const extraTerms=prepared?.proposal?plan.sections.filter(group=>group.key==='terms-and-conditions').flatMap(group=>group.rows)
      .filter(row=>!collapsedIds.has(row.id)):[];
    const ndaProvisionIds=new Set(prepared?.nda?.standstill_claims?.map(claim=>claim.claim_id)||[]);
    const documentsSection=prepared&&PreparedDocuments({documents:prepared.documents,nda:prepared.nda,
      proposal:Boolean(prepared.proposal),extraTerms,collapsedClaims,conditionSummary:condensedConsideration?termCollapse:null,requestIntervals:require('../../../../../storylines/lib/storylines/exclusivity-request-calendar-days')
        .exclusivityRequestCalendarDays(preparedDetail),
      relationshipClaimIds:new Set([...[...prepared.relationships,...prepared.inboundRelationships].map(row=>row.proof?.claim_id).filter(Boolean),
        ...[...cardIds].filter(id=>!ndaProvisionIds.has(id)),...displayedCurrentIds]),
      styles:s,detailStyles:d,inlineSource,topicAffordance});
    return h('div',{'data-event-kind':event.card.kind,className:`${s.structuredDetail} ${d.root||''}`},
      event.reading_limitations?.length>0&&h('section',{'data-detail-section':'reading-limitations'},
        h('details',null,h('summary',null,`${preparedDetail?.reading_notes_origin==='EARLIER_GENERATION'?'Earlier generation notes':'Reading limitations'} (${event.reading_limitations.length})`),
          h('ul',null,...event.reading_limitations.map((text,index)=>h('li',{key:index},text))))),
      communicated&&h('section',{'data-detail-section':'communicated-counterproposal'},h('h3',null,`${communicated.party} counterproposal`),
        ...communicated.terms.map(term=>h(ConsiderationSummary,{key:term.record_ids.join(),term,styles:s})),
        h('details',null,h('summary',null,'Full proposal context'),
          ...Object.values(event.detail).flat().filter(row=>communicatedIds.has(row.id)).map(row=>
            PreparedClaim({claim:{claim_id:row.id,text:row.text,references:[{source_indices:row.source_units}]},styles:s,inlineSource})))),
      !prepared?.proposal&&(!prepared?.nda||!prepared?.documents?.histories?.length)&&EventIdentity({event,styles:s,inlineSource}),
      prepared?.proposal&&ProposalComparison({event,events,proposal:prepared.proposal,claims:currentClaims,comparison,
        termsSection:documentsSection,expandedClaimIds:[...collapsedIds],styles:s,detailStyles:d,inlineSource,onJump,considerationAffordance}),
      proposalChanges.length>0&&PreparedRelationships({relationships:proposalChanges,title:'Changes from earlier proposals',styles:s,detailStyles:d,inlineSource,onJump}),
      !prepared?.proposal&&documentsSection,
      prepared?.proposal?.terms_and_conditions.length>0&&h('details',{'data-detail-section':'all-proposal-terms'},
        h('summary',null,'All disclosed terms and conditions'),
        PreparedTerms({rows:prepared.proposal.terms_and_conditions,styles:s,detailStyles:d,inlineSource})),
      prepared?.proposal?.explicit_changes.length>0&&h('details',{'data-detail-section':'source-stated-changes'},
        h('summary',null,'Source-stated changes'),...prepared.proposal.explicit_changes.map((row,index)=>h('div',{key:index},
          h('p',null,row.value?.description),inlineSource(referenceSources(row),'this change')))),
      ContingentSchedule({reviewed:schedule,styles:s,inlineSource}),
      ...plan.sections.filter(group=>!prepared?.proposal||group.key!=='terms-and-conditions').map(group=>DetailSection({group,styles:s,detailStyles:d,inlineSource,adviceList,preparedDetail,dealName})),
      ...(prepared?.proposal?.reported_source_context||[]).map((row,index)=>h('section',{key:index,'data-detail-section':'reported-financing-context'},h('h3',null,row.heading),h('p',null,row.text),inlineSource(row.source_indices,'reported financing context'))),
      prepared?.proposal&&PreparedCalculations({rows:prepared.proposal.calculations.filter(isVisiblePremium),
        title:'Premia and valuation comparisons',styles:s,detailStyles:d,inlineSource}),
      prepared?.proposal&&ReportedValuations({rows:prepared.proposal.calculations,eventId:event.id,events,styles:s,inlineSource}),
      prepared&&PreparedRelationships({relationships:prepared.relationships.filter(row=>!proposalChanges.includes(row)),styles:s,detailStyles:d,inlineSource,onJump}),
      prepared&&PreparedRelationships({relationships:prepared.inboundRelationships,title:'Referenced by',styles:s,detailStyles:d,inlineSource,onJump}),
      RelatedEvents({event,events,links:plan.relationships,styles:s,detailStyles:d,inlineSource,onJump}),
      prepared?.proposal&&BidHistory({event,styles:s,detailStyles:d,inlineSource,onJump}),
      prepared&&!prepared.proposal&&SupplementaryTypedDetail({prepared,styles:s,detailStyles:d,inlineSource,onJump}));
  } finally {h=previous;}
}
function LawyerEventDetails(props) {return renderLawyerEventDetails(props);}

module.exports={LawyerEventDetails,renderLawyerEventDetails,adaptCombinedEventDetail,buildEventDetailPlan,referenceSources,relatedEventLabel,summaryConsiderationDelta};
