'use strict';

function upfrontPrice(field){
  if(typeof field?.text!=='string'||!Array.isArray(field.source_units)||!field.source_units.length
    ||field.source_units.some(value=>!Number.isSafeInteger(value)||value<0))return null;
  let text=field.text.trim(),cashPrefix=false;
  const perShare=text.match(/^per\s+((?:[\w’'-]+\s+)*?)share\s+consideration\s+consisting\s+of\s+([$£€]\s*\d[\d,]*(?:\.\d+)?)\s+(?:in\s+)?cash\b/i);
  if(perShare)text=`${perShare[2]} cash per ${perShare[1]}share${text.slice(perShare[0].length)}`;
  if(/^All-cash consideration of (?=[$£€])/i.test(text)){text=text.replace(/^All-cash consideration of /i,'');cashPrefix=true;}
  const match=text.match(/^([$£€])\s*(\d[\d,]*(?:\.\d+)?)\s+(?:(in\s+)?(cash)\s+)?(?:per\s+((?:[\w’'-]+\s+)*?)share|\/share)\b/i);
  if(!match)return null;
  const tail=text.slice(match[0].length).replace(/,?\s+with no contingent value rights or other contingent consideration\.?$/i,''),component=tail.split(/\b(?:plus|and|with)\b/i)[0];
  if(!cashPrefix&&!match[4]&&!/^\s+(?:in\s+)?(?:cash|upfront(?:\s+payment)?)\b/i.test(tail))return null;
  if(/^\s*(?:to|or|[-–—−])\s*[$£€]?\d/.test(tail)
    ||/\b(?:instead|alternative|either|aggregate|approximately|approx|about|up to|at least|at most|below|above|between|less than|more than)\b/i.test(component)
    ||/\bin\s+stock\b|\b(?:plus|and)\s+(?:[\d.]+\s+)?(?:[A-Za-z][\w’'-]*\s+)?(?:stock|shares)\b/i.test(tail)
    ||/\b(?:or|instead of|rather than|alternative(?:ly)?|either)\b/i.test(tail))return null;
  const value=Number(match[2].replace(/,/g,''));
  if(!Number.isFinite(value)||value<=0||value>Number.MAX_SAFE_INTEGER)return null;
  const shareBasis=(match[5]||'').trim().replace(/\s+/g,' ').replace(/’/g,"'").toLowerCase();
  return {value,currency:match[1],basis:'PER_SHARE',share_basis:shareBasis,metric:'UPFRONT',qualifier:'STATED',
    label:`${match[1]}${value.toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2})} per ${shareBasis?shareBasis+' ':''}share`,
    source_units:[...new Set(field.source_units)]};
}

function upfrontComparable(left,right){
  return !!left&&!!right&&left.metric==='UPFRONT'&&right.metric==='UPFRONT'
    &&left.qualifier==='STATED'&&right.qualifier==='STATED'&&left.basis==='PER_SHARE'&&right.basis==='PER_SHARE'
    &&left.currency===right.currency&&left.share_basis===right.share_basis;
}

module.exports={upfrontPrice,upfrontComparable};
