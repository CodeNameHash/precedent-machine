'use strict';
const assert=require('node:assert/strict');
const {contentId}=require('../storylines/phase0-analysis');
const {decodeCombinedModelReferences}=require('./combined-model-reference-codec');
const {convertRecordedGroupingPacket}=require('./combined-event-grouping-packet');

function convertQuotationSuffix(raw,binding){
  const decoded=decodeCombinedModelReferences(raw,binding),adjusted=structuredClone(raw),changes=[];
  const request=binding.request;
  for(const collection of ['decisions','context_edges','reference_resolutions']){
    assert(Array.isArray(decoded[collection]),'QUOTATION_SUFFIX_COLLECTION_INVALID');
    for(const [index,row]of decoded[collection].entries()){
      assert(Array.isArray(row.evidence),'QUOTATION_SUFFIX_EVIDENCE_INVALID');
      for(const [position,quote]of row.evidence.entries()){
        assert.deepEqual(Object.keys(quote).sort(),['evidence_span_id','quotation','record_id','source_unit_id']);
        const records=request.records.filter(record=>record.record_ref.record_id===quote.record_id);
        const spans=request.evidence.filter(span=>span.evidence_span_id===quote.evidence_span_id);
        assert(records.length===1&&spans.length===1&&records[0].evidence_span_ids.includes(quote.evidence_span_id),
          'QUOTATION_SUFFIX_SELECTED_EVIDENCE_REQUIRED');
        const span=spans[0],units=request.source_units.filter(unit=>unit.source_unit_id===quote.source_unit_id);
        assert(span.source_unit_id===quote.source_unit_id&&units.length===1
          &&units[0].text.includes(span.quotation),'QUOTATION_SUFFIX_SOURCE_CHANGED');
        if(quote.quotation===span.quotation)continue;
        assert(typeof quote.quotation==='string'&&quote.quotation.startsWith(span.quotation)
          &&!/[\p{Script=Cyrillic}]/u.test(span.quotation)
          &&/^ [\p{Script=Cyrillic}]$/u.test(quote.quotation.slice(span.quotation.length))
          &&!units[0].text.includes(quote.quotation),'QUOTATION_SUFFIX_NOT_TRAILING_NOISE');
        assert(changes.length===0,'QUOTATION_SUFFIX_MULTIPLE_CORRECTIONS_REFUSED');
        const replacement={...quote,quotation:span.quotation};
        adjusted[collection][index].evidence[position].quotation=span.quotation;
        changes.push({path:`${collection}[${index}].evidence[${position}].quotation`,
          operation:'RESTORE_EXACT_ID_BOUND_QUOTATION',original:structuredClone(quote),replacement});
      }
    }
  }
  assert(changes.length===1,'QUOTATION_SUFFIX_NO_CORRECTION');
  const converted=convertRecordedGroupingPacket(adjusted,binding);
  assert(converted.receipt.changes.every(change=>change.operation==='EXPAND_EXACT_RECORD_REFERENCE'),
    'QUOTATION_SUFFIX_OTHER_CONVERSION_REFUSED');
  const receipt={schema:'combined-grouping-quotation-suffix-conversion/1',request_id:request.request_id,
    original_raw_output_id:contentId('combined-grouping-raw-output',raw),
    adjusted_raw_output_id:contentId('combined-grouping-raw-output',adjusted),changes,
    subsequent_conversion:converted.receipt,selected_fact_mutations:0,grouping_decision_mutations:0,
    source_semantics:'NOT_CHECKED',human_review:'NOT_REVIEWED',fact_acceptance:false};
  return {...converted,receipt:{...receipt,conversion_id:contentId('combined-grouping-quotation-suffix-conversion',receipt)}};
}

module.exports={convertQuotationSuffix};
