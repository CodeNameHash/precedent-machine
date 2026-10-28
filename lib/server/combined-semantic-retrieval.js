'use strict';
const {createHash}=require('node:crypto');
const {isDeepStrictEqual}=require('node:util');
const {contentId}=require('../storylines/phase0-analysis');
const {decodeSemanticVector,semanticCosine,createSemanticEncoderIdentity}=require('../storylines/ordinary-analysis-semantic-search');
const {combinedSearchValueStrings}=require('./combined-search');
const digest=text=>createHash('sha256').update(text).digest('hex');
const fail=code=>{throw Error('COMBINED_SEMANTIC_'+code);};
function checkEncoder(encoder){
  if(!encoder||!isDeepStrictEqual(encoder,createSemanticEncoderIdentity({provider:encoder.provider,model:encoder.model,dimensions:encoder.dimensions})))fail('ENCODER_INVALID');
}
function prepareSemanticInputs(index){
  const {index_id,...body}=index||{};
  if(index_id!==contentId('combined-search-index',body)||!Array.isArray(index.records)||!Array.isArray(index.background_passages))fail('INDEX_INVALID');
  const passages=index.background_passages;
  if(new Set(passages.map(p=>p.source_unit_id)).size!==passages.length||passages.some((p,i)=>p.source_index!==i
    ||typeof p.text!=='string'||!p.text||![p.start_byte,p.end_byte].every(Number.isSafeInteger)
    ||p.start_byte<0||p.end_byte-p.start_byte!==Buffer.byteLength(p.text)||digest(p.text)!==p.text_sha256))fail('SOURCE_INVALID');
  const bySource=new Map(passages.map(p=>[p.source_unit_id,p]));
  const records=index.records.filter(r=>r.coded_search_eligible===true&&!r.held_fields?.length&&!r.withheld_group_id);
  const entries=records.map(record=>{
    if(!record.literal_text||record.literal_text!==combinedSearchValueStrings(record.value).join(' ')||!record.source?.length)fail('RECORD_INVALID');
    const sourceIndices=record.source.map(source=>{
      const passage=bySource.get(source.source_unit_id);
      if(!passage||![source.start_byte,source.end_byte].every(Number.isSafeInteger)||source.end_byte<=source.start_byte
        ||Buffer.byteLength(source.quotation)!==source.end_byte-source.start_byte||source.document_id!==passage.document_id||source.start_byte<passage.start_byte||source.end_byte>passage.end_byte
        ||Buffer.from(passage.text).subarray(source.start_byte-passage.start_byte,source.end_byte-passage.start_byte).toString('utf8')!==source.quotation)fail('EVIDENCE_INVALID');
      return passage.source_index;
    });
    const owner=record.owner_event_id&&index.events.find(e=>e.event_id===record.owner_event_id);
    const member=owner?.members?.find(member=>isDeepStrictEqual(member.record_ref,record.record_ref));
    if(record.owner_event_id&&(!member||!isDeepStrictEqual(member.value,record.value)||!isDeepStrictEqual(member.source,record.source)
      ||member.coded_search_eligible!==true||member.held_fields?.length))fail('OWNER_INVALID');
    return {id:record.record_ref.record_id,kind:'SAVED_FACT',text:record.literal_text,
      record_ref:record.record_ref,owner_event_id:record.owner_event_id||null,source_indices:[...new Set(sourceIndices)],evidence:record.source};
  });
  entries.push(...passages.map(p=>({id:p.passage_id,kind:'BACKGROUND_PASSAGE',text:p.text,
    source_indices:[p.source_index],source_unit_id:p.source_unit_id,text_sha256:p.text_sha256,owner_event_id:null})));
  if(new Set(entries.map(e=>e.id)).size!==entries.length)fail('DUPLICATE_ENTRY');
  return {index_id,entries,input_id:contentId('combined-semantic-input',{index_id,entries}),
    coverage:{saved_records:records.length,excluded_records:index.records.length-records.length,background_passages:passages.length}};
}
async function buildSemanticPackage({index,provider,batchSize=32}){
  checkEncoder(provider?.encoder);
  if(!Number.isSafeInteger(batchSize)||batchSize<1||batchSize>32)fail('BATCH_INVALID');
  const input=prepareSemanticInputs(index);
  const vectors=[];
  for(let offset=0;offset<input.entries.length;offset+=batchSize){
    const entries=input.entries.slice(offset,offset+batchSize);
    const batch=await provider.encode(entries.map(e=>e.text),{purpose:'INDEX_BUILD'});
    if(!Array.isArray(batch)||batch.length!==entries.length)fail('VECTOR_COUNT');
    batch.forEach((v,i)=>{
      if(v.text!==entries[i].text||v.text_sha256!==digest(v.text)||v.encoder_identity_digest!==provider.encoder.encoder_identity_digest)fail('VECTOR_INPUT');
      decodeSemanticVector(v.vector,provider.encoder);
    });
    vectors.push(...batch);
  }
  const body={schema:'combined-semantic-package/1',index_id:input.index_id,input_id:input.input_id,
    encoder:provider.encoder,vectors: vectors.map(v=>v.vector)};
  return {...body,package_id:contentId('combined-semantic-package',body)};
}
function rankSemanticMatches({index,semanticPackage,queryVector,kind,limit=10,cursor=null}){
  const input=prepareSemanticInputs(index),{package_id,...body}=semanticPackage||{};
  if(semanticPackage?.schema!=='combined-semantic-package/1'||!isDeepStrictEqual(Object.keys(semanticPackage).sort(),['schema','index_id','input_id','encoder','vectors','package_id'].sort())
    ||package_id!==contentId('combined-semantic-package',body)||semanticPackage.index_id!==input.index_id
    ||semanticPackage.input_id!==input.input_id||semanticPackage.vectors?.length!==input.entries.length)fail('PACKAGE_MISMATCH');
  checkEncoder(semanticPackage.encoder);
  if(!['SAVED_FACT','BACKGROUND_PASSAGE'].includes(kind)||!Number.isSafeInteger(limit)||limit<1||limit>20)fail('QUERY_INVALID');
  if(cursor!==null&&(typeof cursor!=='string'||!/^combined-semantic-cursor:[a-f0-9]{64}$/.test(cursor)))fail('CURSOR_INVALID');
  if(typeof queryVector?.text!=='string'||queryVector.text.length<3||queryVector.text.length>512
    ||queryVector.text_sha256!==digest(queryVector.text)||queryVector.encoder_identity_digest!==semanticPackage.encoder.encoder_identity_digest)fail('QUERY_VECTOR');
  const {query_vector_id,...queryBody}=queryVector;
  if(query_vector_id!==contentId('ordinary-analysis-semantic-query-vector',queryBody))fail('QUERY_VECTOR');
  const vector=decodeSemanticVector(queryVector.vector,semanticPackage.encoder);
  const ranked=input.entries.map((entry,i)=>({...entry,score:semanticCosine(vector,decodeSemanticVector(semanticPackage.vectors[i],semanticPackage.encoder))}))
    .filter(e=>e.kind===kind).sort((a,b)=>b.score-a.score||a.id.localeCompare(b.id));
  const cursorAt=offset=>contentId('combined-semantic-cursor',{package_id,query_vector_id,kind,limit,offset});
  let offset=0;
  if(cursor){offset=ranked.findIndex((_,i)=>i>0&&i%limit===0&&cursorAt(i)===cursor);if(offset<0)fail('CURSOR_INVALID');}
  return {schema:'combined-semantic-matches/1',index_id:input.index_id,package_id,query:queryVector.text,kind,
    results:ranked.slice(offset,offset+limit),next_cursor:offset+limit<ranked.length?cursorAt(offset+limit):null,
    coverage:{...input.coverage,ranked_entries:ranked.length,complete_source_examination:false},
    limitation:'Similarity ranks possible matches. It does not verify an answer or establish that a disclosure is absent.',fact_acceptance:false};
}
module.exports={prepareSemanticInputs,buildSemanticPackage,rankSemanticMatches};
