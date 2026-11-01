'use strict';

const React=require('react');
const styles=require('./LawyerProcessView.module.css');
const {termText}=require('../../lib/storylines/negotiation-display');
const {considerationBreakdown}=require('./LawyerProposalHistory');
const h=React.createElement;

function statedComponents(step){
  const term=step?.event?.card?.terms?.find(row=>/consideration|total value|per-share equivalent/i.test(row.label));
  const parsed=considerationBreakdown(term);
  const amount=label=>label?{label}:null;
  return {upfront:amount(parsed.upfront),cvr:amount(parsed.cvr),total:amount(parsed.total)};
}

function componentValue(point,kind){
  if(!point)return null;
  if(kind==='upfront')return point.initial||null;
  if(kind==='total')return point.maximum||point.equivalent||null;
  if(kind!=='cvr'||!point.initial||!point.maximum
    ||point.initial.currency!==point.maximum.currency||point.initial.basis!==point.maximum.basis
    ||point.maximum.value<point.initial.value)return null;
  const amount=Number((point.maximum.value-point.initial.value).toFixed(8));
  const currency=point.maximum.currency;
  return {value:amount,currency,basis:point.maximum.basis,qualifier:'UP_TO',metric:'CVR',
    label:`Up to ${currency==='USD'||currency==='$'?'$':`${currency} `}${amount.toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2})} per share`};
}

function componentChange(current,prior){
  if(!current||!prior||!Number.isFinite(current.value)||!Number.isFinite(prior.value)
    ||current.currency!==prior.currency||current.basis!==prior.basis
    ||current.qualifier!==prior.qualifier)return null;
  const delta=Number((current.value-prior.value).toFixed(8));
  const currency=current.currency;
  return `${delta<0?'−':'+'}${currency==='USD'||currency==='$'?'$':`${currency} `}${Math.abs(delta).toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2})}`;
}

function headlineChange(current,prior){
  if(!current||!prior||!Number.isFinite(current.value)||!Number.isFinite(prior.value)
    ||current.currency!==prior.currency||current.basis!==prior.basis)return null;
  const delta=Number((current.value-prior.value).toFixed(8));
  const sign=delta<0?'−':'+';
  const prefix=current.currency==='USD'||current.currency==='$'?'$':`${current.currency} `;
  return {delta,percent:prior.value===0?null:delta/prior.value*100,
    label:`${sign}${prefix}${Math.abs(delta).toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2})} per share`};
}

function ProcessBidderMovement({rows,onOpen,onSource}){
  if(!rows.length)return null;
  const date=event=>event?.date?.label||'Date not stated';
  const open=(event,label)=>event&&h('button',{type:'button',onClick:()=>onOpen?.(event.id)},label||date(event));
  const value=amount=>amount?`${{UPFRONT:'Upfront: ',MAXIMUM:'Maximum: ',SOURCE_ADJUSTED_PRICE:'Source-adjusted: '}[amount.metric]||''}${amount.label}`:'Total not stated';
  const changeLabel=change=>change?change.delta===0?'No change':change.label:'Not comparable';
  const metric=(label,content,note)=>h('div',{key:label},h('dt',null,label),h('dd',null,content),note&&h('small',null,note));
  const components=step=>{
    const stated=statedComponents(step);
    return {upfront:componentValue(step?.point,'upfront')||(step?.value?.metric==='UPFRONT'?step.value:null)||stated.upfront,
      cvr:componentValue(step?.point,'cvr')||stated.cvr,
      total:componentValue(step?.point,'total')||(step?.value?.metric!=='UPFRONT'?step?.value:null)||stated.total};
  };
  const amountLabel=amount=>amount?.label||'Not stated';
  return h('section',{className:styles.freshSection,'aria-label':'Bidder movement'},
    h('header',null,h('h3',null,'Bidder movement'),
      h('p',null,'Each bidder’s proposals, price increases and opening-to-final change.')),
    h('div',{className:`${styles.freshTableWrap} ${styles.bidderComparisonWrap}`,tabIndex:0,'aria-label':'Bidder price comparison'},
      h('table',{className:styles.bidderComparison},h('thead',null,h('tr',null,
        ['Bidder','Opening upfront','Opening CVR','Opening total','Latest upfront','Latest CVR','Latest total','Total change'].map(label=>h('th',{scope:'col',key:label},label)))),
        h('tbody',null,rows.map(row=>{
          const opening=components(row.steps[0]),latest=components(row.steps.at(-1));
          const headline=headlineChange(latest.total,opening.total);
          return h('tr',{key:row.party},h('th',{scope:'row'},row.party),
            ...['upfront','cvr','total'].map(kind=>h('td',{key:'opening-'+kind},amountLabel(opening[kind]))),
            ...['upfront','cvr','total'].map(kind=>h('td',{key:'latest-'+kind},amountLabel(latest[kind]))),
            h('td',null,headline?changeLabel(headline):changeLabel(row.change||row.pricedChange)));
        })))),
    rows.map(row=>{
      const lastValue=row.latest?{event:row.lastEvent,value:row.latest}:row.lastPriced;
      const openingComponents=components(row.steps[0]),latestComponents=components(row.steps.at(-1));
      const headline=headlineChange(latestComponents.total,openingComponents.total);
      const changedQualification=headline&&openingComponents.total?.qualifier!==latestComponents.total?.qualifier;
      const net=headline||row.change||row.pricedChange;
      const partial=!headline&&!row.change&&!!row.pricedChange;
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
            metric(changedQualification?'Opening to latest headline total':partial?'To last stated value':'Opening to final',changeLabel(net),net?.percent!==null&&net?.percent!==undefined?`${net.percent>=0?'+':''}${net.percent.toFixed(1)}%`:null)),
          partial&&h('p',{className:styles.bidderCaution},`The change above ends on ${date(row.lastPriced.event)}. The final proposal on ${date(row.lastEvent)} does not state a comparable total.`),
          row.sourceOrdered&&h('p',{className:styles.bidderCaution},'Proposals without complete dates follow the source document’s order within this sequence. Their original date labels remain; no day or year is inferred.'),
          row.unquantifiedIncreases?.length>0&&h('p',{className:styles.bidderCaution},
            `${row.unquantifiedIncreases.length} further source-stated ${row.unquantifiedIncreases.length===1?'increase':'increases'}, amount not stated. This is separate from the quantified increase count.`),
          row.orderingUncertain&&h('p',{className:styles.bidderCaution},'Overlapping date ranges prevent a complete proposal order. Opening-to-final change is not calculated.'),
          h('div',{className:styles.freshTableWrap,tabIndex:0,'aria-label':`${row.party} proposal movements`},
            h('table',{className:styles.bidSteps},h('thead',null,h('tr',null,
              ['Date','Upfront','CVR','Total','Change from previous proposal','Evidence'].map(label=>h('th',{scope:'col',key:label},label)))),
              h('tbody',null,row.steps.map((step,index)=>{
                const wording=(step.event.card.terms||[]).filter(term=>/consideration|total value|per-share equivalent/i.test(term.label)).map(termText).join(' ');
                const componentsNow=components(step);
                const prior={upfront:componentValue(step.priorPoint,'upfront')||(step.prior?.metric==='UPFRONT'?step.prior:null),
                  cvr:componentValue(step.priorPoint,'cvr'),total:componentValue(step.priorPoint,'total')||(step.prior?.metric!=='UPFRONT'?step.prior:null)};
                const changes=Object.entries(componentsNow).map(([kind,current])=>{
                  const change=componentChange(current,prior[kind]);
                  return change&&`${kind==='cvr'?'CVR':kind[0].toUpperCase()+kind.slice(1)} ${change}`;
                }).filter(Boolean);
                const cell=amount=>amount?h('strong',null,amount.label):h('span',{className:styles.notStated},'Not stated');
                return h('tr',{key:step.event.id,'data-bid-event':step.event.id},
                  h('th',{scope:'row'},open(step.event),step.sourceOrderOnly&&h('small',null,'Source order; complete date not stated')),
                  h('td',null,cell(componentsNow.upfront)),h('td',null,cell(componentsNow.cvr)),
                  h('td',null,cell(componentsNow.total),(!componentsNow.total||componentsNow.total.qualifier!=='STATED')&&wording&&h('p',{className:styles.bidBasis},wording)),
                  h('td',{'data-movement':!index?'opening':step.change?.delta>0?'increase':step.change?.delta<0?'decrease':step.change?'unchanged':'unavailable'},
                    !index?(row.orderingUncertain?'First ordered proposal':'Opening proposal'):
                      row.unquantifiedIncreases?.includes(step)?'Source-stated increase; amount not stated':
                        changes.length?h('ul',{className:styles.componentChanges},changes.map(change=>h('li',{key:change},change))):changeLabel(step.change)),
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
