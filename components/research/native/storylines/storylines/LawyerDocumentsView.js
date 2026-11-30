'use strict';

const React = require('react');
const styles = require('../../../../../storylines/components/storylines/LawyerDocumentsView.module.css');
const h = React.createElement;
const {structuredTerms,eventTerms}=require('../../../../../lib/research/native-storylines/lib/storylines/negotiation-display');
const {ndaSummaryDisplay}=require('../../../../../storylines/lib/storylines/nda-summary-display');
const {sourceBoundMergerDraft}=require('../../../../../storylines/lib/storylines/document-draft-identity');

function recordIndex(events) {
  const records = new Map();
  for (const event of events) for (const [section,rows] of Object.entries(event.detail || {})) {
    if (!Array.isArray(rows)) continue;
    for (const row of rows) records.set(row.id,{event,row,section});
  }
  return records;
}

function Actions({eventId,recordId,sourceUnits,onOpen,onSource}) {
  return h('div',{className:styles.actions},
    h('button',{type:'button','data-action':recordId ? 'open-record' : 'open-nda',
      onClick:() => onOpen?.(eventId,recordId)},'Open detail'),
    h('button',{type:'button','data-action':recordId ? 'source-record' : 'source-nda',
      onClick:() => onSource?.(eventId,sourceUnits)},'Source'));
}

function NdaCard({event,onOpen,onSource}) {
  const summary=ndaSummaryDisplay(event.card.standstill);
  return h('article',{className:styles.ndaCard,'data-document-kind':'nda','data-document-event-id':event.id},
    h('div',{className:styles.ndaIdentity},h('small',null,'NDA'),h('strong',null,event.card.title)),
    h('dl',{className:styles.ndaFacts},
      h('div',null,h('dt',null,'Parties'),h('dd',null,event.card.parties.join(' / '))),
      h('div',null,h('dt',null,'Date'),h('dd',null,h('time',null,event.date.label))),
      h('div',null,h('dt',null,summary.label),h('dd',null,summary.text))),
    h(Actions,{eventId:event.id,sourceUnits:event.source_units,onOpen,onSource}));
}

function RecordCard({entry,onOpen,onSource}) {
  const {event,row,section} = entry;
  const specificTopic=!['Discussion','Term','Advice','Decision','After the event'].includes(row.topic);
  return h('tr',{'data-document-kind':'selected-record','data-document-record-id':row.id},
    h('td',{className:styles.provisionDate},entry.documentDate&&h('span',null,entry.documentDate.purpose==='DOCUMENTATION'?'Documented ':'Executed '),
      h('time',null,entry.documentDate?.label||event.date.label)),
    h('td',null,entry.identityLabel&&h('strong',{className:styles.provisionTopic},entry.identityLabel),
      specificTopic&&h('strong',{className:styles.provisionTopic},row.topic),
      entry.documentSubject&&h('p',null,entry.documentSubject),row.text),
    h('td',null,h(Actions,{eventId:event.id,recordId:row.id,
      sourceUnits:[...new Set([...row.source_units,...(entry.documentDate?.source_units||[])])].sort((a,b)=>a-b),onOpen,onSource})));
}

function duplicateNdaField(entry,nda) {
  if(!nda||entry.event.id!==nda.id)return false;
  const normal=value=>String(value||'').trim().replace(/\.$/,'');
  const text=normal(entry.row.text),parties=(nda.card.parties||[]).join(' and ');
  const matches=[['title',normal(nda.card.title)],['parties',`Parties: ${parties}`],
    ['parties',`Confidentiality agreement: ${parties}`],['standstill',normal(nda.card.standstill)]];
  if(normal(nda.card.standstill)==='No standstill')matches.push(['standstill','The confidentiality agreement contained no standstill provisions']);
  return matches.some(([field,value])=>text===value&&entry.row.source_units?.length>0&&
    entry.row.source_units.every(index=>nda.card_sources?.[field]?.includes(index)));
}

function duplicateSigningField(entry,signing) {
  return Boolean(signing?.parties?.length&&entry.row.source_units?.length
    &&entry.row.text.trim().replace(/\.$/,'')===signing.parties.join(' and ')
    &&entry.row.source_units.every(index=>signing.sourceUnits?.includes(index)));
}

function standaloneProposalDocument(group,selected) {
  const title=group?.title||'';
  if(/\bagreements?\b|\btransaction documents\b|\bengagement letters?\b/i.test(title))return false;
  return /\b(?:counterproposal|proposal|term sheet)s?\b/i.test(title)&&
    selected.some(entry=>entry.event.card?.kind==='proposal');
}

function documentIdentity(selected,readingRevision,events=selected.map(entry=>entry.event)) {
  const histories=[];
  for(const {event,row} of selected) {
    const detail=event.preparedDetail;
    if(detail?.schema!=='combined-event-detail/1'||detail.event?.event_id!==event.id
      ||!readingRevision||detail.binding?.reading_revision!==readingRevision)return null;
    const matches=(detail.documents?.histories||[]).filter(history=>history.claims?.some(claim=>claim.claim_id===row.id));
    if(matches.length!==1)return null;
    histories.push(matches[0]);
  }
  const identity=histories[0]?.identity?.record_ref;
  if(!identity)return null;
  const available=events.filter(event=>event.preparedDetail?.schema==='combined-event-detail/1'
    &&event.preparedDetail.event?.event_id===event.id&&event.preparedDetail.binding?.reading_revision===readingRevision).flatMap(event=>[
    ...(event.preparedDetail.fallback?.owned_records||[]),...(event.preparedDetail.fallback?.context_records||[])
  ]);
  const recordsFor=ref=>available.filter(record=>record.references?.some(reference=>JSON.stringify(reference.record_ref)===JSON.stringify(ref)));
  const valid=records=>records.length&&records[0].status==='STATED'&&!records.some(other=>other.status!=='STATED'
    ||JSON.stringify(other.value)!==JSON.stringify(records[0].value)
    ||JSON.stringify(other.held_fields||[])!==JSON.stringify(records[0].held_fields||[]));
  if(histories.every(history=>['exclusivity.entered','exclusivity.termination'].includes(history.identity?.record_ref?.concept_id))){
    const records=histories.map(history=>recordsFor(history.identity.record_ref));
    if(records.some(rows=>!valid(rows)||(rows[0].held_fields||[]).length))return null;
    return {title:'Exclusivity',parties:[...new Set(records.flatMap(rows=>rows[0].value.parties||[]))]};
  }
  if(histories.some(history=>JSON.stringify(history.identity.record_ref)!==JSON.stringify(identity)))return null;
  const records=recordsFor(identity);
  const record=records[0];
  if(!valid(records))return null;
  const held=new Set((record.held_fields||[]).map(row=>row.field));
  if(held.has('concept_id'))return null;
  const field=identity.concept_id==='process.signing'?'agreement_name':'subject';
  const title=!held.has(field)&&typeof record.value?.[field]==='string'?record.value[field]:null;
  const parties=identity.concept_id==='process.signing'&&!held.has('parties')&&Array.isArray(record.value.parties)
    ?record.value.parties.filter(party=>typeof party==='string'&&party.trim()):[];
  const signing=identity.concept_id==='process.signing';
  const signingRecords=new Map([[identity.record_id,record]]);
  if(signing&&!held.has('parties'))for(const history of histories){
    if(history.identity_basis!=='EXPLICIT_DOCUMENT_VIEW_SELECTION')continue;
    for(const claim of history.claims||[])for(const reference of claim.references||[]){
      if(reference.record_ref?.concept_id!=='process.signing'||!reference.evidence_span_ids?.length
        ||!reference.source_indices?.length||reference.source_indices.some(index=>!history.identity.source_indices?.includes(index)))continue;
      const counterpart=recordsFor(reference.record_ref);
      if(!valid(counterpart)||(counterpart[0].held_fields||[]).some(row=>['concept_id','parties'].includes(row.field))
        ||!counterpart[0].references.some(proof=>JSON.stringify(proof.record_ref)===JSON.stringify(reference.record_ref)
          &&reference.evidence_span_ids.every(id=>proof.evidence_span_ids?.includes(id))
          &&reference.source_indices.every(index=>proof.source_indices?.includes(index))))continue;
      const names=counterpart[0].value?.parties;
      if(!Array.isArray(names)||!names.length||names.some(name=>typeof name!=='string'||!name.trim()))continue;
      signingRecords.set(reference.record_ref.record_id,counterpart[0]);
      for(const name of names)if(!parties.includes(name))parties.push(name);
    }
  }
  const text=field=>!held.has(field)&&typeof record.value?.[field]==='string'&&record.value[field].trim()?record.value[field]:null;
  const commonTiming=field=>{
    const value=text(field);
    return value&&[...signingRecords.values()].every(row=>!(row.held_fields||[]).some(hold=>hold.field===field)
      &&row.value?.[field]===value)?value:null;
  };
  return {title,parties,identityKey:JSON.stringify(identity),...(signing?{signing:true,signingDate:commonTiming('signing_date'),relativeTime:commonTiming('relative_time'),
    sourceUnits:[...new Set(histories.flatMap(history=>history.identity.source_indices||[]))]}:{})};
}

function documentHeading(title) {
  if(typeof title!=='string')return title;
  title=title.trim();
  const names=[[/\bmerger agreements?\b/i,'Merger agreement'],[/\bCVR agreements?\b/i,'CVR agreement'],
    [/\bvoting and support agreements?\b/i,'Voting and support agreements'],
    [/\bvoting agreements?\b/i,'Voting agreement'],
    [/\bdefinitive transaction documents?\b/i,'Transaction documents'],
    [/\bconfidentiality agreement\b/i,'Confidentiality agreement'],
    [/\bexclusivity (?:agreement|letter)s?\b/i,'Exclusivity agreement'],
    [/\bengagement letter\b/i,'Engagement letter']].filter(([pattern])=>pattern.test(title));
  if(names.length)return names.map(([,name])=>name).join(' / ');
  if(title.length>100&&/\b(?:drafts|negotiations)\b/i.test(title))return 'Document negotiations';
  return title;
}

function documentSections(events,selections,readingRevision,targetName) {
  const records=recordIndex(events),ndas=events.filter(event=>event.card?.kind==='nda');
  const common=ndas.length>1?(ndas[0].card.parties||[]).filter(party=>ndas.every(event=>event.card.parties?.includes(party))):[];
  const names=[...new Set(events.flatMap(event=>event.card?.kind==='nda'?event.card.parties||[]:
    event.card?.kind==='proposal'&&event.card.party?[event.card.party]:[]))];
  const bidders=new Set(events.filter(event=>event.card?.kind==='proposal').map(event=>event.card.party)
    .filter(name=>typeof name==='string'&&name.trim()&&name!==targetName));
  const usedNdas=new Set(),parties=new Map();
  function heading(title,nda) {
    if(nda)return (nda.card.parties||[]).filter(name=>!common.includes(name)).join(' / ')||nda.card.parties.join(' / ');
    const letters=title.match(/^(.+?) engagement letters?$/i);
    if(letters)return letters[1];
    const stated=names.filter(name=>{
      const start=title.indexOf(name);
      return start>=0&&(start===0||!/[\p{L}\p{N}]/u.test(title[start-1]))
        &&(start+name.length===title.length||!/[\p{L}\p{N}]/u.test(title[start+name.length]));
    });
    const specific=stated.filter(name=>!common.includes(name));
    return (specific.length?specific:stated).join(' / ')||'Other documents';
  }
  function add(section) {
    const raw=section.party||heading(section.title,section.nda);
    const matched=[...bidders].filter(name=>raw.includes(name));
    const name=matched.length===1?matched[0]:raw;
    if(!parties.has(name))parties.set(name,[]);
    parties.get(name).push(section);
  }
  for(const [index,group]of (Array.isArray(selections)?selections:[]).entries()) {
    const labels=new Map((Array.isArray(group?.identity_labels)?group.identity_labels:[]).map(row=>[row.record_id,row.label]));
    const dates=new Map((Array.isArray(group?.document_dates)?group.document_dates:[]).map(row=>[row.record_id,row]));
    const selected=(Array.isArray(group?.record_ids)?group.record_ids:[]).map(id=>records.has(id)?{
      ...records.get(id),identityLabel:labels.get(id),documentDate:dates.get(id)}:null).filter(Boolean);
    if(standaloneProposalDocument(group,selected))continue;
    const identity=documentIdentity(selected,readingRevision,events);
    const event=selected[0]?.event;
    const ndaEvents=[...new Map(selected.filter(entry=>entry.event.card.kind==='nda').map(entry=>[entry.event.id,entry.event])).values()];
    const candidate=event?.card.kind==='nda'&&selected.every(entry=>entry.event.id===event.id)?event:
      identity?.signing&&identity.title&&ndaEvents.length===1?ndaEvents[0]:null;
    const nda=candidate&&!usedNdas.has(candidate.id)?candidate:null;
    if(nda)usedNdas.add(nda.id);
    const section={key:'selection-'+index,groupIndex:index,title:identity?.title?documentHeading(identity.title):group?.title||'Documents',selected,nda,identity,
      discussionContexts:Array.isArray(group?.discussion_contexts)?group.discussion_contexts:[],
      signing:identity?.signing&&identity.title?identity:null};
    if(identity?.title&&section.title.toLowerCase()!==identity.title.toLowerCase()&&selected.length
      &&!selected.some(entry=>entry.row.text.includes(identity.title)))selected[0].documentSubject=identity.title;
    if(!nda&&selected.length&&selected.every(entry=>entry.identityLabel)) {
      const byParty=new Map();
      for(const entry of selected) {
        if(!byParty.has(entry.identityLabel))byParty.set(entry.identityLabel,[]);
        byParty.get(entry.identityLabel).push(entry);
      }
      for(const [party,entries]of byParty)add({...section,key:section.key+'-'+party,party,selected:entries});
    }else {
      const known=(identity?.parties||[]).filter(party=>bidders.has(party));
      const party=!nda&&identity?.parties.length?(known.length===1?known[0]:identity.parties.join(' / ')):null;
      add({...section,...(party?{party}:{})});
    }
  }
  for(const nda of ndas)if(!usedNdas.has(nda.id))add({key:'nda-'+nda.id,title:'Nondisclosure agreement',selected:[],nda});
  return [...parties].map(([party,documents])=>{
    const merged=new Map();
    for(const document of documents){
      const title=documentHeading(document.title);
      const family=/\b(?:confidentiality|non-?disclosure) (?:agreement|letter)s?\b|\bNDAs?\b/i.test(title)?'nondisclosure agreement':title.toLowerCase();
      const key=(document.nda?'nda:':'document:')+family;
      if(!merged.has(key)){merged.set(key,{...document});continue;}
      const prior=merged.get(key);
      prior.key+=`-${document.key}`;
      prior.selected=[...new Map([...(prior.selected||[]),...(document.selected||[])].map(entry=>[entry.row.id,entry])).values()];
      prior.discussionContexts=[...new Map([...(prior.discussionContexts||[]),...(document.discussionContexts||[])]
        .map(entry=>[entry.record_id,entry])).values()];
      if(JSON.stringify(prior.identity)!==JSON.stringify(document.identity))prior.identity=null;
      if(!prior.signing&&document.signing)prior.signing=document.signing;
    }
    return {party,documents:[...merged.values()]};
  });
}

function setAllDocuments(event,open) {
  const root=event.currentTarget.closest('[data-documents-view]');
  root?.querySelectorAll('details[data-document-section], details[data-document-party], details[data-document-details]').forEach(section=>{section.open=open;});
}

function documentFamilyName(title='') {
  if(/non-?disclosure|\bnda\b|confidentiality/i.test(title))return 'Non-disclosure agreement';
  if(/exclusiv|not to solicit/i.test(title))return 'Exclusivity agreement';
  if(/merger agreement|revised draft|initial .*draft|termination fee/i.test(title))return 'Merger agreement';
  if(/engagement letter/i.test(title))return 'Engagement letter';
  return documentHeading(title);
}
function documentSendingParty(event) {
  const party=event.card?.party,proof=event.card_sources?.party;
  if(typeof party==='string'&&party.trim()&&Array.isArray(proof)&&proof.length
    &&proof.every(index=>event.source_units?.includes(index)))return party;
  const detail=event.preparedDetail;
  const records=(detail?.schema==='combined-event-detail/1'&&detail.event?.event_id===event.id?detail.fallback?.owned_records||[]:[]).filter(record=>record.status==='STATED'
    &&['process.material_event','negotiation.event','contact.event'].includes(record.concept_id)
    &&!(record.held_fields||[]).some(hold=>['concept_id','actors','subject','description','contact_form','disclosed_position'].includes(hold.field))
    &&record.references?.some(reference=>reference.owner_event_id===event.id&&reference.evidence_span_ids?.length
      &&reference.source_indices?.length&&reference.source_indices.every(index=>event.source_units?.includes(index)))
    &&!record.value?.disclosed_position
    &&/\b(?:exchang\w*|shar\w*|send\w*|sent|deliver\w*|circulat\w*|submit\w*)\b[^.]*\b(?:drafts?|versions?|documents?)\b/i.test(`${record.value?.subject||''} ${record.value?.description||''} ${record.value?.contact_form||''}`)
    &&Array.isArray(record.value?.actors)&&record.value.actors.length);
  const statedSender=text=>{
    const name=String(text||'').match(/^(.+?) (?:sends?|sent|delivers?|delivered|circulates?|circulated|submits?|submitted|provides?|provided|shares?|shared|exchanges?|exchanged)\b[^.]*\b(?:drafts?|versions?|documents?|revisions?)\b/i)?.[1];
    return name&&!/^(?:counsel|the parties|representatives)$/i.test(name)?name.replace(/^representatives of /i,''):null;
  };
  const senders=[...new Set(records.map(record=>statedSender(record.value.subject)
    ||(/\b(?:exchang\w*|shar\w*)\b/i.test(`${record.value.subject||''} ${record.value.contact_form||''}`)
      ?record.value.actors.map(actor=>String(actor).replace(/^representatives of /i,'')).join(' / '):null)).filter(Boolean))];
  if(senders.length===1)return senders[0];
  if(senders.length>1)return 'Not separately recorded';
  const titleProof=event.card_sources?.title;
  const titleSender=Array.isArray(titleProof)&&titleProof.length&&titleProof.every(index=>event.source_units?.includes(index))
    &&statedSender(event.card?.title);
  if(titleSender)return titleSender;
  const pointSenders=[...new Set((event.card?.points||[]).filter(point=>point.record_ids?.length&&point.source_units?.length
    &&point.source_units.every(index=>event.source_units?.includes(index))).map(point=>statedSender(point.text)).filter(Boolean))];
  return pointSenders.length===1?pointSenders[0]:'Not separately recorded';
}

function mergerAgreementDraftEvent(event) {
  const title=event.card?.title||'';
  if(/merger agreement.*draft|draft.*merger agreement|revised merger draft/i.test(title))return true;
  const explicitFollowUp=(Object.values(event.detail||{}).flat()).some(row=>row?.source_units?.length
    &&row.source_units.every(index=>event.source_units?.includes(index))
    &&/merger agreement.*draft|draft.*merger agreement/i.test(row.text||'')
    &&/\b(?:sent|send[st]?|delivered|deliver[st]?|circulated|circulate[st]?|submitted|submit[st]?|provided|provide[st]?)\b/i.test(row.text||''));
  return sourceBoundMergerDraft(event)||explicitFollowUp;
}

function mergerDraftComparisonEvent(event) {
  const title=event.card?.title||'',terms=event.card?.terms||[];
  if(/disclosure schedule/i.test(title))return false;
  const legacyDraft=/\b(?:sends|delivers|circulates|submits|provides|proposes)\b.*\bdraft\b|\brevised draft (?:leaves|proposes|includes)\b/i.test(title);
  const draftTitle=/\b(?:initial|revised|updated|final)\s+draft\b|\b(?:sends|delivers|circulates|submits|provides|proposes)\b.*\bdraft\b|\brevised draft (?:leaves|proposes|includes)\b/i.test(title);
  const sourceBound=terms.some(term=>term.record_ids?.length&&term.source_units?.length
    &&term.source_units.every(index=>event.source_units?.includes(index)));
  return legacyDraft||draftTitle&&sourceBound;
}

function documentFamilies(events,selections,readingRevision,targetName) {
  const families=new Map(),add=(name,row)=>{
    if(!families.has(name))families.set(name,[]);
    const rows=families.get(name),key=row.key||`${row.event?.id}:${row.recordId||row.text}`;
    if(!rows.some(item=>item.key===key))rows.push({...row,key});
  };
  for(const group of documentSections(events,selections,readingRevision,targetName))for(const document of group.documents){
    let name=documentFamilyName(`${document.title} ${document.nda?.card?.title||''}`);
    if(name==='Engagement letter'){
      const title=document.selected?.[0]?.event?.card?.title||document.title;
      const match=title.match(/^(.+?) (?:executes|signs) (.+?) engagement letter/i);
      if(match)name=`Engagement letter · ${match[1]} / ${match[2]}`;
    }
    const comparisonIdentity=document.identity?.identityKey&&document.identity.parties?.length
      ?{instrument:document.identity.identityKey,parties:[...new Set(document.identity.parties.map(party=>party.trim().replace(/\s+/g,' ').toLowerCase()))].sort()}:null;
    if(document.nda){const summary=ndaSummaryDisplay(document.nda.card.standstill);add(name,{event:document.nda,date:document.nda.date.label,sender:document.nda.card.parties.join(' ↔ '),comparisonIdentity,
      text:`${summary.label}: ${summary.text}`,sourceUnits:document.nda.source_units});}
    for(const entry of document.selected||[])add(name,{event:entry.event,date:entry.documentDate?.label||entry.event.date.label,
      sender:documentSendingParty(entry.event),comparisonIdentity,topic:entry.row.topic,section:entry.section,text:[entry.documentSubject,
        !['Discussion','Term','Advice','Advice or opinion','Decision','Decision or direction','After the event'].includes(entry.row.topic)&&entry.row.topic,entry.row.text].filter(Boolean).join(' · '),
      recordId:entry.row.id,sourceUnits:[...new Set([...(entry.row.source_units||[]),...(entry.documentDate?.source_units||[])])]});
    for(const context of document.discussionContexts||[]){
      const event=events.find(row=>row.id===context.event_id);
      if(event)add(name,{event,date:context.period||event.date.label,sender:documentSendingParty(event),
        text:`Topics discussed during drafting · ${context.text}`,recordId:context.record_id,sourceUnits:context.source_units});
    }
  }
  for(const event of events.filter(mergerAgreementDraftEvent)){
    const terms=(event.card.terms||[]).map(term=>[term.label,term.prefix,term.emphasis,term.text].filter(Boolean).join(' '));
    add('Merger agreement',{event,date:event.date.label,sender:documentSendingParty(event),text:terms.join(' · ')||event.card.title,
      sourceUnits:event.source_units});
    if(event.card.kind==='event')for(const [section,records]of Object.entries(event.detail||{}))for(const row of Array.isArray(records)?records:[]){
      if(!row.id||!row.text||!row.source_units?.length||row.source_units.some(index=>!event.source_units?.includes(index)))continue;
      add('Merger agreement',{event,date:event.date.label,sender:documentSendingParty(event),topic:row.topic,section,
        text:row.text,recordId:row.id,sourceUnits:row.source_units});
    }
  }
  for(const event of events){
    const parties=event.card.title.match(/^(.+?) engages (.+?) as financial advis[eo]r$/i);
    const proof=(event.card.points||[]).find(point=>/signed an engagement letter/i.test(point.text)&&point.record_ids?.length&&point.source_units?.length);
    if(!parties||!proof)continue;
    add(`Engagement letter · ${parties[1]} / ${parties[2]}`,{event,date:event.date.label,sender:parties[1],
      text:proof.text,recordId:proof.record_ids[0],sourceUnits:proof.source_units});
  }
  return [...families].map(([name,rows])=>({name,rows:rows.sort((left,right)=>{
    const a=events.indexOf(left.event),b=events.indexOf(right.event);return a-b;
  })}));
}

function mergerPositions(family,targetName) {
  const unique=[...new Map(family.rows.map(row=>[row.event.id,row])).values()];
  const prepared=unique.filter(row=>mergerDraftComparisonEvent(row.event))
    .map(row=>({...row,terms:structuredTerms(eventTerms(row.event)).flatMap(term=>{
      if(term.label!=='Other term'||!/(?:termination|fiduciary) fee/i.test(term.text||''))return [term];
      const match=term.text.match(/fee payable by\s+([\w& ]+?)(?:\s+under|\s+to|\s+equal)/i);
      const amount=term.text.match(/\d+(?:\.\d+)?%/i)?.[0];
      const kind=/fiduciary/i.test(term.text)?'Fiduciary fee':'Termination fee';
      const basis=term.text.match(/%\s+of\s+[^.]+/i)?.[0].replace(/^%/,'');
      return match&&amount?[{...term,label:`${kind} · ${match[1].trim()}`,text:amount+(basis||'')}]:[term];
    })}));
  const labels=[...new Set(prepared.flatMap(row=>row.terms.map(term=>term.label)))];
  const parties=[...new Set(labels.map(label=>label.split(' · ')[1]).filter(value=>value&&value!=='each party'))];
  if(parties.includes(targetName))parties.sort((left,right)=>left===targetName?-1:right===targetName?1:0);
  const definitions=[...parties.filter(party=>labels.includes(`Fiduciary fee · ${party}`)).map(party=>({party,kind:'Fiduciary fee',label:`${party} fiduciary fee`})),
    ...parties.filter(party=>labels.includes(`Termination fee · ${party}`)).map(party=>({party,kind:'Termination fee',label:`${party} termination fee`})),
    ...['Regulatory fee','Shareholder rejection fee'].flatMap(kind=>parties.filter(party=>labels.includes(`${kind} · ${party}`))
      .map(party=>({party,kind,label:`${party} ${kind.toLowerCase()}`})))];
  return {columns:definitions.map(column=>column.label),rows:prepared.map(row=>{
    const {terms}=row;
    const values=definitions.map(column=>{
      const matches=terms.filter(term=>term.label===`${column.kind} · ${column.party}`
        ||column.kind==='Fiduciary fee'&&term.label==='Fiduciary fee · each party');
      return [...new Set(matches.map(term=>term.text))].join('; ')||null;
    });
    return {...row,values,terms,sourceUnits:[...new Set([...row.sourceUnits,...terms.flatMap(term=>term.source_units||[])])].sort((a,b)=>a-b)};
  })};
}

function comparisonOtherTerms(row) {
  return (row?.terms||[]).filter(term=>!/(?:fiduciary|termination|regulatory|shareholder rejection) fee\s*·/i.test(term.label||''));
}

function comparisonOtherTermChange(term,previous) {
  const matches=comparisonOtherTerms(previous).filter(candidate=>candidate.label===term.label);
  return matches.length===1&&matches[0].text!==term.text?matches[0].text:null;
}

function comparisonIdentity(rows) {
  const identity=rows[0]?.comparisonIdentity;
  return identity&&rows.every(row=>JSON.stringify(row.comparisonIdentity)===JSON.stringify(identity))?identity:null;
}

function previousDocumentVersion(rows,index) {
  const current=rows[index],identity=current.comparisonIdentity;
  if(!identity)return null;
  const bounds=row=>{
    const date=row.event.date;
    if(!['DAY','RANGE'].includes(date?.precision))return null;
    const start=date.start,end=date.precision==='DAY'?date.start:date.end;
    const valid=value=>typeof value==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(value)
      &&Number.isFinite(Date.parse(value))&&new Date(value).toISOString().slice(0,10)===value;
    return valid(start)&&valid(end)&&start<=end?{start,end}:null;
  };
  const currentDate=bounds(current);if(!currentDate)return null;
  const related=rows.filter((row,rowIndex)=>rowIndex!==index&&JSON.stringify(row.comparisonIdentity)===JSON.stringify(identity))
    .map(row=>({row,date:bounds(row)}));
  if(related.some(({date})=>!date||date.start<=currentDate.end&&date.end>=currentDate.start))return null;
  const prior=related.filter(({date})=>date.end<currentDate.start);
  return prior.find(candidate=>prior.every(other=>other===candidate||other.date.end<candidate.date.start))?.row||null;
}

function documentVersions(family) {
  const versions=new Map(),normal=text=>String(text||'').trim().replace(/\.$/,'').toLowerCase();
  for(const row of family.rows){
    if(!versions.has(row.event.id))versions.set(row.event.id,{...row,texts:[],sourceUnits:[],recordIds:[],comparisonRows:[]});
    const version=versions.get(row.event.id);
    version.comparisonRows.push(row);
    if(!version.texts.some(text=>normal(text)===normal(row.text)))version.texts.push(row.text);
    version.sourceUnits=[...new Set([...version.sourceUnits,...row.sourceUnits])].sort((a,b)=>a-b);
    if(row.recordId&&!version.recordIds.includes(row.recordId))version.recordIds.push(row.recordId);
  }
  return [...versions.values()].map(row=>({...row,comparisonIdentity:comparisonIdentity(row.comparisonRows),recordId:row.recordIds.length===1?row.recordIds[0]:null,
    texts:row.texts.length>1?row.texts.filter(text=>normal(text)!==normal(row.event.card.title)):row.texts}));
}

function executionHistoryText(text) {
  const value=String(text||'').trim();
  if(!value||!/\b(?:sign(?:ed|ing|s)?|execut(?:e|ed|ion|es)|deliver(?:ed|s|y)|enter(?:ed|s)? into|enter(?:ed|s)?|closing)\b/i.test(value))return false;
  return !/\b(?:standstill|fee|condition|subject to|obligation|right|payment|price|consideration|approval right|termination|duration|notice|governance|indemnif|confidential|non-?solicit|non-?disclos|agreed|period|through)\b/i.test(value);
}

function documentActivityText(text) {
  const value=String(text||'').trim();
  return /\b(?:discuss(?:ed|ion|ions)?|negotiat(?:e|ed|ing|ion|ions)|(?:sent|delivered|circulated|submitted|provided|exchang(?:e|ed|es)|upload(?:ed|s)|join(?:s|ed)?)\b[^.]*\b(?:draft|agreement|letter|schedule|document)|\bdrafts?\s+(?:to|with)\b|(?:signed|execut(?:e|ed|es|ion)|delivered)\b[^.]*\b(?:agreement|letter|draft|document))\b/i.test(value);
}

function documentTermLabel(text,row={}) {
  const value=String(text||'');
  if(/financing gap/i.test(value))return 'Financing gap';
  if(/no transaction structure or potential economic terms/i.test(value))return 'Transaction scope';
  if(/tender offer|two-step structure|stockholder vote|transaction structure/i.test(value))return 'Transaction structure';
  if(/material adverse effect|\bMAE\b/i.test(value))return 'Material adverse effect';
  if(/antitrust|divestitures|regulatory.*(?:efforts|approval)|remedial actions/i.test(value))return 'Regulatory obligations';
  if(/CVR.*(?:commitment|efforts|spend|milestone)|(?:commitment|efforts|spend).*CVR/i.test(value))return 'CVR spending commitment';
  if(/termination fee/i.test(value))return 'Termination fee';
  if(/fairness|financial fairness/i.test(value))return 'Fairness opinion';
  if(/(?:advis|engagement|BofA).*fee|fee.*(?:closing|contingent)/i.test(value))return 'Adviser fee';
  if(/indemnif|indemnity/i.test(value))return 'Indemnification';
  if(/reimburs|out-of-pocket/i.test(value))return 'Expenses';
  if(/^through\b|scheduled.*end|exclusiv.*through/i.test(value))return 'Exclusivity period';
  if(/standstill/i.test(value))return 'Standstill';
  if(/exclusiv|not to solicit/i.test(value))return 'Exclusivity';
  if(/fiduciary fee/i.test(value))return 'Fiduciary fee';
  if(/regulatory fee/i.test(value))return 'Regulatory fee';
  if(/shareholder rejection fee/i.test(value))return 'Shareholder rejection fee';
  if(/non-?solicit|non-?disclos/i.test(value))return 'Restrictive covenant';
  if(row.topic&&!['Discussion','Term','Advice','Advice or opinion','Decision','Decision or direction','After the event'].includes(row.topic))return row.topic;
  return 'Other provisions';
}

function documentTermParts(text,row) {
  const financing=text.match(/(?:The )?financing gap was (.+?), compared with (.+)$/i);
  if(financing)return [{label:'Financing gap',text:financing[1]+'.',explicitPrior:financing[2]}];
  const initial=text.match(/^Related records describe (.+?)[’']s initial positions:\s*(.+)\. These were initial positions, not disclosed agreed outcomes\.$/);
  if(initial)return initial[2].split(/;\s*(?:and\s+)?/).map(value=>({label:documentTermLabel(value,row),
    text:value.charAt(0).toUpperCase()+value.slice(1),context:`${initial[1]}’s initial position, not a disclosed agreed outcome.`}));
  const engagement=text.match(/^(.+?\bfee\b.+?), plus (reimbursement of .+?) and (indemnification .+)$/i);
  if(engagement)return [
    {label:'Adviser fee',text:engagement[1]+'.'},
    {label:'Expenses',text:engagement[2].charAt(0).toUpperCase()+engagement[2].slice(1)+'.'},
    {label:'Indemnification',text:engagement[3].charAt(0).toUpperCase()+engagement[3].slice(1)}
  ];
  const split=text.search(/\s+(?:Earlier (?:draft|\w+ provisions)|[\w ,&]+[’']s earlier draft)\b/);
  const current=split<0?text:text.slice(0,split),prior=split<0?null:text.slice(split).trim();
  return [{label:documentTermLabel(current,row),text:current,explicitPrior:prior}];
}

function DocumentValue({text}) {
  return String(text||'').split(/(\$\d[\d,.]*(?:\s*(?:billion|million|bn|m))?|\d+(?:\.\d+)?%)/g)
    .map((part,index)=>index%2?h('strong',{key:index,className:styles.termAmount},part):part);
}

function documentTermRows(family) {
  const versions=documentVersions(family);
  const rows=versions.map(version=>{
    const terms=[],history=[];
    for(const row of version.comparisonRows||[]) {
      const text=String(row.text||'').trim();
      if(!text)continue;
      const substantive=row.section==='terms'||/^(?:Related records describe .+ initial positions:)/.test(text)
        ||/\b(?:termination fee|spending commitment|material adverse effect|fairness|indemnif|reimbursement|financing gap|tender offer|stockholder vote)\b/i.test(text);
      const titleOnly=text===version.event.card?.title&&row.section!=='terms';
      const transmissionOnly=/\b(?:included a markup|instructed .+ to provide|held calls and exchanged drafts|negotiated key .+ terms)\b/i.test(text)&&!/\bfinancing gap\b/i.test(text);
      if(titleOnly||transmissionOnly||executionHistoryText(text)&&!/tender offer|stockholder vote|transaction structure|financing gap/i.test(text)||!substantive&&(documentActivityText(text)||row.section==='follow_up'
        ||/\b(?:documented in|reviewed the key terms|shared these versions|enter exclusivity|contacted|belief, not a commitment)\b/i.test(text)
        ||/\b(?:markup|drafts?|documents?)\b.*\b(?:included|uploaded)\b|\b(?:included|sends?|circulates?)\b.*\b(?:markup|drafts?|documents?)\b/i.test(text)
        ||/^\s*(?:discussion|after the event)\s*·/i.test(text))) {
        if(!history.some(item=>item.text===text))history.push({...row,text});
        continue;
      }
      for(const part of documentTermParts(text,row)){
      const {label}=part;
      const existing=terms.find(term=>term.label===label&&term.text===part.text);
      if(existing) {
        existing.sourceUnits=[...new Set([...existing.sourceUnits,...(row.sourceUnits||[])])].sort((a,b)=>a-b);
        if(row.recordId&&!existing.recordIds.includes(row.recordId))existing.recordIds.push(row.recordId);
      } else terms.push({...part,fullText:text,sourceUnits:[...(row.sourceUnits||[])],recordIds:row.recordId?[row.recordId]:[]});
      }
    }
    return {...version,terms,history};
  });
  return rows.map((version,index)=>{
    const previous=previousDocumentVersion(versions,index),prior=previous&&rows.find(row=>row.event.id===previous.event.id);
    return {...version,terms:version.terms.map(term=>{
    const currentMatches=version.terms.filter(candidate=>candidate.label===term.label);
    const priorMatches=prior?.terms.filter(candidate=>candidate.label===term.label)||[];
    const priorTerm=currentMatches.length===1&&priorMatches.length===1?priorMatches[0]:null;
      return {...term,hasPrior:Boolean(term.explicitPrior||priorTerm),priorText:term.explicitPrior||(priorTerm&&priorTerm.text!==term.text?priorTerm.text:null)};
    })};
  });
}

function DocumentVersions({family,onOpen,onSource}) {
  const versions=documentTermRows(family);
  const historyRows=versions.flatMap(row=>row.history.map((item,index)=>h('div',{className:styles.historyRow,key:`${row.event.id}:history:${index}`},
    h('time',null,row.date),' · ',item.text,h(Actions,{eventId:item.event.id,recordId:item.recordId,sourceUnits:item.sourceUnits,onOpen,onSource}))));
  const hasTerms=versions.some(row=>row.terms.length);
  const showPrevious=versions.filter(row=>row.terms.length).length>1||versions.some(row=>row.terms.some(term=>term.hasPrior));
  const history=historyRows.length>0&&h('details',{className:styles.documentHistory,'data-document-history':true,open:!hasTerms},h('summary',null,'Document history'),historyRows);
  if(!hasTerms)return history||null;
  const historyFooter=history&&h('tfoot',null,h('tr',null,h('td',{colSpan:showPrevious?5:4},history)));
  const header=h('thead',null,h('tr',null,['Date / shared by','Term','Current position',...(showPrevious?['Previous position']:[]),'Evidence'].map(label=>h('th',{key:label},label))));
  const body=h('tbody',null,versions.flatMap((row,index)=>{
      if(!row.terms.length)return [];
      const previous=previousDocumentVersion(versions,index),terms=row.terms;
      return terms.map((term,termIndex)=>h('tr',{key:`${row.event.id}:${termIndex}`,'data-document-version':row.event.id,'data-term-label':term.label,'data-version-change':term.priorText?'changed':term.hasPrior?'unchanged':!previous?'initial':'not-compared'},
        h('td',{className:styles.draftIdentity},h('time',null,row.date),row.sender!=='Not separately recorded'&&h('strong',null,row.sender)),h('th',{scope:'row'},term.label),
        h('td',null,h(DocumentValue,{text:term.text}),term.context&&h('small',{className:styles.termContext},term.context)),
        showPrevious&&h('td',null,term.priorText?h('p',{className:styles.previousVersion},h(DocumentValue,{text:term.priorText})):
          h('span',{className:styles.notStated},term.hasPrior?'Unchanged':!versions.slice(0,index).some(version=>version.terms.length)?'No earlier recorded draft':'Earlier position not stated')),
        h('td',null,h(Actions,{eventId:row.event.id,recordId:term.recordIds.length===1?term.recordIds[0]:row.recordId,sourceUnits:term.sourceUnits.length?term.sourceUnits:row.sourceUnits,onOpen,onSource}))));
    }));
  return h('div',{className:styles.tableWrap},h('table',{className:`${styles.provisions} ${styles.termComparison}`},header,body,historyFooter));
}

function MergerComparison({family,onOpen,onSource,targetName}) {
  const {columns,rows}=mergerPositions(family,targetName);
  return h('div',{className:styles.tableWrap},h('table',{className:`${styles.provisions} ${styles.mergerComparison} ${columns.length<=1?styles.compactComparison:''}`},
    h('thead',null,h('tr',null,['Date / draft from',...columns,'Evidence'].map(label=>h('th',{key:label},label)))),
    h('tbody',null,rows.map((row,index)=>{
      const previous=rows[index-1];
      const changed=Boolean(previous&&row.values.some((value,column)=>value!==previous.values[column]));
      const otherTerms=comparisonOtherTerms(row);
      return h('tr',{key:row.event.id,'data-version-change':!previous?'initial':changed?'changed':'unchanged'},
      h('th',{scope:'row'},h('time',null,row.date),row.sender!=='Not separately recorded'&&h('strong',null,row.sender.replace(/^representatives of /i,'')),
        h('small',{className:styles.changeLabel},!previous?'Initial recorded draft':changed?'Changed from prior draft':'No stated change from prior draft'),
        otherTerms.length>0&&h('details',{className:styles.otherTerms,'data-document-other-terms':true},h('summary',null,`Other terms (${otherTerms.length})`),
          h('dl',null,otherTerms.map((term,termIndex)=>{
            const priorText=comparisonOtherTermChange(term,previous);
            return h('div',{key:termIndex},h('dt',null,term.label||'Other term'),h('dd',null,term.text,
              priorText&&h('small',{className:styles.priorPosition},'Previously: '+priorText),
              h(Actions,{eventId:row.event.id,recordId:row.recordId,sourceUnits:term.source_units||row.sourceUnits,onOpen,onSource})));
          }))),
      ),
      row.values.map((value,column)=>h('td',{key:column},value||h('span',{className:styles.notStated},'Not stated in this draft summary'),
        value&&rows[index-1]?.values[column]&&value!==rows[index-1].values[column]&&h('small',{className:styles.priorPosition},'Previously: '+rows[index-1].values[column]))),
      h('td',null,h(Actions,{eventId:row.event.id,recordId:row.recordId,sourceUnits:row.sourceUnits,onOpen,onSource})));
    }))));
}

function ndaVersions(family) {
  const versions=new Map();
  for(const row of family.rows){
    if(!versions.has(row.event.id))versions.set(row.event.id,{...row,recordId:null,sourceUnits:[],terms:[],comparisonRows:[]});
    const version=versions.get(row.event.id);
    version.comparisonRows.push(row);
    version.sourceUnits=[...new Set([...version.sourceUnits,...row.sourceUnits])].sort((a,b)=>a-b);
  }
  return [...versions.values()].map(row=>{
    const card=row.event.card,terms=row.event.detail?.terms||[];
    const fallback=!card.standstill&&terms.find(term=>ndaSummaryDisplay(term.text).stated&&term.source_units?.length
      &&term.source_units.every(index=>row.event.source_units?.includes(index))
      &&row.event.preparedDetail?.display_claims?.some(claim=>claim.claim_id===term.id&&claim.text===term.text
        &&claim.owner_event_id===row.event.id&&claim.references?.some(reference=>reference.owner_event_id===row.event.id
          &&reference.evidence_span_ids?.length&&term.source_units.every(index=>reference.source_indices?.includes(index)))));
    const summary=ndaSummaryDisplay(card.standstill||fallback?.text);
    const additional=terms.filter(term=>term.text!==card.standstill&&term!==fallback&&!/entered into.*(?:non-disclosure|confidentiality) agreement/i.test(term.text));
    return {...row,comparisonIdentity:card.kind==='nda'?comparisonIdentity(row.comparisonRows):null,parties:card.parties?.join(' / ')||row.sender,standstill:summary.standstill,standstillStated:summary.stated,
      terms:[...new Set([summary.other,...additional.map(term=>term.text)].filter(Boolean))],
      sourceUnits:[...new Set([...row.sourceUnits,...additional.flatMap(term=>term.source_units||[])])].sort((a,b)=>a-b)};
  });
}

function NdaVersions({family,onOpen,onSource}) {
  const rows=ndaVersions(family);
  return h('div',{className:styles.tableWrap},h('table',{className:styles.provisions},
    h('thead',null,h('tr',null,['Date','Parties','Standstill and other terms','Evidence'].map(label=>h('th',{key:label},label)))),
    h('tbody',null,rows.map((row,index)=>{const previous=previousDocumentVersion(rows,index);return h('tr',{key:row.event.id,'data-document-version':row.event.id},
      h('td',null,h('time',null,row.date)),h('td',null,row.parties),
      h('td',null,h('dl',{className:styles.versionTerms},
        h('div',null,h('dt',null,'Standstill'),h('dd',null,row.standstill)),
        row.terms.map((text,termIndex)=>h('div',{key:termIndex},h('dt',null,'Other provisions'),h('dd',null,text)))),
        previous&&previous.standstillStated&&row.standstillStated&&previous.standstill!==row.standstill&&h('small',{className:styles.priorPosition},'Previously: '+previous.standstill)),
      h('td',null,h(Actions,{eventId:row.event.id,sourceUnits:row.sourceUnits,onOpen,onSource})));}))));
}

class DocumentTabs extends React.Component {
  constructor(props){super(props);this.state={active:props.families[0]?.name||null};}
  render(){
    const {families,sections}=this.props;
    const active=families.some(family=>family.name===this.state.active)?this.state.active:families[0]?.name;
    return h(React.Fragment,null,
      h('div',{className:styles.instrumentTabs,role:'tablist','aria-label':'Document instruments'},families.map((family,index)=>h('button',{
        type:'button',role:'tab',id:`document-tab-${index}`,key:family.name,'aria-selected':family.name===active,
        'aria-controls':`document-panel-${index}`,onClick:()=>this.setState({active:family.name})},family.name,
          h('small',null,new Set(family.rows.map(row=>row.event.id)).size)))),
      sections.map((section,index)=>React.cloneElement(section,{id:`document-panel-${index}`,role:'tabpanel',
        'aria-labelledby':`document-tab-${index}`,hidden:families[index].name!==active})));
  }
}

function LawyerDocumentsView({draft,selections,onOpen,onSource,detailRequired=false,detailReady=false,readingRevision,targetName}) {
  if(detailRequired&&!detailReady)return null;
  const events = Array.isArray(draft?.events) ? draft.events : [];
  const families=documentFamilies(events,selections,readingRevision,targetName);
  const hasSelections = Array.isArray(selections) && selections.length > 0;
  const sections=families.map(family=>{
    const comparison=family.name==='Merger agreement'?mergerPositions(family,targetName):null;
    const isComparison=Boolean(comparison?.columns.length),draftIds=new Set(comparison?.rows.map(row=>row.event.id));
    const otherRows=isComparison?family.rows.filter(row=>!draftIds.has(row.event.id)):[];
    return h('section',{key:family.name,className:styles.family,'data-document-family':family.name},
      family.name==='Non-disclosure agreement'?h(NdaVersions,{family,onOpen,onSource}):
      isComparison?h(MergerComparison,{family,onOpen,onSource,targetName}):h(DocumentVersions,{family,onOpen,onSource}),
      otherRows.length>0&&h('details',{'data-document-activity':true},h('summary',null,'Other document activity'),
        h(DocumentVersions,{family:{...family,rows:otherRows},onOpen,onSource})));
  });
  return h('div',{className:styles.root,'data-documents-view':true},
    families.length>0&&h(DocumentTabs,{families,sections}),
    !families.length&&h('p',{className:styles.empty},'No documents are recorded in this draft.'),
    !hasSelections&&h('section',{className:styles.empty,role:'status'},'Document selections are unavailable for this draft.'));
}

module.exports = {LawyerDocumentsView,documentSections,documentFamilies,documentFamilyName,documentIdentity,documentHeading,duplicateNdaField,duplicateSigningField,standaloneProposalDocument,mergerPositions,ndaVersions,documentVersions,previousDocumentVersion,documentSendingParty};
