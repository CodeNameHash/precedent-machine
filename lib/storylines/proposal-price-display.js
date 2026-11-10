'use strict';

const {termText}=require('./negotiation-display');
const {considerationBreakdown}=require('./consideration-breakdown');
const isConsideration=term=>/^(?:(?:initial|upfront|contingent) )?consideration$/i.test(term.label);

function separateProposalConditions(term) {
  if(!term)return {consideration:term,conditions:[]};
  const full=termText(term),start=full.search(/\b(?:subject(?:, among other things,)? to|conditioned (?:on|upon))\b/i);
  if(start<0)return {consideration:term,conditions:[]};
  const price=full.slice(0,start).replace(/[\s,;]+$/,'').trim();
  return {consideration:{...term,prefix:'',emphasis:'',text:price},
    conditions:[{...term,label:'Conditions',prefix:'',emphasis:'',text:full.slice(start)}]};
}

function proposalConditions(terms=[]) {
  const rows=terms.flatMap(term=>isConsideration(term)?separateProposalConditions(term).conditions:
    /condition|subject to|signing requirement/i.test(term.label||'')||/\bsubject(?:, among other things,)? to\b/i.test(termText(term))?[term]:[]);
  return [...new Map(rows.map(term=>[termText(term).toLowerCase(),term])).values()];
}

function proposalTotalChange(current,prior,party) {
  const parse=term=>{
    const value=considerationBreakdown(separateProposalConditions(term).consideration).total;
    const match=value?.match(/^(Up to\s+|Approximately\s+)?([$£€])([\d,]+(?:\.\d+)?)\s+(?:per\s+(?:[\w’'-]+\s+)*share|\/share)$/i);
    return match?{qualifier:(match[1]||'').trim().toLowerCase(),currency:match[2],value:Number(match[3].replace(/,/g,''))}:null;
  };
  const now=parse(current),before=parse(prior);
  if(!now||!before||now.currency!==before.currency||now.qualifier!==before.qualifier)return null;
  const delta=now.value-before.value;
  return `${delta<0?'−':'+'}${now.currency}${Math.abs(delta).toFixed(2)} vs prior ${party} proposal`;
}

module.exports={separateProposalConditions,proposalConditions,proposalTotalChange};
