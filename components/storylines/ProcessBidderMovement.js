'use strict';

const React=require('react');
const styles=require('./LawyerProcessView.module.css');
const {termText}=require('../../lib/storylines/negotiation-display');
const h=React.createElement;

function ProcessBidderMovement({rows,onOpen,onSource}){
  if(!rows.length)return null;
  const date=event=>event?.date?.label||'Date not stated';
  const open=(event,label)=>event&&h('button',{type:'button',onClick:()=>onOpen?.(event.id)},label||date(event));
  const value=amount=>amount?`${{UPFRONT:'Upfront: ',MAXIMUM:'Maximum: ',SOURCE_ADJUSTED_PRICE:'Source-adjusted: '}[amount.metric]||''}${amount.label}`:'Total not stated';
  const changeLabel=change=>change?change.delta===0?'No change':change.label:'Not comparable';
  const metric=(label,content,note)=>h('div',{key:label},h('dt',null,label),h('dd',null,content),note&&h('small',null,note));
  return h('section',{className:styles.freshSection,'aria-label':'Bidder movement'},
    h('header',null,h('h3',null,'Bidder movement'),
      h('p',null,'Each bidder’s proposals, price increases and opening-to-final change.')),
    rows.map(row=>{
      const lastValue=row.latest?{event:row.lastEvent,value:row.latest}:row.lastPriced;
      const net=row.change||row.pricedChange;
      const partial=!row.change&&!!row.pricedChange;
      const increaseLabel={UPFRONT:'Upfront increases',MAXIMUM:'Maximum-value increases'}[row.first?.metric]||'Price increases';
      return h('article',{key:row.party,className:styles.bidderReport,'data-bidder':row.party},
        h('header',{className:styles.bidderReportHeading},h('h4',null,row.party),
          h('p',null,row.firstEvent?`${date(row.firstEvent)} to ${date(row.lastEvent)}`:'Earlier approach only')),
        row.bids>0&&h(React.Fragment,null,
          h('dl',{className:styles.bidderMetrics},
            metric('Proposals',row.bids),
            metric(increaseLabel,row.increases.length,row.uncompared?`${row.uncompared} ${row.uncompared===1?'step cannot':'steps cannot'} be compared`:null),
            metric(row.orderingUncertain?'First ordered value':'Opening',value(row.first),date(row.firstEvent)),
            metric(row.orderingUncertain?'Last ordered value':row.latest?'Final stated value':'Last stated value',value(lastValue?.value),lastValue?date(lastValue.event):null),
            metric(partial?'To last stated value':'Opening to final',changeLabel(net),net?.percent!==null&&net?.percent!==undefined?`${net.percent>=0?'+':''}${net.percent.toFixed(1)}%`:null)),
          partial&&h('p',{className:styles.bidderCaution},`The change above ends on ${date(row.lastPriced.event)}. The final proposal on ${date(row.lastEvent)} does not state a comparable total.`),
          row.sourceOrdered&&h('p',{className:styles.bidderCaution},'Proposals without complete dates follow the source document’s order within this sequence. Their original date labels remain; no day or year is inferred.'),
          row.unquantifiedIncreases?.length>0&&h('p',{className:styles.bidderCaution},
            `${row.unquantifiedIncreases.length} further source-stated ${row.unquantifiedIncreases.length===1?'increase':'increases'}, amount not stated. This is separate from the quantified increase count.`),
          row.orderingUncertain&&h('p',{className:styles.bidderCaution},'Overlapping date ranges prevent a complete proposal order. Opening-to-final change is not calculated.'),
          h('div',{className:styles.freshTableWrap,tabIndex:0,'aria-label':`${row.party} proposal movements`},
            h('table',{className:styles.bidSteps},h('thead',null,h('tr',null,
              ['Date','Stated consideration','Change from previous proposal','Evidence'].map(label=>h('th',{scope:'col',key:label},label)))),
              h('tbody',null,row.steps.map((step,index)=>{
                const wording=(step.event.card.terms||[]).filter(term=>/consideration|total value|per-share equivalent/i.test(term.label)).map(termText).join(' ');
                return h('tr',{key:step.event.id,'data-bid-event':step.event.id},
                  h('th',{scope:'row'},open(step.event),step.sourceOrderOnly&&h('small',null,'Source order; complete date not stated')),
                  h('td',null,h('strong',null,value(step.value)),
                    (!step.value||step.value.qualifier==='APPROXIMATE'||step.value.metric==='MAXIMUM'||step.value.metric==='UPFRONT'||step.value.metric==='SOURCE_ADJUSTED_PRICE')
                      &&wording&&h('p',{className:styles.bidBasis},wording)),
                  h('td',{'data-movement':!index?'opening':step.change?.delta>0?'increase':step.change?.delta<0?'decrease':step.change?'unchanged':'unavailable'},
                    !index?(row.orderingUncertain?'First ordered proposal':'Opening proposal'):
                      row.unquantifiedIncreases?.includes(step)?'Source-stated increase; amount not stated':changeLabel(step.change)),
                  h('td',null,h('button',{type:'button',onClick:()=>onSource?.(step.event.id,step.value?.source_units||step.event.source_units)},'Source')));
              })))),
          row.uncompared>0&&h('p',{className:styles.bidderNote},'The increase count includes only consecutive proposals with comparable stated amounts. Missing values, price ranges, uncertain order and different price bases are not counted.')),
        row.earlier.length>0&&h('details',{className:styles.earlierBids},
          h('summary',null,`${row.earlier.length} earlier ${row.earlier.length===1?'proposal':'proposals'} outside the main comparison`),
          h('p',null,'These proposals precede the latest sequence by a gap of at least 365 days. They are background to the main comparison.'),
          h('ul',null,row.earlier.map(item=>h('li',{key:item.event.id},open(item.event),h('span',null,value(item.value)))))),
        row.undated.length>0&&h('p',{className:styles.bidderNote},`${row.undated.length} proposals cannot be placed in a dated sequence and are outside the comparison.`,
          row.undated.map(event=>h(React.Fragment,{key:event.id},' ',open(event,event.card.title)))));
    }),
    h('details',{className:styles.bidMovementMethod},h('summary',null,'How the comparison works'),
      h('p',null,'The main comparison uses the latest recorded proposal sequence. A provable gap of at least 365 days starts a new sequence, across the process or within one bidder’s history. A disclosed date range is included only when it can be ordered against the bidder’s other proposals. The range remains displayed; no exact day is inferred. This date rule does not establish a formal restart or a closing date.'),
      h('p',null,'Price increases compare each bidder’s consecutive proposals. The opening-to-final change uses the same currency, price basis and stated qualification. Maximum values include contingent payments. Cash components and source-adjusted values are not treated as total bid prices. No missing amount is estimated.')));
}

module.exports={ProcessBidderMovement};
