'use strict';

const React = require('react');
const h = React.createElement;
const {orderedConsiderationTerm,proposalDefinedName}=require('../../lib/storylines/proposal-consideration-order');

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
function normalText(value) {
  return String(value||'').toLowerCase().replace(/[^a-z0-9]+/g,' ').trim();
}
function LawyerEventBody({card,presentation,proposalEntry,eventId,styles:s,onAttendee,boardExpanded=false}) {
  const definedName=card.kind==='proposal'?proposalDefinedName(card,proposalEntry,eventId):null;
  if(card.kind==='nda') return h('div',{className:`${s.unifiedB} ${s.horizontalCard} ${s.timelineCardBody}`},
    h(Identity,{kind:'nda',title:card.title,styles:s}),
    h('div',{className:s.ndaBodyB},h('div',null,h('small',null,'BETWEEN'),
      h('h3',null,card.parties.map((name,index)=>h(React.Fragment,{key:index},
        index>0&&h('span',null,' / '),name)))),
    h('div',{className:s.quietStandstill},h('small',null,'STANDSTILL'),h('span',null,card.standstill??'Not stated'))));
  if(card.kind==='proposal') return h('div',{className:`${s.unifiedB} ${s.horizontalCard} ${s.timelineCardBody}`},
    h(Identity,{kind:'proposal',title:card.title,styles:s}),
    h('div',{className:`${s.offerC} ${s.proposalRowsB}`},
      h('div',{className:s.offerSummary},
        h('header',null,h('span',null,card.partyLabel),h('span',{className:s.party},card.party)),
        h('div',{className:s.offerConsideration},h(ProposalTerms,{terms:card.terms.filter(considerationTerm)
          .map(term=>orderedConsiderationTerm(term,proposalEntry?.values)),styles:s,
          badge:proposalEntry?.consideration_badge,eventId,revision:proposalEntry?.reading_revision,originalTerms:card.terms}),
      definedName&&h('small',{className:s.revisionFootnote,'data-record-ids':definedName.record_ids.join(' '),
        'data-source-units':definedName.source_units.join(',')},`(${definedName.quoted_text})`))),
      card.terms.some(term=>!considerationTerm(term))&&h(ProposalTerms,{terms:card.terms.filter(term=>!considerationTerm(term)),styles:s}),
      card.note&&h('p',{className:s.revisionFootnote},card.note)));
  if(card.kind==='board') {
    const subjects=card.subject?[{text:card.subject}]:presentation?.board_subjects||[];
    return h('div',{className:`${s.unifiedB} ${s.horizontalCard} ${s.timelineCardBody}`},
      h(Identity,{kind:'board',title:card.title,attendees:card.attendees,styles:s,onAttendee}),
      h('div',{className:s.boardMore,'data-expanded':boardExpanded||undefined},
        !boardExpanded&&h('span',{className:s.boardMoreCue},'Open the meeting for discussion points and directions'),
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
  if(card.kind==='event') return h('div',{className:`${s.otherB} ${s.horizontalCard} ${s.timelineCardBody}`},
    h(Identity,{kind:'event',title:card.title,styles:s}),
    h('div',{className:s.ordinaryEventPoints},card.points.filter(point=>normalText(point.text)!==normalText(card.title))
      .map((point,index)=>h('p',{key:index},point.text))));
  throw new Error('LAWYER_EVENT_KIND_UNSUPPORTED');
}
module.exports = {LawyerEventBody,attendeeLabel};
