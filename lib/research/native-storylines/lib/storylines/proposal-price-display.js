'use strict';

const {termText}=require('./negotiation-display');
const {considerationBreakdown}=require('../../../../../storylines/lib/storylines/consideration-breakdown');
const {orderedConsiderationTerm}=require('../../../../../storylines/lib/storylines/proposal-consideration-order');
const isConsideration=term=>/^(?:(?:initial|upfront|contingent) )?consideration$/i.test(term.label);

function separateProposalConditions(term) {
  if(!term)return {consideration:term,conditions:[]};
  const full=termText(term);
  const clauses=[...full.matchAll(/\b(?:(?:not|never|no longer)(?:\s+(?:expressly|necessarily|directly|specifically))?\s+)?(?:subject(?:, among other things,)? to|conditioned (?:on|upon)|(?:contingent|conditional|dependent) (?:on|upon))\b/gi)];
  const clause=clauses.find(match=>{
    const prefix=full.slice(0,match.index);
    const proposalSubject=/\b(?:offer|proposal)\s+(?:(?:was|is|remains|would be|will be)\s+)?$/i.test(prefix);
    const paymentScope=/\b(?:CVRs?|contingent value rights?|contingent payment|payable\s+(?:on|upon|if))\b/i.test(prefix);
    return !(/\b(?:contingent|conditional|dependent)\b/i.test(match[0])&&paymentScope&&!proposalSubject);
  });
  if(!clause)return {consideration:term,conditions:[]};
  const start=clause.index;
  const price=full.slice(0,start).replace(/[\s,;]+$/,'').trim();
  return {consideration:{...term,prefix:'',emphasis:'',text:price},
    conditions:[{...term,label:'Conditions',prefix:'',emphasis:'',text:full.slice(start)}]};
}

function proposalConditions(terms=[]) {
  const rows=terms.flatMap(term=>isConsideration(term)?separateProposalConditions(term).conditions:
    /condition|subject to|signing requirement/i.test(term.label||'')||/\bsubject(?:, among other things,)? to\b/i.test(termText(term))?[term]:[]);
  return [...new Map(rows.map(term=>[termText(term).toLowerCase(),term])).values()];
}

function proposalConsiderationBreakdown(terms=[],values=[]) {
  const selected=terms.filter(isConsideration).map(term=>separateProposalConditions(orderedConsiderationTerm(term,values)).consideration);
  if(selected.length<2)return {term:selected[0],breakdown:considerationBreakdown(selected[0]),multiple:false,ambiguous:false};
  const upfront=selected.filter(term=>/^(?:initial|upfront) consideration$/i.test(term.label));
  const contingent=selected.filter(term=>/^contingent consideration$/i.test(term.label));
  const ordered=upfront.length===1?[...upfront,...selected.filter(term=>term!==upfront[0])]:selected;
  const perShare=value=>value.match(/\bper\s+((?:[\w’'-]+\s+)*?)share\b/i)?.[1]?.trim().toLowerCase()??(/\/\s*share\b/i.test(value)?'':null);
  const safePair=selected.length===2&&upfront.length===1&&contingent.length===1
    &&selected.every(row=>perShare(termText(row))!==null)&&perShare(termText(upfront[0]))===perShare(termText(contingent[0]))
    &&!/\bCVRs?\b|contingent value right/i.test(termText(upfront[0]))&&/\bCVRs?\b|contingent value right/i.test(termText(contingent[0]))
    &&!selected.some(row=>/\b(?:aggregate|total|including|includes|alternative|either|or|replac\w*|instead|previous|prior)\b/i.test(termText(row)));
  const term={label:'Consideration',prefix:'',emphasis:'',text:safePair?ordered.map(termText).join(' plus '):ordered.map(row=>`${row.label}: ${termText(row)}`).join('; '),previous:null,
    record_ids:[...new Set(selected.flatMap(term=>term.record_ids||[]))],source_units:[...new Set(selected.flatMap(term=>term.source_units||[]))]};
  const breakdown=considerationBreakdown(term);
  if(!safePair){
    breakdown.total=null;
    breakdown.upfront=upfront.map(termText).join('; ')||null;
    breakdown.cvr=contingent.map(termText).join('; ')||null;
  }
  return {term,breakdown,multiple:true,ambiguous:!safePair};
}

function proposalTotalChange(current,prior,party) {
  const parse=term=>{
    const consideration=separateProposalConditions(term).consideration,value=considerationBreakdown(consideration).total;
    const match=value?.match(/^(Up to\s+|Approximately\s+)?([$£€])([\d,]+(?:\.\d+)?)\s+(?:(?:in\s+)?cash\s+)?(?:per\s+((?:[\w’'-]+\s+)*?)share|\/share)$/i);
    if(!match)return null;
    const normalise=value=>value.trim().replace(/\s+/g,' ').replace(/’/g,"'").toLowerCase();
    const text=termText(consideration),acquiredShares=text.match(/\b(?:acquisition of|acquire|purchase) all outstanding ([\w’'-]+(?:\s+[\w’'-]+){0,5}?) shares\b/i)?.[1];
    const bases=[...new Set([...text.matchAll(/(?:\bper\s+|\/\s*)((?:[\w’'-]+\s+)*?)share\b/gi)].map(row=>normalise(row[1]||acquiredShares||'')))];
    if(bases.length>1)return null;
    return {qualifier:(match[1]||'').trim().toLowerCase(),currency:match[2],value:Number(match[3].replace(/,/g,'')),
      shareBasis:bases[0]??normalise(match[4]||'')};
  };
  const now=parse(current),before=parse(prior);
  if(!now||!before||now.currency!==before.currency||now.qualifier!==before.qualifier||now.shareBasis!==before.shareBasis)return null;
  const delta=now.value-before.value;
  return `${delta<0?'−':'+'}${now.currency}${Math.abs(delta).toFixed(2)} vs prior ${party} proposal`;
}

module.exports={separateProposalConditions,proposalConditions,proposalTotalChange,proposalConsiderationBreakdown};
