'use strict';

const {createHash}=require('node:crypto');
const {contentId}=require('../storylines/phase0-analysis');
const ID=/^[a-z][a-z0-9-]*:[a-f0-9]{64}$/;
const HANDLE=/^ref[0-9]{4,}$/;
const identifier=key=>key==='id'||/_ids?$/.test(key);
const hash=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
function walk(value,convert,key='') {
  if(Array.isArray(value))return value.map(item=>walk(item,convert,key));
  if(value&&typeof value==='object')return Object.fromEntries(Object.entries(value).map(([field,item])=>[field,walk(item,convert,field)]));
  return typeof value==='string'&&identifier(key)?convert(value):value;
}

function encodeCombinedModelReferences(request) {
  if(!request||typeof request!=='object'||Array.isArray(request))throw Error('MODEL_REFERENCE_REQUEST_INVALID');
  const dictionary=[],byId=new Map();
  const model_request=walk(request,value=>{
    if(HANDLE.test(value))throw Error('MODEL_REFERENCE_HANDLE_COLLISION');
    if(!ID.test(value))return value;
    if(!byId.has(value)) {
      const handle='ref'+String(dictionary.length+1).padStart(4,'0');
      byId.set(value,handle);dictionary.push({handle,id:value});
    }
    return byId.get(value);
  });
  const body={schema:'storylines-model-reference-binding/1.0.0',request_sha256:hash(request),
    model_request_sha256:hash(model_request),dictionary};
  return {model_request,reference_binding:{...body,binding_id:contentId('model-reference-binding',body)}};
}

function decodeCombinedModelReferences(output,{request,model_request,reference_binding}) {
  const {binding_id,...body}=reference_binding||{};
  if(body.schema!=='storylines-model-reference-binding/1.0.0'
    ||binding_id!==contentId('model-reference-binding',body)
    ||body.request_sha256!==hash(request)||body.model_request_sha256!==hash(model_request)
    ||!Array.isArray(body.dictionary))throw Error('MODEL_REFERENCE_BINDING_INVALID');
  const byHandle=new Map(),seen=new Set();
  for(const row of body.dictionary) {
    if(!row||Object.keys(row).sort().join('|')!=='handle|id'||!HANDLE.test(row.handle)||!ID.test(row.id)
      ||byHandle.has(row.handle)||seen.has(row.id))throw Error('MODEL_REFERENCE_DICTIONARY_INVALID');
    byHandle.set(row.handle,row.id);seen.add(row.id);
  }
  const convert=value=>{
    if(HANDLE.test(value)&&!byHandle.has(value))throw Error('MODEL_REFERENCE_UNKNOWN_HANDLE');
    return byHandle.get(value)||value;
  };
  if(hash(walk(model_request,convert))!==body.request_sha256)throw Error('MODEL_REFERENCE_ROUND_TRIP_INVALID');
  return walk(output,convert);
}

module.exports={encodeCombinedModelReferences,decodeCombinedModelReferences};
