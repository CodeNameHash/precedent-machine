'use strict';

function text(term){return [term?.prefix,term?.emphasis,term?.text].filter(Boolean).join(' ').replace(/\s+/g,' ').trim();}
function moneyToken(value){return value?.match(/(?:approximately\s+|at least\s+|up to\s+)?(?:[$£€]\s*)?\d[\d,.]*(?:\s*(?:bn|billion|m|million))?/i)?.[0]?.trim()||null;}
function considerationBreakdown(term){
  const full=text(term);if(!full)return {upfront:null,cvr:null,total:null,cvrDetail:null,full};
  let start=full.search(/\b(?:(?:one|a)\s+)?(?:non[- ]trad(?:e)?able\s+)?(?:CVR|contingent value right|right to (?:receive|up to)|contingent cash)\b/i);
  if(start>=0&&/^contingent cash/i.test(full.slice(start))){
    const amountBefore=full.slice(0,start).match(/(?:up to\s+)?(?:[$£€]\s*)?\d[\d,.]*(?:\s*(?:bn|billion|m|million))?\s*$/i);
    if(amountBefore)start-=amountBefore[0].length;
  }
  const before=start>=0?full.slice(0,start).replace(/[\s;]+$/,'').replace(/\s*(?:plus|and|\+)\s*$/i,'').trim():full,after=start>=0?full.slice(start).trim():'';
  let upfront=before.replace(/^Per share:\s*/i,'').replace(/^Up to approximately\s+[$£€]?[\d,.]+\s*\/share:\s*/i,'').replace(/^Up to\s+[$£€]?[\d,.]+\s+per\s+[^:]+:\s*/i,'').trim()||null;
  if(upfront&&!/[\d]/.test(upfront))upfront=null;
  const cvr=after.match(/(?:for\s+|right to receive\s+)?((?:up to\s+)?(?:[$£€]\s*)?\d[\d,.]*(?:\s*(?:bn|billion|m|million))?(?:\s+(?:cash|stock))?)/i)?.[1]
    ||after.match(/((?:up to\s+)?(?:[$£€]\s*)?\d[\d,.]*\s+contingent cash)/i)?.[1]||null;
  let total=full.match(/^(Up to approximately\s+[$£€]?\d[\d,.]*\s*\/share)/i)?.[1]
    ||full.match(/\b(?:reported as|representing)\s+((?:[$£€]\s*)?\d[\d,.]*(?:\s+(?:cash|stock))?\s*(?:\/\s*(?:[\w’'-]+\s+)*?share\b|per\s+(?:[\w’'-]+\s+)*?share\b))/i)?.[1]
    ||(!cvr?full.match(/((?:(?:up to|at least|approximately)\s+)?(?:[$£€]\s*)?\d[\d,.]*(?:\s+(?:in\s+)?(?:cash|stock))?\s*(?:\/\s*(?:[\w’'-]+\s+)*?share\b|per\s+(?:[\w’'-]+\s+)*?share\b))/i)?.[1]?.replace(/\s+in\s+(?:cash|stock)(?=\s+per\b)/i,''):null)||null;
  if(!total&&upfront&&cvr&&(/\/(?:common\s+)?share|per\s+(?:[\w’'-]+\s+)*share/i.test(upfront)||/^Per share:/i.test(full))){
    const first=moneyToken(upfront),second=moneyToken(cvr),currency=value=>value?.match(/[$£€]/)?.[0]||null,amount=value=>Number(value?.replace(/[^\d.]/g,''));
    if(first&&second&&currency(first)&&currency(first)===currency(second)&&Number.isFinite(amount(first))&&Number.isFinite(amount(second))&&!/\b(?:bn|billion|m|million)\b/i.test(first+second))total=`Up to ${currency(first)}${(amount(first)+amount(second)).toFixed(2).replace(/\.00$/,'')} per share`;
  }
  let cvrDetail=after;
  if(cvrDetail&&cvr)cvrDetail=cvrDetail.replace(cvr,'').replace(/^(?:non[- ]trad(?:e)?able\s+)?(?:CVR|contingent value right|right)(?:,?\s*a conditional payment right,?)?\s*(?:for\s*)?/i,'').replace(/^[\s,;:.-]+|[\s,;:.-]+$/g,'').trim();
  if(cvrDetail&&!/milestone|deadline|condition|timely|payment form|clearance|approval/i.test(cvrDetail))cvrDetail=null;
  return {upfront,cvr:cvr?.replace(/\s+/g,' ').trim()||null,total:total?.replace(/\s+/g,' ').trim()||null,cvrDetail,full};
}
module.exports={considerationBreakdown};
