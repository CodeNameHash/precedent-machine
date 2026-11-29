'use strict';
const React=require('react');
const {proposalChart,proposalChartCoverage}=require('../../lib/storylines/lawyer-proposal-chart');
const {presentationPartyName}=require('../../lib/storylines/presentation-party-name');
const h=React.createElement;
const palette=['#286fce','#8b5aa7','#258678','#b47629'];

function ProposalValueChart({events,allEvents=events,targetName,dealName=targetName,limitations,onOpen,styles:s,chartRows,proposalEntries}) {
  const visibleIds=new Set(events.map(event=>event.id));
  const visibleRows=chartRows===undefined?undefined:chartRows.filter(row=>visibleIds.has(row.event_id));
  const {points,unplotted,currency}=proposalChart(events,targetName,visibleRows);
  const bidderIds=proposalChartCoverage(events,proposalEntries);
  const knownUnplotted=bidderIds?unplotted.filter(id=>bidderIds.has(id)):unplotted;
  const completeCoverage=bidderIds&&points.every(point=>bidderIds.has(point.eventId));
  const parties=[...new Set(proposalChart(allEvents,targetName,chartRows).points.map(point=>point.party))];
  const [metric,setMetric]=React.useState('maximum');
  const [highlighted,setHighlighted]=React.useState(null);
  if(!points.length)return null;
  const scoped=points.some(point=>point.scoped?.length);
  const dates=[...new Set(points.map(point=>point.date))].sort();
  const values=points.flatMap(point=>[point.initial?.value,point.maximum?.value,point.equivalent?.value,...(point.scoped||[]).map(row=>row.value)]).filter(Number.isFinite);
  const step=Math.max(...values)<=20?2:20;
  const ceiling=Math.ceil(Math.max(...values)/step)*step;
  const currencyLabel=value=>currency==='$'?'$'+value:(currency?currency+' ':'')+value;
  const x=date=>54+dates.indexOf(date)/Math.max(1,dates.length-1)*820;
  const y=value=>234-value/ceiling*190;
  const choose=point=>point.selectedRow||(metric==='initial'?point.initial:point.maximum||point.equivalent||point.initial);
  const visiblePoints=scoped?points.flatMap(point=>(point.scoped||[]).filter(row=>row.metric===(metric==='adjusted'?'SOURCE_ADJUSTED_PRICE':'OFFERED_PRICE'))
    .map((row,index)=>({...point,selectedRow:row,pointKey:point.eventId+':'+index}))):points.filter(point=>choose(point));
  const context=visiblePoints.find(point=>(point.pointKey||point.eventId)===highlighted)||visiblePoints.at(-1);
  const allIds=new Set(points.map(point=>point.eventId));
  const caveats=limitations.filter(text=>[...allIds].some(id=>new RegExp('\\b'+id+'\\b').test(text)));
  const activate=(event,id)=>{if(event.key==='Enter'||event.key===' '){event.preventDefault();onOpen(id);}};
  return h('section',{className:s.proposalChart,'aria-label':'Proposal values'},
    h('header',null,h('div',null,h('h2',null,'The price path'),h('p',null,'Stated amounts per share. Select a point to inspect the proposal.')),
      h('div',{className:s.chartSwitch},(scoped?[['maximum','Offered price'],['adjusted','Source-adjusted price']]:[['maximum','Headline (inc. CVR)'],['initial','Upfront consideration']]).map(([value,label])=>h('button',{
        key:value,type:'button','aria-pressed':metric===value,onClick:()=>setMetric(value)},label)))),
    h('div',{className:s.chartLegend},parties.map((party,index)=>h('span',{key:party},
      h('i',{style:{backgroundColor:palette[index%palette.length]}}),presentationPartyName(party,dealName)))),
    h('div',{className:s.chartScroll},h('svg',{viewBox:'0 0 920 278',className:s.valuePlot,'aria-label':'Dated proposal values'},
      Array.from({length:6},(_,index)=>ceiling*index/5).map(value=>h('g',{key:value},
        h('line',{x1:54,x2:874,y1:y(value),y2:y(value),stroke:'#e8e8e8'}),
        h('text',{x:43,y:y(value)+4,textAnchor:'end'},currencyLabel(value.toFixed(0))))),
      dates.map(date=>h('text',{key:date,x:x(date),y:260,textAnchor:'middle'},new Date(date+'T00:00:00Z').toLocaleDateString('en-GB',{day:'numeric',month:'short',timeZone:'UTC'}))),
      visiblePoints.map(point=>{
        const value=choose(point);if(!value)return null;
        const sameDate=visiblePoints.filter(row=>row.date===point.date);
        const offset=(sameDate.indexOf(point)-(sameDate.length-1)/2)*24;
        const px=x(point.date)+offset,py=y(value.value),color=palette[parties.indexOf(point.party)%palette.length];
        const oral=/\b(?:oral|verbal)\b/i.test(point.status),label=`${point.dateLabel}, ${presentationPartyName(point.party,dealName)}, ${point.status}: ${value.label}. ${value.range_role&&value.range_role!=='POINT'?value.range_role.toLowerCase()+' bound. ':''}${value.input_label||value.calculation_subject||''} ${point.paymentTerms}`;
        return h('g',{key:point.pointKey||point.eventId,role:'button',tabIndex:0,'aria-label':label,
          className:s.chartPoint,onFocus:()=>setHighlighted(point.pointKey||point.eventId),onMouseEnter:()=>setHighlighted(point.pointKey||point.eventId),
          onClick:()=>onOpen(point.eventId),onKeyDown:event=>activate(event,point.eventId)},
          h('title',null,label),h('circle',{cx:px,cy:py,r:11,fill:'transparent'}),
          oral?h('path',{d:`M${px} ${py-6}L${px+6} ${py}L${px} ${py+6}L${px-6} ${py}Z`,fill:color,stroke:'white'})
            :h('circle',{cx:px,cy:py,r:5,fill:color,stroke:'white',strokeWidth:1.5}));
      }))),
    context?h('div',{className:s.chartContext},h('strong',null,`${context.dateLabel} · ${presentationPartyName(context.party,dealName)}`),
      context.selectedRow&&h('span',null,`${context.selectedRow.label}. ${context.selectedRow.range_role==='POINT'?'':context.selectedRow.range_role.toLowerCase()+' bound. '}${context.selectedRow.input_label||context.selectedRow.calculation_subject}`),
      h('span',null,context.paymentTerms))
      :h('p',null,scoped?(metric==='adjusted'?'No source-adjusted per-share price is stated for these offers.':'No offered per-share price is available for these events.'):'No upfront per-share amount is available for these proposals.'),
    h('p',{className:s.chartCaveat},scoped?`${new Set(visiblePoints.map(point=>point.eventId)).size} offers plotted${metric==='adjusted'?' on the source-adjusted basis':''}. ${metric==='adjusted'?points.filter(point=>!point.scoped?.some(row=>row.metric==='SOURCE_ADJUSTED_PRICE')).length+' offers have no stated adjusted price.':knownUnplotted.length+' other proposal-related events have no plotted price.'}`:completeCoverage?`${new Set(visiblePoints.map(point=>point.eventId)).size} of ${bidderIds.size} bidder proposals plotted.`:`${new Set(visiblePoints.map(point=>point.eventId)).size} proposals plotted.`,
      metric==='initial'&&visiblePoints.length<points.length?' Other proposals do not yet have a separately checked upfront amount in this draft.':''),
    h('p',{className:s.chartCaveat},scoped?'Proposal dates are evenly spaced, not to scale. Separate points preserve range bounds and different shareholder prices; they are not added together. Source-adjusted prices use the filing’s stated share-count basis. Payment timing is not inferred.':'Proposal dates are evenly spaced for reading, not to scale. Maximum amounts include contingent payments, not expected value. Stock and mixed consideration are not cash equivalents. Diamonds mark oral indications. Points do not show how long a proposal remained available. No total has been calculated.'),
    h('p',{className:s.chartCaveat},`${targetName} counterproposals remain in the cards below and are excluded from the bidder chart.${scoped?'':' Upfront per-share amounts that are not separately checked are not plotted.'}`),
    (knownUnplotted.length>0||caveats.length>0)&&h('details',null,h('summary',null,'Valuation and source notes'),
      knownUnplotted.length>0&&h('p',null,'Some proposals lack a supported per-share amount or exact day. Their full terms remain below.'),
      h('ul',null,caveats.map((text,index)=>h('li',{key:index},text)))));
}
module.exports={ProposalValueChart};
