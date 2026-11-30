'use strict';

const React = require('react');
const styles = require('../../../../../storylines/components/storylines/LawyerProcessView.module.css');
const h = React.createElement;
const {proposalChart}=require('../../../../../storylines/lib/storylines/lawyer-proposal-chart');
const {priorProposalEvent}=require('../../../../../storylines/lib/storylines/lawyer-proposal-comparison');
const {bidderMovement}=require('../../../../../lib/research/native-storylines/lib/storylines/process-bid-movement');
const {ProcessBidderMovement}=require('./ProcessBidderMovement');
const {presentationPartyName}=require('../../../../../storylines/lib/storylines/presentation-party-name');
const {acquisitionProposalScope}=require('../../../../../lib/research/native-storylines/lib/storylines/acquisition-proposal-scope');
const {companyIdentity}=require('../../../../../lib/research/native-storylines/lib/storylines/company-identity');

function displayPartyName(value,dealName) {
  return companyIdentity(value,{dealName})?.name||presentationPartyName(value,dealName);
}

function words(...parts) {
  return parts.filter(value => typeof value === 'string' && value).join(' ');
}

function processKind(event) {
  if (event.card.kind === 'nda') return 'nda';
  if (event.card.kind === 'proposal') return 'proposal';
  return 'process';
}

function checkedProcessRows(event,readingRevision) {
  const detail=event.preparedDetail;
  if(!readingRevision||detail?.schema!=='combined-event-detail/1'||detail.event?.event_id!==event.id
    ||detail.binding?.reading_revision!==readingRevision)return [];
  const owned=row=>row?.references?.length>0&&row.references.every(ref=>ref.owner_event_id===event.id
    &&ref.evidence_span_ids?.length>0&&ref.source_indices?.length>0);
  const rows=[],seen=new Set([event.card.title]);
  const add=(text,references)=>{
    if(typeof text!=='string'||!text.trim()||seen.has(text))return;
    seen.add(text);rows.push({text,source_units:[...new Set(references.flatMap(ref=>ref.source_indices))]});
  };
  for(const row of [...(detail.process?.actions||[]),...(detail.negotiation?.positions||[])]){
    if(!owned(row))continue;
    for(const key of ['description','disclosed_position']){
      const field=row.fields?.[key];if(field?.status==='STATED'&&owned(field))add(field.value,field.references);
    }
  }
  for(const row of detail.process?.contacts||[]){
    if(!owned(row))continue;
    const fields=['actors','contact_form','subject'].map(key=>row.fields?.[key]);
    if(fields.every(field=>field?.status==='STATED'&&owned(field))){
      const [actors,form,subject]=fields.map(field=>Array.isArray(field.value)?field.value.join(' / '):field.value);
      add(`${actors}: ${form}${/[.!?]$/.test(form)?'':'.'} ${subject}${/[.!?]$/.test(subject)?'':'.'}`,fields.flatMap(field=>field.references));
    }
  }
  for(const claim of detail.display_claims||[]){
    if(claim.status==='PROPOSED_SOURCE_BOUND_CLAIM'&&claim.owner_event_id===event.id&&owned(claim))add(claim.text,claim.references);
  }
  return rows;
}

function ProcessContent({event,onSource}) {
  const card = event.card;
  if (card.kind === 'nda') return h('dl',{className:styles.factRows},
    h('div',null,h('dt',null,'Parties'),h('dd',null,card.parties.join(' / '))),
    h('div',null,h('dt',null,'Standstill'),h('dd',null,card.standstill || 'Not stated')));
  if (card.kind === 'proposal') return h('dl',{className:styles.termRows},card.terms.map((term,index) =>
    h('div',{key:index},h('dt',null,term.label.replace(/^Initial consideration$/i,'Upfront consideration')),h('dd',null,
      words(term.prefix,term.emphasis,term.text),term.previous && h('small',null,term.previous)))));
  if (card.kind === 'board') return h('div',{className:styles.processText},
    card.subject && h('p',null,h('small',null,'Subject'),card.subject),
    card.assessment && h('p',null,h('small',null,'Assessment'),card.assessment),
    (card.determinations||[]).map((point,index)=>h('p',{key:index},point.text)));
  const points=card.points?.length?card.points:event.processDetailRows||[];
  const renderPoint=(point,index)=>h('p',{key:index},point.text,
    point.source_units?.length>0&&h('button',{type:'button',className:styles.activitySource,
      onClick:()=>onSource?.(event.id,point.source_units)},'Source'));
  return h('div',{className:styles.processText},points.slice(0,1).map(renderPoint),
    points.length>1&&h('details',null,h('summary',null,'Details'),points.slice(1).map(renderPoint)));
}

function ProcessEvent({event,onOpen,onSource,parties}) {
  const kind = processKind(event);
  return h('li',{className:styles.event,'data-event-kind':kind},
    h('time',{className:styles.date},event.date.label),
    h('article',{className:styles.card},
      h('div',{className:styles.identity,'data-kind':kind},
        h('small',null,kind === 'nda' ? 'NDA' : kind === 'proposal' ? 'PROPOSAL' : 'PROCESS'),
        h('strong',null,event.card.title)),
      h('div',{className:styles.body},parties?.length>0&&h('p',{className:styles.eventParties},`Process groups: ${parties.join(' / ')}`),h(ProcessContent,{event,onSource}),
        h('div',{className:styles.actions},
          h('button',{type:'button','data-action':'open',onClick:() => onOpen?.(event.id)},'Open detail'),
          h('button',{type:'button','data-action':'source',onClick:() => onSource?.(event.id,event.source_units)},'Source')))));
}

function processStages(events,selections,{readingRevision,typedDataRequired=false,typedDataReady=false}={}) {
  const definitions=[
    ['contacts','Contacts and process activity','Includes checked contacts and reported process actions. It does not imply active bidding.'],
    ['nda','NDA signing','Recorded NDA signing events, not a count of individual bidders or all confidentiality obligations.'],
    ['bids','Bidder proposals','Includes revised offers and oral indications. Target negotiation positions are separate.'],
    ['positions','Negotiations','Disclosed negotiation activity, topics and requests. Read each event for its conditions and any stated position or outcome.'],
    ['exclusivity','Exclusivity','Requests, conditional authority, changes and agreements remain distinct in each event.'],
    ['signings','Other document signing','Recorded signing events other than the checked NDA events.'],
    ['other','Other or unavailable detail','Retained Process events without one of these checked activity types. No stage is inferred from the card text.']
  ];
  const groups=definitions.map(([id,label,description])=>({id,label,description,events:[]}));
  const byStage=new Map(groups.map(group=>[group.id,group]));
  const selected=new Set(selections.flatMap(lane=>lane.event_ids||[]));
  let unavailable=0;
  for(const event of events){
    const detail=event.preparedDetail;
    const current=(!typedDataRequired||typedDataReady)&&detail?.schema==='combined-event-detail/1'
      &&detail.event?.event_id===event.id&&(!readingRevision||detail.binding?.reading_revision===readingRevision);
    const owned=(row,concept)=>row?.references?.length>0&&row.references.every(ref=>
      ref.owner_event_id===event.id&&ref.record_ref?.concept_id===concept
      &&ref.evidence_span_ids?.length>0&&ref.source_indices?.length>0);
    const exclusive=current&&(detail.process?.exclusivity||[]).some(row=>
      row.status==='STATED'&&row.action_state?.status==='STATED'
      &&['REQUESTED','CONDITIONALLY_AUTHORISED','PROPOSED_CHANGE','ENTERED','TERMINATED'].includes(row.action_state.value)
      &&owned(row,{
        REQUESTED:'exclusivity.request',CONDITIONALLY_AUTHORISED:'exclusivity.conditional_authorisation',
        PROPOSED_CHANGE:'exclusivity.proposed_term_change',ENTERED:'exclusivity.entered',TERMINATED:'exclusivity.termination'
      }[row.action_state.value]));
    if(!selected.has(event.id)&&!exclusive)continue;
    const stages=[];
    if(exclusive)stages.push('exclusivity');
    if(current&&selected.has(event.id)){
      if((detail.process?.contacts||[]).some(row=>owned(row,'contact.event'))
        ||(detail.process?.actions||[]).some(row=>owned(row,'process.material_event')))stages.push('contacts');
      if((detail.negotiation?.positions||[]).some(row=>owned(row,'negotiation.event')
        &&row.fields?.disclosed_position?.status==='STATED'))stages.push('positions');
      const signing=(detail.documents?.signings||[]).filter(row=>row.action_state?.status==='STATED'
        &&row.action_state.value==='SIGNED'&&owned(row,'process.signing'));
      const ndaIds=new Set((detail.nda?.signing||[]).filter(row=>row.status==='STATED'&&owned(row,'process.signing'))
        .flatMap(row=>row.references.map(ref=>ref.record_ref.record_id)));
      if(signing.some(row=>row.references.some(ref=>ndaIds.has(ref.record_ref.record_id))))stages.push('nda');
      if(signing.some(row=>row.references.every(ref=>!ndaIds.has(ref.record_ref.record_id))))stages.push('signings');
      const origin=detail.proposal?.origin;
      if(origin?.status==='STATED'&&typeof origin.is_bidder_proposal==='boolean'){
        if(origin.is_bidder_proposal&&typeof origin.actor==='string'&&origin.actor.trim()
          &&(origin.target===null||(typeof origin.target==='string'&&origin.target.trim()&&origin.actor!==origin.target))
          &&owned(origin,'bid.proposal'))stages.push('bids');
        if(!origin.is_bidder_proposal&&owned(origin,'negotiation.event'))stages.push('positions');
      }
    }
    if(!current)unavailable++;
    if(!stages.length)stages.push('other');
    for(const id of new Set(stages))byStage.get(id).events.push(event);
  }
  return {groups,unavailable,complete:(!typedDataRequired||typedDataReady)&&unavailable===0};
}

function processOverview(events,selections,{chartRows,targetName,dealName=targetName,readingRevision,typedDataRequired=false,typedDataReady=false}={}) {
  const partyName=value=>displayPartyName(value,dealName);
  const ids=new Set(selections.flatMap(lane=>lane.event_ids||[]));
  const selected=events.filter(event=>ids.has(event.id));
  const participants=[...new Set(selections.map(lane=>lane.party).filter(Boolean))];
  const ndas=selected.filter(event=>event.card?.kind==='nda');
  const useTyped=typedDataRequired||events.some(event=>event.preparedDetail||event.preparedDetailStatus);
  const typedComplete=!typedDataRequired||typedDataReady;
  const boundDetail=event=>event.preparedDetail?.schema==='combined-event-detail/1'
    &&event.preparedDetail.event?.event_id===event.id
    &&(!readingRevision||event.preparedDetail.binding?.reading_revision===readingRevision);
  const proposals=selected.filter(event=>event.card?.kind==='proposal');
  const origins=proposals.map(event=>boundDetail(event)?event.preparedDetail.proposal?.origin:null);
  const completeOrigins=typedComplete&&origins.every((origin,index)=>origin?.status==='STATED'
    &&typeof origin.is_bidder_proposal==='boolean'&&origin.references?.length
    &&origin.references.every(ref=>ref.owner_event_id===proposals[index].id)
    &&(!origin.is_bidder_proposal||(typeof origin.actor==='string'&&origin.actor.trim()
      &&(origin.target===null||(typeof origin.target==='string'&&origin.target.trim()&&origin.actor!==origin.target))
      &&origin.references.every(ref=>ref.record_ref?.concept_id==='bid.proposal'))));
  const excludedAssetProposals=(!useTyped||completeOrigins)?proposals.flatMap(event=>{
    const scope=acquisitionProposalScope(event,readingRevision);
    return ['ASSET_PURCHASE','COLLABORATION'].includes(scope.kind)?[{event,...scope}]:[];
  }):[];
  const excludedIds=new Set(excludedAssetProposals.map(row=>row.event.id));
  const eligibleOrigin=(origin,index)=>origin?.is_bidder_proposal&&!excludedIds.has(proposals[index].id)
    &&partyName(origin.actor)!==partyName(targetName);
  const bidders=useTyped?(completeOrigins?[...new Set(origins.filter(eligibleOrigin).map(origin=>partyName(origin.actor)))]:null)
    :targetName?[...new Set(proposals.filter(event=>!excludedIds.has(event.id)&&event.card.partyLabel==='FROM'&&event.card.party&&partyName(event.card.party)!==partyName(targetName))
      .map(event=>partyName(event.card.party)))]:null;
  const proposalCount=useTyped?(completeOrigins?origins.filter(eligibleOrigin).length:null)
    :targetName?proposals.filter(event=>!excludedIds.has(event.id)&&event.card.partyLabel==='FROM'&&event.card.party&&partyName(event.card.party)!==partyName(targetName)).length:null;
  let increases=null,uncompared=0,compared=0;
  if(Array.isArray(chartRows)&&targetName&&(!useTyped||completeOrigins)
    &&!chartRows.some(row=>['OFFERED_PRICE','SOURCE_ADJUSTED_PRICE'].includes(row.metric))) {
    const {points}=proposalChart(events,targetName,chartRows),byId=new Map(points.map(point=>[point.eventId,point]));
    const comparisonEvents=useTyped?proposals.filter((event,index)=>eligibleOrigin(origins[index],index)):events.filter(event=>!excludedIds.has(event.id));
    increases=[];
    for(const event of selected.filter(event=>event.card?.kind==='proposal'&&event.card.partyLabel==='FROM'
      &&partyName(event.card.party)!==partyName(targetName)&&!excludedIds.has(event.id)
      &&acquisitionProposalScope(event,readingRevision).kind!=='OWNERSHIP_ONLY'&&(!useTyped||comparisonEvents.includes(event)))) {
      const previous=priorProposalEvent(event,comparisonEvents);
      if(previous.status==='NO_PRIOR')continue;
      const prior=previous.prior_event,currentPoint=byId.get(event.id),priorPoint=byId.get(prior?.id);
      const current=currentPoint?.maximum||currentPoint?.equivalent,old=priorPoint?.maximum||priorPoint?.equivalent;
      if(!prior||!current||!old||![current.qualifier,old.qualifier].every(value=>['STATED','UP_TO'].includes(value))||
        current.currency!==old.currency||current.basis!==old.basis) {uncompared++;continue;}
      compared++;
      if(current.value>old.value)increases.push({event,prior,current,previous:old});
    }
  }
  const preparedEvents=events.filter(event=>boundDetail(event)
    &&Array.isArray(event.preparedDetail.process?.exclusivity));
  const states={REQUESTED:'Requested',CONDITIONALLY_AUTHORISED:'Conditionally authorised',
    PROPOSED_CHANGE:'Proposed change',ENTERED:'Agreement entered',TERMINATED:'Agreement terminated'};
  const exclusivity=useTyped?(!typedComplete?[]:preparedEvents.flatMap(event=>{
    const detail=event.preparedDetail,seen=new Set(),claims=[],supportingClaims=[];
    for(const record of detail.process.exclusivity){
      const state=record.action_state?.status==='STATED'&&states[record.action_state.value];
      const refs=record.references||[];
      if(!state||record.status!=='STATED'||!refs.length||refs.some(ref=>ref.owner_event_id!==event.id))continue;
      const id=refs[0].record_ref.record_id,value=record.value||{},held=new Set((record.held_fields||[]).map(row=>row.field));
      const labels={requester:'Requester',counterparty:'Counterparty',authorised_counterparty:'Counterparty',
        proposer:'Proposer',parties:'Parties',scheduled_end_at:'Scheduled end',proposed_scheduled_end_at:'Proposed end',
        actual_end_at:'Actual end',prior_scheduled_end_at:'Previous scheduled end',conditions:'Conditions'};
      const fields=Object.entries(labels).filter(([key])=>!held.has(key)&&value[key]!=null)
        .map(([key,label])=>`${label}: ${Array.isArray(value[key])?value[key].join('; '):value[key]}`);
      const source_units=[...new Set(refs.flatMap(ref=>ref.source_indices||[]))];
      claims.push({text:[state,...fields].join('. '),source_units,record_id:id});
      for(const claim of detail.display_claims||[]){
        if(seen.has(claim.claim_id)||!record.claim_ids?.includes(claim.claim_id)
          ||!claim.references?.some(ref=>ref.record_ref.record_id===id))continue;
        seen.add(claim.claim_id);
        supportingClaims.push({text:claim.text,source_units:[...new Set(claim.references.flatMap(ref=>ref.source_indices||[]))],claim_id:claim.claim_id});
      }
    }
    return claims.length?[{event,claims,supportingClaims}]:[];
  })):selected.flatMap(event=>{
    const card=event.card,titleMatch=/\bexclusiv(?:ity|e|ely)\b/i.test(card.title||'');
    const rows=card.kind==='proposal'?(card.terms||[]).map(term=>({...term,text:words(term.prefix,term.emphasis,term.text)})):
      card.kind==='board'?(card.determinations||[]):(card.points||[]);
    const claims=rows.filter(row=>titleMatch||/\bexclusiv(?:ity|e|ely)\b/i.test(words(row.label,row.text)));
    return claims.length?[{event,claims}]:[];
  });
  const participantRows=participants.map(party=>({party,
    events:selected.filter(event=>selections.some(lane=>lane.party===party&&lane.event_ids?.includes(event.id))),
    ndas:ndas.filter(event=>event.card.parties.some(name=>partyName(name)===party)),
    offers:useTyped&&completeOrigins?proposals.filter((event,index)=>eligibleOrigin(origins[index],index)&&partyName(origins[index].actor)===party):null}));
  const bidderEvents=useTyped?(completeOrigins?proposals.filter((event,index)=>eligibleOrigin(origins[index],index)):[])
    :proposals.filter(event=>!excludedIds.has(event.id)&&event.card.partyLabel==='FROM'&&partyName(event.card.party)!==partyName(targetName));
  const bidderStats=targetName?bidderMovement({events,bidderEvents,parties:bidders||[],targetName,chartRows,partyName}):[];
  if(Array.isArray(chartRows)){
    const chartPoints=new Map(proposalChart(events,targetName,chartRows).points.map(point=>[point.eventId,point]));
    for(const row of bidderStats)for(const step of row.steps){
      step.point=chartPoints.get(step.event.id)||null;
      step.priorPoint=step.priorEvent?chartPoints.get(step.priorEvent.id)||null:null;
    }
  }
  return {participants,participantRows,ndas,bidders,proposalCount,increases,uncompared,compared,exclusivity,
    bidderStats,excludedAssetProposals,
    bidderState:useTyped?(completeOrigins?'TYPED':'UNAVAILABLE'):'SAVED_CARD_WORDING',
    exclusivityState:useTyped?(typedComplete&&preparedEvents.length?'TYPED':'UNAVAILABLE'):'SAVED_CARD_WORDING'};
}

function Overview({overview,onOpen,onSource}) {
  const metric=(label,value,content)=>h('div',{key:label},h('dt',null,label),h('dd',null,
    value===null?h('span',{className:styles.unavailable},'Not available'):h('strong',null,value),content));
  const openEvent=(event,label)=>h('button',{key:event.id,type:'button',onClick:()=>onOpen?.(event.id)},label);
  const sourceClaim=(event,claim,index)=>h('p',{key:claim.claim_id||claim.record_id||index},claim.text,
    h('button',{type:'button',className:styles.activitySource,onClick:()=>onSource?.(event.id,claim.source_units||event.source_units)},'Source'));
  return h('section',{className:styles.overview,'aria-label':'Process overview'},
    h('h2',null,'Process at a glance'),
    h('section',{className:styles.participation,'aria-label':'Participation'},
    h('h3',{className:styles.metricHeading},'Participation'),
    h('p',{className:styles.metricScope},'Groups, agreements and bidders are different measures, not a conversion rate.'),
    h('details',{className:styles.participationTable},h('summary',null,'Participation by party'),
      h('p',null,'Recorded participation, not sequential drop-off. A blank record does not establish that an activity did not occur.'),
      h('table',null,h('thead',null,h('tr',null,['Party / group','Process history','NDA signing','Bidder proposals'].map(label=>h('th',{key:label,scope:'col'},label)))),
        h('tbody',null,overview.participantRows.map(row=>h('tr',{key:row.party},h('th',{scope:'row'},row.party),
          ...[row.events,row.ndas,row.offers].map((events,index)=>h('td',{key:index},events===null?'Not available':events.length===0?'Not recorded':
            h('details',null,h('summary',null,`${events.length} ${index===2?'offers':'entries'}`),events.map(event=>h('div',{key:event.id},
              openEvent(event,`${event.date.label} · ${event.card.title}`),event.source_units?.length>0&&h('button',{type:'button',className:styles.activitySource,
                onClick:()=>onSource?.(event.id,event.source_units)},'Source'))))))))))),
    h('dl',{className:styles.participationMetrics},
      metric('Process groups',overview.participants.length,h(React.Fragment,null,
        h('span',null,'Includes collective groups where disclosed'),
        h('details',null,h('summary',null,'View groups'),h('ul',{className:styles.participantNames},
          overview.participants.map(party=>h('li',{key:party},party)))))),
      metric('NDA entries',overview.ndas.length,h('details',null,h('summary',null,'View agreements'),
        h('div',{className:styles.overviewLinks},overview.ndas.map(event=>openEvent(event,`${event.card.parties.join(' / ')} · ${event.date.label}`))))),
      metric('Distinct bidders',overview.bidders?.length??null,h('span',null,overview.bidders?.join(', ')||
        (overview.bidderState==='UNAVAILABLE'?'Complete checked proposal identities are not yet available.':overview.bidders?'No bidder proposals in these lanes.':'Target identity is required.'))))),
    overview.bidderStats.length>0&&h('section',{className:styles.bidderMovement,'aria-label':'Bidder movement'},
      h('h3',{className:styles.metricHeading},'Bidder movement'),
      h('div',{className:styles.bidderTableWrap},h('table',null,
        h('thead',null,h('tr',null,['Bidder','Bids','First stated value','Latest stated value','Change'].map(label=>h('th',{key:label},label)))),
        h('tbody',null,overview.bidderStats.map(row=>h('tr',{key:row.party},
          h('th',{scope:'row'},row.party),h('td',null,row.bids),h('td',null,row.first?.label||'Not comparable'),
          h('td',null,row.latest?.label||'Not comparable'),h('td',{className:row.delta>0?styles.positive:undefined},
            row.delta===null?'Not comparable':row.delta===0?'No change':`${row.delta>0?'+':''}$${row.delta.toFixed(2)} per share`))))))),
    h('section',{className:styles.bidding,'aria-label':'Bidding activity'},
    h('h3',{className:styles.metricHeading},'Bidding activity'),
    h('dl',{className:styles.biddingMetrics},
      metric('Offers',overview.proposalCount,h('span',null,'Includes revised offers; excludes negotiation positions')),
      metric('Price increases',overview.increases?.length??null,overview.increases===null
        ?h('span',null,'Comparable per-share values are unavailable. No amounts are inferred from text.')
        :h(React.Fragment,null,
        h('span',null,`${overview.compared} comparable steps; ${overview.uncompared} not counted`),
        h('details',null,h('summary',null,'View comparisons'),
        h('div',{className:styles.overviewLinks},overview.increases.map(({event,prior,current,previous})=>h('div',{key:event.id},
          openEvent(event,`${event.card.party} · ${event.date.label}`),h('span',null,`${previous.label} → ${current.label}`),
          openEvent(prior,`Previous: ${prior.date.label}`))))))))),
    h('details',{className:styles.countMethod},h('summary',null,'How these counts work'),
      h('p',{className:styles.overviewNote},'Counts cover this saved process view. A process group can include several parties. NDA entries count signing events, not individual signatories. Distinct bidders submitted a proposal or oral indication; target counterproposals are excluded. Offers include revisions, so one bidder can account for several offers.'),
      h('p',{className:styles.overviewNote},'Price increases compare exact headline amounts with the previous same-bidder proposal on a compatible basis. Maximum amounts include contingent payments, not expected value. Approximate amounts are not counted. Repeated prices and revised terms alone are not increases.')),
    overview.exclusivityState==='UNAVAILABLE'&&h('p',{className:styles.overviewNote,role:'status'},
      'Exclusivity record details are not yet available. No complete activity list is shown.'),
    overview.exclusivityState==='SAVED_CARD_WORDING'&&h('p',{className:styles.overviewNote},
      'Exclusivity mentions below come from saved card wording. Full record details are unavailable.'),
    overview.exclusivity.length>0&&h('details',{className:styles.activity,open:true},h('summary',null,'Exclusivity activity'),
      h('p',{className:styles.overviewNote},'Reported activity, not continuous periods. Requests and conditional authority are not agreements.'),
      h('ol',null,overview.exclusivity.map(({event,claims,supportingClaims})=>h('li',{key:event.id},h('time',null,event.date.label),h('div',null,
        openEvent(event,event.card.title),claims.map((claim,index)=>sourceClaim(event,claim,index)),
        supportingClaims?.length>0&&h('details',{'data-process-supporting-wording':event.id},
          h('summary',null,'Full source-linked wording'),supportingClaims.map((claim,index)=>sourceClaim(event,claim,index)))))))));
}

class ProcessBrowser extends React.Component {
  constructor(props){super(props);this.state={mode:'party',stage:null};this.stageNodes=new Map();}
  render(){
    const {lanes,stages,onOpen,onSource,activityPeriods}=this.props,mode=this.state.mode;
    const parties=new Map();
    for(const lane of lanes)for(const event of lane.events){
      if(!parties.has(event.id))parties.set(event.id,[]);
      parties.get(event.id).push(lane.label);
    }
    const groups=mode==='party'?lanes:stages.groups;
    return h('section',{className:styles.browser,'aria-label':'Process histories'},
      h('section',{className:styles.activityMap,'aria-label':'Activity map'},
        h('h2',null,'Explore process activity'),
        h('p',null,'Choose an activity to open its history. These activities can overlap; they do not show parties dropping out.'),
        h('div',{className:styles.activityTiles},stages.groups.map(group=>h('button',{
          key:group.id,type:'button','data-activity-stage':group.id,
          'aria-pressed':mode==='stage'&&this.state.stage===group.id,
          onClick:()=>this.setState({mode:'stage',stage:group.id},()=>{
            const node=this.stageNodes.get(group.id);if(node){node.open=true;
              node.querySelector('summary')?.focus({preventScroll:true});node.scrollIntoView({block:'nearest'});}
          })},h('span',null,group.label),h('strong',null,stages.complete?group.events.length:'Not complete'),
          h('small',null,stages.complete?'recorded events':'Checked details still loading or unavailable'))))),
      h('div',{className:styles.viewControls},h('div',{className:styles.viewSwitch,role:'group','aria-label':'Group process events'},
        [['party','By party'],['stage','By stage']].map(([value,label])=>h('button',{key:value,type:'button',
          'aria-pressed':mode===value,onClick:()=>this.setState({mode:value})},label))),
        h('p',{className:styles.viewNote},mode==='party'?'Follow each disclosed party or collective group through time.':
          'Overlapping activity groups, not a funnel. An event can appear in more than one stage. Events keep their saved reading order.')),
      h(ActivityPeriods,{rows:activityPeriods,onSource}),
      mode==='stage'&&!stages.complete&&h('p',{className:styles.stageNotice,role:'status'},
        'Stage details are not fully available. Unclassified events remain below; stage counts are not complete totals.'),
      groups.map(group=>h('details',{className:styles.lane,key:`${mode}-${group.id}`,
        open:mode==='stage'&&this.state.stage===group.id?true:undefined,
        ref:node=>{if(mode==='stage'){if(node)this.stageNodes.set(group.id,node);else this.stageNodes.delete(group.id);}},
        'data-process-stage':mode==='stage'?group.id:undefined},
        h('summary',{className:styles.laneHeader},h('small',null,mode==='party'?'PARTICIPANT / GROUP':'ACTIVITY STAGE'),h('h2',null,group.label),
          h('span',null,`${group.events.length} recorded ${group.events.length===1?'event':'events'}`)),
        group.description&&h('p',{className:styles.stageDescription},group.description),
        group.events.length?h('ol',{className:styles.events},group.events.map(event=>h(ProcessEvent,{
          key:event.id,event,onOpen,onSource,parties:mode==='stage'?parties.get(event.id):null
        }))):h('p',{className:styles.laneEmpty},mode==='stage'&&!stages.complete?'Checked details are unavailable or no matching events have loaded.':'No selected events in this group.'))));
  }
}

function ReportedProcessTotals({reading,readingRevision}) {
  const summaries=reading?.process_summaries;
  if (!Array.isArray(summaries) || summaries.length === 0) return null;
  const qualifier={EXACT:'',APPROXIMATE:'About ',AT_LEAST:'At least ',AT_MOST:'At most ',UNKNOWN:''};
  if (!readingRevision || reading.reading_id!==readingRevision || reading.schema!=='aggregate-process-reading/1'
    || reading.fact_acceptance!==false || reading.publication!==false || !Array.isArray(reading.source_units)
    || summaries.some(row=>row?.status!=='DRAFT' || row.placement!=='PROCESS_SUMMARY_ONLY'
      || !Object.hasOwn(qualifier,row.value?.count_qualifier)
      || (row.value.reported_count===null)!==(row.value.count_qualifier==='UNKNOWN')
      || !(row.value.reported_count===null || Number.isSafeInteger(row.value.reported_count)&&row.value.reported_count>=0)
      || !['PARTIES','AGREEMENTS','CONTACTS','PROPOSALS','OTHER'].includes(row.value.count_unit)
      || typeof row.value.activity_description!=='string'
      || !(row.value.period===null || typeof row.value.period==='string')
      || ['known_participants','conditions'].some(key=>!Array.isArray(row.value[key])
        || Reflect.ownKeys(row.value[key]).length!==row.value[key].length+1
        || Array.from({length:row.value[key].length},(_,i)=>i).some(i=>!Object.hasOwn(row.value[key],i)
          || typeof row.value[key][i]!=='string' || !row.value[key][i].trim()))
      || !reading.source_units.some(source=>source.source_unit_id===row.source?.source_unit_id
        && source.document_id===row.source.document_id && source.text_sha256===row.source.text_sha256
        && typeof row.quotation==='string' && row.quotation.trim() && source.text?.includes(row.quotation)))) return null;
  return h('section',{className:styles.overview,'aria-label':'Source-reported process totals'},
    h('h2',null,'Source-reported totals'),
    h('p',null,'Draft source summaries. Groups can overlap. These are not event counts or a total of unique bidders.'),
    summaries.map(row=>h('article',{key:row.summary_id,className:styles.activity,'data-placement':'process-summary-only'},
      h('h3',null,row.value.activity_description),
      h('p',null,row.value.reported_count===null?'Count not stated':
        `${qualifier[row.value.count_qualifier]||''}${row.value.reported_count} ${row.value.count_unit.toLowerCase()}`),
      row.value.period&&h('p',null,row.value.period),
      row.value.known_participants.length>0&&h('p',null,`Named members include: ${row.value.known_participants.join(', ')}. This is not a complete roster.`),
      row.value.conditions.map((condition,index)=>h('p',{key:index},condition)),
      h('details',null,h('summary',null,'Source'),h('blockquote',null,row.quotation)))));
}

function ActivityPeriods({rows,onSource}){
  if(!Array.isArray(rows)||!rows.length)return null;
  return h('section',{'aria-label':'Activity periods',className:styles.activityMap},h('h2',null,'Activity periods'),
    rows.map(row=>h('details',{key:row.record_id,'data-activity-period':row.record_id,className:styles.activity},
      h('summary',null,row.period),h('p',null,row.text),h('button',{type:'button',onClick:()=>onSource?.(row.event_id,row.source_units)},'Source'))));
}
function groupStandaloneActivities(rows){
  const sourceOrdered=rows.map((row,index)=>({row,index})).sort((a,b)=>Math.min(...a.row.source_units)-Math.min(...b.row.source_units)||a.index-b.index).map(item=>item.row);
  const groups=new Map();
  for(const row of sourceOrdered){
    const key=JSON.stringify([row.text,row.period,row.source_units,row.conditions,row.reported_count,row.count_qualifier]);
    if(!groups.has(key))groups.set(key,{row,record_ids:[],records:[]});
    groups.get(key).record_ids.push(row.record_id);groups.get(key).records.push(row);
  }
  return [...groups.values()];
}
function StandaloneActivities({rows,onSourceIndex}){
  if(!Array.isArray(rows)||!rows.length)return null;
  const groups=groupStandaloneActivities(rows);
  return h('section',{'aria-label':'Source-reported activity periods',className:styles.activityMap},h('h2',null,'Activity periods'),
    groups.map(({row,record_ids})=>h('details',{key:row.record_id,'data-standalone-activity':row.record_id,'data-activity-record-ids':JSON.stringify(record_ids),className:styles.activity},
      h('summary',null,row.period),h('p',null,row.text),
      row.conditions.map((condition,index)=>h('p',{key:index},condition)),
      row.source_units.map(index=>h('button',{type:'button',key:index,onClick:()=>onSourceIndex?.(index)},`Source passage ${index+1}`)))));
}
function checkedStandaloneActivities(rows,revision,expectedRevision){
  return revision&&revision===expectedRevision&&Array.isArray(rows)&&rows.every(row=>
    typeof row?.record_id==='string'&&typeof row.text==='string'&&row.text.trim()
    &&typeof row.period==='string'&&row.period.trim()&&row.reported_count===null&&row.count_qualifier==='UNKNOWN'
    &&!Object.hasOwn(row,'event_id')&&!Object.hasOwn(row,'document_record_id')
    &&Array.isArray(row.conditions)&&row.conditions.every(c=>typeof c==='string')
    &&Array.isArray(row.source_units)&&row.source_units.length&&row.source_units.every(i=>Number.isSafeInteger(i)&&i>=0))?rows:[];
}
const PartyHistory=React.forwardRef(function PartyHistory({lanes,onOpen},_ref){
    const [activeId,setActiveId]=React.useState(lanes[0]?.id??null);
    const active=lanes.find(lane=>lane.id===activeId)||lanes[0];
    if(!active)return null;
    const first=active.events[0],last=active.events.at(-1);
    const eventLink=event=>event&&h('button',{type:'button',onClick:()=>onOpen?.(event.id)},h('time',null,event.date.label),h('span',null,event.card.title));
    const ndas=active.events.filter(event=>event.card.kind==='nda');
    const offers=active.events.filter(event=>event.card.kind==='proposal');
    return h('section',{id:'process-parties',className:styles.freshSection,'aria-label':'Party history'},
      h('header',null,h('h3',null,'Participation and progress'),h('p',null,'Choose one party or group to see its recorded activity.')),
      h('div',{className:styles.partyTabs,role:'tablist','aria-label':'Process parties'},lanes.map(lane=>h('button',{
        key:lane.id,type:'button',role:'tab','aria-selected':lane.id===active.id,'aria-controls':'party-history-panel',
        onClick:()=>setActiveId(lane.id)},lane.label))),
      h('div',{id:'party-history-panel',role:'tabpanel',className:styles.partyPanel},
        h('dl',null,
          h('div',null,h('dt',null,'First recorded activity'),h('dd',null,eventLink(first)||'None recorded')),
          h('div',null,h('dt',null,'NDA'),h('dd',null,ndas.length?ndas.map(event=>h('button',{type:'button',key:event.id,onClick:()=>onOpen?.(event.id)},event.date.label)):'None recorded')),
          h('div',null,h('dt',null,'Proposals'),h('dd',null,offers.length?offers.map(event=>h('button',{type:'button',key:event.id,onClick:()=>onOpen?.(event.id)},event.date.label)):'None recorded')),
          h('div',null,h('dt',null,'Latest recorded activity'),h('dd',null,eventLink(last)||'None recorded')))));
});

function FreshProcess({overview,lanes,onOpen,onSource,activityPeriods=[],loading=false}) {
  const seen=new Map();
  for(const lane of lanes)for(const event of lane.events)if(!seen.has(event.id))seen.set(event.id,{event,parties:[]});
  for(const lane of lanes)for(const event of lane.events){const row=seen.get(event.id);if(!row.parties.includes(lane.label))row.parties.push(lane.label);}
  const chronology=[...seen.values()].sort((left,right)=>(left.event.processOrder??0)-(right.event.processOrder??0));
  const separateUpfront=overview.bidderStats.some(row=>row.upfront?.separate&&row.steps.length>1)
    &&overview.bidderStats.every(row=>(!row.upfront?.separate||row.steps.length<2||row.upfront.uncomparedCount===0)
      &&row.increases.every(step=>step.upfrontChange?.delta>0));
  const metric=(label,value,detail)=>h('div',{key:label},h('dt',null,label),h('dd',null,loading?'Loading…':value??'Not available'),detail&&h('small',null,detail));
  const uncomparedSteps=overview.bidderStats.reduce((sum,row)=>sum+(separateUpfront?row.upfront?.uncomparedCount||0:row.uncompared||0),0);
  const increaseCount=overview.bidderStats.length?overview.bidderStats.reduce((sum,row)=>sum+(separateUpfront?row.upfront?.increaseCount||0:row.increases.length),0):null;
  const hero=h('section',{className:styles.processHero,'aria-label':'Recorded competition'},
      h('dl',null,metric('Bidders with proposals',overview.bidders?.length??null,'Parties with recorded offers'),
        metric('Proposals in recent process',overview.bidderStats.length?overview.bidderStats.reduce((sum,row)=>sum+row.bids,0):overview.proposalCount),
        metric(separateUpfront?'Upfront increases':'Price increases',uncomparedSteps&&increaseCount===0?'Not calculated':increaseCount,
          uncomparedSteps?`${uncomparedSteps} steps cannot be calculated; excluded from this count.`:
            separateUpfront?'CVR payments excluded. Total changes shown separately.':'Same bidder, comparable consecutive values'),
        metric('NDA signing records',overview.ndas.length,'Not a count of all parties contacted')));
  const bidder=overview.bidderStats.length>0&&h('div',{id:'process-price'},h(ProcessBidderMovement,{rows:overview.bidderStats,onOpen,onSource}));
  const excluded=overview.excludedAssetProposals.length>0&&h('details',{className:styles.earlierBids},
    h('summary',null,`${overview.excludedAssetProposals.length} ${overview.excludedAssetProposals.some(row=>row.kind==='COLLABORATION')?'asset or collaboration':'asset'} ${overview.excludedAssetProposals.length===1?'proposal':'proposals'} excluded from company-acquisition metrics`),
    h('p',null,'These proposals concern assets, product rights or collaborations with a minority investment. They are not counted as bids for the company, regardless of their dates. They remain in the event history.'),
    h('ul',null,overview.excludedAssetProposals.map(row=>h('li',{key:row.event.id},
      h('button',{type:'button',onClick:()=>onOpen?.(row.event.id)},`${row.event.date.label}: ${row.event.card.title}`),
      h('p',null,row.text),h('button',{type:'button',onClick:()=>onSource?.(row.event.id,row.source_units)},'Source')))));
  const exclusivity=overview.exclusivity.length>0&&h('section',{id:'process-exclusivity',className:styles.freshSection},h('header',null,h('h3',null,'Exclusivity: request to agreement')),
      h('ol',{className:styles.exclusivityStrip},overview.exclusivity.map(row=>h('li',{key:row.event.id},
        h('time',null,row.event.date.label),h('strong',null,row.claims[0]?.text?.split('. ')[0]||row.event.card.title),
        h('p',null,row.supportingClaims?.[0]?.text||row.claims[0]?.text),h('button',{type:'button',onClick:()=>onOpen?.(row.event.id)},'Open')))));
  const participation=h('section',{className:styles.participationReview},h(PartyHistory,{lanes,onOpen}),
    h('p',{className:styles.participationScope},`${overview.participants.length} recorded parties or groups. This is not the number of parties contacted. Collective groups are not split into invented bidders.`));
  const chronologySection=h('details',{id:'process-events',className:styles.supportingChronology},h('summary',null,`Recorded events (${chronology.length})`),
      h('div',{className:styles.freshTableWrap},h('table',null,h('thead',null,h('tr',null,
        ['Date','Party or group','Event','Type','Evidence'].map(label=>h('th',{key:label},label)))),
        h('tbody',null,chronology.map(({event,parties})=>h('tr',{key:event.id},h('td',null,h('time',null,event.date.label)),
          h('td',null,parties.join(' / ')),h('td',null,h('button',{type:'button',onClick:()=>onOpen?.(event.id)},event.card.title)),
          h('td',null,processKind(event)==='nda'?'NDA':processKind(event)==='proposal'?'Proposal':'Process'),
          h('td',null,h('button',{type:'button',onClick:()=>onSource?.(event.id,event.source_units)},'Source'))))))));
  const navigation=h('nav',{className:styles.processNavigation,'aria-label':'Process section navigation'},
    overview.bidderStats.length>0&&h('a',{href:'#process-price'},'Price and proposal changes'),
    h('a',{href:'#process-parties'},'Party history'),
    overview.exclusivity.length>0&&h('a',{href:'#process-exclusivity'},'Exclusivity'),
    h('a',{href:'#process-events'},'All recorded events'));
  return h('div',{className:styles.freshProcess},hero,navigation,bidder,excluded,participation,exclusivity,chronologySection,
    activityPeriods.length>0&&h(ActivityPeriods,{rows:activityPeriods,onSource}));
}
function LawyerProcessView({draft,selections,onOpen,onSource,chartRows,targetName,dealName=targetName,readingRevision,typedDataRequired,typedDataReady,typedDataLoading=false,processSummaryReading,activityPeriods,activityPeriodRevision,standaloneActivities,standaloneActivityRevision,onStandaloneSource}) {
  const standalone=(!typedDataRequired||typedDataReady)?checkedStandaloneActivities(standaloneActivities,standaloneActivityRevision,readingRevision):[];
  const events = Array.isArray(draft?.events) ? draft.events.map((event,index)=>({...event,processOrder:index,
    processDetailRows:typedDataRequired&&!typedDataReady?[]:checkedProcessRows(event,readingRevision)})) : [];
  const order = new Map(events.map((event,index) => [event.id,index]));
  const byId = new Map(events.map(event => [event.id,event]));
  if ((!Array.isArray(selections) || selections.length === 0) && processSummaryReading) {
    return h(React.Fragment,null,h(ReportedProcessTotals,{reading:processSummaryReading,readingRevision}),h(StandaloneActivities,{rows:standalone,onSourceIndex:onStandaloneSource}));
  }
  if ((!Array.isArray(selections) || selections.length === 0)&&standalone.length) return h(StandaloneActivities,{rows:standalone,onSourceIndex:onStandaloneSource});
  if (!Array.isArray(selections) || selections.length === 0) return h('section',{
    className:styles.empty,role:'status'
  },'Process selections are unavailable for this draft.');
  const presentedSelections=selections.map(lane=>({...lane,party:displayPartyName(lane.party,dealName)}));
  const overview=processOverview(events,presentedSelections,{chartRows,targetName,dealName,readingRevision,typedDataRequired,typedDataReady});
  const lanes=new Map();
  for(const lane of presentedSelections){
    const key=lane.party,prior=lanes.get(key);
    if(prior)prior.event_ids=[...new Set([...prior.event_ids,...(lane.event_ids||[])])];
    else lanes.set(key,{party:key,event_ids:[...new Set(lane.event_ids||[])]});
  }
  const partyLanes=[...lanes.values()].map((lane,laneIndex) => {
    const selected = Array.isArray(lane?.event_ids) ? lane.event_ids.map(id => byId.get(id)).filter(Boolean)
      .sort((left,right) => order.get(left.id)-order.get(right.id)) : [];
    return {id:laneIndex,label:lane?.party||'Unnamed participant',events:selected};
  });
  const periods=activityPeriodRevision===readingRevision&&readingRevision&&(!typedDataRequired||typedDataReady)
    &&Array.isArray(activityPeriods)&&activityPeriods.every(row=>typeof row?.period==='string'&&row.period.trim()
      &&typeof row.text==='string'&&row.text.trim()&&byId.has(row.event_id)&&Array.isArray(row.source_units)
      &&row.source_units.length&&row.source_units.every(Number.isSafeInteger))?activityPeriods:[];
  return h('div',{className:styles.root},h(ReportedProcessTotals,{reading:processSummaryReading,readingRevision}),
    h(FreshProcess,{overview,lanes:partyLanes,onOpen,onSource,activityPeriods:periods,loading:typedDataLoading}),
    h(StandaloneActivities,{rows:standalone,onSourceIndex:onStandaloneSource}));
}

module.exports = {LawyerProcessView,processOverview,processStages,ReportedProcessTotals,checkedProcessRows,StandaloneActivities,checkedStandaloneActivities,groupStandaloneActivities};
