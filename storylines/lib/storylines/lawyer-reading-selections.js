'use strict';
const {SECTIONS,eventSourceIndices}=require('./lawyer-reading-draft');
const {isDeepStrictEqual}=require('node:util');
const exact=(value,keys)=>value&&typeof value==='object'&&!Array.isArray(value)
  &&isDeepStrictEqual(Object.keys(value).sort(),[...keys].sort());
const contentId=/^[a-z][a-z0-9-]*:[a-f0-9]{64}$/;
const explicitAdviserRole=value=>typeof value==='string'
  &&/^(?:legal counsel|financial advis(?:er|or)s?)(?:$| (?:to|for) \S)/i.test(value.trim());

function readingRecords(draft) {
  return draft.events.flatMap(event=>SECTIONS.flatMap(section=>event.detail[section].map(record=>({
    ...record,eventId:event.id,date:event.date,section
  }))));
}

function inspectViewSelections(value,draft,revision) {
  if(!value||value.draft_revision!==revision)return ['Detailed views do not match this draft.'];
  if(!Array.isArray(value.process)||!Array.isArray(value.documents))return ['Detailed view selections are unavailable.'];
  const events=new Set(draft.events.map(event=>event.id)),records=new Set(readingRecords(draft).map(row=>row.id));
  const sourceIndices=new Set(draft.events.flatMap(eventSourceIndices));
  const issues=[];
  if(value.activity_periods!==undefined&&(!Array.isArray(value.activity_periods)||!value.activity_periods.length
    ||new Set(value.activity_periods.map(row=>row?.record_id)).size!==value.activity_periods.length
    ||value.activity_periods.some(row=>!exact(row,['record_id','document_record_id','event_id','heading','text','period','source_units','review_id'])
      ||![row.record_id,row.document_record_id,row.review_id].every(id=>contentId.test(id||''))||!events.has(row.event_id)
      ||row.heading!=='Topics discussed during drafting'||typeof row.text!=='string'||!row.text.trim()||typeof row.period!=='string'||!row.period.trim()
      ||!Array.isArray(row.source_units)||!row.source_units.length||new Set(row.source_units).size!==row.source_units.length
      ||row.source_units.some(i=>!Number.isSafeInteger(i)||!sourceIndices.has(i)))))issues.push('An activity period is invalid.');
  if(value.board_topics!==undefined&&!Array.isArray(value.board_topics))issues.push('Board topics are unavailable.');
  const topicPairs=new Set();
  for(const row of Array.isArray(value.board_topics)?value.board_topics:[]){
    const event=draft.events.find(event=>event.id===row?.event_id),key=row?.event_id+'\0'+row?.topic_id;
    if(!exact(row,['event_id','topic_id','label','assignment_id','review_id','claim_ids','source_units'])
      ||event?.card?.kind!=='board'||topicPairs.has(key)||typeof row.topic_id!=='string'||!row.topic_id.trim()
      ||typeof row.label!=='string'||!row.label.trim()||!contentId.test(row.assignment_id||'')||!contentId.test(row.review_id||'')
      ||!Array.isArray(row.claim_ids)||new Set(row.claim_ids).size!==row.claim_ids.length||row.claim_ids.some(id=>!contentId.test(id))
      ||!Array.isArray(row.source_units)||!row.source_units.length||new Set(row.source_units).size!==row.source_units.length
      ||row.source_units.some(index=>!Number.isSafeInteger(index)||!sourceIndices.has(index)))issues.push('A Board topic is invalid.');
    topicPairs.add(key);
  }
  for(const lane of value.process) {
    if(typeof lane?.party!=='string'||!lane.party.trim()||!Array.isArray(lane.event_ids)||!lane.event_ids.length
      ||new Set(lane.event_ids).size!==lane.event_ids.length||lane.event_ids.some(id=>!events.has(id)))issues.push('A process selection is invalid.');
  }
  for(const group of value.documents) {
    if(!group||typeof group!=='object'||Array.isArray(group)){issues.push('A document selection is invalid.');continue;}
    if(group.discussion_contexts!==undefined&&(!Array.isArray(group.discussion_contexts)||!group.discussion_contexts.length
      ||new Set(group.discussion_contexts.map(row=>row?.record_id)).size!==group.discussion_contexts.length
      ||group.discussion_contexts.some(row=>!exact(row,['record_id','document_record_id','event_id','heading','text','period','source_units','review_id'])
        ||![row.record_id,row.document_record_id,row.review_id].every(id=>contentId.test(id||''))||!events.has(row.event_id)
        ||row.heading!=='Topics discussed during drafting'||typeof row.text!=='string'||!row.text.trim()
        ||typeof row.period!=='string'||!row.period.trim()||!Array.isArray(row.source_units)||!row.source_units.length
        ||new Set(row.source_units).size!==row.source_units.length||row.source_units.some(i=>!Number.isSafeInteger(i)||!sourceIndices.has(i)))))issues.push('A document discussion context is invalid.');
    if(typeof group?.title!=='string'||!group.title.trim()||!Array.isArray(group.record_ids)||!group.record_ids.length
      ||new Set(group.record_ids).size!==group.record_ids.length||group.record_ids.some(id=>!records.has(id)))issues.push('A document selection is invalid.');
    if(group.identity_labels!==undefined&&(!Array.isArray(group.identity_labels)
      ||new Set(group.identity_labels.map(row=>row?.record_id)).size!==group.identity_labels.length
      ||group.identity_labels.some(row=>!exact(row,['record_id','label'])||!group.record_ids?.includes(row.record_id)
        ||typeof row.label!=='string'||!row.label.trim())))issues.push('A document identity label is invalid.');
    if(group.document_dates!==undefined&&(!Array.isArray(group.document_dates)
      ||new Set(group.document_dates.map(row=>row?.record_id)).size!==group.document_dates.length
      ||group.document_dates.some(row=>!exact(row,['record_id','label','purpose','record_ref','field','evidence_span_ids','source_units'])
        ||!group.record_ids?.includes(row.record_id)||!/^\d{4}-\d{2}-\d{2}$/.test(row.label||'')
        ||!['DOCUMENTATION','EXECUTION'].includes(row.purpose)
        ||!exact(row.record_ref,['record_id','concept_id','record_kind','occurrence_id','selected_revision_id'])
        ||!contentId.test(row.record_ref.record_id||'')||!contentId.test(row.record_ref.selected_revision_id||'')
        ||(row.purpose==='DOCUMENTATION'?(row.field!=='event_date'||row.record_ref.concept_id!=='process.material_event'):
          (row.field!=='signing_date'||row.record_ref.concept_id!=='process.signing'))
        ||!Array.isArray(row.evidence_span_ids)||!row.evidence_span_ids.length||new Set(row.evidence_span_ids).size!==row.evidence_span_ids.length
        ||row.evidence_span_ids.some(id=>!contentId.test(id))
        ||!Array.isArray(row.source_units)||!row.source_units.length||new Set(row.source_units).size!==row.source_units.length
        ||row.source_units.some(i=>!Number.isSafeInteger(i)||!sourceIndices.has(i)))))
      issues.push('A document date reference is invalid.');
  }
  if(value.advisers!==undefined&&!Array.isArray(value.advisers))issues.push('Adviser selections are unavailable.');
  for(const adviser of Array.isArray(value.advisers)?value.advisers:[]) {
    const typed=adviser?.kind==='TYPED_IDENTITY',attendanceOnly=adviser?.kind==='ATTENDANCE_ONLY';
    if(!adviser||['adviser','role','timing'].some(field=>typeof adviser[field]!=='string'||!adviser[field].trim())
      ||!(adviser.client===null||(typeof adviser.client==='string'&&adviser.client.trim()))
      ||!Array.isArray(adviser.record_ids)||(!typed&&!attendanceOnly&&!adviser.record_ids.length)
      ||adviser.record_ids.some(id=>!records.has(id))||new Set(adviser.record_ids).size!==adviser.record_ids.length
      ||!Array.isArray(adviser.relationship_record_ids)||(!typed&&!attendanceOnly&&!adviser.relationship_record_ids.length)
      ||adviser.relationship_record_ids.some(id=>!adviser.record_ids.includes(id))
      ||!Array.isArray(adviser.attendance_names)||adviser.attendance_names.some(name=>typeof name!=='string'||!name.trim())) {
      issues.push('An adviser selection is invalid.');
    }
    if(typed){
      const item=adviser.identity_item,event=draft.events.find(row=>row.id===item?.event_id),sources=new Set(event?eventSourceIndices(event):[]);
      if(!exact(item,['record_id','event_id','source_units'])||!contentId.test(item.record_id)||!event
        ||!Array.isArray(item.source_units)||!item.source_units.length||new Set(item.source_units).size!==item.source_units.length
        ||item.source_units.some(index=>!Number.isSafeInteger(index)||!sources.has(index)))issues.push('An adviser identity selection is invalid.');
    }
    if(attendanceOnly&&(adviser.client!==null||!explicitAdviserRole(adviser.role)||adviser.record_ids?.length
      ||adviser.relationship_record_ids?.length||adviser.attendance_items?.length!==1
      ||adviser.attendance_items?.[0]?.name!==adviser.adviser||adviser.attendance_items?.[0]?.role!==adviser.role))
      issues.push('An adviser attendance-only selection is invalid.');
    if(adviser?.attendance_items!==undefined&&!Array.isArray(adviser.attendance_items)) {
      issues.push('Adviser attendance selections are unavailable.');
    }
    const attendanceKeys=new Set();
    for(const item of Array.isArray(adviser?.attendance_items)?adviser.attendance_items:[]) {
      const event=draft.events.find(row=>row.id===item?.event_id);
      const key=`${item?.event_id}\0${item?.name}\0${JSON.stringify(item?.source_units)}`;
      const matches=event?.card?.kind==='board'&&event.card.attendees.some(person=>
        person.name===item?.name&&person.role===item?.role&&isDeepStrictEqual(person.source_units,item?.source_units));
      if(!exact(item,['event_id','name','role','source_units'])||!matches||attendanceKeys.has(key)) {
        issues.push('An adviser attendance selection is invalid.');
      }
      attendanceKeys.add(key);
    }
  }
  if(value.timeline_groups!==undefined&&!Array.isArray(value.timeline_groups)) {
    issues.push('Timeline group selections are unavailable.');
  }
  const groupIds=new Set(),groupedEvents=new Set();
  for(const group of Array.isArray(value.timeline_groups)?value.timeline_groups:[]) {
    const members=Array.isArray(group?.event_ids)?group.event_ids.map(id=>draft.events.find(event=>event.id===id)):[];
    const expectedSources=[...new Set(members.flatMap(event=>event?eventSourceIndices(event):[]))].sort((a,b)=>a-b);
    const valid=exact(group,['group_id','date_label','title','summary','event_ids','source_units'])
      &&/^combined-timeline-group:[a-f0-9]{64}$/.test(group.group_id||'')&&!events.has(group.group_id)&&!groupIds.has(group.group_id)
      &&['date_label','title','summary'].every(field=>typeof group[field]==='string'&&group[field].trim()&&group[field].length<=20000)
      &&Array.isArray(group.event_ids)&&group.event_ids.length>=1&&new Set(group.event_ids).size===group.event_ids.length
      &&members.length===group.event_ids.length&&members.every(Boolean)
      &&members.every(event=>!groupedEvents.has(event.id))
      &&Array.isArray(group.source_units)&&isDeepStrictEqual(group.source_units,expectedSources);
    if(!valid)issues.push('A timeline group selection is invalid.');
    groupIds.add(group?.group_id);
    for(const id of Array.isArray(group?.event_ids)?group.event_ids:[])groupedEvents.add(id);
  }
  if(value.proposal_chart!==undefined&&!Array.isArray(value.proposal_chart)) {
    issues.push('Proposal chart selections are unavailable.');
  }
  const chartRows=Array.isArray(value.proposal_chart)?value.proposal_chart:[],metrics=new Set(),origins=new Map(),currencies=new Set();
  for(const row of chartRows) {
    const scoped=['OFFERED_PRICE','SOURCE_ADJUSTED_PRICE'].includes(row?.metric);
    const event=draft.events.find(item=>item.id===row?.event_id),sourceUnits=new Set(event?.source_units||[]);
    const valid=exact(row,['event_id','proposal_record_id','calculation_record_id','metric','value','currency','basis',
      'qualifier','label','source_units',...(scoped?['amount_source','range_role','input_label','calculation_subject','consideration_text']:[])])&&event?.card?.kind==='proposal'&&event.card.partyLabel==='FROM'
      &&contentId.test(row.proposal_record_id)&&contentId.test(row.calculation_record_id)
      &&row.proposal_record_id!==row.calculation_record_id
      &&['INITIAL','MAXIMUM','EQUIVALENT','OFFERED_PRICE','SOURCE_ADJUSTED_PRICE'].includes(row.metric)
      &&(!scoped||(['POINT','LOWER','UPPER'].includes(row.range_role)&&exact(row.amount_source,['kind','input_index'])
        &&((row.amount_source.kind==='RESULT'&&row.amount_source.input_index===null)
          ||(row.amount_source.kind==='INPUT'&&Number.isSafeInteger(row.amount_source.input_index)&&row.amount_source.input_index>=0))
        &&(row.input_label===null||typeof row.input_label==='string')&&typeof row.calculation_subject==='string'&&typeof row.consideration_text==='string'))
      &&Number.isFinite(row.value)&&row.value>0&&typeof row.currency==='string'&&row.currency.trim()
      &&row.basis==='PER_SHARE'&&['STATED','UP_TO','APPROXIMATE','APPROXIMATE_UP_TO'].includes(row.qualifier)
      &&(row.metric==='MAXIMUM'?row.qualifier==='UP_TO':row.qualifier!=='UP_TO')
      &&(row.qualifier!=='APPROXIMATE_UP_TO'||row.metric==='EQUIVALENT')
      &&typeof row.label==='string'&&row.label.trim()&&Array.isArray(row.source_units)&&row.source_units.length
      &&new Set(row.source_units).size===row.source_units.length
      &&row.source_units.every(index=>Number.isSafeInteger(index)&&index>=0&&sourceUnits.has(index));
    const metricKey=`${row?.event_id}\0${row?.metric}`+(scoped?`\0${row.calculation_record_id}\0${JSON.stringify(row.amount_source)}`:'');
    if(!valid||metrics.has(metricKey)||(origins.has(row.event_id)&&origins.get(row.event_id)!==row.proposal_record_id)) {
      issues.push('A proposal chart selection is invalid.');
    }
    metrics.add(metricKey);origins.set(row?.event_id,row?.proposal_record_id);currencies.add(row?.currency);
  }
  if(currencies.size>1)issues.push('Proposal chart selections use different currencies.');
  return issues;
}

module.exports={readingRecords,inspectViewSelections,explicitAdviserRole};
