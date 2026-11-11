'use strict';
const {createHash}=require('node:crypto');
const {isDeepStrictEqual:equal}=require('node:util');
const {contentId}=require('../storylines/phase0-analysis');
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
const clone=value=>structuredClone(value);
const fail=code=>{throw Error('COMBINED_SOURCE_COLLECTION_'+code);};
const selectedSourceIds=binding=>binding?.source_collection?.source_unit_ids||binding?.background_range?.source_unit_ids;

function sourceBindings(binding){
  if(!binding?.source_collection)return [binding];
  const collection=binding.source_collection;
  if(collection.schema!=='combined-source-collection/1'||!Array.isArray(collection.sources)||collection.sources.length!==2
    ||collection.sources[0].background_range?.scope_role!=='BACKGROUND'
    ||collection.sources[1].background_range?.scope_role!=='SUPPLEMENT_UPDATE'
    ||new Set(collection.sources.map(row=>row.document_id)).size!==2
    ||collection.sources.some(row=>row.source_collection)
    ||!equal(collection.source_unit_ids,collection.sources.flatMap(row=>row.background_range.source_unit_ids))
    ||new Set(collection.source_unit_ids).size!==collection.source_unit_ids.length)fail('BINDING_INVALID');
  const {source_collection:omitted,...base}=binding;
  if(!equal(base,collection.sources[0]))fail('BASE_BINDING_CHANGED');
  return collection.sources;
}

function verifyReadingSources({binding,canonical_bytes:bytes,source_units:units}){
  const sources=sourceBindings(binding),ids=selectedSourceIds(binding),byDocument=new Map(),byUnit=new Map();
  if(!Array.isArray(units)||!equal(units.map(unit=>unit.source_unit_id),ids))fail('SOURCE_UNITS_CHANGED');
  if(sources.length>1&&(!(bytes instanceof Map)||bytes.size!==sources.length))fail('ALL_DOCUMENT_BYTES_REQUIRED');
  for(const source of sources){
    const buffer=bytes instanceof Map?bytes.get(source.document_id):bytes,range=source.background_range;
    if(!Buffer.isBuffer(buffer)||hash(buffer)!==source.canonical_sha256||!range
      ||!Number.isSafeInteger(range.start_byte)||!Number.isSafeInteger(range.end_byte)
      ||range.start_byte<0||range.end_byte<=range.start_byte||range.end_byte>buffer.length
      ||hash(buffer.subarray(range.start_byte,range.end_byte))!==range.text_sha256)fail('SOURCE_BYTES_CHANGED');
    let previous=range.start_byte;
    for(const id of range.source_unit_ids){
      const unit=units.find(row=>row.source_unit_id===id);
      if(!unit||unit.document_id!==source.document_id||!Number.isSafeInteger(unit.start_byte)||!Number.isSafeInteger(unit.end_byte)
        ||unit.start_byte<previous||unit.end_byte<=unit.start_byte||unit.end_byte>range.end_byte
        ||typeof unit.text!=='string'||!unit.text||hash(Buffer.from(unit.text))!==unit.text_sha256
        ||!Buffer.from(unit.text).equals(buffer.subarray(unit.start_byte,unit.end_byte)))fail('SOURCE_UNIT_INVALID');
      previous=unit.end_byte;byUnit.set(id,{...unit,index:ids.indexOf(id)});
    }
    byDocument.set(source.document_id,buffer);
  }
  function verifyEvidence(span){
    const unit=byUnit.get(span?.source_unit_id),buffer=byDocument.get(span?.document_id);
    if(!unit||!buffer||unit.document_id!==span.document_id||!Number.isSafeInteger(span.start_byte)||!Number.isSafeInteger(span.end_byte)
      ||span.start_byte<unit.start_byte||span.end_byte>unit.end_byte||span.end_byte<=span.start_byte
      ||typeof span.quotation!=='string'||!span.quotation||!Buffer.from(span.quotation).equals(buffer.subarray(span.start_byte,span.end_byte)))fail('EVIDENCE_INVALID');
    return unit;
  }
  return {sources,byDocument,byUnit,verifyEvidence};
}

function readSourceSnapshots({binding,snapshot,canonical_bytes:bytes}){
  const sources=sourceBindings(binding),snapshots=Array.isArray(snapshot)?snapshot:[snapshot];
  if(sources.length!==snapshots.length)fail('ALL_SNAPSHOTS_REQUIRED');
  const units=[];
  for(const [index,source]of sources.entries()){
    const current=snapshots[index],{analysis_snapshot_id,...body}=current||{};
    if(analysis_snapshot_id!==source.analysis_snapshot_id||analysis_snapshot_id!==contentId('analysis-snapshot',body))fail('SNAPSHOT_CHANGED');
    const buffer=bytes instanceof Map?bytes.get(source.document_id):bytes;
    if(!Buffer.isBuffer(buffer))fail('ALL_DOCUMENT_BYTES_REQUIRED');
    const document=current.documents.filter(row=>row.document_id===source.document_id);
    if(document.length!==1||document[0].canonical_sha256!==source.canonical_sha256
      ||document[0].canonical_byte_derivation?.canonical_byte_length!==buffer.length)fail('DOCUMENT_CHANGED');
    const byId=new Map(current.source_units.map(unit=>[unit.source_unit_id,unit]));
    for(const id of source.background_range.source_unit_ids){
      const unit=byId.get(id);if(!unit)fail('SOURCE_UNITS_CHANGED');
      units.push({...unit,index:units.length,text:buffer.subarray(unit.start_byte,unit.end_byte).toString('utf8')});
    }
  }
  const verified=verifyReadingSources({binding,canonical_bytes:bytes,source_units:units});
  return {...verified,snapshots,source_units:units};
}

function joinVerifiedSourceAccounts(components){
  if(!Array.isArray(components)||components.length!==2)fail('TWO_SOURCES_REQUIRED');
  const [base,supplement]=components,transaction=base.source_account.transaction_id;
  for(const component of components){
    const {fact_account:facts,source_account:source}=component,{account_id,...body}=facts;
    if(account_id!==contentId('combined-fact-account',body)||facts.source_account_id!==contentId('ordinary-chronological-account',source)
      ||source.transaction_id!==transaction||facts.source_binding.source_collection)fail('ACCOUNT_CHANGED');
    const verified=readSourceSnapshots({binding:facts.source_binding,snapshot:component.snapshot,canonical_bytes:component.canonical_bytes});
    for(const span of facts.evidence_catalog)verified.verifyEvidence(span);
  }
  const collection={schema:'combined-source-collection/1',sources:components.map(row=>clone(row.fact_account.source_binding)),
    source_unit_ids:components.flatMap(row=>selectedSourceIds(row.fact_account.source_binding))};
  const source_binding={...clone(base.fact_account.source_binding),source_collection:collection};
  sourceBindings(source_binding);
  const occurrences=components.flatMap(row=>[...row.source_account.dated_occurrences,...row.source_account.uncertain_occurrences]);
  const records=components.flatMap(row=>row.fact_account.records),held=components.flatMap(row=>row.fact_account.held_records);
  const evidence=components.flatMap(row=>row.fact_account.evidence_catalog);
  if(new Set(occurrences.map(row=>row.occurrence_id)).size!==occurrences.length
    ||new Set([...records,...held].map(row=>row.record_ref.record_id)).size!==records.length+held.length
    ||new Set(evidence.map(row=>row.evidence_span_id)).size!==evidence.length)fail('IDENTITY_COLLISION');
  const provenance={schema:'verified-base-supplement-account-join/1',transaction_id:transaction,
    components:components.map(row=>({fact_account_id:row.fact_account.account_id,source_account_id:row.fact_account.source_account_id,
      analysis_snapshot_id:row.snapshot.analysis_snapshot_id,document_id:row.fact_account.source_binding.document_id,
      fact_account_header:Object.fromEntries(Object.entries(clone(row.fact_account)).filter(([key])=>!['records','held_records','evidence_catalog'].includes(key))),
      record_ids:row.fact_account.records.map(item=>item.record_ref.record_id),
      held_record_ids:row.fact_account.held_records.map(item=>item.record_ref.record_id),
      evidence_ids:row.fact_account.evidence_catalog.map(item=>item.evidence_span_id)})),
    base_records_unchanged:true,supplement_records_unchanged:true,source_bytes_changed:false,
    repeated_fact_identity:'NOT_MERGED_REQUIRES_GROUPING',whole_filing_complete:false,latest_disclosure_complete:false};
  const source_account={...clone(base.source_account),source_collection:provenance,
    record_count:components.reduce((sum,row)=>sum+row.source_account.record_count,0),occurrence_count:occurrences.length,
    dated_occurrences:clone(occurrences.filter(row=>row.timing.state==='EXACT_DATE').sort((a,b)=>a.timing.sort_key.localeCompare(b.timing.sort_key))),
    uncertain_occurrences:clone(occurrences.filter(row=>row.timing.state!=='EXACT_DATE')),
    coverage:{...clone(base.source_account.coverage),source_scope:{state:'PARTIAL',basis:'BASE_AND_SUPPLEMENT_SELECTED_RANGES',
      whole_filing_complete:false,latest_disclosure_complete:false,document_ids:collection.sources.map(row=>row.document_id)}}};
  const body={...clone(base.fact_account),source_account_id:contentId('ordinary-chronological-account',source_account),source_binding,
    source_collection_provenance:provenance,records:clone(records),held_records:clone(held),evidence_catalog:clone(evidence),
    coverage:{input_record_count:components.reduce((sum,row)=>sum+row.fact_account.coverage.input_record_count,0),
      included_record_count:records.length,held_record_count:held.length,source_examination:'NOT_ESTABLISHED'}};
  delete body.account_id;
  return {fact_account:{...body,account_id:contentId('combined-fact-account',body)},source_account,
    snapshot:components.map(row=>row.snapshot),canonical_bytes:new Map(components.map(row=>[row.fact_account.source_binding.document_id,row.canonical_bytes])),
    source_units:components.flatMap(row=>readSourceSnapshots({binding:row.fact_account.source_binding,snapshot:row.snapshot,
      canonical_bytes:row.canonical_bytes}).source_units).map((unit,index)=>({...unit,index}))};
}

function componentFactAccounts(facts){
  const components=facts.source_collection_provenance?.components;
  if(!Array.isArray(components)||components.length!==sourceBindings(facts.source_binding).length)fail('COMPONENTS_REQUIRED');
  return components.map((component,index)=>{
    const account={...clone(component.fact_account_header),
      records:component.record_ids.map(id=>facts.records.find(row=>row.record_ref.record_id===id)),
      held_records:component.held_record_ids.map(id=>facts.held_records.find(row=>row.record_ref.record_id===id)),
      evidence_catalog:component.evidence_ids.map(id=>facts.evidence_catalog.find(row=>row.evidence_span_id===id))};
    const {account_id,...body}=account;
    if(!equal(account.source_binding,sourceBindings(facts.source_binding)[index])||account_id!==component.fact_account_id
      ||account_id!==contentId('combined-fact-account',body))fail('COMPONENT_CHANGED');
    return account;
  });
}

function verifySourceBundles({binding,bundles,transaction_id}){
  const sources=sourceBindings(binding);
  if(!Array.isArray(bundles)||bundles.length!==sources.length)fail('ALL_BUNDLES_REQUIRED');
  const bytes=new Map(),source_units=[];
  bundles.forEach((loaded,index)=>{
    const bundle=loaded?.bundle||loaded,source=sources[index];
    if(bundle?.transaction_id!==transaction_id||bundle.package_document?.document_id!==source.document_id
      ||bundle.package_document.canonical_sha256!==source.canonical_sha256)fail('BUNDLE_CHANGED');
    const canonical=Buffer.from(bundle.package_document.canonical_utf8_base64,'base64');
    bytes.set(source.document_id,canonical);
    for(const id of source.background_range.source_unit_ids){
      const unit=bundle.source_units.find(row=>row.source_unit_id===id);if(!unit)fail('SOURCE_UNITS_CHANGED');
      source_units.push({...unit,index:source_units.length});
    }
  });
  verifyReadingSources({binding,source_units,canonical_bytes:sources.length>1?bytes:bytes.values().next().value});
  return {source_units,canonical_bytes:bytes};
}

module.exports={sourceBindings,selectedSourceIds,verifyReadingSources,readSourceSnapshots,joinVerifiedSourceAccounts,componentFactAccounts,verifySourceBundles};
