'use strict';

function text(value) {
  return typeof value==='string'&&value.length>0?value:null;
}

function texts(value) {
  return Array.isArray(value)&&value.every(item=>typeof item==='string'&&item.length>0)?value.slice():[];
}

function validRecords(records) {
  return Array.isArray(records)&&records.length>0&&records.every(record=>record
    &&typeof record==='object'&&!Array.isArray(record)&&text(record.record_id)&&text(record.concept_id)
    &&record.value&&typeof record.value==='object'&&!Array.isArray(record.value));
}

function row(label,value,record) {
  return {label,text:value,record_ids:[record.record_id]};
}

function orderedParties(parties,companyName) {
  const unique=[];
  for(const party of texts(parties))if(!unique.includes(party))unique.push(party);
  if(!companyName||!unique.includes(companyName))return unique;
  return [companyName,...unique.filter(party=>party!==companyName)];
}

function confidentialitySigning(record) {
  const name=text(record.value.agreement_name);
  return record.concept_id==='process.signing'&&name
    &&(/\b(?:confidentiality|non[- ]disclosure|nondisclosure)\b.*\bagreement\b/i.test(name)
      ||/\bNDA\b/.test(name));
}

function explicitStandstill(records) {
  const values=[];
  for(const record of records) {
    if(record.concept_id==='confidentiality.standstill_terms'
      &&typeof record.value.contained_standstill_provisions==='boolean') {
      values.push(record.value.contained_standstill_provisions);
    }
  }
  const distinct=[...new Set(values)];
  if(distinct.length!==1)return 'Not stated';
  return distinct[0]?'Standstill included':'No standstill';
}

function ndaCard(records,{companyName,heading}) {
  const signings=records.filter(confidentialitySigning);
  if(signings.length!==1)return null;
  const signing=signings[0];
  const parties=orderedParties(signing.value.parties,companyName);
  if(parties.length<2)return null;
  const supporting=records.filter(record=>record===signing
    ||(record.concept_id==='confidentiality.standstill_terms'
      &&text(signing.occurrence_id)&&record.occurrence_id===signing.occurrence_id));
  return {kind:'nda',title:heading||'NDA signed',parties,standstill:explicitStandstill(supporting),
    record_ids:supporting.map(record=>record.record_id)};
}

function proposalCard(records,{heading}) {
  const proposals=records.filter(record=>record.concept_id==='bid.proposal');
  if(proposals.length!==1)return proposals.length?null:undefined;
  const record=proposals[0],value=record.value,party=text(value.bidder);
  if(!party)return null;
  const terms=[];
  const status=text(value.source_binding_characterisation);
  if(status)terms.push(row('Source characterisation',status,record));
  const consideration=text(value.consideration);
  if(consideration)terms.push(row('Consideration',consideration,record));
  else {
    const perShare=text(value.per_share_consideration)||text(value.per_share_price);
    const aggregate=text(value.aggregate_consideration)||text(value.aggregate_value);
    if(perShare)terms.push(row('Per-share consideration',perShare,record));
    if(aggregate)terms.push(row('Aggregate consideration',aggregate,record));
  }
  const label=text(value.proposal_label);
  if(label)terms.push(row('Proposal label',label,record));
  for(const condition of texts(value.conditions))terms.push(row('Condition',condition,record));
  if(!terms.length)return null;
  return {kind:'proposal',title:heading||'Proposal',partyLabel:'BIDDER',party,terms,note:null,
    record_ids:[record.record_id]};
}

function boardMarker(records,heading) {
  if(/\b(?:board|committee)\b/i.test(heading||''))return true;
  return records.some(record=>record.concept_id==='meeting.occurrence'
      &&/\b(?:board|committee)\b/i.test(text(record.value.meeting_label)||''))
    ||records.some(record=>record.concept_id==='governance.decision'
      &&/\b(?:board|committee)\b/i.test(text(record.value.decision_body)||''));
}

function normaliseConditionText(value) {
  return String(value||'').toLowerCase().replace(/[^a-z0-9$]+/g,' ').trim();
}

function conditionalMarkerCount(value) {
  return (String(value||'').match(/\b(?:provided that|subject to|only if|unless|if)\b/gi)||[]).length;
}

function conditionCovered(condition,action,subject) {
  const conditionText=normaliseConditionText(condition);
  const actionText=normaliseConditionText(action);
  if(conditionText&&normaliseConditionText(`${action||''} ${subject||''}`).includes(conditionText))return true;
  if(conditionalMarkerCount(condition)!==1||conditionalMarkerCount(action)!==1)return false;
  const inverted=/^\s*Unless\s+([^,]+),\s+(.+?)[.!?]?\s*$/i.exec(condition||'');
  if(!inverted)return false;
  const premise=normaliseConditionText(inverted[1]);
  const consequence=normaliseConditionText(inverted[2]);
  const premises=[premise];
  const namedProposal=/^(the .+ proposal)( .+)$/.exec(premise);
  const namedSubject=namedProposal?.[1].replace(/^the /,'');
  if(namedProposal&&normaliseConditionText(subject).includes(namedSubject)) {
    premises.push(`the proposal${namedProposal[2]}`);
  }
  return premises.some(candidate=>actionText.includes(`${consequence} unless ${candidate}`));
}

function determination(record) {
  const action=text(record.value.decision_action);
  if(!action)return null;
  const conditions=texts(record.value.conditions)
    .filter(condition=>!conditionCovered(condition,action,record.value.subject));
  const item={text:action,record_ids:[record.record_id]};
  if(conditions.length===1) {
    const unless=/^unless\s+([^,]+?)[.!?]?$/i.exec(conditions[0]);
    if(unless)item.condition={operator:'UNLESS',text:unless[1]};
    else item.lead=conditions[0];
  } else if(conditions.length>1)item.lead=conditions.join(' • ');
  return item;
}

function boardCard(records,{heading}) {
  if(!boardMarker(records,heading))return undefined;
  const meetings=records.filter(record=>record.concept_id==='meeting.occurrence');
  const decisions=records.filter(record=>record.concept_id==='governance.decision');
  const attendance=records.filter(record=>record.concept_id==='meeting.attendance')
    .map(record=>({role:text(record.value.attendee_role)||'Attendee',
      name:text(record.value.attendee_name),record_ids:[record.record_id]})).filter(person=>person.name);
  const determinations=decisions.map(determination).filter(Boolean);
  const subjects=[];
  for(const record of decisions) {
    const subject=text(record.value.subject);
    if(subject&&!subjects.includes(subject))subjects.push(subject);
  }
  const advice=records.filter(record=>record.concept_id==='adviser.advice');
  const assessments=[];
  for(const record of advice) {
    const adviser=text(record.value.adviser),stated=text(record.value.disclosed_substance);
    const attributed=adviser&&stated?`${adviser}: ${stated}`:null;
    if(attributed&&!assessments.includes(attributed))assessments.push(attributed);
  }
  if(!meetings.length&&!decisions.length)return null;
  const meetingLabel=meetings.length===1?text(meetings[0].value.meeting_label):null;
  return {kind:'board',title:heading||meetingLabel||'Board meeting',
    subject:subjects.length?subjects.join(' • '):null,attendees:attendance,determinations,
    assessment:assessments.length?assessments.join(' • '):null,
    record_ids:records.filter(record=>['meeting.occurrence','meeting.attendance','governance.decision','adviser.advice']
      .includes(record.concept_id)).map(record=>record.record_id),
    advice_record_ids:advice.map(record=>record.record_id)};
}

const GENERAL_TEXT_FIELDS=Object.freeze({
  'process.material_event':'description',
  'negotiation.event':'disclosed_position',
  'contact.event':'subject',
  'adviser.advice':'disclosed_substance',
  'adviser.opinion':'disclosed_conclusion'
});

function generalCard(records,{heading}) {
  if(!heading)return null;
  const points=[];
  for(const record of records) {
    if(record.concept_id==='contact.event') {
      const actors=texts(record.value.actors),form=text(record.value.contact_form);
      if(actors.length||form)points.push({text:[form,actors.join(' / ')].filter(Boolean).join(': '),
        record_ids:[record.record_id]});
    }
    const field=GENERAL_TEXT_FIELDS[record.concept_id],value=field&&text(record.value[field]);
    if(value)points.push({text:value,record_ids:[record.record_id]});
  }
  return points.length?{kind:'event',title:heading,points}:null;
}

function lawyerCardForRecords(records,{companyName,heading}={}) {
  if(!validRecords(records)||(companyName!==undefined&&!text(companyName))
    ||(heading!==undefined&&!text(heading)))return null;
  const board=boardCard(records,{heading});
  if(board!==undefined)return board;
  const proposal=proposalCard(records,{heading});
  if(proposal!==undefined)return proposal;
  const nda=ndaCard(records,{companyName,heading});
  if(nda)return nda;
  return generalCard(records,{heading});
}

module.exports={lawyerCardForRecords};
