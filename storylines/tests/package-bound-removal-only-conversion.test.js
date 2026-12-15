'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const quote=id=>({record_id:id,evidence_span_id:'span-'+id,source_unit_id:'source',quotation:'Exact '+id});
function fixture(operation){
  const decoded={decisions:[{record_id:'owner',disposition:'SEPARATE',owner_record_id:null,evidence:[quote('owner')],uncertainty:[]},
    {record_id:'context',disposition:'SEPARATE',owner_record_id:null,evidence:[quote('context')],uncertainty:[]},
    {record_id:'member',disposition:'OWNED',owner_record_id:'owner',evidence:[quote('member'),quote('owner')],uncertainty:[]}],
    context_edges:[{event_anchor_record_id:'owner',context_record_id:'context',evidence:[quote('owner'),quote('context')],rationale:'Unchanged'}],
    reference_resolutions:[],fact_acceptance:false};
  const request={owned_record_ids:['owner','context','member'],records:['owner','context','member'].map(id=>({record_ref:{record_id:id},
    evidence_span_ids:['span-'+id],locked_owner_record_id:id==='member'?'owner':null,required_unresolved:false})),
    evidence:['owner','context','member'].map(quote)};
  let change;
  if(operation==='EDGE_CITATION'){
    decoded.decisions[1].disposition='CONTEXT';decoded.decisions[1].evidence.push(quote('owner'));
    change={path:'decisions[1].evidence[1]',original:quote('owner'),retained_at:'context_edges[0].evidence'};
  }else if(operation==='OWNED_MEMBER_CITATION'){
    decoded.context_edges[0].evidence.push(quote('member'));
    change={path:'context_edges[0].evidence[2]',original:quote('member'),retained_at:'decisions[2].evidence',destination_anchor_record_id:'owner'};
  }else if(operation==='CONTEXT_MEMBER_CITATION'){
    decoded.decisions[1].disposition='CONTEXT';decoded.decisions[1].evidence.push(quote('member'));
    decoded.context_edges[0].evidence.push(quote('member'));
    change={path:'decisions[1].evidence[1]',original:quote('member'),retained_at:'decisions[2].evidence'};
  }else if(operation==='UNRESOLVED_COMPARATOR_TO_AUDIT'){
    decoded.decisions[1].disposition='UNRESOLVED';decoded.decisions[1].uncertainty=['Preserved'];decoded.decisions[1].evidence.push(quote('member'));
    change={path:'decisions[1].evidence[1]',original:quote('member'),retained_at:'decisions[2].evidence',
      audit_copy:'conversion_receipt.changes.original',use:'AUDIT_ONLY_NOT_ENDPOINT_EVIDENCE'};
  }else{
    const unresolved=operation==='UNRESOLVED_COMPARATOR_CITATION',extra=unresolved?'context':'member';
    decoded.reference_resolutions.push({owner_record_ref:{record_id:'owner'},state:unresolved?'UNRESOLVED':'PROPOSED_TARGETS',
      proposed_target_record_refs:unresolved?[]:[{record_id:'context'}],evidence:[quote('owner'),...(unresolved?[]:[quote('context')]),quote(extra)],rationale:'Unchanged'});
    change={path:`reference_resolutions[0].evidence[${unresolved?1:2}]`,original:quote(extra),retained_at:`decisions[${unresolved?1:2}].evidence`,
      ...(unresolved?{}:{related_owner_record_id:'owner'})};
  }
  change.operation='REMOVE_DUPLICATE_'+operation;
  const output=structuredClone(decoded),match=/^(\w+)\[(\d+)\]\.evidence\[(\d+)\]$/.exec(change.path);
  output[match[1]][Number(match[2])].evidence.splice(Number(match[3]),1);
  return {decoded,request,converted:{output,validation:{structural_state:'PASS'},receipt:{changes:[change],source_semantics:'NOT_CHECKED',
    selected_fact_mutations:0,human_review:'NOT_REVIEWED',fact_acceptance:false}}};
}
for(const operation of ['EDGE_CITATION','OWNED_MEMBER_CITATION','CONTEXT_MEMBER_CITATION','UNRESOLVED_COMPARATOR_TO_AUDIT',
  'UNRESOLVED_COMPARATOR_CITATION','RELATED_MEMBER_CITATION'])test(operation+' preserves selected proof and rejects other changes',()=>{
  const {assertDuplicateRemovals}=require('../scripts/experiments/package-bound-grouping-duplicate-conversion-v4.cjs');
  const f=fixture(operation);assert.doesNotThrow(()=>assertDuplicateRemovals(f.decoded,f.converted,f.request));
  for(const mutate of [x=>x.output.decisions[2].owner_record_id='context',x=>x.output.context_edges[0].rationale='Changed',
    x=>x.output.reference_resolutions.push({state:'PROPOSED_TARGETS'}),x=>x.receipt.changes[0].original.quotation='Changed',
    x=>x.receipt.changes.push(x.receipt.changes[0]),x=>x.receipt.changes[0].operation='MOVE_EXACT_OWNED_MEMBER_CITATION',
    x=>x.receipt.changes[0].operation='EXPAND_EXACT_RECORD_REFERENCE']){
    const altered=structuredClone(f.converted);mutate(altered);assert.throws(()=>assertDuplicateRemovals(f.decoded,altered,f.request));
  }
  if(operation!=='EDGE_CITATION'&&operation!=='UNRESOLVED_COMPARATOR_CITATION')for(const mutate of [
    x=>x.records[2].locked_owner_record_id=null,x=>x.records[2].required_unresolved=true,
    x=>x.records[2].held_fields=['/description'],x=>x.records[0].semantic_ownership_hold='HELD']){
    const altered=structuredClone(f.request);mutate(altered);assert.throws(()=>assertDuplicateRemovals(f.decoded,f.converted,altered));
  }
  for(const operation of ['MOVE_UNRESOLVED_COMPARATOR_TO_AUDIT','MOVE_EXACT_OWNED_MEMBER_CITATION',
    'MOVE_UNRESOLVED_REFERENCE_COMPARATOR_TO_AUDIT','MOVE_PROPOSED_REFERENCE_CONTEXT_TO_AUDIT']){
    const altered=structuredClone(f.converted);altered.receipt.changes[0].operation=operation;
    assert.throws(()=>assertDuplicateRemovals(f.decoded,altered,f.request));
  }
  if(f.converted.output.reference_resolutions.length)for(const mutate of [x=>x.state='CHANGED',x=>x.proposed_target_record_refs=[{record_id:'member'}]]){
    const altered=structuredClone(f.converted);mutate(altered.output.reference_resolutions[0]);
    assert.throws(()=>assertDuplicateRemovals(f.decoded,altered,f.request));
  }
});
test('related proof can retain the same fixed owner but cannot infer a new shared owner',()=>{
  const {assertDuplicateRemovals}=require('../scripts/experiments/package-bound-grouping-duplicate-conversion-v4.cjs');
  const f=fixture('RELATED_MEMBER_CITATION');
  f.request.owned_record_ids.push('other');f.request.evidence.push(quote('other'));
  f.request.records.push({record_ref:{record_id:'other'},evidence_span_ids:['span-other'],locked_owner_record_id:'owner',required_unresolved:false});
  const other={record_id:'other',disposition:'OWNED',owner_record_id:'owner',evidence:[quote('other'),quote('owner')],uncertainty:[]};
  f.decoded.decisions.push(other);f.converted.output.decisions.push(structuredClone(other));
  for(const output of [f.decoded,f.converted.output]){
    output.reference_resolutions[0].owner_record_ref={record_id:'other'};output.reference_resolutions[0].evidence[0]=quote('other');
  }
  assert.doesNotThrow(()=>assertDuplicateRemovals(f.decoded,f.converted,f.request));
  f.request.records.at(-1).locked_owner_record_id='context';
  assert.throws(()=>assertDuplicateRemovals(f.decoded,f.converted,f.request));
});
test('mixed context-member, edge and owned-member removals preserve the complete original output',()=>{
  const {assertDuplicateRemovals}=require('../scripts/experiments/package-bound-grouping-duplicate-conversion-v4.cjs');
  const f=fixture('CONTEXT_MEMBER_CITATION');f.decoded.decisions[1].evidence.push(quote('owner'));
  f.converted.output=structuredClone(f.decoded);f.converted.output.decisions[1].evidence.splice(1,2);f.converted.output.context_edges[0].evidence.pop();
  f.converted.receipt.changes.push({operation:'REMOVE_DUPLICATE_EDGE_CITATION',path:'decisions[1].evidence[2]',original:quote('owner'),retained_at:'context_edges[0].evidence'},
    {operation:'REMOVE_DUPLICATE_OWNED_MEMBER_CITATION',path:'context_edges[0].evidence[2]',original:quote('member'),retained_at:'decisions[2].evidence',destination_anchor_record_id:'owner'});
  assert.doesNotThrow(()=>assertDuplicateRemovals(f.decoded,f.converted,f.request));
  const wrong=structuredClone(f.request);wrong.records[2].locked_owner_record_id='context';assert.throws(()=>assertDuplicateRemovals(f.decoded,f.converted,wrong));
});
