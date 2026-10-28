'use strict';
const assert=require('node:assert/strict'),{createHash}=require('node:crypto');
const {contentId}=require('./phase0-analysis');
const {MEETING_DETAIL_PROCESS_PROFILE,validateMeetingDetailProcessValue}=require('./phase2-meeting-detail-profile');
const {isAggregateProcessValueComplete}=require('./phase2-aggregate-process-profile');
const CONCEPT='process.consideration_calculation';
const sha=value=>createHash('sha256').update(value).digest('hex');
function freeze(value){if(value&&typeof value==='object'){Object.values(value).forEach(freeze);Object.freeze(value);}return value;}
const profile=structuredClone(MEETING_DETAIL_PROCESS_PROFILE);
profile.version='2.8.0';profile.process_contract_version='storylines-process-extraction/2.8.0';profile.reported_calculation_version='1.0.0';
const calculation=profile.concepts[CONCEPT];
calculation.value_schema.reported_result_text={type:'string',required:true,nullable:true,required_for_completeness:false};
const legacyRequirements=structuredClone({required_value_fields:calculation.required_value_fields,completeness_rules:calculation.completeness_rules});
calculation.required_value_fields=['calculation_kind','subject','result_amount','result_unit','result_origin'];
calculation.value_schema.inputs.required_for_completeness=false;calculation.value_schema.formula.required_for_completeness=false;
calculation.completeness_rules=[{type:'SOURCE_REPORTED_PREMIUM_PERCENT_OR_LEGACY_CALCULATION',reported_required_fields:['reported_result_text'],otherwise:legacyRequirements}];
calculation.semantics+=' For a SOURCE_REPORTED PREMIUM percentage, reported_result_text must preserve the complete exact source sentence stating the result, including approximation, metric, comparison basis and comparison date when disclosed. Do not invent a date, comparison price, currency, operand or formula. An expressly reported premium percentage can be complete as a reported result without enough inputs to reproduce it. Keep disclosed inputs, but leave unknown fields null and undisclosed arrays empty. This does not certify those input fields: their source support must still be checked. The amount and PERCENT unit must match this exact sentence, not another number elsewhere in the passage. Never calculate a result. Other result kinds and MONEY results retain the earlier completeness requirements. Source verification of the reported result is separate from structural completeness and does not accept the whole candidate.';
const REPORTED_CALCULATION_PROCESS_PROFILE=freeze(profile);
function validateReportedCalculationProcessValue(conceptId,value){
 if(conceptId!==CONCEPT)return validateMeetingDetailProcessValue(conceptId,value);
 assert(value&&Object.hasOwn(value,'reported_result_text'),'REPORTED_RESULT_TEXT_REQUIRED');
 assert(value.reported_result_text===null||(typeof value.reported_result_text==='string'&&value.reported_result_text.trim()),'REPORTED_RESULT_TEXT_INVALID');
 const legacy={...value};delete legacy.reported_result_text;validateMeetingDetailProcessValue(conceptId,legacy);
 return structuredClone(value);
}
function isReportedCalculationComplete(value){
 try{
  validateReportedCalculationProcessValue(CONCEPT,value);
  if(value.result_origin==='SOURCE_REPORTED'&&value.result_unit==='PERCENT'&&value.calculation_kind==='PREMIUM')return value.subject!==null&&value.result_amount!==null&&value.reported_result_text!==null;
  const legacy={...value};delete legacy.reported_result_text;return isAggregateProcessValueComplete(CONCEPT,legacy);
 }catch{return false;}
}
function decimal(text){const [whole,fraction='']=text.split('.');return `${whole.replace(/^0+(?=\d)/,'')}.${fraction.replace(/0+$/,'')}`;}
function verifyReportedResultQuotation(value,text){
 validateReportedCalculationProcessValue(CONCEPT,value);
 assert(isReportedCalculationComplete(value)&&value.result_origin==='SOURCE_REPORTED'&&value.result_unit==='PERCENT'&&value.calculation_kind==='PREMIUM','REPORTED_PREMIUM_PERCENT_REQUIRED');
 assert(typeof text==='string','REPORTED_SOURCE_TEXT');
 const quotation=value.reported_result_text;
 const sentences=[...new Intl.Segmenter('en',{granularity:'sentence'}).segment(text)].filter(row=>row.segment.trim()===quotation);
 assert.equal(sentences.length,1,'REPORTED_FULL_UNIQUE_SENTENCE_REQUIRED');
 assert(/[.!?]["'”’)]*$/.test(quotation),'REPORTED_SENTENCE_END_REQUIRED');
 const numbers=[...quotation.matchAll(/(?<![\w.,+\-−])([-+]?[0-9]+(?:\.[0-9]+)?)\s*(?:%|percent\b|per cent\b)(?![\w%])/gi)];
 assert.equal(numbers.length,1,'REPORTED_PERCENT_AMBIGUOUS');assert.equal(decimal(numbers[0][1]),decimal(value.result_amount),'REPORTED_AMOUNT_MISMATCH');
 assert(/\bpremium\b/i.test(quotation),'REPORTED_METRIC_MISMATCH');
 for(const field of ['formula','conversion_formula'])assert(value[field]===null||quotation.includes(value[field]),'REPORTED_FORMULA_NOT_DISCLOSED');
 return {quotation,char_start:sentences[0].index+sentences[0].segment.indexOf(quotation)};
}
function verifyReportedCalculationSource({value,source_unit:unit,canonical_bytes:bytes,expected_source:expected}){
 validateReportedCalculationProcessValue(CONCEPT,value);
 assert(isReportedCalculationComplete(value)&&value.result_origin==='SOURCE_REPORTED'&&value.result_unit==='PERCENT'&&value.calculation_kind==='PREMIUM','REPORTED_PREMIUM_PERCENT_REQUIRED');
 assert(Buffer.isBuffer(bytes)&&expected&&sha(bytes)===expected.canonical_sha256,'REPORTED_CANONICAL_SOURCE_CHANGED');
 assert(unit.document_id===expected.document_id&&unit.source_unit_id===expected.source_unit_id,'REPORTED_SOURCE_ID_CHANGED');
 const background=expected.selected_background;
 assert(background&&Number.isSafeInteger(background.start_byte)&&Number.isSafeInteger(background.end_byte)&&background.start_byte>=0&&background.end_byte>background.start_byte&&background.end_byte<=bytes.length&&Array.isArray(background.units),'REPORTED_SELECTED_BACKGROUND_REQUIRED');
 const selected=background.units.filter(row=>row.source_unit_id===unit.source_unit_id);
 assert.equal(selected.length,1,'REPORTED_SELECTED_UNIT_REQUIRED');
 assert.deepEqual(selected[0],{source_unit_id:unit.source_unit_id,start_byte:unit.start_byte,end_byte:unit.end_byte,text_sha256:unit.text_sha256},'REPORTED_SELECTED_UNIT_CHANGED');
 assert(unit.start_byte>=background.start_byte&&unit.end_byte<=background.end_byte,'REPORTED_OUTSIDE_BACKGROUND');
 assert(Number.isSafeInteger(unit.start_byte)&&Number.isSafeInteger(unit.end_byte)&&unit.start_byte>=0&&unit.end_byte>unit.start_byte&&unit.end_byte<=bytes.length,'REPORTED_SOURCE_RANGE');
 const textBytes=bytes.subarray(unit.start_byte,unit.end_byte);
 assert.equal(sha(textBytes),unit.text_sha256,'REPORTED_SOURCE_HASH');assert.equal(textBytes.toString('utf8'),unit.text,'REPORTED_SOURCE_TEXT');
 const {quotation,char_start:charStart}=verifyReportedResultQuotation(value,unit.text),start=unit.start_byte+Buffer.byteLength(unit.text.slice(0,charStart));
 const proof={schema:'source-reported-result-proof/1',scope:'REPORTED_RESULT_ONLY',document_id:unit.document_id,source_unit_id:unit.source_unit_id,canonical_sha256:expected.canonical_sha256,selected_background_sha256:sha(JSON.stringify(background)),value_sha256:sha(JSON.stringify(value)),start_byte:start,end_byte:start+Buffer.byteLength(quotation),quotation,result_amount:value.result_amount,result_unit:value.result_unit,human_review:'NOT_REVIEWED'};
 return {proof_id:contentId('source-reported-result-proof',proof),...proof};
}
module.exports={REPORTED_CALCULATION_PROCESS_PROFILE,REPORTED_CALCULATION_PROCESS_CONTRACT_VERSION:profile.process_contract_version,validateReportedCalculationProcessValue,isReportedCalculationComplete,verifyReportedCalculationSource,verifyReportedResultQuotation};
