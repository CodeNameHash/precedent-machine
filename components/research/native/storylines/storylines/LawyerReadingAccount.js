'use strict';

const React = require('react');
const {LawyerEventBody} = require('./LawyerEventBody');
const {DraftNoteEditor} = require('../../../../../storylines/components/storylines/DraftNoteEditor');
const {ProposalValueChart} = require('../../../../../storylines/components/storylines/ProposalValueChart');
const {LawyerProposalHistory,proposalHistoryPresentation}=require('./LawyerProposalHistory');
const {LawyerBackgroundView,LawyerBackgroundDetails}=require('../../../../../storylines/components/storylines/LawyerBackgroundView');
const {renderLawyerEventDetails} = require('../../../../../storylines/components/storylines/LawyerEventDetails');
const {SECTIONS,eventSourceIndices} = require('../../../../../storylines/lib/storylines/lawyer-reading-draft');
const {VIEW_NAMES,selectEvents,detailMatches,filterBoardAttendance,filterBoardMeetings,partyEventOptions} = require('../../../../../storylines/lib/storylines/lawyer-reading-views');
const {timelineCandidates,timelineRows} = require('../../../../../storylines/lib/storylines/lawyer-reading-timeline-groups');
const {meetingDisplayRows,meetingDisplayCard}=require('../../../../../storylines/lib/storylines/meeting-display-joins');
const {useLawyerReadingDemand} = require('../../../../../storylines/components/storylines/useLawyerReadingDemand');
const {priorProposalEvent}=require('../../../../../storylines/lib/storylines/lawyer-proposal-comparison');
const {adviserBackgroundRows}=require('../../../../../storylines/components/storylines/adviser-background-rows');
const {supplementaryBoardTopics}=require('../../../../../storylines/components/storylines/supplementary-board-topics');
const {presentationPartyName}=require('../../../../../storylines/lib/storylines/presentation-party-name');
const h = React.createElement;
const headings = {discussion:'Discussion',advice:'Advice and opinions',decisions:'Decisions and directions',terms:'Terms',follow_up:'After the event'};
const filters = [['all','All events'],['proposal','Proposals'],['board','Board meetings'],['nda','NDAs']];

function noteKey(revision,eventId,sourceMode='historical') {
  return 'lawyer-reading-notes:'+(sourceMode==='shared'?'shared:':'')+revision+':'+eventId;
}
function panelReturnTarget(trigger,fallback) {
  return trigger?.isConnected&&trigger.tabIndex>=0?trigger:fallback;
}
function revealPanelRecord(panel,recordId) {
  const record=panel?.ownerDocument.getElementById('lawyer-record-'+recordId);
  if(!record||!panel.contains(record))return false;
  for(let ancestor=record.parentElement;ancestor&&ancestor!==panel;ancestor=ancestor.parentElement){
    if(ancestor.tagName==='DETAILS')ancestor.open=true;
  }
  record.scrollIntoView({block:'nearest'});
  return true;
}
function visibleEvents(events,{kind='all',query='',groups=[]}) {
  return selectEvents(timelineCandidates(events,groups),{kind,query});
}
function detailRowsForPanel(event) {
  const repeated=new Set([event.card.title,...event.related.map(link=>link.basis)]);
  return Object.fromEntries(SECTIONS.map(section=>[section,event.detail[section].filter(row=>!repeated.has(row.text))]));
}
function readingLimitationsForDisplay(limitations) {
  return limitations.map(text=>/^\d+ facts? (?:is|are) withheld\.$/.test(text)
    ?text.replace(' withheld.',' withheld by event checks. This count does not include all source-review issues.')
    :text);
}

function InlineSource({indices,label='',sourceUnits,styles:s,onOpen,loading=false,error=null}) {
  const rows=sourceUnits.filter(unit=>indices.includes(unit.index));
  return h('details',{className:s.inlineSource,onToggle:event=>{if(event.currentTarget.open)onOpen?.(indices);}},
    h('summary',{'aria-label':label?'Source for '+label:'Source',title:label?'Source for '+label:'Source'},'Source'),
    loading&&h('p',{role:'status'},'Loading exact source…'),error&&h('p',{role:'alert'},error),
    rows.map(unit=>h('section',{key:unit.index},
      h('small',null,`Passage ${unit.index+1}`),h('blockquote',null,unit.text))));
}

function LawyerReadingAccount({draft,sourceUnits,revision,dealName,styles:s,persistNotes=false,readonlyNotes=false,hideSearch=false,fixture=false,agreementTermsHref=null,
  sourceMode='historical',view:suppliedView='timeline',initialEventId=null,viewSelections=null,viewIssues=[],demand=null,detailStyles={},
  route=null,notes:noteDemand=null,presentation=null,embedded=false}) {
  const router=require('next/compat/router').useRouter();
  const view=!embedded&&route&&router?.isReady&&Object.hasOwn(VIEW_NAMES,router.query.view)?router.query.view:suppliedView;
  const routeEventId=route&&router?.isReady
    ?(typeof router.query.event==='string'?router.query.event:null):initialEventId;
  const sharedReference=sourceMode==='shared'?`&source=shared&revision=${encodeURIComponent(revision)}`:'';
  const [selected,setSelected] = React.useState(null);
  const [tab,setTab] = React.useState('Detail');
  const [kind,setKind] = React.useState('all');
  const [query,setQuery] = React.useState('');
  React.useState('all');
  const [party,setParty] = React.useState({revision,view,key:''});
  const partyKey=party.revision===revision&&party.view===view?party.key:'';
  const proposalEntries=proposalHistoryPresentation(draft.events,presentation?.proposal_history,revision);
  const proposalEventIds=new Set(draft.events.filter(event=>event.card.kind==='proposal'||proposalEntries.has(event.id)).map(event=>event.id));
  const rawPartyOptions=partyEventOptions(draft.events,[...(viewSelections?.process||[]),
    ...[...proposalEntries.values()].flatMap(row=>[row.party,row.counterparty].filter(Boolean)
      .map(party=>({party,event_ids:[row.event_id]})))]);
  const partyOptions=[...rawPartyOptions.reduce((rows,row)=>{
    const party=presentationPartyName(row.party,dealName),prior=rows.get(party)||[];
    rows.set(party,[...new Set([...prior,...row.event_ids])]);return rows;
  },new Map())].map(([party,event_ids])=>({party,event_ids}));
  const [attendance,setAttendance] = React.useState({revision,view,key:''});
  const attendanceKey=attendance.revision===revision&&attendance.view===view?attendance.key:'';
  React.useEffect(()=>setAttendance({revision,view,key:''}),[revision,view]);
  const [topic,setTopic]=React.useState({revision,view,key:''});
  const topicKey=topic.revision===revision&&topic.view===view?topic.key:'';
  React.useEffect(()=>setTopic({revision,view,key:''}),[revision,view]);
  const boardTopics=[...(Array.isArray(viewSelections?.board_topics)?viewSelections.board_topics:[]),
    ...supplementaryBoardTopics(draft.events,presentation,revision)]
    .map(row=>row.topic_id==='closing_certainty'?{...row,label:'Signing and closing risk'}:row);
  const topicOptions=[...new Map(boardTopics.map(row=>[row.topic_id,row.label])).entries()];
  const [citation,setCitation] = React.useState(null);
  const [fullSource,setFullSource] = React.useState(false);
  const [note,setNote] = React.useState('');
  const [noteStatus,setNoteStatus] = React.useState('');
  const [pinnedHistory,setPinnedHistory]=React.useState(null);
  const panel = React.useRef(null);
  const adviserBackground = React.useRef(null);
  const lastTrigger = React.useRef(null);
  const notes = React.useRef(new Map());
  const [recordTarget,setRecordTarget]=React.useState(null);
  const recordRequest=React.useRef(0);
  React.useEffect(()=>()=>{recordRequest.current++;},[]);
  const {demandClient,eventDetails,viewEventDetails,loadedSources,panelLoad,sourceStatus,viewLoad,searchLoad,searchKey,
    loadPanelEvents,loadSourceRows,resetPanelRequests}=useLawyerReadingDemand({demand,revision,sourceUnits,view,kind,query});
  const timelineGroups=Array.isArray(viewSelections?.timeline_groups)?viewSelections.timeline_groups:[];
  const meetingGroups=Array.isArray(presentation?.meeting_display_joins)?presentation.meeting_display_joins:[];
  const byId=new Map(draft.events.map(event=>[event.id,event]));
  const mergedEvent=id=>eventDetails[id]||byId.get(id);
  const current=selected?.type==='event'?mergedEvent(selected.id):null;
  const recordScope=React.useRef(null);
  recordScope.current={revision,view,demandClient};
  React.useEffect(()=>{
    if(!recordTarget||recordTarget.request!==recordRequest.current||recordTarget.revision!==revision
      ||recordTarget.view!==view||recordTarget.client!==demandClient||selected?.type!=='event'
      ||selected.id!==recordTarget.eventId||tab!=='Detail'||panelLoad.loading||panelLoad.error)return;
    let active=true;
    const frame=requestAnimationFrame(()=>{
      if(active&&recordTarget.request===recordRequest.current&&recordTarget.revision===recordScope.current.revision
        &&recordTarget.view===recordScope.current.view&&recordTarget.client===recordScope.current.demandClient)
        if(revealPanelRecord(panel.current,recordTarget.recordId))setRecordTarget(null);
    });
    return ()=>{active=false;cancelAnimationFrame(frame);};
  },[recordTarget,current,selected,tab,revision,view,demandClient,panelLoad.loading,panelLoad.error]);
  const currentGroup=selected?.type==='group'?[...timelineGroups,...meetingGroups].find(group=>group.group_id===selected.id):null;
  const groupMembers=currentGroup?currentGroup.event_ids.map(mergedEvent):[];
  const hydratedDraft={...draft,events:draft.events.map(event=>eventDetails[event.id]||viewEventDetails?.[event.id]||event)};
  const matchingEvents=demandClient&&query.trim()
    ?(searchLoad.key===searchKey&&!searchLoad.loading&&!searchLoad.error
      ?searchLoad.eventIds.map(id=>byId.get(id)).filter(event=>event&&(view!=='proposals'||proposalEventIds.has(event.id))):[])
    :(view==='timeline'?visibleEvents(draft.events,{kind,query,groups:timelineGroups}):view==='proposals'
      ?selectEvents(draft.events.filter(event=>proposalEventIds.has(event.id)),{query})
      :selectEvents(draft.events,{view,kind,query}));
  const topicEvents=new Set(boardTopics.filter(row=>row.topic_id===topicKey).map(row=>row.event_id));
  const partyIds=new Set(partyOptions.find(row=>row.party===partyKey)?.event_ids||[]);
  const partyMatches=partyKey?matchingEvents.filter(event=>partyIds.has(event.id)):matchingEvents;
  const meetingMatches=filterBoardMeetings(partyMatches,presentation);
  const shown=view==='board'?filterBoardAttendance(meetingMatches,attendanceKey)
    .filter(event=>!topicKey||topicEvents.has(event.id))
    :view==='timeline'&&kind==='board'?meetingMatches:partyMatches;
  const proposalContextEvents=view==='proposals'?selectEvents(hydratedDraft.events.filter(event=>
    (proposalEventIds.has(event.id))&&(!partyKey||partyIds.has(event.id))),{query:demandClient?'':query})
    .filter(event=>!demandClient||!query.trim()||searchLoad.key===searchKey&&!searchLoad.loading&&!searchLoad.error&&searchLoad.eventIds.includes(event.id)):[];
  const proposalDealEvents=view==='proposals'?hydratedDraft.events.filter(event=>proposalEventIds.has(event.id)):[];
  const baseDisplayRows=view==='timeline'?timelineRows(shown,timelineGroups,{kind,query}):shown.map(event=>({type:'event',event}));
  const displayRows=['timeline','board'].includes(view)?meetingDisplayRows(baseDisplayRows,meetingGroups,draft.events):baseDisplayRows;
  const timelineSections=adviserBackgroundRows(displayRows,view==='timeline'?presentation:null);
  React.useEffect(()=>{
    if(view==='timeline'&&selected?.type==='event'&&timelineSections.background.some(row=>row.event.id===selected.id)
      &&adviserBackground.current)adviserBackground.current.open=true;
  },[view,selected?.id,revision]);
  const panelRecord=current?{type:'event',id:current.id,dateLabel:current.date.label,title:current.card.title,
    source_units:eventSourceIndices(current)}:currentGroup?{type:'group',id:currentGroup.group_id,
    dateLabel:currentGroup.date_label,title:currentGroup.title,source_units:currentGroup.source_units}
    :selected?.type==='source'?{type:'source',id:String(selected.index),dateLabel:'Background',title:`Passage ${selected.index+1}`,source_units:[selected.index]}:null;
  const selectionSources=panelRecord?.source_units||[];
  const sourceRows=Object.values(loadedSources).filter(unit=>fullSource||(citation||selectionSources).includes(unit.index)).sort((a,b)=>a.index-b.index);
  const panelSourceLoad=sourceStatus(fullSource?'all':(citation||selectionSources));
  React.useEffect(()=>{if(!routeEventId||!byId.has(routeEventId)){setSelected(null);resetPanelRequests();}},[view]);
  React.useEffect(()=>{if(view==='background')loadSourceRows('all');},[view,demandClient]);
  function focusPanel() {requestAnimationFrame(()=>{panel.current?.focus({preventScroll:true});panel.current?.scrollTo({top:0});});}
  function openParagraph(index,recordHistory=true){
    recordRequest.current++;setRecordTarget(null);
    if(recordHistory&&embedded&&route&&router?.isReady) {
      router.push({pathname:route.pathname,query:{...route.query,view,paragraph:String(index)}},undefined,{shallow:true,scroll:false});
    }else if(recordHistory)recordSelection(null);
    if(typeof document!=='undefined')lastTrigger.current=document.activeElement;
    setSelected({type:'source',index});setTab('Detail');setCitation(null);setFullSource(false);focusPanel();
  }
  function recordSelection(id,replace=false) {
    if(!route||!router?.isReady||router.query.event===id||(!id&&!router.query.event&&router.query.paragraph===undefined))return;
    const query={...route.query,view};
    if(id)query.event=id;
    router[replace?'replace':'push']({pathname:route.pathname,query},undefined,{shallow:true,scroll:false});
  }
  function startOpen(type,id,recordHistory=true) {
    recordRequest.current++;setRecordTarget(null);
    if(recordHistory)recordSelection(type==='event'?id:null);
    if(typeof document!=='undefined'&&!panel.current?.contains(document.activeElement))lastTrigger.current=document.activeElement;
    setSelected({type,id});setTab('Detail');setCitation(null);setFullSource(false);
    resetPanelRequests();
    if(readonlyNotes||noteDemand?.available===false){setNote('');setNoteStatus('');focusPanel();return;}
    const key=noteKey(revision,id,sourceMode);
    const cached=notes.current.get(key);
    try {
      setNote(cached?cached.value:sessionStorage.getItem(key)||'');
      setNoteStatus(cached?.persisted===false?'Browser storage is unavailable. Copy your note before leaving.':'Kept in this browser tab only.');
    } catch {setNote(cached?.value||'');setNoteStatus('Browser storage is unavailable. Copy your note before leaving.');}
    focusPanel();
  }
  function open(event,recordHistory=true) {
    startOpen('event',event.id,recordHistory);
    const prior=priorProposalEvent(byId.get(event.id),draft.events).prior_event;
    return loadPanelEvents([event.id,...(prior?[prior.id]:[])],{priorFor:event.id});
  }
  function openGroup(group) {startOpen('group',group.group_id);return loadPanelEvents(group.event_ids);}
  function openComments(event) {startOpen('event',event.id);setTab('Comments');return loadPanelEvents([event.id]);}
  // The card's own button takes focus: the card itself is not focusable.
  function cardOpener(node) {return node?.querySelector?.('[data-open-detail]')||node;}
  function eventCardNode(eventId) {
    return cardOpener(document.getElementById('lawyer-event-'+eventId)||document.getElementById('lawyer-group-'+
      meetingGroups.find(group=>group.event_ids.includes(eventId))?.group_id));
  }
  function close() {recordRequest.current++;setRecordTarget(null);recordSelection(null);setSelected(null);panelReturnTarget(lastTrigger.current,
    selected?.type==='group'?cardOpener(document.getElementById('lawyer-group-'+selected.id)):eventCardNode(selected?.id))?.focus({preventScroll:true});}
  function source(indices) {recordRequest.current++;setRecordTarget(null);setCitation(indices);setFullSource(false);setTab('Source');focusPanel();loadSourceRows(indices);}
  function openMatch(event,recordId) {
    const loaded=open(event),request=recordRequest.current,scope=recordScope.current;
    Promise.resolve(loaded).then(()=>{
      if(request!==recordRequest.current||scope.revision!==recordScope.current.revision
        ||scope.view!==recordScope.current.view||scope.demandClient!==recordScope.current.demandClient)return;
      setRecordTarget({request,revision:scope.revision,view:scope.view,client:scope.demandClient,eventId:event.id,recordId});
    }).catch(()=>{});
  }
  function openFromView(eventId,recordId) {
    const event=draft.events.find(row=>row.id===eventId);
    if(!event)return;
    if(recordId)openMatch(event,recordId);else open(event);
  }
  function sourceFromView(eventId,indices) {
    const event=draft.events.find(row=>row.id===eventId);
    if(!event)return;
    open(event);source(indices);
  }
  function jump(eventId,recordHistory=true) {
    const event=draft.events.find(row=>row.id===eventId);
    if(!event)return;
    if(!['timeline','board','proposals'].includes(view)||(view==='board'&&!filterBoardMeetings([event],presentation).length)||(view==='proposals'&&!proposalEventIds.has(event.id))) {
      window.location.assign(route?routeHref('timeline',eventId):
        `/storylines/admin/prototype/lawyer-timeline?view=timeline&event=${encodeURIComponent(eventId)}${fixture?'&fixture=1':''}${sharedReference}`);
      return;
    }
    setKind('all');setQuery('');setParty({revision,view,key:''});setAttendance({revision,view,key:''});setTopic({revision,view,key:''});open(event,recordHistory);
    requestAnimationFrame(()=>eventCardNode(event.id)?.scrollIntoView({block:'center'}));
  }
  function routeHref(nextView,eventId=null) {
    const query=new URLSearchParams({...route.query,...(embedded?{section:nextView==='advisers'?'advisers':'process'}:{}),view:nextView,
      ...(eventId?{event:eventId}:{})});
    return route.pathname+'?'+query;
  }
  function navigateView(event,nextView) {
    if(!route||!router?.isReady||event.button!==0||event.metaKey||event.ctrlKey||event.shiftKey||event.altKey)return;
    event.preventDefault();
    router.push(routeHref(nextView),undefined,{shallow:true,scroll:true});
  }
  function openAdvisers() {
    if(route&&router?.isReady)router.push(routeHref('advisers'),undefined,{shallow:true,scroll:!embedded});
    else window.location.assign(`/storylines/admin/prototype/lawyer-timeline?view=advisers${sharedReference}`);
  }
  function writeNote(value) {
    if(readonlyNotes)return;
    setNote(value);
    const key=noteKey(revision,panelRecord.id,sourceMode);
    notes.current.set(key,{value,persisted:false});
    try {sessionStorage.setItem(key,value);notes.current.set(key,{value,persisted:true});setNoteStatus('Kept in this browser tab only.');}
    catch {setNoteStatus('Browser storage is unavailable. Copy your note before leaving.');}
  }
  React.useEffect(()=>{setSelected(null);setNote('');setQuery('');setKind('all');},[revision,demand?.preview_id]);
  const paragraphQuery=embedded&&router?.isReady?router.query.paragraph:undefined;
  React.useEffect(()=>{
    if(paragraphQuery!==undefined&&/^\d+$/.test(paragraphQuery)&&Number(paragraphQuery)<(demand?.source_count||sourceUnits.length)) {
      openParagraph(Number(paragraphQuery),false);
    }else if(embedded)setSelected(value=>value?.type==='source'?null:value);
  },[paragraphQuery,revision,view]);
  React.useEffect(()=>{if(routeEventId&&byId.has(routeEventId)){
      if(selected?.type!=='event'||selected.id!==routeEventId){
        setKind('all');setQuery('');setParty({revision,view,key:''});setAttendance({revision,view,key:''});setTopic({revision,view,key:''});open(byId.get(routeEventId),false);
      }
    }
    else if(route)setSelected(value=>value?.type==='event'?null:value);},[routeEventId,view,revision,demand?.preview_id]);
  React.useEffect(()=>{
    if(currentGroup&&(currentGroup.kind==='MEETING_IDENTITY'
      ?!displayRows.some(row=>row.group?.group_id===currentGroup.group_id)
      :view!=='timeline'||kind!=='all'||query.trim()))setSelected(null);
    else if(current&&!shown.some(event=>event.id===current.id)){setSelected(null);recordSelection(null,true);}
  },[kind,query,attendanceKey,topicKey,partyKey]);
  React.useEffect(()=>{
    const handler=event=>{if(event.key==='Escape'&&selected)close();};
    window.addEventListener('keydown',handler);return()=>window.removeEventListener('keydown',handler);
  },[selected]);
  function inlineSource(indices,label='') {
    const status=sourceStatus(indices);
    return h(InlineSource,{indices,label,sourceUnits:Object.values(loadedSources),styles:s,onOpen:demandClient?loadSourceRows:null,
      loading:status.loading,error:status.error});
  }
  function eventDetail(event) {
    const history=Object.hasOwn(event.presentation||{},'topic_history')?event.presentation.topic_history:presentation?.topic_history;
    const pinned=pinnedHistory?.event_id===event.id&&pinnedHistory.reading_revision===revision?pinnedHistory:null;
    const valueHistory=Object.hasOwn(event.presentation||{},'proposal_value_history')?event.presentation.proposal_value_history:presentation?.proposal_value_histories?.[event.id];
    const valuePinned=['explicit-proposal-value-history/1','earlier-proposal-value-history/1'].includes(pinned?.schema);
    if(pinned)return h('section',{'aria-label':pinned.label},
      h('button',{type:'button',onClick:()=>setPinnedHistory(null)},'Back to event'),h('h3',null,pinned.label),
      valuePinned&&h('p',null,'Earlier disclosed values. No revision or response relationship is implied. Payment forms and conditions may differ.'),
      ...pinned.rows.map(row=>h('section',{key:row.claim_id||row.event_id},h('small',null,valuePinned?row.date.label||row.date.start:row.date),
        valuePinned?h('div',null,h('h4',null,'Consideration'),h('p',null,row.text)):h('blockquote',null,row.excerpt),inlineSource(row.source_units,pinned.label),
        !valuePinned&&h('details',null,h('summary',null,'Full detail'),h('p',null,row.text)),
        row.event_id!==event.id&&h('button',{type:'button',onClick:()=>{setPinnedHistory(null);jump(row.event_id);}},'Open event'))));
    const topics=boardTopics.filter(row=>row.event_id===event.id);
    return h(React.Fragment,null,topics.length>0&&h('section',{'aria-label':'Meeting topics'},
      h('h3',null,'Topics'),topics.map(row=>h('div',{key:row.assignment_id},row.label,' ',inlineSource(row.source_units,row.label)))),
      renderLawyerEventDetails({event,events:hydratedDraft.events,preparedDetail:event.preparedDetail||null,dealName,
        styles:s,detailStyles,inlineSource,onJump:jump,createElement:h,
        considerationAffordance:()=>h(require('../../../../../storylines/components/storylines/ReviewedTopicHistory').ReviewedTopicHistory,{history:valueHistory,eventId:event.id,
          revision,onPin:value=>{setPinnedHistory(value);panel.current?.focus({preventScroll:true});}}),
        topicAffordance:claimId=>h(require('../../../../../storylines/components/storylines/ReviewedTopicHistory').ReviewedTopicHistory,{history,eventId:event.id,
          claimId,revision,onPin:value=>{setPinnedHistory(value);panel.current?.focus({preventScroll:true});}})}));
  }
  const detail=current&&eventDetail(current);
  const groupDetail=currentGroup&&h('div',{className:s.structuredDetail},groupMembers.map((member,index)=>h('section',{
    key:member.id,'data-group-member':member.id},h('h3',null,currentGroup.member_labels?.[index]||member.date.label),
    h(LawyerEventBody,{card:member.card,eventId:member.id,proposalEntry:proposalEntries.get(member.id),presentation:member.presentation||presentation?.events?.[member.id],styles:s,dealName}),(!demandClient||eventDetails[member.id])&&eventDetail(member),
    inlineSource(eventSourceIndices(member),'this member'),h('button',{type:'button',className:s.related,onClick:()=>openComments(member)},
      'Open this event and its comments'))));
  function periodMarker(row,index,rows) {
    const period=item=>{
      const date=item?.type==='event'?item.event?.date:item?.members?.[0]?.date;
      if(date?.start)return date.start.slice(0,7);
      const label=date?.label||item?.group?.date_label||'';
      const monthNames='January|February|March|April|May|June|July|August|September|October|November|December';
      const match=label.match(new RegExp(`\\b(${monthNames})(?:\\s+(?:and|to|[–-])\\s+(?:${monthNames}))?\\s+(\\d{4})\\b`,'i'));
      if(match)return `${match[2]}-${String(new Date(`${match[1]} 1, 2000`).getMonth()+1).padStart(2,'0')}`;
      return label.match(/^(?:In |During )?((?:19|20)\d{2})$/)?.[1]||null;
    };
    const current=period(row);
    if(!current)return null;
    const prior=[...rows.slice(0,index)].reverse().map(period).find(Boolean);
    if(index>0&&current===prior)return null;
    const [year,month]=current.split('-'),monthName=Number(month)?new Intl.DateTimeFormat('en',{month:'long',timeZone:'UTC'}).format(new Date(`${year}-${month}-01T00:00:00Z`)):null;
    return h('div',{className:s.periodMarker},h('strong',null,year),monthName&&h('span',null,monthName));
  }
  function renderTimelineRow(row,index,rows) {
    if(row.type==='group')return h('section',{className:s.eventRow,key:row.group.group_id},
      h('div',{className:s.date,'data-relative-date':row.group.date_label.length>35||undefined},periodMarker(row,index,rows),h('time',null,row.group.date_label)),
      h('article',{id:'lawyer-group-'+row.group.group_id,className:`${s.eventBox} ${selected?.type==='group'&&selected.id===row.group.group_id?s.selected:''}`,
        'data-event-kind':'group',onClick:()=>openGroup(row.group)},
        h('button',{type:'button',id:'lawyer-open-'+row.group.group_id,className:s.openCue,'data-open-detail':true,
          'aria-label':`${row.group.date_label}: ${row.group.title}. Open grouped detail`,
          'aria-describedby':'lawyer-body-'+row.group.group_id,'aria-expanded':selected?.type==='group'&&selected.id===row.group.group_id,
          'aria-controls':'lawyer-reading-panel'},h('span',{'aria-hidden':true},'›')),h('div',{id:'lawyer-body-'+row.group.group_id},
          h(LawyerEventBody,{card:row.group.kind==='MEETING_IDENTITY'?meetingDisplayCard(row.group,row.members)
            :{kind:'event',title:row.group.title,points:[{text:row.group.summary}]},styles:s,dealName,boardExpanded:view==='board',
            ...(row.group.kind==='MEETING_IDENTITY'?{onAttendee:openAdvisers,
              presentation:row.members.find(event=>event.id===row.group.primary_event_id)?.presentation
                ||presentation?.events?.[row.group.primary_event_id]}:{})}),
          row.group.kind==='MEETING_IDENTITY'&&h('small',{'data-meeting-display-join':true},'Original filing and supplement describe one meeting.'))));
    const event=row.event;
    const dateQualifier=(event.presentation||presentation?.events?.[event.id])?.date_qualifier;
    const matches=demandClient?(searchLoad.detailMatches.get(event.id)||[]):detailMatches(event,query);
    const previous=event.card.kind==='proposal'?priorProposalEvent(event,draft.events):null;
    const priorCard=previous?.status==='PRIOR_AVAILABLE'?previous.prior_event?.card:null;
    const boardExpanded=view==='board';
    return h('section',{className:s.eventRow,key:event.id},
      h('div',{className:s.date,'data-relative-date':event.date.label.length>35||undefined},periodMarker(row,index,rows),h('time',null,event.date.label),
        dateQualifier&&h('small',{'data-date-qualifier':true,style:{display:'block',fontWeight:400},
          'data-source-units':dateQualifier.source_units.join(','),'data-record-ids':dateQualifier.record_ids.join(' ')},dateQualifier.text)),
      h('article',{id:'lawyer-event-'+event.id,className:`${s.eventBox} ${selected?.type==='event'&&selected.id===event.id?s.selected:''}`,
        'data-event-kind':proposalEntries.has(event.id)?'proposal':event.card.kind,onClick:()=>open(event)},
        h('button',{type:'button',id:'lawyer-open-'+event.id,className:s.openCue,'data-open-detail':true,
          'aria-label':`${event.date.label}: ${event.card.title}${event.card.party?', '+event.card.party:''}. Open detail`,
          'aria-describedby':'lawyer-body-'+event.id,'aria-expanded':selected?.type==='event'&&selected.id===event.id,
          'aria-controls':'lawyer-reading-panel'},h('span',{'aria-hidden':true},'›')),
        h('div',{id:'lawyer-body-'+event.id},h(LawyerEventBody,{card:event.card,eventId:event.id,proposalEntry:proposalEntries.get(event.id),presentation:event.presentation||presentation?.events?.[event.id],styles:s,
          onAttendee:openAdvisers,priorCard,boardExpanded,dealName}))),
      view==='board'&&query.trim()&&matches.length>0&&h('div',{className:s.searchMatches},
        matches.map(match=>h('button',{key:match.id,type:'button',onClick:()=>openMatch(event,match.id)},
          h('small',null,headings[match.section]),h('strong',null,match.topic),h('span',null,match.text),
          h('em',null,'Open in meeting detail ›')))));
  }
  return h('div',{className:`${s.root} ${panelRecord?`${s.withPanel} ${detailStyles.layout||''}`:''}`},
    !embedded&&h('aside',{className:s.navigation},h('div',{className:s.dealName},dealName),
      h('nav',{className:s.viewNavigation,'aria-label':'Deal views'},Object.entries(VIEW_NAMES).map(([key,label])=>h('a',{
        key,href:route?routeHref(key):`/storylines/admin/prototype/lawyer-timeline?view=${key}${fixture?'&fixture=1':''}${sharedReference}`,
        onClick:event=>navigateView(event,key),className:view===key?s.currentNav:undefined,'aria-current':view===key?'page':undefined},label)),
        sourceMode==='shared'&&!hideSearch&&h('a',{href:route?.searchHref||(route?routeHref('search'):'/storylines/admin/prototype/combined-search?'+new URLSearchParams({revision}))},'Search this deal'),
        agreementTermsHref&&h('a',{href:agreementTermsHref},'Agreement terms')),
      draft.limitations.length>0&&h('details',{className:s.healthWarnings},h('summary',null,'Health warnings'),
        h('ul',null,readingLimitationsForDisplay(draft.limitations).map((value,index)=>h('li',{key:index},value))))),
    h(embedded?'section':'main',{className:s.main},
      h('header',{className:s.pageHeader},h('div',null,h(embedded?'h3':'h1',null,VIEW_NAMES[view]||'Timeline'))),
      ['timeline','board','proposals'].includes(view)&&h('div',{className:s.filters},view==='timeline'?h('div',null,filters.map(([value,label])=>h('button',{
        key:value,type:'button','aria-pressed':kind===value,onClick:()=>setKind(value)},label)))
        :h('span',{className:s.resultCount},`${view==='board'?displayRows.length:shown.length} ${view==='board'?(displayRows.length===1?'meeting':'meetings'):'proposals and draft positions'}`),
        view==='board'&&h('input',{'aria-label':'Attendee contains',placeholder:'Attendee contains…',value:attendanceKey,
          onChange:event=>setAttendance({revision,view,key:event.target.value})}),
        view==='board'&&topicOptions.length>0&&h('select',{'aria-label':'Board topic',value:topicKey,
          onChange:event=>setTopic({revision,view,key:event.target.value})},h('option',{value:''},'All topics'),
          topicOptions.map(([key,label])=>h('option',{key,value:key},label))),
        partyOptions.length>0&&h('select',{'aria-label':'Party',value:partyKey,onChange:event=>setParty({revision,view,key:event.target.value})},
          h('option',{value:''},'All parties'),partyOptions.map(row=>h('option',{key:row.party,value:row.party},row.party))),
        h('input',{'aria-label':'Find a party or topic',placeholder:view==='board'?'Find discussion, advice or decision…':'Find a party or topic…',value:query,onChange:event=>setQuery(event.target.value)})),
      ['process','documents','advisers'].includes(view)&&viewIssues.length>0&&h('p',{role:'status'},'Some detailed views are unavailable for this draft. The timeline and its sources remain available.'),
      viewLoad.loading&&h('p',{role:'status'},`Loading ${(VIEW_NAMES[view]||'details').toLowerCase()}…`),viewLoad.error&&h('p',{role:'alert'},viewLoad.error),
      view==='background'?h(LawyerBackgroundView,{sourceUnits:Object.values(loadedSources),sourceCount:demand?.source_count||sourceUnits.length,
        selectedIndex:selected?.type==='source'?selected.index:null,onSelect:openParagraph,styles:s,...sourceStatus('all')}):
      view==='process'?h(require('../../../../../storylines/components/storylines/LawyerProcessView').LawyerProcessView,{draft:hydratedDraft,selections:viewSelections?.process,
        standaloneActivities:viewSelections?.standalone_activities,standaloneActivityRevision:viewSelections?.draft_revision,
        onStandaloneSource:index=>{const rows=require('../../../../../storylines/components/storylines/LawyerProcessView').checkedStandaloneActivities(viewSelections?.standalone_activities,viewSelections?.draft_revision,revision);if(rows.some(row=>row.source_units.includes(index)))openParagraph(index);},
        activityPeriods:viewSelections?.activity_periods,activityPeriodRevision:viewSelections?.draft_revision,
        readingRevision:revision,typedDataRequired:Boolean(demand),typedDataReady:viewLoad.loaded===true,
        typedDataLoading:Boolean(demand)&&!viewLoad.loaded&&!viewLoad.error,
        chartRows:viewSelections?.proposal_chart,targetName:dealName.split(' / ')[0],dealName,onOpen:openFromView,onSource:sourceFromView}):
      view==='documents'?h(require('../../../../../storylines/components/storylines/LawyerDocumentsView').LawyerDocumentsView,{draft:hydratedDraft,selections:viewSelections?.documents,readingRevision:revision,targetName:dealName.split(' / ')[0],
        detailRequired:Boolean(demand),detailReady:viewLoad.loaded===true,onOpen:openFromView,onSource:sourceFromView}):
      view==='advisers'?h(require('../../../../../storylines/components/storylines/LawyerAdvisersView').LawyerAdvisersView,{draft:hydratedDraft,selections:viewSelections?.advisers,
        targetName:dealName.split(' / ')[0],partyNames:dealName.split(' / ').map(value=>value.trim()),dealName,onOpen:openFromView,onSource:sourceFromView}):
      view==='proposals'?h(LawyerProposalHistory,{events:shown,contextEvents:proposalContextEvents,dealEvents:proposalDealEvents,entries:proposalEntries,dealName,
        priceChart:h(ProposalValueChart,{events:shown.filter(event=>event.card.kind==='proposal'),allEvents:draft.events,targetName:dealName.split(' / ')[0],dealName,
          limitations:draft.limitations,onOpen:jump,styles:s,proposalEntries,
          chartRows:sourceMode==='shared'?(Array.isArray(viewSelections?.proposal_chart)?viewSelections.proposal_chart:[]):undefined}),
        selectedEventId:selected?.type==='event'?selected.id:null,onOpen:open,
        loading:Boolean(demandClient&&query.trim()&&searchLoad.loading),error:demandClient&&query.trim()?searchLoad.error:null}):
      h('div',{className:s.timeline},(view==='timeline'?timelineSections.chronological:displayRows).map(renderTimelineRow),
        view==='timeline'&&timelineSections.background.length>0&&h('details',{ref:adviserBackground,
          key:revision,'data-adviser-background':true},h('summary',null,'Adviser background'),
          timelineSections.background.map(renderTimelineRow)),
        demandClient&&query.trim()&&searchLoad.loading&&h('p',{role:'status'},'Searching complete saved detail…'),
        demandClient&&query.trim()&&searchLoad.error&&h('p',{role:'alert'},searchLoad.error),
        shown.length===0&&!searchLoad.loading&&!searchLoad.error&&h('p',{role:'status'},'No matching events.')),
      draft.limitations.length>0&&h('details',{className:s.healthWarningsMobile},h('summary',null,'Health warnings'),
        h('ul',null,readingLimitationsForDisplay(draft.limitations).map((value,index)=>h('li',{key:index},value))))),
    panelRecord&&h('aside',{id:'lawyer-reading-panel',ref:panel,tabIndex:-1,className:s.panel,'aria-label':panelRecord.type==='source'?'Passage detail':'Event detail'},
      h('header',null,h('small',null,panelRecord.dateLabel),h('button',{type:'button','aria-label':panelRecord.type==='source'?'Close passage detail':'Close event detail',onClick:close},'×'),
        h('h2',null,panelRecord.title)),
      panelRecord.type!=='source'&&h('div',{className:s.panelTabs},['Detail','Source','Comments'].map(value=>h('button',{type:'button',key:value,
        'aria-pressed':tab===value,onClick:()=>{recordRequest.current++;setRecordTarget(null);setTab(value);setCitation(null);if(value==='Source')loadSourceRows(selectionSources);}},value))),
      panelRecord.type==='source'?h('div',{className:s.panelBody},h(LawyerBackgroundDetails,{index:selected.index,client:demandClient,
        onOpen:openFromView,onOpenGroup:openGroup,
        timelineItems:meetingDisplayRows(timelineRows(visibleEvents(draft.events,{kind:'all',query:'',groups:timelineGroups}),timelineGroups),meetingGroups,draft.events),styles:s})):
      h('div',{className:s.panelBody},panelLoad.loading&&tab==='Detail'&&h('p',{role:'status'},'Loading full event detail…'),
        panelLoad.error&&tab==='Detail'&&h('p',{role:'alert'},panelLoad.error),tab==='Detail'&&(detail||groupDetail),
        tab==='Source'&&h(React.Fragment,null,h('h3',null,'Background of the merger'),
          h('button',{type:'button',className:s.related,onClick:()=>{const next=!fullSource;setFullSource(next);if(next)loadSourceRows('all');}},fullSource?'Show cited passages':'Show full Background'),
          panelSourceLoad.loading&&h('p',{role:'status'},'Loading exact source…'),panelSourceLoad.error&&h('p',{role:'alert'},panelSourceLoad.error),
          sourceRows.map(unit=>h('section',{key:unit.index},h('h4',null,`Passage ${unit.index+1}`),h('blockquote',null,unit.text)))),
        tab==='Comments'&&(readonlyNotes?h('p',{role:'status'},'Comments are unavailable in this read-only preview.'):noteDemand?.available===false?h('p',{role:'status'},'Comment saving is not enabled for this preview.'):persistNotes?h(DraftNoteEditor,{key:sourceMode+':'+revision+':'+panelRecord.id,
          revision,eventId:panelRecord.id,fixture,sourceMode,
          storage:noteDemand?.storage,
          endpoint:noteDemand?.endpoint,requestContext:noteDemand?.request_context||null,
          registrationId:noteDemand?.registration_id||null,bindingId:noteDemand?.binding_id||null}):h('label',null,'Comment on this draft event',h('textarea',{value:note,onChange:event=>writeNote(event.target.value)}),
          h('small',{role:'status'},noteStatus),h('small',null,'Not sent to the project. Notes for older extraction records are not attached to these new draft events.'))))));
}

module.exports = {LawyerReadingAccount,InlineSource,noteKey,visibleEvents,detailRowsForPanel,readingLimitationsForDisplay,panelReturnTarget,revealPanelRecord};
