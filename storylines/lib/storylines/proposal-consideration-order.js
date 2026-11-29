'use strict';
const consideration=term=>/^(?:(?:initial|upfront|contingent) )?consideration$/i.test(term.label);
function decimalAmount(number,scale=0){
  const parts=number.replaceAll(',','').split('.');
  if(parts.length>2||!parts.every(part=>/^\d+$/.test(part)))return null;
  let digits=(parts[0]+(parts[1]||'')).replace(/^0+(?=\d)/,''),places=(parts[1]?.length||0)-scale;
  if(places<0){digits+='0'.repeat(-places);places=0;}
  while(places>0&&digits.endsWith('0')){digits=digits.slice(0,-1);places--;}
  return digits+':'+places;
}
function orderedConsiderationTerm(term,values=[]){
  if(!consideration(term)||term.prefix||term.emphasis||typeof term.text!=='string')return term;
  const clauses=term.text.match(/^(.+?),\s+(?:representing|reported as)\s+(.+)$/i);
  if(!clauses)return term;
  if(!/\bshare\b/i.test(clauses[2])||/\bper\s+share\b|\/\s*(?:common\s+)?share\b/i.test(clauses[1]))return term;
  if(clauses.slice(1).some(clause=>/\d\s*[–-]\s*(?:[$£€]\s*)?\d/.test(clause)))return term;
  const amounts=clauses.slice(1).map(clause=>[...clause.matchAll(/([$£€]|USD|GBP|EUR)\s*([\d,]+(?:\.\d+)?)(?:\s*(billion|million|bn|m)\b)?/gi)]);
  if(amounts.some(rows=>rows.length!==1))return term;
  const matches=(token,basis)=>values.filter(value=>value.amount_basis===basis&&value.origin==='SOURCE_REPORTED'
    &&Array.isArray(term.source_units)&&term.source_units.length>0
    &&Array.isArray(value.source_units)&&value.source_units.some(index=>term.source_units.includes(index))
    &&value.currency===token[1]&&typeof value.amount==='string'
    &&decimalAmount(value.amount)===decimalAmount(token[2],{billion:9,bn:9,million:6,m:6}[token[3]?.toLowerCase()]||0));
  const aggregate=matches(amounts[0][0],'AGGREGATE'),perShare=matches(amounts[1][0],'PER_SHARE');
  if(aggregate.length!==1||perShare.length!==1)return term;
  // Move complete clauses only. Missing component/qualifier fields never license rewriting their words.
  return {...term,text:clauses[2].replace(/\.$/,'')+'; '+clauses[1]+(term.text.endsWith('.')?'.':'')};
}
function proposalDefinedName(card,entry,eventId){
  const name=entry?.defined_name;
  if(!eventId||entry?.event_id!==eventId||typeof name?.text!=='string'||!name.text.trim()
    ||!name.record_ids?.length||!name.source_units?.length)return null;
  const bare=text=>text.replace(/^[“"]|[”"]$/g,'');
  if(bare(card.title)===bare(name.text))return null;
  return {...name,quoted_text:/^(?:“.*”|".*")$/.test(name.text)?name.text:`“${name.text}”`};
}
module.exports={orderedConsiderationTerm,proposalDefinedName};
