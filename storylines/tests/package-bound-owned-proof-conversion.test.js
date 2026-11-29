'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
test('owned-detail duplicate removal retains exact proof and refuses owner, hold or semantic changes',()=>{
  const {assertDuplicateRemovals}=require('../scripts/experiments/package-bound-grouping-duplicate-conversion-v3.cjs');
  const quote=id=>({record_id:id,evidence_span_id:'span-'+id,source_unit_id:'source',quotation:'Exact '+id});
  const decoded={decisions:[{record_id:'owner',disposition:'SEPARATE',owner_record_id:null,evidence:[quote('owner')],uncertainty:[]},
    {record_id:'detail',disposition:'OWNED',owner_record_id:'owner',evidence:[quote('detail'),quote('owner')],uncertainty:[]}],
    context_edges:[{event_anchor_record_id:'owner',context_record_id:'context',evidence:[quote('owner'),quote('context'),quote('detail')],rationale:'Unchanged'}],
    reference_resolutions:[],fact_acceptance:false};
  const request={records:['owner','context','detail'].map(id=>({record_ref:{record_id:id},evidence_span_ids:['span-'+id],
    locked_owner_record_id:id==='detail'?'owner':null,required_unresolved:false})),
    evidence:['owner','context','detail'].map(quote)};
  const output=structuredClone(decoded);output.context_edges[0].evidence.pop();
  const converted={output,validation:{structural_state:'PASS'},receipt:{changes:[{operation:'REMOVE_DUPLICATE_OWNED_MEMBER_CITATION',
    path:'context_edges[0].evidence[2]',original:quote('detail'),retained_at:'decisions[1].evidence',destination_anchor_record_id:'owner'}],
    source_semantics:'NOT_CHECKED',selected_fact_mutations:0,human_review:'NOT_REVIEWED',fact_acceptance:false}};
  assert.doesNotThrow(()=>assertDuplicateRemovals(decoded,converted,request));
  const mixed=structuredClone(decoded);
  mixed.decisions[0].evidence.push(quote('context'));
  mixed.context_edges.push({...structuredClone(mixed.context_edges[0]),context_record_id:'context2',
    evidence:[quote('owner'),quote('context2'),quote('detail')]});
  const mixedOutput=structuredClone(mixed);mixedOutput.decisions[0].evidence.pop();
  mixedOutput.context_edges.forEach(edge=>edge.evidence.pop());
  const mixedConversion=structuredClone(converted);mixedConversion.output=mixedOutput;
  mixedConversion.receipt.changes.push({...structuredClone(converted.receipt.changes[0]),path:'context_edges[1].evidence[2]'},
    {operation:'REMOVE_DUPLICATE_EDGE_CITATION',path:'decisions[0].evidence[1]',original:quote('context'),retained_at:'context_edges[0].evidence'});
  assert.doesNotThrow(()=>assertDuplicateRemovals(mixed,mixedConversion,request));
  for(const mutate of [x=>x.records[2].locked_owner_record_id=null,x=>x.records[2].locked_owner_record_id='context',
    x=>x.records[2].required_unresolved=true,x=>x.records[2].semantic_ownership_hold='HELD',
    x=>x.records[2].held_fields=['/description'],x=>x.evidence[2].quotation='changed']){
    const altered=structuredClone(request);mutate(altered);assert.throws(()=>assertDuplicateRemovals(decoded,converted,altered));
  }
  for(const mutate of [x=>x.output.decisions[1].owner_record_id='context',x=>x.output.context_edges[0].rationale='changed',
    x=>x.output.context_edges[0].evidence.shift(),x=>x.output.decisions[1].evidence.shift(),
    x=>x.output.reference_resolutions.push({}),x=>x.receipt.changes[0].operation='MOVE_EXACT_OWNED_MEMBER_CITATION',
    x=>x.receipt.changes[0].retained_at='decisions[0].evidence',x=>x.receipt.changes.push(x.receipt.changes[0])]){
    const altered=structuredClone(converted);mutate(altered);assert.throws(()=>assertDuplicateRemovals(decoded,altered,request));
  }
});
