'use strict';

function text(term){return [term?.prefix,term?.emphasis,term?.text].filter(Boolean).join(' ').replace(/\s+/g,' ').trim();}
function moneyToken(value){return value?.match(/(?:approximately\s+|at least\s+|up to\s+)?(?:[$£€]\s*)?\d[\d,.]*(?:\s*(?:bn|billion|m|million))?/i)?.[0]?.trim()||null;}
function amountBeforeCvr(full){
  const collective=full.match(/((?:up to\s+)?[$£€]\s*\d[\d,.]*(?:\s+per\s+(?:[\w’'-]+\s+)*?share)?)\s+through\s+(?:one|two|three|\d+)\s+milestone[- ]triggered\s+CVRs\b/i);
  if(collective){
    const end=collective.index+collective[0].length,additionalMoney=/[$£€]\s*\d/.test(full.slice(end));
    return {start:collective.index,end,cvr:additionalMoney?full.slice(collective.index):collective[1],comparable:!additionalMoney,
      detail:additionalMoney?null:collective[0].slice(collective[1].length).trim()};
  }
  const labelled=full.match(/([$£€])\s*(\d[\d,.]*)\s+([A-Z]*\d+[A-Z0-9]*)\s+and\s+([$£€])\s*(\d[\d,.]*)\s+([A-Z]*\d+[A-Z0-9]*)\s+CVRs,?\s+respectively\b/);
  if(labelled)return {start:labelled.index,end:labelled.index+labelled[0].length,
    cvr:labelled[1]===labelled[4]?`${labelled[1]}${(Number(labelled[2].replace(/,/g,''))+Number(labelled[5].replace(/,/g,''))).toFixed(2)} (2 CVRs)`:labelled[0],
    comparable:labelled[1]===labelled[4],detail:labelled[0]};
  const matches=[...full.matchAll(/(?<![\w])(?:(one|two|three|a|\d+)\s+)?((?:up to\s+)?[$£€]\s*\d[\d,.]*(?:\s+(?:in\s+)?(?:cash|stock))?)(\s+per\s+(?:[\w’'-]+\s+)*?share)?\s+CVRs?\b/gi)];
  if(!matches.length)return null;
  const components=matches.map(match=>({match,count:({one:1,two:2,three:3,a:1})[match[1]?.toLowerCase()]||Number(match[1]||1),
    amount:Number(match[2].replace(/[^\d.]/g,'')),currency:match[2].match(/[$£€]/)[0]}));
  if(components.some(row=>!Number.isSafeInteger(row.count)||row.count<1))return null;
  const [{match,count,amount,currency}]=components;
  const joinText=full.slice(match.index,matches.at(-1).index+matches.at(-1)[0].length);
  const additive=matches.length===1||(!/\b(?:previous|prior|former|instead|alternative|either|or|in lieu|rather than|replac\w*|consisting|comprising|including|aggregate|cumulative)\b/i.test(joinText)
    &&matches.slice(1).every((row,index)=>/(?:,\s*(?:and\s+)?|\band\s+)$/.test(full.slice(matches[index].index+matches[index][0].length,row.index))));
  const shareBasis=value=>(value||'').trim().replace(/\s+/g,' ').replace(/’/g,"'").toLowerCase();
  const comparable=additive&&components.every(row=>row.currency===currency&&shareBasis(row.match[3])===shareBasis(match[3]));
  const cvr=matches.length>1?(comparable?`${currency}${components.reduce((sum,row)=>sum+row.amount*row.count,0).toFixed(2)}${match[3]||''} (${components.reduce((sum,row)=>sum+row.count,0)} CVRs)`:
    components.map(row=>row.match[0]).join('; ')):
    count===1?match[2]+(match[3]||''):`${currency}${(amount*count).toFixed(2)}${match[3]||''} (${count} × ${match[2]})`;
  return {start:match.index,end:matches.length>1?match.index:match.index+match[0].length,cvr,comparable};
}
function considerationBreakdown(term){
  const sourceText=text(term);
  const full=sourceText.replace(/([$£€]\s*\d[\d,.]*)-per-((?:[\w’']+-)*share)/gi,(_all,amount,unit)=>`${amount} per ${unit.replace(/-/g,' ')}`)
    .replace(/([$£€]\s*\d[\d,.]*)\s*\/\s*share\b/gi,'$1 per share')
    .replace(/([$£€]\s*\d[\d,.]*)\s+per-share\b/gi,'$1 per share')
    .replace(/([$£€]\s*\d[\d,.]*\s+per\s+share)\s+(MRTX\s*\d+)\s+CVR\b/gi,'$1 CVR related to $2')
    .replace(/([$£€]\s*\d[\d,.]*(?:\s+(?:cash|stock))?)\s+(CVRs?)\s+(per\s+(?:[\w’'-]+\s+)*?share)\b/gi,'$1 $3 $2');
  if(!full)return {upfront:null,cvr:null,total:null,cvrDetail:null,full};
  const holderAmounts=[...full.matchAll(/[$£€]\s*\d[\d,.]*\s+per\s+(?:[\w’'-]+\s+)*?share\s+for\s+[^;]+/gi)];
  if(holderAmounts.length>1)return {upfront:null,cvr:null,total:null,cvrDetail:null,full:sourceText,holderPrices:true};
  const payment=full.match(/(?:\bplus|\+)\s+(?:an?\s+additional\s+)?((?:up to\s+)?[$£€]\s*\d[\d,.]*\s+per\s+(?:[\w’'-]+\s+)*?share)\s+(?=payable\s+(?:upon|on|if)\b)/i);
  const preCvr=amountBeforeCvr(full)||(payment?{start:payment.index,end:payment.index+payment[0].length,
    cvr:payment[1],comparable:true,kind:'CONTINGENT_PAYMENT'}:null);
  let start=preCvr?.start??full.search(/\b(?:(?:one|a)\s+)?(?:non[- ]trad(?:e)?able\s+)?(?:CVRs?|contingent value rights?|right to (?:receive|up to)|contingent cash)\b/i);
  if(start>=0&&/\bno\s*$/i.test(full.slice(0,start)))start=-1;
  if(start>=0&&/^contingent cash/i.test(full.slice(start))){
    const amountBefore=full.slice(0,start).match(/(?:up to\s+)?(?:[$£€]\s*)?\d[\d,.]*(?:\s*(?:bn|billion|m|million))?\s*$/i);
    if(amountBefore)start-=amountBefore[0].length;
  }
  const before=start>=0?full.slice(0,start).replace(/[\s;,]+$/,'').replace(/\s*(?:plus|and|with|\+)\s*$/i,'').replace(/[\s;,]+$/,'').trim():full,after=start>=0?full.slice(start).trim():'';
  let upfront=before.replace(/^Per share:\s*/i,'').replace(/^Up to approximately\s+[$£€]?[\d,.]+\s*(?:\/\s*share|per\s+share):\s*/i,'').replace(/^Up to\s+[$£€]?[\d,.]+\s+per\s+[^:]+:\s*/i,'').trim()||null;
  if(upfront&&!/[\d]/.test(upfront))upfront=null;
  const cvr=preCvr?.cvr||after.match(/(?:for\s+|right to receive\s+)?((?:up to\s+)?[$£€]\s*\d[\d,.]*(?:\s*(?:bn|billion|m|million))?(?:\s+(?:cash|stock))?(?:\s+per\s+(?:[\w’'-]+\s+)*?share)?)/i)?.[1]
    ||after.match(/((?:up to\s+)?\d[\d,.]*\s+contingent cash)/i)?.[1]||null;
  let total=full.match(/^(Up to approximately\s+[$£€]?\d[\d,.]*\s*(?:\/\s*share|per\s+share))/i)?.[1]
    ||full.match(/\b(?:reported as|representing)\s+((?:[$£€]\s*)?\d[\d,.]*(?:\s+(?:cash|stock))?\s*(?:\/\s*(?:[\w’'-]+\s+)*?share\b|per\s+(?:[\w’'-]+\s+)*?share\b))/i)?.[1]
    ||(start<0?full.match(/((?:(?:at or above|at or below|no less than|no more than|up to|at least|at most|minimum|maximum|approximately|below|above|less than|more than|under|over|not exceeding)\s+)?(?:[$£€]\s*)?\d[\d,.]*(?:\s+(?:in\s+)?(?:cash|stock))?\s*(?:\/\s*(?:[\w’'-]+\s+)*?share\b|per\s+(?:[\w’'-]+\s+)*?share\b))/i)?.[1]?.replace(/\s+in\s+(?:cash|stock)(?=\s+per\b)/i,''):null)||null;
  let calculatedMaximum=false;
  if(/[$£€]\s*\d[\d,.]*\s*(?:[-–—]|to)\s*[$£€]?\s*\d[\d,.]*(?:\s+(?:in\s+)?(?:cash|stock))?\s*(?:per\s+|\/\s*)(?:[\w’'-]+\s+)*?share\b/i.test(full))total=null;
  if(!total&&upfront&&cvr&&preCvr?.comparable!==false&&(/\/(?:common\s+)?share|per\s+(?:[\w’'-]+\s+)*share/i.test(upfront)||/^Per share:/i.test(full))){
    const first=moneyToken(upfront),second=moneyToken(cvr),currency=value=>value?.match(/[$£€]/)?.[0]||null,amount=value=>Number(value?.replace(/[^\d.]/g,''));
    const bases=new Set([...(`${upfront} ${cvr}`).matchAll(/(?:\bper\s+|\/\s*)((?:[\w’'-]+\s+)*?)share\b/gi)].map(match=>match[1].trim().toLowerCase().replace(/’/g,"'")));
    if(bases.size<=1&&first&&second&&currency(first)&&currency(first)===currency(second)&&Number.isFinite(amount(first))&&Number.isFinite(amount(second))&&!/\b(?:bn|billion|m|million|below|above|less than|more than|under|over|at least|approximately|around|between)\b|\bapprox\.|[$£€]\s*\d[\d,.]*\s*(?:[-–—]|to)\s*[$£€]?\s*\d[\d,.]*/i.test(upfront+' '+cvr)){
      total=`Up to ${currency(first)}${(amount(first)+amount(second)).toFixed(2).replace(/\.00$/,'')} per share`;calculatedMaximum=true;
    }
  }
  let cvrDetail=preCvr?[preCvr.detail,full.slice(preCvr.end).trim()].filter(Boolean).join(' '):after;
  if(cvrDetail&&cvr)cvrDetail=cvrDetail.replace(cvr,'').replace(/^(?:(?:one|a)\s+)?(?:non[- ]trad(?:e)?able\s+)?(?:CVRs?|contingent value rights?|right)(?:,?\s*a conditional payment right,?)?\s*(?:for\s*)?/i,'').replace(/^\s*per\s+(?:[\w’'-]+\s+)*?share\s*/i,'').replace(/^[\s,;:.-]+|[\s,;:.-]+$/g,'').trim();
  if(cvrDetail&&!preCvr?.detail&&!/milestone|deadline|condition|contingent on|timely|payment form|clearance|approval|acceptance|payable|trigger|related to|term.*extended/i.test(cvrDetail))cvrDetail=null;
  return {upfront,cvr:cvr?.replace(/\s+/g,' ').trim()||(start>=0?'Amount not stated':null),total:total?.replace(/\s+/g,' ').trim()||null,cvrDetail,full:sourceText,
    ...(preCvr?.kind==='CONTINGENT_PAYMENT'?{contingentLabel:'Contingent payment',calculatedMaximum}: {})};
}
module.exports={considerationBreakdown};
