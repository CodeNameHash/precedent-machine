'use strict';
const {isDeepStrictEqual}=require('node:util');
const VALUE_KEYS=['value_min','value_max','value_kind','value_unit','value_currency','value_basis','value_timing'];
function valueFilterFromFields(input){
  if(!VALUE_KEYS.some(key=>input[key]))return null;
  return validateValueFilter({min:input.value_min||null,max:input.value_max||null,
    kind:input.value_kind||null,unit:input.value_unit||null,currency:input.value_currency||null,
    basis:input.value_basis||null,timing:input.value_timing||'ANY'});
}
const decimal=value=>typeof value==='string'&&value.length<=80&&/^\d+(?:\.\d+)?$/.test(value);
function compare(left,right){
  const [a,af='']=left.split('.'),[b,bf='']=right.split('.'),width=Math.max(af.length,bf.length);
  const x=BigInt(a+af.padEnd(width,'0')),y=BigInt(b+bf.padEnd(width,'0'));
  return x<y?-1:x>y?1:0;
}
function validateValueFilter(value){
  if(!value||!isDeepStrictEqual(Object.keys(value).sort(),['min','max','kind','unit','currency','basis','timing'].sort())
    ||![value.min,value.max].every(item=>item===null||decimal(item))||value.min===null&&value.max===null
    ||value.min!==null&&value.max!==null&&compare(value.min,value.max)>0
    ||!['RESULT','COMPONENT','COMPARISON_PRICE','FEE'].includes(value.kind)
    ||!['MONEY','PERCENT'].includes(value.unit)
    ||!['PER_SHARE','AGGREGATE','UNSPECIFIED'].includes(value.basis)
    ||!['ANY','UPFRONT','CONTINGENT','MIXED','UNSPECIFIED'].includes(value.timing)
    ||value.unit==='MONEY'&&(typeof value.currency!=='string'||!value.currency.trim()||value.currency.length>20)
    ||value.unit==='PERCENT'&&(value.currency!==null||value.basis!=='UNSPECIFIED'||value.kind!=='RESULT'))throw Error('COMBINED_SEARCH_QUERY_INVALID');
  return structuredClone(value);
}
function valueMatches(row,filter){
  if(!filter||!row.coded_search_eligible)return [];
  const value=row.value,held=field=>row.held_fields.some(item=>item.field===field||item.field.startsWith(field+'.')||item.field.startsWith(field+'['));
  const items=[];
  if(row.record_ref.concept_id==='process.consideration_calculation'){
    if(!['result_amount','result_unit','result_currency','result_basis'].some(held))items.push({path:'result_amount',kind:'RESULT',amount:value.result_amount,unit:value.result_unit,currency:value.result_currency,basis:value.result_basis,timing:null,label:value.subject});
    if(!held('inputs'))for(const [index,input] of (value.inputs||[]).entries()){
      const kind=input.input_role==='CONSIDERATION_COMPONENT'?'COMPONENT':input.input_role==='COMPARISON_PRICE'?'COMPARISON_PRICE':null;
      if(kind)items.push({path:`inputs[${index}].amount`,kind,amount:input.amount,unit:'MONEY',currency:input.currency,basis:input.amount_basis,timing:input.payment_timing,label:input.label});
    }
  }else if(row.record_ref.concept_id==='adviser.fee'&&!['amount','currency','amount_basis','payment_timing'].some(held)){
    items.push({path:'amount',kind:'FEE',amount:value.amount,unit:'MONEY',currency:value.currency,basis:value.amount_basis,timing:value.payment_timing,label:value.adviser});
  }
  return items.filter(item=>decimal(item.amount)&&item.kind===filter.kind&&item.unit===filter.unit
    &&item.currency===filter.currency&&(item.basis??'UNSPECIFIED')===filter.basis
    &&(filter.timing==='ANY'||(item.timing??'UNSPECIFIED')===filter.timing)
    &&(filter.min===null||compare(item.amount,filter.min)>=0)&&(filter.max===null||compare(item.amount,filter.max)<=0));
}
module.exports={VALUE_KEYS,valueFilterFromFields,validateValueFilter,valueMatches};
