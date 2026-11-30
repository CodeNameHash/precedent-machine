'use strict';
const {acquisitionProposalScope}=require('../../../../../lib/research/native-storylines/lib/storylines/acquisition-proposal-scope');

const React=require('react');
const styles=require('../../../../../storylines/components/storylines/LawyerProcessView.module.css');
const {considerationBreakdown}=require('./LawyerProposalHistory');
const {proposalSummary}=require('./LawyerEventBody');
const {separateProposalConditions}=require('../../../../../lib/research/native-storylines/lib/storylines/proposal-price-display');
const {priceUnitLabel}=require('../../../../../storylines/lib/storylines/price-unit-label');
const {proposalDealValues}=require('../../../../../storylines/lib/storylines/proposal-deal-value');
const h=React.createElement;

function statedComponents(step){
  const term=step?.event?.card?.terms?.find(row=>/consideration|total value|per-share equivalent/i.test(row.label));
  const price=separateProposalConditions(term).consideration;
  const parsed=considerationBreakdown(price),summary=proposalSummary(price);
  const amount=label=>label?{label:priceUnitLabel(label)}:null;
  const sharePrices=parsed.full.match(/[$£€]\s*\d[\d,.]*(?:\s+(?:in\s+)?(?:cash|stock))?\s*(?:\/\s*|per\s+)(?:[\w’'-]+\s+)*?share\b/gi)||[];
  const alternateBasis=step?.value?.metric==='SOURCE_ADJUSTED_PRICE'
    ||step?.point?.scoped?.some(row=>row.metric==='SOURCE_ADJUSTED_PRICE')
    ||sharePrices.length>1&&/\b(?:assuming|using|based on)\b/i.test(parsed.full)
      &&/\b(?:fully diluted|capitalisation|capitalization|shares outstanding)\b/i.test(parsed.full);
  const upfront=alternateBasis?null:parsed.cvr?parsed.upfront
    :[summary.total,summary.form].filter(Boolean).join(' ');
  return {upfront:amount(upfront),cvr:amount(parsed.cvr&&(parsed.contingentLabel?`${parsed.contingentLabel}: ${parsed.cvr}`:parsed.cvr)),
    total:parsed.holderPrices?amount(`Holder-specific prices: ${parsed.full}`):alternateBasis?null:
      amount(parsed.total&&(parsed.calculatedMaximum?`Calculated maximum: ${parsed.total}`:parsed.total))};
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
    ||current.currency!==prior.currency||current.basis!==prior.basis||current.qualifier!==prior.qualifier)return null;
  const delta=Number((current.value-prior.value).toFixed(8));
  const sign=delta<0?'−':'+';
  const prefix=current.currency==='USD'||current.currency==='$'?'$':`${current.currency} `;
  return {delta,percent:prior.value===0?null:delta/prior.value*100,
    label:`${sign}${prefix}${Math.abs(delta).toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2})} per share`};
}

class BidderReview extends React.Component {
  constructor(props){super(props);this.state={party:props.rows[0]?.party};}
  render(){
    const {rows,reports,components,changeLabel}=this.props;
    const active=rows.some(row=>row.party===this.state.party)?this.state.party:rows[0]?.party;
    const choose=party=>this.setState({party});
    const amount=component=>component?.label||'Not stated';
    const endpoint=(step)=>{
      const values=components(step);
      return h(React.Fragment,null,h('strong',null,amount(values.total)),
        values.cvr&&h('small',null,`${amount(values.upfront)} upfront + ${amount(values.cvr)}${/^Contingent payment:/i.test(amount(values.cvr))?'':' CVR'}`),
        h('time',null,step?.event.date.label||'Date not stated'));
    };
    return h(React.Fragment,null,
      h('div',{className:`${styles.freshTableWrap} ${styles.bidderComparisonWrap}`,tabIndex:0,'aria-label':'Bidder price comparison'},
        h('table',{className:styles.bidderComparison},h('thead',null,h('tr',null,
          ['Bidder','Proposals','Price increases','Opening total','Latest total','Total change'].map(label=>h('th',{scope:'col',key:label},label)))),
          h('tbody',null,rows.map(row=>{
            const opening=components(row.steps[0]),latest=components(row.steps.at(-1));
            const headline=!row.orderingUncertain&&headlineChange(latest.total,opening.total);
            const net=headline||null;
            return h('tr',{key:row.party,'data-selected':row.party===active||undefined},
              h('th',{scope:'row'},h('button',{type:'button','aria-pressed':row.party===active,'aria-controls':'bidder-review-detail',onClick:()=>choose(row.party)},row.party)),
              h('td',{className:styles.comparisonCount},row.bids),
              h('td',{className:styles.comparisonCount},row.upfront?.separate?`${row.upfront.increaseCount} upfront`:
                row.uncompared>0&&!row.increases.length?h('span',{className:styles.notStated},'Not calculated'):row.increases.length,
                row.upfront?.separate&&h('small',null,row.steps.some(step=>step.change)?`${row.increases.length} comparable total increases`:'Total increases not comparable'),
                row.uncompared>0&&h('small',null,`${row.uncompared} steps not comparable`)),
              h('td',null,endpoint(row.steps[0])),h('td',null,endpoint(row.steps.at(-1))),
              h('td',{className:styles.comparisonChange},changeLabel(net),
                net?.percent!=null&&h('small',null,`${net.percent>=0?'+':''}${net.percent.toFixed(1)}%`),
                row.upfront?.separate&&row.upfront.change&&h('small',null,`Upfront ${changeLabel(row.upfront.change)}`),
                !headline&&h('small',null,'No like-for-like total for these endpoints')));
          })))),
      h('div',{className:styles.bidderDetailHeading},h('h4',null,'Proposal-by-proposal review'),
        rows.length>1&&h('span',null,'Select a bidder above or below')),
      rows.length>1&&h('div',{className:styles.partyTabs,role:'tablist','aria-label':'Bidder proposal histories'},rows.map((row,index)=>h('button',{
        key:row.party,type:'button',role:'tab',id:`bidder-tab-${index}`,'aria-selected':row.party===active,
        'aria-controls':'bidder-review-detail',onClick:()=>choose(row.party)},row.party))),
      h('div',{id:'bidder-review-detail',role:rows.length>1?'tabpanel':undefined,'aria-labelledby':rows.length>1?`bidder-tab-${rows.findIndex(row=>row.party===active)}`:undefined},
        reports.filter((_report,index)=>rows[index].party===active)));
  }
}

function ProcessBidderMovement({rows,onOpen,onSource}){
  if(!rows.length)return null;
  const date=event=>event?.date?.label||'Date not stated';
  const open=(event,label)=>event&&h('button',{type:'button',onClick:()=>onOpen?.(event.id)},label||date(event));
  const value=amount=>amount?`${{UPFRONT:'Upfront: ',MAXIMUM:'Maximum: ',SOURCE_ADJUSTED_PRICE:'Source-adjusted: '}[amount.metric]||''}${amount.label}`:'Total not stated';
  const changeLabel=change=>change?change.delta===0?'No change':change.label:'Not comparable';
  const components=step=>{
    if(step?.event&&acquisitionProposalScope(step.event,step.event.preparedDetail?.binding?.reading_revision).kind==='OWNERSHIP_ONLY') {
      return {upfront:null,cvr:null,total:null};
    }
    const stated=statedComponents(step);
    const total=componentValue(step?.point,'total')||(step?.value?.metric!=='UPFRONT'?step?.value:null)||stated.total;
    const result={upfront:step?.upfront||componentValue(step?.point,'upfront')||(step?.value?.metric==='UPFRONT'?step.value:null)||stated.upfront,
      cvr:componentValue(step?.point,'cvr')||stated.cvr,
      total:total?.metric==='SOURCE_ADJUSTED_PRICE'?{...total,label:`Source-adjusted: ${total.label}`}:total};
    return Object.fromEntries(Object.entries(result).map(([key,value])=>[key,value?{...value,label:priceUnitLabel(value.label)}:null]));
  };
  const showCvr=rows.some(row=>[...row.steps,...row.earlier].some(step=>components(step).cvr));
  const comparisonReason=(step)=>{
    if(step.change)return null;
    const missing=[!step.value&&step.event,!step.prior&&step.priorEvent].filter(Boolean);
    const withoutUnit=missing.find(event=>{
      const term=event.card?.terms?.find(term=>/^(?:Consideration|Total value|Per-share equivalent)$/i.test(term.label));
      const text=[term?.prefix,term?.emphasis,term?.text].filter(Boolean).join(' ');
      return /[$£€]\s*\d/.test(text)&&!/\b(?:per|share|aggregate|equity|enterprise|million|billion|CVR|contingent)\b/i.test(text);
    });
    return withoutUnit?`${date(withoutUnit)}: amount stated without a per-share basis. No change calculated.`:null;
  };
  return h('section',{className:styles.freshSection,'aria-label':'Bidder movement'},
    h('header',null,h('h3',null,'Competition and price movement'),
      h('p',null,'Compare the latest proposal sequence for each bidder. Earlier approaches remain in the selected bidder’s detail.')),
    h(BidderReview,{rows,components,changeLabel,reports:rows.map(row=>{
      const partial=!row.latest&&!!row.pricedChange;
      return h('article',{key:row.party,className:styles.bidderReport,'data-bidder':row.party},
        h('header',{className:styles.bidderReportHeading},h('h4',null,row.party),
          h('p',null,row.firstEvent?`${date(row.firstEvent)} to ${date(row.lastEvent)}`:'Earlier approach only')),
        row.bids>0&&h(React.Fragment,null,
          partial&&h('p',{className:styles.bidderCaution},`The final proposal on ${date(row.lastEvent)} does not state a comparable total.${row.upfront?.separate&&row.upfront.latest?' Its upfront amount is shown separately.':''}`),
          row.sourceOrdered&&h('p',{className:styles.bidderCaution},'Proposals without complete dates follow the source document’s order within this sequence. Their original date labels remain; no day or year is inferred.'),
          row.unquantifiedIncreases?.length>0&&h('p',{className:styles.bidderCaution},
            `${row.unquantifiedIncreases.length} further source-stated ${row.unquantifiedIncreases.length===1?'increase':'increases'}, amount not stated. This is separate from the quantified increase count.`),
          row.orderingUncertain&&h('p',{className:styles.bidderCaution},'Overlapping date ranges prevent a complete proposal order. Opening-to-final change is not calculated.'),
          row.upfront?.separate&&h('p',{className:styles.bidderCaution},
            `Upfront amounts: ${row.upfront.first?.label||'not stated'} to ${row.upfront.latest?.label||'not stated'}. ${row.upfront.increaseCount} increase${row.upfront.increaseCount===1?'':'s'} and ${row.upfront.decreaseCount} decrease${row.upfront.decreaseCount===1?'':'s'}. CVR payments are excluded from this comparison.`),
          h('div',{className:styles.freshTableWrap,tabIndex:0,'aria-label':`${row.party} proposal movements`},
            h('table',{className:styles.bidSteps,'data-has-cvr':showCvr},h('thead',null,h('tr',null,
              ['Date','Upfront',...(showCvr?['CVR / contingent payment']:[]),'Total','Change from previous proposal','Evidence'].map(label=>h('th',{scope:'col',key:label},label)))),
              h('tbody',null,row.steps.map((step,index)=>{
                const componentsNow=components(step);
                const scope=acquisitionProposalScope(step.event,step.event.preparedDetail?.binding?.reading_revision);
                const dealValues=proposalDealValues({terms:step.event.card?.terms||[],values:step.event.card?.values||[]});
                const prior={upfront:step.priorUpfront||componentValue(step.priorPoint,'upfront')||(step.prior?.metric==='UPFRONT'?step.prior:null),
                  cvr:componentValue(step.priorPoint,'cvr'),total:componentValue(step.priorPoint,'total')||(step.prior?.metric!=='UPFRONT'?step.prior:null)};
                const changes=(row.orderingUncertain?[]:Object.entries(componentsNow)).map(([kind,current])=>{
                  const change=kind==='upfront'&&step.upfront?step.upfrontChange?.label:componentChange(current,prior[kind]);
                  return change&&`${kind==='cvr'?'CVR':kind[0].toUpperCase()+kind.slice(1)} ${change}`;
                }).filter(Boolean);
                const cell=amount=>amount?h('strong',null,amount.label):h('span',{className:styles.notStated},'Not stated');
                return h('tr',{key:step.event.id,'data-bid-event':step.event.id},
                  h('th',{scope:'row'},open(step.event),step.sourceOrderOnly&&h('small',null,'Source order; complete date not stated')),
                  h('td',{'data-price-component':'upfront'},cell(componentsNow.upfront)),showCvr&&h('td',{'data-price-component':'cvr'},cell(componentsNow.cvr)),
                  h('td',{'data-price-component':'total'},scope.kind==='OWNERSHIP_ONLY'?h('details',null,h('summary',null,'Ownership terms, not a cash price'),h('p',null,scope.text)):cell(componentsNow.total),
                    dealValues.map(value=>h('small',{key:`${value.basis}:${value.display}`,'data-whole-deal-value':value.basis,
                      'data-record-ids':value.record_ids?.join(' '),'data-source-units':value.source_units?.join(',')},`Whole deal: ${value.display}`))),
                  h('td',{'data-movement':!index?'opening':step.change?.delta>0?'increase':step.change?.delta<0?'decrease':step.change?'unchanged':'unavailable'},
                    !index?(row.orderingUncertain?'First ordered proposal':'Opening proposal'):
                      row.unquantifiedIncreases?.includes(step)?'Source-stated increase; amount not stated':
                        changes.length?h('ul',{className:styles.componentChanges},changes.map(change=>h('li',{key:change},change))):comparisonReason(step)||changeLabel(step.change)),
                  h('td',null,h('button',{type:'button',onClick:()=>onSource?.(step.event.id,
                    [...new Set([...(step.value?.source_units||step.event.source_units||[]),...dealValues.flatMap(value=>value.source_units||[])])])},'Source')));
              })))),
          row.uncompared>0&&h('p',{className:styles.bidderNote},'The increase count includes only consecutive proposals with comparable stated amounts. Missing values, price ranges, uncertain order and different price bases are not counted.')),
        row.earlier.length>0&&h('details',{className:styles.earlierBids},
          h('summary',null,`${row.earlier.length} earlier ${row.earlier.length===1?'proposal':'proposals'} outside the main comparison`),
          h('p',null,row.boundaries?.length?'A source-reported withdrawal or pause separates these earlier proposals from the later sequence. This does not establish a formal restart.':'These proposals precede the latest sequence by a gap of at least 365 days. They are background to the main comparison.'),
          (row.boundaries||[]).map(boundary=>h('p',{key:`${boundary.event.id}:${boundary.record_id}`},boundary.description,' ',
            h('button',{type:'button',onClick:()=>onSource?.(boundary.event.id,boundary.source_units)},'Source'))),
          h('ul',null,row.earlier.map(item=>h('li',{key:item.event.id},open(item.event),h('span',null,value(item.value)))))),
        row.undated.length>0&&h('p',{className:styles.bidderNote},`${row.undated.length} proposals cannot be placed in a dated sequence and are outside the comparison.`,
          row.undated.map(event=>h(React.Fragment,{key:event.id},' ',open(event,event.card.title)))));
    })}),
    h('details',{className:styles.bidMovementMethod},h('summary',null,'How the comparison works'),
      h('p',null,'The main comparison uses the latest recorded proposal sequence. A source-reported withdrawal or pause, or a provable gap of at least 365 days, separates earlier proposals. Dates or non-overlapping source passages must support that order. A disclosed date range remains displayed; no exact day, formal restart or closing date is inferred.'),
      h('p',null,'Price increases compare each bidder’s consecutive proposals. The opening-to-final change uses the same currency, price basis and stated qualification. Maximum values include contingent payments. Cash components and source-adjusted values are not treated as total bid prices. No missing amount is estimated.')));
}

module.exports={ProcessBidderMovement};
