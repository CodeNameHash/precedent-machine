'use strict';
const CURRENCY_SOURCE_VALIDATION_VERSION='literal-currency/1.0.0';
function assertCurrencySourceValidationVersion(profile){
  if(!Object.hasOwn(profile||{},'currency_source_validation_version'))return false;
  if(profile.currency_source_validation_version!==CURRENCY_SOURCE_VALIDATION_VERSION)
    throw Error('CURRENCY_SOURCE_VALIDATION_VERSION_UNSUPPORTED');
  return true;
}
const decimal=value=>typeof value==='string'&&/^\d+(?:\.\d+)?$/.test(value)
  ? value.replace(/^0+(?=\d)/,'').replace(/(\.\d*?)0+$/,'$1').replace(/\.$/,'') : null;
function directAmounts(text){
  const rows=[];
  const token='(?:US\\$|C\\$|A\\$|[A-Z]{3}|[$€£¥])';
  const amount='(?:\\d{1,3}(?:,\\d{3})+|\\d+)(?:\\.\\d+)?';
  const scale='(?:[Tt]housand|[Mm]illion|[Bb]illion|[Tt]rillion)';
  const scaleSeparator='[\\s\\-\\u2010-\\u2015\\u2212]+';
  const prefix=new RegExp('(^|[^A-Za-z0-9$.,])('+token+')\\s*('+amount+')(?![\\d]|[.,]\\d|[A-Za-z])','g');
  const suffix=new RegExp('(^|[^A-Za-z0-9.,])('+amount+')(?:'+scaleSeparator+'('+scale+'))?\\s+(U\\.S\\. dollars|US dollars|United States dollars|[A-Z]{3})(?![A-Za-z])','g');
  const scaled=(number,word)=>{
    const [whole,fraction='']=number.replaceAll(',','').split('.');
    const power=({thousand:3,million:6,billion:9,trillion:12})[word?.toLowerCase()]||0;
    const digits=whole+fraction+'0'.repeat(Math.max(0,power-fraction.length));
    const remainder=Math.max(0,fraction.length-power);
    return decimal(remainder?digits.slice(0,-remainder)+'.'+digits.slice(-remainder):digits);
  };
  for(const match of text.matchAll(prefix)){
    const following=text.slice(match.index+match[0].length);
    const multiplier=following.match(new RegExp('^'+scaleSeparator+'('+scale+')(?![A-Za-z])','i'));
    if(new RegExp('^'+scaleSeparator+'(?:k|m|mm|bn|b)\\b','i').test(following))continue;
    rows.push({currency:match[2],amount:scaled(match[3],multiplier?.[1])});
  }
  for(const match of text.matchAll(suffix))rows.push({currency:match[4],amount:scaled(match[2],match[3])});
  return rows;
}
function currencyMatches(stated,wanted){
  return stated===wanted||(wanted==='USD'&&['US$','U.S. dollars','US dollars','United States dollars'].includes(stated));
}
function validateCurrencySourceSupport({proposal,unit,allowedEvidence,verifyQuotation}){
  const value=proposal.value;
  const fields=proposal.concept_id==='process.consideration_calculation'
    ? [...(value.inputs||[]).map((input,index)=>({field:'inputs',path:`inputs[${index}].currency`,amount:input.amount,currency:input.currency})),
      {field:'result_currency',path:'result_currency',amount:value.result_amount,currency:value.result_currency}]
    : proposal.concept_id==='adviser.fee'?[{field:'currency',path:'currency',amount:value.amount,currency:value.currency}]:[];
  for(const item of fields){
    if(item.currency===null)continue;
    const provenance=proposal.field_evidence[item.field];
    const evidence=provenance.origin==='CURRENT_EVIDENCE'
      ? [verifyQuotation(unit,proposal.quotation)]
      : provenance.evidence_span_ids.flatMap(id=>allowedEvidence.get(id)||[])
        .filter(row=>provenance.evidence_span_ids.includes(row.evidence_span_id));
    const amounts=evidence.filter(row=>row?.verification_state==='EXACT_UNIQUE_MATCH')
      .flatMap(row=>directAmounts(row.quotation));
    const matchingAmount=amounts.filter(row=>row.amount===decimal(item.amount));
    if(decimal(item.amount)===null||matchingAmount.length===0
      ||matchingAmount.some(row=>!currencyMatches(row.currency,item.currency)))
      throw Error(`CURRENCY_SOURCE_SUPPORT_UNPROVED:${proposal.concept_id}.${item.path}`);
  }
}
module.exports={CURRENCY_SOURCE_VALIDATION_VERSION,assertCurrencySourceValidationVersion,validateCurrencySourceSupport};
